"""Compare single-row writes with pinned Remix and verify every committed file with direct SQLite."""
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

from lookup import ORACLE as LOOKUP_ORACLE, field as lookup_field
from typed_values import check_rows, same_json

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = LOOKUP_ORACLE.with_name('blood-key-writes.mjs')
CREATE = """
PRAGMA foreign_keys = ON;
CREATE TABLE cards(id INTEGER PRIMARY KEY, title TEXT NOT NULL UNIQUE, rank INTEGER CHECK(rank>=0), note TEXT, token BLOB);
INSERT INTO cards VALUES(0,'Zero',0,NULL,x''),(1,'One',1,'old',x'00ff'),(2,'Two',2,'second',x'11');
CREATE TABLE parcels(id INTEGER PRIMARY KEY, label TEXT DEFAULT 'new', weight REAL DEFAULT 1.25, token BLOB DEFAULT x'00FF');
CREATE TABLE scratch(id INTEGER, label TEXT);
CREATE TABLE diary(day TEXT, room TEXT, body TEXT, PRIMARY KEY(room,day)) WITHOUT ROWID;
INSERT INTO diary VALUES('Sun','North','dry'),('Sun','South','wet'),('Mon','North','cloud');
CREATE TABLE inbox(address TEXT COLLATE NOCASE PRIMARY KEY, label TEXT);
INSERT INTO inbox VALUES('NEWS','first'),('O''Neil','other'),(NULL,'undated');
CREATE TABLE "in""box"("group key" TEXT PRIMARY KEY, "last""slot" INTEGER);
INSERT INTO "in""box" VALUES('west',3);
CREATE TABLE packets(hash BLOB PRIMARY KEY, title TEXT);
INSERT INTO packets VALUES(x'00ff','binary'),(x'','empty');
CREATE TABLE events(id INTEGER PRIMARY KEY, status TEXT);
INSERT INTO events VALUES(1,'pending'),(2,'pending'),(3,'pending');
CREATE TRIGGER move_event AFTER UPDATE OF status ON events WHEN NEW.status='moved'
BEGIN UPDATE events SET id=NEW.id+100 WHERE id=NEW.id; END;
CREATE TRIGGER close_event AFTER UPDATE OF status ON events WHEN NEW.status='closed'
BEGIN DELETE FROM events WHERE id=NEW.id; END;
CREATE TRIGGER move_new AFTER INSERT ON events WHEN NEW.status='moved'
BEGIN UPDATE events SET id=NEW.id+100 WHERE id=NEW.id; END;
CREATE TRIGGER close_new AFTER INSERT ON events WHEN NEW.status='closed'
BEGIN DELETE FROM events WHERE id=NEW.id; END;
CREATE TRIGGER skip_new BEFORE INSERT ON events WHEN NEW.status='skip'
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER log_skip BEFORE INSERT ON events WHEN NEW.status='log and skip'
BEGIN INSERT INTO scratch VALUES(42,'skipped'); SELECT RAISE(IGNORE); END;
CREATE TABLE owners(id INTEGER PRIMARY KEY);
CREATE TABLE jobs(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES owners(id) DEFERRABLE INITIALLY DEFERRED);
INSERT INTO owners VALUES(1),(2);
INSERT INTO jobs VALUES(1,1);
"""
KEYS = {'cards': ('id',), 'diary': ('room', 'day'), 'inbox': ('address',),
        'in"box': ('group key',), 'packets': ('hash',), 'events': ('id',),
        'owners': ('id',), 'jobs': ('id',), 'parcels': ('id',), 'scratch': ('id',)}


def field(name, value):
    return {**lookup_field(name, value), 'real': value if isinstance(value, float) else None}


@dataclass(frozen=True)
class Op:
    name: str
    key: object
    changes: dict | None = None  # None means delete. {} is an invalid update.
    error: str = ''


