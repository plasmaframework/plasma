"""Check native Cirrus against the locked Remix app on disposable weather archives."""

import argparse
import json
import random
import shutil
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from observations import DAYS, END, START, seed
from responses import main_fragment
from server import serve
from weather import BLOOD, PARITY, client


@contextmanager
def pair(binary, node, native_db, remix_db):
    with (
        serve(BLOOD, binary, database=native_db) as native,
        serve(PARITY, node, name='Remix', args=['server.mjs'], database=remix_db) as remix,
    ):
        yield client(native), client(remix)


def live_journal(native, remix, paths):
    # Each server retains an open connection. Commit the same changes from
    # independent clients, then verify a trigger-adjusted day and revision.
    day = '2024-02-29'
    url = f'/api/notes?day={day}'

    def matched(*args):
        actual, expected = [request(*args) for request in (native, remix)]
        assert actual == expected, (args, actual, expected)
        return actual

    def outside(sql, params=()):
        for path in paths:
            with closing(sqlite3.connect(path)) as connection, connection:
                connection.execute('PRAGMA foreign_keys=ON')
                connection.execute(sql, params)

    def committed_events(*bodies):
        # A 409 must also undo any writes made by BEFORE triggers.
        for path in paths:
            with closing(sqlite3.connect(path)) as connection:
                rows = connection.execute('SELECT body FROM events ORDER BY rowid').fetchall()
                assert rows == [(body,) for body in bodies], (path.name, rows)

    original = matched(url)
    assert original['version'] == 0 and not original['body']
    outside('INSERT INTO notes VALUES(?,?,?)', (day, "external ☂", 17))
    assert matched(url) == dict(original, body='external ☂', version=17)
    outside('CREATE TABLE events(body TEXT)')
    outside("""CREATE TRIGGER announce BEFORE INSERT ON notes BEGIN
        INSERT INTO events VALUES (NEW.body);
    END""")
    outside("""CREATE TRIGGER skip BEFORE UPDATE ON notes WHEN NEW.body='skip' BEGIN
        INSERT INTO events VALUES (NEW.body);
        SELECT RAISE(IGNORE);
    END""")
    matched('/api/notes', 409, 'POST', dict(day=day, body='stale', version=0))
    committed_events()
    matched('/api/notes', 409, 'POST', dict(day=day, body='skip', version=17))
    committed_events()
    assert matched(url) == dict(original, body='external ☂', version=17)
    outside('UPDATE notes SET version=23,body=? WHERE day=?', ('external edit', day))
    assert matched(url) == dict(original, body='external edit', version=23)
    outside('UPDATE weather SET high=42,rain=10.25 WHERE day=?', (day,))
    original.update(high=42, rain=10.25)
    assert matched(url) == dict(original, body='external edit', version=23)
    outside("""CREATE TRIGGER amend AFTER UPDATE ON notes WHEN NEW.body='input' BEGIN
        UPDATE notes SET version=41,body='adjusted' WHERE day=NEW.day;
        UPDATE weather SET high=43 WHERE day=NEW.day;
    END""")
    revised = matched('/api/notes', 200, 'POST', dict(day=day, body='input', version=23))
    original.update(high=43)
    assert revised == dict(original, body='adjusted', version=41) == matched(url)
    assert matched('/api/notes', 200, 'DELETE', dict(day=day, version=41)) == original
    assert matched(url) == original
    restored = matched('/api/notes', 200, 'POST', dict(day=day, body='new', version=0))
    assert restored == dict(original, body='new', version=42) == matched(url)
    committed_events('new')
    outside('DELETE FROM notes WHERE day=?', (day,))
    assert matched(url) == original
    # Rename all three files while both reader and writer handles are open.
    # Requests must never adopt another archive with the previous name.
    prior = paths[0].with_name('prior.sqlite')
    other = paths[0].with_name('other.sqlite')
    seed(other)
    with closing(sqlite3.connect(other)) as db, db:
        db.execute("INSERT INTO notes VALUES(?, 'wrong archive', 77)", (day,))
    moved = []
    try:
        for suffix in ('', '-shm', '-wal'):
            before = Path(str(paths[0]) + suffix)
            after = Path(str(prior) + suffix)
            if before.exists():
                before.rename(after)
                moved.append((before, after))
        other.rename(paths[0])
        with ThreadPoolExecutor(max_workers=8) as pool:
            records = list(pool.map(native, [url] * 48))
        assert all(row == original for row in records)
    finally:
        if not other.exists():
            paths[0].rename(other)
        for before, after in reversed(moved):
            after.rename(before)
    assert matched(url) == original
    outside('DELETE FROM weather WHERE day=?', (day,))
    assert native(url, 500)['error'] == 'Cannot read the note'


def compare(native, remix, params):
    path = '/api/weather?' + params
    actual, expected = native(path), remix(path)
    assert actual == expected, (params, actual['history'], expected['history'])
    path = '/?' + params
    html, reference = native(path, raw=True), remix(path, raw=True)
    assert main_fragment(html) == main_fragment(reference), params
    return actual


