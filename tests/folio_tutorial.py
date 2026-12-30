"""Apply the Folio tutorial's actual code snippets to a disposable generated app."""
from argparse import ArgumentParser
from html import unescape
from pathlib import Path
import json
import os
import re
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

from fixture_cache import temporary_project
from server import ROOT, serve
from workspace import BROWSERS, instance
from workspace_store import read, save
from workspace_sync import dialog, saved
from workspace_tables import button, table, title


def apply_lessons(app):
    guide = (ROOT / 'tutorial/folio.md').read_text()
    reader = (app / 'public/tutorial.html').read_text()
    delivered = re.findall(r'<pre><code class="language-(\w+)">(.*?)</code></pre>', reader, re.S)
    source = re.findall(r'^```(\w+)\n(.*?)\n^```$', guide, re.M | re.S)
    assert [(lang, unescape(text)) for lang, text in delivered] == source, 'Rebuild the CLI and reader'
    chapters = guide.split('\n## ')
    assert len(chapters) == 9

    def snippets(lesson, language):
        return re.findall(r'^```' + language + r'\n(.*?)^```$', chapters[lesson], re.M | re.S)

    def append(name, snippet):
        with (app / name).open('a') as file:
            file.write('\n' + snippet)

    def insert(name, marker, snippet, *, after=False):
        file = app / name
        source = file.read_text()
        assert source.count(marker) == 1, (name, marker)
        pos = source.index(marker) + (len(marker) if after else 0)
        file.write_text(source[:pos] + snippet + source[pos:])

    template, = snippets(2, 'js')
    append('public/model.js', template)
    function, tests = snippets(3, 'blood')
    (app / 'app/progress.blood').write_text(function)
    (app / 'app/progress_tests.blood').write_text(tests)
    route, dispatch, report = snippets(4, 'blood')
    insert('app/main.blood', '    r.add("GET", "/api/pages/:id", "read")\n', route, after=True)
    insert('app/main.blood', '    if req.route == "read"', dispatch)
    append('app/store.blood', report)
    menu, show = snippets(5, 'js')
    insert('public/dialogs.js', "    item('history', 'Version history'", menu)
    append('public/dialogs.js', show)
    style, = snippets(5, 'css')
    append('public/style.css', style)
    sample, = snippets(4, 'json')
    return json.loads(sample)


def check_api(app, sample):
    with instance(app) as origin:
        assert read(origin, 'home/progress') == sample == dict(revision=1, total=3, done=1)
        assert read(origin, 'projects/progress') == dict(revision=1, total=0, done=0)
        assert read(origin, 'drift/progress') == dict(revision=1, total=2, done=0)
        read(origin, 'absent/progress', 404)
        read(origin, 'a' * 65 + '/progress', 404)
        project = read(origin, 'projects')['state']
        save(origin, 'projects', 1, dict(project, trashed=True))
        for key in ('projects', 'drift'):
            read(origin, key + '/progress', 404)
        save(origin, 'projects', 2, project)
        assert read(origin, 'drift/progress') == dict(revision=1, total=2, done=0)
    print('Native reports, invalid IDs and hidden pages passed.', flush=True)


def report(page, revision, done, total=3):
    button(page, 'Page options').click()
    button(page, 'Task progress').click()
    box = dialog(page, 'Task progress')
    expect(box).to_contain_text(f'Version {revision}')
    bar = box.get_by_role('progressbar')
    if total:
        label = f'{done} of {total} tasks complete'
        expect(box).to_contain_text(label)
        expect(bar).to_have_accessible_name(label)
        expect(bar).to_have_attribute('value', str(done))
        expect(bar).to_have_attribute('max', str(total))
    else:
        expect(box).to_contain_text('No tasks on this page')
        expect(bar).to_have_count(0)
    return box


def open_tutorial(page):
    page.goto('/tutorial')
    expect(page.get_by_role('heading', name='Build Folio in Blood', exact=True)).to_be_visible()
    expect(page.locator('#article h2')).to_have_count(8)
    launch = page.locator('#open')
    expect(launch).to_have_text('Open Folio ↗')
    expect(launch).to_have_attribute('href', '/')
    launch.click()
    title(page, 'Studio home')


def create_checklist(page):
    open_tutorial(page)
    expect(table(page).get_by_role('link')).to_have_count(4)
    button(page, 'Board').click()
    expect(page.locator('article.record')).to_have_count(4)
    page.get_by_role('link', name='Drift website', exact=True).click()
    title(page, 'Drift website')
    button(page, 'Templates').click()
    page.get_by_role('button', name='Launch checklist').click()
    title(page, 'Drift launch')
    expect(button(page, 'Mark complete')).to_have_count(3)
    button(page, 'Mark complete').first.click()
    saved(page)
    page.reload()
    expect(button(page, 'Mark incomplete')).to_have_count(1)
    return page.url.rsplit('/', 1)[1]


