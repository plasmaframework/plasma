"""Compare a portable --sqlite project's primary-key reader with Remix 3.5.0."""
from contextlib import closing
from itertools import groupby
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

from typed_values import check_rows, same_json

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-lookup.mjs'
CREATE = """
CREATE TABLE entries(id INTEGER PRIMARY KEY, tag TEXT, body TEXT);
INSERT INTO entries VALUES(0,'shared',NULL),(1,'shared','one'),(2,'shared','two');
CREATE TABLE notes(day TEXT PRIMARY KEY, body TEXT, revision INTEGER);
INSERT INTO notes VALUES('2026-07-18','晴',1),(NULL,'undated',0),('O''Neil','escape',9);
CREATE TABLE shared(day TEXT, space TEXT, body TEXT, PRIMARY KEY(space, day)) WITHOUT ROWID;
INSERT INTO shared VALUES('Sat','West','sun'),('Sat','East','rain'),('Sun','East','wind');
CREATE TABLE "in""box"("group key" TEXT PRIMARY KEY, count INTEGER);
INSERT INTO "in""box" VALUES('team',7);
CREATE TABLE scratch(name TEXT);
INSERT INTO scratch VALUES('unkeyed');
CREATE TABLE blobs(token BLOB PRIMARY KEY, label TEXT);
INSERT INTO blobs VALUES(x'00ff','binary'),(x'','empty');
"""
UPDATE = """
UPDATE entries SET body='revised' WHERE id=2;
UPDATE shared SET body='storm' WHERE space='East' AND day='Sat';
DELETE FROM notes WHERE day='2026-07-18';
"""

BINARY = dict(token=b'\x00\xff', label='binary')

# A key object uses the table declaration's field order. An extra field
# cannot replace a missing key or narrow a complete primary-key match.
CASES = [
    ('entries', 0, dict(id=0, tag='shared', body=None)),
    ('entries', 1, dict(id=1, tag='shared', body='one')),
    ('entries', dict(id=2, tag='different'), dict(id=2, tag='shared', body='two')),
    ('entries', 99, None),
    ('entries', None, None),
    ('entries', dict(ID=1), 'missing'),
    ('entries', dict(tag='shared'), 'missing'),
    ('notes', '2026-07-18', dict(day='2026-07-18', body='晴', revision=1)),
    ('notes', "O'Neil", dict(day="O'Neil", body='escape', revision=9)),
    ('notes', '2026-01-01', None),
    ('notes', None, None),
    ('notes', dict(day=None), dict(day=None, body='undated', revision=0)),
    ('notes', dict(day='2026-07-18'), dict(day='2026-07-18', body='晴', revision=1)),
    ('shared', dict(day='Sat', space='East'), dict(day='Sat', space='East', body='rain')),
    ('shared', dict(space='West', day='Sat'), dict(day='Sat', space='West', body='sun')),
    ('shared', dict(space='East', day='Sun', body='ignored'), dict(day='Sun', space='East', body='wind')),
    ('shared', dict(space='West', day='Sun'), None),
    ('shared', dict(space='East', day=None), None),
    ('shared', None, None),
    ('shared', 'Sat', 'composite'),
    ('shared', dict(day='Sat'), 'missing'),
    ('shared', dict(space='East'), 'missing'),
    ('shared', {}, 'missing'),
    ('in"box', {'group key': 'team'}, {'group key': 'team', 'count': 7}),
    ('scratch', 'unkeyed', 'unkeyed'),
    ('blobs', dict(token=BINARY['token']), BINARY),
    ('blobs', dict(token=b''), dict(token=b'', label='empty')),
    ('blobs', dict(token=b'\x00'), None),
]
# Scalar bytes are a SQLite value in Plasma. The locked driver reads a
# Uint8Array as a key object, so it requires a property called "token".
# Keep both a hit and a miss separate from the matching cases.
DIFFERENCES = [
    ('blobs', BINARY['token'], BINARY, 'missing'),
    ('blobs', b'\x00', None, 'missing'),
]
REOPEN = [
    ('entries', 1, dict(id=1, tag='shared', body='one')),
    ('entries', 2, dict(id=2, tag='shared', body='revised')),
    ('shared', dict(space='East', day='Sat'), dict(day='Sat', space='East', body='storm')),
    ('shared', dict(space='West', day='Sat'), dict(day='Sat', space='West', body='sun')),
    ('notes', '2026-07-18', None),
]


def field(name, value):
    return dict(name=name, text=value if isinstance(value, str) else None,
                number=value if isinstance(value, int) else None,
                blob=list(value) if isinstance(value, bytes) else None)


def cases(corpus):
    for name, items in groupby(corpus, key=lambda item: item[0]):
        probes = []
        for _, key, _ in items:
            named = isinstance(key, dict)
            fields = [field(k, v) for k, v in key.items()] if named else [field('', key)]
            probes.append(dict(named=named, fields=fields))
        yield dict(name=name, probes=probes)


def check(answer, corpus):
    patterns = {'unkeyed': 'explicit primaryKey|no declared primary key',
                'composite': 'Composite primary keys require', 'missing': 'Missing key'}
    for (name, key, result), response in zip(corpus, answer, strict=True):
        if isinstance(result, str):
            assert response['row'] is None and re.search(patterns[result], response['error']), (name, key, response)
        else:
            expected = None if result is None else [field(k, v) for k, v in result.items()]
            assert same_json(response, dict(row=expected, error=None)), (name, key, response, expected)


def compare(root, binary):
    (root / '.lookup-test').touch()
    path = root / 'fixture.sqlite'
    for script, corpus, differences in [(CREATE, CASES, DIFFERENCES), (UPDATE, REOPEN, [])]:
        with closing(sqlite3.connect(path)) as db:
            db.executescript(script)
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
        before = path.read_bytes()
        native = corpus + [(name, key, row) for name, key, row, _ in differences]
        reference = corpus + [(name, key, error) for name, key, _, error in differences]
        data = json.dumps(list(cases(native)))
        for command, env, expected in [(['node', ORACLE], None, reference),
                                       ([binary, '--remix35'], dict(os.environ, PATH=''), reference),
                                       ([binary], dict(os.environ, PATH=''), native)]:
            output = subprocess.check_output([*command, data], cwd=root, timeout=30, env=env)
            assert path.read_bytes() == before, command
            check_rows(check, json.loads(output), expected)
    outcomes = [value for _, _, value in CASES + REOPEN]
    assert len(outcomes) == 33 and outcomes.count(None) == 9
    assert sum(isinstance(value, str) for value in outcomes) == 7
    assert len(DIFFERENCES) == 2
    print('33 primary-key cases matched including 9 missing rows and 7 refused lookups.')
    print('35 Remix-mode cases matched, including scalar blob rejections. Both guarded alternatives passed.')


def build(root):
    subprocess.run([CLI, 'new', 'journal', '--sqlite'], cwd=root, check=True)
    app = root / 'journal'
    assert (app / 'sqlite/lookup.blood').read_bytes() == (ROOT / 'sqlite/lookup.blood').read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'LOOKUP.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/lookup.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-lookup-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
