"""Compare native and shimmed module graphs with intercepted URLs on each browser."""
from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlsplit
import os, subprocess, json, base64, hashlib

files={
    '/one.js':'export const n=1',
    '/two.js':'export const n=2',
    '/lib/module.js':'export const n=3',
    '/lib/sub/module.js':'export const n=4',
    '/red.js':'export const n=5',
    '/scope/main.js':"""import {n} from 'late'
        import {extra} from './extra.js'
        export const state=[n,extra,import.meta.url,import.meta.resolve('late')]
        export const run=async key=>(await import(key)).n
        export {n as initial} from 'early'
        """,
    '/scope/extra.js':"import {n} from 'late';export const extra=10*n",
    '/data.json':'{"flag":42}',
    '/json.js':"import json from 'json' with {type:'json'};export const n=json.flag",
    '/warm.js':'globalThis.runs=(globalThis.runs||0)+1;export const n=globalThis.runs',
    '/bad.js':'export const n=123',
    '/checked.js':'export const n=456',
    '/wrong.js':'export const n=7',
    '/lazy.js':"export const get=async id=>(await import(id)).n",
    '/throw.js':"throw Error('module error')",
    '/forward.js':"import {n} from './module.js';export {n}",
    '/diag/no-child.js':"import './gone.js'",
    '/diag/network.js':"import './offline.js'",
    '/diag/plain.js':"import './data.txt'",
    '/diag/data.txt':"not a module",
    '/diag/unknown.js':"import 'unmapped'",
    '/diag/typed.js':"""export async function data(){
        const {default:json}=await import('json',{with:{type:'json'}})
        return json.flag
    }""",
    '/diag/source.js':"import source mod from './empty.wasm';export const valid=mod instanceof WebAssembly.Module",
    '/diag/empty.wasm':b'\x00asm\x01\x00\x00\x00',
    '/diag/source-dynamic.js':"export const load=()=>import.source('./empty.wasm')",
    '/diag/defer.js':"import defer * as mod from './data.js';export const load=()=>mod",
    '/diag/data.js':'const number=7;export {number as "with space"};export default 9',
    '/diag/quoted.js':'import def,{"with space" as n} from "./data.js";export const pair=[def,n]',
    '/diag/broken.js':'export const quote="',
}
def integrity(name):
    return 'sha256-'+base64.b64encode(hashlib.sha256(files[name].encode()).digest()).decode()

