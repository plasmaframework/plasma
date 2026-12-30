"""Exercise map registration, script bases and response URLs without external requests."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from import_maps import bundle

sources = {
    '/entry.js': "import {value} from 'added';export {value}",
    '/warm.js': 'globalThis.ran=true;export const value=3',
    '/one.js': 'export const value=1',
    '/two.js': 'export const value=2',
    '/initial/leaf.js': "export const value='initial'",
    '/moved/leaf.js': "export const value='moved'",
    '/initial/here.js': "export const value='relative initial'",
    '/moved/here.js': "export const value='relative moved'",
    '/final/leaf.js': "export const value='destination'",
    '/final/meta.js': """
        export const meta=import.meta
        export const read=()=>[import.meta.url,import.meta.resolve('./leaf.js')]
        export const value=async()=> (await import('./leaf.js')).value
        export const get=(id,opts)=>import(id,opts)
    """,
    '/final/absent.js': "import './missing.js'",
    '/final/bad.js': "import './text.js'",
    '/final/text.js': "plain",
    '/style.css': 'a{color:blue}',
    '/initial/used.js': 'globalThis.missed=true;export const value=10;export const next=()=>import("after")',
    '/initial/block.js': "export const value=11;export const next=()=>import('after')",
    '/moved/block.js': "export const value=12;export const next=()=>import('after')",
    '/never.js': 'globalThis.unknown=true;export const value=4',
    '/linked.js': 'globalThis.count++;export const value=globalThis.count;export const load=id=>import(id)',
    '/data.json':'{"answer":42}',
}

def exercise(browser, pinned, legacy, script):
    page = browser.new_page()
    page.set_default_timeout(6000)
    def serve(route):
        path = urlsplit(route.request.url).path
        if path == '/initial/':
            return route.fulfill(content_type='text/html', body='<!doctype html><title>Maps</title>')
        if path == '/pinned.js':
            return route.fulfill(content_type='text/javascript', body=bundle)
        if path in ('/import-maps.js', '/module-lexer.js'):
            return route.fulfill(content_type='text/javascript', path=Path('src') / path[1:])
        if path not in sources:
            return route.fulfill(status=404, body='missing')
        mime = { '/data.json':'application/json', '/style.css':'text/css', '/final/text.js':'text/plain' }
        return route.fulfill(content_type=mime.get(path, 'text/javascript'), body=sources[path])

    page.route('https://**/*', serve)
    try:
        page.goto('https://maps.invalid/initial/')
        return page.evaluate("""async ([legacy,path])=>{
            if(legacy){
                for(const key of ['append','appendChild']){
                    const original=Element.prototype[key]
                    Element.prototype[key]=function(...nodes){
                        for(const node of nodes)if(node.tagName==='IFRAME')node.setAttribute('sandbox','')
                        return original.apply(this,nodes)
                    }
                }
            }
            const api=await import(path)
            if(await api.detectMultipleImportMapSupport()===legacy)throw Error('unexpected support probe')
            const trace=[],warnings=[],errors=[]
            const step=async (name,run)=>{
                try{trace.push([name,await run()])}
                catch(error){trace.push([name,error.name,error.message,error.response?.status??null])}
            }
            const add=(map,where=document.head)=>{
                const script=document.createElement('script')
                script.type='importmap'
                script.text=typeof map==='string'?map:JSON.stringify(map)
                where.append(script)
                return script
            }
            const load=async (specifier,parent)=>(await api.importShim(specifier,parent)).value
            const native=async (specifier,parent)=>(await api.importModule(specifier,parent)).value
            const warn=console.warn
            console.warn=(...args)=>warnings.push(args)
            globalThis.reportError=error=>errors.push([error.name,error.message])
            try{
        """ + script + """
            }finally{console.warn=warn}
            return {trace,errors,warnings}
        }""", [legacy, '/pinned.js' if pinned else '/import-maps.js'])
    finally:
        page.close()


install = """
            await step('plain',()=>load('/one.js'))
            await step('empty parent',()=>load('./here.js',''))
            if(legacy){
                document.head.insertAdjacentHTML('beforeend','<script type=importmap>{"imports":{"added":"/two.js"}}</script>')
                await step('first late map',()=>load('/entry.js'))
            }
            await step('same task',()=>{
                const promise=load('fresh')
                add({imports:{fresh:'/one.js'}})
                return promise
            })
            const network=globalThis.fetch
            globalThis.fetch=(url,opts)=>{
                if(new URL(url).pathname==='/warm.js')globalThis.fetched=true
                return network(url,opts)
            }
            await step('same turn preload',async()=>{
                const request=api.preloadShim('future')
                add({imports:{future:'/warm.js'}})
                await request
                return [!!globalThis.fetched,!!globalThis.ran]
            })
            await step('after preload',()=>load('future'))
            const base=document.createElement('base')
            base.href='/moved/'
            document.head.append(base)
            add({imports:{current:'./leaf.js',bad:'unknown',fresh:'/two.js'},scopes:{'./':{scoped:'./leaf.js'}}})
            add({imports:{alias:'current'}})
            for(const [kind,read] of [['native',native],['shim',load]]){
                await step(kind+' relative',()=>read('./here.js'))
                await step(kind+' first',()=>read('fresh'))
                await step(kind+' mapped',()=>read('current'))
                await step(kind+' alias',()=>read('alias'))
                for(const name of ['initial','moved']){
                    await step(kind+' '+name,()=>read('scoped',location.origin+'/'+name+'/app.js'))
                }
            }
            add('{bad')
            await step('after invalid',()=>load('fresh'))
