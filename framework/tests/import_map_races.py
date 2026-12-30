"""Exercise late map changes at deterministic points in a real module graph."""
from base64 import b64encode
from collections import Counter
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit


def digest(body):
    return 'sha256-' + b64encode(sha256(body.encode()).digest()).decode()


def module(value):
    # A dynamic import keeps this module on the explicit shim path.
    return (f"globalThis.runs.push('{value}');export const value='{value}';"
            "export const later=key=>import(key)")


sources = {
    '/direct.js': 'globalThis.direct++;export const value=1',
    '/good-child.js': 'globalThis.child++;export const value=2',
    '/good-parent.js': "export {value} from './good-child.js'",
    '/preloaded.js': [module('preloaded-old'), module('preloaded-new')],
    '/pending.js': [module('pending-old'), module('pending-new')],
    '/invalid.js': module('invalid'),
    '/unchanged.js': module('unchanged'),
    '/linked.js': ["import './barrier.js';" + module('linked-old'), module('linked-new')],
    '/parent.js': "export {value} from './linked.js'",
    '/barrier.js': module('barrier'),
    '/once.js': module('once'),
    '/first.js': 'export const version=1',
    '/second.js': 'export const version=2',
    '/redirect.js': "import {version} from 'edition';export {version};export const later=()=>import('edition')",
    '/feature/app.js': """
        import {version} from 'edition'
        export {version}
        export const load=async()=> (await import('edition')).version
        export const resolve=()=>import.meta.resolve('edition')
        export const location=import.meta.url
    """,
    '/feature/retry.js': "import 'missing';export default 1",
    '/feature/throw.js': "globalThis.attempts++;throw Error('once')",
    '/feature/lazy.js': "export const load=async()=> (await import((await import('name')).next)).version",
    '/name.js': "export const next='edition'",
    '/feature/debug.js': "export const debug=()=>import('edition')\n//# sourceURL=./debug.ts\n//# sourceMappingURL=./debug.ts.map",
    '/feature/default.js': "export const plain=()=>import('edition')",
}

hashes = {key: digest(body[-1] if isinstance(body, list) else body) for key, body in sources.items()}


