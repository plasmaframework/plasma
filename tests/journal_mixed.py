"""Check committed rows and recovery while HTTP readers race one writer."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch

from observations import seed
from server import ROOT, serve
from weather import client


def check(binary):
    for policy in ('1', 'independent'):
        race(binary, policy)


def race(binary, policy):
    day = '2024-02-29'
    endpoint = '/api/notes?day=' + day
    readers = 15
    rounds = 32
    with TemporaryDirectory(prefix='cirrus-committed-') as tmp:
        path = Path(tmp) / 'journal.sqlite'
        seed(path)
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript("""
                CREATE TRIGGER decorate AFTER UPDATE ON notes WHEN NEW.body LIKE 'edit %' BEGIN
                    UPDATE weather SET rain=NEW.version+0.25 WHERE day=NEW.day;
                    UPDATE notes SET body='saved ' || NEW.body, version=NEW.version+1 WHERE day=NEW.day;
                END;
                CREATE TRIGGER fail_read AFTER UPDATE ON notes WHEN NEW.body='bad' BEGIN
                    UPDATE weather SET rain=999 WHERE day=NEW.day;
                    UPDATE notes SET body=X'FF' WHERE day=NEW.day;
                END;
            """)
        with (
            patch.dict(os.environ, WEATHER_MIXED_READS=policy),
            serve(ROOT, binary, database=path, check_exit=True) as origin,
            ThreadPoolExecutor(readers + 1) as pool,
        ):
            request = client(origin)
            current = request('/api/notes', 200, 'POST', dict(day=day, version=0, body='first'))
            assert current['version'] == 1 and request(endpoint) == current
            for index in range(rounds):
                if index == rounds // 2:
                    with closing(sqlite3.connect(path)) as peer, peer:
                        peer.execute("UPDATE notes SET body='outside',version=61 WHERE day=?", (day,))
                        peer.execute("UPDATE weather SET rain=64.25 WHERE day=?", (day,))
                    current.update(body='outside', version=61, rain=64.25)
                    assert request(endpoint) == current
                bad = index % 8 == 5
                version = current['version']
                text = 'bad' if bad else f'edit {index} in 東京'
                expected = current if bad else dict(current, body='saved ' + text, version=version + 2,
                                                     rain=version + 1.25)
                gate = Barrier(readers + 1, timeout=10)

                def run(lane):
                    gate.wait()
                    if lane:
                        return request(endpoint)
                    return request('/api/notes', 500 if bad else 200, 'POST',
                                   dict(day=day, body=text, version=version))

                reply, *snapshots = pool.map(run, range(readers + 1))
                if bad:
                    assert reply['error'] == 'Cannot save the note'
                else:
                    assert reply == expected, (reply, expected)
                for row in snapshots:
                    assert row in (current, expected), (row, current, expected)
                assert request(endpoint) == expected
                current = expected
        with closing(sqlite3.connect(path)) as db:
            assert db.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchall() == [(0, 0, 0)]
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        with serve(ROOT, binary, database=path, check_exit=True) as restarted:
            assert client(restarted)(endpoint) == current
        print(f'{policy} · {readers * rounds} interleaved reads, {rounds} writes including 4 trigger failures, '
              'an external commit, checkpoint and restart passed.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, default=ROOT / 'bin/weather')
    check(parser.parse_args().binary.resolve(strict=True))
