"""Read the same disposable SQLite file through the pinned operators and a generated starter."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
from random import Random
import re
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-predicates.mjs'
SCORE = 'score"raw'
CREATE = """
CREATE TABLE boxes(id INTEGER PRIMARY KEY);
INSERT INTO boxes VALUES (1), (2), (3), (4);
CREATE TABLE cards (
    id INTEGER PRIMARY KEY, owner INTEGER REFERENCES boxes, team TEXT COLLATE NOCASE,
    opened TEXT, rank INTEGER, "score""raw" REAL, "due day" TEXT, token BLOB
);
"""
SEED = """
INSERT INTO cards VALUES
    (1, 1, 'North',NULL, 3, 2.5,'Mon',X'00FF'), (2, 1, 'NORTH','',0,0.5,'Mon',X''),
    (3, 2, 'North','Sat',3, 2.5,'Tue',X'00FF'), (4, 2, 'South',NULL,-1,NULL,'Mon',NULL),
    (5, 3, 'South',NULL, 3,-1.5, NULL,X'00FF'), (6, 3, 'O''Neil','Sun',0,2.5,'Tue',X'FE'),
    (7, 1, '雪','',NULL,0,'',X'FE'),            (8, 2, '',NULL,NULL,NULL,NULL,X''),
    (9, 3, NULL,'Tue',4,8.5,'Fri',X'AB'),       (10,1, 'X%Y','',5,9,'Sat',X'01'),
    (11,1, 'X_Y','Fri',8,8,'Sun',X'FE'),        (12,NULL, 'Northshore',NULL,6,0.25,'Mon',NULL);