"""


redirect = """
            const fetchOriginal=globalThis.fetch
            globalThis.fetch=(url,opts)=>{
                const path=new URL(url).pathname
                if(path.startsWith('/alias1/')||path.startsWith('/alias2/')){
                    return fetchOriginal('/final/'+path.split('/').pop(),opts)
                }
                return fetchOriginal(url,opts)
            }
            const first=await api.importShim('/alias1/meta.js')
            const second=await api.importShim('/alias2/meta.js')
            await step('identity',()=>[first===second,first.meta===second.meta,first.meta===first.meta])
            await step('meta shape',()=>[Object.keys(first.meta),Object.getPrototypeOf(first.meta)===Object.prototype])
            await step('resolved',()=>first.read())
            await step('parent',()=>first.meta.resolve('./leaf.js',new URL('/initial/here.js',location.href)))
            await step('call',()=>first.meta.resolve.call({url:location.href},'./leaf.js'))
            first.meta.url=new URL('/moved/changed.js',location.href).href
            await step('changed',()=>first.read())
            await step('untouched',()=>second.read())
            await step('dynamic',()=>first.value())
            await step('status',()=>load('/alias1/absent.js'))
            await step('type',()=>load('/alias1/bad.js'))
            await step('missing alias',()=>first.get('missing'))
            await step('typed',async()=>{
                const values=await Promise.all([1,2].map(()=>first.get('/data.json',{with:{type:'json'}})))
                return [values[0]===values[1],values[0].default===values[1].default,values[0].default.answer]
            })
            await step('get attributes once',async()=>{
                let reads=0
                const value=await first.get('/data.json',{get with(){
                    if(++reads>1)throw Error('duplicate read')
                    return {type:'json'}
                }})
                return [reads,value.default.answer]
            })
            await step('rejected attributes',async()=>{
                const result=first.get('/data.json',{get with(){throw Error('invalid attributes')}})
                return result.catch(error=>error.message)
            })
            await step('stylesheet',async()=>{
                try{
                    const opts={with:{type:'css'}}
                    const a=await first.get('/style.css',opts),b=await first.get('/style.css',opts)
                    return [a===b,a.default===b.default,a.default.cssRules.length]
                }catch(error){return error.name}
            })
            await step('unknown',async()=>{
                try{return (await first.get('/never.js',{with:{type:'other'}})).value}
                catch(error){return error.name}
            })
            trace.push(['executed',!!globalThis.unknown])
