"""Exercise contended journal reads against a disposable database on loopback."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing, contextmanager
from datetime import timedelta
from http.client import HTTPConnection
import json
from pathlib import Path
from select import select
import sqlite3
from tempfile import TemporaryDirectory
from threading import Barrier
from urllib.parse import urlsplit

from history_windows import START, client, seed
from server import HOST, ROOT, reset_on_close, serve


def date(index):
    return str(START + timedelta(days=index))


def generation(writer, fetch, version, pool):
    days = [date(i * 431) for i in range(16)]
    expected = {}
    with writer:
        for index, day in enumerate(days):
            case = (version + index) % 7
            body = {0: None, 1: '', 2: b'\xff'}.get(case, f"change {version}, row {index} · ☂")
            writer.execute("DELETE FROM notes WHERE day=?", [day])
            if body is not None:
                writer.execute("INSERT INTO notes VALUES(?,?,?)", [day, body, version])
            writer.execute("UPDATE weather SET rain=? WHERE day=?", [version + index / 4, day])
            low, high = writer.execute("SELECT low,high FROM weather WHERE day=?", [day]).fetchone()
            expected[day] = None if case == 2 else dict(
                day=day, low=low, high=high, rain=version + index / 4,
                body=body or '', version=version if body else 0,
            )
    barrier = Barrier(len(days), timeout=8)

    def run(day):
        barrier.wait()
        expected_row = expected[day]
        actual = fetch('/api/notes?day=' + day, 500 if expected_row is None else 200)
        if expected_row is None:
            assert actual['error'] == 'Cannot read the note', actual
        else:
            assert actual == expected_row, (actual, expected_row)

    list(pool.map(run, days))


@contextmanager
def saturated(writer, url, fetch):
    port = urlsplit(url).port
    with ExitStack() as stack, writer:
        writer.execute("BEGIN IMMEDIATE")
        writer_day = date(5000)
        posting = stack.enter_context(closing(HTTPConnection(HOST, port, timeout=8)))
        posting.request('POST', '/api/notes', json.dumps(dict(day=writer_day, body='writer', version=0)),
                        {'Content-Type': 'application/json'})

        pending = {}
        # Any reads that finished before the POST reached SQLite are valid.
        # Replace them until the service confirms that all 32 slots are busy.
        for index in range(64):
            day = date(5001 + index)
            reader = stack.enter_context(closing(HTTPConnection(HOST, port, timeout=8)))
            reader.request("GET", '/api/notes?day=' + day)
            pending[reader.sock] = reader, day
            if len(pending) < 32:
                continue
            ready, _, _ = select(list(pending), [], [], 3)
            assert ready
            done, finished_day = pending.pop(ready[0])
            with done.getresponse() as response:
                data = response.read()
                if response.status == 503:
                    assert response.getheader('Retry-After') == '1'
                    break
                assert response.status == 200 and json.loads(data)['day'] == finished_day
        else:
            raise AssertionError('Did not reach the worker limit')
        assert len(pending) == 31
        active = list(pending.values())
        # Checked failures obey the same in-flight bound as accepted reads.
        assert fetch('/api/notes?day=2023-02-29', 503) == 'Service Unavailable'
        for index in (0, 2, 9, 23):
            reset_on_close(active[index][0].sock)
            active[index][0].close()
        assert fetch('/weather.css', raw=True) == (ROOT / 'public/weather.css').read_bytes()
        yield posting, active


def finish_queued(writer, url, fetch):
    with saturated(writer, url, fetch) as (posting, active):
        for _, day in active:
            writer.execute("INSERT INTO notes VALUES(?, ?, 16)", [day, 'external ' + day])
        writer.commit()
        with posting.getresponse() as response:
            assert response.status == 200 and json.loads(response.read())['body'] == 'writer'
        for reader, day in active:
            if reader.sock is None:
                continue
            with reader.getresponse() as response:
                row = json.loads(response.read())
                assert response.status == 200 and (row['day'], row['body'], row['version']) == (
                    day, 'external ' + day, 16), row
    assert fetch('/api/notes?day=2023-02-29', 400)['error'] == 'Invalid date'
    print('A blocked POST, 31 reads, two refusals, four disconnects, prepared assets and validation passed.')


def check(binary):
    with TemporaryDirectory(prefix='cirrus-group-read-') as tmp:
        path = Path(tmp) / 'journal.sqlite'
        seed(path)
        with serve(ROOT, binary, database=path, check_exit=True) as url, closing(sqlite3.connect(path)) as writer:
            fetch = client(url)
            assert fetch('/api/notes?day=' + date(0))['version'] == 0
            finish_queued(writer, url, fetch)
            with ThreadPoolExecutor(16) as pool:
                for turn in range(1, 11):
                    generation(writer, fetch, turn, pool)
            with writer:
                writer.execute('DELETE FROM weather WHERE day=?', [date(72)])
            assert fetch('/api/notes?day=' + date(72), 500)['error'] == 'Cannot read the note'
            assert fetch('/api/notes?day=' + date(73))['version'] == 0
            assert writer.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert writer.execute('PRAGMA foreign_key_check').fetchall() == []
        print('160 concurrent reads across ten WAL commits, malformed rows, tombstones, external edits and missing weather passed.')
        drain = Path(tmp) / 'drain.sqlite'
        seed(drain)
        with closing(sqlite3.connect(drain)) as writer, ExitStack() as holding:
            # Keep the external writer and queued clients alive through SIGTERM.
            # Check that the busy timeout lets all outstanding requests drain.
            with serve(ROOT, binary, database=drain, check_exit=True) as url:
                holding.enter_context(saturated(writer, url, client(url)))
            assert writer.execute('SELECT count(*) FROM notes').fetchone() == (0,)
        with closing(sqlite3.connect(drain)) as db:
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert db.execute('SELECT count(*) FROM notes').fetchone() == (0,)
        print('SIGTERM joined queued and blocked requests with no writes or stale locks.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, default=ROOT / 'bin/weather')
    check(parser.parse_args().binary.resolve(strict=True))