"""
EDIT = """
UPDATE cards SET rank=8, owner=3 WHERE id=1;
DELETE FROM cards WHERE id=3;
INSERT INTO cards VALUES (13,2,'North',NULL,3,NULL,'Wed',NULL);
"""
ALL = list(range(1, 13))


def scalar(v):
    return dict(number=v if isinstance(v, int) else None, text=v if isinstance(v, str) else None,
                real=v if isinstance(v, float) else None, blob=list(v) if isinstance(v, bytes) else None)


def case(ids, *conditions, offset=0, limit=200):
    terms = [dict(op=op, column=column, values=[scalar(v) for v in values])
             for op, column, *values in conditions]
    return dict(terms=terms, offset=offset, limit=limit), ids


EMPTY = [
    case([], ('between', 'rank', -1, 3)),
    case([], ('isNull', 'team')),
    case([], ('notInList', 'team')),
]
NORTH = ('filter', 'team', 'north')
TERMS = [
    case(ALL),
    case([1, 2, 3], ('eq', 'team', 'north')),
    case([4, 5, 6, 7, 8, 10, 11, 12], ('ne', 'team', 'north')),
    case([1, 3, 5], ('eq', 'rank', 3)),
    case([2, 4, 6, 9, 10, 11, 12], ('ne', 'rank', 3)),
    case([7, 8], ('eq', 'rank', None)),
    case([1, 2, 3, 4, 5, 6, 9, 10, 11, 12], ('ne', 'rank', None)),
    case([1, 4, 5, 8, 12], ('isNull', 'opened')),
    case([2, 3, 6, 7, 9, 10, 11], ('notNull', 'opened')),
    case([9, 10, 11, 12], ('gt', 'rank', 3)),
    case([1, 3, 5, 9, 10, 11, 12], ('gte', 'rank', 3)),
    case([2, 4, 6], ('lt', 'rank', 3)),
    case([1, 2, 3, 4, 5, 6], ('lte', 'rank', 3)),
    case([], ('lte', 'rank', None)),
    case([1, 2, 3, 4, 5, 6], ('between', 'rank', -1, 3)),
    case([1, 3, 5], ('between', 'rank', 3, 3)),
    case([], ('between', 'rank', 3, -1)),
    case([], ('between', 'rank', None, 3)),
    case([1, 2, 3, 4, 6, 10, 11, 12], ('between', 'due day', 'Mon', 'Tue')),
    case([2, 5, 7, 12], ('between', SCORE, -1.5, 0.5)),
    case([2, 6], ('gte', 'rank', 0), ('lt', 'rank', 3)),
    case([1, 2, 3, 5, 6], ('gte', 'rank', 0), ('lt', 'rank', 4)),
    case([], ('gt', 'rank', 4), ('lt', 'rank', 4)),
    case([1, 3], NORTH, ('gte', 'rank', 3)),
    case([1, 2, 3], NORTH, ('eq', 'team', 'NORTH')),
    case([], NORTH, ('ne', 'team', 'North')),
    case([1], NORTH, ('filter', 'opened', None), ('gt', SCORE, 1.0)),
    case([3], ('notNull', 'opened'), ('gt', 'rank', 1), NORTH),
    case([], ('inList', 'team')),
    case(ALL, ('notInList', 'team')),
    case([1, 2, 3, 6, 8], ('inList', 'team', 'North', "O'Neil", '', 'north')),
    case([4, 5, 7, 8, 10, 11, 12], ('notInList', 'team', 'north', "O'Neil")),
    case([1, 3, 5], ('inList', 'rank', 3, None)),
    case([], ('notInList', 'rank', 3, None)),
    case([], ('inList', 'team', None)),
    case([7], ('eq', 'team', '雪')),
    case([2, 6, 7, 8, 11], ('inList', 'token', b'', b'\xfe')),
    case([1, 3, 5], ('eq', 'token', b'\0\xff')),
    case([6, 7, 9, 10, 11], ('notInList', 'token', b'\0\xff', b'')),
    case([1, 2, 3, 12], ('like', 'team', 'n_rth%')),
    case([1, 2, 3, 12], ('ilike', 'team', 'NORTH%')),
    case([10, 11], ('like', 'team', 'X_Y')),
    case([7], ('ilike', 'team', '_')),
    case([8], ('like', 'team', '')),
    case([1, 2, 3, 5, 6, 9, 10, 11, 12], ('gte', 'rank', 0), offset=1, limit=2),
    case([1, 2, 3], NORTH, ('notInList', 'team'), offset=999, limit=0),
    case([], ('eq', 'team', "North' OR team='South")),
    case([], ('inList', 'team', 'cards.team', "North' /* ? */")),
    case([], ('like', 'team', "%' OR 1=1 --")),
    case('column', ('isNull', 'missing')),
    case('column', ('inList', 'missing')),
    case('column', ('notInList', 'missing')),
    case('column', ('between', 'RANK', 0, 1)),
    case('column', ('inList', 'id'), ('eq', 'team ', 'North')),
    case('column', ('eq', 'other.team', 'North')),
    case('column', ('like', 'team" OR 1=1 --', '%')),
]
REOPEN = [
    case([5, 13], ('eq', 'rank', 3)),
    case([1, 11], ('gt', 'rank', 6)),
    case([2, 13], ('between', 'rank', 0, 3), NORTH),
    case([1, 12, 13], ('like', 'team', 'north%'), ('isNull', 'opened')),
    case([4, 8, 13], ('inList', 'owner', 2)),
]
# The second answer is the pinned driver's. Keep differing outcomes separate.
CONDITIONS = [('gte', 'id', 1)] * 128
DIFFERENCES = [
    (case('column', ('ne', 'cards.team', None)), [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]),
    (case('duplicate', NORTH, NORTH, ('gt', 'rank', 1)), [1, 3]),
    (case('predicates', *CONDITIONS, ('gt', 'id', 1)), ALL[1:]),
    (case('values', ('inList', 'id', *range(1, 1002))), ALL),
    (case('values', ('between', 'rank', -1, 3), ('notInList', 'id', *range(100, 1099))), ALL[:6]),
]
BOUNDS = [
    # Field values on either side of a group boundary must keep their slots.
    case([8], *CONDITIONS[:15], ('eq', 'team', '')),
    case([2, 7], ('filter', 'owner', 1), *CONDITIONS[:15], ('gte', 'id', 2), ('lte', 'id', 7)),
    case([3, 4, 6], *CONDITIONS[:15], ('gt', 'id', 2), ('lt', 'id', 7), *CONDITIONS[:110], ('ne', 'id', 5)),
    case(ALL, *CONDITIONS),
    case(ALL, ('inList', 'id', *range(1, 1001))),
    case(ALL[:6], ('between', 'rank', -1, 3), ('notInList', 'id', *range(100, 1098))),
]


def check(answers, corpus, parents, reference):
    for item, (request, ids) in zip(answers, corpus, strict=True):
        assert set(item) == {'rows', 'count', 'exists', 'related', 'errors'}
        if isinstance(ids, str):
            pattern = 'unknown predicate column|no such column' if reference else {
                'column': 'unknown list column', 'duplicate': 'duplicate list filter',
                'predicates': 'exceed.*128 predicates', 'values': 'exceed.*1000 predicate values',
            }[ids]
            assert len(item['errors']) == 4
            assert all(re.search(pattern, message, re.I) for message in item['errors']), item
            assert all(item[k] is None for k in ('rows', 'count', 'exists', 'related'))
            continue
        page = slice(request['offset'], request['offset'] + request['limit'])
        expected = dict(rows=ids[page], count=len(ids), exists=bool(ids), errors=[],
                        related=[[i for i in ids if parents[i] == p][page] for p in range(1, 5)])
        # Distinguish booleans and integers, including those nested in lists.
        assert json.dumps(item, sort_keys=True) == json.dumps(expected, sort_keys=True), (request, expected, item)


def generated(db):
    """Derive expected identifiers from Python's SQLite using a fixed sequence of comparisons."""
    rng = Random(1702)
    values = {
        'owner': [1, 2, 3, None], 'id': [1, 3, 7, 12, 100], 'rank': [-1, 0, 3, 4, None],
        SCORE: [-1.5, 0.25, 2.5, None], 'token': [b'', b'\0\xff', b'\xfe', None],
        'team': ['North', 'north', 'X%Y', '雪', '', None], 'due day': ['Mon', 'Fri', 'Sun', None],
        'opened': ['', 'Sat', 'Tue', None],
    }
    comparisons = {'eq': '=', 'ne': '<>', 'lt': '<', 'lte': '<=', 'gt': '>', 'gte': '>='}
    patterns = ['_', '%', '', 'S%', '%N', '_a%', '雪', "O''Neil", '%?%', '%_Y', 'n_r%']

    def condition(key, op):
        name = '"' + key.replace('"', '""') + '"'
        samples = values[key]
        if op in comparisons:
            args = [rng.choice(samples)]
            if op in ('eq', 'ne') and args[0] is None:
                return (op, key, None), name + (' IS NULL' if op == 'eq' else ' IS NOT NULL'), []
            expression = name + ' ' + comparisons[op] + ' ?'
        elif op in ('isNull', 'notNull'):
            args = []
            expression = name + (' IS NULL' if op == 'isNull' else ' IS NOT NULL')
        elif op in ('inList', 'notInList'):
            args = rng.choices(samples, k=rng.randrange(6))
            expression = name + (' IN (' if op == 'inList' else ' NOT IN (') + ','.join('?' for _ in args) + ')'
        elif op == 'between':
            args = rng.choices(samples, k=2)
            expression = name + ' BETWEEN ? AND ?'
        else:
            assert op in ('like', 'ilike')
            args = [rng.choice(patterns)]
            expression = name + ' LIKE ?' if op == 'like' else 'lower(' + name + ') LIKE lower(?)'
        return (op, key, *args), expression, args

    common = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'isNull', 'notNull', 'between', 'inList', 'notInList']
    choices = [(key, op) for key, samples in values.items()
               for op in common + (['like', 'ilike'] if isinstance(samples[0], str) else [])]
    widths = [1] * len(choices) + [1, 2, 3, 4, 5] * 40 + [15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128]
    for i, width in enumerate(widths):
        selected = [choices[i]] if i < len(choices) else rng.choices(choices, k=width)
        terms, where, args = zip(*(condition(*choice) for choice in selected), strict=True)
        bindings = [v for group in args for v in group]
        rows = db.execute('SELECT id FROM cards WHERE ' + ' AND '.join(where) + ' ORDER BY id', bindings)
        yield case([row[0] for row in rows], *terms, offset=rng.choice([0, 0, 0, 1, 2]), limit=rng.choice([0, 1, 2, 3, 50]))


