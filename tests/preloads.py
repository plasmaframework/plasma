"""Replay import map races and independent preload registries on served modules."""
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from browser_replay import TESTS

sys.path.insert(0, str(TESTS))
import import_maps as maps
import import_map_registration as registration
import import_map_races as races


def inputs(browser, legacy):
    # A hint is best effort. Read one array slot at a time and stop on
    # resolution errors without visiting getters in later slots.
    script = """
        const fetches=[],network=globalThis.fetch
        globalThis.fetch=(url,options)=>{
            fetches.push(new URL(url).pathname)
            return network(url,options)
        }
        const hint=async (label,values)=>{
            try{
                await api.preloadShim(values,undefined,profile)
                trace.push([label,fetches.splice(0)])
            }catch(e){trace.push([label,e.name])}
        }
        await hint('empty',[])
        await hint('holes',[,'/one.js',,'/one.js'])
        const lazy=['/warm.js','unknown','/two.js']
        let calls=0
        Object.defineProperty(lazy,2,{get(){calls++;return '/two.js'}})
        await hint('unresolved',lazy)
        const failed=['/initial/leaf.js','/two.js']
        Object.defineProperty(failed,1,{get(){calls++;throw Error('entry unavailable')}})
        await hint('getter',failed)
        const array=['/two.js','/moved/leaf.js']
        array[Symbol.isConcatSpreadable]=false
        await hint('array',array)
        await hint('repeated',Object.freeze(['/two.js','/initial/leaf.js','/warm.js']))
        trace.push(['read',calls,!!globalThis.ran])
        await step('still usable',()=>load('/warm.js'))
        let started,release,done=false
        const entered=new Promise(resolve=>started=resolve)
        const gate=new Promise(resolve=>release=resolve)
        globalThis.fetch=async (...args)=>{started();await gate;return network(...args)}
        const batch=api.preloadShim(['/initial/here.js','unknown'],undefined,profile).then(()=>{done=true})
        await entered
        await new Promise(resolve=>setTimeout(resolve,0))
        trace.push(['stopped',done])
        release()
        await batch
        await step('held',()=>load('/initial/here.js'))
    """
    def exercise(reference, profile):
        return registration.exercise(browser, reference, legacy, 'const profile=' + profile + ';' + script)
    expected = exercise(True, 'undefined')
    assert expected == {'trace': [
        ['empty', []], ['holes', ['/one.js']], ['unresolved', ['/warm.js']],
        ['getter', ['/initial/leaf.js']], ['array', ['/two.js', '/moved/leaf.js']],
        ['repeated', []], ['read', 1, False], ['still usable', 3],
        ['stopped', True], ['held', 'relative initial']
    ], 'errors': [], 'warnings': []}, expected
    for profile in ('undefined', "{compatibility:'remix-3.5.0'}"):
        actual = exercise(False, profile)
        assert actual == expected, (profile, actual, expected)
    print(browser.browser_type.name, len(expected['trace']), 'preload input observations matched in both modes')


def queue(browser, legacy):
    # Control response headers separately from the body. A stalled body
    # still holds the hint open but must release the network slot.
    script = """
        await load('/one.js')
        const network=globalThis.fetch
        const turn=()=>new Promise(resolve=>setTimeout(resolve,0))
        const names=Array.from({length:104},(_,i)=>'/queue/'+i+'.js')
        const slots=[],started=[]
        let open=0,peak=0,done=false
        globalThis.fetch=async (url,options)=>{
            const name=new URL(url).pathname
            started.push(name)
            peak=Math.max(peak,++open)
            try{
                return await new Promise((resolve,reject)=>slots.push({resolve,reject}))
            }finally{open--}
        }
        const hint=ids=>api.preloadShim(ids,undefined,profile)
        const batch=hint([...names,...names]).then(()=>{done=true})
        await turn()
        trace.push(['full',open,done,started.every((value,i)=>value===names[i])])
        const live=load('/warm.js')
        await turn()
        trace.push(['waiting',open,done,started.length])
        const headers={'content-type':'text/javascript'}
        let finish
        const body=new ReadableStream({start(controller){finish=()=>controller.close()}})
        slots[8].resolve(new Response(body,{headers}))
        for(const [i,release] of [
            [100,()=>slots[5].reject(new TypeError('offline'))],
            [101,()=>slots[9].resolve(new Response('missing',{status:404}))],
            [102,()=>slots[2].resolve(new Response('invalid'))],
            [103,()=>slots[10].resolve(new Response('',{headers}))],
        ]){
            await turn()
            trace.push(['next',started[i],open,done])
            release()
        }
        await turn()
        trace.push(['import',started[104],open,done])
        if(slots.length!==105)throw Error('queued requests did not start')
        for(let i=0;i<104;i++)if(![8,5,9,2,10].includes(i))slots[i].resolve(new Response('',{headers}))
        slots[104].resolve(network('/warm.js'))
        const value=await live
        trace.push(['held body',value,done,peak])
        finish()
        await batch
        const later=[]
        globalThis.fetch=(url,options)=>{
            later.push(new URL(url).pathname)
            return network(url,options)
        }
        await hint(names)
        for(const i of [5,9,2]){
            try{await load(names[i]);trace.push(['unexpected success',i])}
            catch(error){trace.push([i,error.name,error.response?.status??null])}
        }
        trace.push(['settled',done,open,started.length,await load('/two.js'),later])
    """
    def exercise(reference, profile):
        return registration.exercise(browser, reference, legacy, 'const profile=' + profile + ';' + script)
    expected = exercise(True, 'undefined')
    assert expected == {'trace': [
        ['full', 100, False, True], ['waiting', 100, False, 100],
        *[['next', f'/queue/{index}.js', 100, False] for index in range(100, 104)],
        ['import', '/warm.js', 100, False], ['held body', 3, False, 100],
        [5, 'TypeError', None], [9, 'TypeError', 404], [2, 'Error', None],
        ['settled', True, 0, 105, 2, ['/two.js']]
    ], 'errors': [], 'warnings': []}, expected
    for profile in ('undefined', "{compatibility:'remix-3.5.0'}"):
        actual = exercise(False, profile)
        assert actual == expected, (profile, actual, expected)
    print(browser.browser_type.name, '100 fetch slots, four queued hints and a live import matched in both modes')


