"""Project known SQLite columns through both pinned Remix query terminals."""
from contextlib import closing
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
ORACLE = ROOT / 'framework/parity/blood-projection.mjs'
TITLE, RANK = 'mail title', 'rank"by'
CREATE = """
CREATE TABLE "in""box" (
    id INTEGER PRIMARY KEY, "rank""by" INTEGER, opened TEXT,
    "mail title" TEXT, score REAL, badge BLOB
);
INSERT INTO "in""box" VALUES
    (1,3,NULL,'O''Neil',2.25,x'00ff'),
    (2,9,'Mon','Opened',0.25,x'11'),
    (3,5,NULL,'雪',-0.5,x'010203'),
    (4,5,NULL,'',NULL,x''),
    (5,NULL,NULL,'Later',1.5,NULL);
CREATE TABLE shared(day TEXT, team INTEGER, entry TEXT, PRIMARY KEY(team, day));
INSERT INTO shared VALUES('Sun',1,'East'),('Sun',2,'West'),(NULL,1,'Pending');
CREATE TABLE notes(day TEXT PRIMARY KEY, body TEXT);
INSERT INTO notes VALUES(NULL,'Undated'),('Sun','Weekend');
"""


def probe(select, expected, mode='page', *, id=1, day='Sun', named=None, limit=2, offset=0):
    aliases = isinstance(select, dict)
    pairs = select.items() if aliases else [(s, s) for s in select or []]
    fields = None if select is None else [dict(name=k, source=v) for k, v in pairs]
    if named is None:
        named = mode == 'pair'
    return dict(mode=mode, fields=fields, aliases=aliases, id=id, day=day, named=named,
                limit=limit, offset=offset), expected


CASES = [
    probe(None, [3, 4]),
    probe([TITLE], [3, 4]),
    probe([TITLE, 'id'], [4, 1], offset=1),
    probe(['badge', 'score', RANK, 'opened', TITLE], [3, 4, 1, 5], limit=10),
    probe({'label': TITLE, 'copy': TITLE}, [3, 4]),
    probe({'top "rank"': RANK, 'key.id': 'id'}, [1, 5], offset=2),
    probe({'select': 'score', 'data': 'badge'}, [3, 4]),
    probe([TITLE], [], offset=4),
    probe({'heading': TITLE}, [], limit=0),
    probe(None, [2], 'key', id=2),
    probe([TITLE, 'opened'], [2], 'key', id=2),
    probe({'heading': TITLE, 'mark': 'badge'}, [1], 'key'),
    probe(['score', RANK, 'badge'], [5], 'key', id=5),
    probe([TITLE], [], 'key', id=99),
    probe(['entry'], [2], 'pair', id=2),
    probe({'label': 'entry'}, [3], 'pair', day=None),
    probe(['entry'], [], 'pair', id=3),
    probe(['body'], [2], 'day'),
    probe(['body'], [1], 'day', day=None, named=True),
    probe([], 'empty'),
    probe({}, 'empty', 'key'),
    probe(['missing'], 'column'),
    probe([TITLE, 'missing'], 'column', 'key', id=99),
    probe({'title': 'missing'}, 'column', 'pair'),
    probe({'name': 'other.id'}, 'column', limit=0),
]


# Each pair holds the native request and expectation, then the column
# mapping and row order the locked driver actually returns for that request.
DIFFERENCES = [
    (probe(['id', 'id'], 'duplicate'), probe(['id'], [3, 4])),
    (probe(['ID'], 'column'), probe({'ID': 'id'}, [3, 4])),
    (probe({'': 'id'}, 'name'), probe({'': 'id'}, [3, 4])),
    (probe({'id': TITLE}, [3, 4]), probe({'id': TITLE}, [4, 3])),
    # Unlike db.find(), query.find() treats a scalar null as a value for
    # one column and rejects it for a composite key. Guarded lookups miss.
    (probe(['body'], [], 'day', day=None), probe(['body'], [1], 'day', day=None)),
    (probe(['entry'], [], 'pair', day=None, named=False),
     probe(['entry'], 'composite', 'pair', day=None, named=False)),
]


