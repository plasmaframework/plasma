"""Differential browser history, scroll, focus and navigation request checks."""
from pathlib import Path
from component_browser import serve
from spa_browser import bundle, compare as compare_spa
from ui_fixture import run_browsers

def exercise(browser,runtime,scenario='compare'):
    page=browser.new_page(viewport={'width':800,'height':600})
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.route('**/*',serve)
    page.route('**/fixture.mjs',lambda route:route.fulfill(
        path=Path('parity/navigation-state.mjs'),content_type='text/javascript'))
    try:
        page.goto('https://app.invalid/')
        result=page.evaluate("""async ([runtime,scenario])=>{
            const fixture=await import('/fixture.mjs')
            const api=await import(runtime==='reference'?'/reference/index.js':'/plasma/component.js')
            return fixture[scenario](api)
        }""",[runtime,scenario])
        assert not errors,errors
        return result
    finally:
        page.close()

def document_traversal(browser, runtime, variant, direction='back'):
    """Only the visible history URL may become a document request."""
    page=browser.new_page()
    loads=[]
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    def respond(route):
        if route.request.is_navigation_request() and route.request.url!='https://app.invalid/':
            loads.append([route.request.method, route.request.url])
            return route.fulfill(content_type='text/html',body='<p id="arrived">Restored</p>')
        serve(route)
    page.route('**/*',respond)
    try:
        page.goto('https://app.invalid/')
        page.evaluate("""async ([runtime,variant,direction])=>{
            const {run,navigate,updateUrl}=await import(runtime==='reference'?'/reference/index.js':'/plasma/component.js')
            const html=body=>'<!doctype html><html><head></head><body>'+body+'</body></html>'
            const app=run({
                loadModule(){throw Error('Unexpected import')},
                resolveFrame(src,options){
                    if(!options.target&&new URL(src,location.href).pathname==='/')return html('<main>Home</main>')
                    if(options.navigationType==='traverse')throw Error('Unexpected frame request')
                    return '<span>Updated</span>'
                }
            })
            await app.ready()
            const markup='<!-- rmx:f:fabc12345 --><b>Start</b><!-- /rmx:f -->'
            const state={f:{fabc12345:{name:'detail',src:'/start',status:'resolved'}}}
            await app.frames.top.replace(html(markup+'<script type="application/json" id="rmx-data">'+JSON.stringify(state)+'</script>'))
            await navigate('/product?id=7',{target:'detail',src:'/partial'})
            if(document.body.innerText!=='Updated')throw Error('Failed to mount named frame')
            if(variant==='removed'){
                await app.frames.top.replace(html('<main>New page</main>'))
                if(app.frames.get('detail'))throw Error('Still mounted')
            }else{
                const src=variant==='invalid'?'http://[broken':'https://other.invalid/private'
                navigation.updateCurrentEntry({state:{...navigation.currentEntry.getState(),src}})
            }
            if(direction==='forward')await navigation.back().finished
            else await updateUrl('/next',{history:'push'})
        }""",[runtime,variant,direction])
        page.evaluate("""direction=>{
            navigation.addEventListener('navigate',event=>{
                if(event.navigationType==='reload')sessionStorage.reloadInfo=JSON.stringify(event.info)
            })
            const result=navigation[direction]()
            // A document reload can interrupt the original traversal in WebKit.
            for(const task of [result.committed,result.finished])task.catch(error=>{
                if(error.name!=='AbortError')throw error
            })
        }""",direction)
        page.locator('#arrived').wait_for(timeout=5000)
        assert not errors,(runtime,variant,direction,loads,errors)
        return loads,page.url,page.evaluate("sessionStorage.reloadInfo")
    finally:
        page.close()


def compare_traversal(browser):
    url='https://app.invalid/product?id=7'
    for variant,direction in [('removed','back'),('invalid','back'),('other','back'),('removed','forward')]:
        expected=document_traversal(browser,'reference',variant,direction)
        assert expected==([['GET',url]],url,'"remix-document-reload"'),(variant,expected)
        actual=document_traversal(browser,'plasma',variant,direction)
        assert expected==actual,(variant,expected,actual)
    print('Missing frame, invalid and cross-origin source traversals restored the visible document')


def compare_restoration(browser):
    expected=exercise(browser,'reference','restoration')
    actual=exercise(browser,'plasma','restoration')
    assert len(expected)==8
    for mode,(path,corrections,x,y) in expected.items():
        assert path=='/source-'+mode,(mode,expected)
        restore=mode in ('auto','old-wheel')
        needs_correction=restore and browser.browser_type.name!='chromium'
        assert corrections==([[450,2850]] if needs_correction else []),(mode,expected)
        # Chromium applies its native offset after the intercepted task.
        # Firefox and WebKit finish that action inside event.scroll().
        target=[450,2850]
        if mode=='manual' and browser.browser_type.name=='webkit':
            target=[75,120]
        elif not restore and mode!='manual' and browser.browser_type.name!='chromium':
            target=[123,456]
        assert [x,y]==target,(mode,expected)
        assert expected[mode]==actual[mode],(mode,expected,actual)
    print(len(expected),'delayed scroll restoration checks matched')


def compare_url_commit(browser):
    expected=exercise(browser,'reference','urlCommit')
    assert expected[0]==[True,'before','/'],expected
    for row,mode in zip(expected[1:3],['push','replace'],strict=True):
        url='https://app.invalid/'+mode
        assert row==[True,False,url,url,url,None,mode],row
    latest='https://app.invalid/latest'
    assert expected[3]==[True,'AbortError',False,latest,latest,'replace'],expected
    actual=exercise(browser,'plasma','urlCommit')
    assert actual==expected,(browser.browser_type.name,expected,actual)
    print('URL cancellation before and during push and replace matched')


def compare(browser):
    compare_url_commit(browser)
    compare_restoration(browser)
    compare_traversal(browser)
    expected=exercise(browser,'reference')
    assert expected['short'][2]==0 and expected['back'][2]==2850 and expected['forward'][2]==270
    assert expected['manual'][2:4]==[360,'query'] and expected['anchor'][2]>900
    assert expected['failed'][3]=='query' and expected['recovered'][7][0][1]=='replace'
    assert expected['firstFlush']==[True,'/delayednextAnchor',0]
    assert expected['callback']==[True,'https://app.invalid/callback',False,0,'']
    assert expected['finished']=='done'
    assert expected['updates']==[True,'AbortError','URL update was superseded',True,'cancel update',False]
    assert expected['named'][5]['target']=='detail' and not expected['resetTarget'][5].get('target')
    assert expected['named'][7]==[['/piece','push','https://app.invalid/pending?query=last',
                                   'https://app.invalid/pending?query=last','detail']]
    assert expected['independent'][7]==[['/piece',None,None,None,'detail']]
    assert expected['referrer'] is None
    assert expected['commitFailure'][8]==['No animation']
    assert expected['rejectedUpdate']==['Failed to render','Failed to render','https://app.invalid/error']
    for path in ['/first','/second']:
        text,requests,source=expected[path]
        assert text==source==path+'/child'
        assert requests[0][1:]==requests[1][1:3] and requests[1][3:]==[None,'inner']
    actual=exercise(browser,'plasma')
    assert actual==expected,[(name,expected[name],actual[name]) for name in expected if expected[name]!=actual[name]]
    print(len(actual),'navigation state observations matched')
    assert len(compare_spa(browser,bundle(),'history'))==21

if __name__=='__main__':
    import sys
    if '--url-commit' in sys.argv:
        sys.argv.remove('--url-commit')
        run_browsers(compare_url_commit)
    else:
        run_browsers(compare)
