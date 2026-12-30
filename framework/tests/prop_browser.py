"""Cross both component servers with both independent hydration runtimes."""
import json
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright
from component_browser import serve

pages = json.loads(subprocess.check_output(['node','parity/prop-pages.mjs']))

def exercise(browser, runtime, sources, mode):
    page = browser.new_page()
    page.set_default_timeout(5000)
    page.add_init_script('''{
        window.diagnostics=[]
        const log=console.error
        console.error=(first,...rest)=>{
            diagnostics.push(first?.message??String(first))
            log.call(console,first,...rest)
        }
    }''')
    errors=[]
    logged=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('console',lambda m: logged.append(m.text) if m.type=='error' else None)
    page.route('**/*',serve)
    page.route('https://app.invalid/fixture.mjs',lambda r:r.fulfill(
        path=Path('parity/prop-components.mjs'),content_type='text/javascript'))
    page.route('https://app.invalid/',lambda r:r.fulfill(
        body=sources[mode],content_type='text/html;charset=utf-8'))
    try:
        page.goto('https://app.invalid/')
        initial = page.evaluate("""async (runtime)=>{
          const api = await import(runtime==='plasma'?'/plasma/component.js':'/reference/index.js')
          const jsx = await import('/'+runtime+'/jsx-runtime.js')
          const {components} = await import('/fixture.mjs')
          const lib = components(api,jsx)
          window.calls=[]
          window.failures=[]
          window.original=document.querySelector('#show')
          window.before=document.querySelector('output').textContent
          window.app=api.run({async loadModule(url,name){
            calls.push([url,name])
            if(url!=='/entries.js'||!['Child','Panel'].includes(name))throw Error('unexpected entry')
            return lib[name]
          }})
          app.addEventListener('error',e=>failures.push(e.error.message))
          await app.ready()
          app.flush()
          window.read=()=>[calls.slice(),failures.slice(),!Object.prototype.poison,
            document.querySelector('output')?.textContent===before,
            document.querySelector('#show')===original,
            Array.from(document.querySelectorAll('button'),b=>b.textContent),
            document.querySelector('strong') && getComputedStyle(document.querySelector('strong')).color]
          return read()
        }""",runtime)
        assert initial==[[['/entries.js','Panel']],[],True,True,True,['Toggle'],'rgb(22, 44, 66)'],initial
        trace=[initial]
        page.click('#show')
        page.evaluate('async()=>{await app.ready();app.flush()}')
        if mode=='invalid':
            page.wait_for_function('failures.length>0')
            trace.append(page.evaluate('read()'))
            assert "can't be serialized" in trace[-1][1][0],trace
            page.click('#show')
            page.evaluate('app.flush()')
            trace.append(page.evaluate('read()'))
            assert trace[-2][5]==['Toggle','Child 0'],trace
            # The reference leaves the child of a failed render in the DOM
            # after hiding it. Plasma keeps ownership so removal still works.
            assert trace[-1][5]==(['Toggle'] if runtime=='plasma' else ['Toggle','Child 0']),trace
            assert trace[-1][1]==trace[-2][1],trace
            assert len(logged)==1,logged
            assert page.evaluate('diagnostics')==trace[-1][1],trace
        else:
            page.wait_for_function("document.querySelectorAll('button').length===2")
            trace.append(page.evaluate('read()'))
            page.locator('button').nth(1).click()
            page.wait_for_function("document.querySelectorAll('button')[1]?.textContent==='Child 1'")
            trace.append(page.evaluate('read()'))
            trace.append(page.evaluate("""async html=>{
                await app.frames.top.replace(html)
                await app.ready()
                app.flush()
                return read()
            }""",sources['updated']))
            assert trace[-1][0]==[['/entries.js','Panel'],['/entries.js','Child']],trace
            assert not logged,logged
            assert trace[-1][5]==['Toggle','Updated 1'],trace
        page.evaluate('app.dispose()')
        assert not errors,errors
        return trace
    finally:
        page.close()

if __name__=='__main__':
    with sync_playwright() as pw:
        for engine in ['chromium','firefox','webkit']:
            browser=getattr(pw,engine).launch()
            for mode in ['initial','invalid']:
                expected=exercise(browser,'reference',pages['reference'],mode)
                for server,client in [('reference','plasma'),('plasma','reference'),('plasma','plasma')]:
                    actual=exercise(browser,client,pages[server],mode)
                    if client=='plasma' and mode=='invalid':
                        assert actual[:-1]==expected[:-1],(engine,server,client,expected,actual)
                        assert actual[-1]==[*expected[-1][:5],['Toggle'],expected[-1][6]],actual
                    else:
                        assert expected==actual,(engine,server,client,expected,actual)
            browser.close()
            print(engine,'passed both servers and runtimes for nested entries, updates and unsupported mixins')
