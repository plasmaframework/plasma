"""Compare filtered and paged changes through Remix and a generated SQLite application."""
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

from key_writes import CLI, CREATE, KEYS, ORACLE as KEY_ORACLE, PATTERNS, ROOT, quote, snapshot
from predicates import case, scalar
from typed_values import check_rows, same_json

ORACLE = KEY_ORACLE.with_name('blood-filtered-writes.mjs')
ASC = (('id', 'asc'),)
DESC = (('id', 'desc'),)
NOTE = {'note': "冬's shift"}
ALL = ('gte', 'rank', 0)
ONE = ('filter', 'id', 1)
ERRORS = {
    'plasma': {
        'scope': 'Expected a restrictive write condition', 'field': 'Unknown list column',
        'order': 'Unknown list column', 'terms': 'Duplicate list filter',
        'size': 'Write exceeds the affected row limit', 'null': 'Cannot write with a null key',
        'bounds': 'Paged writes require a limit and explicit order',
    },
    'remix': {
        'scope': r'(update|delete)\(\) does not allow a structurally unconditional where clause',
        'field': 'Unknown predicate column "bad"', 'order': 'no such column: "bad".*',
    },
}


@dataclass(frozen=True)
class Write:
    keys: tuple
    terms: tuple
    changes: dict | None
    name: str = 'cards'
    order: tuple = ()
    limit: int | None = None
    offset: int = 0
    maximum: int = 1000
    error: str | None = None


def pair(keys, *terms, changes=NOTE, **options):
    return [Write(keys, terms, edit, **options) for edit in (changes, None)]


SHARED = [
    *pair((0, 1, 2), ALL),
    *pair((0,), ('filter', 'note', None)),
    *pair((1, 2), ('notNull', 'note')),
    *pair((0,), ('isNull', 'note')),
    *pair((1,), ONE, ('gte', 'rank', 1)),
    *pair((2,), ('gt', 'rank', 1), ('lt', 'id', 3)),
    *pair((0, 2), ('ne', 'rank', 1), ('lte', 'rank', 2)),
    *pair((1, 2), ('between', 'rank', 1, 2)),
    *pair((0,), ('like', 'title', 'Ze%')),
    *pair((2,), ('ilike', 'title', 't_o')),
    *pair((1,), ('eq', 'token', b'\x00\xff'), changes={'rank': 4, 'token': b'\xff\x00'}),
    *pair((0, 2), ('inList', 'id', 2, 0, 2, None)),
    *pair((), ('inList', 'id')),
    *pair((), ('notInList', 'rank', 1, None)),
    *pair((0, 1), ('notInList', 'id'), ('lt', 'id', 2)),
    *pair((), ('eq', 'title', "nobody' OR 1=1 --")),
    *pair((1, 2), ALL, order=ASC, limit=2, offset=1),
    *pair((2,), ALL, order=(('rank', 'desc'), *ASC), limit=1),
    *pair((), ALL, order=DESC, limit=0),
    *pair((), ALL, order=DESC, limit=1, offset=3),
    *pair((('North', 'Sun'), ('South', 'Sun')), ('eq', 'day', 'Sun'),
          name='diary', changes={'body': 'Closed'}),
    *pair((('North', 'Sun'),), ('ne', 'day', None), order=(('room', 'asc'), ('day', 'desc')),
          limit=1, name='diary', changes={'body': 'Wind'}),
    *pair(('NEWS',), ('eq', 'address', 'news'), name='inbox', changes={'label': 'Read'}),
    *pair(('west',), ('eq', 'group key', 'west'), name='in"box', changes={'last"slot': 4}),
    *pair((b'\x00\xff',), ('notNull', 'hash'), order=(('hash', 'asc'),), offset=1, limit=1,
          name='packets', changes={'title': 'moved'}),
    Write((1, 2, 3), (('eq', 'status', 'pending'),), {'status': 'moved'}, 'events'),
    Write((1, 2), (('lt', 'id', 3),), {'status': 'closed'}, 'events', ASC, 2),
    Write((1,), (ONE,), {'note': 'old'}),
    Write((0, 1, 2), (ALL,), {'rank': None}),
    Write((0, 1, 2), (ALL,), {'title': 'collision'}, error='constraint'),
    Write((1, 2), (ALL,), {'rank': -1}, 'cards', DESC, 2, error='constraint'),
    Write((1,), (ONE,), None, 'owners', error='constraint'),
    Write((1,), (ONE,), {'owner': 9}, 'jobs', error='constraint'),
    Write((), (ONE,), {}, error='empty'),
    Write((), (ONE,), {'bad': 3}, error='unknown'),
    *pair((), error='scope'),
    *pair((), ('notInList', 'rank'), error='scope'),
    *pair((), ('notInList', 'rank'), ('notInList', 'id'), error='scope'),
    *pair((), ('eq', 'bad', 1), error='field'),
    *pair((), ALL, order=(('bad', 'asc'),), limit=0, error='order'),
]
# The keys give the reference result. Plasma refuses these calls before committing.
DIFFERENCES = [
    (Write((0, 1, 2), (ALL,), NOTE, maximum=2), 'size'),
    (Write((1, 2, 3), (('gte', 'id', 1),), {'status': 'closed'}, 'events', maximum=2), 'size'),
    (Write((0, 1, 2), (ALL,), None, maximum=1), 'size'),
    (Write((1,), (ONE,), {'id': 7}), 'immutable'),
    (Write((1,), (ONE, ONE), None), 'terms'),
    (Write((2, 1, 0), (ALL,), NOTE, order=DESC), 'bounds'),
    (Write((1,), (ONE,), None, limit=1), 'bounds'),
    (Write((), (('isNull', 'address'),), {'label': 'new'}, 'inbox', (('address', 'asc'),), 1), 'null'),
]


