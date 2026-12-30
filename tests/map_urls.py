"""Compare public module names before and after URL serialisation."""
import json
import sys
from unittest.mock import patch

from playwright.sync_api import sync_playwright

from browser_replay import TESTS

sys.path.insert(0, str(TESTS))
import import_map_registration as registration
from import_map_races import digest


ADDRESSES = """
    add({imports:{
        lamps:'/one.js', 'p/':'/initial/','./file.js':'/red.js',
        book:'./Über File.js', bare:'./note.js?data=12 34#end',
        styles:'./stuff/a b.css', 'timetable/':'/schedule/',
        item: '/app.js?day=Thu#day', '地図':'/海.js',
    }, scopes:{'/final/':{'here':'./here.js'}, '/z/':{'here':'./z.js'}}})
    const {meta} = await api.importShim('/final/meta.js')
    const ids=['.','..','./../','../../','/','./','./file.js','../initial/file.js','p/leaf.js','p/a b.js',
        'lamps','here','../..//dir/main.js','./foo//part.mjs','../a//b/../c.js','./index.js?next=../x',
        './x?from=1#start','/x?tag=hello world','./card.js#full screen','./カード/写真.js','./blå.js',
        './a b.js','//Example.invalid:443/group/./main.js','HTTPS://Example.invalid:443/item.js',
        'data:text/plain,x y','blob:https://app.invalid/07','missing','bare','book','styles','item',
        '地図','timetable/港.js','./leaf.js?path=local/one/../two','./leaf.js#path=src/../main',
        'p/inner/../later.js','p/../next.js','?next','./end.', '../end/..','./sub/..',
        'https://maps.invalid:443/initial/file.js','./mail%20box.js','./old/%2e/new.js']
    for (const parent of [undefined, location.href,'https://maps.invalid/z/index.js?day=12#late',
            new URL('https://maps.invalid/initial/'), 'https://maps.invalid/initial/page.js',
            'https://maps.invalid/a/b/?onday=mon#with']) {
        for (const id of ids) {
            await step([id,parent?.href??parent],()=>meta.resolve(id,parent))
        }
    }
"""

ALIASES = """
    add({imports:{mixed:'./dir//../leaf.js',other:'./a//b/../../leaf.js','./x//leaf.js':'/one.js','./hi there.js':'/two.js',wide:'HTTPS://MAPS.invalid:443/one.js',space:'./a b.js',slug:'./a%20b.js',snow:'./雪.js'},
        scopes:{'/first visit/':{title:'/two.js'},'./all/':{title:'/one.js'}}})
    const {meta}=await api.importShim('/final/meta.js')
    for (const p of [location.href, 'https://maps.invalid/first visit/thing.js',
         'https://maps.invalid/first%20visit/thing.js','https://maps.invalid/initial/all/file.js',
         'https://maps.invalid/', 'https://maps.invalid/root//test.js?key=ok#abc']) {
      for(const key of ['./x/leaf.js','./x//leaf.js','mixed','other','title','./dir//../leaf.js','./a//b/../../leaf.js',
        'wide','space','slug','snow','./hi there.js','./hi%20there.js','./dir/.','./dir/..','./dir/../.',
        './dir/.//','./a/..//item','./a//./foo','./a//../foo','/.///hello','.././/././foo','./foo?x=a//b',
        './dir///leaf.js','./dir//', './dir//sub//', 'https://MAPS.invalid:443/one.js','//MAPS.invalid:443/one.js',
        './カード/写真.js', './x.js?input=one/two/../three', './f.js#one/two/../three','./a/../foo.js','../..',
        './海.js#🛳','./100%25.js','./a.b.js','../sailings%3F.js','./a/%2E/b.js']) {
          await step([key,p],()=>meta.resolve(key,p))
      }
    }
    for (const key of ['./x/leaf.js','./x//leaf.js','mixed','other','./dir//../leaf.js','./a//b/../../leaf.js',
        'wide','./hi there.js','./hi%20there.js','./dir//.//../leaf.js']) {
        await step([key,'load'],()=>load(key))
        await step([key,'native'],()=>native(key))
    }
"""


SCHEDULE = """
    const {meta}=await api.importShim('/final/meta.js')
    const read=key=>{try{return meta.resolve(key)}catch(e){return e.name}}
    const state=name=>trace.push([name,...['one','two','child','three'].map(read)])
    state('before')
    add({imports:{one:'/one.js'}})
    add({imports:{two:'/two.js'}})
    add({imports:{child:'/warm.js'}},document.body)
    state('during')
    for(let i=0;i<6;i++){
        await Promise.resolve()
        state('tick '+i)
    }
    await step('one',()=>load('one'))
    state('after first load')
    const third=add({imports:{three:'/warm.js'}})
    third.remove()
    state('removed')
    await new Promise(resolve=>setTimeout(resolve,0))
    state('later')
    await api.importShim('/one.js')
    state('after again')
    add('{bad')
    add({imports:{another:'two'}})
    await step('after invalid map',()=>load('another'))
"""