def overlapping_imports(browser):
    # A callable "then" export runs once per native import. Resolve one
    # caller while the other is held, without relying on browser timing.
    sources = {
        '/leaf.js': 'export const later = name => import(name)',
        '/parent.js': """
            import * as leaf from './leaf.js'
            export { leaf }
            globalThis.entered()
            await globalThis.wait
        """,
        '/pending.js': """
            globalThis.runs++
            export function then(resolve, reject) {
                const n = globalThis.pending.push({ resolve, reject })
                if (n === 2) globalThis.started()
                if (n === 3) resolve('again')
            }
            export const later = name => import(name)
        """,
    }
    page = browser.new_page()
    reads = []

    def serve(route):
        path = urlsplit(route.request.url).path
        if path == '/':
            return route.fulfill(content_type='text/html', body='<!doctype html>')
        if path in ('/module-lexer.js', '/import-maps.js'):
            return route.fulfill(content_type='text/javascript', path=Path('src') / path[1:])
        if path in sources:
            reads.append(path)
            return route.fulfill(content_type='text/javascript', body=sources[path])
        return route.fulfill(status=404)

    try:
        page.route('https://maps.invalid/**', serve)
        page.goto('https://maps.invalid/')
        result = page.evaluate("""async () => {
            const api = await import('/import-maps.js')
            await api.detectMultipleImportMapSupport()
            globalThis.runs = 0
            globalThis.pending = []
            const started = new Promise(resolve => globalThis.started = resolve)
            const created = [], revoked = []
            const create = URL.createObjectURL, revoke = URL.revokeObjectURL
            URL.createObjectURL = function(blob) {
                const url = create.call(this, blob)
                created.push(url)
                return url
            }
            URL.revokeObjectURL = function(url) {
                revoked.push(url)
                return revoke.call(this, url)
            }
            const load = () => api.importShim('/pending.js')
            const both = [load(), load()]
            const results = Promise.allSettled(both)
            async function ready(promise) {
                let timer
                try {
                    return await Promise.race([promise, new Promise((_, reject) => {
                        timer = setTimeout(() => reject(Error('Import did not reach its checkpoint')), 5000)
                    })])
                } finally { clearTimeout(timer) }
            }
            await ready(started)
            pending[0].resolve('first')
            const first = await Promise.race(both)
            const early = revoked.length
            const error = Error('second')
            pending[1].reject(error)
            const failed = (await results).some(item => item.reason === error)
            const released = revoked.length === 1 && revoked[0] === created[0]
            const again = await ready(load())
            const single = { first, early, failed, released, again, runs,
                             created: created.length, revoked: revoked.length }

            // One import can finish while the other graph still needs a shared module.
            created.length = revoked.length = 0
            const entered = new Promise(resolve => globalThis.entered = resolve)
            let release
            globalThis.wait = new Promise(resolve => release = resolve)
            const graph = api.importShim('/parent.js')
            await ready(entered)
            const leaf = await ready(api.importShim('/leaf.js'))
            const during = revoked.length
            release()
            const same = (await graph).leaf === leaf
            return { single, during, same, count: created.length,
                     complete: revoked.length === 2 && created.every(url => revoked.includes(url)) }
        }""")
        single = dict(first='first', early=0, failed=True, released=True,
                      again='again', runs=1, created=1, revoked=1)
        assert result == dict(single=single, during=0, same=True, count=2, complete=True), result
        assert reads == ['/pending.js', '/parent.js', '/leaf.js'], reads
        print(browser.browser_type.name, 'overlapping native imports settled separately with one URL release')
    finally:
        page.close()


