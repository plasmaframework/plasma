"""Run the full 60-second orbit with two actual clocks and a late third screen.

There is no simulated time, external service or upstream traffic. Run separately
from the ordinary browser smoke test to keep the edit and check cycle short.
"""
import argparse
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from airspace import launch
from server import request

REGIONS = ['Europe', 'Africa', 'Middle East', 'South Asia', 'South-East Asia',
           'East Asia', 'Oceania', 'Pacific Ocean', 'Pacific coast', 'North America',
           'South America', 'Atlantic Ocean', 'Europe']


def open_globe(browser, base, errors, *, phone=False):
    size = (390, 844) if phone else (1280, 800)
    page = browser.new_page(viewport=dict(zip(['width', 'height'], size)), has_touch=phone)
    page.on('pageerror', lambda error: errors.append(error.stack))
    page.goto(base + ('/#pair' if phone else '/'))
    expect(page.locator('#scope')).to_have_text('Global air traffic', timeout=30000)
    expect(page.locator('#callsign')).to_have_text('UAL2441', timeout=10000)
    page.evaluate("""() => {
      const el = id => document.getElementById(id)
      const watch = window.trace = {regions: [], frames: 0, start: null, finish: null}
      function measure(now) {
        if (!el('tourHud').hidden) {
          if (watch.start === null) watch.start = now
          watch.frames++
          const region = el('tourRegion').textContent
          if (region && watch.regions.at(-1) !== region) watch.regions.push(region)
        } else if (watch.start !== null) {
          watch.finish = now
          el('tourHud').dataset.done = 'yes'
          return
        }
        requestAnimationFrame(measure)
      }
      requestAnimationFrame(measure)
    }""")
    return page


def tour(browser, base):
    errors = []
    host = open_globe(browser,base,errors)
    phone = open_globe(browser,base,errors,phone=True)
    host.locator('#share').click()
    host.locator('#startRoom').click()
    expect(host.locator('#pairStatus')).to_contain_text('Connected')
    host.keyboard.press('Escape')
    phone.locator('#joinRoom').tap()
    expect(phone.locator('#pairStatus')).to_contain_text('Connected')
    phone.locator('#dayRun').tap()
    expect(host.locator('#tourHud')).to_be_visible()
    expect(host.locator('#tourRegion')).to_have_text('Africa', timeout=12000)
    saved = request(base, '/api/room')
    assert saved['state']['mode'] == 'tour' and saved['state']['playing']
    print('Two paired screens started at revision', saved['revision'], flush=True)
    expect(phone.locator('#tourRegion')).to_have_text('South-East Asia', timeout=30000)
    late = open_globe(browser,base,errors,phone=True)
    late.locator('#joinRoom').tap()
    expect(late.locator('#tourHud')).to_be_visible()
    expect(late.locator('#tourRegion')).not_to_be_empty()
    assert late.evaluate("trace.regions[0]") in ['South-East Asia','East Asia','Oceania']
    print('A third viewer joined in', late.evaluate("trace.regions[0]"), flush=True)
    for device, page in enumerate([host, phone, late]):
        expect(page.locator('#tourHud')).to_have_attribute('data-done','yes',timeout=55000)
        trace=page.evaluate('trace')
        elapsed=(trace['finish']-trace['start'])/1000
        print('Viewer', device+1, round(elapsed,2),'s,', trace['frames'], 'frames', trace['regions'],flush=True)
        if device < 2:
            assert 58.5 < elapsed < 61.5, trace
            assert trace['regions'] == REGIONS, trace
        else:
            assert trace['regions'] == REGIONS[-len(trace['regions']):], trace
        expect(page.locator('#now')).to_have_text('14:30:00')
        expect(page.locator('#callsign')).to_have_text('UAL2441')
        expect(page.locator('#play')).to_have_attribute('aria-label', 'Play replay')
    assert request(base, '/api/room')['revision'] == saved['revision']
    assert not errors, errors
    print('Completed an entire UTC day with no per-frame room writes', flush=True)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('--engine', choices=['chromium','firefox','webkit'],default='chromium')
    parser.add_argument('--binary', type=Path)
    args=parser.parse_args()
    with TemporaryDirectory(prefix='airspace-tour-') as temp, sync_playwright() as pw:
        app = args.app.resolve() if args.binary else Path(temp)
        binary = args.binary.resolve() if args.binary else Path(shutil.copy2(args.app/'bin/airspace', app/'airspace'))
        with launch(app, binary) as base, getattr(pw,args.engine).launch() as browser:
            tour(browser,base)
