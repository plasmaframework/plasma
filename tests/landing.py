"""Exercise the site and its WebAssembly worker in three browser engines.

Pass --reference-wasm for a pixel comparison against the original renderer.
The optional reference is served only through Playwright's test route.
"""

import argparse
import base64
import re
import struct
from contextlib import contextmanager
from functools import partial
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright
from server import serve

BLOOD = Path(__file__).resolve().parents[1]
WEB = BLOOD / 'site/web'
OUT = BLOOD / 'site/out'
ENGINES = ('chromium', 'firefox', 'webkit')
REPO = 'https://github.com/plasmaframework/plasma'
VERSIONS = dict(re.findall(r'^const (\w+)_VERSION: str = "([^"]+)"',
                           (BLOOD / 'cli/compiler.blood').read_text(), re.M))
TAG = 'v' + VERSIONS['PLASMA']
PUBLIC_TAG = 'v0.1.0-alpha.6'
PUBLIC_BLOOD = '0.0.28'
RELEASE = f'{REPO}/releases/tag/{PUBLIC_TAG}'
SKY_PROJECT = f'{REPO}/releases/download/{PUBLIC_TAG}/airspace-project.zip'
FOLIO_PROJECT = f'{REPO}/releases/download/{PUBLIC_TAG}/folio-project.zip'


DOCS = (
    'create-a-project',
    'routes-and-urls',
    'html-and-json',
    'forms-and-actions',
    'middleware',
    'http-client',
    'sqlite',
    'testing-and-builds',
    'working-with-agents',
    'examples',
)
LESSONS = (
    'getting-started',
    'serve-sydney',
    'fetch-forecasts',
    'render-the-forecast',
    'compare-cities',
    'explore-sydney-history',
    'keep-a-weather-journal',
    'build-and-run',
)
AIRSPACE = (
    'serve-a-globe',
    'load-the-world-in-parallel',
    'connect-the-live-fleet',
    'animate-flight-paths',
    'explore-a-flight',
    'record-and-replay',
    'share-the-controls',
    'build-the-standalone-app',
)
FOLIO = (
    'start-the-studio',
    'design-a-template',
    'count-the-tasks',
    'serve-a-progress-report',
    'link-the-report',
    'edit-together',
    'track-a-launch',
    'build-and-verify',
)
BLOOD_WEB = (
    'prepare-the-workspace',
    'add-status-to-folio',
    'render-a-heading',
    'export-the-projects',
    'change-a-project',
)
PAGES = (
    '',
    'start/',
    'framework/',
    'examples/',
    'guide/',
    'intro/',
    'docs/',
    'tutorial/',
    'airspace/',
    'folio/',
    'blood-web/',
    'globe/',
    'studio/',
    *(f'docs/{slug}/' for slug in DOCS),
    *(f'tutorial/{slug}/' for slug in LESSONS),
    *(f'airspace/{slug}/' for slug in AIRSPACE),
    *(f'folio/{slug}/' for slug in FOLIO),
    *(f'blood-web/{slug}/' for slug in BLOOD_WEB),
)


class Preview(HTMLParser):
    """Read the document head without executing any client code."""

    def __init__(self, html):
        super().__init__()
        self.meta = {}
        self.canonical = []
        self.feed(html.split('</head>', 1)[0])

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == 'link' and fields.get('rel') == 'canonical':
            self.canonical.append(fields['href'])
        if tag == 'meta':
            key = fields.get('property', '') or fields.get('name', '')
            if key.startswith(('og:', 'twitter:')) or key in ('description', 'robots'):
                assert key not in self.meta, key
                assert ('property' if key.startswith('og:') else 'name') in fields, key
                self.meta[key] = fields['content']


def previews():
    origin = 'https://plasmaweb.dev/'
    titles, descriptions = set(), set()
    for path in PAGES:
        preview = Preview((OUT / path / 'index.html').read_text())
        meta = preview.meta
        assert preview.canonical == [origin + path], path
        assert meta['og:url'] == origin + path
        assert meta['og:site_name'] == 'Plasma' and meta['og:locale'] == 'en_AU'
        reader = path.startswith(('docs/', 'tutorial/', 'airspace/', 'folio/', 'blood-web/'))
        assert meta['og:type'] == ('article' if reader else 'website'), path
        assert meta['twitter:card'] == 'summary_large_image'
        for field in ('title', 'description', 'image', 'image:alt'):
            assert meta[f'og:{field}'] == meta[f'twitter:{field}']
            assert meta[f'og:{field}'].strip() and '@@' not in meta[f'og:{field}']
        assert meta['description'] == meta['og:description']
        assert len(meta['og:title']) <= 70 and len(meta['description']) <= 200
        assert meta['og:image'] == origin + 'assets/og-image.png'
        assert meta['og:image:type'] == 'image/png'
        assert (meta['og:image:width'], meta['og:image:height']) == ('1200', '630')
        titles.add(meta['og:title'])
        descriptions.add(meta['description'])
    assert len(titles) == len(descriptions) == len(PAGES)
    png = (OUT / 'assets/og-image.png').read_bytes()
    assert png.startswith(b'\x89PNG\r\n\x1a\n') and len(png) < 5_000_000
    assert struct.unpack('>II', png[16:24]) == (1200, 630)
    for file in (OUT / '404.html', BLOOD / 'bin/tutorial.html', BLOOD / 'bin/airspace.html', BLOOD / 'bin/folio.html'):
        preview = Preview(file.read_text())
        assert not preview.canonical
        assert not any(key.startswith(('og:', 'twitter:')) for key in preview.meta)


def check_screenshots():
    expected = set()
    for book, folder, source, photos in (
        ('airspace', 'airspace/screens', 'airspace-lessons', ('world', 'tour', 'trails', 'details', 'mobile')),
        ('folio', 'folio/screens', 'folio-lessons', ('studio', 'checklist', 'report', 'board', 'mobile')),
        ('tutorial', 'screens', 'lessons', ('sydney', 'hours', 'compare', 'archive', 'conflict')),
    ):
        offline = (BLOOD / 'bin' / f'{book}.html').read_text()
        reader = (BLOOD / 'bin' / f'{source}.html').read_text()
        full = (OUT / book / 'index.html').read_text()
        chapters = [f.read_text() for f in (OUT / book).glob('*/index.html')]
        assert len(chapters) == 8
        for name in photos:
            key = book if name in ('world', 'studio') else f'{book}-{name}'
            target = f'assets/{key}.jpg'
            raw = (BLOOD / 'tutorial' / folder / f'{name}.jpg').read_bytes()
            data = 'data:image/jpeg;base64,' + base64.b64encode(raw).decode()
            assert reader.count(data) == offline.count(data) == 1, name
            assert raw == (OUT / target).read_bytes(), name
            ref = f'src="/{target}"'
            assert full.count(ref) == 1 and ref not in offline, name
            if book in ('airspace', 'folio'):
                tag = next(tag for tag in re.findall(r'<img [^>]+>', full) if ref in tag)
                assert ('loading="lazy"' in tag) == (name != photos[0]), name
                assert 'style="width:100%"' in tag, name
            # The cover precedes the lesson headings and appears only in the full book.
            assert sum(text.count(ref) for text in chapters) == int(name != photos[0]), name
            expected.add(target)
    for doc in OUT.rglob('*.html'):
        page = doc.read_text()
        assert 'data:image/jpeg;base64,' not in page, doc
        assert set(re.findall(r'src="/(assets/[^"]+\.jpg)"', page)) <= expected, doc
    return expected