def wide_cases():
    """Cover the expression limit in equality lists, alone and alongside 128 predicates."""
    for width in (0, 1, 16, 64, 88, 90, 91, 92, 93, 94, 95, 96, 97, 110, 128, 144, 255, 256, 257, 511, 512):
        terms = [('filter', f'c{i}', i) for i in range(width)]
        yield case([1, 2, 3], *terms)
        yield case([1, 3], *terms, *CONDITIONS[:127], ('ne', 'id', 2))


def batches(corpus):
    # A single argument must fit Linux's per-string limit, even for a wide table.
    encoded = []
    size = 0
    start = 0
    for i, (request, _) in enumerate(corpus):
        item = json.dumps(request, separators=(',', ':'))
        assert len(item) < 100_000
        if size + len(item) > 100_000:
            yield slice(start, i), '[' + ','.join(encoded) + ']'
            start, encoded, size = i, [], 0
        encoded.append(item)
        size += len(item) + 1
    if encoded:
        yield slice(start, len(corpus)), '[' + ','.join(encoded) + ']'


def exercise(folder, binary, native, oracle, parents, wide=False, dotted=False):
    path = folder / 'fixture.sqlite'
    before = path.read_bytes()
    for span, data in batches(native):
        options = ['--wide'] if wide else ['--dotted'] if dotted else []
        commands = [(['node', ORACLE, data, *options], oracle, True)]
        if binary is not None:
            commands.append(([binary, data], native, False))
        for executable, expected, reference in commands:
            env = None if reference else dict(os.environ, PATH='')
            raw = subprocess.check_output(executable, cwd=folder, timeout=30, env=env)
            assert path.read_bytes() == before
            check(json.loads(raw), expected[span], parents, reference)


