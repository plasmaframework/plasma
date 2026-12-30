"""Compare application callbacks over real SSE with a disposable local asset server."""
import argparse,json,os,subprocess
from pathlib import Path
from threading import Thread
from queue import Queue
from urllib.parse import urlsplit,parse_qs
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from component_browser import reference,source as application

pinned=subprocess.check_output(['node','--input-type=module','-e',"""
import {createHmrClientSource} from './node_modules/@remix-run/assets/dist/lib/hmr.js'
console.log(createHmrClientSource({eventPathname:'/changes',dataKey:'assets'}))
"""],cwd='parity')
source=Path('src/asset-hot.js').read_bytes()
page_html=b"""<!doctype html><meta name="rmx-nonce" nonce="local">
<script type="importmap" data-rmx-import-map nonce="local">{"imports":{"old":"/a.js"}}</script>
<link rel=stylesheet href="/theme.css"><body>test</body>"""

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        url=urlsplit(self.path)
        stamp=parse_qs(url.query).get('t',['0'])[0]
        def send(data,mime='text/javascript',status=200):
            self.send_response(status)
            self.send_header('Content-Type',mime)
            self.send_header('Cache-Control','no-store')
            self.end_headers()
            self.wfile.write(data)
        if url.path=='/':return send(page_html,'text/html')
        if url.path=='/hot.js':return send(self.server.source)
        if url.path.startswith('/runtime/'):
            root=self.server.modules
            file=(root/url.path.removeprefix('/runtime/')).resolve()
            if file.is_relative_to(root) and file.suffix=='.js' and file.is_file():
                return send(file.read_bytes())
        if url.path=='/theme.css':
            return send(b'body{color:red}' if stamp=='0' else b'body{color:green}','text/css',404 if stamp=='7' else 200)
        if url.path=='/changes':
            send(b': ready\n\n','text/event-stream')
            while True:
                msg=self.server.events.get(timeout=15)
                if msg is None:return
                try:
                    self.wfile.write(b'data: '+json.dumps(msg).encode()+b'\n\n')
                    self.wfile.flush()
                except OSError:return
        if url.path=='/part.js' and stamp=='8':return send(b'broken','text/plain',503)
        if url.path in ('/self.js','/part.js','/one.js','/a.js'):
            return send(('export const value='+str(int(stamp))).encode())
        send(b'','text/plain',404)

def replay(browser,oracle,reason):
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        server.source=pinned if oracle else source
        server.modules=reference if oracle else application
        server.events=Queue()
        worker=Thread(target=server.serve_forever,args=(.05,),daemon=True)
        worker.start()
        page=browser.new_page()
        page.set_default_timeout(4500)
        try:
            if reason=='runtime':
                page.add_init_script('sessionStorage.docs=1+Number(sessionStorage.docs||0)')
            page.goto('http://127.0.0.1:'+str(server.server_port))
            if reason=='runtime':
                # A component-managed history entry can intercept reload().
                # HMR still needs a new document to pick up the changed graph.
                page.evaluate("""async pinned=>{
                  const {run}=await import(pinned?'/runtime/index.js':'/runtime/component.js')
                  const app=run({loadModule(){throw Error('Unexpected module')},resolveFrame(){
                    sessionStorage.resolved='frame'
                    return '<p>Frame</p>'
                  }})
                  await app.ready()
                  const api=await import('/hot.js')
                  window.channel=pinned?api:api.connectAssets('/changes')
                }""",oracle)
                server.events.put({'type':'browser:reload'})
                page.wait_for_function("sessionStorage.docs==='2'||sessionStorage.resolved")
                page.wait_for_load_state()
                return page.evaluate("""()=>[sessionStorage.docs,sessionStorage.resolved??null,
                    typeof window.channel,performance.getEntriesByType('navigation')[0].type]""")
            page.evaluate("""async oracle=>{
              const api=await import('/hot.js')
              window.channel=oracle?api:api.connectAssets('/changes')
              const create=channel.createHotContext
              window.log=[]
              const self=create('/self.js')
              self.data.v=1
              self.dispose(async d=>{await Promise.resolve();log.push(['dispose',++d.v])})
              self.accept(m=>{log.push(['self',m.value]);if(m.value===4)self.invalidate('handoff')})
              self.on('server:update',event=>log.push(['server',event.timestamp]))
              const parent=create('/parent.js')
              parent.accept('./self.js',m=>log.push(['parent',m.value]))
              parent.dispose(()=>log.push(['parent-dispose']))
              parent.accept(['./one.js','./part.js'],async mods=>log.push(['array',...mods.map(m=>m?.value??null)]))
              parent.accept('/part.js',m=>log.push(['single',m.value]))
              parent.on('server:update',async e=>log.push(['done',e.timestamp]))
              const part=create('/part.js')
              part.dispose(()=>log.push(['drop']))
              create('/noaccept.js')
            }""",oracle)
            rows=[]
            def emit(n,entry):
                server.events.put({'type':'browser:update','data':{'assets':{'timestamp':n,'updates':[entry]}}})
            for n,path in enumerate(['/self.js','/part.js','/one.js','/self.js','/self.js','/theme.css','/theme.css','/part.js'],1):
                entry={'type':'css' if path.endswith('css') else 'js','path':path}
                if path in ['/one.js','/part.js']:entry.update(path='/parent.js',acceptedPath=path)
                if n in (4,5):entry['importMap']={'imports':{'new':'/one.js','old':'/a.js'},'scopes':{'/x/':{'tool':'/part.js'}}}
                emit(n,entry)
                server.events.put({'type':'server:update','timestamp':100+n})
                page.wait_for_function('n=>log.some(x=>x[0]==="done"&&x[1]===n)',arg=100+n)
                rows.append(page.evaluate("""()=>[log.splice(0),getComputedStyle(document.body).color,
                    [...document.querySelectorAll('script[type=importmap]')].map(s=>[s.nonce,JSON.parse(s.textContent)])]"""))
            rows.append(page.evaluate("()=>channel.createHotContext('/self.js').data.v"))
            with page.expect_navigation(wait_until='load'):
                if reason=='conflict':emit(9,{'type':'js','path':'/self.js','importMap':{'imports':{'old':'/b.js'}}})
                elif reason=='decline':emit(9,{'type':'js','path':'/noaccept.js'})
                else:server.events.put({'type':'browser:reload'})
            assert page.evaluate('typeof window.channel')=='undefined'
            return rows
        finally:
            server.events.put(None)
            page.close()
            server.shutdown()
            worker.join()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime-only',action='store_true')
    args=parser.parse_args()
    with sync_playwright() as p:
        for engine in ('chromium','firefox','webkit'):
            browser=getattr(p,engine).launch(executable_path=os.getenv(engine.upper()) or None)
            try:
                expected=replay(browser,True,'runtime')
                actual=replay(browser,False,'runtime')
                assert expected[:3]==['2',None,'undefined'] and actual==expected,(engine,expected,actual)
                print(engine,'replaced the managed document after browser:reload')
                if engine!='chromium' or args.runtime_only:continue
                for reason in ('decline','conflict','reload'):
                    expected=replay(browser,True,reason)
                    actual=replay(browser,False,reason)
                    assert actual==expected,[(i,a,b) for i,(a,b) in enumerate(zip(expected,actual)) if a!=b]
                    assert ['parent',4] in actual[3][0] and ['single',108] in actual[7][0]
                    assert actual[5][1]==actual[6][1]=='rgb(0, 128, 0)'
                    assert actual[-1]==4
                    print(reason,len(actual),'asset updates and page reload matched')
            finally:browser.close()