"""


attributes = """
            const {get:shim}=await api.importShim('/final/meta.js')
            let index=0
            const options=[
                ['primitive',1],['null',null],['null attributes',{with:null}],
                ['boolean attributes',{with:false}],['string attributes',{with:'json'}],
                ['unknown type',{with:{type:'other'}}],['javascript type',{with:{type:'javascript'}}],
                ['numeric type',{with:{type:1}}],['extra key',{with:{extra:'hello'}}],
                ['callable options',Object.assign(()=>{}, {with:{type:'other'}})],
                ['callable attributes',{with:Object.assign(()=>{}, {type:'other'})}],
                ['json mismatch',{with:{type:'json'}}],
                ['inherited type',{with:Object.create({type:'other'})}],
                ['hidden type',{with:Object.defineProperty({},'type',{value:'other'})}],
                ['ignored symbol',{with:{get [Symbol()](){throw Error('read symbol')}}}],
                ['type getter',{with:{get type(){throw Error('read type')}}}]
            ]
            // A distinct URL for every import makes actual execution observable
            // independently from the resolved value or exception.
            for(const [name,opts] of options){
                const row=[name]
                for(const load of [(id,opts)=>import(id,opts),shim]){
                    globalThis.unknown=false
                    try{row.push((await load('/never.js?'+(++index),opts)).value)}
                    catch(error){row.push(error.name)}
                    row.push(globalThis.unknown)
                }
                trace.push(row)
            }
            for(const mode of ['coercion','symbol','throwing','mutated']){
                const row=[mode]
                for(const load of [(id,opts)=>import(id,opts),shim]){
                    globalThis.unknown=false
                    const events=[]
                    let path='/never.js?'+(++index)
                    const key={toString(){
                        events.push('key')
                        if(mode==='throwing')throw Error('stop')
                        return path
                    }}
                    const opts={get with(){
                        events.push('with')
                        return {get type(){events.push('type');return 'other'}}
                    }}
                    try{
                        const promise=load(mode==='symbol'?Symbol():key,mode==='mutated'?undefined:opts)
                        events.push('returned')
                        path='/absent.js'
                        events.push((await promise).value)
                    }catch(error){events.push(error.name)}
                    row.push(events,globalThis.unknown)
                }
                trace.push(row)
            }
"""


lifetime = """
            const first=add({imports:{kept:'/one.js'}})
            add('{invalid')
            await step('native',()=>native('kept'))
            trace.push(['before shim',errors.length])
            first.remove()
            await step('shim after removal',()=>load('kept'))
            await step('native after removal',()=>native('kept'))
            await step('empty key',()=>load(''))
"""


linked_types = """
            const {get}=await api.importShim('/final/meta.js')
            const opts={with:{type:'unknown'}}
            const attempt=async id=>{
                try{return (await get(id,opts)).value}
                catch(error){return error.name}
            }
            globalThis.count=0
            add({imports:{linked:'/linked.js'}})
            const [a,b]=await Promise.all([get('linked'),get('/linked.js')])
            trace.push(['linked',a===b,a.value,count])
            trace.push(['unknown after link',await attempt('linked'),count])
            trace.push(['recovered',a===await get('/linked.js'),count])
            const fresh='/linked.js?fresh'
            trace.push(['unknown before link',await attempt(fresh),count])
            const second=await get(fresh)
            trace.push(['fresh',second!==a,second.value,count])
            const [plain,unknown]=await Promise.all([get(fresh),attempt(fresh)])
            trace.push(['concurrent',plain===second,unknown,count])
"""

transient = """
            // Allow the fallback runtime to start after the feature probe.
            await new Promise(resolve=>setTimeout(resolve,0))
            const old=add({imports:{kept:'/one.js'},scopes:{'/src/':{kept:'/two.js'}}})
            old.remove()
            await step('shim',()=>load('kept'))
            await step('scope',()=>load('kept',location.origin+'/src/app.js'))
            await step('native',()=>native('kept'))
            const current=add({imports:{alias:'kept',ok:'/two.js'}})
            current.remove()
            await step('alias',()=>load('alias'))
            await step('ok',()=>load('ok'))
