"""Exercise atomic page creation using an isolated Folio process and database."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch
from urllib.parse import quote, urlsplit

from events import exchange, frame, next_event
from server import HOST, serve
from workspace_store import AUTHOR, block, page, read, save, search


def item(key, **options):
    return dict(id=key, state=page(key, **options))


def batch(*pages):
    return dict(revision=0, state=dict(pages=pages))


def submit(origin, body, expected=(200,), headers=None, gate=None):
    fields = {'Content-Type': 'application/json', 'X-Folio': '1', 'X-Folio-Name': quote(AUTHOR),
              'Origin': origin, 'Sec-Fetch-Site': 'same-origin', **(headers or {})}
    if not isinstance(body, bytes):
        body = json.dumps(body, ensure_ascii=False).encode()
    with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=15)) as client:
        if gate:
            client.connect()
            gate.wait(timeout=5)
        client.request('POST', '/api/import', body, {k: v for k, v in fields.items() if v is not None})
        with client.getresponse() as response:
            data = response.read()
            assert response.status in expected, (expected, response.status, data[:200])
            assert response.getheader('Cache-Control') == 'no-store'
            assert response.getheader('Content-Type') == 'application/json'
            assert response.getheader('X-Content-Type-Options') == 'nosniff'
            result = json.loads(data)
            if response.status == 200:
                pages = json.loads(body)['state']['pages']
                assert result == dict(id=pages[0]['id'], count=len(pages))
                assert response.getheader('X-Folio-Id') == result['id']
                assert response.getheader('X-Folio-Revision') == '1'
            else:
                assert result.get('error') and 'state' not in result, result
                assert response.getheader('X-Folio-Id') is None
                assert response.getheader('X-Folio-Revision') is None
            return response.status


def rejections(origin):
    # A later bad page must leave no heads, history, index or backlinks.
    before = read(origin)
    first = item('draft', blocks=[block(text='Uncommitted', href='/p/existing')])
    valid = batch(first)
    for headers, status in [
        ({'X-Folio': None}, 403), ({'x-folio': '1'}, 403), ({'Origin': 'https://other.example'}, 403),
        ({'Sec-Fetch-Site': 'cross-site'}, 403), ({'Content-Type': 'text/plain'}, 415),
        ({'Content-Encoding': 'gzip'}, 415), ({'x-folio-name': 'Jo'}, 400),
    ]:
        submit(origin, valid, (status,), headers)
    for malformed in [
        b'{', b'{}{}', b'{"revision":0,"revision":0,"state":{"pages":[]}}',
        {}, dict(valid, extra=True), dict(revision=0, state=dict(pages=[first], extra=True)),
        batch(dict(first, extra=True)), batch(dict(id='a')), batch(dict(first, state={'bad': True})),
    ]:
        submit(origin, malformed, (400,))
    for invalid in [
        batch(), dict(valid, revision=1), batch(first, first), batch(first, item('../bad')),
        batch(first, item('x' * 65)), batch(first, item('invalid', blocks=[])),
        batch(first, item('self', parent='self')), batch(first, item('orphan', parent='missing')),
        batch(first, item('child', parent='later'), item('later')),
        batch(first, item('long', blocks=[block(text='x' * 1_048_576)])),
        batch(*(item(f'too-many-{i}') for i in range(202))),
        json.dumps(valid).encode().ljust(2_097_153),
    ]:
        submit(origin, invalid, (422,))
    submit(origin, batch(first, item('existing')), (409,))
    assert read(origin) == before and search(origin, 'Uncommitted') == []
    assert read(origin, 'existing/backlinks') == []
    assert len(read(origin, 'existing/history')) == 1
    read(origin, 'draft', 404)
    read(origin, 'draft/history', 404)


def normal_writes(origin):
    save(origin, 'existing', 0, page('Existing'))
    with exchange(urlsplit(origin).port, '/api/events') as stream:
        assert frame(stream)[0] == ': connected'
        rejections(origin)
        table = item('table', parent='existing', kind='database',
                     fields=[dict(id='stage', label='Stage', type='text', options=[])])
        row = item('draft', parent='table', values=[dict(id='stage', value='Prêt')],
                   blocks=[block(text='Café 東京', href='/p/existing')])
        child = item('detail', parent='draft')
        submit(origin, json.dumps(batch(table, row, child)).encode().ljust(2_097_152))
        for entry in [table, row, child]:
            assert read(origin, entry['id']) == dict(revision=1, state=entry['state'])
            history = read(origin, entry['id'] + '/history')
            assert len(history) == 1 and history[0]['author'] == AUTHOR
        assert [hit['id'] for hit in search(origin, 'Prêt')] == ['draft']
        assert read(origin, 'existing/backlinks') == ['draft']
        save(origin, 'draft', 1, dict(row['state'], title='Edited'))
        assert read(origin, 'draft/history/1')['state'] == row['state']
        # The ordinary save marks the end. A rejected batch or any extra
        # per-page events would disturb this exact sequence.
        for key, revision in [('table', 1), ('draft', 2)]:
            kind, _, data = next_event(stream)
            assert kind == 'event: changed' and data.startswith('data: '), (kind, data)
            assert json.loads(data[6:]) == dict(id=key, revision=revision)
    print('Atomic validation, parent-first order, both byte limits, history, index and SSE passed.')


def race(origin):
    gate = Barrier(2)
    keys = ['left', 'right']

    def create(key):
        pages = batch(item(key), item('shared', parent=key))
        return submit(origin, pages, (200, 409), gate=gate)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(create, keys))
    assert sorted(results) == [200, 409]
    assert read(origin, 'shared')['state']['parent'] == keys[results.index(200)]
    read(origin, keys[results.index(409)], 404)
    assert len(read(origin)['pages']) == 6


def limits(origin):
    # Reach 749 pages. The first insert fits and the second must undo it.
    for group, count in enumerate([201, 201, 201, 140]):
        root = f'group-{group}'
        submit(origin, batch(item(root), *(item(f'{root}-{n}', parent=root) for n in range(1, count))))
    before = read(origin)
    assert len(before['pages']) == 749
    submit(origin, batch(item('last'), item('overflow')), (422,))
    assert read(origin) == before
    save(origin, 'last', 0, page('Last'))
    assert len(read(origin)['pages']) == 750
    print('Concurrent creation, 201 pages per import and the workspace limit passed.')


def check(app):
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-folio-import-') as folder:
        db = Path(folder) / 'workspace.sqlite'
        with patch.dict(os.environ, FOLIO_DB=str(db), FOLIO_EMPTY='1'):
            with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True) as origin:
                normal_writes(origin)
                race(origin)
                prior = read(origin)
            with closing(sqlite3.connect(db)) as conn:
                # Inject an index failure after the second page has saved
                # its body. All nested writes must disappear together.
                conn.execute("""CREATE TRIGGER fail_index BEFORE INSERT ON folio_index
                                WHEN NEW.id = 'fault' BEGIN SELECT RAISE(ABORT, 'private fault'); END""")
                conn.commit()
            with serve(app, app / 'bin/app', name='Folio', clean_path=True, check_exit=True) as origin:
                assert read(origin) == prior
                submit(origin, batch(item('pending'), item('fault')), (503,))
                assert read(origin) == prior
                limits(origin)
        with closing(sqlite3.connect(db)) as conn:
            assert conn.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            for table, count in [('folio_index', 750), ('plasma_documents', 750), ('plasma_revisions', 751)]:
                assert conn.execute(f'SELECT count(*) FROM {table}').fetchone() == (count,)
                assert conn.execute(f"SELECT id FROM {table} WHERE id IN ('pending','fault','overflow')").fetchall() == []
        print('Folio retained only committed pages after restart, conflicts and a database failure.')


if __name__ == '__main__':
    check(Path(sys.argv[1]).resolve())