def exercise(browser,bundle,method,legacy):
    page=browser.new_page()
    paths=[]
    page.set_default_timeout(6000)
    def route(r):
        path=urlsplit(r.request.url).path
        paths.append(path)
        if path=='/':
            return r.fulfill(content_type='text/html',body='<!doctype html><script type="importmap">{"imports":{"early":"/one.js"}}</script><body></body>')
        if path=='/pinned.js':return r.fulfill(content_type='text/javascript',body=bundle)
        if path=='/diag/offline.js':return r.abort()
        if path=='/lib/forward.js':path='/forward.js'
        if path.startswith('/_plasma/'):
            assert path.split('/')[-1] in ('import-maps.js','module-lexer.js')
            return r.fulfill(content_type='text/javascript',path=Path('src')/path.split('/')[-1])
        if path not in files:return r.fulfill(status=404,body='missing')
        mime={'.json':'application/json','.wasm':'application/wasm','.txt':'text/plain'}.get(Path(path).suffix,'text/javascript')
        if path=='/wrong.js':mime='text/plain'
        r.fulfill(content_type=mime,body=files[path])
    # WebKit also routes blob: URLs through a catch-all handler. Leave
    # those to the browser, including the detector's isolated module.
    page.route('https://**/*',route)
    try:
        page.goto('https://app.invalid/')
        result=page.evaluate("""async ([script,method,legacy,hash])=>{
          if(legacy){
            // Simulate an engine accepting only the original map. Block
            // the isolated support probe without changing the tested page.
            const append=Element.prototype.appendChild
            Element.prototype.appendChild=function(node){
              if(node.tagName==='IFRAME')node.setAttribute('sandbox','')
              return append.call(this,node)
            }
            const appendMany=Element.prototype.append
            Element.prototype.append=function(...nodes){
              for(const node of nodes)if(node.tagName==='IFRAME')node.setAttribute('sandbox','')
              return appendMany.apply(this,nodes)
            }
          }
          const api=await import(script)
          const load=api[method],out=[]
          const supported=await api.detectMultipleImportMapSupport()
          out.push(supported,supported===await api.detectMultipleImportMapSupport())
          const add=map=>{
            const script=document.createElement('script')
            script.type='importmap'
            script.textContent=JSON.stringify(map)
            document.head.appendChild(script)
            return script
          }
          out.push((await load('early')).n)
          add({imports:{late:'/two.js',early:'/two.js','lib/':'/lib/','lib/sub/':'/lib/sub/',json:'/data.json',
                './mapped.js':'/red.js',entry:'/scope/main.js',warm:'/warm.js'},
               scopes:{'/scope/':{late:'/red.js'},'/scope/a/':{late:'/lib/module.js'}},
               integrity:{'/checked.js':hash,'/bad.js':hash}})
          add({imports:{alias:'late'}})
          for(const [name,parent] of [['early'],['late'],['alias'],['lib/module.js'],['lib/sub/module.js'],
             ['./mapped.js'],['late','https://app.invalid/scope/item.js'],['late','https://app.invalid/scope/a/item.js'],
             ['../red.js','https://app.invalid/scope/test.js?from#a'],['/lib/forward.js'],['/json.js']])
              out.push((await load(name,parent)).n)
          const entry=await load('entry')
          out.push(entry.state,entry.initial,await entry.run('late'))
          const lazy=await load('/lazy.js')
          add({imports:{after:'/lib/module.js'}})
          out.push(await lazy.get('after'))
          await api.preloadShim(['warm','warm','/missing.js'])
          out.push(globalThis.runs??0)
          const [a,b]=await Promise.all([load('warm'),load('warm')])
          out.push(a===b,a.n,globalThis.runs)
          for(const key of ['unknown','/missing.js','/wrong.js','/throw.js','/checked.js','/bad.js']){
            try{out.push((await load(key)).n)}catch(error){out.push([error.name,error.response?.status??null])}
          }
          return out
        }""",['/pinned.js' if bundle else '/_plasma/import-maps.js',method,legacy,integrity('/checked.js')])
        assert result[0]==(not legacy),result
        assert result[2:12]==[1,1,2,2,3,4,5,5,3,5],result
        assert result[14:22]==[[5,50,'https://app.invalid/scope/main.js','https://app.invalid/red.js'],1,5,3,0,True,1,1],result
        # Inspecting and then handing off a native subtree can issue two
        # requests. Keep integrity-bound sources on their validated bytes.
        counts={name:paths.count(name) for name in [*files,'/lib/forward.js','/missing.js']}
        shim=legacy or method=='importShim'
        # WebKit dispatches both concurrent native imports on a cold module.
        # The two callers must still observe one evaluation and one namespace.
        assert counts['/warm.js']==(3 if browser.browser_type.name=='webkit' else 2),counts
        assert counts['/checked.js']==(2 if shim and bundle else 1),counts
        assert counts['/bad.js']==1,counts
        del counts['/checked.js']
        diagnostics=[]
        if method=='importShim':
            diagnostics=page.evaluate("""async ref=>{
                const {importShim:load}=await import(ref?'/pinned.js':'/_plasma/import-maps.js')
                const list=[],reported=[]
                addEventListener('error',e=>{reported.push(e.error?.message);e.preventDefault()})
                for(const name of ['no-child','network','plain','unknown','source-dynamic','defer']){
                    try { await load('/diag/'+name+'.js');list.push('loaded') }
                    catch(e) { list.push([e.name,e.message,e.response?.status??null]) }
                }
                for(const name of ['source','quoted','broken','typed']){
                    try {
                        const m=await load('/diag/'+name+'.js')
                        list.push(name==='typed'?await m.data():m.valid??m.pair)
                    } catch(e) { list.push(e.name) }
                }
                try { await load('./relative.js','blob:https://app.invalid/example') }
                catch(e){ list.push([e.name,e.message]) }
                const base=document.createElement('base')
                base.href='/lib/'
                document.head.append(base)
                try { list.push((await load('./module.js')).n) }
                catch(e){ list.push([e.name,e.message]) }
                list.push(reported)
                return list
            }""",bool(bundle))
        return result,counts,diagnostics
    finally:
        page.close()

bundle=subprocess.check_output(['node_modules/.bin/esbuild','--bundle','--platform=browser','--format=esm','--log-level=error'],
    cwd='parity',input="export * from 'remix/multiple-import-maps-polyfill'",text=True)
