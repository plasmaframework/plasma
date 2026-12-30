"""Check a generated SQLite app and the locked Remix batch writer against independent SQL."""
from contextlib import closing
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

from key_writes import CREATE, KEYS, PATTERNS, ORACLE as KEY_ORACLE, field, quote, snapshot
from typed_values import check_rows, same_json

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = KEY_ORACLE.with_name('blood-create-many.mjs')


@dataclass(frozen=True)
class Batch:
    name: str
    rows: list[dict]
    error: str = ''


# These batches share state. Each operation starts a different client process.
CASES = [
    Batch('parcels', []),
    Batch('parcels', [{}], 'implicit'),
    Batch('parcels', [{}, {}], 'implicit'),
    Batch('parcels', [dict(label='one')]),
    Batch('parcels', [dict(id=-2), dict(id=None), dict(id=0)]),
    Batch('parcels', [dict(label='a'), dict(weight=-2.75, label='b'), {}]),
    Batch('parcels', [dict(token=b'\xff\x00'), dict(token=b''), dict(token=None)]),
    Batch('parcels', [{}, dict(label="雪 and O'Neil"), dict(weight=0.25, token=b'\x00')]),
    Batch('parcels', [dict(id=70, token=b'x'), dict(token=None, id=60)]),
    Batch('parcels', [dict(label='before'), dict(Label='wrong case')], 'unknown_insert'),
    Batch('parcels', [dict(label='before'), {'bad ? "': 'quoted'}], 'unknown_insert'),
    Batch('parcels', [dict(id=71), dict(id=60)], 'constraint'),
    Batch('parcels', [dict(id=71), dict(id=72)]),
    Batch('cards', [dict(title='Three'), dict(title='Four')]),
    Batch('cards', [dict(title='Five'), dict(title='Five')], 'constraint'),
    Batch('cards', [dict(title='Five'), dict(title='One')], 'constraint'),
    Batch('cards', [dict(title='Five'), dict(note='missing title')], 'required'),
    Batch('cards', [dict(title='Five'), dict(title=None)], 'required'),
    Batch('cards', [dict(title='Five'), dict(title='Six', rank=-1)], 'constraint'),
    Batch('cards', [dict(title='Five', rank=0), dict(token=b'\x01', rank=1, title='Six')]),
    Batch('cards', [dict(title="?', (0, NULL) --"), dict(title='一', note='')]),
    Batch('diary', [dict(day='Fri', room='East'), dict(room='West', body='晴', day='Fri')]),
    Batch('diary', [dict(room='South', day='Fri'), dict(day='Fri', room='East')], 'constraint'),
    Batch('diary', [dict(day='Thu', room='North'), dict(room='South')], 'required'),
    Batch('diary', [dict(room='South', day='Fri'), dict(day='Thu', room='North')]),
    Batch('inbox', [dict(address='ice'), dict(address='Ice')], 'constraint'),
    Batch('inbox', [dict(address='ice'), dict(address='nEwS')], 'constraint'),
    Batch('inbox', [dict(label='zero', address=''), dict(address='ice')]),
    Batch('in"box', [{'last"slot': 8, 'group key': 'east'}, {'group key': 'south', 'last"slot': 0}]),
    Batch('packets', [dict(hash=b'a'), dict(hash=b'')], 'constraint'),
    Batch('packets', [dict(hash=b'a'), dict(hash=b'\x00', title='?')]),
    Batch('jobs', [dict(id=2, owner=1), dict(id=3, owner=99)], 'constraint'),
    Batch('jobs', [dict(owner=1, id=2), dict(id=3, owner=2)]),
    Batch('events', [dict(id=4, status='moved'), dict(status='closed', id=5), dict(id=6, status='ready')]),
    Batch('events', [dict(id=7), dict(id=104)], 'constraint'),
    Batch('events', [dict(id=4), dict(id=5), dict(id=7)]),
]

# Independent files. Each operation succeeds in the reference and rolls
# back in Plasma. Check every stored row, including a trigger's log entry.
DIFFERENCES = [
    Batch('scratch', [dict(id=1, label='one'), dict(id=2)], 'unkeyed'),
    Batch('inbox', [dict(address='new'), dict(address=None)], 'null_result'),
    Batch('inbox', [dict(address='new'), dict(label='no address')], 'null_result'),
    Batch('events', [dict(status='ready'), dict(status='skip'), dict(status='later')], 'short'),
    Batch('events', [dict(status='ready'), dict(status='log and skip')], 'short'),
    Batch('events', [dict(status='skip'), dict(status='skip')], 'short'),
]
ERRORS = {
    'remix': {**PATTERNS['remix'], 'implicit': r'insertMany\(\) requires at least one explicit value across the batch'},
    'plasma': {
        **PATTERNS['plasma'],
        'implicit': 'Batch insert requires at least one explicit field',
        'short': 'Expected one returned row per insert',
    },
}