def replay(browser, bundle, legacy):
    page = browser.new_page()
    requests = Counter()

    def serve(route):
        path = urlsplit(route.request.url).path
        if path == '/':
            return route.fulfill(content_type='text/html', body=(
                '<script type=importmap>{"imports":{"edition":"/first.js","name":"/name.js"}}</script>'))
        if path == '/pinned.js':
            return route.fulfill(content_type='text/javascript', body=bundle)
        if path in ('/import-maps.js', '/module-lexer.js'):
            return route.fulfill(content_type='text/javascript', path=Path('src') / path[1:])
        if path not in sources:
            return route.abort()
        requests[path] += 1
        body = sources[path]
        if isinstance(body, list):
            body = body[min(requests[path], len(body)) - 1]
        return route.fulfill(content_type='text/javascript', body=body)

    page.route('https://**/*', serve)
    try:
        page.goto('https://updates.invalid/')
        result = page.evaluate("""async ([legacy,script,hashes])=>{
            if(legacy){
                for(const key of ['append','appendChild']){
                    const original=Element.prototype[key]
                    Element.prototype[key]=function(...nodes){
                        for(const node of nodes)if(node.tagName==='IFRAME')node.setAttribute('sandbox','')
                        return original.apply(this,nodes)
                    }
                }
            }
            const api=await import(script)
            if(await api.detectMultipleImportMapSupport()===legacy)throw Error('unexpected support probe')
            const load=api.importShim
            const add=map=>{
                const script=document.createElement('script')
                script.type='importmap'
                script.text=typeof map==='string'?map:JSON.stringify(map)
                document.head.append(script)
            }
            const results=[],policy=[],runs=globalThis.runs=[]
            globalThis.direct=globalThis.child=globalThis.attempts=0
            const network=globalThis.fetch
            let gate
            globalThis.fetch=async function(url,options){
                const response=await network(url,options)
                const path=new URL(url).pathname
                if(path===gate?.key){
                    const current=gate
                    gate=null
                    for(const method of ['text','arrayBuffer']){
                        const read=response[method].bind(response)
                        response[method]=async()=>{
                            const body=await read()
                            current.arrive()
                            await current.wait
                            return body
                        }
                    }
                }
                return response
            }
            const capture=async promise=>{
                try{return (await promise).value}
                catch(error){return error.name}
            }
            const pause=async (root,key,change,overlap=false)=>{
                let release,arrive
                const ready=new Promise(resolve=>arrive=resolve)
                const wait=new Promise(resolve=>release=resolve)
                gate={key,arrive,wait}
                const a=load(root),b=load(root)
                let timer,third
                try{
                    await Promise.race([ready,new Promise((_,reject)=>{
                        timer=setTimeout(()=>reject(Error('No fetch of '+key)),5000)
                    })])
                    add(change)
                    if(overlap){
                        // Start another graph with the new policy before
                        // releasing the original response body.
                        third=load(root)
                        await new Promise(resolve=>setTimeout(resolve,0))
                    }
                }finally{clearTimeout(timer);release()}
                const first=await Promise.allSettled([a,b])
                if(third&&await third!==first[0].value)throw Error('changed module identity')
                return [
                    ...first.map(r=>r.status==='fulfilled'?r.value.value:r.reason.name),
                    first[0].value===first[1].value && first[0].reason===first[1].reason,
                    await capture(load(root))
                ]
            }
            add({integrity:{'/direct.js':hashes['/direct.js'],'/good-child.js':hashes['/good-child.js']}})
            results.push(await capture(load('/direct.js')),await capture(load('/good-parent.js')),direct,child)
            await api.preloadShim('/preloaded.js')
            add({integrity:{'/preloaded.js':hashes['/preloaded.js']}})
            policy.push(await capture(load('/preloaded.js')))
            policy.push(await pause('/pending.js','/pending.js',{integrity:{'/pending.js':hashes['/pending.js']}}))
            policy.push(await pause('/invalid.js','/invalid.js',{integrity:{'/invalid.js':hashes['/direct.js']}}))
            // The request for barrier.js proves linked.js has already been parsed.
            policy.push(await pause('/parent.js','/barrier.js',{integrity:{'/linked.js':hashes['/linked.js']}}))
            policy.push(await pause('/unchanged.js','/unchanged.js',{integrity:{'/unchanged.js':hashes['/unchanged.js']}},true))
            const once=await load('/once.js')
            add({integrity:{'/once.js':hashes['/direct.js']}})
            results.push(once===await load('/once.js'),once.value)
            const featured=await load('/feature/app.js')
            results.push([featured.version,await featured.load(),featured.resolve(),featured.location])
            add({scopes:{'/feature/':{edition:'/second.js'}}})
            results.push([featured.version,await featured.load(),featured.resolve(),featured===await load('/feature/app.js')])
            const next=await load('/feature/app.js?v=2')
            results.push([next.version,await next.load(),next.resolve(),next.location])
            results.push(await (await load('/feature/lazy.js')).load())
            const before=await load('/feature/retry.js').catch(error=>error)
            add({imports:{missing:'/first.js'}})
            const after=await load('/feature/retry.js').catch(error=>error)
            results.push([before.name,after.name,before===after])
            const failed=await load('/feature/throw.js').catch(error=>error)
            const again=await load('/feature/throw.js').catch(error=>error)
            results.push([failed.message,failed===again,attempts])
            const blobs=[]
            const create=URL.createObjectURL
            URL.createObjectURL=function(blob){blobs.push(blob.text());return create.call(this,blob)}
            await load('/feature/debug.js')
            await load('/feature/default.js')
            const comments=(await Promise.all(blobs)).flatMap(source=>source.split('\\n').filter(line=>line.startsWith('//# source')))
            const errors=[]
            globalThis.reportError=error=>errors.push([error.name,error.message.startsWith('Unable to parse import map')])
            add('{broken')
            results.push((await load('edition')).version)
            return {results,policy,runs,comments,errors}
        }""", [legacy, '/pinned.js' if bundle else '/import-maps.js', hashes])
        return result, dict(requests)
    finally:
        page.close()