def assets():
    copied = (
        'mark.svg',
        'llms.txt',
        'blood.css',
        'engine.js',
        'intro.js',
        'desk.js',
        'sections.js',
        'connect.js',
        'assets/desk0.png',
        'assets/desk1.png',
        'assets/desk2.png',
        'style.css',
        'page.js',
        'assets/og-image.png',
        'assets/plasma.png',
        'assets/sky.png',
        'assets/mono.woff',
        'assets/space.woff',
        'assets/bold.woff',
        'assets/copper-spill.mp3',
        'assets/OFL-dm-mono.txt',
        'assets/OFL-space-grotesk.txt',
    )
    expected = {*copied, 'notices.txt', 'assets/effect.wasm', '404.html'}
    for name in ('plasma-start', 'plasma-routes', 'plasma-data'):
        path = f'skills/{name}/SKILL.md'
        expected.add(path)
        assert (OUT / path).read_bytes() == (BLOOD / '.agents' / path).read_bytes()
        assert f'(/{path})' in (OUT / 'llms.txt').read_text()
    expected.update(f'{path}index.html' for path in PAGES)
    # Served photos have short URLs. The same captures stay inline in the
    # three immutable downloads and in the reader's inputs to the site builder.
    expected.update(check_screenshots())
    studio = BLOOD / 'tutorial/workspace'
    for src in (studio / 'public').iterdir():
        if src.name.startswith('.') or src.name == 'index.html':
            continue
        path = 'studio/' + src.name
        expected.add(path)
        source = WEB / 'studio.js' if src.name == 'transport.js' else src
        assert (OUT / path).read_bytes() == source.read_bytes(), path
    for file, source in [
        ('menus.js', BLOOD / 'bin/studio-menus.js'),
        ('choices.js', BLOOD / 'bin/studio-choices.js'),
        ('notices.js', BLOOD / 'bin/studio-notices.js'),
        ('drafts.js', BLOOD / 'bin/studio-drafts.js'), ('seed.json', studio / 'data/seed.json'),
        ('studio-store.js', WEB / 'studio-store.js'), ('studio.css', WEB / 'studio.css'),
    ]:
        expected.add('studio/' + file)
        assert (OUT / 'studio' / file).read_bytes() == source.read_bytes()
    demo = (OUT / 'studio/index.html').read_text()
    assert 'href="/folio/"' in demo and "connect-src 'self'" in demo and 'id="reset-demo"' in demo
    replay = BLOOD / 'tutorial/airspace'
    excluded = {'index.html', 'recordings.js', 'qr.js', 'pair.js', 'feed.js'}
    for folder in ('public', 'data'):
        for src in (replay/folder).iterdir():
            if src.name in excluded or src.name.startswith('.'):
                continue
            path='globe/'+src.relative_to(replay).as_posix()
            expected.add(path)
            assert (OUT / path).read_bytes()==src.read_bytes(), path
    standalone = (OUT/'globe/index.html').read_text()
    assert 'data-replay-only' in standalone and 'href="/airspace/"' in standalone
    assert '/globe/public/sky.js' in standalone and 'href="/tutorial"' not in standalone
    assert 'name="cirrus-port"' not in standalone and "connect-src 'self'" in standalone
    actual = {f.relative_to(OUT).as_posix() for f in OUT.rglob('*') if f.is_file()}
    assert actual == expected, actual ^ expected
    assert not any(f.is_symlink() for f in OUT.rglob('*'))
    for name in copied:
        assert (OUT / name).read_bytes() == (WEB / name).read_bytes(), name
    for name in ('index.html', 'start/index.html', 'docs/index.html',
                 'docs/create-a-project/index.html', 'llms.txt'):
        page = (OUT / name).read_text()
        assert RELEASE in page and 'Blood ' + VERSIONS['BLOOD'] in page, name
        assert 'blood pkg fetch' in page and 'plasma --version' in page, name
        assert '0.0.19' not in page, name
        assert VERSIONS['PLASMA'] in page and 'Blood ' + PUBLIC_BLOOD in page, name
    for path in [OUT / page / 'index.html' for page in PAGES] + [OUT / 'llms.txt']:
        page = path.read_text()
        for stale in ('v0.1.0-alpha.1', 'v0.1.0-alpha.2', '0.1.0-alpha.3', '0.1.0-alpha.4', '0.1.0-alpha.5', 'Blood 0.0.26', 'Blood 0.0.27', 'Blood 0.0.24', 'Blood 0.0.22', 'Blood 0.0.23', 'alpha.3+workspace', 'unpublished', 'local alpha.2 preview'):
            assert stale not in page, (path, stale)
    assert PUBLIC_TAG == TAG and PUBLIC_BLOOD == VERSIONS['BLOOD']
    for name in ('index.html', 'start/index.html', 'docs/index.html',
                 'docs/create-a-project/index.html', 'airspace/index.html',
                 'airspace/serve-a-globe/index.html', 'blood-web/index.html',
                 'blood-web/prepare-the-workspace/index.html'):
        page = (OUT / name).read_text()
        assert RELEASE in page and f'git clone --branch {TAG} {REPO}.git' in page, name
    for name in ('index.html', 'examples/index.html', 'docs/index.html',
                 'docs/examples/index.html', 'airspace/index.html', 'llms.txt'):
        assert SKY_PROJECT in (OUT / name).read_text(), name
    for name in ('index.html', 'examples/index.html', 'docs/examples/index.html', 'llms.txt'):
        page = (OUT / name).read_text()
        assert '/airspace/' in page and '/folio/' in page and FOLIO_PROJECT in page, name
        assert '/blood-web/' in page and '/tide/folio/' in page, name
        for starter in ('harbour --stream', 'parcel --uploads', 'library --albums', 'sky --airspace', 'folio --workspace'):
            assert f'plasma new {starter}' in page, (name, starter)
    addon = (OUT / 'blood-web/index.html').read_text()
    assert 'href="/tide/"' in addon and 'href="/tide/folio/"' in addon
    assert 'href="https://plasmaweb.dev/tide/' not in addon
    assert '../tutorial/blood-web.md' not in (OUT / 'docs/index.html').read_text()
    sources = re.findall(r'href="([^"]+/integrations/blood-web/[^"]+)"', addon)
    assert sources
    for url in sources:
        assert url.startswith(f'{REPO}/blob/{TAG}/integrations/blood-web/'), url
        assert (BLOOD / url.split(f'/blob/{TAG}/')[1]).is_file(), url
    notices = (OUT / 'notices.txt').read_bytes()
    for original in (
        BLOOD / 'LICENSE',
        BLOOD / 'NOTICES.md',
        BLOOD / 'tutorial/workspace/public/third-party.txt',
        *sorted((BLOOD / 'licenses/blood').glob('*')),
        *sorted((WEB / 'assets').glob('OFL-*.txt')),
    ):
        assert original.read_bytes() in notices, original
    for filename in ('tutorial.html', 'airspace.html', 'folio.html'):
        guide = (BLOOD / 'bin' / filename).read_text()
        licences = re.search(r'href="data:text/plain;base64,([^"]+)"', guide)
        assert licences
        embedded = base64.b64decode(licences[1], validate=True)
        for original in (BLOOD / 'LICENSE', *sorted((WEB / 'assets').glob('OFL-*.txt'))):
            assert original.read_bytes() in embedded, original
        for name in ('space.woff', 'bold.woff', 'mono.woff'):
            font = (WEB / 'assets' / name).read_bytes()
            assert 'data:font/woff;base64,' + base64.b64encode(font).decode() in guide
    folio = (BLOOD / 'bin/folio.html').read_text()
    assert RELEASE in folio and FOLIO_PROJECT in folio
    assert 'href="/" id="open">Open Folio' in folio and 'href="#start-the-studio">Quick start' in folio
    assert 'href="/folio/' not in folio and 'src="folio/' not in folio
    hosted_folio = (OUT / 'folio/index.html').read_text()
    for link in ('studio', 'start'):
        assert f'href="https://plasmaweb.dev/{link}/"' in folio
        assert f'href="https://plasmaweb.dev/{link}/"' not in hosted_folio
        assert f'href="/{link}/"' in hosted_folio
    for slug in FOLIO:
        assert folio.count(f'href="#{slug}"') >= 2
    airspace = (BLOOD / 'bin/airspace.html').read_text()
    assert RELEASE in airspace and SKY_PROJECT in airspace
    assert 'href="/" id="open">Open Airspace' in airspace
    assert 'href="#serve-a-globe">Quick start' in airspace
    assert 'Open Cirrus' not in airspace and '#getting-started' not in airspace
    assert 'href="/airspace/' not in airspace and 'src="airspace/' not in airspace
    for slug in AIRSPACE:
        assert airspace.count(f'href="#{slug}"') >= 2
    # Markdown captures stay byte-identical in both editions.
    source = (BLOOD / 'tutorial/airspace.md').read_text()
    hosted = (OUT / 'airspace/index.html').read_text()
    reader = (BLOOD / 'bin/airspace-lessons.html').read_text()
    flight_links=re.findall(r'\]\((/#flight/[^)]+)\)',source)
    assert len(flight_links)==2
    for link in flight_links:
        assert f'href="{link}"' in airspace and f'href="/globe{link}"' in hosted
    for filename in re.findall(r'!\[[^\n]*?\]\((airspace/screens/[a-z0-9-]+\.jpg)\)', source):
        raw = (BLOOD / 'tutorial' / filename).read_bytes()
        data = 'data:image/jpeg;base64,' + base64.b64encode(raw).decode()
        assert data in reader and data in airspace, filename
        key = Path(filename).stem
        asset = 'airspace' if key == 'world' else f'airspace-{key}'
        assert f'src="/assets/{asset}.jpg"' in hosted, filename
        assert raw == (OUT / 'assets' / f'{asset}.jpg').read_bytes(), filename
    assert (OUT / 'assets/effect.wasm').read_bytes() == (BLOOD / 'bin/effect.wasm').read_bytes()
    for name in ('index.html', 'intro.js', 'desk.js', 'engine.js'):
        content = (OUT / name).read_text().lower()
        for stale in ('cargo ', 'rust', '3.64x', '140,334', 'desk.rs', 'plasma.wasm'):
            assert stale not in content, (stale, name)
    film = (OUT / 'intro.js').read_text()
    for title in ("'IN BLOOD'", "'ROUTES'", "'HTML'", "'NATIVE'", "'plasma build'"):
        assert title in film
    intro = (OUT / 'index.html').read_text().split('<section id="examples">')[0]
    # An optional companion build names Cirrus once in its connection metadata.
    port = re.search(r'<meta name="cirrus-port" content="([1-9][0-9]{0,4})">(?=<script defer src="/connect.js"></script></head>)', intro)
    if port:
        assert int(port[1]) <= 65535
        intro = intro.replace(port[0], '', 1)
    for term in ('cirrus', 'weather', 'forecast', 'cities', '7,305', 'lessons'):
        assert term not in film.lower()
        assert term not in intro.lower()