def track_launch(page, key):
    page.goto('/p/projects')
    title(page, 'Projects')
    button(report(page, 1, 0, 0), 'Close').click()
    button(page, 'Move Drift website').click()
    page.get_by_role('listbox', name='Status', exact=True).get_by_role('option', name='In progress', exact=True).click()
    column = page.get_by_role('region', name='In progress', exact=True)
    column.get_by_role('link', name='Drift website').click()
    title(page, 'Drift website')
    button(page, 'Continue writing').click()
    page.keyboard.type('@Drift launch')
    expect(page.get_by_role('option', name='Drift launch')).to_be_visible()
    page.keyboard.press('Enter')
    saved(page)
    page.locator(f'.ProseMirror a[href="/p/{key}"]').click()
    title(page, 'Drift launch')
    page.locator('#backlinks summary').click()
    expect(page.locator('#backlinks a')).to_have_text('Drift website')
    page.goto('/p/home')
    button(page, 'Table').click()
    expect(button(table(page), 'Status for Drift website, In progress')).to_be_visible()


def edit_together(browser, origin):
    with (browser.new_context(base_url=origin) as first,
          browser.new_context(base_url=origin) as second):
        page, peer = first.new_page(), second.new_page()
        key = create_checklist(page)
        path = '/p/' + key
        box = report(page, 2, 1)
        previous = read(origin, key + '/progress')
        peer.goto(path)
        title(peer, 'Drift launch')
        button(peer, 'Mark complete').first.click()
        saved(peer)
        expect(box).to_contain_text('1 of 3 tasks complete')
        button(box, 'Close').click()
        expect(button(page, 'Mark incomplete')).to_have_count(2)
        # Replay the earlier response after the editor has moved to the next version.
        page.route('/api/pages/' + key + '/progress',
                   lambda route: route.fulfill(json=previous), times=1)
        button(page, 'Page options').click()
        button(page, 'Task progress').click()
        expect(page.get_by_text('The page changed. Open Task progress again.')).to_be_visible()
        expect(dialog(page, 'Task progress')).to_have_count(0)
        button(report(page, 3, 2), 'Close').click()
        track_launch(page, key)
        page.goto(path)
        title(page, 'Drift launch')
        button(page, 'Mark complete').click()
        # Report should flush a pending save before it asks the server for a count.
        button(report(page, 4, 3), 'Close').click()
        expect(button(peer, 'Mark incomplete')).to_have_count(3)
        assert read(origin, key + '/progress') == dict(revision=4, total=3, done=3)
    return key


def restore_on_phone(browser, origin, key):
    with browser.new_context(base_url=origin, has_touch=True, viewport={'width': 390, 'height': 844}) as phone:
        page = phone.new_page()
        open_tutorial(page)
        page.goto('/p/' + key)
        expect(button(page, 'Mark incomplete')).to_have_count(3)
        button(report(page, 4, 3), 'Close').click()
        button(page, 'Page options').click()
        button(page, 'Version history').click()
        versions = dialog(page, 'Version history')
        versions.get_by_role('button', name=re.compile(r'^Version 2\b')).click()
        button(versions, 'Restore this version').click()
        button(dialog(page, 'Restore version 2?'), 'Restore').click()
        expect(versions).to_be_hidden()
        expect(button(page, 'Mark incomplete')).to_have_count(1)
        button(report(page, 5, 1), 'Close').click()
        assert read(origin, key + '/progress') == dict(revision=5, total=3, done=1)


def check_browser(app, engines):
    with sync_playwright() as browsers:
        for engine in engines:
            with TemporaryDirectory(prefix='folio-studio-') as tmp, getattr(browsers, engine).launch() as browser:
                print('Checking', engine, browser.version, flush=True)
                with patch.dict(os.environ, FOLIO_DB=str(Path(tmp) / 'studio.sqlite'), FOLIO_EMPTY='0'):
                    with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True) as origin:
                        key = edit_together(browser, origin)
                    with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True) as origin:
                        restore_on_phone(browser, origin, key)
                print('Passed reader, template, reports, stale read, live edit, board, links, restart and restore.', flush=True)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=ROOT / 'bin/plasma')
    parser.add_argument('--engine', choices=BROWSERS, action='append')
    opts = parser.parse_args()
    cli = opts.cli.resolve(strict=True)
    with temporary_project('folio-tutorial-') as tmp:
        app = Path(tmp) / 'folio'
        subprocess.run([cli, 'new', 'folio', '--workspace'], cwd=tmp, env={'PATH': ''}, check=True)
        sample = apply_lessons(app)
        for command in (['blood', 'pkg', 'fetch', '--offline'], ['blood', 'check', '--frozen'],
                        ['blood', 'lint', 'app/'], [cli, 'test'], [cli, 'build']):
            subprocess.run(command, cwd=app, check=True)
        check_api(app, sample)
        check_browser(app, opts.engine or BROWSERS)


if __name__ == '__main__':
    main()