def compare(browser, bundle, legacy):
    expected, upstream = replay(browser, bundle, legacy)
    actual, local = replay(browser, None, legacy)
    for key in ('results', 'comments', 'errors'):
        assert actual[key] == expected[key], (key, actual, expected)
    assert actual['errors'] == [['Error', True]]
    assert len(actual['comments']) == 3
    # Compare the different integrity behaviours explicitly. Once loaded, a
    # module keeps its identity. Before linking, Plasma honours a late digest.
    def shared(value):
        return [value, value, True, value]
    assert expected['policy'] == [
        'preloaded-old', shared('pending-old'), shared('invalid'), shared('linked-old'), shared('unchanged')
    ], expected
    assert expected['runs'] == ['preloaded-old', 'pending-old', 'invalid', 'barrier', 'linked-old', 'unchanged', 'once']
    assert actual['policy'] == [
        'preloaded-new', shared('pending-new'), shared('TypeError'), shared('linked-new'), shared('unchanged')
    ], actual
    assert actual['runs'] == ['preloaded-new', 'pending-new', 'linked-new', 'unchanged', 'once']
    for path in ('/direct.js', '/good-parent.js', '/good-child.js'):
        assert upstream.pop(path) == 2 and local.pop(path) == 1, path
    for path in ('/preloaded.js', '/pending.js', '/linked.js', '/invalid.js'):
        assert upstream.pop(path) == 1 and local.pop(path) == 2, path
    assert upstream['/unchanged.js'] == local['/unchanged.js'] == 1
    assert upstream == local, (upstream, local)