@contextmanager
def static_site():
    """Exercise only the deployment directory, with no help from the Blood host."""
    for document in (f'{route}index.html' for route in PAGES):
        assert 'name="cirrus-port"' not in (OUT / document).read_text(), (
            'Rebuild without CIRRUS_PORT'
        )

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    class StaticServer(ThreadingHTTPServer):
        # A browser can request the globe images and track files together.
        # Avoid resetting connections when the default queue holds only five.
        request_queue_size = max(32, ThreadingHTTPServer.request_queue_size)

    with StaticServer(('127.0.0.1', 0), partial(Handler, directory=str(OUT))) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f'http://127.0.0.1:{server.server_port}'
            for file in OUT.rglob('*'):
                if not file.is_file():
                    continue
                url = base + '/' + file.relative_to(OUT).as_posix()
                with urlopen(url, timeout=5) as response:
                    assert response.status == 200 and response.read() == file.read_bytes(), file
                    if file.suffix == '.wasm':
                        assert response.headers.get_content_type() == 'application/wasm'
            yield base
        finally:
            server.shutdown()
            thread.join()


# Compare the two renderers directly on hero inputs and in the opening shot.
# For the new titles, compare the worker to the Blood-only background and
# require both foreground changes and repeatable results after a seek.
FRAMES = """async compareReference => {
  const load = async url => WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), {});
  const original = compareReference ? (await load('test-only.wasm')).instance.exports : null;
  const test = await load('assets/effect.wasm');
  if (WebAssembly.Module.imports(test.module).length) throw Error('Unexpected host imports');
  const wasm = test.instance.exports;
  wasm.__wasm_call_ctors();
  const size = 960*540*4, ptr = wasm.blood_alloc(size,16) >>> 0;
  function scene(w,h,t,mode,x,y,press,theme) {
    const n = w*h*4;
    if (wasm.frame(ptr,n,w,h,t,mode,x,y,press,theme)!==n) throw Error('Frame rejected');
    return new Uint8ClampedArray(wasm.memory.buffer,ptr,n);
  }
  function referencePixels(input, size) {
    const address = original.frame(...input);
    return new Uint8Array(original.memory.buffer, address, size);
  }
  let worst=0, count=0, diff=0;
  for (const input of [[960,540,1.7,0,0,0,0,0], [280,606,3,0,.6,-.7,1,1],
      [480,270,1,0,-.4,.9,.36,2], [320,180,11.1,0,.5,-.5,.42,0],
      [416,234,.25,1,0,0,0,0], [416,234,.86,1,0,0,0,0]]) {
    const data=scene(...input).slice();
    const expected=original
      ? referencePixels(input, data.length)
      : scene(...input);
    let colour=false;
    for (let j=0;j<data.length;j+=4) {
      if (data[j+3]!==255) throw Error('Transparent backdrop');
      if (data[j]!==data[0] || data[j+1]!==data[1] || data[j+2]!==data[2]) colour=true;
    }
    if (!colour) throw Error('Empty backdrop');
    for(let i=0;i<data.length;i++) {
      const delta=Math.abs(data[i]-expected[i]);
      worst=Math.max(worst,delta); diff+=delta; count++;
    }
  }
  async function start(script) {
    const worker=new Worker(script);
    const send=m=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        worker.terminate();
        reject(Error('Worker did not reply: '+script));
      },15000);
      worker.onerror=e=>{ clearTimeout(timer); reject(Error(e.message)); };
      worker.onmessage=({data})=>{
        clearTimeout(timer);
        if (data.type==='error') reject(Error(data.message));
        else resolve(data);
      };
      if (m) worker.postMessage(m);
    });
    await send();
    for (let i=0;i<2;i++) {
      const reply=await send({type:'warmup'});
      if (reply.type!=='warm') throw Error('Warmup did not finish');
    }
    return {send,worker};
  }
  const {worker,send}=await start('engine.js');
  const w=416,h=234;
  let initial;
  for (const time of [2.9,6.4,8.5,10,12.9,16.7,20.5,23.7,25.6,27.8,29.49,2.9]) {
    const {pixels}=await send({w,h,time,mode:1,pointer:[0,0,0],theme:0,epoch:1});
    const raw=scene(w,h,time,1,0,0,0,0);
    let changed=0,redLeft=0,redRight=0;
    for(let i=0;i<raw.length;i+=4) {
      if (pixels[i+3]!==255) throw Error('Transparent frame');
      if (Math.abs(raw[i]-pixels[i])>25) changed++;
      if (time===2.9 && pixels[i]>165 && pixels[i+1]<95 && pixels[i+2]<115) {
        const x=i/4%w, y=Math.floor(i/4/w);
        if(y>160&&y<214) {
          if (x>88&&x<118) redLeft++;
          if (x>298&&x<328) redRight++;
        }
      }
    }
    if(changed<500) throw Error('Missing shot at '+time);
    if(time===2.9) {
      if(redLeft<170||redRight<170)throw Error('Missing drops '+redLeft+'/'+redRight);
      if(initial&&!pixels.every((v,i)=>v===initial[i]))throw Error('Seek changed title');
      initial=pixels;
    }
  }
  wasm.blood_free(ptr,size);
  worker.terminate();

  // Drive both timing decisions deterministically. The backdrop may change
  // resolution, but the title and its two red drops stay at the requested size.
  async function sample(cost) {
    const {worker,send}=await start('test-cost-'+cost+'.js');
    const shot=(mode,time)=>send({w,h,time,mode,pointer:[0,0,0],theme:0,epoch:1});
    const sky=await shot(0,1.7);
    if (cost===1 && (sky.w!==w || sky.h!==h)) throw Error('Reduced a fast background');
    if (cost===20 && (sky.w*sky.h>=w*h/2 || Math.abs(sky.w/sky.h-w/h)>.01))
      throw Error('Slow sky size or aspect ratio');
    const frame=await shot(1,2.9);
    if (frame.w!==w || frame.h!==h || frame.pixels.length!==w*h*4) throw Error('Scaled foreground');
    await shot(1,8.5);
    const again=await shot(1,2.9);
    if (!again.pixels.every((v,i)=>v===frame.pixels[i])) throw Error('Unstable title after seek');
    worker.terminate();
    return frame.pixels;
  }
  const fast=await sample(1), slow=await sample(20);
  let changed=0, sameBright=0;
  for(let i=0;i<fast.length;i+=4) {
    if(Math.abs(slow[i]-fast[i])>12) changed++;
    if(fast[i]>180 && fast[i]===slow[i] && fast[i+1]===slow[i+1] && fast[i+2]===slow[i+2]) sameBright++;
  }
  if(changed<500 || sameBright<500) throw Error('Background or foreground lost '+changed+'/'+sameBright);
  return {worst,mean:diff/count};
}"""