CASES = [
    Op('cards', 0, dict(title="O'Neil · 雪", rank=4, note='a & b', token=b'\x00\xfe')),
    Op('cards', dict(id=1), dict(rank=1)),  # Unchanged.
    Op('cards', 1, dict(note=None, token=b'')),
    Op('cards', 1, dict(note='')),
    Op('cards', 99, dict(title='absent'), 'absent'),
    Op('cards', 99),
    Op('cards', 1, {}, 'empty'),
    Op('cards', 1, {'does not exist': 'never'}, 'unknown'),
    Op('cards', dict(ID=2), dict(note='bad'), 'missing'),
    Op('cards', dict(title='Two'), error='missing'),
    Op('cards', 1, dict(title='Two'), 'constraint'),
    Op('cards', 1, dict(rank=-1), 'constraint'),
    Op('cards', 1, dict(note='recovered')),
    Op('cards', 2),
    Op('cards', 2),
    Op('diary', dict(day='Sun', room='South'), dict(body='hail')),
    Op('diary', dict(room='North', day='Mon'), dict(body='rain')),
    Op('diary', dict(day='Mon', room='South'), dict(body='missing'), 'absent'),
    Op('diary', 'Sun', dict(body='bad'), 'composite'),
    Op('diary', dict(day='Sun'), dict(body='bad'), 'missing'),
    Op('diary', 'Sun', error='composite'),
    Op('diary', {}, error='missing'),
    Op('diary', dict(day='Sun', room='North')),
    Op('diary', dict(room='North', day='Sun')),
    Op('inbox', 'news', dict(label='changed')),
    Op('inbox', "O'Neil", dict(label="D'Arcy")),
    Op('inbox', 'NeWs'),
    Op('in"box', {'group key': 'west'}, {'last"slot': 0}),
    Op('in"box', 'west'),
    Op('packets', dict(hash=b'\x00\xff'), dict(title='雪')),
    Op('packets', dict(hash=b'')),
    Op('packets', dict(hash=b'\x00')),
    Op('events', 1, dict(status='moved')),
    Op('events', 1, dict(status='old key'), 'absent'),
    Op('events', 101),
    Op('events', 2, dict(status='closed')),
    Op('events', 2),
    Op('jobs', 1, dict(owner=3), 'constraint'),
    Op('owners', 1, error='constraint'),
    Op('jobs', 1, dict(owner=2)),
    Op('owners', 1),
]
# Each difference starts with fresh copies. The first error belongs to Plasma.
DIFFERENCES = [
    (Op('cards', dict(id=1, rank=5), dict(note='ignored guard')), 'extra', ''),
    (Op('cards', dict(id=1, rank=5)), 'extra', ''),
    (Op('cards', 1, dict(id=11)), 'immutable', ''),
    (Op('inbox', None, dict(label='today')), 'null', ''),
    (Op('inbox', dict(address=None)), 'null', ''),
    (Op('packets', b'\x00\xff', dict(title='changed')), '', 'missing'),
    (Op('packets', b''), '', 'missing'),
]


@dataclass(frozen=True)
class Create:
    name: str
    changes: dict
    error: str = ''