def conflicts(browser, legacy):
    # The native resolver accepts only dictionaries. The shim composes
    # enumerable entries at its turn in the queue, using the previous
    # complete map for targets even when keys collide within one script.
    script = """
    await api.importShim('/final/meta.js')
    add({imports:{plain:'/one.js','./ref':'/one.js',multi:'/two.js',thing:'/two.js','./other':'/warm.js'},
        scopes:{'/initial/':{inside:'/one.js'}}})
    await step('plain',()=>load('plain'))
    add({imports:{plain:42,'./ref':'/two.js','multi':['/one.js','/two.js'],thing:{},'./other':'/warm.js'},
        scopes:{'./':{inside:'/two.js',outside:'plain'}}})
    add({imports:{'./duplicate':'/one.js','./dir/../duplicate':'/two.js'},
        scopes:{'./':{repeat:'/one.js'},'/initial/':{repeat:'/two.js'}}})
    for(const key of ['multi','thing','./ref','./other','plain','./duplicate','inside','outside','repeat']){
       await step(key,()=>load(key))
    }
    const script = add({imports:{early:'/one.js'}})
    await Promise.resolve()
    script.text = JSON.stringify({imports:{late:'/two.js'}})
    await step('early',()=>load('early'))
    await step('late',()=>load('late'))
    add('null')
    add({imports:{after:'/two.js'}})
    await step('after',()=>load('after'))
    add({imports:['/one.js','/two.js']})
    for(const key of ['0','1'])await step(key,()=>load(key))
    add({imports:{badAlias:'unresolvable'}})
    await step('badAlias',()=>load('badAlias'))
    """
    expected = registration.exercise(browser, True, legacy, script)
    rows = expected['trace']
    assert len(rows) == 16 and len(expected['warnings']) == 18, expected
    assert len(expected['errors']) == 1 and expected['errors'][0][0] == 'TypeError'
    assert [v for _, v, *_ in rows] == [1, 2, 2, 1, 3, 1, 1, 1, 1, 1, 'Error', 2, 2, 1, 2, 'Error']
    actual = registration.exercise(browser, False, legacy, script)
    assert actual == expected, (actual, expected)
    print(browser.browser_type.name, '16 queued map results, 18 warnings and one error matched')


def queued_policy(browser):
    # The first map has already been observed when its text is edited.
    # Both addresses must remain subject to the application's digest.
    script = 'const other = ' + json.dumps(digest(registration.sources['/two.js'])) + """
        await api.importShim('/two.js')
        const script=add({integrity:{'/one.js':other}})
        await Promise.resolve()
        script.text=JSON.stringify({imports:{alias:'/warm.js'},integrity:{'/warm.js':other}})
        for(const key of ['/one.js','alias','/warm.js']){
            await step(key,async()=>{try{return await load(key)}catch(error){return error.name}})
        }
        trace.push(['evaluated',!!globalThis.ran])
    """
    actual = registration.exercise(browser, False, browser.browser_type.name == 'firefox', script)
    assert actual['trace'] == [['/one.js', 'TypeError'], ['alias', 'TypeError'],
                               ['/warm.js', 'TypeError'], ['evaluated', False]], actual
    assert not actual['warnings'] and not actual['errors'], actual
    print(browser.browser_type.name, 'original and edited requirements preserved')


def schedule(browser, legacy):
    expected = registration.exercise(browser, True, legacy, SCHEDULE)
    # The document observer accepts a head script before metadata can
    # see it. A later asynchronous import also scans the document body.
    rows = expected['trace']
    assert len(rows) == 14 and len(expected['errors']) == 1, expected
    assert rows[1][1:] == rows[2][1:] == ['Error'] * 4
    assert rows[3][1:] == ['https://maps.invalid/one.js', 'Error', 'Error', 'Error']
    assert rows[5][2:] == ['https://maps.invalid/two.js', 'Error', 'Error']
    assert rows[9][3:] == ['https://maps.invalid/warm.js', 'Error']
    assert rows[10][-1] == 'Error' and rows[11][-1] == 'https://maps.invalid/warm.js'
    assert rows[-1] == ['after invalid map', 2]
    actual = registration.exercise(browser, False, legacy, SCHEDULE)
    assert actual == expected, (actual, expected)
    print(browser.browser_type.name, len(rows), 'map observation steps and invalid map recovery matched')