def versioned(browser):
    # Start with a complete map. One version serves an out-of-date file.
    # Recover with a fresh URL and name without replacing the live editor.
    old, new = races.module('original'), races.module('updated')
    sources = {'/editor.1.js': old, '/editor.2.js': old, '/editor.3.js': new}
    initial = {
        'imports': {'editor': '/editor.1.js', 'preview': '/editor.2.js'},
        'integrity': {'/editor.1.js': races.digest(old), '/editor.2.js': races.digest(new)},
    }
    update = {'imports': {'fixed': '/editor.3.js'}, 'integrity': {'/editor.3.js': races.digest(new)}}
    html = '<!doctype html><script type="importmap">' + json.dumps(initial) + '</script>'

    def exercise(pinned, profile=None):
        page = browser.new_page()
        errors, reads = [], []
        page.on('pageerror', lambda err: errors.append(str(err)))

        def serve(route):
            path = urlsplit(route.request.url).path
            if path == '/':
                return route.fulfill(content_type='text/html', body=html)
            if path == '/reference.js':
                return route.fulfill(content_type='text/javascript', body=maps.bundle)
            if path in ('/module-lexer.js', '/import-maps.js'):
                return route.fulfill(content_type='text/javascript', path=Path('src') / path[1:])
            if path in sources:
                reads.append(path)
                return route.fulfill(content_type='text/javascript', body=sources[path])
            return route.fulfill(status=404)

        try:
            page.route('https://maps.invalid/**', serve)
            page.goto('https://maps.invalid/')
            result = page.evaluate("""async ([path,profile,update])=>{
                const api=await import(path)
                const base=location.href
                const hint=name=>api.preloadShim(name,base,profile??undefined)
                globalThis.runs=[]
                await hint(['editor','preview'])
                const before=[...runs]
                const editor=await api.importShim('editor',base)
                const preview=()=>editor.later('preview').then(mod=>mod.value,error=>error.name)
                const failure=await preview()
                const kept=[...runs]
                const map=document.createElement('script')
                map.type='importmap'
                map.text=JSON.stringify(update)
                document.head.append(map)
                await hint('fixed')
                const [a,b]=await Promise.all([editor.later('fixed'),api.importShim('./editor.3.js',base)])
                return {before,original:editor.value,failure,kept,fixed:a.value,shared:a===b,
                        stable:editor===await api.importShim('editor',base),retry:await preview(),runs}
            }""", ['/reference.js' if pinned else '/import-maps.js', profile, update])
            return result, sorted(reads), errors
        finally:
            page.close()

    expected = exercise(True)
    assert expected[:2] == ({
        'before': [], 'original': 'original', 'failure': 'TypeError', 'kept': ['original'],
        'fixed': 'updated', 'shared': True, 'stable': True, 'retry': 'TypeError',
        'runs': ['original', 'updated'],
    }, sorted(sources)), expected
    # WebKit also emits a page diagnostic for the rejected resource.
    if browser.browser_type.name == 'webkit':
        diagnostic, = expected[2]
        assert 'editor.2.js' in diagnostic and 'access control checks' in diagnostic, diagnostic
    else:
        assert expected[2] == [], expected
    for profile in (None, {'compatibility': 'remix-3.5.0'}):
        actual = exercise(False, profile)
        assert actual == expected, (profile, actual, expected)
    print(browser.browser_type.name, 'versioned preload, rejected stale file and recovery matched in both modes')


def compare(browser, legacy):
    # Keep the original registration comparison, including the default
    # linked module reuse, independent of the explicit profile.
    script = registration.preloads.replace('api.preloadShim(', 'hint(')
    script += """
        await Promise.all([hint('/one.js'),hint('/one.js'),hint('/warm.js'),hint('/two.js')])
        trace.push(['again',paths.splice(0)])
        await step('existing',()=>load('/one.js'))
        const first=await api.importShim('/linked.js')
        paths.length=0
        await Promise.all([hint('/linked.js'),hint('/linked.js'),hint(['/linked.js','/absent.js'])])
        trace.push(['concurrent',paths.splice(0),first===await api.importShim('/linked.js')])
    """
    def exercise(reference, options):
        start = "globalThis.count=0;const hint=name=>api.preloadShim(name,undefined," + options + ");"
        return registration.exercise(browser, reference, legacy, start + script)
    expected = exercise(True, 'undefined')
    assert expected['trace'][-4:] == [
        ['linked', ['/one.js']], ['again', []], ['existing', 1], ['concurrent', ['/linked.js'], True]
    ], expected
    actual = exercise(False, "{compatibility:'remix-3.5.0'}")
    assert actual == expected, (actual, expected)
    print(browser.browser_type.name, len(actual['trace']), 'separate preload observations matched')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    assert Path('src/import-maps.js').is_file()
    with sync_playwright() as pw:
        for name in sys.argv[1:]:
            with getattr(pw, name).launch() as browser:
                print(name, browser.version)
                modes = (True,) if name == 'firefox' else (False, True)
                for legacy in modes:
                    inputs(browser, legacy)
                    queue(browser, legacy)
                overlapping_imports(browser)
                versioned(browser)
                races.network_preloads(browser, maps.bundle)
                for legacy in modes:
                    compare(browser, legacy)
                    races.compare(browser, maps.bundle, legacy)
                    print(name, 'single' if legacy else 'multiple', 'map mode and pending graph passed')
