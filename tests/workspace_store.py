"""Exercise Folio's page store through the built --workspace app on loopback."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
import os
import sqlite3
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch
from urllib.parse import quote, urlsplit

from server import HOST, serve


PAGES = '/api/pages'
AUTHOR = 'Zoë Nguyễn'


def fetch(origin, path, expected=(200,), *, body=None, headers=None, method=None, gate=None):
    values = {}
    if body is not None:
        values = {
            'Content-Type': 'application/json',
            'Origin': origin,
            'Sec-Fetch-Site': 'same-origin',
            'X-Folio': '1',
            'X-Folio-Name': quote(AUTHOR),
            **(headers or {}),
        }
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
    method = method or ('GET' if body is None else 'POST')
    with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=12)) as client:
        if gate:
            client.connect()
            gate.wait(timeout=6)
        client.request(method, path, body, {k: v for k, v in values.items() if v is not None})
        with client.getresponse() as response:
            raw = response.read()
            status = response.status
            assert status in expected, (method, path, expected, status, raw[:240])
            assert response.getheader('Cache-Control') == 'no-store'
            assert response.getheader('X-Content-Type-Options') == 'nosniff'
            if status == 405:
                assert response.getheader('Allow') == 'GET, HEAD, POST'
                return status, None
            assert response.getheader('Content-Type') == 'application/json', (path, raw[:180])
            data = json.loads(raw)
            if status not in (200, 409):
                assert data['error'], (path, status, data)
            if method == 'POST':
                version = str(data['revision']) if status == 200 else None
                assert response.getheader('X-Folio-Revision') == version
            return status, data


def read(origin, key='', status=200):
    return fetch(origin, PAGES + ('/' + key if key else ''), (status,))[1]


def save(origin, key, revision, state, status=200, **options):
    body = dict(revision=revision, state=state)
    _, data = fetch(origin, f'{PAGES}/{key}', (status,), body=body, **options)
    if status == 200:
        assert data == dict(revision=revision + 1, state=state), (key, data)
    return data


def block(key='b', kind='paragraph', text='', href='', target=''):
    run = dict(text=text, bold=True, italic=False, strike=False, underline=False,
               code=False, highlight=False, href=href)
    return dict(id=key, type=kind, depth=0, checked=False, tone='default', target=target,
                runs=[run] if text else [])


def page(title, **changes):
    initial = dict(title=title, icon='book', cover='grove', parent='', rank=1.5, trashed=False,
                   wide=False, font='sans', kind='page', fields=[], values=[], blocks=[block()])
    return {**initial, **changes}


def rejections(origin):
    draft = page('Draft')
    read(origin, 'missing', 404)
    read(origin, 'a' * 65, 404)
    save(origin, 'missing', 1, draft, 404)
    fetch(origin, PAGES + '/missing', (405,), method='DELETE')
    for headers, expected in [
        ({'X-Folio': None}, 403),
        ({'x-folio': '1'}, 403),
        ({'Origin': 'https://other.example'}, 403),
        ({'Sec-Fetch-Site': 'same-site'}, 403),
        ({'x-folio-name': 'Jo'}, 400),
        ({'Content-Type': 'text/plain'}, 415),
    ]:
        save(origin, 'missing', 0, draft, expected, headers=headers)
    fetch(origin, PAGES + '/missing', (400,), body=b'{')
    save(origin, 'missing', -1, draft, 400)
    save(origin, 'missing', 0, dict(draft, unknown=True), 400)
    save(origin, 'missing', 0, page('Long', blocks=[block(text='x' * 1_048_576)]), 413)
    column = dict(id='due', label='Due', type='date', options=[])
    cell = dict(id='due', value='2026-03-04')
    for changes in [
        dict(title='é' * 121), dict(title='Two\nlines'), dict(parent='absent'),
        dict(blocks=[]), dict(blocks=[block(), block()]), dict(blocks=[dict(block(), depth=7)]),
        dict(blocks=[block(text='Chapter', href='notes.md')]), dict(fields=[column]),
        dict(kind='database', fields=[column, column]),
        dict(kind='database', fields=[dict(column, options=['Now'])]),
        dict(values=[cell, cell]), dict(values=[dict(cell, value='字' * 171)]),
        dict(values=[dict(id=f'c{i}', value='x' * 500) for i in range(5)]),
    ]:
        save(origin, 'missing', 0, {**draft, **changes}, 422)
    for query in ['', '%20', quote('é' * 129)]:
        fetch(origin, '/api/search?q=' + query, (400,))
    assert read(origin)['pages'] == []


def race(origin, first, second, refused):
    """Two independent HTTP connections submit changes based on revision one."""
    gate = Barrier(2)

    def change(edit):
        key, state = edit
        return fetch(origin, f'{PAGES}/{key}', (200, refused), gate=gate,
                     body=dict(revision=1, state=state))

    edits = [first, second]
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(change, edits))
    codes = [status for status, _ in responses]
    assert sorted(codes) == [200, refused], responses
    winner = codes.index(200)
    key, state = edits[winner]
    saved = responses[winner][1]
    assert saved == dict(revision=2, state=state) == read(origin, key)
    if refused == 409:
        assert responses[1 - winner][1] == saved
    return key, edits[1 - winner][0]


def revisions(origin):
    original = save(origin, 'log', 0, page('Initial'))
    assert save(origin, 'log', 0, page('Duplicate'), 409) == original
    race(origin, ('log', page('East')), ('log', page('West')), 409)
    winner = read(origin, 'log')
    assert read(origin, 'log/history/1') == original
    assert [entry['revision'] for entry in read(origin, 'log/history')] == [2, 1]

    # Keep exactly 30 revisions, including the current one. Restoring an old
    # snapshot uses the current revision and appends a new entry.
    for revision in range(2, 31):
        latest = save(origin, 'log', revision, page(f'Edit {revision + 1}'))
    entries = read(origin, 'log/history')
    assert [entry['revision'] for entry in entries] == list(range(31, 1, -1))
    assert entries[0]['title'] == 'Edit 31' and entries[-1]['title'] == winner['state']['title']
    assert all(entry['id'] == 'log' and entry['author'] == AUTHOR for entry in entries)
    read(origin, 'log/history/1', 404)
    assert read(origin, 'log/history/2') == winner
    restored = save(origin, 'log', 31, winner['state'], headers={'X-Folio-Name': None})
    assert read(origin, 'log/history')[0]['author'] == 'Guest'
    assert read(origin, 'log/history/31') == latest
    read(origin, 'log/history/2', 404)
    return restored


def moves(origin):
    for key in ('note', 'notes'):
        save(origin, key, 0, page(key))
    child, parent = race(origin, ('note', page('note', parent='notes')),
                         ('notes', page('notes', parent='note')), 422)
    assert read(origin, parent) == dict(revision=1, state=page(parent))
    save(origin, parent, 1, page(parent, parent=child), 422)
    moved = save(origin, child, 2, page(child, rank=-2.5))
    save(origin, parent, 1, page(parent, trashed=True))
    save(origin, child, 3, page(child, parent=parent), 422)
    assert read(origin, child) == moved
    save(origin, parent, 2, page(parent))


def search(origin, term):
    return fetch(origin, '/api/search?q=' + quote(term))[1]


def table_and_links(origin):
    fields = [
        dict(id='stage', label='Stage', type='status', options=['Prêt', 'Publié']),
        dict(id='cost', label='Cost', type='number', options=[]),
        dict(id='paid', label='Paid', type='checkbox', options=[]),
    ]
    table = page('Café 東京', kind='database', fields=fields)
    values = [dict(id='stage', value='Publié'), dict(id='cost', value='42.5'),
              dict(id='paid', value='true')]
    blocks = [
        block('intro', text='A walk in 東京 🌊', href='/p/notes'),
        block('link', 'page', target='note'),
        block('view', 'database', target='table'),
    ]
    row = page('A trip', parent='table', values=values, blocks=blocks)
    saved_table = save(origin, 'table', 0, table)
    saved_row = save(origin, 'trip', 0, row)
    assert saved_table == read(origin, 'table')
    assert saved_row == read(origin, 'trip')
    save(origin, 'table', 1, dict(table, parent='trip'), 422)
    entry = next(item for item in read(origin)['pages'] if item['id'] == 'trip')
    assert entry['updated'] > 0
    assert entry == dict(id='trip', title='A trip', icon='book', revision=1, rank=1.5,
                         parent='table', trashed=False, values=values, kind='page',
                         updated=entry['updated'], author=AUTHOR)

    # Title matches precede body matches. Case folding preserves accents.
    hits = search(origin, '東京')
    assert [hit['id'] for hit in hits] == ['table', 'trip']
    assert '東京 🌊' in hits[1]['snippet']
    assert [hit['id'] for hit in search(origin, ' CAFÉ ')] == ['table']
    assert search(origin, 'cafe') == []
    assert [hit['id'] for hit in search(origin, 'PUBLIÉ')] == ['trip']
    for key in ('note', 'notes', 'table'):
        assert read(origin, key + '/backlinks') == ['trip']

    # Remove only the block link. The remaining inline link is to a
    # different page whose ID starts with the same four letters.
    edited = dict(row, blocks=[blocks[0], blocks[2]])
    saved = save(origin, 'trip', 1, edited)
    assert save(origin, 'trip', 1, row, 409) == saved
    assert read(origin, 'note/backlinks') == []
    assert read(origin, 'notes/backlinks') == ['trip']
    deleted = save(origin, 'trip', 2, dict(edited, trashed=True))
    assert read(origin, 'trip') == deleted
    assert [p['id'] for p in read(origin)['pages'] if p['trashed']] == ['trip']
    assert search(origin, 'Publié') == []
    assert read(origin, 'notes/backlinks') == []
    return save(origin, 'trip', 3, edited)


def branch_visibility(origin):
    # The folded Kelvin sign is a single ASCII byte. The excerpt still
    # needs to start 42 original characters before the Greek match.
    text = 'K' * 160 + 'ΟΔΌΣ 東京'
    spot = page('Beacon', parent='trip', blocks=[block(text=text, href='/p/notes')])
    saved = save(origin, 'spot', 0, spot)
    hits = search(origin, 'οδός')
    assert hits == [dict(id='spot', snippet='K' * 42 + 'ΟΔΌΣ 東京\n')]
    # A third match and backlink outside this branch must stay visible.
    sibling = read(origin, 'note')
    island = page('Île', blocks=[block(text='東京', href='/p/notes')])
    linked = save(origin, 'note', sibling['revision'], island)
    assert read(origin, 'notes/backlinks') == ['trip', 'spot', 'note']
    table = read(origin, 'table')
    removed = save(origin, 'table', table['revision'], dict(table['state'], trashed=True))
    assert read(origin, 'spot') == saved and not read(origin, 'trip')['state']['trashed']
    assert search(origin, 'οδός') == [] and search(origin, 'PUBLIÉ') == []
    for term in ('東京', 'île'):
        assert [hit['id'] for hit in search(origin, term)] == ['note']
    assert read(origin, 'notes/backlinks') == ['note']
    save(origin, 'note', linked['revision'], dict(sibling['state'], blocks=[block(text='Sunrise')]))
    assert read(origin, 'notes/backlinks') == [] and search(origin, '東京') == []
    save(origin, 'table', removed['revision'], table['state'])
    assert [hit['id'] for hit in search(origin, '東京')] == ['table', 'trip', 'spot']
    assert read(origin, 'notes/backlinks') == ['trip', 'spot']


def check(app):
    if not __debug__:
        raise RuntimeError('Run without -O')

    @contextmanager
    def run(database, *, empty=False):
        with patch.dict(os.environ, FOLIO_DB=str(database), FOLIO_EMPTY='1' if empty else '0'):
            with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True) as origin:
                yield origin

    with TemporaryDirectory(prefix='plasma-folio-store-') as folder:
        blank = Path(folder) / 'blank.sqlite'
        with run(blank, empty=True) as origin:
            first = read(origin)
            assert first['space'] and first['pages'] == []
            rejections(origin)
            log = revisions(origin)
            moves(origin)
            trip = table_and_links(origin)
            branch_visibility(origin)
            index = read(origin)
            assert index['space'] == first['space'] and len(index['pages']) == 6
        # Reopen a journal made by a previous version of the starter. The
        # conversion must preserve page history as well as the search index.
        with closing(sqlite3.connect(blank)) as check:
            assert check.execute("PRAGMA journal_mode").fetchone() == ("wal",)
            assert check.execute("PRAGMA journal_mode=DELETE").fetchone() == ("delete",)
        with run(blank) as origin:
            assert read(origin) == index
            assert read(origin, 'log') == log == read(origin, 'log/history/32')
            assert read(origin, 'trip') == trip
            assert read(origin, 'notes/backlinks') == ['trip', 'spot']
            assert [hit['id'] for hit in search(origin, 'SUNRISE')] == ['note']
            assert [hit['id'] for hit in search(origin, 'οδός')] == ['spot']
            assert [hit['id'] for hit in search(origin, '🌊')] == ['trip']

        with closing(sqlite3.connect(blank)) as check:
            assert check.execute("PRAGMA journal_mode").fetchone() == ("wal",)
            assert check.execute("PRAGMA quick_check").fetchall() == [("ok",)]

        seeded = Path(folder) / 'seeded.sqlite'
        examples = json.loads((app / 'data/seed.json').read_bytes())
        with run(seeded) as origin:
            initial = read(origin)
            assert initial['space'] and initial['space'] != first['space']
            assert [p['id'] for p in initial['pages']] == sorted(item['id'] for item in examples)
            key, state = examples[0]['id'], examples[0]['state']
            assert read(origin, key) == dict(revision=1, state=state)
            changed = save(origin, key, 1, dict(state, title='A local edit'))
            after_edit = read(origin)
        with run(seeded) as origin:
            assert read(origin) == after_edit
            assert read(origin, key) == changed
            assert read(origin, key + '/history/1')['state'] == state
    print('Folio validation, simultaneous edits and moves, search, links, trash, history and restarts passed.')


if __name__ == '__main__':
    check(Path(sys.argv[1]).resolve())
