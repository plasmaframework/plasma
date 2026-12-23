"""A behavioural check for each checkpoint of the Cirrus tutorial."""

import re

STEPS = (
    'weather',
    'weather-forecast',
    'weather-views',
    'weather-favourites',
    'weather-history',
    'weather-notes',
    'weather-release',
)


def favourites(origin):
    from playwright.sync_api import expect, sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(origin)
        page.locator('.hero [data-save=sydney]').click()
        page.locator('[data-open=search]').click()
        page.locator('#filter').fill('Atlantis')
        expect(page.locator('#instructions')).to_have_text('No matching cities.')
        page.locator('#filter').fill('Melbourne')
        page.locator('#picker [data-save=melbourne]').click()
        page.locator('#close').click()
        page.reload()
        saved = page.evaluate("JSON.parse(localStorage.getItem('cirrus.favourites.v1'))")
        assert sorted(saved) == ['melbourne', 'sydney']

        def compare(lead, other):
            page.locator('[data-open=saved]').click()
            expect(page.locator('#cities .choice:visible')).to_have_count(2)
            expect(page.locator(f'[data-city={lead}] input')).to_be_checked()
            page.locator(f'[data-city={other}] input').check()
            page.locator('#compare').click()
            expect(page).to_have_url(f'{origin}/?places={lead},{other}')
            expect(page.locator('h1')).to_have_text([lead.title(), other.title()])

        compare('sydney', 'melbourne')
        page.locator('[data-open=search]').click()
        page.locator('#filter').fill('Melbourne')
        page.locator('#filter').press('Enter')
        expect(page.locator('h1')).to_have_text(['Melbourne'])
        compare('melbourne', 'sydney')
        page.locator('[data-open=compare]').click()
        for city in ('brisbane', 'canberra', 'perth'):
            page.locator(f'[data-city={city}] input').click()
        expect(page.locator('[data-city=perth] input')).not_to_be_checked()
        expect(page.locator('#instructions')).to_contain_text('Four cities selected')
        assert not errors, errors
        browser.close()


def history(request):
    assert request('/api/weather')['history']['count'] == 7305
    query = '?from=2024-02-01&to=2024-02-29&day=2024-02-29'
    summary = request('/api/weather' + query)['history']
    assert (summary['count'], summary['rain'], summary['wet']) == (29, 67.8, 13)
    assert '21.2° – 37.6° · 1.4 mm rain' in request('/' + query)


def journal(request):
    day = '2024-02-29'
    request('/api/notes?day=2023-02-29', 400)
    original = request('/api/notes?day=' + day)
    assert original['version'] == 0 and original['body'] == ''
    note = 'A hot day </textarea> & a cool evening'
    saved = request('/api/notes', 200, 'POST', {'day': day, 'body': note, 'version': 0})
    assert saved['body'] == note and saved['version'] > 0
    assert 'A hot day &lt;/textarea&gt; &amp; a cool evening' in request('/?day=' + day)
    write = {'day': day, 'version': saved['version']}
    edited = request('/api/notes', 200, 'POST', dict(write, body='Rain after lunch'))
    request('/api/notes', 409, 'POST', dict(write, body='Cloud over the harbour'))
    assert request('/api/notes?day=' + day)['body'] == 'Rain after lunch'
    assert (
        request('/api/notes', 200, 'DELETE', {'day': day, 'version': edited['version']}) == original
    )


def checkpoint(slug, request, origin, files):
    if slug == 'weather':
        page = request()
        assert re.search(r'<title>[^<]*Cirrus', page) and 'Sydney' in page
        request('/api/weather', 404)
    elif slug == 'weather-forecast':
        default = request('/api/weather')
        assert len(default['cities']) == 20
        assert [(city['id'], city['source']) for city in default['places']] == [
            ('sydney', 'snapshot')
        ]
        model = request('/api/weather?places=sydney,melbourne')
        assert [city['id'] for city in model['places']] == ['sydney', 'melbourne']
        assert [city['forecast']['current']['temperature_2m'] for city in model['places']] == [
            22.5,
            23.5,
        ]
        for selection in ('perth,perth', 'unknown'):
            invalid = request('/api/weather?places=' + selection)
            assert invalid['error'] and invalid['places'] == default['places']
    elif slug == 'weather-views':
        page = request()
        for text in ['<h1>Sydney</h1>', '<strong>23°</strong>', 'Sunny', 'Saved forecast']:
            assert text in page, text
        assert re.findall('<h1>(.*?)</h1>', request('/?places=sydney,melbourne')) == [
            'Sydney',
            'Melbourne',
        ]
        for name in ('weather.css', 'weather.js', 'harbour.webp'):
            assert request('/' + name, raw=True) == files['public/' + name], name
    elif slug == 'weather-favourites':
        favourites(origin)
    elif slug == 'weather-history':
        history(request)
        request('/api/notes?day=2024-02-29', 404)
    elif slug == 'weather-notes':
        journal(request)
    else:
        history(request)
        assert request('/api/notes?day=2024-02-29')['body'] == ''
