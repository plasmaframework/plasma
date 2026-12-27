"""Direct relation reads through the locked Remix and generated Plasma SQLite APIs."""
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
ORACLE = ROOT / 'framework/parity/blood-relations.mjs'
CREATE = """
CREATE TABLE people (id INTEGER PRIMARY KEY, slug TEXT, label TEXT NOT NULL);
CREATE TABLE "po""sts" (
    id INTEGER PRIMARY KEY, "person""id" INTEGER, author TEXT, rank INTEGER, status TEXT
);
INSERT INTO people VALUES
    (1,'north','North'), (2,'O''Neil','South'), (3,'雪','East'),
    (4,'','West'), (5,NULL,'Empty');
INSERT INTO "po""sts" VALUES
    (11,1,'north',1,'open'), (12,2,'O''Neil',3,'closed'),
    (13,1,'north',2,NULL), (14,1,'north',2,'open'),
    (15,2,'O''Neil',2,'open'), (16,NULL,NULL,4,NULL),
    (17,90,'missing',4,'open'), (18,3,'雪',NULL,'open'),
    (19,2,'O''Neil',1,NULL), (20,NULL,'',NULL,'closed');
"""
CHANGE = """
DELETE FROM "po""sts" WHERE id=13;
UPDATE "po""sts" SET "person""id"=2, author='O''Neil' WHERE id=14;
UPDATE people SET slug='snow' WHERE id=3;
INSERT INTO "po""sts" VALUES (21,4,'',5,'open');
"""
RANKED = [('rank', 'desc'), ('id', 'asc')]
TEXT = dict(foreign_key='author', target_key='slug')
MANY = [[11, 13, 14], [12, 15, 19], [18], [], []]
AUTHORS = [1, 2, 1, 1, 2, None, None, 3, 2, None]


def case(wanted, kind='hasMany', *, foreign_key='person"id', target_key='id', where=None,
         order=(('id', 'asc'),), offset=0, limit=200, source_limit=200,
         source_offset=0, source_direction='asc'):
    fields = [dict(name=k, text=v if isinstance(v, str) else None,
                   number=v if isinstance(v, int) else None) for k, v in (where or {}).items()]
    terms = [dict(name=name, direction=direction) for name, direction in order]
    return dict(kind=kind, foreign_key=foreign_key, target_key=target_key, filter=fields,
                order_by=terms, offset=offset, limit=limit, source_limit=source_limit,
                source_offset=source_offset, source_direction=source_direction), wanted


CASES = [
    case(MANY),
    case([[13, 14, 11], [12, 15, 19], [18], [], []], order=RANKED),
    case([[14], [15], [], [], []], order=RANKED, offset=1, limit=1),
    case([[13], [12], [18], [], []], order=RANKED, limit=1),
    case([[], [], [], [], []], limit=0),
    case([[], [], [], [], []], offset=10),
    case([[11, 14], [15], [18], [], []], where={'status': 'open'}),
    case([[13], [19], [], [], []], where={'status': None}),
    case([[14], [15], [], [], []], where={'status': 'open', 'rank': 2}),
    case([[18], [12, 15, 19]], source_direction='desc', source_limit=2, source_offset=2),
    case([], source_limit=0),
    case([], source_offset=5),
    case([*MANY[:3], [20], []], **TEXT),
    case([[11], [], [], [], []], where={'author': 'north'}, limit=1),
    case([[], [12, 15, 19], [], [], []], where={'person"id': 2}),
    case([[11, 13, 14], [], [], [], []], where={'person"id': 1}),
    case([[], [], [], [], []], where={'person"id': None}),
    case([[], [], [], [], []], where={'person"id': 90}),
    case([11, 12, 18, None, None], 'hasOne'),
    case([13, 12, 18, None, None], 'hasOne', order=RANKED),
    case([14, 15, None, None, None], 'hasOne', order=RANKED, offset=1),
    case([None] * 5, 'hasOne', limit=0),
    case([11, 12, 18, 20, None], 'hasOne', **TEXT),
    case(AUTHORS, 'belongsTo'),
    case([*AUTHORS[:-1], 4], 'belongsTo', **TEXT),
    case([None, 2, None, None, 2, None, None, None, 2, None], 'belongsTo', where={'label': 'South'}),
    case([None] * 10, 'belongsTo', offset=1),
    case([None], 'belongsTo', source_limit=1, source_offset=5),
    case([3, None, None], 'belongsTo', source_limit=3, source_offset=2, source_direction='desc'),
    case('column', foreign_key='absent'),
    case('column', 'hasOne', target_key='ID'),
    case('column', 'belongsTo', foreign_key='id.invalid'),
    case('column', 'belongsTo', target_key='name'),
    case('column', where={'state': 'closed'}),
    case('column', order=[('elsewhere.id', 'asc')]),
    case('direction', order=[('id', 'ascending')]),
]
REOPEN = [
    case([[11], [12, 14, 15, 19], [18], [21], []]),
    case([11, 12, 18, 21, None], 'hasOne', order=RANKED),
    case([1, 2, 2, 2, None, None, 3, 2, None, 4], 'belongsTo'),
    case([1, 2, 2, 2, None, None, None, 2, 4, 4], 'belongsTo', **TEXT),
]