"""


scopes = """
            const paths=['/some/sub/real.js','/some/sub/real.js?rev=1','/some/unique.js','/some/raw/x.js']
            const parents=paths.map(path=>location.origin+path)
            add({imports:{value:'/warm.js'},scopes:{
                '/some/':{value:'/one.js',fallback:'/one.js'},
                '/some/sub/':{value:'/two.js',fallback:'/two.js'}
            }})
            const meta=(await api.importShim('/final/meta.js')).meta
            const resolve=(key,parent)=>new URL(meta.resolve(key,parent)).pathname
            await step('before',()=>parents.map(parent=>resolve('value',parent)))
            add({scopes:{
                '/some/sub/real.js':{exact:'/final/leaf.js'},
                '/some/raw':{exact:'/initial/leaf.js'},
                '/some/raw/x.js':{fallback:'/warm.js'},
                '/some/unique.js':{exact:'/one.js'}
            }})
            // Wait for both map observers before querying synchronous metadata.
            await api.preloadShim([])
            await step('after',()=>parents.map(parent=>resolve('value',parent)))
            for(const read of [load,native]){
                for(const parent of parents){
                    for(const key of ['value','fallback','exact']){
                        await step(key,()=>read(key,parent))
                    }
                }
            }
"""


preloads = """
            const paths=[],network=globalThis.fetch
            globalThis.fetch=(url,options)=>{
                paths.push(new URL(url).pathname)
                return network(url,options)
            }
            await api.preloadShim(['/warm.js','missing','/two.js'])
            await api.preloadShim('/warm.js')
            trace.push(['unresolved',paths.splice(0),!!globalThis.ran])
            await step('missing',()=>load('missing'))
            await step('warm',()=>load('/warm.js'))
            paths.length=0
            await api.preloadShim(['/absent.js','/two.js'])
            trace.push(['failed fetch',paths.splice(0).sort()])
            await step('two',()=>load('/two.js'))
            await step('one',()=>load('/one.js'))
            paths.length=0
            await api.preloadShim('/one.js')
            trace.push(['linked',paths.splice(0)])
"""


security = """
            const wrong='sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
            const first=add({integrity:{'./used.js':wrong}})
            await step('activate native',()=>native('/one.js'))
            first.remove()
            const base=document.createElement('base')
            base.href='/moved/'
            document.head.append(base)
            add({integrity:{'./block.js':wrong}})
            for(const path of ['/initial/used.js','/initial/block.js','/moved/block.js']){
                await step(path,async()=>{try{return await load(path)}catch(error){return error.name}})
            }
            trace.push(['executed',!!globalThis.missed])