def parents(browser, legacy):
    script = """
        add({scopes:{'.private/':{here:'/one.js'},'a b/':{here:'/two.js'}, './à/':{title:'/warm.js'}}})
        const {meta}=await api.importShim('/final/meta.js')
        for (const parent of [location.origin+'/',new URL(location.origin),
             location.href+'.private/child.js',location.href+'a b/child.js',location.href+'à/main.js']){
            for (const name of ['./here.js','./','./x/../leaf.js','../a.js','/one.js','here','title'])
                await step([name,String(parent)],()=>meta.resolve(name,parent))
        }
        trace.push(['origin only',meta.resolve('./here.js',location.origin)])
    """
    control = registration.exercise(browser, True, legacy, script)
    actual = registration.exercise(browser, False, legacy, script)
    assert control['errors'] == actual['errors'] == control['warnings'] == actual['warnings'] == []
    assert len(actual['trace']) == 36
    assert control['trace'][:-1] == actual['trace'][:-1], (control, actual)
    assert control['trace'][-1] == ['origin only', 'https://here.js']
    assert actual['trace'][-1] == ['origin only', 'https://maps.invalid/here.js']
    print(browser.browser_type.name, '35 parent and scope comparisons and one origin-only difference')


def blob_parents(browser, legacy):
    # Rewritten modules may pass an explicit blob URL to resolve(). The
    # loader must report the normalised name without trying a network read.
    script = r"""
        const {meta}=await api.importShim('/final/meta.js')
        const parent='blob:https://maps.invalid/170?part=one#key'
        for(const key of ['.','..','./','../','./one.js','/two.js','\\one.js','.\\two.js','..\\one.js','.//./a/../b']){
          await step(['meta',key],()=>meta.resolve(key,parent))
          await step(['shim',key],()=>load(key,parent))
          await step(['native',key],()=>native(key,parent))
        }
        for(const key of ['//maps.invalid/one.js','\\\\maps.invalid\\one.js','https://maps.invalid/one.js','missing']){
          await step(['absolute',key],()=>meta.resolve(key,parent))
        }
        for(const parent of ['file:///folder/dir/file','app://dom/dir/file','https://maps.invalid/initial/page.htm?stay#f']){
          for(const key of ['.','..','./','../','./one.js','/two.js','\\one.js','//maps.invalid/one.js','././a/../b'])
            await step([parent,key],()=>meta.resolve(key,parent))
        }
        await step(['file host'],()=>meta.resolve('/two.js','file://maps.invalid/dir/file'))
    """
    control = registration.exercise(browser, True, legacy, script)
    actual = registration.exercise(browser, False, legacy, script)
    assert control['warnings'] == actual['warnings'] == control['errors'] == actual['errors'] == []
    expected, rows = control['trace'], actual['trace']
    assert len(expected) == len(rows) == 62
    for (method, name), kind, message, status in expected[:30]:
        normal = name.replace('\\', '/') + ('/' if name in ('.', '..') else '')
        assert kind == 'TypeError' and status is None and f'"{normal}"' in message, (method, name, message)
    assert expected[32][1] == 'https://maps.invalid/one.js' and expected[33][1] == 'Error'
    assert expected[-1] == [['file host'], 'file:///two.js']
    assert rows[-1] == [['file host'], 'file://maps.invalid/two.js']
    differences = [(a, b) for a, b in zip(expected[:-1], rows[:-1], strict=True) if a != b]
    assert not differences, (len(differences), differences[:3])
    print(browser.browser_type.name, '61 blob and path comparisons and one file host difference')


def policy(browser):
    # Both forms must enforce the observed metadata. A derived spelling
    # cannot displace an independent rule on the actual response URL.
    tags = [digest(registration.sources[path]) for path in ('/initial/leaf.js', '/two.js')]
    script = 'const [correct,other] = ' + json.dumps(tags) + """
        const name = './dir//../leaf.js'
        const canonical = '/initial/leaf.js'
        const state = async label => {
            const results = []
            for (const key of ['route', canonical]) {
                try { results.push(await load(key)) }
                catch (error) { results.push(error.name) }
            }
            trace.push([label,...results])
        }
        const start = add({imports:{route:name}, integrity:{[name]:other}})
        await api.preloadShim('route')
        start.remove()
        await state('retained')
    """
    for explicit in (False, True):
        revise = """
            add({integrity:{[name]:correct}})
            await state('revised')
        """
        if explicit:
            revise = """
                add({integrity:{[canonical]:other}})
                add({integrity:{[name]:correct}})
                await state('explicit')
                add({integrity:{[canonical]:correct}})
                await state('revised')
            """
        actual = registration.exercise(browser, False, browser.browser_type.name == 'firefox', script + revise)
        denied = ['TypeError', 'TypeError']
        expected = [['retained', *denied]]
        if explicit:
            expected.append(['explicit', *denied])
        expected.append(['revised', 'initial', 'initial'])
        assert not actual['errors'] and actual['trace'] == expected, actual
    print(browser.browser_type.name, 'both spellings enforced retained, explicit and revised requirements')


