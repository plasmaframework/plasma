"""Verify playback before the full download, including worker and retry paths.

Uses only the replay assets on loopback. Supply --site site/out to exercise a
built site's CSP, subdirectory mounting and asset list. Without it the public
template runs in replay-only mode at the root of the test server.
"""
import argparse
from collections import Counter
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TYPES = {'.html':'text/html', '.woff':'font/woff', '.js':'text/javascript', '.jpg':'image/jpeg',
         '.css':'text/css', '.svg':'image/svg+xml', '.json':'application/json', '.gz':'application/gzip'}


class Delivery:
    def __init__(self, site, broken):
        base = site/'globe' if site else ROOT/'tutorial/airspace'
        self.mount = '/globe' if site else ''
        self.requests = Counter()
        self.lock = Lock()
        self.broken = broken
        self.release = Event()
        self.first = []
        self.waiting = 0
        self.peak = 0
        self.files = {}
        for sub in ['data','public']:
            for file in (base/sub).iterdir():
                if file.suffix in TYPES and file.is_file():
                    self.files[self.mount+'/'+sub+'/'+file.name] = (TYPES[file.suffix],file.read_bytes())
        if site:
            html = (base/'index.html').read_bytes()
        else:
            html = (base/'public/index.html').read_bytes().replace(
                b'<html lang="en-AU">',b'<html lang="en-AU" data-replay-only>')
        assert b'data-replay-only' in html
        self.files[self.mount+'/'] = ('text/html; charset=utf-8',html)

    def receive(self, url):
        row = self.files.get(url)
        if row is None:
            return 404,'text/plain',b'No such replay resource'
        kind,content = row
        match = re.search(r'/data/tracks-(\d+)\.gz$',url)
        if match:
            index = int(match[1])
            with self.lock:
                self.requests[index] += 1
                self.first.append(index)
                self.waiting += 1
                self.peak = max(self.waiting,self.peak)
                reject = index == self.broken and self.requests[index] == 1
            try:
                if index != 0 and not self.release.wait(30):
                    return 503,kind,b'Timed out waiting for opening frame'
                if reject:
                    if index == 0:
                        return 200,kind,content[:-1]+bytes([content[-1]^1])
                    return 503,kind,b'Unavailable'
            finally:
                with self.lock:
                    self.waiting -= 1
        return 200,kind,content


@contextmanager
def serving(data):
    class Server(ThreadingHTTPServer):
        # The browser may open six connections at once for a fresh page.
        request_queue_size = 32

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            code,kind,content = data.receive(urlsplit(self.path).path)
            self.send_response(code)
            self.send_header('Content-Type',kind)
            self.send_header('Content-Length',str(len(content)))
            # Match the app. A complete 200 can enter the HTTP cache before
            # the replay reader discovers damage in the gzip trailer.
            cache = 'private, max-age=3600' if code == 200 and kind == 'application/gzip' else 'no-store'
            self.send_header('Cache-Control',cache)
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, *args):
            pass

    with Server(('127.0.0.1',0),Handler) as server:
        thread = Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}{data.mount}/'
        finally:
            data.release.set()
            server.shutdown()
            thread.join()


def exercise(context,site,broken,worker):
    data = Delivery(site,broken)
    errors = []
    page = context.new_page()
    page.set_default_timeout(20000)
    page.on('pageerror',lambda error:errors.append(str(error)))
    try:
        with serving(data) as base:
            if broken == 0:
                # A damaged first part must never be mistaken for a playable midnight.
                data.release.set()
            if not worker:
                page.add_init_script("window.Worker=class{constructor(){throw Error('No workers')}}")
            else:
                page.add_init_script("""window.Worker=class extends Worker {
                    constructor(...args) {
                        super(...args)
                        this.addEventListener('message',({data})=>{
                            if (data.index===0 && data.buffer instanceof ArrayBuffer)
                                document.documentElement.dataset.openedInWorker='yes'
                        })
                    }
                }""")
            page.goto(base+'#tour',wait_until='domcontentloaded')
            if broken:
                expect(page.locator('#tourRegion')).to_have_text('Europe',timeout=20000)
                expect(page.locator('html')).to_have_attribute('data-opened-in-worker','yes')
                expect(page.locator('#tourCount')).to_have_text(re.compile(r'[1-9][0-9,]*'))
                expect(page.locator('#earth')).to_have_attribute('data-renderer',re.compile('webgl|canvas'))
                expect(page.locator('#scope')).to_have_text('Loading tracks')
                assert data.first[0]==0 and data.requests[0]==1
                assert len(data.first)<=4, data.first
                data.release.set()
            expect(page.locator('#scope')).to_have_text('Partial coverage',timeout=35000)
            expect(page.locator('#retry')).to_be_visible()
            if broken:
                expect(page.locator('#now')).to_have_text('02:00:00',timeout=15000)
                expect(page.locator('#busy')).to_contain_text('Waiting')
                expect(page.locator('#tourCount')).to_have_text('—')
                page.wait_for_timeout(300)
                expect(page.locator('#now')).to_have_text('02:00:00')
            else:
                expect(page.locator('#tourHud')).to_be_hidden()
            assert data.requests==Counter(range(12)),data.requests
            assert data.peak<=3, data.peak
            page.locator('#retry').click()
            expect(page.locator('#scope')).to_have_text('Global air traffic',timeout=20000)
            expect(page.locator('#busy')).to_be_hidden()
            expect(page.locator('#tourHud')).to_be_visible()
            expect(page.locator('#tourCount')).to_have_text(re.compile(r'[1-9][0-9,]*'))
            if worker:
                expect(page.locator('html')).to_have_attribute('data-opened-in-worker','yes')
            if broken:
                expect(page.locator('#now')).not_to_have_text('02:00:00')
            else:
                expect(page.locator('#now')).to_have_text('00:00:00')
                expect(page.locator('#play')).to_have_attribute('aria-label','Play replay')
            assert data.requests==Counter([*range(12),broken]),data.requests
            page.locator('#dayRun').click()
            expect(page.locator('#total')).to_have_text('4,745')
            expect(page.locator('#callsign')).to_have_text('UAL2441')
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            if broken == 0:
                # Open a fresh document with the same part URLs. The repair
                # must replace the bad entry and preserve all other hits.
                page.goto(base+'?warm#tour',wait_until='domcontentloaded')
                expect(page.locator('#tourHud')).to_be_visible(timeout=20000)
                expect(page.locator('#scope')).to_have_text('Global air traffic',timeout=20000)
                expect(page.locator('#status')).to_be_hidden()
                assert data.requests==Counter([*range(12),broken]),data.requests
            assert not errors,errors
    except BaseException:
        print('Replay requests',data.first,'page errors',errors,flush=True)
        raise
    finally:
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site',type=Path)
    parser.add_argument('--engine',choices=['chromium','firefox','webkit'],action='append')
    args = parser.parse_args()
    with sync_playwright() as engines:
        for engine in args.engine or ['chromium','firefox','webkit']:
            for broken,worker in ((1,True),(0,True),(0,False)):
                # WebKit private contexts do not retain this HTTP cache
                # between documents. Use a fresh, disposable profile per case.
                with TemporaryDirectory() as profile, getattr(engines,engine).launch_persistent_context(
                    profile,viewport={'width':390,'height':844},has_touch=True,
                    reduced_motion='no-preference' if broken else 'reduce'
                ) as context:
                    exercise(context,args.site,broken,worker)
                    print(f'{engine} {context.browser.version} opened and recovered interval {broken} (worker={worker})',flush=True)
