"""Render a UTC day through Airspace's real time slider, in 1,800 frames.

Use the built final app, Playwright Chromium and FFmpeg with libx264.
No screen recording, public service, wall-clock timing or audio is involved.
"""
import argparse
from contextlib import closing
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tests'))
from airspace import launch

FPS = 30
COUNT = 60 * FPS
INTERVAL = 86400 // COUNT
assert COUNT * INTERVAL == 86400

# Move existing labels into a layout with safe margins. The application still
# owns the camera, daylight, trail window, region, clock, count and timeline.
TITLES = """async () => {
  const el = name => document.getElementById(name)
  const titles = document.createElement('section')
  titles.id = 'film'
  titles.innerHTML = `
    <div id="brand"><b>AIRSPACE</b><span>by Plasma</span></div>
    <div id="headingFilm">
      <div class="kicker"><i></i> 24 hours in 60 seconds</div>
      <div id="region"></div>
      <div id="countFilm"> observed flights worldwide</div>
    </div>
    <div id="legendFilm">
      <span>Tracks over the past hour</span>
      <span>Inferred airport links</span>
    </div>
    <div id="clockFilm"><div></div><span>UTC</span></div>
    <div id="ruler"></div>
    <div id="credit">© ADSB.lol contributors · ODbL 1.0 <span>Earth imagery · NASA</span></div>
    <div id="buildFilm"><b>›</b> plasma new sky --airspace</div>`
  el('sky').append(titles)
  el('brand').prepend(document.querySelector('.top h1 img'))
  el('region').append(el('tourRegion'))
  el('countFilm').prepend(el('tourCount'))
  el('clockFilm').firstChild.append(el('now'))
  el('clockFilm').append(el('date'))
  el('ruler').append(el('scrub'))
  await document.fonts.ready
  window.dispatchEvent(new Event('resize'))
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
}"""

SEEK = """async ([frame,seconds]) => {
  const el = name => document.getElementById(name)
  const track = el('seek')
  track.value = seconds
  track.dispatchEvent(new Event('input',{bubbles:true}))
  // The geographic label flips midway between adjacent five-second stops.
  const edge = Math.abs((frame%150)-75)
  el('region').style.opacity = Math.min(1,edge/6)
  el('region').style.transform = 'translateY('+((frame%150)<75?-1:1)*Math.max(0,6-edge)+'px)'
  const fade = Math.max(0, Math.min(1,(frame-1575)/18,(1799-frame)/18))
  el('legendFilm').style.opacity = 1-fade
  el('buildFilm').style.opacity = fade
  await new Promise(resolve=>requestAnimationFrame(resolve))
  const stamp = new Date(seconds*1000).toISOString().slice(11,19)
  if (el('now').textContent!==stamp || el('status').hidden===false ||
      el('exposureKey').hidden || !el('earth').dataset.renderer ||
      !el('sky').classList.contains('tour')) throw Error('Incomplete frame '+frame)
  const bounds = el('bounds').getBoundingClientRect()
  const radius = Math.min(bounds.width,bounds.height)/2*1.14
  const cx=bounds.left+bounds.width/2,cy=bounds.top+bounds.height/2
  const heading=el('headingFilm').getBoundingClientRect()
  const clock=el('clockFilm').getBoundingClientRect()
  if (innerWidth<innerHeight ? heading.bottom>=cy-radius || clock.top<=cy+radius
      : heading.right>=cx-radius) throw Error('Insufficient caption space')
  return el('tourRegion').textContent
}"""


def render(page, base, destination, sample):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('response', lambda response: errors.append(response.url) if response.status >= 400 else None)
    page.goto(base + '/#tour')
    expect(page.locator('#earth[data-renderer="webgl"]')).to_have_count(1, timeout=30000)
    expect(page.locator('#exposureKey')).to_be_visible(timeout=30000)
    expect(page.locator('#play')).to_have_attribute('aria-label', 'Play replay')
    page.add_style_tag(path=Path(__file__).with_suffix('.css'))
    page.evaluate(TITLES)
    locations = []
    for i in range(COUNT) if sample is None else [sample]:
        location = page.evaluate(SEEK, [i, INTERVAL * i])
        if location not in locations:
            locations.append(location)
            print(f'{i:04}  {location}', flush=True)
        if errors:
            raise RuntimeError(errors)
        destination.write(page.screenshot(type='jpeg', quality=96))
    if sample is None and len(locations) != 12:
        raise ValueError(locations)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path, help='Path to the built bin/airspace')
    parser.add_argument('output', type=Path, help='MP4 file, or JPEG with --frame')
    parser.add_argument('--portrait', action='store_true')
    parser.add_argument('--frame', type=int, help='Render one test frame between 0 and 1799')
    args = parser.parse_args()
    sample = args.frame is not None
    if sample and not 0 <= args.frame < COUNT:
        parser.error('Frame outside the day')
    if args.output.suffix.lower() != ('.jpg' if sample else '.mp4'):
        parser.error('Use .jpg for a single frame or .mp4 for a complete orbit')
    if args.output.exists() or args.output.is_symlink():
        parser.error('Choose a new output file')
    binary = args.binary.resolve(strict=True)
    destination = args.output.absolute()
    width, height, dpr = (540, 960, 2) if args.portrait else (1280, 720, 1.5)
    with (TemporaryDirectory(dir=destination.parent) as private,
          launch(binary.parent.parent, binary) as base,
          sync_playwright() as pw, pw.chromium.launch() as browser):
        page = browser.new_page(viewport=dict(width=width, height=height),
                                device_scale_factor=dpr, reduced_motion='reduce')
        staged = Path(private) / destination.name
        if sample:
            with staged.open('xb') as stream:
                render(page, base, stream, args.frame)
        else:
            ffmpeg = shutil.which('ffmpeg')
            if not ffmpeg:
                parser.error('FFmpeg is required for the MP4 export')
            command = [
                ffmpeg, '-v', 'error', '-nostdin', '-f', 'image2pipe', '-c:v', 'mjpeg',
                '-framerate', str(FPS), '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-crf', '16',
                '-preset', 'medium', '-g', '60', '-threads', '4', '-pix_fmt', 'yuv420p',
                '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709',
                '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
                '-movflags', '+faststart', '-metadata', 'title=Airspace by Plasma · 25 Dec 2026 UTC',
                '-metadata', 'comment=Flight data © ADSB.lol contributors, ODbL 1.0. '
                'https://www.adsb.lol/ · OurAirports · NASA Earth Observatory',
                str(staged),
            ]
            with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
                with closing(encoder.stdin):
                    render(page, base, encoder.stdin, None)
                if encoder.wait() != 0:
                    raise RuntimeError('Video encoding failed')
        destination.hardlink_to(staged)
        print(destination)


if __name__ == '__main__':
    main()