REWRITTEN = """
    globalThis.runs=(globalThis.runs||0)+1
    export const value=globalThis.runs
    export const meta=import.meta
    export const self=()=>import(import.meta.url)
"""
MODULES = {
    '/initial/a%20b.js': REWRITTEN,
    '/initial/%E9%9B%AA.js': REWRITTEN,
    '/initial/q.js': REWRITTEN,
    '/initial/pair.js': """
        import * as first from 'space'
        import * as next from 'slug'
        export const pair=[first===next,first.value,next.value]
    """,
    '/initial/failed%20module.js': """
        globalThis.failures=(globalThis.failures||0)+1
        export const self=()=>import(import.meta.url)
        throw Error('failure '+globalThis.failures)
    """,
    '/initial/plain%20module.js': 'export const value=1',
}


def identity(browser, legacy):
    # A module with a dynamic import is rewritten. Its record belongs to
    # the resolved name, even when two requests have identical addresses.
    script = """
        add({imports:{space:'./a b.js', slug:'./a%20b.js', white:'./雪.js',
            unicode:'./%E9%9B%AA.js', tag:'./q.js#tag',
            absolute:'https://maps.invalid:443/initial/a%20b.js'}})
        await api.preloadShim(['space','slug','space'])
        const seen=[]
        for(const id of ['space','slug','./a b.js','./a%20b.js','absolute',
                'https://maps.invalid/initial/a b.js','/initial/a b.js','/initial/a%20b.js',
                'white','unicode','./雪.js','./q.js','tag','./q.js#second',
                './q.js?mail=hi there','./q.js?mail=hi%20there','./q.js#two words','./q.js#two%20words']){
            const ns=await api.importShim(id)
            if(!seen.includes(ns))seen.push(ns)
            trace.push([id,ns.value,seen.indexOf(ns),ns.meta.url,ns===await ns.self()])
        }
        trace.push(['pair',(await api.importShim('./pair.js')).pair])
        const plain=await api.importShim('./plain module.js')
        trace.push(['native',plain===await api.importShim('./plain%20module.js')])
        const errors=[]
        for(const name of ['./failed module.js','./failed%20module.js','./failed module.js']){
            try {await api.importShim(name)} catch (error) {
                if(!errors.includes(error))errors.push(error)
                trace.push([name,error.message,errors.indexOf(error)])
            }
        }
    """
    with patch.dict(registration.sources, MODULES):
        control = registration.exercise(browser, True, legacy, script)
        actual = registration.exercise(browser, False, legacy, script)
    rows = control['trace']
    assert len(rows) == 23 and not control['warnings'] and not control['errors'], control
    assert rows[0][3] == rows[1][3] and [row[1] for row in rows[:5]] == [1, 2, 1, 2, 3], rows
    assert rows[18:20] == [['pair', [False, 1, 2]], ['native', True]], rows
    assert [row[1:] for row in rows[-3:]] == [['failure 1', 0], ['failure 2', 1], ['failure 1', 0]], rows
    assert actual == control, [(a, b) for a, b in zip(actual['trace'], rows, strict=True) if a != b][:3]
    print(browser.browser_type.name, '23 rewritten and native module identities and failures matched')


def alias_policy(browser):
    # Import all three spellings before changing the digest to exercise
    # invalidation of every failed record for this network address.
    tags = [digest(registration.sources['/two.js']), digest(REWRITTEN)]
    script = 'const [wrong, correct]=' + json.dumps(tags) + """
        const path='./a%20b.js'
        const names=['space','slug','absolute']
        add({imports:{space:'./a b.js',slug:path,absolute:'https://maps.invalid:443/initial/a%20b.js'}})
        await api.preloadShim(names)
        for(const digest of [wrong,correct]){
            add({integrity:{[path]:digest}})
            for(const name of names) {
                try{trace.push([name,await load(name)])}
                catch(error){trace.push([name,error.name])}
            }
            trace.push(['runs',globalThis.runs??0])
        }
    """
    with patch.dict(registration.sources, MODULES):
        actual = registration.exercise(browser, False, browser.browser_type.name == 'firefox', script)
    assert not actual['errors'] and actual['trace'] == [
        ['space', 'TypeError'], ['slug', 'TypeError'], ['absolute', 'TypeError'], ['runs', 0],
        ['space', 1], ['slug', 2], ['absolute', 3], ['runs', 3],
    ], actual
    print(browser.browser_type.name, 'all names for one address enforced the revised integrity policy')


