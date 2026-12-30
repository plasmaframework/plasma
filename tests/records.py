"""Check native SQLite table hooks and write results against real Remix queries."""
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

from differential import PARITY, generated
from typed_values import same_json


def corpus():
    requests = []
    key = 0
    def add(kind, stop='', returning='all', touch=True, rollback=False):
        requests.append(dict(kind=kind, key=key, stop=stop, returning=returning,
                             touch=touch, rollback=rollback))
    for selection in ['all', 'title', 'none']:
        for touch in [True, False]:
            key += 10
            for name in ['insert', 'read', 'insert', 'update', 'upsert', 'merge', 'read',
                         'ignore', 'delete', 'delete', 'many', 'page', 'read', 'empty']:
                add(name, touch=touch, returning=selection)
            key += 10
            for name in ['missing', 'reject', 'default', 'update', 'delete']:
                add(name, touch=touch, returning=selection)
    for rollback in [True, False]:
        for kind in ['insert', 'many', 'update', 'merge', 'delete', 'page']:
            for stage in (['deleting', 'deleted', 'read'] if kind in ('delete', 'page')
                          else ['before', 'validate', 'read', 'written']):
                key += 10
                if kind in ('update', 'merge', 'delete', 'page'):
                    add('insert')
                add(kind, stage, rollback=rollback)
    return requests


def execute(command, cases, native=False):
    with TemporaryDirectory(prefix='plasma-record-hooks-') as tmp:
        work = Path(tmp)
        (work / '.plasma-records').touch()
        path = work / 'fixture.sqlite'
        with closing(sqlite3.connect(path)) as db:
            db.execute('CREATE TABLE cards(id INTEGER PRIMARY KEY, title TEXT, created_at TEXT, updated_at TEXT)')
        data = json.dumps(cases)
        raw = subprocess.check_output([*command, data] if native else command, cwd=work,
                                      input=None if native else data.encode(), timeout=60,
                                      env=dict(os.environ, PATH='') if native else None)
        with closing(sqlite3.connect(path)) as db:
            assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
            rows = db.execute('SELECT * FROM cards ORDER BY id').fetchall()
    return json.loads(raw), rows


def reference(cases):
    return execute(['node', PARITY / 'blood-records.mjs'], cases)


def check(app):
    cases = corpus()
    expected, before = reference(cases)
    actual, after = execute([app / 'bin/app'], cases, True)
    for i, (q, a, b) in enumerate(zip(cases, actual, expected, strict=True)):
        assert same_json(a, b), (i, q, a, b)
    assert before == after
    assert len(cases) == 186
    print(f'{len(cases)} hook and terminal comparisons with SQL readback after every operation and an independent final snapshot.')


if __name__ == '__main__':
    with generated('records', ['sqlite/records.blood', 'sqlite/records_tests.blood'], flags=['--sqlite'], guides=[('RECORDS.md', 1)]) as app:
        check(app)