# Cyclic graphs use only intercepted URLs. Record the HTTP requests separately
# from evaluation counts to catch duplicate modules hidden by identical exports.
def graphs(browser,bundle,legacy,method):
    from collections import Counter
    page=browser.new_page()
    sources={
        '/side.js':"globalThis.side=(globalThis.side||0)+1;export const side=globalThis.side",
        '/left.js':"export {side} from './side.js'",
        '/right.js':"export {side} from './side.js'",
        '/pure.js':"import {side as a} from './left.js';import {side as b} from './right.js';export const pair=[a,b]",
        '/a.js':"""import {read} from 'peer';import {side} from './side.js'
            globalThis.order.push('a')
            export const n=4;export {n as another}
            export default 'A'
            export const ask=()=>[read(),side]
        """,
        '/b.js':"""import value,{n,another} from 'first'
            globalThis.order.push('b')
            export const read=()=>[value,n,another]
        """,
        '/outer.js':"import {ask} from 'first';export const initial=ask()",
        '/self.js':"import {id as inner} from 'self';export const id='ok';export function check(){return inner}",
        '/circle/x.js':"import {y} from 'via';export const x=2;export function total(){return x+y()}",
        '/circle/y.js':"import {z} from './z.js';export const y=()=>z()+1",
        '/circle/z.js':"import {x} from './x.js';export const z=()=>x+1",
        '/other.js':"import {x} from './circle/x.js';export const copy=x",
        '/native-a.js':"import {b} from './native-b.js';export const a=5;export const read=()=>b()",
        '/native-b.js':"import {a} from './native-a.js';export const b=()=>a+1",
        '/lazy.js':"export const run=async key=>(await import(key)).ask()",
        '/err.js':"import 'peer';throw Error('once')",
        '/entry.js':"import './missing.js'; export const id=1",
        '/counter.js':"""import {read} from 'mirror'
            export let count=0
            export {count as default,count as "with space",read}
            export const increment=()=>++count
        """,
        '/mirror.js':"""import {default as value,count,"with space" as other} from 'counter'
            export const read=()=>[value,count,other]
        """,
        '/barrel.js':"""export * from 'counter'
            export * as counters from 'counter'
            export {default as zero} from 'counter'
        """,
        '/star.js':"export * from './leaf.js';export {read} from 'reader'",
        '/reader.js':"import {state} from 'star';export const read=()=>state",
        '/leaf.js':"export let state=10;export function change(){state+=1}",
        '/state.js':"export {state,change} from './leaf.js';export {read} from 'state-reader'",
        '/state-reader.js':"import {state} from 'state';export const read=()=>state",
        '/again.js':"""import {read} from 'again-reader'
            export {read}
            export let n=20
            export const bump=()=>++n
            export const lazy=()=>import('again-reader')
        """,
        '/again-reader.js':"import {n} from 'again';export const read=()=>n",
        '/consumer.js':"import * as counter from 'again';export {counter};export const initial=counter.read()",
        '/clash.js':"export * from './left-tag.js';export * from './right-tag.js'",
        '/left-tag.js':"export const tag='left'",
        '/right-tag.js':"export const tag='right'",
        '/consume.js':"import {tag} from 'clash';export const label=tag",
    }
    paths=Counter()
    def route(r):
        url=urlsplit(r.request.url).path
        if url=='/':return r.fulfill(body='<script type="importmap">{"imports":{"original":"/side.js"}}</script><body></body>',content_type='text/html')
        if url=='/pinned.js':return r.fulfill(body=bundle,content_type='text/javascript')
        if url.startswith('/_plasma/'):
            name=url.split('/')[-1]
            assert name in ('module-lexer.js','import-maps.js')
            return r.fulfill(path=Path('src')/name,content_type='text/javascript')
        paths[url]+=1
        if url in sources:return r.fulfill(body=sources[url],content_type='text/javascript')
        return r.fulfill(body='missing',status=404)
    page.route('https://**/*',route)
    try:
        page.goto('https://graphs.invalid/')
        result=page.evaluate("""async ([ref,legacy,method])=>{
            if(legacy){
                for(const name of ['append','appendChild']){
                    const original=Element.prototype[name]
                    Element.prototype[name]=function(...nodes){
                        for(const node of nodes)if(node.tagName==='IFRAME')node.setAttribute('sandbox','')
                        return original.apply(this,nodes)
                    }
                }
            }
            globalThis.order=[]
            const api=await import(ref?'/pinned.js':'/_plasma/import-maps.js'),load=api[method]
            if(await api.detectMultipleImportMapSupport()===legacy)throw Error('bad probe')
            const map=document.createElement('script')
            map.type='importmap'
            map.text=JSON.stringify({imports:{first:'/a.js',peer:'/b.js',self:'/self.js',alias:'/a.js',via:'/circle/y.js'}})
            document.head.append(map)
            const events=[]
            const check=async fn=>{try{events.push(await fn())}catch(e){events.push([e.name,e.response?.status??null])}}
            await api.preloadShim(['/pure.js','/pure.js','/missing.js'])
            events.push(globalThis.side??0)
            await check(async()=>{
                const [a,b]=await Promise.all([load('/pure.js'),load('/pure.js')])
                return [a===b,a.pair]
            })
            await check(async()=>{
                const [a,b]=await Promise.all([load('first'),load('alias')])
                return [a===b,a.ask(),globalThis.order.slice()]
            })
            await check(async()=>(await load('peer')).read())
            await check(async()=>(await load('/outer.js')).initial)
            await check(async()=>(await load('self')).check())
            await check(async()=>(await load('/circle/x.js')).total())
            await check(async()=>(await load('/other.js')).copy)
            await check(async()=>(await load('/native-a.js')).read())
            await check(async()=>(await load('/lazy.js')).run('first'))
            for(const url of ['/err.js','/missing.js','/entry.js']){
                const attempts=await Promise.allSettled([load(url),load(url)])
                events.push(attempts.map(x=>x.reason?.name),attempts[0].reason===attempts[1].reason)
            }
            events.push(globalThis.side,globalThis.order)
            return events
        }""",[bool(bundle),legacy,method])
        original=dict(sorted(paths.items()))
        paths.clear()
        bindings=page.evaluate("""async ([ref,method])=>{
            const api=await import(ref?'/pinned.js':'/_plasma/import-maps.js'),load=api[method]
            const map=document.createElement('script')
            map.type='importmap'
            const ids=['counter','mirror','barrel','reader','star','state','state-reader','again','again-reader','clash']
            map.text=JSON.stringify({imports:Object.fromEntries(ids.map(id=>[id,'/'+id+'.js']))})
            document.head.append(map)
            const trace=[]
            const barrel=await load('barrel')
            const count=await load('counter')
            trace.push([barrel.counters===count,'default' in barrel,barrel.read()])
            const snapshot=()=>[barrel.zero,barrel.count,count.default,count['with space'],count.read()]
            barrel.increment()
            trace.push(snapshot())
            count.increment()
            trace.push(snapshot())
            const state=await load('state')
            state.change()
            trace.push([state.state,state.read()])
            try {
                const star=await load('star')
                star.change()
                trace.push([star.state,star.read()])
            } catch(error) { trace.push(error.name) }
            const again=await load('again')
            const peer=await again.lazy()
            trace.push([peer===await load('again-reader'),again.read(),again.bump(),peer.read()])
            trace.push([again===await load('again'),again.bump(),again.read()])
            const consumer=await load('/consumer.js')
            trace.push([again===consumer.counter,consumer.initial,again.bump(),again.read()])
            trace.push([again===await load('again'),again.bump(),again.read()])
            trace.push(Object.keys(await load('clash')))
            try { trace.push((await load('/consume.js')).label) }
            catch(error) { trace.push(error.name) }
            return trace
        }""",[bool(bundle),method])
        return result,original,bindings,dict(sorted(paths.items()))
    finally:
        page.close()

