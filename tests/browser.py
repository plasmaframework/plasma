"""Run the Cirrus journeys against a generated Blood application.

From the checkout root, after building the project, run

    python3 -B tests/browser.py --app APP --binary APP/BINARY

The optional --engine flag selects one browser. Each run uses a new private
database and an offline server. No Rust, saved browser state or live API is used.
"""

import argparse
from pathlib import Path

import journey
from playwright.sync_api import expect, sync_playwright
from server import serve

ENGINES = ('chromium', 'firefox', 'webkit')


def tutorial(page):
    response = page.goto('/tutorial')
    journey.check(response.status == 200, 'Missing illustrated tutorial')
    expect(page.locator('h1')).to_have_text('Build Cirrus in Blood')
    expect(page.locator('blockquote')).to_contain_text('Do not use in production.')
    expect(page.locator('article h2')).to_have_count(8)
    expect(page.locator('article img')).to_have_count(5)
    journey.check(
        page.locator('article img').evaluate_all("""images => images.every(img =>
        img.complete && img.src.startsWith('data:image/jpeg;base64,') && img.alt &&
        img.naturalWidth === +img.getAttribute('width') && img.naturalHeight === +img.getAttribute('height'))"""),
        'Missing or incorrectly sized guide illustration',
    )
    expect(page.locator('header nav a')).to_have_text(
        ['Docs', 'Framework', 'Quick start', 'Examples']
    )
    expect(page.locator('header .brand')).to_have_text('PLASMA')
    for selector in ('.reader nav a', '.reader details a'):
        expect(page.locator(selector)).to_have_count(8)
        journey.check(
            page.locator(selector).evaluate_all("""links => links.every((link,i) =>
            link.hash === '#' + document.querySelectorAll('article h2')[i].id)"""),
            'Broken contents link',
        )
    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({'width': width, 'height': 844})
        if width <= 720:
            expect(page.locator('header #open')).to_be_in_viewport()
        else:
            expect(page.locator('aside #open')).to_have_count(1)
        journey.check(
            page.evaluate('document.documentElement.scrollWidth <= innerWidth'),
            f'Tutorial overflow at {width}',
        )
    page.locator('.reader nav a').nth(3).click()
    expect(page.locator('.reader nav a[aria-current]')).to_have_text('Render the forecast')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('summary').click()
    page.keyboard.press('Escape')
    expect(page.locator('summary')).to_be_focused()
    expect(page.locator('details')).not_to_have_attribute('open', '')
    page.locator('summary').click()
    page.locator('details a').nth(5).click()
    expect(page.locator(':target')).to_have_text('Explore Sydney history')
    expect(page.locator('details')).not_to_have_attribute('open', '')
    page.wait_for_function("""() => {
        const top = document.querySelector(':target').getBoundingClientRect().top
        return top >= document.querySelector('header').getBoundingClientRect().bottom && top < 200
    }""")
    # Test the Copy action without touching the user's clipboard.
    page.evaluate("""Object.defineProperty(navigator, 'clipboard',
        {value: {writeText: async text => window.copied = text}, configurable: true}) && true""")
    page.locator(':target + pre button').click()
    expect(page.locator('#status')).to_have_text('Copied')
    journey.check(
        page.evaluate('window.copied') == 'plasma lesson 5\nblood pkg fetch\nplasma dev', 'Wrong copy text'
    )
    page.locator('#open').click()
    expect(page.locator('h1')).to_have_text('Sydney')


def offline_tutorial(browser, path):
    # A copied file must work with no server and no network.
    context = browser.new_context(offline=True, reduced_motion='reduce')
    try:
        page = context.new_page()
        page.goto(path.as_uri())
        expect(page.locator('#open')).to_be_hidden()
        expect(page.locator('article h2')).to_have_count(8)
        expect(page.locator('pre button')).to_have_count(page.locator('pre code').count())
        journey.check(
            page.locator('img').evaluate_all('images => images.every(i => i.naturalWidth > 0)'),
            'Offline tutorial image failed',
        )
    finally:
        context.close()


def recreate(context, page):
    # The standard two-tab journey ends with revision 2 deleted. An old
    # editor must never match a new note on the same day.
    day = page.locator('#day').input_value()
    page.reload()
    journey.ready(page)
    expect(page.locator('#body')).to_have_value('')
    note = 'After the rain ☁ </textarea> & @@ids@@'
    journey.save(page, note)
    expect(page.locator('#note')).to_have_attribute('data-version', '3')
    stale = {'day': day, 'version': 1}
    api = context.request
    journey.check(api.delete('/api/notes', data=stale).status == 409, 'Old delete accepted')
    journey.check(
        api.post('/api/notes', data=dict(stale, body='Stale')).status == 409, 'Old edit accepted'
    )
    page.reload()
    journey.ready(page)
    expect(page.locator('#body')).to_have_value(note)
    journey.confirm(page, page.locator('#remove'), 'Delete this shared note?')
    expect(page.locator('#message')).to_have_text('Note deleted')
    journey.check(journey.read(api, day)['version'] == 0, 'Recreated note survived deletion')


