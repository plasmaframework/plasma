"""Browser interactions shared by the Cirrus workflow tests."""

import csv
import gzip
import secrets
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def archive():
    path = Path(__file__).resolve().parents[1] / 'data/history.csv.gz'
    with gzip.open(path, 'rt') as source:
        return {
            row['day']: tuple(float(row[k]) for k in ('low', 'high', 'rain'))
            for row in csv.DictReader(source)
        }


def ssr(browser, url, rows):
    context = browser.new_context(java_script_enabled=False)
    try:
        page = context.new_page()
        response = page.goto(url)
        check(response.status == 200 and response.url == url + '/', 'Unexpected SSR response')
        expect(page.locator('html')).not_to_have_attribute('data-ready', 'true')
        expect(page.locator('h1')).to_have_text('Sydney')
        expect(page.locator('.source')).to_contain_text('Saved forecast')
        expect(page.locator('.hour')).to_have_count(24)
        expect(page.locator('.day')).to_have_count(7)
        expect(page.locator('.outing strong')).to_be_visible()
        expect(page.locator('.summary')).to_have_attribute('data-count', str(len(rows)))
    finally:
        context.close()


def ready(page):
    expect(page.locator('html')).to_have_attribute('data-ready', 'true')
    check(
        page.evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches'),
        'Expected reduced motion',
    )
    check(
        page.evaluate('document.documentElement.scrollWidth <= innerWidth'),
        f'Horizontal overflow at {page.viewport_size}',
    )