def compare(browser):
    for method,legacy in [('importModule',False),('importShim',False),('importModule',True),('importShim',True)]:
        expected=exercise(browser,bundle,method,legacy)
        actual=exercise(browser,None,method,legacy)
        assert actual==expected,[(i,x,y) for i,(x,y) in enumerate(zip(expected,actual)) if x!=y]
        if method=='importShim':
            details=actual[2]
            assert len(details)==13 and details[0][2]==404 and len(details[-1])==2,details
            assert details[7:10]==[[9,7],'SyntaxError',42] and details[11]==3,details
        graph=graphs(browser,None,legacy,method)
        pinned=graphs(browser,bundle,legacy,method)
        assert graph==pinned,(graph,pinned)
        assert graph[0][2]==[True,[['A',4,4],1],['b','a']]
        assert graph[0][5:9]==['ok',6,2,6]
        assert graph[0][-2:]==[1,['b','a']]
        bindings=graph[2]
        assert bindings[0]==[True,False,[0,0,0]]
        assert bindings[2]==[2,2,2,2,([0]*3 if legacy else [2]*3)]
        assert bindings[3]==[11,10 if legacy else 11]
        assert bindings[4]==('SyntaxError' if legacy else [12,12])
        shim=legacy or method=='importShim'
        assert bindings[6]==[True,22,21 if shim else 22]
        assert bindings[7]==[True,22,23,22 if shim else 23]
        assert bindings[8]==[True,24,22 if shim else 24]
        assert bindings[-2:]==[[],'SyntaxError']
        print(method,legacy,len(actual[0]),'map states,',len(actual[2]),'diagnostics,',
              len(graph[0]),'cycle states,',len(graph[1]),'graph request counts,',
              len(graph[2]),'binding states and',len(graph[3]),'binding request counts matched')