def network_preloads(browser, bundle):
    """Count actual HTTP reads with caching disabled, including redirect targets."""
    from hashlib import sha384, sha512
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Lock, Thread

    bodies = {
        '/warm.js': [module('warm').encode()],
        '/bom.js': [b'\xef\xbb\xbf' + module('茶').encode()],
        '/stripped.js': [b'\xef\xbb\xbf' + module('stripped').encode()],
        '/other.js': [module('other').encode() + b'\n// \xff'],
        '/static.js': [b"globalThis.runs.push('static');export const value='static'"],
        '/final.js': [(module('final') + ';export const location=import.meta.url').encode()],
        '/changed.js': [module('old').encode(), module('new').encode()],
        '/invalid.js': [module('unsafe').encode()],
        '/multi.js': [module('multi').encode()],
        '/fallback.js': [module('fallback').encode()],
        '/fallback-bad.js': [module('unverified').encode()],
    }

    def sri(algorithm, body):
        return algorithm().name + '-' + b64encode(algorithm(body).digest()).decode()

    policies = {key: sri(sha256, content[-1]) for key, content in bodies.items()}
    policies['/stripped.js'] = sri(sha256, bodies['/stripped.js'][0][3:])
    policies['/other.js'] = sri(sha384, bodies['/other.js'][0])
    policies['/redirect.js'] = sri(sha512, bodies['/final.js'][0])
    del policies['/final.js']
    policies['/invalid.js'] = policies['/warm.js']
    policies['/fallback-bad.js'] = policies['/warm.js']
    policies['/multi.js'] += ' ' + sri(sha512, b'wrong')
    once = {name: 1 for name in [*bodies, '/redirect.js']}

    # Both shims receive these bytes before seeing the map. Check the
    # browser's own fetch integrity decision separately on the same bytes.
    for value in ('strongest', 'reversed', 'equal', 'spaces', 'blocked', 'invalid-pair',
                  'fallback-pair', 'unknown', 'updated'):
        bodies['/' + value + '.js'] = [module(value).encode()]
    bodies['/updated.js'].append(module('corrected').encode())
    wrong256, wrong384, wrong512 = (sri(kind, b'wrong') for kind in (sha256, sha384, sha512))

    def match(name, algorithm):
        return sri(algorithm, bodies['/' + name + '.js'][0])

    pairs = {
        '/strongest.js': wrong256 + ' ' + match('strongest', sha512),
        '/reversed.js': match('reversed', sha384) + ' ' + wrong256,
        '/equal.js': wrong512 + ' ' + match('equal', sha512),
        '/spaces.js': ' \t' + match('spaces', sha256) + '\n ' + wrong256 + '\r',
        '/blocked.js': wrong512 + ' ' + match('blocked', sha384),
        '/invalid-pair.js': wrong384 + ' ' + sri(sha384, b'also wrong'),
        '/fallback-pair.js': wrong384 + ' ' + match('fallback-pair', sha384),
        '/unknown.js': match('unknown', sha256) + ' unsupported-AAAA',
        '/updated.js': match('updated', sha256) + ' ' + sri(sha512, bodies['/updated.js'][1]),
    }
    # The first digest is already in force at preload time. Disable Web
    # Crypto to distinguish an equivalent policy from a fresh SRI request.
    for name in ('widened', 'reordered', 'omitted', 'narrowed', 'stronger',
                 'rotation', 'recover', 'failed', 'ready', 'duplicate', 'relative'):
        bodies['/' + name + '.js'] = [module(name).encode()]
    bodies['/rotation.js'].append(module('rotated').encode())
    widened = match('widened', sha256)
    reordered = match('reordered', sha384)
    omitted = match('omitted', sha512)
    narrowed = match('narrowed', sha512)
    stronger = match('stronger', sha256)
    changes = {
        '/widened.js': (widened, widened + ' ' + wrong256),
        '/reordered.js': (wrong256 + ' ' + reordered, reordered + ' ' + wrong256),
        '/omitted.js': (wrong512 + ' ' + omitted, omitted),
        '/narrowed.js': (narrowed + ' ' + wrong512, wrong512),
        '/stronger.js': (stronger, stronger + ' ' + wrong512),
        '/rotation.js': (match('rotation', sha256), sri(sha256, bodies['/rotation.js'][1])),
        '/recover.js': (wrong384, match('recover', sha384)),
        '/failed.js': (wrong512, wrong512 + ' ' + match('failed', sha512)),
        '/ready.js': (match('ready', sha384), wrong384),
        '/duplicate.js': (match('duplicate', sha256),) * 2,
        '/relative.js': (match('relative', sha256), wrong256),
    }
    # Three consecutive policies for the same bytes. A wider second map
    # must neither authorise an incorrect third digest nor erase evidence
    # from a successful SRI fetch or a local Web Crypto calculation.
    transitions = {}
    for name in ('preserved', 'removed', 'computed', 'mismatch', 'subset', 'ambiguous', 'upgrade', 'replace'):
        path = '/' + name + '.js'
        bodies[path] = [module(name).encode()]
        valid = match(name, sha384)
        initial = '' if name in ('computed', 'mismatch') else valid
        broader = valid + ' ' + wrong384
        final = valid
        if name in ('removed', 'mismatch'):
            final = wrong384
        if name in ('subset', 'ambiguous'):
            initial = broader
            broader += ' ' + sri(sha384, b'another')
            if name == 'subset':
                final = initial
        if name == 'upgrade':
            final = valid + ' ' + wrong512
        if name == 'replace':
            bodies[path].append(module('replacement').encode())
            final = sri(sha384, bodies[path][1])
        transitions[path] = [initial, broader, final]
    # Returning to an earlier algorithm without Web Crypto can reuse its
    # evidence only while the bytes and the set of permitted matches agree.
    for name, first, second in [
        ('back256', sha256, sha384), ('back384', sha384, sha512), ('back512', sha512, sha256),
        ('narrow', sha256, sha512), ('new-source', sha384, sha256),
    ]:
        path = '/' + name + '.js'
        original = module(name).encode()
        bodies[path] = [original]
        initial = final = sri(first, original)
        if name == 'narrow':
            initial += ' ' + wrong256
        if name == 'new-source':
            bodies[path].append(module('second-source').encode())
        transitions[path] = [initial, sri(second, bodies[path][-1]), final]
    routes = {
        '/': b'<!doctype html><script type=importmap>{}</script>',
        '/reference.js': bundle.encode(),
        '/import-maps.js': Path('src/import-maps.js').read_bytes(),
        '/module-lexer.js': Path('src/module-lexer.js').read_bytes(),
        '/target.js': module('target').encode(),
        '/unlinked.js': module('unlinked').encode(),
        '/plain.js': b'plain text',
    }
    for path in ('absent', 'plain', 'target', 'unlinked'):
        routes['/typed-' + path + '.js'] = (
            f'import "./{path}.js" with {{type:"unknown"}};' + module('unexpected')
        ).encode()
    routes['/empty.js'] = b'import "./target.js" with {}; export const later=key=>import(key)'
    requests = Counter()
    lock = Lock()

    class Request(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            path = urlsplit(self.path).path
            if path in bodies or path == '/redirect.js':
                with lock:
                    index = requests[path]
                    requests[path] += 1
            if path == '/redirect.js':
                self.send_response(302)
                self.send_header('Location', '/final.js?v=1')
                body = b''
            elif path in bodies:
                options = bodies[path]
                body = options[min(index, len(options) - 1)]
                self.send_response(200)
            else:
                body = routes.get(path, b'')
                self.send_response(200 if path in routes else 404)
            mime = {'/': 'text/html', '/plain.js': 'text/plain'}
            self.send_header('Content-Type', mime.get(path, 'text/javascript'))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def capture(lib, metadata):
        requests.clear()
        page = browser.new_page()
        try:
            page.goto(origin, timeout=5000)
            trace = page.evaluate("""async ([lib,hashes])=>{
                const api=await import(lib)
                const add=integrity=>{
                    const script=document.createElement('script')
                    script.type='importmap'
                    script.text=JSON.stringify({integrity})
                    document.head.append(script)
                }
                const names=Object.keys(hashes)
                globalThis.runs=[]
                if(hashes['/warm.js'])add({'/warm.js':hashes['/warm.js']})
                await Promise.all([api.preloadShim(names),api.preloadShim([...names,...names])])
                const preloaded=[...runs],results={}
                add(hashes)
                const load=name=>api.importShim(name).catch(error=>error)
                for(const name of names){
                    if(name.startsWith('/fallback'))Object.defineProperty(crypto,'subtle',{value:undefined,configurable:true})
                    const [a,b]=await Promise.all([load(name),load(name)])
                    const c=await load(name)
                    if(name.startsWith('/fallback'))delete crypto.subtle
                    results[name]=[a.value??a.name,a===b&&a===c,a.location??null]
                }
                return [preloaded,results,runs]
            }""", [lib, metadata])
            return trace, dict(requests)
        finally:
            page.close()

    def revise(lib):
        requests.clear()
        page = browser.new_page()
        try:
            page.goto(origin, timeout=5000)
            trace = page.evaluate("""async ([lib,changes])=>{
                const api=await import(lib)
                const names=Object.keys(changes)
                const add=index=>{
                    const integrity={}
                    for(const name of names){
                        const key=name==='/relative.js'?'.'+name:location.origin+name
                        integrity[key]=changes[name][index]
                    }
                    const script=document.createElement('script')
                    script.type='importmap'
                    script.text=JSON.stringify({integrity})
                    document.head.append(script)
                }
                globalThis.runs=[]
                const warnings=[]
                console.warn=message=>warnings.push(message)
                const load=name=>api.importShim(name).catch(error=>error)
                add(0)
                const linked=await api.importShim('/ready.js')
                await api.preloadShim(names.filter(name=>name!=='/ready.js'))
                const before=runs.slice()
                Object.defineProperty(crypto,'subtle',{value:undefined,configurable:true})
                add(1)
                await Promise.all([api.preloadShim(names),api.preloadShim(names)])
                const results={}
                for(const name of names){
                    const [a,b]=await Promise.all([load(name),load(name)])
                    results[name]=[a.value??a.name,a===b&&a===await load(name)]
                }
                return {before,runs,results,warnings,stable:linked===await load('/ready.js')}
            }""", [lib, changes])
            return trace, dict(requests)
        finally:
            page.close()

    def transition(lib):
        requests.clear()
        page = browser.new_page()
        try:
            page.goto(origin, timeout=5000)
            trace = page.evaluate("""async ([lib,policies])=>{
                const api=await import(lib)
                const names=Object.keys(policies),results={},runs=globalThis.runs=[]
                for(let i=0;i<3;i++){
                    const integrity={}
                    for(const name of names)if(policies[name][i])integrity[name]=policies[name][i]
                    if(i===2)Object.defineProperty(crypto,'subtle',{value:undefined})
                    const script=document.createElement('script')
                    script.type='importmap'
                    script.text=JSON.stringify({integrity})
                    document.head.append(script)
                    await Promise.all([api.preloadShim(names),api.preloadShim(names)])
                }
                const before=runs.slice()
                const load=name=>api.importShim(name).catch(error=>error)
                for(const name of names){
                    const [a,b]=await Promise.all([load(name),load(name)])
                    results[name]=[a.value??a.name,a===b&&a===await load(name)]
                }
                return {before,results,runs}
            }""", [lib, transitions])
            return trace, dict(requests)
        finally:
            page.close()

    def typed(lib):
        page = browser.new_page()
        try:
            page.goto(origin, timeout=5000)
            return page.evaluate("""async lib=>{
                const {importShim:load}=await import(lib)
                const paths=[],runs=globalThis.runs=[],network=fetch,rows={}
                globalThis.fetch=(url,options)=>{
                    paths.push(new URL(url).pathname)
                    return network(url,options)
                }
                const inspect=async job=>{
                    try{await job;return ['executed']}
                    catch(error){return [error.name,error.response?.status??null]}
                }
                const original=await load('/target.js')
                paths.length=0
                for(const target of ['absent','plain','target','unlinked']){
                    const name='/typed-'+target+'.js'
                    const native=await inspect(import(name+'?native'))
                    const result=await inspect(load(name))
                    rows[target]={native,result,reads:paths.splice(0)}
                }
                // Empty attribute lists remain ordinary JS dependencies.
                await load('/empty.js')
                return {rows,runs,same:original===await load('/target.js')}
            }""", lib)
        finally:
            page.close()

    class PreloadServer(ThreadingHTTPServer):
        # A batch can open more connections than Python's default backlog.
        request_queue_size = len(bodies) + len(routes)

    with PreloadServer(('127.0.0.1', 0), Request) as server:
        origin = 'http://127.0.0.1:' + str(server.server_port)
        worker = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        try:
            reference, upstream = capture('/reference.js', policies)
            local, actual = capture('/import-maps.js', policies)
            pinned_pairs, pinned_reads = capture('/reference.js', pairs)
            local_pairs, reads = capture('/import-maps.js', pairs)
            pinned_changes, pin_reads = revise('/reference.js')
            updates, new_reads = revise('/import-maps.js')
            old, old_reads = transition('/reference.js')
            latest, latest_reads = transition('/import-maps.js')
            pinned_types, types = typed('/reference.js'), typed('/import-maps.js')
            requests.clear()
            page = browser.new_page()
            try:
                page.goto(origin, timeout=5000)
                accepted = page.evaluate("""async hashes=>{
                    const accepted=[]
                    for(const [name,integrity] of Object.entries(hashes)){
                        try{
                            await (await fetch(name,{integrity})).arrayBuffer()
                            accepted.push(name)
                        }catch(error){if(error.name!=='TypeError')throw error}
                    }
                    return accepted
                }""", pairs)
            finally:
                page.close()
        finally:
            server.shutdown()
            worker.join()

    # Both repeated preloads and concurrent imports must share their work.
    for preloaded, results, runs in (reference, local):
        assert preloaded == []
        assert results.keys() == policies.keys()
        assert all(same for _, same, _ in results.values()), results
        assert runs == [value for value, _, _ in results.values() if value != 'TypeError']
        assert results['/redirect.js'] == ['final', True, origin + '/final.js?v=1']
    for name in ('/warm.js', '/bom.js', '/other.js', '/static.js', '/fallback.js', '/redirect.js'):
        assert local[1][name] == reference[1][name], name
    assert reference[2] == ['warm', '茶', 'stripped', 'other', 'static', 'old', 'unsafe',
                            'multi', 'fallback', 'unverified', 'final']
    assert local[2] == ['warm', '茶', 'other', 'static', 'new', 'fallback', 'final']
    for name in ('/invalid.js', '/stripped.js', '/multi.js', '/fallback-bad.js'):
        assert local[1][name][0] == 'TypeError', name

    # The reference hands the static module back to native import. Plasma
    # directly runs the bytes checked against the digest. Only changed,
    # mismatching or locally unverifiable policies require another network read.
    assert upstream == {**once, '/static.js': 2}, upstream
    retry = ('/changed.js', '/invalid.js', '/stripped.js', '/multi.js', '/fallback.js', '/fallback-bad.js')
    assert actual == {**once, **dict.fromkeys(retry, 2)}, actual
    print(browser.browser_type.name, len(policies), 'loopback preload policies,',
          sum(upstream.values()), 'reference and', sum(actual.values()), 'Plasma requests checked', flush=True)

    assert accepted == ['/strongest.js', '/reversed.js', '/equal.js', '/spaces.js',
                        '/fallback-pair.js', '/unknown.js'], accepted
    assert requests == dict.fromkeys(pairs, 1), requests
    assert pinned_reads == dict.fromkeys(pairs, 1), pinned_reads
    for preloaded, results, runs in (pinned_pairs, local_pairs):
        assert preloaded == [] and results.keys() == pairs.keys()
        assert all(same for _, same, _ in results.values()), results
        assert runs == [value for value, _, _ in results.values() if value != 'TypeError']
    assert pinned_pairs[2] == [name[1:-3] for name in pairs], pinned_pairs
    for name in accepted:
        assert local_pairs[1][name] == pinned_pairs[1][name], name
    assert local_pairs[1]['/updated.js'][0] == 'corrected', local_pairs
    for name in ('/blocked.js', '/invalid-pair.js'):
        assert local_pairs[1][name][0] == 'TypeError', name
    retry = ('/blocked.js', '/invalid-pair.js', '/fallback-pair.js', '/unknown.js', '/updated.js')
    assert reads == {**dict.fromkeys(pairs, 1), **dict.fromkeys(retry, 2)}, reads
    print(browser.browser_type.name, len(pairs), 'compound policies,', sum(pinned_reads.values()),
          'reference and', sum(reads.values()), 'Plasma requests checked against native fetch', flush=True)

    for trace in (pinned_changes, updates):
        assert trace['stable'] and trace['before'] == ['ready']
        assert trace['results'].keys() == changes.keys()
        assert all(same for _, same in trace['results'].values()), trace
        assert trace['runs'] == ['ready'] + [
            value for value, _ in trace['results'].values() if value not in ('ready', 'TypeError')
        ], trace
    assert pinned_changes['runs'] == [
        'ready', 'widened', 'reordered', 'omitted', 'narrowed', 'stronger', 'rotation', 'duplicate', 'relative'
    ], pinned_changes
    assert updates['runs'] == [
        'ready', 'widened', 'reordered', 'omitted', 'rotated', 'recover', 'failed', 'duplicate'
    ], updates
    assert pin_reads == {**dict.fromkeys(changes, 1), '/ready.js': 2}, pin_reads
    retry = ('/omitted.js', '/narrowed.js', '/stronger.js', '/rotation.js',
             '/recover.js', '/failed.js', '/relative.js')
    assert new_reads == {**dict.fromkeys(changes, 1), **dict.fromkeys(retry, 2)}, new_reads
    # The reference labels the change rejected and reads the replacement
    # from a normalised key. Relative keys can therefore print undefined.
    assert pinned_changes['warnings'] == [
        f'remix/multiple-import-maps-polyfill: Rejected map integrity override "{origin}{name}" '
        f'from {old} to {"undefined" if name == "/relative.js" else new}.'
        for name, (old, new) in changes.items() if old != new
    ], pinned_changes
    assert updates['warnings'] == [
        f'remix/multiple-import-maps-polyfill: Changed map integrity "{origin}{name}" from {old} to {new}.'
        for name, (old, new) in changes.items() if old != new
    ], updates
    print(browser.browser_type.name, len(changes), 'late integrity policies without Web Crypto,',
          sum(pin_reads.values()), 'reference and', sum(new_reads.values()), 'Plasma requests checked', flush=True)

    for trace in (old, latest):
        assert trace['before'] == []
        assert trace['results'].keys() == transitions.keys()
        assert all(same for _, same in trace['results'].values()), trace
        assert trace['runs'] == [v for v, _ in trace['results'].values() if v != 'TypeError']
    assert old['runs'] == [name[1:-3] for name in transitions], old
    assert latest['runs'] == [
        'preserved', 'computed', 'subset', 'ambiguous', 'replacement',
        'back256', 'back384', 'back512', 'narrow'
    ], latest
    assert old_reads == dict.fromkeys(transitions, 1), old_reads
    # Uncertain initial matches, removal, stronger algorithms and genuinely
    # changed content require a fresh browser SRI check without Web Crypto.
    retry = ('/removed.js', '/mismatch.js', '/ambiguous.js', '/upgrade.js', '/replace.js', '/narrow.js')
    assert latest_reads == {**dict.fromkeys(transitions, 1), **dict.fromkeys(retry, 2),
                            '/new-source.js': 3}, latest_reads
    print(browser.browser_type.name, len(transitions), 'three-stage policies,',
          sum(old_reads.values()), 'reference and', sum(latest_reads.values()), 'Plasma requests checked', flush=True)

    for trace in (pinned_types, types):
        assert trace['runs'] == ['target'] and trace['same'], trace
    for target, row in types['rows'].items():
        expected = pinned_types['rows'][target]
        name = '/typed-' + target + '.js'
        assert row['result'] == row['native'] == expected['native'], (target, row, expected)
        assert row['result'][0] in ('TypeError', 'SyntaxError'), row
        assert row['reads'] == [name], row
        assert expected['reads'] == ([name] if target == 'target' else [name, '/' + target + '.js']), expected
    assert pinned_types['rows']['absent']['result'] == ['TypeError', 404]
    assert pinned_types['rows']['plain']['result'] == ['Error', None]


if __name__ == '__main__':
    import argparse
    from import_maps import bundle
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engines', nargs='+', default=['chromium', 'firefox', 'webkit'])
    with sync_playwright() as playwright:
        for engine in parser.parse_args().engines:
            browser = getattr(playwright, engine).launch()
            try:
                network_preloads(browser, bundle)
                for legacy in (False, True):
                    compare(browser, bundle, legacy)
                    print(engine, 'single' if legacy else 'multiple', 'map mode passed', flush=True)
            finally:
                browser.close()