def favourites(page):
    next_hour = page.get_by_role('button', name='Later hours')
    prev_hour = page.get_by_role('button', name='Earlier hours')
    expect(prev_hour).to_be_disabled()
    next_hour.press('Enter')
    expect(prev_hour).to_be_enabled()
    check(page.locator('.hours').evaluate('el => el.scrollLeft > 0'), 'Hours did not advance')
    prev_hour.click()
    expect(prev_hour).to_be_disabled()

    star = page.locator('.hero [data-save]')
    expect(star).to_have_attribute('aria-pressed', 'false')
    star.click()
    page.locator('[data-open=search]').press('Enter')
    search = page.locator('#filter')
    expect(search).to_be_focused()
    check(
        page.locator('#picker').evaluate("el => getComputedStyle(el).animationName === 'none'"),
        'Picker entry animation still enabled',
    )
    search.fill('No such place')
    expect(page.locator('#instructions')).to_have_text('No matching cities.')
    search.fill('MelBoUrNe')
    expect(page.locator('#cities .choice:visible')).to_have_count(1)
    page.locator('#picker [data-save=melbourne]').click()
    search.press('Enter')
    expect(page.locator('h1')).to_have_text('Melbourne')
    ready(page)
    page.reload()
    ready(page)
    expect(star).to_have_attribute('aria-pressed', 'true')
    saved = page.evaluate("JSON.parse(localStorage.getItem('cirrus.favourites.v1'))")
    check(sorted(saved) == ['melbourne', 'sydney'], 'Favourites did not persist')
    opener = page.locator('[data-open=saved]')
    opener.press('Enter')
    expect(page.locator('#close')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#picker')).not_to_be_visible()
    expect(opener).to_be_focused()
    opener.click()
    expect(page.locator('#cities .choice:visible')).to_have_count(2)
    expect(page.locator('#compare')).to_be_disabled()
    expect(page.locator('[data-city=melbourne] input')).to_be_checked()
    page.locator('[data-city=sydney] input').check()
    page.locator('#compare').click()
    expect(page.locator('h1')).to_have_text(['Melbourne', 'Sydney'])
    ready(page)
    expect(page.locator('.slot a').first).to_be_visible()
    page.set_viewport_size({'width': 360, 'height': 800})
    ready(page)
    page.set_viewport_size({'width': 1280, 'height': 960})
    ready(page)
    expect(page.locator('.multi .hourly:visible')).to_have_count(2)
    page.locator('[data-open=compare]').click()
    for city in ['brisbane', 'canberra', 'perth']:
        page.locator(f'[data-city={city}] input').click()
    expect(page.locator('[data-city=perth] input')).not_to_be_checked()
    expect(page.locator('#instructions')).to_contain_text('Four cities selected')
    page.locator('#close').click()


def date_range(page, rows):
    start, end = '2020-02-28', '2020-03-01'
    page.locator('#range [name=from]').fill(start)
    to = page.locator('#range [name=to]')
    to.fill('2020-02-27')
    check(to.evaluate('el => !el.validity.valid'), 'Inverted range accepted')
    to.fill(end)
    page.locator('#range button').click()
    values = [v for day, v in rows.items() if start <= day <= end]
    low, high, rain = zip(*values)
    numbers = [
        len(values),
        min(low),
        max(high),
        sum(high) / len(values),
        sum(rain),
        sum(mm >= 1 for mm in rain),
    ]
    expected = [
        f'{round(value, 1):g}{unit}'
        for value, unit in zip(numbers, ['', '°', '°', '°', ' mm', ''], strict=True)
    ]
    expect(page.locator('.summary b')).to_have_text(expected)
    ready(page)
    expect(page.locator('h1')).to_have_text(['Melbourne', 'Sydney'])


def read(api, day):
    response = api.get(f'/api/notes?day={day}', max_redirects=0)
    check(response.ok, f'Daily lookup returned {response.status}')
    record = response.json()
    check(record['day'] == day, 'Daily lookup returned the wrong day')
    return record


def confirm(page, button, text):
    messages = []

    def accept(dialog):
        messages.append(dialog.message)
        dialog.accept()

    page.once('dialog', accept)
    button.click()
    check(messages == [text], f'Unexpected confirmations {messages}')


def save(page, body, status=200):
    page.locator('#body').fill(body)
    with page.expect_response(
        lambda r: urlsplit(r.url).path == '/api/notes' and r.request.method == 'POST'
    ) as event:
        page.locator('#note button[type=submit]').click()
    check(event.value.status == status, f'Unexpected note status {event.value.status}')
    expect(page.locator('#message')).to_contain_text(
        'Note saved' if status == 200 else 'Changed elsewhere'
    )


def notes(context, page, rows):
    api = context.request
    # Skip the already selected day so this also exercises a real change event.
    for day in secrets.SystemRandom().sample(sorted(rows)[:-1], 24):
        record = read(api, day)
        if record['version'] == 0 and not record['body']:
            break
    else:
        raise RuntimeError('No unused test date found')
    marker = secrets.token_hex(16)
    first, second, stale = [f'{marker} {s}' for s in ('Wind & <rain> ☀', 'Clearing', 'Outdated')]
    page.locator('#day').fill(day)
    expect(page.locator('#note')).to_have_attribute('data-day', day)
    expect(page.locator('#note')).to_have_attribute('data-version', '0')
    expect(page.locator('#body')).to_have_value('')
    low, high, rain = rows[day]
    expect(page.locator('#reading')).to_have_text(f'{low:g}° – {high:g}° · {rain:g} mm rain')
    try:
        save(page, first)
        expect(page.locator('#note')).to_have_attribute('data-version', '1')
        other = context.new_page()
        other.goto(page.url)
        ready(other)
        expect(other.locator('#body')).to_have_value(first)
        save(page, second)
        expect(page.locator('#note')).to_have_attribute('data-version', '2')
        save(other, stale, status=409)
        expect(other.locator('#body')).to_have_value(stale)
        confirm(other, other.get_by_role('button', name='Reload note'), 'Discard the unsaved note?')
        expect(other.locator('#body')).to_have_value(second)
        expect(other.locator('#note')).to_have_attribute('data-version', '2')
        record = read(api, day)
        check(record['body'] == second and record['version'] == 2, 'Stale update replaced the note')
        confirm(other, other.locator('#remove'), 'Delete this shared note?')
        expect(other.locator('#message')).to_have_text('Note deleted')
        expect(other.locator('#remove')).to_be_disabled()
        expect(other.locator('#body')).to_have_value('')
        check(read(api, day)['version'] == 0, 'Deletion did not persist')
    finally:
        # Never delete an existing or subsequently changed note from another writer.
        record = read(api, day)
        if record['body'] in (first, second, stale):
            result = api.delete(
                '/api/notes', data={'day': day, 'version': record['version']}, max_redirects=0
            )
            check(result.ok and read(api, day)['version'] == 0, 'Test note cleanup failed')
