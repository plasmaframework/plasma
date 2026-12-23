"""Exercise the site and its WebAssembly worker in three browser engines.

Pass --reference-wasm for a pixel comparison against the original renderer.
The optional reference is served only through Playwright's test route.
"""

import argparse
from contextlib import contextmanager
from functools import partial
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


def assets():
    copied = (
        'mark.svg',
        'blood.css',
        'engine.js',
        'intro.js',
        'desk.js',
        'connect.js',
        'assets/desk0.png',
        'assets/desk1.png',
        'assets/desk2.png',
        'style.css',
        'page.js',
        'assets/plasma.png',
        'assets/sky.png',
        'assets/mono.woff',
        'assets/space.woff',
        'assets/bold.woff',
        'assets/copper-spill.mp3',
        'assets/OFL-dm-mono.txt',
        'assets/OFL-space-grotesk.txt',
    )
    expected = {*copied, 'index.html', 'tutorial.html', 'notices.txt', 'assets/effect.wasm'}
    actual = {f.relative_to(OUT).as_posix() for f in OUT.rglob('*') if f.is_file()}
    assert actual == expected, actual ^ expected
    assert not any(f.is_symlink() for f in OUT.rglob('*'))
    for name in copied:
        assert (OUT / name).read_bytes() == (WEB / name).read_bytes(), name
    notices = (OUT / 'notices.txt').read_bytes()
    for original in (
        BLOOD / 'LICENSE',
        BLOOD / 'NOTICES.md',
        *sorted((BLOOD / 'licenses/blood').glob('*')),
        *sorted((WEB / 'assets').glob('OFL-*.txt')),
    ):
        assert original.read_bytes() in notices, original
    assert (OUT / 'assets/effect.wasm').read_bytes() == (BLOOD / 'bin/effect.wasm').read_bytes()
    for name in ('index.html', 'intro.js', 'desk.js', 'engine.js'):
        content = (OUT / name).read_text().lower()
        for stale in ('cargo ', 'rust', '3.64x', '140,334', 'desk.rs', 'plasma.wasm'):
            assert stale not in content, (stale, name)
    assert "'IN BLOOD'" in (OUT / 'intro.js').read_text()


@contextmanager
def static_site():
    """Exercise only the deployment directory, with no help from the Blood host."""
    for document in ('index.html', 'tutorial.html'):
        assert 'name="cirrus-port"' not in (OUT / document).read_text(), (
            'Rebuild without CIRRUS_PORT'
        )

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(OUT))) as server:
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
    await send({type:'warmup'});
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
    page.locator('#motion').click()
    page.wait_for_function("document.querySelector('#fps').textContent.includes('FPS')")
    page.locator('#motion').click()
    expect(page.locator('#fps')).to_have_text('Paused')
    for index in (1, 2, 0):
        palette = page.locator('.palettes button').nth(index)
        palette.click()
        expect(palette).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('.palettes [aria-pressed=true]')).to_have_count(1)
    page.locator('#launch').click()
    page.wait_for_function('document.querySelector("#seek").valueAsNumber > .5')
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
    page.locator('#toggle').click()
    expect(page.locator('#toggle')).to_have_attribute('aria-label', 'Replay demo')
    page.locator('#toggle').click()
    page.wait_for_function('document.querySelector("#seek").valueAsNumber < 1')
    page.keyboard.press('Escape')
    expect(page.locator('#theatre')).not_to_be_visible()
    expect(page.locator('#launch')).to_be_focused()
    expect(page.locator('#notice')).to_be_empty()


def journey(browser, base, reference=None):
    page = browser.new_page(base_url=base, reduced_motion='reduce')
    page.set_default_timeout(15000)
    errors, requests = [], []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('request', lambda req: requests.append(req.url))
    page.add_init_script("""{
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
        (844, 390),
        (720, 1024),
        (1024, 768),
        (1440, 900),
    ]:
        page.set_viewport_size({'width': width, 'height': height})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        for control in (
            '#launch',
            '.ctas a',
            'nav a:first-child',
            'header button',
            '#motion',
            '.palettes',
        ):
            expect(page.locator(control)).to_be_in_viewport()
        if port:
            expect(page.locator('nav [data-cirrus]')).to_be_in_viewport()
            assert urlsplit(page.locator('nav [data-cirrus]').get_attribute('href')).port == int(
                port
            )
    repo = 'https://github.com/plasmaframework/plasma'
    expect(page.get_by_role('link', name='GitHub', exact=False)).to_have_attribute('href', repo)
    expect(page.get_by_role('link', name='clone Plasma')).to_have_attribute('href', repo)
    expect(page.get_by_role('link', name='Licences')).to_have_attribute('href', 'notices.txt')
    commands = page.locator('#commands').inner_text().splitlines()
    assert commands[:3] == [
        f'git clone {repo}.git',
        'cd plasma',
        'blood run plasmac.main -- bundle',
    ]
    assert 'plasma new cirrus --weather' in commands
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async text => window.copied = text}, configurable: true
    }) && true""")
    page.locator('#copy').click()
    expect(page.locator('#copy span')).to_have_text('Copied')
    assert page.evaluate('window.copied').splitlines() == commands
    page.locator('#home').scroll_into_view_if_needed()
    info = page.evaluate(FRAMES, reference is not None)
    if reference is None:
        assert info['worst'] == 0 and info['mean'] == 0, info
    else:
        assert info['worst'] <= 5 and info['mean'] < 0.01, info
    player(page)
    page.locator('#next').click()
    expect(page.locator('.benefit:visible')).to_contain_text('20 cities')
    page.locator('#previous').click()
    page.locator('#explore').click()
    expect(page.locator('.lesson-list li')).to_have_count(7)
    links = page.locator('.lesson-list li a').evaluate_all('links=>links.map(a=>a.hash)')
    page.keyboard.press('Escape')
    expect(page.locator('#explore')).to_be_focused()
    page.get_by_role('button', name='Check in · Maya Chen').click()
    expect(page.locator('#count')).to_have_text('3 / 6 checked in')
    expect(page.locator('#example')).to_contain_text('200 OK')
    page.get_by_role('button', name='Undo · Maya Chen').click()
    expect(page.locator('#count')).to_have_text('2 / 6 checked in')
    page.locator('.inspector button').first.click()
    expect(page.locator('#example')).to_contain_text('plasma.Router.new()')
    page.get_by_role('link', name='Get started').click()
    expect(page.locator('article h2')).to_have_count(8)
    assert links == page.locator('article h2').evaluate_all('els=>els.slice(1).map(el=>"#"+el.id)')
    assert page.locator('#open').is_visible() == bool(port)
    page.locator('.brand').click()
    expect(page.locator('#launch')).to_be_visible()
    assert not errors, errors
    # WebKit reports same-origin blob URLs when the worker decodes the textures.
    local = (base + '/', 'blob:' + base + '/', 'data:')
    outside = [url for url in requests if not url.startswith(local)]
    assert not outside, outside
    page.close()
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