def player(page):
    expect(page.locator('#home')).to_have_class('paused')
    expect(page.locator('#fps, .tech, .palettes')).to_have_count(0)
    expect(page.locator('#motion')).to_have_attribute('aria-label', 'Resume animation')
    page.locator('#motion').click()
    page.wait_for_function('window.homeFrames > 4')
    expect(page.locator('#motion')).to_have_attribute('aria-label', 'Pause animation')
    page.locator('#motion').click()
    expect(page.locator('#home')).to_have_class('paused')
    expect(page.locator('#motion')).to_have_attribute('aria-label', 'Resume animation')
    page.locator('#launch').click()
    page.wait_for_function('document.querySelector("#seek").valueAsNumber > .5')
    # The controls can hide while the first frames render on a busy host.
    # Exercise the pointer path before clicking the actual pause button.
    page.locator('#theatre .stage').hover()
    expect(page.locator('#toggle')).to_have_attribute('aria-label', 'Pause demo')
    page.locator('#toggle').click()
    expect(page.locator('#toggle')).to_have_attribute('aria-label', 'Play demo')
    page.locator('#theatre .sound').click()
    page.wait_for_function('window.scoreSeconds > 29.95')
    page.keyboard.press('m')
    expect(page.locator('.sound[aria-pressed=false]')).to_have_count(2)
    seek = page.locator('#seek')
    for seconds, expected in [(2.9, '0:02'), (16.7, '0:16'), (29.8, '0:29')]:
        seek.evaluate(
            """(el,t) => {
            el.value = t
            el.dispatchEvent(new Event('input'))
            el.dispatchEvent(new Event('change'))
        }""",
            seconds,
        )
        expect(page.locator('#elapsed')).to_have_text(expected)
        assert urlsplit(page.url).path == '/intro/'
        assert urlsplit(page.url).query == f't={seconds}&paused=1'
    page.locator('#toggle').click()
    expect(page.locator('#toggle')).to_have_attribute('aria-label', 'Replay demo')
    page.locator('#toggle').click()
    page.wait_for_function('document.querySelector("#seek").valueAsNumber < 1')
    page.keyboard.press('Escape')
    expect(page.locator('#theatre')).not_to_be_visible()
    expect(page.locator('#launch')).to_be_focused()
    expect(page.locator('#notice')).to_be_empty()


def screenshot_boxes(shots):
    """Keep integer positions and subpixel sizes for every screenshot, including the phone."""
    return shots.evaluate_all("""nodes => nodes.map(n => {
        const box = n.getBoundingClientRect()
        return [n.offsetTop, n.offsetWidth, n.offsetHeight, box.left, box.width, box.height, box.top]
    })""")