def concurrent_windows(native, remix):
    """Each worker owns one day and compares the complete page after each change."""
    def lane(index):
        day = str(END if index == 0 else START + timedelta(days=365 + index * 37))
        key = f'/api/notes?day={day}'
        base = native(key)
        assert base == remix(key) and not base['body'] and base['version'] == 0
        record = base
        for turn, span in enumerate((1, 31, DAYS, 3653)):
            last = str(START + timedelta(days=span - 1))
            params = f'from={START}&to={last}&day={day}&places=melbourne,perth'
            method = 'DELETE' if turn == 3 else 'POST'
            data = dict(day=day, version=record['version'])
            if method == 'POST':
                data['body'] = f'Observation {index} · {turn} <cloud> & 雨'
            expected = dict(base, body=data['body'], version=turn + 1) if method == 'POST' else base
            write = ('/api/notes', 200, method, data)
            assert native(*write) == remix(*write) == expected
            stale = ('/api/notes', 409, 'POST', dict(data, body='stale', version=1 if turn == 3 else turn))
            assert native(*stale) == remix(*stale)
            assert native(key) == remix(key) == expected
            page = compare(native, remix, params)
            assert page['record'] == expected and page['history']['count'] == span
            if not index and turn == 2:
                # An invalid query also restores the full range and the latest day.
                assert compare(native, remix, 'day=2023-02-29')['record'] == expected
            record = expected

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lane, range(8)))


def windows():
    # A selection is independent of the day opened in the editor.
    for start, end, day in (
        (START, START, END),
        (END, END, START),
        (START, END, START),
        ('2024-02-28', '2024-03-01', '2024-02-29'),
        ('2024-02-29', '2024-02-29', '2024-02-29'),
        ('2016-02-29', '2024-02-29', '2016-02-29'),
        (START, START + timedelta(days=1), START),
        (END - timedelta(days=1), END, END),
    ):
        yield f'places=perth,sydney&from={start}&to={end}&day={day}'
    rng = random.Random(3524)
    for _ in range(64):
        offset = rng.randrange(DAYS)
        start = START + timedelta(days=offset)
        end = start + timedelta(days=rng.randrange(DAYS - offset))
        day = START + timedelta(days=rng.randrange(DAYS))
        yield f'places=canberra,perth,brisbane,melbourne&from={start}&to={end}&day={day}'
    for invalid in (
        'from=2005-12-31', 'to=2026-01-01', 'from=2024-03-01&to=2024-02-29',
        'day=2023-02-29', 'day=2024-02-29T12:00', 'day=', 'places=unknown',
        'places=sydney,sydney', 'places=perth,melbourne,canberra,sydney,brisbane',
    ):
        yield invalid


def check(binary):
    for name, version in [('remix', '3.5.0'), ('@remix-run/ui', '0.16.0')]:
        package = PARITY / 'node_modules' / name / 'package.json'
        assert json.loads(package.read_text())['version'] == version, package
    node = shutil.which('node')
    if not node:
        raise RuntimeError('The optional Remix comparison needs Node 24')
    cases = list(windows())
    with TemporaryDirectory(prefix='cirrus-windows-') as tmp:
        paths = [Path(tmp) / f'{app}.sqlite' for app in ('native', 'remix')]
        for path in paths:
            seed(path)
        with pair(binary, node, *paths) as (native, remix):
            for params in cases:
                compare(native, remix, params)
            params = f'from={END}&to={END}&day={START}'
            note = {'day': str(START), 'body': 'Rain "☁"\n</textarea> & @@cards@@', 'version': 0}
            for status in (200, 409):
                assert native('/api/notes', status, 'POST', note) == remix(
                    '/api/notes', status, 'POST', note
                )
                record = compare(native, remix, params)['record']
                assert record['body'] == note['body'] and record['version'] == 1

        # Reopen after correcting observations on disk. Exercise both signs of
        # an exact half-tenth, the wet-day threshold and a cancelling pair.
        for path in paths:
            with closing(sqlite3.connect(path)) as db, db:
                db.executemany(
                    'UPDATE weather SET low=?,high=?,rain=? WHERE day=?',
                    [
                        (-3, -1.25, 0.99, str(START)),
                        (-1, 1.25, 1.0, str(START + timedelta(days=1))),
                        (0, 25.25, 1.25, '2024-02-29'),
                        (-5, -1.35, 1.01, str(END)),
                    ],
                )
        with pair(binary, node, *paths) as (native, remix):
            for params in cases:
                compare(native, remix, params)
            params = f'from={START}&to={START + timedelta(days=1)}&day={START}'
            page = compare(native, remix, params)
            assert page['history']['wet'] == 1 and page['history']['avgHigh'] == 0
            assert page['record']['version'] == 1
            note['version'] = 1
            assert native('/api/notes', 200, 'DELETE', note) == remix(
                '/api/notes', 200, 'DELETE', note
            )
            assert compare(native, remix, params)['record']['body'] == ''
            concurrent_windows(native, remix)
            print('Matched 32 concurrent windows and an invalid query with saves, stale edits, deletions and live readbacks.')
            live_journal(native, remix, paths)
    print('Matched live edits, trigger rollback on stale and ignored writes, and recreation. Kept the original archive across a path replacement.')
    print(f'Matched {2 * len(cases) + 4} JSON models and HTML main elements across two archive opens')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, default=BLOOD / 'bin/weather')
    check(parser.parse_args().binary.resolve(strict=True))