def pending_aliases(browser):
    # Change the policy after receiving both responses. One other name
    # for this address is already linked and must keep its namespace.
    tags = [digest(registration.sources['/two.js']), digest(REWRITTEN)]
    script = 'const [wrong, correct]=' + json.dumps(tags) + """
        const path='./a%20b.js'
        const names=['slug','absolute']
        add({imports:{space:'./a b.js',slug:path,absolute:'https://maps.invalid:443/initial/a%20b.js'}})
        const linked=await api.importShim('space')
        const original=globalThis.fetch
        let arrive,release,timer,count=0
        const ready=new Promise(done=>{arrive=done})
        const gate=new Promise(done=>{release=done})
        globalThis.fetch=async (...args)=>{
            const response=await original(...args)
            if(++count===2)arrive()
            await gate
            return response
        }
        const pending=Promise.allSettled(names.map(name=>api.importShim(name)))
        try {
            await Promise.race([ready,new Promise((_,fail)=>{
                timer=setTimeout(()=>fail(Error('Expected both module responses')),2500)
            })])
            add({integrity:{[path]:wrong}})
            await api.preloadShim([])
        } finally {
            clearTimeout(timer)
            globalThis.fetch=original
            release()
        }
        const results=await pending
        trace.push(['held',count,...results.map(result=>result.reason?.name),globalThis.runs])
        trace.push(['linked',linked===await api.importShim('space')])
        add({integrity:{[path]:correct}})
        for(const name of names)trace.push([name,await load(name)])
        trace.push(['after',linked===await api.importShim('space'),globalThis.runs])
    """
    with patch.dict(registration.sources, MODULES):
        actual = registration.exercise(browser, False, browser.browser_type.name == 'firefox', script)
    assert not actual['errors'] and actual['trace'] == [
        ['held', 2, 'TypeError', 'TypeError', 1], ['linked', True],
        ['slug', 2], ['absolute', 3], ['after', True, 3],
    ], actual
    print(browser.browser_type.name, 'two pending names rechecked and the linked namespace retained')


def compare(browser, legacy):
    total = 0
    for script, count in ((ADDRESSES, 264), (ALIASES, 248)):
        control = registration.exercise(browser, True, legacy, script)
        rows = control['trace']
        assert len(rows) == count and control['errors'] == control['warnings'] == [], control
        first = {key: value for (key, base), value, *_ in rows if base is None}
        if script is ADDRESSES:
            assert first['book'] == 'https://maps.invalid/initial/Über File.js'
            assert first['./カード/写真.js'] == 'https://maps.invalid/final/カード/写真.js'
            assert first['./foo//part.mjs'] == 'https://maps.invalid/final/foo/part.mjs'
            assert first['missing'] == 'Error'
        else:
            values = {tuple(key): result for key, result, *_ in rows}
            for method in ('native', 'load'):
                assert values['./hi there.js', method] == 2
                # The native path goes through the browser's own URL map
                # after the public loader has resolved the specifier.
                assert values['./hi%20there.js', method] == (
                    2 if method == 'native' and not legacy else 'TypeError'), rows[-20:]
                assert values['mixed', method] == 'initial'
                assert values['./x/leaf.js', method] == 1
        actual = registration.exercise(browser, False, legacy, script)
        differences = [(a, b) for a, b in zip(rows, actual['trace'], strict=True) if a != b]
        assert not differences, (len(differences), differences[:5])
        assert actual == control, actual
        total += count
    print(browser.browser_type.name, 'single' if legacy else 'multiple', total, 'module resolutions and loads matched')
    parents(browser, legacy)
    blob_parents(browser, legacy)
    schedule(browser, legacy)
    conflicts(browser, legacy)
    identity(browser, legacy)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    with sync_playwright() as pw:
        for name in sys.argv[1:]:
            with getattr(pw, name).launch() as browser:
                if name != 'firefox':
                    compare(browser, False)
                compare(browser, True)
                policy(browser)
                queued_policy(browser)
                alias_policy(browser)
                pending_aliases(browser)