def mobile_cards(page):
    """Measure visible cards, including the last city above history."""
    issues = page.evaluate("""() => {
      const root = document.querySelector('#cirrus')
      const gap = parseFloat(getComputedStyle(root).getPropertyValue('--gap'))
      const cards = [...root.querySelectorAll('.hero, article section, #history')]
        .filter(el => el.getClientRects().length)
      const issues = []
      const name = el => el.id || el.closest('article').dataset.id + ' ' + el.className
      for (const [i, card] of cards.entries()) {
        const box = card.getBoundingClientRect()
        const prev = cards[i-1]
        const space = prev?.matches('.single .hero') ? 0 : gap
        if (prev && box.top - prev.getBoundingClientRect().bottom < space - .5)
          issues.push(name(cards[i-1]) + ' crowds ' + name(card))
        const children = card.querySelectorAll('h1, h2, .city button, .conditions, .facts, .slot, .day, .sunpath, .row, details, #range, .summary, .journal')
        for (const child of children) {
          if (!child.getClientRects().length) continue
          const rect = child.getBoundingClientRect()
          if (rect.left < box.left || rect.right > box.right || rect.top < box.top ||
              rect.bottom > box.bottom || child.scrollWidth > child.clientWidth + 1)
            issues.push(name(card) + ' clips ' + (child.className || child.tagName))
        }
      }
      return issues
    }""")
    journey.check(not issues, f'Mobile card layout at {page.viewport_size}: {issues}')


def larger_text(page):
    page.set_viewport_size({'width': 320, 'height': 768})
    page.goto('/?places=wollongong')
    expect(page.locator('h1')).to_have_text('Wollongong')
    page.evaluate("""() => {
      const labels = document.querySelectorAll('h1, .stamp, .conditions strong, .details>div, .details span, .facts, .day, .day small')
      const sizes = [...labels].map(el => parseFloat(getComputedStyle(el).fontSize) * 1.25)
      labels.forEach((el,i) => el.style.fontSize = sizes[i] + 'px')
    }""")
    journey.ready(page)
    mobile_cards(page)


def compare_four(page):
    # Favourites has left Melbourne and Sydney selected. Compare four cities,
    # then open a full forecast from the compact mobile card.
    page.locator('[data-open=compare]').click()
    for city in ('brisbane', 'canberra'):
        page.locator(f'[data-city={city}] input').check()
    page.locator('#compare').click()
    expect(page.locator('h1')).to_have_text(['Melbourne', 'Sydney', 'Brisbane', 'Canberra'])
    journey.ready(page)
    expect(page.locator('.hourly:visible')).to_have_count(4)
    for width in (720, 430, 390, 360, 320):
        page.set_viewport_size({'width': width, 'height': 768})
        journey.ready(page)
        mobile_cards(page)
    expect(page.locator('.slot a:visible')).to_have_count(4)
    page.locator('article[data-id=canberra] .slot a').click()
    expect(page.locator('h1')).to_have_text('Canberra')
    journey.ready(page)
    expect(page.locator('.hour:visible')).to_have_count(24)


def exercise(browser, origin, rows):
    journey.ssr(browser, origin, rows)
    context = browser.new_context(
        base_url=origin, viewport={'width': 390, 'height': 844}, reduced_motion='reduce'
    )
    errors = []
    conflicts = []
    loaded = set()

    def response(res):
        if not res.url.startswith(origin + '/'):
            errors.append(f'Unexpected external resource {res.url}')
        elif res.status == 200:
            loaded.add(res.url)
        elif (
            res.status == 409 and res.request.method == 'POST' and res.url == origin + '/api/notes'
        ):
            conflicts.append(res.url)
        elif res.status >= 400:
            errors.append(f'{res.status} {res.url}')

    def console(msg):
        if msg.type != 'error':
            return
        # Some engines log the expected stale-write response as a resource error.
        if '409' in msg.text and msg.location.get('url') == origin + '/api/notes':
            return
        errors.append(f'{msg.text} {msg.location}')

    context.on('response', response)
    context.on('console', console)
    context.on('weberror', lambda e: errors.append(str(e.error)))
    context.on('requestfailed', lambda req: errors.append(f'{req.failure} {req.url}'))
    try:
        page = context.new_page()
        tutorial(page)
        journey.ready(page)
        for width in (320, 360, 768, 1440, 390):
            page.set_viewport_size({'width': width, 'height': 844})
            journey.ready(page)
            expect(page.locator('.hours')).to_be_visible()
            if width <= 720:
                mobile_cards(page)
        page.locator('.outing summary').click()
        mobile_cards(page)
        page.locator('.outing summary').click()
        journey.favourites(page)
        journey.date_range(page, rows)
        journey.notes(context, page, rows)
        recreate(context, page)
        compare_four(page)
        larger_text(page)
        journey.check(len(conflicts) == 1, f'Expected one browser conflict, got {conflicts}')
        for path in ('/weather.js', '/weather.css', '/harbour.webp'):
            journey.check(origin + path in loaded, f'Missing resource {path}')
        journey.check(not errors, f'Browser errors {errors}')
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument('--binary', required=True, type=Path, help='Compiled Cirrus executable')
    parser.add_argument(
        '--app', required=True, type=Path, help='Directory with data, shared and public'
    )
    parser.add_argument('--engine', choices=ENGINES)
    args = parser.parse_args()
    app = args.app.resolve(strict=True)
    binary = args.binary.resolve(strict=True)
    rows = journey.archive()
    with sync_playwright() as driver:
        for engine in [args.engine] if args.engine else ENGINES:
            with serve(app, binary, clean_path=True) as origin:
                browser = getattr(driver, engine).launch()
                try:
                    offline_tutorial(browser, app / 'public/tutorial.html')
                    exercise(browser, origin, rows)
                    print(
                        f'{engine} {browser.version} passed Cirrus and its guide on mobile and desktop',
                        flush=True,
                    )
                finally:
                    browser.close()


if __name__ == '__main__':
    main()