"""


def compare(browser, scenario, legacy=False):
    expected = exercise(browser, True, legacy, scenario)
    actual = exercise(browser, False, legacy, scenario)
    assert actual['warnings'] == expected['warnings'], (actual, expected)
    assert actual['errors'] == expected['errors'], (actual, expected)
    rows = actual['trace']
    values = {row[0]: row[1] for row in rows}

    if scenario == security:
        # Preserve early policy acquisition, including an observed, then removed
        # map. Relative digests cover both bases when the document has moved.
        assert expected['trace'] == [
            ['activate native', 1], ['/initial/used.js', 10],
            ['/initial/block.js', 'TypeError'], ['/moved/block.js', 12], ['executed', True]
        ], expected
        assert rows == [
            ['activate native', 1], ['/initial/used.js', 'TypeError'],
            ['/initial/block.js', 'TypeError'], ['/moved/block.js', 'TypeError'], ['executed', False]
        ], actual
    elif scenario == redirect:
        assert rows[:-2] == expected['trace'][:-2], (actual, expected)
        assert values['identity'] == [False, False, True]
        assert values['dynamic'] == 'destination'
        assert values['untouched'] == ['https://maps.invalid/final/meta.js', 'https://maps.invalid/final/leaf.js']
        assert values['changed'] == ['https://maps.invalid/moved/changed.js', 'https://maps.invalid/moved/leaf.js']
        assert values['status'] == 'TypeError' and values['type'] == 'Error'
        assert values['typed'] == [False, True, 42]
        assert values['get attributes once'] == [1, 42]
        assert values['rejected attributes'] == 'invalid attributes'
        assert values['stylesheet'] == ('TypeError' if browser.browser_type.name == 'webkit' else [False, True, 1])
        # The reference treats an unknown type as JavaScript. Keep browser
        # validation here, including proof that the script did not execute.
        assert expected['trace'][-2:] == [['unknown', 4], ['executed', True]], expected
        assert rows[-2:] == [['unknown', 'TypeError'], ['executed', False]], actual
    elif scenario == attributes:
        # An unsupported attribute or invalid options object must not execute
        # the module. The reference treats these eleven cases as JavaScript.
        for (_, *native), (_, *local) in zip(expected['trace'], rows, strict=True):
            assert local[:2] == native[:2] == local[2:], (expected, actual)
        assert [row[1:] for row in expected['trace'][:11]] == [['TypeError', False, 4, True]] * 11
        assert rows[11:16] == expected['trace'][11:16], actual
        assert [row[1:3] for row in rows[11:16]] == [
            ['TypeError', False], [4, True], [4, True], [4, True], ['Error', False]
        ]
        assert [row[1:3] for row in rows[16:]] == [
            [['key', 'with', 'type', 'returned', 'TypeError'], False],
            [['returned', 'TypeError'], False],
            [['key', 'returned', 'Error'], False],
            [['key', 'returned', 4], True]
        ]
        assert [row[3:] for row in expected['trace'][16:]] == [
            [['with', 'type', 'returned', 'TypeError'], False],
            [['with', 'type', 'returned', 'TypeError'], False],
            [['with', 'type', 'returned', 'TypeError'], False],
            [['returned', 'TypeError'], False]
        ]
    elif scenario == scopes:
        assert rows == expected['trace'], (actual, expected)
        assert rows[:2] == [
            ['before', ['/two.js', '/two.js', '/one.js', '/one.js']],
            ['after', ['/one.js', '/two.js', '/warm.js', '/warm.js']]
        ]
        for at, missing in [(2, 'Error'), (14, 'Error' if legacy else 'TypeError')]:
            assert [row[1] for row in rows[at:at+12]] == [
                1, 1, 'destination', 2, 2, missing, 3, 1 if at == 2 or legacy else missing, 1, 3, 3, 'initial'
            ], rows
        assert not actual['errors'] and not actual['warnings']
    elif scenario == linked_types:
        # Browser validation still applies when the JavaScript namespace
        # already exists. Rejecting an invalid request cannot poison it.
        assert expected['trace'] == [
            ['linked', True, 1, 1], ['unknown after link', 1, 1], ['recovered', True, 1],
            ['unknown before link', 2, 2], ['fresh', True, 2, 2], ['concurrent', True, 2, 2]
        ], expected
        assert rows == [
            ['linked', True, 1, 1], ['unknown after link', 'TypeError', 1], ['recovered', True, 1],
            ['unknown before link', 'TypeError', 1], ['fresh', True, 2, 2], ['concurrent', True, 'TypeError', 2]
        ], actual
    elif scenario == transient:
        assert rows == expected['trace'], (actual, expected)
        assert values == {'shim': 1 if legacy else 'Error', 'scope': 2 if legacy else 'Error',
                          'native': 1, 'alias': 1 if legacy else 'Error', 'ok': 2}
        assert len(actual['warnings']) == (0 if legacy else 1)
        assert not actual['errors']
    elif scenario == preloads:
        assert rows[:-1] == expected['trace'][:-1] == [
            ['unresolved', ['/warm.js'], False],
            ['missing', 'Error', "Unable to resolve specifier 'missing' imported from https://maps.invalid/initial/", None],
            ['warm', 3], ['failed fetch', ['/absent.js', '/two.js']], ['two', 2], ['one', 1]
        ], (actual, expected)
        # The pinned preload cache is separate from its module registry.
        assert expected['trace'][-1] == ['linked', ['/one.js']], expected
        assert rows[-1] == ['linked', []], actual
        assert not actual['errors'] and not actual['warnings']
    elif scenario == lifetime:
        assert rows == expected['trace'] == [
            ['native', 1], ['before shim', 0],
            ['shim after removal', 'Error', "Unable to resolve specifier 'kept' imported from https://maps.invalid/initial/", None],
            ['native after removal', 1],
            ['empty key', 'Error', "Unable to resolve specifier '' imported from https://maps.invalid/initial/", None]
        ], (actual, expected)
        assert len(actual['errors']) == 1
    else:
        assert rows == expected['trace'], (actual, expected)
        assert values['same task'] == values['after invalid'] == 1
        assert values['same turn preload'] == [True, False]
        assert values['after preload'] == 3
        assert values['empty parent'] == 'relative initial'
        assert values['native alias'] == values['native mapped'] == ('initial' if legacy else 'moved')
        assert values['shim alias'] == values['shim mapped'] == values['shim initial'] == 'initial'
        assert values['shim moved'] == 'Error'
        if legacy:
            assert values['first late map'] == 2
        assert len(actual['errors']) == 1 and len(actual['warnings']) == 4
    return len(rows)


def network_redirects(browser):
    """Exercise Location processing in the browser with no request interception."""
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread

    routes = {
        '/': ('text/html', '<!doctype html><title>Module redirects</title>'),
        '/reference.js': ('text/javascript', bundle),
        '/import-maps.js': ('text/javascript', Path('src/import-maps.js').read_text()),
        '/module-lexer.js': ('text/javascript', Path('src/module-lexer.js').read_text()),
        '/final/leaf.js': ('text/javascript', sources['/final/leaf.js']),
        '/final/module.js': ('text/javascript', """
            import {value} from './leaf.js'
            export const meta=import.meta
            export const initial=[value,import.meta.url,import.meta.resolve('./leaf.js')]
            export async function later(){return (await import('./leaf.js')).value}
        """),
        '/final/bad.js': ('text/javascript', sources['/final/bad.js']),
        '/final/text.js': ('text/plain', 'not a script'),
        '/final/absent.js': ('text/javascript', sources['/final/absent.js']),
    }
    moves = {
        '/first.js': (301, '/hop/next.js'),
        '/hop/next.js': (302, '../final/module.js?version=1'),
        '/second.js': (303, '/final/module.js?version=1'),
        '/wrong-type.js': (307, '/final/bad.js'),
        '/missing.js': (308, '/final/absent.js'),
    }
    class Request(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            path = urlsplit(self.path).path
            if path in moves:
                status, location = moves[path]
                self.send_response(status)
                self.send_header('Location', location)
                payload = b''
            else:
                self.send_response(200 if path in routes else 404)
                mime, body = routes.get(path, ('text/plain', 'missing'))
                self.send_header('Content-Type', mime)
                payload = body.encode()
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    with ThreadingHTTPServer(('127.0.0.1', 0), Request) as server:
        origin = 'http://127.0.0.1:' + str(server.server_port)
        worker = Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        try:
            total = 0
            for method in ('importModule', 'importShim'):
                traces = []
                for lib in ('/reference.js', '/import-maps.js'):
                    page = browser.new_page()
                    try:
                        page.goto(origin, timeout=5000)
                        traces.append(page.evaluate("""async ([lib,method])=>{
                            const load=(await import(lib))[method]
                            const first=await load('/first.js')
                            const second=await load('/second.js')
                            const repeat=await load('/first.js')
                            const out=[first.initial,second.initial,first===repeat,first===second,
                                first.meta===second.meta,await first.later(),await second.later()]
                            for(const id of ['/wrong-type.js','/missing.js']){
                                try{await load(id);out.push('unexpected success')}
                                catch(error){out.push([error.name,error.message,error.response?.status??null])}
                            }
                            return out
                        }""", [lib, method]))
                    finally:
                        page.close()
                reference, local = traces
                target = ['destination', origin+'/final/module.js?version=1', origin+'/final/leaf.js']
                assert reference[:7] == [target, target, True, False, False, 'destination', 'destination'], reference
                assert all(isinstance(failure, list) and failure[0] in ('Error','TypeError')
                           for failure in reference[7:]), reference
                assert local == reference, (method, local, reference)
                total += len(local)
            return total
        finally:
            server.shutdown()
            worker.join()


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engines', nargs='+', choices=['chromium', 'firefox', 'webkit'],
                        default=['chromium', 'firefox', 'webkit'])
    engines = parser.parse_args().engines
    with sync_playwright() as playwright:
        for engine in engines:
            browser = getattr(playwright, engine).launch()
            try:
                total = sum(compare(browser, scenario, legacy)
                            for legacy in (False, True) for scenario in (install, transient, preloads, scopes, linked_types))
                total += sum(compare(browser, scenario) for scenario in (lifetime, redirect, security, attributes))
                total += network_redirects(browser)
                print(engine, total, 'map registration, metadata and security observations checked', flush=True)
            finally:
                browser.close()