# Exact grouping survives a broad SQL collation. The slug "alpha" occurs twice,
# "aLpHa" has no exact parent and the string "null" differs from SQL NULL.
EDGE_SQL = """
CREATE TABLE people (id INTEGER PRIMARY KEY, slug TEXT COLLATE NOCASE, label TEXT NOT NULL);
CREATE TABLE "po""sts" (
    id INTEGER PRIMARY KEY, "person""id" INTEGER, author TEXT COLLATE NOCASE, rank INTEGER, status TEXT
);
INSERT INTO people VALUES
    (1,'alpha','One'), (2,'ALPHA','Two'), (3,'alpha','Three'), (4,'null','Four'),
    (5,NULL,'Five'), (6,'東::"west"','Six'), (7,'1','Seven'), (8,'stray','Eight');
INSERT INTO "po""sts" VALUES
    (31,1,'alpha',NULL,'open'), (32,2,'ALPHA',3,'open'), (33,1,'alpha',3,'closed'),
    (34,3,'alpha',3,'open'), (35,5,NULL,NULL,NULL), (36,4,'null',NULL,NULL),
    (37,6,'東::"west"',-1,'open'), (38,2,'aLpHa',99,'open'), (39,2,'ALPHA',NULL,'closed'),
    (40,3,'alpha',1,'open'), (41,7,'1',0,'open'), (42,NULL,'stray',0,'open');
"""
TEXT_ROWS = [[31, 33, 34, 40], [32, 39], [31, 33, 34, 40], [36], [], [37], [41], [42]]
DESC = [('id', 'desc')]
NULLS_FIRST = [('rank', 'aSc'), ('id', 'DESC')]
EDGES = [
    case(TEXT_ROWS, **TEXT),
    case([[31, 40, 34, 33], [39, 32], [31, 40, 34, 33]],
         **TEXT, order=NULLS_FIRST, source_limit=3),
    case([[40, 34], [], [40, 34]], **TEXT, where={'status': 'open'},
         order=NULLS_FIRST, source_limit=3, offset=1, limit=2),
    case([[31], [39], [31], [36], [], [], [], []], **TEXT, where={'rank': None}),
    case([[], [], [], [36], [], [], [], []], **TEXT, where={'author': 'null'}),
    # The explicit filter uses NOCASE. The link itself still groups by exact case.
    case([[31, 34, 40], [32], [31, 34, 40], [], [], [], [], []], **TEXT,
         where={'author': 'aLpHa', 'status': 'open'}),
    case([33, 39, 33, None, None, None, None, None], 'hasOne', **TEXT,
         order=[('rank', 'dEsC'), ('id', 'DESC')], offset=1, limit=1),
    case([3, 2, 3, 3, None, 4, 6, None, 2, 3, 7, 8], 'belongsTo', **TEXT, order=DESC),
    case([1, None, 1, 1, None, None, None, None, None, 1, None, None],
         'belongsTo', **TEXT, order=DESC, offset=1),
    # Column affinity can match text '1' against integer 1 in SQL. The driver's
    # grouping uses typed keys and therefore yields no exact links.
    case([[] for _ in range(8)], target_key='slug'),
    case([None] * 12, 'belongsTo', target_key='slug'),
    case('column', 'belongsTo', foreign_key='person"id ', source_limit=0),
    case('column', **TEXT, where={'bad': 1}, source_limit=1, source_offset=4),
    case('direction', **TEXT, order=[('id', ' asc')], limit=0),
]

