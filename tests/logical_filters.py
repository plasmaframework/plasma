"""Compare nested predicate results, eager queries and changed rows on isolated SQLite copies."""
from contextlib import closing
from itertools import product
import json
from pathlib import Path
from random import Random
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

from differential import compare, generated, native, PARITY
from predicates import CREATE, SEED


def setup(root):
    (root / '.logical-test').touch()
    with closing(sqlite3.connect(root / 'fixture.sqlite')) as db, db:
        db.executescript(CREATE + SEED + """
            ALTER TABLE cards ADD COLUMN selected INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE cards ADD COLUMN flag INTEGER;
            ALTER TABLE cards ADD COLUMN modified TEXT;
            ALTER TABLE cards ADD COLUMN details TEXT;
            UPDATE cards SET flag=id%2, modified='1970-01-01 00:00:00';
            UPDATE cards SET modified='1969-12-31 23:59:59.999',details='{"label":"雪","yes":true}' WHERE id=1;
            UPDATE cards SET modified='2026-01-01 00:00:00.025',details='[1,"b"]' WHERE id=2;
            UPDATE cards SET flag=NULL,modified=NULL,details='"null"' WHERE id=3;
            UPDATE cards SET details='false' WHERE id=4;
        """)


def cases():
    base = [['isNull', 'opened'], ['notNull', 'rank'], ['eq', 'team', "O'Neil"], ['ne', 'team', None],
            ['lte', 'rank', 0], ['gt', 'rank', 2.5], ['gte', 'rank', -1], ['lt', 'owner', None],
            ['between', 'rank', 1, 4], ['eq', 'team', 'cards.team'], ['inList', 'rank', 0, 3, 5, None],
            ['like', 'team', '%o%'], ['ilike', 'team', 'N%'], ['inList', 'token', [0, 255], []],
            ['notInList', 'token', [254]], ['object', 'team', 'north'], ['object', 'rank', 3],
            ['eq', 'flag', True], ['object', 'flag', False], ['inList', 'flag', False, None],
            ['eq', 'details', {'label': '雪', 'yes': True}], ['object', 'details', 'null'],
            ['inList', 'details', [1, 'b'], False], ['eq', 'details', None],
            ['between', 'modified', -1, 0], ['eq', 'modified', 1767225600025],
            ['gt', 'modified', -1], ['eq', 'modified', 0]]
    base.extend(['columns', left, op, right] for op, (left, right) in product(
        ('eq', 'ne', 'lt', 'gt', 'gte', 'lte'), [('id', 'rank'), ('rank', 'owner'), ('owner', 'id')]))
    trees = [['and'], ['or'], ['inList', 'rank'], ['notInList', 'rank'], *base]
    trees.extend([['ne', 'cards.team', None], ['and', ['object', 'team', 'north'],
                  ['object', 'team', 'north'], ['gt', 'rank', 1]]])
    rng = Random(2739)
    for i in range(260):
        tree = rng.choice(base)
        for _ in range(i % 7 + 1):
            children = [tree, *rng.sample(base, rng.randrange(1, 4))]
            rng.shuffle(children)
            tree = [rng.choice(['and', 'or']), *children]
        trees.append(tree)
    rows = [dict(tree=t, write=i >= 4 and i % 3 != 1) for i, t in enumerate(trees)]
    for tree in [['eq', 'missing', 0], ['or', ['and'], ['eq', 'missing', 1]],
                 ['and', ['eq', 'rank', 3], ['or', ['eq', 'missing', 0], ['isNull', 'team']]]]:
        rows.append(dict(tree=tree, write=False))
    return rows


def check(app):
    rows = cases()
    with TemporaryDirectory(prefix='oracle-') as folder, TemporaryDirectory(dir=app) as native_root:
        control, current = Path(folder), Path(native_root)
        (current / 'bin').symlink_to(app / 'bin', target_is_directory=True)
        for directory in (control, current):
            setup(directory)
        expected = json.loads(subprocess.check_output(
            ['node', PARITY / 'blood-logical-filters.mjs'], cwd=control,
            input=json.dumps(rows).encode(), timeout=90))
        assert expected[-3:] == [None] * 3 and all(item is not None for item in expected[:-3])
        assert expected[0]['count'] == 12 and expected[1]['count'] == 0
        assert all(item['rows'] == item['changed'] for item, row in zip(expected, rows) if row['write'])
        assert [item['rows'] for item in expected[24:28]] == [[1], [3], [2, 4], list(range(5, 13))]
        actual = native(current, rows)
        total = compare(rows, expected, actual)
        for directory in (control, current):
            with closing(sqlite3.connect(directory / 'fixture.sqlite')) as db:
                assert db.execute('SELECT count(*),sum(selected) FROM cards').fetchone() == (12, 0)
                assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        print(total, 'logical queries, totals, related pages and', sum(r['write'] for r in rows), 'filtered updates')


if __name__ == '__main__':
    with generated('logical_filters', ['sqlite/conditions.blood', 'sqlite/value.blood'], ['--sqlite']) as app:
        check(app)