def model(db, batch, error):
    result = dict(rows=None, error=None)
    if error in ('implicit', 'unknown_insert', 'unkeyed'):
        return result
    if not batch.rows:
        return dict(rows=[], error=None)
    # Use schema order here, independent of both clients' encounter order.
    table = quote(batch.name)
    available = [row[1] for row in db.execute(f'PRAGMA table_info({table})')]
    names = [name for name in available if any(name in row for row in batch.rows)]
    assert names and all(row.keys() <= set(names) for row in batch.rows)
    columns = ', '.join(map(quote, names))
    slots = '(' + ', '.join('?' for _ in names) + ')'
    values = ', '.join(slots for _ in batch.rows)
    params = [row.get(name) for row in batch.rows for name in names]
    try:
        with db:
            cur = db.execute(f'INSERT INTO {table} ({columns}) VALUES {values} RETURNING *', params)
            rows = cur.fetchall()
            labels = [item[0] for item in cur.description]
            if error == 'short':
                assert len(rows) < len(batch.rows)
                db.rollback()
                return result
            if error == 'null_result':
                assert any(row[labels.index(key)] is None for key in KEYS[batch.name] for row in rows)
                db.rollback()
                return result
            result['rows'] = [[field(k, v) for k, v in zip(labels, row, strict=True)] for row in rows]
    except sqlite3.IntegrityError:
        assert error in ('constraint', 'required'), batch
        return dict(rows=None, error=None)
    assert not error, batch
    return result


def check(actual, expected, peer, error):
    if error:
        assert isinstance(actual['error'], str) and re.fullmatch(ERRORS[peer][error], actual['error']), (error, actual)
        expected = dict(expected, error=actual['error'])
    assert same_json(actual, expected), (actual, expected)


def series(root, peer, command, batches, different=False):
    root.mkdir()
    (root / '.create-many-test').touch()
    path = root / 'fixture.sqlite'
    with closing(sqlite3.connect(path)) as fixture:
        fixture.executescript(CREATE)
    with closing(sqlite3.connect(':memory:')) as direct:
        direct.executescript(CREATE)
        for batch in batches:
            error = '' if different and (peer == 'remix' or '--remix35' in command) else batch.error
            expected = model(direct, batch, error)
            rows = [[field(k, v) for k, v in row.items()] for row in batch.rows]
            data = json.dumps(dict(name=batch.name, rows=rows))
            env = dict(os.environ, PATH='') if peer == 'plasma' else None
            output = subprocess.check_output([*command, data], cwd=root, env=env, timeout=30)
            with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as actual:
                assert snapshot(actual) == snapshot(direct), (peer, batch, 'stored rows')
            try:
                check_rows(check, json.loads(output), expected, peer, error)
            except AssertionError as problem:
                raise AssertionError((peer, batch, problem)) from problem


def compare_peer(root, peer, command):
    series(root / peer, peer, command, CASES)
    for index, batch in enumerate(DIFFERENCES):
        series(root / f'{peer}-{index}', peer, command, [batch], different=True)


def compare(root, binary):
    assert len(CASES) == 36 and sum(bool(batch.error) for batch in CASES) == 17
    assert len(DIFFERENCES) == 6
    compare_peer(root, 'remix', ['node', ORACLE])
    compare_peer(root, 'plasma', [binary])
    alternate = root / 'explicit'
    alternate.mkdir()
    compare_peer(alternate, 'plasma', [binary, '--remix35'])
    print('36 createMany cases matched, including 17 refusals. Six differences checked separately.')
    print('Checked every table, integrity and foreign keys after 126 calls including 42 in explicit Remix mode, reopening each file every time.')


def build(root):
    subprocess.run([CLI, 'new', 'importer', '--sqlite'], cwd=root, check=True)
    app = root / 'importer'
    for name in ('create_many.blood', 'create_many_tests.blood'):
        assert (app / 'sqlite' / name).read_bytes() == (ROOT / 'sqlite' / name).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'CREATE-MANY.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/create_many.blood.in', app / 'app/main.blood')
    for action in ('test', 'build'):
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-create-many-') as tmp:
        folder = Path(tmp).resolve()
        compare(folder, build(folder))