CREATIONS = [
    Create('parcels', {}),
    Create('parcels', dict(label=None)),
    Create('parcels', dict(id=None, token=b'', weight=-2.75, label='')),
    Create('parcels', dict(label="D'Arcy · 晴", token=b'\xff\x00', id=0)),
    Create('parcels', dict(id=-5, weight=None, token=None)),
    Create('parcels', dict(id=1), 'constraint'),
    Create('parcels', {'Label': 'no'}, 'unknown_insert'),
    Create('parcels', {'extra': 'no'}, 'unknown_insert'),
    Create('parcels', dict(label='bound ? and "quotes"')),
    Create('cards', dict(title='Three')),
    Create('cards', dict(title='Three'), 'constraint'),
    Create('cards', dict(title='Four', rank=-1), 'constraint'),
    Create('cards', {}, 'required'),
    Create('cards', dict(title=None), 'required'),
    Create('cards', dict(title='Four', rank=0, note='ok', token=b'\x02')),
    Create('diary', dict(day='Tue', room='West', body='clear')),
    Create('diary', dict(room='West', day='Tue'), 'constraint'),
    Create('diary', dict(room='North'), 'required'),
    Create('diary', dict(room='West', day='Wed')),
    Create('inbox', dict(address='news', label='different case'), 'constraint'),
    Create('inbox', dict(label='ice', address='ice@example.test')),
    Create('in"box', {'last"slot': 9, 'group key': 'east'}),
    Create('packets', dict(hash=b'\x00\xff'), 'constraint'),
    Create('packets', dict(hash=b'\x00', title='binary')),
    Create('packets', dict(hash=b''), 'constraint'),
    Create('owners', {}),
    Create('jobs', dict(id=2, owner=999), 'constraint'),
    Create('jobs', dict(id=2, owner=3)),
    Create('events', dict(id=4, status='moved')),
    Create('events', dict(id=104, status='taken'), 'constraint'),
    Create('events', dict(id=5, status='closed')),
    Create('events', dict(id=5, status='reuse deleted key')),
    Create('events', dict(id=6, status='skip'), 'ignored'),
    Create('events', dict(id=6, status='reuse skipped key')),
]
CREATE_DIFFERENCES = [
    (Create('inbox', dict(address=None, label='undated')), 'null_result', ''),
    (Create('inbox', dict(label='omitted')), 'null_result', ''),
    (Create('scratch', dict(id=1, label='plain')), 'unkeyed', ''),
    (Create('events', dict(id=6, status='log and skip')), 'ignored_rollback', 'ignored'),
]
PATTERNS = {
    'plasma': {
        'absent': 'No row updated for primary key', 'empty': 'Update requires at least one change',
        'unknown': 'Unknown update column', 'missing': 'Missing key field .+',
        'composite': 'Composite primary keys require named values', 'constraint': 'constraint failed',
        'extra': 'Unexpected key fields', 'immutable': 'Cannot update a primary key column',
        'unknown_insert': 'Unknown insert column', 'required': 'constraint failed',
        'null_result': 'Inserted key contains null', 'unkeyed': 'Table has no declared primary key',
        'ignored': 'No row returned by insert', 'ignored_rollback': 'No row returned by insert',
        'null': 'Cannot write with a null key',
    },
    'remix': {
        'absent': r'update\(\) failed to find row for table ".+"',
        'unknown_insert': 'Unknown column .+', 'required': r'NOT NULL constraint failed: .+',
        'ignored': r'create\(\{ returnRow: true \}\) failed to return an inserted row',
        'empty': r'update\(\) requires at least one change', 'unknown': 'Unknown column .+',
        'missing': 'Missing key .+ for primary key lookup on .+',
        'composite': 'Composite primary keys require an object value',
        'constraint': r'(UNIQUE|CHECK|FOREIGN KEY) constraint failed(: .+)?',
    },
}


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def snapshot(db):
    assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    assert db.execute('PRAGMA foreign_key_check').fetchall() == []
    rows = {}
    for name, keys in KEYS.items():
        sql = f'SELECT * FROM {quote(name)} ORDER BY ' + ','.join(map(quote, keys))
        rows[name] = [tuple((type(v), v) for v in row) for row in db.execute(sql)]
    return rows


def insert_model(db, op, error):
    result = dict(row=None, removed=None, error=None)
    if error in ('unknown_insert', 'unkeyed'):
        return result
    table = quote(op.name)
    values = op.changes
    names = ', '.join(map(quote, values))
    slots = ', '.join('?' for _ in values)
    clause = f'({names}) VALUES ({slots})' if values else 'DEFAULT VALUES'
    try:
        with db:
            cursor = db.execute(f'INSERT INTO {table} {clause} RETURNING *', list(values.values()))
            rows = cursor.fetchall()
            if error in ('ignored', 'ignored_rollback'):
                assert not rows, op
                # An ignored statement may already have run a trigger.
                if error == 'ignored_rollback':
                    db.rollback()
                return result
            row, = rows
            if error == 'null_result':
                record = dict(zip((c[0] for c in cursor.description), row, strict=True))
                assert any(record[k] is None for k in KEYS[op.name])
                db.rollback()
                return result
            result['row'] = [field(c[0], v) for c, v in zip(cursor.description, row, strict=True)]
    except sqlite3.IntegrityError:
        assert error in ('constraint', 'required'), op
        return dict(row=None, removed=None, error=None)
    assert not error, op
    return result