def probe(browser,reference,mode):
    page=browser.new_page()
    nonce='WmFyYW5kYQ=='
    policy=f"script-src 'self' blob: 'nonce-{nonce}'"
    if mode=='trusted':
        policy+="; require-trusted-types-for 'script'; trusted-types remix/multiple-import-maps-polyfill"
    if mode in ('blocked','removed'):
        policy="script-src 'self' blob:"
    def serve(route):
        path=urlsplit(route.request.url).path
        if path=='/':
            return route.fulfill(content_type='text/html',headers={'Content-Security-Policy':policy},
                body=f'<script nonce="{nonce}" type="importmap">{{"imports":{{"code":"/code.js"}}}}</script>')
        if path=='/code.js':
            return route.fulfill(content_type='text/javascript',body='export default 7')
        if path=='/pinned.js':return route.fulfill(body=reference,content_type='text/javascript')
        if path in ('/import-maps.js','/module-lexer.js'):
            return route.fulfill(path=Path('src')/path[1:],content_type='text/javascript')
        return route.abort()
    page.route('https://**/*',serve)
    try:
        page.goto('https://policy.invalid/')
        return page.evaluate("""async ([ref,mode])=>{
            if(mode==='unsupported')Object.defineProperty(HTMLScriptElement,'supports',{value:undefined})
            const create=document.createElement,frames=[]
            document.createElement=function(...args){
                const node=create.apply(this,args)
                if(node.tagName==='IFRAME'){
                    frames.push(node)
                    if(mode==='denied')throw new DOMException('blocked','SecurityError')
                }
                return node
            }
            const api=await import(ref?'/pinned.js':'/import-maps.js')
            const started=frames.length
            if(mode==='removed'||mode==='denied'){
                // Let the blocked probe finish without calling any API.
                // Remove the initial map before the application first imports.
                if(frames[0]?.isConnected)await new Promise((resolve,reject)=>{
                    const timer=setTimeout(()=>reject(Error('probe still present')),5000)
                    const observer=new MutationObserver(()=>{
                        if(!frames[0].isConnected){
                            clearTimeout(timer)
                            observer.disconnect()
                            resolve()
                        }
                    })
                    observer.observe(document.head,{childList:true})
                })
                await new Promise(resolve=>setTimeout(resolve,0))
                document.querySelector('script[type=importmap]').remove()
            }
            const first=api.detectMultipleImportMapSupport()
            const trace=[first===api.detectMultipleImportMapSupport(),await first,document.querySelectorAll('iframe').length]
            await api.preloadShim('code')
            for(const load of [api.importModule,api.importShim]){
                try { trace.push((await load('code')).default) }
                catch(error) { trace.push([error.name,error.message]) }
            }
            return [started,frames.length,trace]
        }""",[bool(reference),mode])
    finally:page.close()