QUERY_CASES = [
    probe({'2': 'id', '1': TITLE, 'rest': RANK}, None),
    probe({'v': 'iD', 'id': TITLE}, None),
    probe(['in"box.id', TITLE], None),
    probe({'id': 'id', 'ID': RANK}, None),
    probe({RANK: TITLE}, None),
    probe(['id', 'id', 'Id'], None),
    probe({'__proto__': TITLE}, None),
    probe(['iD'], None),
    probe(['in"box.missing'], None),
    probe(['DAY', 'notes.body'], None, 'day', day=None),
]


def cell(name, value):
    return dict(name=name, text=value if isinstance(value, str) else None,
                integer=value if isinstance(value, int) else None,
                real=value if isinstance(value, float) else None,
                blob=list(value) if isinstance(value, bytes) else None)


def check(answers, tables, reference):
    errors = ({'column': 'no such column', 'empty': 'syntax error',
               'composite': 'Composite primary keys require an object value'} if reference else
              {'column': 'Unknown projection column', 'empty': 'Empty projection',
               'duplicate': 'Duplicate projection name', 'name': 'Empty projection name'})
    corpus = CASES + [locked if reference else native for native, locked in DIFFERENCES]
    for answer, (request, expected) in zip(answers, corpus, strict=True):
        if isinstance(expected, str):
            assert answer['rows'] is None and errors[expected] in answer['error'], (request, answer)
            continue
        source = tables[request['mode']]
        rows = []
        for index in expected:
            row = source[index - 1]
            fields = request['fields']
            if fields is None:
                fields = [dict(name=k, source=k) for k in row.keys()]
            rows.append([cell(f['name'], row[f['source']]) for f in fields])
        assert same_json(answer, dict(rows=rows, error=None)), (request, answer, rows)


def compare(root, binary):
    (root / '.projection-test').touch()
    path = root / 'fixture.sqlite'
    with closing(sqlite3.connect(path)) as db:
        db.executescript(CREATE)
        db.row_factory = sqlite3.Row
        inbox = db.execute('SELECT * FROM "in""box" ORDER BY id').fetchall()
        tables = dict(page=inbox, key=inbox,
                      pair=db.execute('SELECT * FROM shared ORDER BY rowid').fetchall(),
                      day=db.execute('SELECT * FROM notes ORDER BY rowid').fetchall())
    before = path.read_bytes()
    corpus = CASES + [native for native, _ in DIFFERENCES]
    data = json.dumps([dict(request, compat=False) for request, _ in corpus])
    for command, env in [(['node', ORACLE], None), ([binary], dict(os.environ, PATH=''))]:
        raw = subprocess.check_output([*command, data], cwd=root, timeout=30, env=env)
        assert path.read_bytes() == before
        check_rows(check, json.loads(raw), tables, env is None)
    # Send the *same* unmodified requests to both query implementations.
    queries = [dict(q, compat=True) for q, _ in corpus + QUERY_CASES]
    data = json.dumps(queries)
    expected = json.loads(subprocess.check_output(['node', ORACLE, data], cwd=root, timeout=30))
    actual = json.loads(subprocess.check_output([binary, data], cwd=root, timeout=30, env=dict(os.environ, PATH='')))
    assert path.read_bytes() == before
    for q, a, b in zip(queries, actual, expected, strict=True):
        if b['error'] is None:
            assert same_json(a, b), (q, a, b)
        else:
            assert a['rows'] is None and a['error'] and any(
                native in a['error'] and ref in b['error'] for native, ref in [
                    ('Empty projection', 'syntax error'), ('Unknown projection column', 'no such column'),
                    ('Composite primary keys require named values', 'Composite primary keys require an object value')
                ]), (q, a, b)
    assert len(queries) == 41
    print('All 41 compatibility queries matched the pinned projections and failures.')
    outcomes = [v for _, v in CASES]
    assert len(outcomes) == 25 and outcomes.count([]) == 4
    assert outcomes.count('empty') == 2 and outcomes.count('column') == 4
    assert len(DIFFERENCES) == 6
    print('25 projections matched Remix 3.5.0, including four misses or empty pages and six refusals.')
    print('Six differences checked separately for source names, aliases, sort order and scalar nulls.')


def build(root):
    subprocess.run([CLI, 'new', 'summary', '--sqlite'], cwd=root, check=True)
    app = root / 'summary'
    for file in ['sqlite/projection.blood', 'sqlite/projection_tests.blood']:
        assert (app / file).read_bytes() == (ROOT / file).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'PROJECTION.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/projection.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-projection-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
