"""Check journal overload, blocked and disconnected writes, readback and recovery."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from datetime import timedelta
from http.client import HTTPConnection
import json
from pathlib import Path
from select import select
import socket
import sqlite3
from tempfile import TemporaryDirectory
from threading import Barrier
from urllib.parse import urlsplit

from observations import START, seed
from responses import verify_note
from server import HOST, ROOT, reset_on_close, serve
from weather import client, competing_writers


def blocked_writes(binary):
    with TemporaryDirectory(prefix='cirrus-open-commit-') as tmp:
        path = Path(tmp) / 'journal.sqlite'
        seed(path)
        root = ROOT
        with serve(root, binary, database=path, check_exit=True) as origin:
            port = urlsplit(origin).port
            fetch = client(origin)
            assert fetch(f'/api/notes?day={START}')['version'] == 0
            with closing(sqlite3.connect(path)) as writer, ExitStack() as stack:
                writer.execute('BEGIN IMMEDIATE')
                posted = {}
                for index in range(33):
                    connection = stack.enter_context(closing(HTTPConnection(HOST, port, timeout=8)))
                    day = str(START + timedelta(days=index))
                    body = f'Public writer {index} ☁'
                    payload = json.dumps(dict(day=day, body=body, version=0))
                    connection.request('POST', '/api/notes', payload, {'Content-Type': 'application/json'})
                    posted[connection.sock] = (connection, day, body)

                # The worker limit counts active, queued and uncollected edits.
                # An overload reply establishes that all 32 slots were occupied.
                ready, _, _ = select(list(posted), [], [], 3)
                assert len(ready) == 1, len(ready)
                refused, _, _ = posted.pop(ready[0])
                with refused.getresponse() as response:
                    assert response.status == 503 and response.getheader('Retry-After') == '1'
                    response.read()

                active = list(posted.values())
                cancelled = {active[i][1] for i in (0, 1, 7, 22)}
                for connection, day, _ in active:
                    if day in cancelled:
                        reset_on_close(connection.sock)
                        connection.close()
                # A complete request followed by FIN still needs its full reply.
                active[3][0].sock.shutdown(socket.SHUT_WR)
                # A prepared asset still progresses while every worker is busy.
                assert fetch('/weather.css', raw=True) == (root / 'public/weather.css').read_bytes()
                changed = active[2][1]
                writer.execute("INSERT INTO notes VALUES(?, 'elsewhere', 7)", [changed])
                writer.commit()
                expected = {changed: ('elsewhere', 7)}
                for connection, day, body in active:
                    if day in cancelled:
                        continue
                    with connection.getresponse() as response:
                        value = json.loads(response.read())
                        if day == changed:
                            assert response.status == 409 and value.get('error'), value
                        else:
                            assert response.status == 200, (day, response.status, value)
                            assert (value['day'], value['body'], value['version']) == (day, body, 1)
                            expected[day] = (body, 1)
                actual = {day: (body, version) for day, body, version in writer.execute('SELECT * FROM notes')}
                assert actual == expected, (actual.keys() - expected.keys(), expected.keys() - actual.keys())
                for day in cancelled:
                    assert fetch('/api/notes?day=' + day)['version'] == 0
            verify_note(port)
            competing_writers(origin)
        with closing(sqlite3.connect(path)) as db:
            assert db.execute('PRAGMA journal_mode').fetchone() == ('wal',)
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        with serve(root, binary, database=path, check_exit=True) as origin:
            fetch = client(origin)
            for day, (body, version) in expected.items():
                saved = fetch('/api/notes?day=' + day)
                assert (saved['body'], saved['version']) == (body, version)
        print('32 waiting requests, one refusal, four disconnects, external edit, conflicts and committed readbacks passed.')


def cancelled_group(binary):
    with TemporaryDirectory(prefix='cirrus-stopped-edits-') as tmp:
        path = Path(tmp) / 'blocked.sqlite'
        seed(path)
        with closing(sqlite3.connect(path)) as writer, ExitStack() as pending:
            # Keep a competing writer and the queued clients open until after
            # the server has joined its workers. No client can complete early.
            with serve(ROOT, binary, database=path, check_exit=True) as origin:
                port = urlsplit(origin).port
                writer.execute('BEGIN IMMEDIATE')
                waiting = {}
                for index in range(33):
                    conn = pending.enter_context(closing(HTTPConnection(HOST, port, timeout=12)))
                    day = str(START + timedelta(days=index))
                    data = json.dumps(dict(day=day, body='waiting', version=0))
                    conn.request('POST', '/api/notes', data, {'Content-Type': 'application/json'})
                    waiting[conn.sock] = conn
                ready, _, _ = select(list(waiting), [], [], 3)
                assert len(ready) == 1, len(ready)
                with waiting.pop(ready[0]).getresponse() as refusal:
                    assert refusal.status == 503 and refusal.getheader('Retry-After') == '1'
                    refusal.read()
                assert len(waiting) == 32
                assert client(origin)('/weather.css', raw=True) == (ROOT / 'public/weather.css').read_bytes()
            assert writer.execute('SELECT count(*) FROM notes').fetchone() == (0,)
            writer.rollback()
        with closing(sqlite3.connect(path)) as db:
            db.execute('BEGIN IMMEDIATE')
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert db.execute('SELECT count(*) FROM notes').fetchone() == (0,)
            db.commit()
        print('SIGTERM joined all 32 blocked writers and left the journal unchanged and writable.')


def concurrent_writes(binary):
    with TemporaryDirectory(prefix='cirrus-parallel-edits-') as tmp:
        db = Path(tmp) / 'fresh.sqlite'
        seed(db)
        with closing(sqlite3.connect(db)) as con, con:
            con.executescript("""
                CREATE TRIGGER revise AFTER UPDATE ON notes WHEN NEW.body LIKE 'wave %' BEGIN
                    UPDATE notes SET body='adjusted ' || NEW.body,version=NEW.version+1 WHERE day=NEW.day;
                END;
                CREATE TRIGGER reject AFTER UPDATE ON notes WHEN NEW.body='corrupt' BEGIN
                    UPDATE notes SET body=X'FF' WHERE day=NEW.day;
                END;
            """)
        with serve(ROOT, binary, database=db, check_exit=True) as url, ThreadPoolExecutor(16) as pool:
            request = client(url)
            gate = Barrier(16, timeout=8)

            def lane(index):
                day = str(START + timedelta(days=index))
                path = '/api/notes?day=' + day
                record = request(path)
                for turn in range(9):
                    version = record['version']
                    bad = turn == 5
                    text = 'corrupt' if bad else f'wave {turn} in lane {index} · ☂'
                    body = dict(day=day, version=version, body=text)
                    gate.wait()
                    saved = request('/api/notes', 500 if bad else 200, 'POST', body)
                    if bad:
                        assert saved['error'] == 'Cannot save the note'
                    else:
                        record.update(body='adjusted ' + text if version else text,
                                      version=version + (2 if version else 1))
                        assert saved == record, (index, turn, saved, record)
                        assert request('/api/notes', 409, 'POST', body)['error']
                    assert request(path) == record, (index, turn)
                return record

            rows = list(pool.map(lane, range(16)))
        with closing(sqlite3.connect(db)) as con:
            actual = con.execute('SELECT day,body,version FROM notes ORDER BY day').fetchall()
            assert actual == [(r['day'], r['body'], r['version']) for r in rows]
            assert con.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert con.execute('PRAGMA foreign_key_check').fetchall() == []
        print('16 clients across 9 waves each passed ordered readback, 128 stale edits, 16 failed readbacks, recovery and integrity checks.')


def deferred_commit(binary):
    """The row is valid at readback. Only the outermost COMMIT can fail."""
    with TemporaryDirectory(prefix='cirrus-deferred-') as tmp:
        path = Path(tmp) / 'journal.sqlite'
        seed(path)
        with closing(sqlite3.connect(path)) as db:
            db.executescript("""
                PRAGMA foreign_keys=ON;
                CREATE TABLE parents(day TEXT PRIMARY KEY);
                CREATE TABLE receipts(day TEXT PRIMARY KEY
                    REFERENCES parents(day) DEFERRABLE INITIALLY DEFERRED);
                CREATE TRIGGER track AFTER INSERT ON notes BEGIN
                    UPDATE notes SET body='stored ' || NEW.body, version=7 WHERE day=NEW.day;
                    INSERT INTO receipts(day) VALUES(NEW.day);
                END;
            """)
            with serve(ROOT, binary, database=path, check_exit=True) as url:
                fetch = client(url)
                headers = {'Content-Type': 'application/json'}
                # Both the short edit and the large fallback must withhold
                # the trigger's new row if the deferred check fails.
                for i, text in enumerate(('first', '☀' * 400)):
                    day = str(START + timedelta(days=i))
                    lookup = '/api/notes?day=' + day
                    original = fetch(lookup)
                    payload = json.dumps(dict(day=day, version=0, body=text), ensure_ascii=False).encode()
                    assert (len(payload) > 512) == bool(i)
                    with closing(HTTPConnection(HOST, urlsplit(url).port, timeout=8)) as conn:
                        conn.connect()
                        sock = conn.sock
                        for expected in (500, 200, 409):
                            conn.request('POST', '/api/notes', payload, headers)
                            with conn.getresponse() as response:
                                result = json.loads(response.read())
                                assert response.status == expected, (expected, response.status, result)
                                assert conn.sock is sock and response.getheader('Cache-Control') == 'no-store'
                            if expected == 500:
                                assert result == {'error': 'Cannot save the note'}
                                assert fetch(lookup) == original
                                assert db.execute('SELECT * FROM receipts WHERE day=?', [day]).fetchall() == []
                                db.execute('INSERT INTO parents VALUES(?)', [day])
                                db.commit()
                            elif expected == 200:
                                assert result == dict(original, body='stored ' + text, version=7)
                            else:
                                assert result['error'] and fetch(lookup) == dict(original, body='stored ' + text, version=7)
            assert db.execute('SELECT count(*) FROM receipts').fetchone() == (2,)
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert db.execute('PRAGMA foreign_key_check').fetchall() == []
    print('Both edit paths withheld a failed commit and recovered on the same connection.')


def competing_paths(binary):
    """Short, large and frame writes all have to honour one database version."""
    with TemporaryDirectory(prefix='cirrus-revision-order-') as tmp:
        path = Path(tmp) / 'journal.sqlite'
        seed(path)
        day = '2011-05-21'
        with serve(ROOT, binary, database=path, check_exit=True) as origin, ThreadPoolExecutor(3) as pool:
            port = urlsplit(origin).port
            request = client(origin)
            saved = request('/api/notes?day=' + day)
            assert saved['version'] == 0
            gate = Barrier(3, timeout=8)

            def write(text, version, frame):
                payload = json.dumps(dict(day=day, body=text, version=version), ensure_ascii=False).encode()
                fields = {'Content-Type': 'application/json'}
                if frame:
                    fields['X-Plasma-Frame'] = 'true'
                assert (len(payload) > 512) == (len(text) == 500)
                with closing(HTTPConnection(HOST, port, timeout=8)) as conn:
                    conn.connect()
                    gate.wait()
                    conn.request('POST', '/api/notes', payload, fields)
                    with conn.getresponse() as response:
                        assert response.getheader('Cache-Control') == 'no-store'
                        assert response.status in (200, 409)
                        return text, response.status, json.loads(response.read())

            for version in range(12):
                changes = [(f'plain {version}', False), ('雪' * 497 + f'{version:03d}', False),
                           (f'frame {version}', True)]
                jobs = [pool.submit(write, text, version, frame) for text, frame in changes]
                replies = [job.result() for job in jobs]
                assert sorted(code for _, code, _ in replies) == [200, 409, 409], replies
                for text, code, value in replies:
                    if code == 409:
                        assert value == {'error': 'This note has changed. Reload the day before saving.'}
                    else:
                        saved = dict(saved, version=version + 1, body=text)
                        assert value == saved
                assert request('/api/notes?day=' + day) == saved
        with closing(sqlite3.connect(path)) as con:
            assert con.execute('SELECT day,body,version FROM notes').fetchall() == [(day, saved['body'], 12)]
            assert con.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert con.execute('PRAGMA foreign_key_check').fetchall() == []
    print('12 competing short, large and frame writes produced exactly one winner per version.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, default=ROOT / 'bin/weather')
    target = parser.parse_args().binary.resolve(strict=True)
    blocked_writes(target)
    concurrent_writes(target)
    deferred_commit(target)
    competing_paths(target)
    cancelled_group(target)