def late_integrity(browser):
    # A fetch completed before its digest was known is not evidence that
    # the bytes are safe. Do not hand that response to the evaluator.
    page=browser.new_page()
    requests=[]
    def serve(route):
        path=urlsplit(route.request.url).path
        if path=='/':return route.fulfill(content_type='text/html',body='<script type="importmap">{}</script>')
        if path in ('/import-maps.js','/module-lexer.js'):
            return route.fulfill(path=Path('src')/path[1:],content_type='text/javascript')
        if path in ('/changed.js','/invalid.js'):
            requests.append(path)
            body=files['/checked.js'] if path=='/changed.js' and requests.count(path)==2 else 'globalThis.unsafe=true'
            return route.fulfill(content_type='text/javascript',body=body)
        return route.abort()
    page.route('https://**/*',serve)
    try:
        page.goto('https://integrity.invalid/')
        result=page.evaluate("""async hash=>{
            const api=await import('/import-maps.js')
            await api.preloadShim(['/changed.js','/invalid.js'])
            const script=document.createElement('script')
            script.type='importmap'
            script.text=JSON.stringify({integrity:{'/changed.js':hash,'/invalid.js':hash}})
            document.head.append(script)
            const trace=[]
            for(const url of ['/changed.js','/invalid.js','/changed.js','/invalid.js']){
                try { trace.push((await api.importShim(url)).n) }
                catch(error) { trace.push(error.name) }
            }
            return [trace,!!globalThis.unsafe]
        }""",integrity('/checked.js'))
        assert result==[[456,'TypeError',456,'TypeError'],False],result
        assert sorted(requests)==['/changed.js']*2+['/invalid.js']*2,requests
    finally:page.close()

# A conflict must leave all preceding deltas uninstalled and reload exactly
# once. Capture the original document just before the navigation commits.
from spa_browser import bundle as component_bundle
from component_browser import serve as local
def conflict(browser,ref,mode):
    page=browser.new_page()
    page.set_default_timeout(5500)
    page.route('https://**/*',local)
    if ref:page.route('**/pinned.js',lambda r:r.fulfill(body=ref,content_type='text/javascript'))
    try:
        page.goto('https://app.invalid/')
        page.evaluate("""async ([reference,mode])=>{
          const {run}=reference?(await import('/pinned.js')).component:await import('/plasma/component.js')
          const tag=data=>'<script data-rmx-import-map type="importmap">'+JSON.stringify(data)+'</script>'
          const base={imports:{app:'/app.js'},scopes:{'/x/':{pkg:'/one.js'}},integrity:{'/one.js':'sha256-YQ=='}}
          document.head.insertAdjacentHTML('beforeend',tag(base))
          document.body.innerHTML='<!-- rmx:f:f11111111 --><p>Start</p><!-- /rmx:f --><script type="application/json" id="rmx-data">{"f":{"f11111111":{"src":"/list","name":"list","status":"resolved"}}}</script>'
          const next=mode==='scope'?{scopes:{'./x/':{pkg:'/two.js'}}}:mode==='integrity'?
            {integrity:{'./one.js':'sha256-Yg=='}}:mode==='pending'?{imports:{fresh:'/other.js'}}:{imports:{app:null}}
          const app=run({loadModule(){},resolveFrame(){return tag({imports:{fresh:'/fresh.js'}})+tag(next)+'<b>Changed</b>'}})
          await app.ready()
          let navigationInfo
          navigation.addEventListener('navigate',event=>{navigationInfo=event.info})
          window.addEventListener('pagehide',()=>sessionStorage.setItem('result',JSON.stringify([
            document.head.querySelectorAll('script[data-rmx-import-map]').length,document.body.innerText,navigationInfo
          ])))
          window.go=()=>{void app.frames.get('list').reload()}
        }""",[bool(ref),mode])
        with page.expect_navigation(wait_until='load'):page.evaluate('()=>go()')
        return page.evaluate('JSON.parse(sessionStorage.result)')
    finally:page.close()
if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engines',nargs='+',choices=['chromium','firefox','webkit'],default=['chromium'])
    engines=parser.parse_args().engines
    ref=component_bundle()
    with sync_playwright() as p:
        for engine in engines:
            browser=getattr(p,engine).launch(executable_path=os.getenv(engine.upper()) or None)
            try:
                print(engine,browser.version)
                compare(browser)
                for mode in ['nonce','trusted','blocked','unsupported','removed','denied']:
                    pinned=probe(browser,bundle,mode)
                    actual=probe(browser,None,mode)
                    assert pinned==actual,(mode,pinned,actual)
                    started,finished,actual=actual
                    assert started==finished==(0 if mode=='unsupported' else 1)
                    assert actual[:3]==[True,mode in ('nonce','trusted'),0],(mode,actual)
                    if mode!='unsupported':assert actual[3:]==[7,7]
                    else:assert [error[0] for error in actual[3:]]==['TypeError']*2
                    print('feature probe',mode)
                late_integrity(browser)
                print('late integrity enforced')
                for kind in ['scope','integrity','pending','null']:
                    assert conflict(browser,ref,kind)==conflict(browser,None,kind)==[1,'Start','remix-document-reload']
                    print('atomic rejection',kind)
            finally:browser.close()