def model(db, op, error):
    """An independent SQL database, including trigger effects and commit errors."""
    result = dict(row=None, removed=None, error=None)
    if isinstance(op, Create):
        return insert_model(db, op, error)
    if error and error not in ('absent', 'constraint'):
        return result  # Refused at the API boundary. No change to the file.
    names = KEYS[op.name]
    keys = op.key if isinstance(op.key, dict) else {names[0]: op.key}
    where = ' AND '.join(f'{quote(k)} IS ?' for k in names)
    values = [keys[k] for k in names]
    try:
        with db:
            if op.changes is None:
                count = db.execute(f'DELETE FROM {quote(op.name)} WHERE {where}', values).rowcount
                assert count in (0, 1)
                result['removed'] = count == 1
            else:
                writes = ', '.join(f'{quote(k)}=?' for k in op.changes)
                sql = f'UPDATE {quote(op.name)} SET {writes} WHERE {where} RETURNING *'
                cursor = db.execute(sql, [*op.changes.values(), *values])
                rows = cursor.fetchall()
                assert len(rows) == (0 if error == 'absent' else 1)
                if rows:
                    result['row'] = [field(c[0], v) for c, v in zip(cursor.description, rows[0], strict=True)]
    except sqlite3.IntegrityError:
        assert error == 'constraint', op
        return dict(row=None, removed=None, error=None)
    assert error != 'constraint', op
    return result


def check(actual, expected, peer, error):
    wanted = dict(expected)
    if error:
        assert isinstance(actual['error'], str) and re.fullmatch(PATTERNS[peer][error], actual['error']), (error, actual)
        wanted['error'] = actual['error']
    assert same_json(actual, wanted), (actual, wanted)


def series(root, peer, command, steps):
    root.mkdir()
    (root / '.key-write-test').touch()
    path = root / 'fixture.sqlite'
    with closing(sqlite3.connect(path)) as fixture:
        fixture.executescript(CREATE)
    with closing(sqlite3.connect(':memory:')) as direct:
        direct.executescript(CREATE)
        for op, error in steps:
            expected = model(direct, op, error)
            creating = isinstance(op, Create)
            key = {} if creating else op.key
            named = isinstance(key, dict)
            keys = [field(k, v) for k, v in key.items()] if named else [field('', key)]
            changes = [field(k, v) for k, v in (op.changes or {}).items()]
            data = dict(name=op.name, create=creating, named=named, keys=keys, remove=op.changes is None, changes=changes)
            env = dict(os.environ, PATH='') if peer == 'plasma' else None
            output = subprocess.check_output([*command, json.dumps(data)], cwd=root, env=env, timeout=30)
            with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as actual:
                assert snapshot(actual) == snapshot(direct), (peer, op, 'unexpected persisted state')
            try:
                check_rows(check, json.loads(output), expected, peer, error)
            except AssertionError as problem:
                raise AssertionError((peer, op, problem)) from problem


def compare_peer(root, peer, command):
    for name, cases, differences in [('key', CASES, DIFFERENCES), ('create', CREATIONS, CREATE_DIFFERENCES)]:
        series(root / f'{peer}-{name}', peer, command, [(op, op.error) for op in cases])
        for i, (op, native, remix) in enumerate(differences):
            steps = [(op, native if peer == 'plasma' and '--remix35' not in command else remix)]
            series(root / f'{peer}-{name}-{i}', peer, command, steps)


def compare(root, binary):
    assert len(CASES) == 41 and sum(bool(op.error) for op in CASES) == 15 and len(DIFFERENCES) == 7
    assert len(CREATIONS) == 34 and sum(bool(op.error) for op in CREATIONS) == 15 and len(CREATE_DIFFERENCES) == 4
    compare_peer(root, 'remix', ['node', ORACLE])
    compare_peer(root, 'plasma', [binary])
    alternate = root / 'explicit'
    alternate.mkdir()
    compare_peer(alternate, 'plasma', [binary, '--remix35'])
    print('41 keyed writes matched, including 15 refusals. Seven differences checked separately.')
    print('34 creates matched, including 15 refusals. Four differences checked separately.')
    print('Checked every table, integrity and references after 258 calls including 86 in explicit Remix mode, reopening each file every time.')


def build(root):
    subprocess.run([CLI, 'new', 'tasks', '--sqlite'], cwd=root, check=True)
    app = root / 'tasks'
    for name in ('key_writes.blood', 'key_writes_tests.blood'):
        assert (app / 'sqlite' / name).read_bytes() == (ROOT / 'sqlite' / name).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'KEY-WRITES.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/key_writes.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-key-writes-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