def compare_readers(browser, site, book):
    """Compare the distributed single file to the website in the same engine."""
    standalone = browser.new_page(offline=True, java_script_enabled=False)
    try:
        standalone.goto((BLOOD / 'bin' / f'{book}.html').as_uri())
        assert site.locator('article').inner_text() == standalone.locator('article').inner_text()
        for page in (site, standalone):
            captures = page.locator('article img')
            assert captures.evaluate_all('els => els.every(el => el.complete && el.naturalWidth && el.alt)')
            if page is site:
                assert captures.evaluate_all("""els => els.every(el =>
                    el.src.startsWith(location.origin + '/assets/') &&
                    Number(el.getAttribute('width')) === el.naturalWidth &&
                    Number(el.getAttribute('height')) === el.naturalHeight)""")
            assert captures.count() == 5
        inspect = """() => {
          const selectors = ['body', 'header .brand', 'header nav a', 'header nav [aria-current]',
              '.eyebrow', 'article h1', 'article h2', 'article p', 'article blockquote', 'article img',
              'article pre code', 'aside .panel', 'aside nav a', '.reader details', 'footer']
          if (!document.querySelector('article img')) selectors.splice(selectors.indexOf('article img'), 1)
          return selectors.map(query => {
            const el = document.querySelector(query)
            const s = getComputedStyle(el)
            const box = el.getBoundingClientRect()
            return [query, s.fontFamily, s.fontSize, s.fontWeight, s.lineHeight, s.color,
                    s.backgroundColor, s.border, s.padding, s.letterSpacing, s.display,
                    box.left, box.width, box.height]
          })
        }"""
        # The load event covers the visible fonts. A page with scripts disabled
        # cannot run an animation-frame callback to settle document.fonts.ready.
        for page in (site, standalone):
            assert page.evaluate(
                "document.fonts.check('16px Space') && document.fonts.check('16px DM')"
            )
        for width in (320, 390, 768, 1320):
            for page in (site, standalone):
                page.set_viewport_size({'width': width, 'height': 850})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            expected = site.evaluate(inspect)
            actual = standalone.evaluate(inspect)
            for left, right in zip(expected, actual, strict=True):
                assert left == right, (width, left, right)
            if book in ('airspace', 'folio'):
                hosted = screenshot_boxes(site.locator('article img'))
                embedded = screenshot_boxes(standalone.locator('article img'))
                assert hosted == embedded, (width, hosted, embedded)
                # The phone capture must stay narrow even on a wide screen.
                assert 0 < hosted[-1][4] <= min(320, hosted[0][4]), (width, hosted)
    finally:
        site.set_viewport_size({'width': 360, 'height': 800})
        standalone.close()