# Native input and expectation, followed by the pinned driver's expected result.
# A missing source page stops the driver before target modifiers are applied.
DIFFERENCES = [
    (case('column', **TEXT, where={'missing': 1}, source_limit=0), []),
    (case('column', **TEXT, order=[('elsewhere.id', 'asc')], source_offset=8), []),
    (case('direction', **TEXT, order=[('id', 'ascending')], source_limit=0), []),
    (case('limit', **TEXT, limit=1001), TEXT_ROWS),
    (case('limit', **TEXT, source_limit=1001), TEXT_ROWS),
    # This source has exactly one match. No implicit ordering is assumed.
    (case('order', **TEXT, order=(), source_limit=1, source_offset=5), [[37]]),
    (case('column', 'belongsTo', **TEXT, where={'people.id': 3}),
     [3, None, 3, 3, None, None, None, None, None, 3, None, None]),
]


def check(answers, corpus, people, posts):
    errors = {'column': 'unknown (predicate |relation |list )?column|no such column',
              'direction': 'invalid order by direction',
              'limit': '^List limit exceeds 1000 rows$', 'order': '^Expected an explicit list order$'}
    for answer, (request, expected) in zip(answers, corpus, strict=True):
        if isinstance(expected, str):
            assert answer['rows'] is None and re.search(errors[expected], answer['error'], re.I), (request, answer)
            continue
        source, target = (posts, people) if request['kind'] == 'belongsTo' else (people, posts)
        ids = sorted(source, reverse=request['source_direction'] == 'desc')
        ids = ids[request['source_offset']:][:request['source_limit']]
        rows = []
        for sid, related in zip(ids, expected, strict=True):
            if isinstance(related, list):
                result = [target[k] for k in related]
            else:
                result = None if related is None else target[related]
            rows.append(dict(source[sid], related=result))
        assert same_json(answer, dict(error=None, rows=rows)), (request, answer, rows)


def compare(root, binary):
    edge = root / 'edge'
    edge.mkdir()
    runs = [(root, CREATE, CASES, []), (root, CHANGE, REOPEN, []), (edge, EDGE_SQL, EDGES, DIFFERENCES)]
    for folder, script, corpus, differences in runs:
        (folder / '.relations-test').touch()
        path = folder / 'fixture.sqlite'
        with closing(sqlite3.connect(path)) as db:
            db.executescript(script)
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            db.row_factory = sqlite3.Row
            people = {r['id']: dict(r) for r in db.execute('SELECT * FROM people')}
            posts = {r['id']: dict(r) for r in db.execute('SELECT * FROM "po""sts"')}
        before = path.read_bytes()
        native = corpus + [pair for pair, _ in differences]
        reference = corpus + [(request, expected) for (request, _), expected in differences]
        data = json.dumps([request for request, _ in native])
        for command, env, expected in [(['node', ORACLE], None, reference),
                                       ([binary], dict(os.environ, PATH=''), native)]:
            raw = subprocess.check_output([*command, data], cwd=folder, timeout=30, env=env)
            assert path.read_bytes() == before, command
            check_rows(check, json.loads(raw), expected, people, posts)
    assert len(CASES + REOPEN) == 40
    assert sum(isinstance(expected, str) for _, expected in CASES + REOPEN) == 7
    assert len(EDGES) == 14 and len(DIFFERENCES) == 7
    assert sum(isinstance(expected, str) for _, expected in EDGES) == 3
    print('54 direct relations matched Remix 3.5.0, including ten refusals and four reads after edits.')
    print('Seven differences checked separately for empty sources, page bounds, order and qualified predicates.')


def build(root):
    subprocess.run([CLI, 'new', 'inbox', '--sqlite'], cwd=root, check=True)
    app = root / 'inbox'
    for file in ['sqlite/relations.blood', 'sqlite/relations_tests.blood']:
        assert (app / file).read_bytes() == (ROOT / file).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'RELATIONS.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/relations.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-relations-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
