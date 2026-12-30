"""Compare independently mounted production and reference trees, using local files only."""
import argparse
import json
import os
import subprocess
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

modules=Path("parity/node_modules").resolve()
reference=(modules/"@remix-run/component/dist").resolve()
source=Path("src").resolve()
assert json.loads((modules/"remix/package.json").read_text())["version"]=="3.5.0"
assert json.loads((modules/"@remix-run/ui/package.json").read_text())["version"]=="0.16.0"

def serve(route):
    url=urlparse(route.request.url)
    if url.hostname!='app.invalid':
        return route.abort()
    path=url.path
    if path=='/':
        return route.fulfill(content_type="text/html",body='<!doctype html><html><body></body></html>')
    if path in ['/select-hydration.mjs','/early-edits.mjs','/root-handles.mjs','/scheduler.mjs','/mixin-contract.mjs','/keyed-children.mjs','/output-keys.mjs','/keyed-focus.mjs','/control-attributes.mjs','/recovery.mjs','/exits.mjs','/attributes.mjs','/interactive.mjs','/hosts.mjs','/mixins.mjs','/style-browser.mjs','/components.mjs','/browser-frames.mjs','/assertions.mjs','/hot-browser.mjs']:
        return route.fulfill(path=Path('parity')/path[1:],content_type='text/javascript')
    for prefix,root in [('/reference/',reference),('/hot/',modules/'@remix-run/component-hmr/dist'),('/assert/',modules/'@remix-run/assert/dist'),('/plasma/',source)]:
        if path.startswith(prefix):
            file=(root/path.removeprefix(prefix)).resolve()
            if file.is_relative_to(root) and file.suffix=='.js' and file.is_file():
                return route.fulfill(path=file,content_type='text/javascript')
    return route.abort()

def execute(browser,which,script,compiler='reference',options=None):
    errors=[]
    page=browser.new_page()
    page.route('**/*',serve)
    page.on("pageerror",lambda error: errors.append(str(error)))
    page.goto('https://app.invalid/')
    try:
        updates=[]
        if script=='hot-browser':
            scripts=json.loads(subprocess.check_output(['node','parity/hot-fixture.mjs',compiler]))
            for i,source in enumerate(scripts):
                url='https://app.invalid/clock'+str(i)+'.js'
                source=source.replace('remix/component/dev/refresh','/reference/dev/refresh.js' if which=='reference' else '/plasma/refresh.js')
                source=source.replace('remix/component-hmr/runtime/browser','/hot/runtime/browser.js' if which=='reference' else '/plasma/hot-browser.js')
                page.route(url,lambda route,request,code=source:route.fulfill(body=code,content_type='text/javascript'))
                updates.append(url)
        results=page.evaluate("""async ([which,script,updates,options])=>{
            const base='/'+which+'/'
            const pinned=which==='reference'
            if(script==='assertions'){
                const {outcomes}=await import('/assertions.mjs')
                const api=await import(pinned?'/assert/index.js':'/plasma/assert.js')
                const frame=document.createElement('iframe')
                document.body.append(frame)
                try {
                    return Object.fromEntries((await outcomes(api,frame.contentWindow)).entries())
                } finally {
                    frame.remove()
                }
            }
            const [api,jsx,test,fixture]=await Promise.all([
                import(base+(pinned?'index.js':'component.js')),
                import(base+'jsx-runtime.js'),
                import(base+(pinned?'test.js':'component-test.js')),
                import('/'+script+'.mjs')
            ])
            if(script==='style-browser')return fixture.compare(api,jsx,
                await import(pinned?'/reference/style/stylesheet.js':'/plasma/styles.js'))
            if(script==='hot-browser')return fixture.compare(api,jsx,test,
                await import(pinned?'/reference/dev/refresh.js':'/plasma/refresh.js'),
                await import(pinned?'/hot/runtime/browser.js':'/plasma/hot-browser.js'),updates,options??undefined)
            return fixture.compare(api,jsx,test)
        }""",[which,script,updates,options])
        assert not errors,errors
        return results
    finally:
        page.close()

def compare(browser,script):
    expected=execute(browser,'reference',script)
    actual=execute(browser,'plasma',script)
    assert expected.keys()==actual.keys()
    if script=='hot-browser':
        # The removed handle is read for the first time after cleanup. The
        # other handle was active when read, then replaced during refresh.
        assert expected['retained']==['other 2',[False,False]]
        assert expected['stale']==['other 1',3,[True,False,False]]
        safe={**expected,'retained':['other 2',[False,True]],'stale':['other 1',3,[True,True,False]]}
        assert actual==safe,(actual,safe)
        actual=execute(browser,'plasma',script,options={'compatibility':'remix-3.5.0'})
    if script=='components':
        assert 'standalone cleanup' in expected
        # Panel reads its signal during setup. Both renderers cancel it
        # on cleanup for fresh and adopted roots.
        for mode in ('default','existing'):
            assert expected[mode+' cleanup'][1]==actual[mode+' cleanup'][1]==[True]
    for name,old in expected.items():
        new=actual[name]
        if script=='components' and name=='standalone cleanup':
            # A first read after removal allocates a new controller in Remix.
            # Plasma treats disposal as final, even for a late signal read.
            requests=[[path,'album',None,False] for path in ('/a','/b','/c','/held')]
            assert old==[True,False,requests,False],(name,old)
            assert new==[True,False,requests,True],(name,new)
        elif script=='recovery' and name in ('first B','move B'):
            # Both keep the previous DOM. Plasma also releases the failed
            # new portal child's subscription before the next render.
            events=['abort A','setup B'] if name=='move B' else ['setup B']
            assert old[2]==events and new[2]==events+['abort B'],(name,old,new)
            assert old[:2]==new[:2] and old[3:]==new[3:],(name,old,new)
        else:
            assert old==new,(name,old,new)
    if script=='hot-browser':
        assert execute(browser,'reference',script,'reference-assets')==expected
        for compiler in ['plasma-assets','plasma']:
            assert execute(browser,'plasma',script,compiler)==safe
            loaded=execute(browser,'plasma',script,compiler,{'compatibility':'remix-3.5.0'})
            assert loaded==expected,[(k,loaded[k],expected[k]) for k in expected if loaded[k]!=expected[k]]
    print(script,len(actual),'browser comparisons passed')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--assertions-only',action='store_true',
                        help='Compare assertion results in Chromium, Firefox and WebKit')
    args=parser.parse_args()
    engines=('chromium','firefox','webkit') if args.assertions_only else ('chromium',)
    scripts=('assertions',) if args.assertions_only else (
        'assertions','components','style-browser','mixins','exits','recovery','hosts',
        'interactive','attributes','hot-browser','browser-frames',
    )
    with sync_playwright() as p:
        for engine in engines:
            browser=getattr(p,engine).launch(executable_path=os.getenv(engine.upper()) or None)
            try:
                print(engine,browser.version)
                for script in scripts:
                    compare(browser,script)
            finally:
                browser.close()