def permalinks(browser, base):
    """Visit all reading routes directly, as if opened from a shared message."""
    offline = browser.new_page(
        base_url=base,
        viewport={'width': 360, 'height': 800},
        java_script_enabled=False,
    )

    def frame():
        return offline.evaluate("""() => {
          const styles = ['body', 'header .brand', 'header nav', 'main .eyebrow', 'main h1', 'main p', 'footer']
          return styles.map(selector => {
            const node = document.querySelector(selector)
            const style = getComputedStyle(node)
            return [style.font, style.color, style.backgroundColor, style.letterSpacing]
          })
        }""")

    # Capture the shared styles on the first visit. Firefox can report a 304
    # for a redundant second navigation to a cached document.
    framework = None
    for path in PAGES:
        if path in ('guide/', 'intro/'):
            continue
        reply = offline.goto('/' + path)
        assert reply.status == 200 and urlsplit(reply.url).path == '/' + path, (
            path,
            reply.status,
            reply.url,
        )
        assert offline.evaluate('document.documentElement.scrollWidth <= innerWidth'), path
        if path == 'framework/':
            framework = frame()
        if path in ('tutorial/', 'airspace/', 'folio/'):
            compare_readers(browser, offline, path[:-1])
        if path.startswith(('docs/', 'tutorial/', 'airspace/', 'folio/', 'blood-web/')):
            assert frame() == framework, path
            current = '/docs/' if path.startswith('docs/') else '/examples/'
            expect(offline.locator('header nav a[aria-current]')).to_have_attribute('href', current)
            expect(offline.locator('header .brand')).to_have_attribute('href', '/')
            expect(offline.locator('article h1')).to_be_in_viewport()
            assert 'Do not use in production' in offline.locator('main').inner_text()
        if path.startswith(('airspace/', 'folio/', 'blood-web/')):
            book = path.split('/')[0]
            topics, action = {
                'airspace': (AIRSPACE, '/globe/'),
                'folio': (FOLIO, '/studio/'),
                'blood-web': (BLOOD_WEB, '/tide/folio/'),
            }[book]
            expect(offline.locator('[data-cirrus], meta[name=cirrus-port]')).to_have_count(0)
            expect(offline.locator('#open')).to_have_attribute('href', action)
            if path != f'{book}/':
                index = topics.index(path.split('/')[1])
                next_page = offline.locator('article .next a')
                if index + 1 < len(topics):
                    expect(next_page).to_have_attribute('href', f'/{book}/{topics[index + 1]}/')
                else:
                    expect(next_page).to_have_count(0)
                expect(offline.locator('article h2')).to_have_count(0)
                expect(offline.locator('a.eyebrow')).to_have_attribute('href', f'/{book}/')
        if path.count('/') == 2:
            slug = path.split('/')[1]
            expect(offline.locator('article h1')).to_have_attribute('id', slug)
            assert offline.locator('article h1').inner_text() in offline.title()
            expect(offline.locator('details a[aria-current="page"]')).to_have_attribute(
                'href', '/' + path
            )
        elif path in ('start/', 'framework/', 'examples/'):
            expect(offline.locator('main h1')).to_be_in_viewport()
    offline.goto('/404.html')
    expect(offline.locator('main h1')).to_have_text('Page not found.')
    expect(offline.get_by_role('link', name='Read the docs')).to_have_attribute('href', '/docs/')
    for book in ('docs', 'tutorial', 'airspace', 'folio', 'blood-web'):
        assert offline.goto(f'/{book}/does-not-exist/').status == 404
    offline.close()

    page = browser.new_page(
        base_url=base, viewport={'width': 390, 'height': 844}, reduced_motion='reduce'
    )
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.goto('/intro/?t=13&paused=1')
    expect(page.locator('#theatre')).to_be_visible()
    expect(page.locator('#loading')).not_to_be_visible()
    expect(page.locator('#elapsed')).to_have_text('0:13')
    expect(page.locator('#toggle')).to_have_attribute('aria-label', 'Play demo')
    page.reload()
    expect(page.locator('#elapsed')).to_have_text('0:13')
    page.keyboard.press('Escape')
    page.wait_for_url(base + '/')
    page.locator('#explore').click()
    page.wait_for_url('**/guide/')
    page.go_back()
    expect(page.locator('#guide')).not_to_be_visible()
    page.go_forward()
    expect(page.locator('#guide')).to_be_visible()
    page.reload()
    expect(page.locator('#guide')).to_be_visible()
    page.locator('#guide a[href="/docs/forms-and-actions/"]').click()
    page.wait_for_url('**/docs/forms-and-actions/')
    page.reload()
    expect(page.locator('article h1')).to_have_text('Forms and actions')
    page.locator('summary').click()
    page.keyboard.press('Escape')
    expect(page.locator('details')).not_to_have_attribute('open', '')
    page.locator('summary').click()
    page.locator('details a[href="/docs/middleware/"]').click()
    page.wait_for_url('**/docs/middleware/')
    expect(page.locator('article h1')).to_have_text('Middleware')
    page.go_back()
    expect(page.locator('article h1')).to_have_text('Forms and actions')
    page.go_forward()
    expect(page.locator('article h1')).to_have_text('Middleware')
    page.goto('/framework/?view=json')
    expect(page.locator('.inspector button[aria-pressed=true]')).to_have_text('JSON')
    page.locator('.inspector button').last.click()
    page.wait_for_url('**/framework/?view=http')
    page.reload()
    expect(page.locator('#example')).to_contain_text('200 OK')
    page.go_back()
    expect(page.locator('.inspector button[aria-pressed=true]')).to_have_text('JSON')
    page.goto('/#start')
    expect(page.locator('#start')).to_be_in_viewport()
    page.goto('/start/')
    page.get_by_role('link', name='Agent-ready projects').click()
    expect(page.locator('article h1')).to_have_text('Working with agents')
    assert urlsplit(page.url).path == '/docs/working-with-agents/'
    for name in ('plasma-start', 'plasma-routes', 'plasma-data'):
        link = page.locator('article').get_by_role('link', name=name, exact=True)
        expect(link).to_have_attribute('href', f'/skills/{name}/SKILL.md')
    expect(page.locator('article a[href="/llms.txt"]')).to_have_count(1)
    prompts = page.locator('article pre:has(code.language-prompt)')
    expect(prompts).to_have_count(2)
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async text => window.promptText = text}, configurable: true
    }) && true""")
    for index, example in enumerate(('plasma new stockroom --sqlite', 'GET /health')):
        block = prompts.nth(index)
        code = block.locator('code')
        assert example in code.inner_text()
        assert code.evaluate('el => el.scrollWidth <= el.clientWidth')
        button = block.get_by_role('button', name='Copy', exact=True)
        button.click()
        expect(block.get_by_role('button')).to_have_text('Copied')
        assert page.evaluate('window.promptText') == code.text_content()
    page.goto('/docs/#html-and-json')
    expect(page.locator(':target')).to_have_text('HTML and JSON')
    page.goto('/tutorial/#compare-cities')
    expect(page.locator(':target')).to_have_text('Compare cities')
    page.goto('/airspace/#record-and-replay')
    expect(page.locator(':target')).to_have_text('Record and replay')
    page.goto('/folio/#edit-together')
    expect(page.locator(':target')).to_have_text('Edit together')
    page.locator('summary').click()
    page.locator('details a[href="/folio/design-a-template/"]').click()
    expect(page.locator('article h1')).to_have_text('Design a template')
    page.locator('article .next a').click()
    expect(page.locator('article h1')).to_have_text('Count the tasks')
    page.reload()
    expect(page.locator('article h1')).to_have_text('Count the tasks')
    page.locator('a.eyebrow').click()
    page.wait_for_url('**/folio/')
    page.goto('/examples/')
    page.locator('a[href="/airspace/serve-a-globe/"]').click()
    expect(page.locator('article h1')).to_have_text('Serve a globe')
    page.locator('article .next a').click()
    expect(page.locator('article h1')).to_have_text('Load the world in parallel')
    page.locator('summary').click()
    page.locator('details a[href="/airspace/share-the-controls/"]').click()
    expect(page.locator('article h1')).to_have_text('Share the controls')
    page.reload()
    expect(page.locator('article h1')).to_have_text('Share the controls')
    page.locator('a.eyebrow').click()
    page.wait_for_url('**/airspace/')
    page.goto('/guide/')
    page.locator('#guide a[href="/airspace/"]').click()
    expect(page.locator('article h1')).to_have_text('Build Airspace in Blood')
    page.goto('/guide/')
    page.locator('#guide a[href="/blood-web/"]').click()
    expect(page.locator('article h1')).to_have_text('Add a Status view to Folio')
    assert page.locator('article h2').evaluate_all('els=>els.map(el=>el.id)') == list(BLOOD_WEB)
    expect(page.locator('header #open')).to_have_attribute('href', '/tide/folio/')
    page.locator('summary').click()
    page.locator('details a[href="/blood-web/render-a-heading/"]').click()
    expect(page.locator('article h1')).to_have_text('Render a heading')
    expect(page.locator('article code.language-blood')).to_contain_text('Project & brief')
    page.locator('article .next a').click()
    expect(page.locator('article h1')).to_have_text('Export the projects')
    expect(page.locator('article a[href="/tide/"]')).to_be_visible()
    page.locator('a.eyebrow').click()
    page.wait_for_url('**/blood-web/')
    # The app return link is suppressed when the same file opens from disk.
    local = browser.new_page(offline=True, viewport={'width': 320, 'height': 640})
    local.on('pageerror', lambda error: errors.append(str(error)))
    local.goto((BLOOD / 'bin/airspace.html').as_uri())
    expect(local.locator('#open')).to_be_hidden()
    local.locator('summary').click()
    local.locator('details a[href="#explore-a-flight"]').click()
    expect(local.locator(':target')).to_have_text('Explore a flight')
    assert local.evaluate('document.documentElement.scrollWidth <= innerWidth')
    local.goto((BLOOD / 'bin/folio.html').as_uri())
    expect(local.locator('#open')).to_be_hidden()
    local.locator('summary').click()
    local.locator('details a[href="#serve-a-progress-report"]').click()
    expect(local.locator(':target')).to_have_text('Serve a progress report')
    assert local.evaluate('document.documentElement.scrollWidth <= innerWidth')
    local.close()
    assert not errors, errors
    page.close()


def lazy_screenshots(browser, base, width, book):
    """Check the actual load boundary and reserved layout in a fresh tab."""
    page=browser.new_page(base_url=base,viewport={'width':width,'height':844})
    photos=[]
    page.on('request',lambda r:photos.append(urlsplit(r.url).path) if f'/assets/{book}' in r.url else None)
    try:
        page.goto(f'/{book}/')
        page.evaluate('document.fonts.ready')
        shots=page.locator('article img[data-ui]')
        assert shots.count()==5
        before=screenshot_boxes(shots)
        assert all(w>0 and h>0 for _,w,h,*_ in before)
        assert shots.evaluate_all('els => els.map(el => el.getAttribute("loading"))') == [None] + ['lazy'] * 4
        # Chromium can fetch the adjacent checklist as it enters the preload
        # distance. The rest of the report and board are much further down.
        first = [f'/assets/{book}.jpg']
        if book == 'folio':
            assert photos in (first, first + ['/assets/folio-checklist.jpg']), photos
        else:
            assert photos == first, photos
        for shot in shots.all():
            shot.evaluate('el=>el.scrollIntoView({block:"center",behavior:"instant"})')
            page.wait_for_function('src=>Array.from(document.images).some(el=>el.src===src && el.naturalWidth>0)',
                                   arg=shot.evaluate('el=>el.src'))
            shot.evaluate('el=>el.decode()')
        assert len(set(photos))==len(photos)==5,photos
        # DOM rectangles are relative to the viewport. Return to the same
        # origin for an exact comparison, including fractional pixels.
        page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        assert screenshot_boxes(shots)==before
        print(f'{book} at {width}px loads the cover first and reserves space for all five screenshots.',flush=True)
    finally:
        page.close()


def static_replay(browser, base):
    """Only the data and rendering code ship on the companion-free host."""
    for width in (320,390):
        for book in ('airspace', 'folio'):
            lazy_screenshots(browser,base,width,book)
    for width, height in ((360,800), (1366,768)):
        page=browser.new_page(base_url=base, reduced_motion='reduce', viewport={'width':width,'height':height})
        errors, failed, urls = [], [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('response', lambda r: failed.append(r.url) if r.status >= 400 else None)
        page.on('request',lambda req: urls.append(req.url))
        try:
            page.goto('/examples/')
            card=page.locator('.airspace-image img')
            card.scroll_into_view_if_needed()
            expect(card).to_be_visible()
            page.locator('.watch[href="/globe/#tour"]').click()
            page.wait_for_url('**/globe/#tour')
            expect(page.locator('#tourRegion')).to_have_text('Europe', timeout=30000)
            expect(page.locator('#play')).to_have_attribute('aria-label','Play replay')
            page.locator('#dayRun').click()
            expect(page.locator('#callsign')).to_have_text('UAL2441')
            expect(page.locator('#total')).to_have_text('4,745')
            expect(page.locator('#earth[data-renderer]')).to_have_count(1)
            expect(page.locator('#status')).to_be_hidden()
            expect(page.locator('#follow')).to_have_text('Follow flight')
            page.goto('/globe/#flight/2026-12-25/UAL2112.127/52200000')
            expect(page.locator('#callsign')).to_have_text('UAL2112')
            expect(page.locator('#to')).to_have_text('DEN')
            if width<901:
                page.locator('#toggleDetail').click()
            page.locator('#linkFlight').click()
            expect(page.locator('#flightLink')).to_have_value(base+'/globe/#flight/2026-12-25/UAL2112.127/52200000')
            page.keyboard.press('Escape')
            # Hash navigation reuses the loaded archive, including browser history.
            page.evaluate("location.hash = '#tour'")
            expect(page.locator('#sky.tour')).to_be_visible()
            expect(page.locator('#tourRegion')).to_have_text('Europe')
            expect(page.locator('#play')).to_have_attribute('aria-label','Play replay')
            page.go_back()
            expect(page.locator('#sky.tour')).to_have_count(0)
            expect(page.locator('#callsign')).to_have_text('UAL2112')
            expect(page.locator('#to')).to_have_text('DEN')
            for name in ('live','saved','share'):
                expect(page.locator('#'+name)).to_be_hidden()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            tracks=[urlsplit(url).path for url in urls if '/data/tracks-' in url]
            assert sorted(tracks) == sorted(f'/globe/data/tracks-{i}.gz' for i in range(12)), tracks
            assert not any('/api/' in url or not url.startswith((base+'/', 'data:', 'blob:')) for url in urls),urls
            page.locator('#guideLink').click()
            expect(page.locator('article h1')).to_have_text('Build Airspace in Blood')
            assert not errors and not failed,(errors,failed)
        finally:
            page.close()


def journey(browser, base, reference=None):
    page = browser.new_page(base_url=base, reduced_motion='reduce')
    page.set_default_timeout(15000)
    errors, requests = [], []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('request', lambda req: requests.append(req.url))
    page.add_init_script("""{
      window.homeFrames = 0
      const paint = CanvasRenderingContext2D.prototype.putImageData
      CanvasRenderingContext2D.prototype.putImageData = function(...args) {
        if (this.canvas.id === 'sky') window.homeFrames++
        return paint.apply(this,args)
      }
      const decode = AudioContext.prototype.decodeAudioData
      AudioContext.prototype.decodeAudioData = async function(...args) {
        const result = await decode.apply(this,args)
        window.scoreSeconds = result.duration
        return result
      }
    }""")
    if reference is not None:
        page.route('**/test-only.wasm', lambda route: route.fulfill(path=reference))

    # Only the worker clock changes. Both fixtures execute the shipped renderer.
    def worker_clock(cost):
        source = f"""let now=0;
            Object.defineProperty(performance, 'now', {{value:()=>now+={cost}}});
            importScripts('engine.js');"""
        return lambda route: route.fulfill(body=source, content_type='text/javascript')

    for cost in (1, 20):
        page.route(f'**/test-cost-{cost}.js', worker_clock(cost))
    assert page.goto('/').status == 200
    expect(page).to_have_title('Plasma — In Blood')
    expect(page.locator('#start')).to_contain_text('8055')
    expect(page.locator('h1 img')).to_have_attribute('alt', 'Plasma')
    expect(page.locator('.intro strong')).to_have_text('Blood')
    expect(page.locator('.warning')).to_contain_text('Do not use in production.')
    expect(page.locator('.drops i')).to_have_count(6)
    assert not any(url.endswith(('.mp3', '/assets/plasma.wasm')) for url in requests)
    port = (
        page.locator('meta[name=cirrus-port]').get_attribute('content')
        if page.locator('meta[name=cirrus-port]').count()
        else None
    )
    for width, height in [
        (320, 640),
        (390, 844),
        (568, 320),
        (844, 390),
        (720, 1024),
        (1024, 768),
        (1440, 900),
    ]:
        page.set_viewport_size({'width': width, 'height': height})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        for control in (
            '#launch',
            '.ctas a[href="/start/"]',
            'nav a:first-child',
            'header button',
            '#motion',
            '#explore',
            '.folio-link[href="/studio/"]',
            '.web-tutorial[href="/blood-web/"]',
            '.airspace-tour[href="/globe/#tour"]',
        ):
            expect(page.locator(control)).to_be_in_viewport(ratio=1)
        companion = page.locator('#examples [data-cirrus]')
        assert companion.is_visible() == bool(port)
        if port:
            assert urlsplit(companion.get_attribute('href')).port == int(port)
    repo = REPO
    expect(page.get_by_role('link', name='GitHub', exact=False)).to_have_attribute('href', repo)
    expect(page.get_by_role('link', name='clone Plasma')).to_have_attribute('href', repo)
    expect(page.locator('#start').get_by_role('link', name=f'download Plasma {PUBLIC_TAG}')).to_have_attribute(
        'href', RELEASE
    )
    expect(page.locator('#explore')).to_contain_text(TAG)
    expect(page.get_by_role('link', name='Licences')).to_have_attribute('href', '/notices.txt')
    commands = page.locator('#commands').inner_text().splitlines()
    assert commands == [
        'blood --version',
        f'git clone --branch {PUBLIC_TAG} {REPO}.git',
        'cd plasma',
        'blood pkg fetch',
        '(cd tutorial && blood pkg fetch)',
        'blood run plasmac.main -- bundle',
        'export PATH="$PWD/bin:$PATH"',
        'cd ..',
        'plasma --version',
        'plasma new hello',
        'cd hello',
        'blood pkg fetch',
        'plasma test',
        'plasma dev',
    ]
    assert '--weather' not in ' '.join(commands)
    expect(page.locator('#examples a[href="/tutorial/"]:visible').first).to_be_visible()
    expect(page.locator('#examples a[href="/airspace/"]')).to_be_visible()
    expect(page.locator(f'#examples a[href="{SKY_PROJECT}"]')).to_be_visible()
    expect(page.locator('#examples .folio-image img')).to_be_visible()
    expect(page.locator('#examples a[href="/folio/"]')).to_be_visible()
    expect(page.locator('#examples a[href="/blood-web/"]')).to_be_visible()
    expect(page.locator('#examples a[href="/tide/folio/"]')).to_be_visible()
    expect(page.locator(f'#examples a[href="{FOLIO_PROJECT}"]')).to_be_visible()
    expect(
        page.locator('#examples a[href="https://github.com/plasmaframework/cirrus"]')
    ).to_be_visible()
    sleeve = 'https://github.com/plasmaframework/album-editor'
    for link in (sleeve, sleeve + '/blob/main/TUTORIAL.md'):
        expect(page.locator(f'#examples a[href="{link}"]')).to_be_visible()
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async text => window.copied = text}, configurable: true
    }) && true""")
    page.locator('#copy').click()
    expect(page.locator('#copy span')).to_have_text('Copied')
    assert page.evaluate('window.copied').splitlines() == commands
    page.locator('#home').scroll_into_view_if_needed()
    page.wait_for_function('window.homeFrames > 0')
    assert not any(url.endswith('/intro.js') for url in requests)
    info = page.evaluate(FRAMES, reference is not None)
    if reference is None:
        assert info['worst'] == 0 and info['mean'] == 0, info
    else:
        assert info['worst'] <= 5 and info['mean'] < 0.01, info
    player(page)
    page.locator('#next').click()
    expect(page.locator('.benefit:visible')).to_contain_text('HTML first')
    page.locator('#previous').click()
    expect(page.locator('.benefit:visible')).to_contain_text('Named routes')
    page.locator('#previous').click()
    expect(page.locator('.benefit:visible')).to_contain_text('Agent-ready')
    page.locator('#next').click()
    page.locator('#explore').click()
    expect(page.locator('.guide-list li')).to_have_count(9)
    links = page.locator('.guide-list li a').evaluate_all('links=>links.map(a=>a.pathname)')
    assert urlsplit(page.url).path == '/guide/'
    page.keyboard.press('Escape')
    expect(page.locator('#explore')).to_be_focused()
    page.get_by_role('button', name='Check in · Maya Chen').click()
    expect(page.locator('#count')).to_have_text('3 / 6 checked in')
    expect(page.locator('#hint')).to_have_text('Maya Chen checked in.')
    expect(page.locator('#example')).to_contain_text('200 OK')
    page.get_by_role('button', name='Undo · Maya Chen').click()
    expect(page.locator('#count')).to_have_text('2 / 6 checked in')
    expect(page.locator('#hint')).to_have_text('Check-in undone for Maya Chen.')
    page.locator('.inspector button').first.click()
    expect(page.locator('#example')).to_contain_text('plasma.Router.new()')
    page.get_by_role('link', name='Get started').click()
    expect(page.locator('#start')).to_be_in_viewport()
    assert urlsplit(page.url).path == '/start/'
    page.get_by_role('link', name='Read the docs').click()
    expect(page.locator('article h1')).to_have_text('Plasma for Blood')
    expect(page.locator('article h2')).to_have_count(10)
    assert links == [f'/docs/{slug}/' for slug in DOCS[:9]]
    assert page.locator('article h2').evaluate_all('els=>els.map(el=>el.id)') == list(DOCS)
    expect(page.locator('#open')).to_have_attribute('href', repo)
    expect(page.locator('article pre code')).to_have_count(12)
    expect(page.locator(f'article a[href="{RELEASE}"]')).to_be_visible()
    expect(page.locator('article')).to_contain_text('plasma new harbour --stream')
    expect(page.locator('article code.language-prompt')).to_have_count(2)
    for width in (320, 390, 720, 1024, 1440):
        page.set_viewport_size({'width': width, 'height': 840})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
    page.locator('nav a[href="/docs/forms-and-actions/"]').click()
    expect(page.locator('article h1')).to_have_text('Forms and actions')
    expect(page.locator('aside nav a[aria-current="page"]')).to_have_text('Forms and actions')
    assert urlsplit(page.url).path == '/docs/forms-and-actions/'
    page.go_back()
    expect(page.locator('article h1')).to_have_text('Plasma for Blood')
    page.locator('article a[href="/folio/"]').first.click()
    expect(page.locator('article h1')).to_have_text('Build Folio in Blood')
    assert page.locator('article h2').evaluate_all('els=>els.map(el=>el.id)') == list(FOLIO)
    assert page.locator('aside nav a').evaluate_all('links=>links.map(a=>a.pathname)') == [
        f'/folio/{slug}/' for slug in FOLIO
    ]
    expect(page.locator('#open')).to_have_attribute('href', '/studio/')
    expect(page.locator('article a[href="/studio/"]')).to_be_visible()
    expect(page.locator('article a[href="/start/"]')).to_be_visible()
    expect(page.locator(f'article a[href="{FOLIO_PROJECT}"]')).to_be_visible()
    page.go_back()
    expect(page.locator('article h1')).to_have_text('Plasma for Blood')
    page.locator('article a[href="/airspace/"]').click()
    expect(page.locator('article h1')).to_have_text('Build Airspace in Blood')
    expect(page.locator('article h2')).to_have_count(8)
    assert page.locator('article h2').evaluate_all('els=>els.map(el=>el.id)') == list(AIRSPACE)
    assert page.locator('aside nav a').evaluate_all('links=>links.map(a=>a.pathname)') == [
        f'/airspace/{slug}/' for slug in AIRSPACE
    ]
    page.go_back()
    expect(page.locator('article h1')).to_have_text('Plasma for Blood')
    page.locator('article a[href="/tutorial/"]').click()
    expect(page.locator('article h1')).to_have_text('Build Cirrus in Blood')
    expect(page.locator('article h2')).to_have_count(8)
    assert page.locator('article h2').evaluate_all('els=>els.map(el=>el.id)') == list(LESSONS)
    assert page.locator('aside nav a').evaluate_all('links=>links.map(a=>a.pathname)') == [
        f'/tutorial/{slug}/' for slug in LESSONS
    ]
    assert page.locator('#open').is_visible() == bool(port)
    page.locator('header .brand').click()
    expect(page.locator('#launch')).to_be_visible()
    assert not errors, errors
    # WebKit reports same-origin blob URLs when the worker decodes the textures.
    local = (base + '/', 'blob:' + base + '/', 'data:')
    outside = [url for url in requests if not url.startswith(local)]
    assert not outside, outside
    page.close()
    permalinks(browser, base)
    static_replay(browser, base)
    return info


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=ENGINES)
    parser.add_argument(
        '--reference-wasm', type=Path, help='Optional original renderer for comparison'
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--binary', type=Path, default=BLOOD / 'bin/showcase')
    mode.add_argument('--static', action='store_true', help='Serve the standalone site directly')
    args = parser.parse_args()
    previews()
    assets()
    host = (
        static_site()
        if args.static
        else serve(BLOOD, args.binary, name='Plasma', args=['serve'], clean_path=True)
    )
    with host as base, sync_playwright() as pw:
        for engine in [args.engine] if args.engine else ENGINES:
            browser = getattr(pw, engine).launch()
            try:
                print(
                    engine, browser.version, journey(browser, base, args.reference_wasm), flush=True
                )
            finally:
                browser.close()