def expected(db, step, error):
    # Choose keys by hand, independently of both filter compilers. Use
    # SQLite directly for constraints, cascades and AFTER triggers.
    if error and error != 'constraint':
        return None
    names = KEYS[step.name]
    keys = [key if isinstance(key, tuple) else (key,) for key in step.keys]
    where = ' AND '.join(quote(key) + ' IS ?' for key in names)
    sql = 'DELETE FROM ' + quote(step.name)
    if step.changes is not None:
        sql = 'UPDATE ' + quote(step.name) + ' SET ' + ', '.join(quote(k) + '=?' for k in step.changes)
    sql += ' WHERE ' + (' OR '.join('(' + where + ')' for _ in keys) or '0')
    values = [*(step.changes or {}).values(), *(value for key in keys for value in key)]
    try:
        with db:
            count = db.execute(sql, values).rowcount
    except sqlite3.IntegrityError:
        assert error == 'constraint', step
        return None
    assert not error and count == len(keys), (step, count)
    return count


def check(reply, result, error, peer):
    if error:
        assert reply.keys() == {'count', 'error'} and reply['count'] is None, reply
        pattern = (PATTERNS[peer] | ERRORS[peer])[error]
        assert isinstance(reply['error'], str) and re.fullmatch(pattern, reply['error']), (error, reply)
    else:
        assert same_json(reply, dict(count=result, error=None)), reply


def compare_peer(root, peer, command):
    cases = [(op, op.error) for op in SHARED]
    cases.extend((op, error if peer == 'plasma' else None) for op, error in DIFFERENCES)
    for i, (op, error) in enumerate(cases):
        work = root / f'{peer}-{i}'
        work.mkdir()
        (work / '.filtered-write-test').touch()
        path = work / 'fixture.sqlite'
        with closing(sqlite3.connect(path)) as db:
            db.executescript(CREATE)
        with closing(sqlite3.connect(':memory:')) as direct:
            direct.executescript(CREATE)
            count = expected(direct, op, error)
            terms = case([], *op.terms)[0]['terms']
            changes = [dict(name=k, value=scalar(v)) for k, v in (op.changes or {}).items()]
            data = dict(name=op.name, changes=changes, terms=terms, order=op.order,
                        remove=op.changes is None, limit=op.limit, offset=op.offset, maximum=op.maximum)
            env = dict(os.environ, PATH='') if peer == 'plasma' else None
            raw = subprocess.check_output([*command, json.dumps(data)], cwd=work, env=env, timeout=30)
            try:
                check_rows(check, json.loads(raw), count, error, peer)
                with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as actual:
                    assert snapshot(actual) == snapshot(direct), 'Unexpected stored rows'
            except AssertionError as exc:
                raise AssertionError((peer, i, op, raw, exc)) from exc

def compare(root, binary):
    assert len(SHARED) == 70 and sum(op.error is not None for op in SHARED) == 16
    assert len(DIFFERENCES) == 8
    compare_peer(root, 'remix', ['node', ORACLE])
    compare_peer(root, 'plasma', [binary])
    print('70 filtered writes matched, including 16 refusals. Eight differences checked separately.')
    print('Checked all tables and file integrity after 156 calls, reopening each database after each change.')


def build(root):
    subprocess.run([CLI, 'new', 'tasks', '--sqlite'], cwd=root, check=True)
    app = root / 'tasks'
    for name in ('filtered_writes.blood', 'filtered_writes_tests.blood'):
        assert (app / 'sqlite' / name).read_bytes() == (ROOT / 'sqlite' / name).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'FILTERED-WRITES.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    for source, name in [('terms', 'terms'), ('filtered_writes', 'main')]:
        shutil.copyfile(ROOT / f'tests/{source}.blood.in', app / f'app/{name}.blood')
    for action in ('test', 'build'):
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-filtered-writes-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
