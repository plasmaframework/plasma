"""Measure view changes on disposable copies of a stock and an enabled Folio app."""
import argparse
import json
from pathlib import Path
from statistics import median
import sys

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'tests'))
from workspace import instance
from workspace_controls import status_button
from workspace_tables import expect


# Time from a programmatic click on the Board view's sibling tab to a populated,
# laid-out four-row body. Does not include rasterisation, compositing or paint.
SWITCH = """async mode => {
  const ready = {'Table': '.table-scroll tbody tr', 'Board': '.board [role=article],.board article',
                 'Status': '.plasma-status tbody tr'}[mode]
  const main = document.getElementById('main-table')
  const trigger = main.querySelector('button.view-tab[aria-label="' + mode + '"]')
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('missing ' + ready)), 5000)
    const observer = new MutationObserver(() => {
      const rows = main.querySelectorAll(ready)
      if (rows.length !== 4 || !rows[3].getBoundingClientRect().height) return
      const elapsed = performance.now() - start
      observer.disconnect()
      clearTimeout(timeout)
      resolve(elapsed)
    })
    observer.observe(main, {childList:true, subtree:true})
    const start = performance.now()
    trigger.click()
  })
}"""


def sample(browser, url, mode, count):
    with browser.new_page(viewport={'width': 390, 'height': 844}) as page:
        session = page.context.new_cdp_session(page)
        session.send('Network.enable')
        session.send('Network.setCacheDisabled', {'cacheDisabled': True})
        page.goto(url + '/p/projects')
        expect(status_button(page, 'In progress')).to_be_visible()
        startup = page.evaluate("""() => performance.getEntriesByType('resource')
            .filter(r => r.name.endsWith('/tables.js') || r.name.endsWith('/dialogs.js'))
            .map(r => [new URL(r.name).pathname, r.encodedBodySize, r.decodedBodySize])""")
        timings = []
        for _ in range(count + 1):
            page.evaluate(SWITCH, 'Board')
            timings.append(round(page.evaluate(SWITCH, mode), 3))
        resources = page.evaluate("""() => performance.getEntriesByType('resource').map(r =>
          [new URL(r.name).pathname, r.encodedBodySize, r.decodedBodySize])""")
        selected = [r for r in resources if r[0] in ('/status.js', '/status.css', '/blood-dom.js', '/components.wasm')]
        assert len(selected) == (4 if mode == 'Status' else 0), selected
        session.send('HeapProfiler.collectGarbage')
        heap = session.send('Runtime.getHeapUsage')
        return dict(first_ms=timings[0], warm_ms=timings[1:], warm_median_ms=median(timings[1:]),
                    heap=heap, starter_modules=startup, island_assets=selected,
                    extra_encoded=sum(item[1] for item in selected), extra_raw=sum(item[2] for item in selected))


def run(baseline, enabled):
    with instance(baseline) as stock, instance(enabled) as demo, sync_playwright() as engines:
        with engines.chromium.launch() as browser:
            report = {'chromium': browser.version}
            for key, origin, mode in [('stock', stock, 'Table'), ('enabled', demo, 'Table'), ('island', demo, 'Status')]:
                report[key] = sample(browser, origin, mode, 20)
            print(json.dumps(report, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stock', type=Path)
    parser.add_argument('enabled', type=Path)
    args = parser.parse_args()
    run(args.stock.resolve(), args.enabled.resolve())
