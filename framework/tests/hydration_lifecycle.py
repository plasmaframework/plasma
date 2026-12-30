"""Compare marker ownership, adoption and cancellation with the pinned browser."""
import json
from pathlib import Path
import subprocess
from component_browser import serve
from ui_fixture import run_browsers

pages=json.loads(subprocess.check_output(['node','parity/hydration-pages.mjs']))

def fixture_page(browser):
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
    page.route('**/*',serve)
    page.route('**/fixture.mjs',lambda r:r.fulfill(
        path=Path('parity/hydration-lifecycle.mjs'),content_type='text/javascript'))
    return page,errors

def compare_frame_signals(browser):
    page,errors=fixture_page(browser)
    try:
        page.goto('https://app.invalid/')
        reference,normal,legacy=page.evaluate("""async entries=>{
            const {frameSignals}=await import('/fixture.mjs')
            const traces=[]
            for(const policy of ['pinned','default','legacy']){
                const pin=policy==='pinned'
                const api=await import(pin?'/reference/index.js':'/plasma/component.js')
                const {jsx}=await import(pin?'/reference/jsx-runtime.js':'/plasma/jsx-runtime.js')
                traces.push(await frameSignals(api,jsx,entries,policy))
            }
            return traces
        }""",{name:markup['entry'] for name,markup in pages.items()})
        assert not errors,errors
        assert len(reference)==12 and legacy==reference,(reference,legacy)
        for pinned,local in zip(reference,normal,strict=True):
            is_range,mode,replaced=pinned[:3]
            before=['Child 0',True,False]
            content='Released' if replaced else ''
            for row,aborted in [(pinned,False),(local,True)]:
                after=[content,False,True,aborted,True,True]
                assert row==[is_range,mode,replaced,before,after,aborted],row
        print(len(reference),'nested frame signal comparisons passed with both root policies')
    finally:
        page.close()

def exercise(browser,runtime,server):
    page,errors=fixture_page(browser)
    try:
        page.goto('https://app.invalid/')
        uploads={}
        files=[dict(name=name,mimeType='text/plain',buffer=name.encode()) for name in ['one.txt','two.txt']]
        for cancel in [False,True]:
            finish=page.evaluate_handle("""async ([name,markup])=>{
                const {pendingUpload}=await import('/fixture.mjs')
                const api=await import(name==='reference'?'/reference/index.js':'/plasma/component.js')
                const {jsx}=await import('/'+name+'/jsx-runtime.js')
                return pendingUpload(api,jsx,markup)
            }""",[runtime,pages[server]['upload']])
            try:
                chosen=page.locator('input[name=chosen]')
                chosen.set_input_files(files)
                if not cancel:
                    cleared=page.locator('input[name=cleared]')
                    cleared.set_input_files(files[:1])
                    cleared.set_input_files([])
                chosen.focus()
                uploads['uploadCancel' if cancel else 'upload']=finish.evaluate('(done,cancel)=>done(cancel)',cancel)
            finally:
                finish.dispose()
        output=page.evaluate("""async ([name,pages])=>{
            const {compare}=await import('/fixture.mjs')
            const api=await import(name==='reference'?'/reference/index.js':'/plasma/component.js')
            const {jsx}=await import('/'+name+'/jsx-runtime.js')
            return compare(api,jsx,pages)
        }""",[runtime,pages[server]])
        assert not errors,errors
        output.update(uploads)
        return output
    finally:
        page.close()

def compare(browser):
    compare_frame_signals(browser)
    expected=exercise(browser,'reference','reference')
    names=['one.txt','two.txt']
    fields=[[True],[True,*names],[True]]
    assert expected['upload']=={
        'events':['setup',['input','chosen',names],['change','chosen',names]],
        'label':'one.txt, two.txt','fields':fields,
    }
    assert expected['uploadCancel']=={'events':[],'label':'No files','fields':fields}
    assert expected['readiness']==[
        [True,False,False,False,True,True,True,True,True],
        [True,True,True,False,True,True,True,True,True],
    ]
    keys=['src','replace','reload','$runtime']
    assert expected['handles']==[
        ['https://app.invalid/',True,keys],['/second',True,keys],True,True,
        ['/first',True,keys],True,True,'/second','/first',True,True,True,'/second',True,True,
    ]
    preload=['preload',[]]
    event=['error',True,'']
    failed=['fault','fault','ok',True,[preload,event,preload],'new']
    assert expected['failures']==[
        failed,
        ['ok','ok','ok',True,[preload,preload,event,['reload','fault'],preload],'new'],
        failed,
        ['fault','fault','ok',True,[preload,event,['inner',False],preload],'new'],
    ]
    outer=[True,False]
    both=[True,True]
    assert expected['preloadOrder']==[
        [0,outer,outer,1,both,'Child',both],
        [0,outer,outer,[False,False]],
    ]
    for name in ['entry','frame','nested','nestedChild','nestedOuter','embedded']:
        trace=expected[name]
        assert trace[0][:3]==['setup','/inner' if name in ['frame','embedded'] else 'https://app.invalid/',True],trace
        assert len(trace)==5 and trace[-1]=='abort',trace
        assert all(row[:2]==[True,True] for row in trace[1:-1]),trace
        assert [row[2] for row in trace[1:-1]]==['Child 0','Child 1','Child 1'],trace
    assert expected['rejectChild']==[[True,True,'Child 0']]*3
    assert expected['rejectOuter']==expected['entry']
    assert expected['dispose']==['ready']
    assert expected['supersede']==[[True,False],'Replacement']
    assert expected['independent']==[False,'Child 0Replacement',['setup','/load',True,None],False,'abort']
    assert expected['replace']==['cancel','settled']
    assert expected['duplicates']==['/second','/first']
    assert expected['preserve']==[[True,'<b data-rmx-preserve-dom="">/item</b>'],[True,'<b>Updated</b>']]
    assert expected['document']==['fr','changed','new','Bonjour','Salut']
    assert all(expected[key]==['Last 🍵'] for key in ['multiple','trailing','string'])
    for server,client in [('reference','plasma'),('plasma','reference'),('plasma','plasma')]:
        actual=exercise(browser,client,server)
        assert actual==expected,(server,client,[(k,expected[k],actual[k]) for k in expected if expected[k]!=actual[k]])
    print(len(expected),'hydration lifecycles matched across both server and browser implementations')

if __name__=='__main__':
    run_browsers(compare)