def compare(folder, binary=None):
    (folder / '.predicates-test').touch()
    path = folder / 'fixture.sqlite'
    for script, regular in ((CREATE, EMPTY), (SEED, TERMS), (EDIT, REOPEN)):
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(script)
            parents = dict(db.execute('SELECT id, owner FROM cards'))
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert not db.execute('PRAGMA foreign_key_check').fetchall()
            if script == SEED:
                variants = list(generated(db))
        native = oracle = regular
        if script == SEED:
            common = regular + BOUNDS + variants
            native = common + [item for item, _ in DIFFERENCES]
            oracle = common + [(item, ids) for (item, _), ids in DIFFERENCES]
        exercise(folder, binary, native, oracle, parents)

    # The native catalogue treats dots as literal characters. The oracle
    # treats a dotted reference as a qualified table and column instead.
    dotted = folder / 'dotted'
    dotted.mkdir()
    (dotted / '.predicates-test').touch()
    with closing(sqlite3.connect(dotted / 'fixture.sqlite')) as db, db:
        db.executescript(CREATE.replace('token BLOB', 'token BLOB, "due.day" TEXT'))
        db.execute('INSERT INTO cards(id, owner, "due.day") VALUES(1,1,?),(2,1,?),(3,2,?)',
                   ('Tue', 'Mon', 'Tue'))
        assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    target = ('eq', 'due.day', 'Tue')
    exercise(dotted, binary, [case([1, 3], target)], [case('column', target)],
             {1: 1, 2: 1, 3: 2}, dotted=True)

    wide = folder / 'wide'
    wide.mkdir()
    (wide / '.predicates-test').touch()
    fields = ', '.join(f'c{i} INTEGER DEFAULT {i}' for i in range(512))
    with closing(sqlite3.connect(wide / 'fixture.sqlite')) as db, db:
        db.executescript(CREATE.replace('token BLOB', 'token BLOB, ' + fields))
        db.execute('INSERT INTO cards(id, owner) VALUES(1,1),(2,1),(3,2)')
        assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    large = list(wide_cases())
    exercise(wide, binary, large, large, {1: 1, 2: 1, 3: 2}, wide=True)

    fixed = EMPTY + TERMS + BOUNDS + REOPEN
    assert len(fixed) == 70 and sum(ids == 'column' for _, ids in fixed) == 7
    assert len(DIFFERENCES) == 5 and len(variants) == 305 and len(large) == 42
    print('Verified 417 operator cases including seven refused columns and five reads after reopening.')
    print('Checked six differences separately.' if binary else 'Reference only.')


def build(root):
    subprocess.run([CLI, 'new', 'cards', '--sqlite'], cwd=root, check=True)
    app = root / 'cards'
    for file in ('predicates', 'predicates_tests', 'find_many', 'counts', 'relations'):
        path = f'sqlite/{file}.blood'
        assert (app / path).read_bytes() == (ROOT / path).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'PREDICATES.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/terms.blood.in', app / 'app/terms.blood')
    shutil.copyfile(ROOT / 'tests/predicates.blood.in', app / 'app/main.blood')
    for action in ('test', 'build'):
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference', action='store_true')
    with TemporaryDirectory(prefix='plasma-predicates-') as tmp:
        root = Path(tmp).resolve()
        compare(root, None if parser.parse_args().reference else build(root))
