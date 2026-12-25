"""Generate the Albums starter and edit real records without browser scripting."""
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from server import serve

ROOT = Path(__file__).resolve().parents[1]


def refusal_checks(origin):
    form = 'application/x-www-form-urlencoded'
    data = '_method=PATCH&title=Lost&artist=Nobody&version=1'
    for status, body, overrides in [
        (403, data, {'Sec-Fetch-Site': 'cross-site'}),
        (403, data, {'Origin': 'https://another.test'}),
        (415, data, {'Content-Type': 'text/plain'}),
        (413, data + '&field=extra', {}),
        (400, data.replace('artist=Nobody', 'title=Twice'), {}),
        (405, data.replace('PATCH', 'DELETE'), {}),
    ]:
        with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=5)) as client:
            client.request('POST', '/albums/1', body, {'Content-Type': form, **overrides})
            res = client.getresponse()
            assert res.status == status, (status, res.status, res.read())
            assert "form-action 'self'" in res.getheader('Content-Security-Policy', '')
            res.read()


def submit(page, expected):
    with page.expect_response(lambda r: r.request.method == 'POST') as reply:
        page.get_by_role('button', name='Save changes').click()
    assert reply.value.status == expected, (reply.value.status, reply.value.text()[:250])


def journey(browser, origin, album, screenshots=None):
    context = browser.new_context(java_script_enabled=False)
    page, stale = context.new_page(), context.new_page()
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.goto(origin + '/').status == 200
    expect(page).to_have_url(origin + '/albums/1')
    page.locator('nav a').nth(album - 1).click()
    expect(page).to_have_url(origin + f'/albums/{album}')
    stale.goto(page.url)
    for width in (320, 390, 768, 1280):
        page.set_viewport_size({'width': width, 'height': 850})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        if screenshots and width in (390, 1280):
            page.screenshot(path=screenshots / f'albums-{width}.png', full_page=True)
    title = 'Sea & Sky <live> "2026"'
    control = page.get_by_label('Album title')
    control.fill(title)
    page.get_by_label('Artist').fill('   ')
    submit(page, 422)
    expect(page.get_by_role('alert')).to_contain_text('artist')
    expect(control).to_have_value(title)
    page.get_by_label('Artist').fill('  Ava   ')
    submit(page, 303)
    expect(page.get_by_role('status')).to_have_text('Changes saved.')
    expect(page.get_by_label('Artist')).to_have_value('Ava')
    expect(control).to_have_value(title)
    expect(page.locator('.sleeve b')).to_have_text(title)
    assert page.reload().request.method == 'GET'
    stale.get_by_label('Album title').fill('Unsaved change')
    submit(stale, 409)
    expect(stale.get_by_role('alert')).to_contain_text('Another tab')
    expect(stale.get_by_label('Album title')).to_have_value('Unsaved change')
    stale.get_by_role('link', name='Reload album').click()
    expect(stale.get_by_label('Album title')).to_have_value(title)
    context.close()
    return title


def check(app, screenshots=None):
    binary = app / 'bin/app'
    with sync_playwright() as pw:
        with serve(app, binary, name='Albums', clean_path=True, check_exit=True) as origin:
            refusal_checks(origin)
            for i, engine in enumerate(['chromium', 'firefox', 'webkit'], 1):
                browser = getattr(pw, engine).launch()
                try:
                    title = journey(browser, origin, i, screenshots if i == 1 else None)
                    print(engine, browser.version, 'passed native forms, 422, 303, reload and conflict', flush=True)
                finally:
                    browser.close()
        with serve(app, binary, name='Albums', clean_path=True, check_exit=True) as origin:
            with pw.chromium.launch() as browser:
                page = browser.new_page(java_script_enabled=False)
                for album in range(1, 4):
                    assert page.goto(origin + f'/albums/{album}').status == 200
                    expect(page.get_by_label('Album title')).to_have_value(title)
                    expect(page.locator('[name=version]')).to_have_value('2')
                assert page.goto(origin + '/albums/999').status == 404
    print('All three edits survived restart with exactly one write each')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-albums-') as root:
        app = Path(root).resolve() / 'library'
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', app, '--albums'], cwd=root, check=True)
        assert (app / 'sqlite').is_dir() and not (app / 'client').exists()
        for task in ['test', 'build']:
            subprocess.run([cli, task], cwd=app, check=True, timeout=600)
        check(app)
