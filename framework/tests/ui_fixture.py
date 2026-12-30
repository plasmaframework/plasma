"""Run a Rust example and the pinned UI modules in isolated browser contexts."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
from subprocess import Popen, PIPE
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

modules = Path('parity/node_modules/@remix-run').resolve()
assert json.loads((modules/'ui/package.json').read_text())['version']=='0.16.0'


def reference(name, *, style='', extra='<div id="destination"></div>'):
    """Serve local fixtures only. Refuse imports that escape the pinned modules."""
    html = """<!doctype html>
        <script type="importmap">{"imports":{"tabbable":"/tabbable.js",
          "@remix-run/data-schema/experimental":"/data-schema/dist/experimental.js",
          "@remix-run/data-schema/experimental/form":"/data-schema/dist/experimental-form.js",
          "@remix-run/component":"/component/dist/index.js",
          "@remix-run/component/jsx-runtime":"/component/dist/jsx-runtime.js"}}</script>
        <style>""" + style + """</style><div id="ref"></div>""" + extra + """
        <script type="module" src="/ref.js"></script>"""
    files = {'/ref.js':Path('parity')/(name+'.mjs'),
             '/tabbable.js':modules.parent/'tabbable/dist/index.esm.js'}

    def serve(route):
        path=urlparse(route.request.url).path
        if path=='/':
            return route.fulfill(content_type='text/html', body=html)
        file=files.get(path)
        if file is None:
            file=(modules/path.lstrip('/')).resolve()
            if not (file.is_relative_to(modules) and file.suffix=='.js' and file.is_file()):
                return route.abort()
        return route.fulfill(path=file, content_type='text/javascript')

    return serve


def check_subscriptions(pages,group):
    for page in pages:
        page.route('**/ui-lifecycle.mjs',lambda r:r.fulfill(
            path=Path('parity/ui-lifecycle.mjs'),content_type='text/javascript'))
    expected,actual=[page.evaluate("""async ([reference,group])=>{
        const {subscriptions}=await import('/ui-lifecycle.mjs')
        return subscriptions(reference,group)
    }""",[i==0,group]) for i,page in enumerate(pages)]
    assert expected.keys()==actual.keys()
    for name,trace in expected.items():
        assert trace[1:3]==[[False],'EventReentry'] and trace[4:]==[[True,False],'AbortError',[True,True]],(name,trace)
        assert trace==actual[name],(name,trace,actual[name])
    print(len(expected),'capture and bubbling subscription lifecycles matched UI 0.16.0')


def run_browsers(compare, example=None):
    parser=argparse.ArgumentParser()
    parser.add_argument('--engines',nargs='+',choices=['chromium','firefox','webkit'],default=['chromium'])
    engines=parser.parse_args().engines
    with ExitStack() as stack:
        pw=stack.enter_context(sync_playwright())
        args=[]
        if example:
            server=stack.enter_context(Popen(['target/debug/examples/'+example],
                env={**os.environ,'PLASMA_PORT':'0'},stdout=PIPE,text=True))
            stack.callback(server.terminate)
            url=server.stdout.readline().strip()
            assert url.startswith('http://127.0.0.1:'),url
            args.append(url)
        for engine in engines:
            browser=getattr(pw,engine).launch(executable_path=os.getenv(engine.upper()) or None)
            try:
                print(engine,browser.version)
                compare(browser,*args)
            finally:browser.close()
