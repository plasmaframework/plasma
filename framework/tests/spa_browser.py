"""Replay browser-router workflows with disposable, in-memory requests."""
import subprocess
from pathlib import Path
from component_browser import serve
from ui_fixture import run_browsers

def bundle():
    return subprocess.check_output(['node_modules/.bin/esbuild','--bundle','--format=esm','--platform=browser','--log-level=error'],
      cwd='parity',text=True,input="""
        export {render,run} from 'remix/spa'
        export * as component from 'remix/component'
        export {Renderer} from 'remix/middleware/render'
      """)

def exercise(browser,reference,script='spa'):
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    # WebKit reads text/plain Request bodies through an internal blob URL.
    # Only intercept network traffic. The browser owns local blob reads.
    page.route('http{,s}://**/*',serve)
    page.route('**/fixture.mjs',lambda route:route.fulfill(path=Path('parity')/(script+'.mjs'),content_type='text/javascript'))
    if reference:
        page.route('**/pinned.js',lambda route:route.fulfill(body=reference,content_type='text/javascript'))
    try:
        page.goto('https://app.invalid/')
        rows=page.evaluate("""async pinned=>{
          const {compare}=await import('/fixture.mjs')
          const api=pinned?await import('/pinned.js'):{...await import('/plasma/spa.js'),component:await import('/plasma/component.js')}
          return compare(api)
        }""",bool(reference))
        assert not errors,errors
        return rows
    finally:
        page.close()

def compare(browser,reference,script):
    expected=exercise(browser,reference,script)
    result=exercise(browser,None,script)
    assert len(expected)==len(result)
    for i,(a,b) in enumerate(zip(expected,result)):
        if script=='runtime-errors':
            check_error(a,b)
        else:
            assert a==b,(script,i,a,b)
    print(script,len(expected),'browser observations checked')
    return result

def check_error(expected, actual):
    # Remix 3.5.0 leaves uncommitted subscriptions live. Compare both
    # lifetimes explicitly and require identical failure and fallback data.
    mode=expected[0]
    if mode in ('setup','render'):
        assert expected[:5]==actual[:5]==[mode,[['error',True,'failed '+mode]],[],[],'Previous']
        assert expected[5:]==[[False],[False]] and actual[5:]==[[True],[True]],(expected,actual)
    elif mode in ('retry-setup','retry-render'):
        assert expected[:5]==actual[:5]==[mode,[['error',True,'failed '+mode]],[],['/retry'],'Ready']
        assert expected[5:]==[[False,False],[False,True]],expected
        assert actual[5:]==[[True,False],[True,True]],actual
    elif mode in ('dispose setup','dispose render','dispose nested','dispose late'):
        assert expected[:4]==actual[:4]==[mode,[[True,'Previous']],'Unable to continue. Reload the page.',[]]
        names=['view','child'] if mode=='dispose nested' else ['view']
        listeners=[] if mode=='dispose late' else names
        assert expected[4:]==[[False]*len(names),listeners,[],[]],expected
        updates=[True] if mode=='dispose setup' else []
        assert actual[4:]==[[True]*len(names),[],listeners[::-1],updates],actual
    else:
        assert expected==actual,(expected,actual)
        if mode=='dispose task':
            assert actual[4:]==[[True],[],['view'],[]],actual
        if mode=='dispose success':
            assert actual[3:]==[['view','before','resolved','after'],[True],[],['view'],[False]],actual

def run_suite(browser):
    reference=bundle()
    streams=compare(browser,reference,'client-stream')
    assert len(streams)==21
    tails={row[0]:row[1:] for row in streams[6:]}
    for name in ('plain','early','same','split','unknown','duplicate','unflushed','before'):
        assert tails['tail-'+name]==[False,'StartTea 🍵',0,'/slot',None,[]]
    for name in ('flush','flush-split'):
        assert tails['tail-'+name]==[False,'StartBeforeAfter',0,'/slot',None,[]]
    assert tails['tail-nested']==[False,'StartGrandchild',0,'/slot','/deep',[]]
    assert tails['tail-siblings']==[False,'StartTea 🍵B',0,'/slot','/deep',[]]
    assert tails['tail-utf8'][1]=='�'
    rows=compare(browser,reference,'spa')
    assert len(rows)==63
    assert all(not r[1] and len(r[5])==2 for r in rows[21:61])
    history=compare(browser,reference,'history')
    assert len(history)==21
    for name,total in [('frame-assets',19),('preparation',41),('runtime-errors',20),('retention',8),('controls-reload',10)]:
        assert len(compare(browser,reference,name))==total
    startup=compare(browser,reference,"startup")
    assert len(startup)==15 and startup[-1][-1]

if __name__=='__main__':
    run_browsers(run_suite)
