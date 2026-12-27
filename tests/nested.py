"""Compare two levels of eager loading with Remix and an independent row-by-row model."""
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
ORACLE = ROOT / 'framework/parity/blood-related-nested.mjs'
CREATE = """
CREATE TABLE teams (id INTEGER PRIMARY KEY, slug TEXT COLLATE NOCASE, label TEXT);
CREATE TABLE cards (id INTEGER PRIMARY KEY, owner TEXT COLLATE NOCASE, rank INTEGER, state TEXT);
CREATE TABLE replies (id INTEGER PRIMARY KEY, card INTEGER, score INTEGER, state TEXT);
INSERT INTO teams VALUES
  (1,'x','One'), (2,'X','Two'), (3,'x','Three'), (4,NULL,'Four'),
  (5,'','Five'), (6,'none','Six'), (7,'冬''s','Seven');
INSERT INTO cards VALUES
  (11,'x',3,'open'), (12,'x',3,'closed'), (13,'x',1,'open'), (14,'X',2,'closed'),
  (15,'X',NULL,'open'), (16,NULL,3,'open'), (17,'',0,'open'), (18,'other',1,'open'),
  (19,'冬''s',9,NULL);
INSERT INTO replies VALUES
  (21,11,1,'open'), (22,11,2,'open'), (23,11,2,'closed'), (24,12,1,'open'),
  (25,13,3,'closed'), (26,14,NULL,'open'), (27,14,9,'open'), (28,15,0,'open'),
  (29,17,0,'closed'), (30,NULL,4,'open'), (31,99,3,'open'), (32,19,9,NULL);
"""
CHANGE = """
DELETE FROM cards WHERE id=12;
UPDATE cards SET owner='X' WHERE id=11;
UPDATE replies SET score=4 WHERE id=26;
INSERT INTO replies VALUES(33,13,5,'open');
INSERT INTO teams VALUES(8,'other','Eight');
"""
ASC = (('id', 'asc'),)
DESC = (('id', 'desc'),)
RANK = (('rank', 'desc'), *ASC)
SCORE = (('score', 'desc'), *DESC)
KINDS = ('hasMany', 'hasOne', 'belongsTo')


def page(sort=ASC, *, limit=200, offset=0, where=None):
    return dict(filters=[dict(name=k, value=v) for k, v in (where or {}).items()],
                sort=[dict(name=k, order=v) for k, v in sort], limit=limit, offset=offset)


def edge(kind, table, source, link, order, **options):
    foreign, target = (source, link) if kind == 'belongsTo' else (link, source)
    return dict(kind=kind, table=table, foreign_key=foreign, target_key=target, page=page(order, **options))


def cards(kind='hasMany', order=RANK, **options):
    return edge(kind, 'cards', 'slug', 'owner', order, **options)


def replies(kind='hasMany', order=SCORE, **options):
    return edge(kind, 'replies', 'id', 'card', order, **options)


def parent(**options):
    return edge('belongsTo', 'teams', 'owner', 'slug', DESC, **options)


def note(**options):
    return edge('belongsTo', 'cards', 'card', 'id', ASC, **options)


def request(outer=None, inner=None, *, source='teams', root=None, select=None):
    return dict(table=source, root=root or page(), outer=outer or cards(), inner=inner or replies(),
                select=[dict(name=k, column=v) for k, v in (select or {}).items()])


# Named shape and sort choices are independent of the application's SQL.
SHAPES = [request(cards(a, **opts), replies(b, **opts)) for a in KINDS for b in KINDS
          for opts in ({}, dict(limit=1), dict(limit=1, offset=1))]
MORE = [
    request(cards(where={'state': 'open'}), replies(where={'state': 'open'})),
    request(cards(where={'state': None}), replies(where={'state': None})),
    request(cards(where={'rank': None})),
    request(cards(where={'state': 'unknown'})),
    request(cards(limit=0)),
    request(inner=replies(limit=0)),
    request(cards('hasOne', limit=0), replies('hasOne', limit=0)),
    request(cards(order=ASC), replies(order=ASC), root=page(DESC, offset=1, limit=4)),
    request(root=page(where={'slug': None})),
    request(root=page(limit=0)),
    request(root=page(offset=9)),
    request(root=page(limit=1000), select={'slug': 'slug'}),
    request(select={'id': 'id', 'slug': 'slug', 'title': 'label'}),
    request(parent(), cards(), source='cards'),
    request(parent(offset=1), cards(limit=1, offset=1), source='cards'),
    request(parent(), cards('hasOne'), source='cards', root=page(DESC, offset=1, limit=6)),
    request(note(), parent(), source='replies'),
    request(cards(), parent(offset=1)),
    request(cards(order=ASC), parent(), root=page(DESC)),
]
ERRORS = [
    (request(cards(where={'missing': 'x'})), 'column'),
    (request(cards(order=(('oops', 'asc'),))), 'column'),
    (request(inner=replies(order=(('score', 'wrong'),))), 'direction'),
    (request(inner=replies(order=(('oops', 'asc'),))), 'column'),
    (request(inner=replies(where={'missing': 'x'})), 'column'),
    (request(cards(limit=0), replies(where={'missing': 'x'})), 'column'),
    (request(cards(offset=42), replies(order=(('missing', 'asc'),))), 'column'),
    (request(inner=replies(where={'missing': 'x'}, limit=0)), 'column'),
    (request(cards(where={'unknown': 'no'}), root=page(where={'slug': None})), 'column'),
]
# The locked adapter applies its related predicates only with nonempty input.
# It also allows an omitted source key and page sizes above the native bound.
DIFFERENCES = [
    (request(cards(where={'state': 'missing'}), replies(where={'missing': 'x'})), 'column'),
    (request(cards(where={'state': 'missing'}), replies(order=(('missing', 'asc'),))), 'column'),
    (request(inner=replies(where={'missing': 'x'}), root=page(limit=0)), 'column'),
    (request(select={'id': 'id'}), 'missing'),
    (request(select={'id': 'id', 'team': 'slug'}), 'missing'),
    (request(root=page(limit=1001)), 'limit'),
    (request(cards(limit=1001)), 'limit'),
    (request(inner=replies(limit=1001)), 'limit'),
]
REOPEN = [request(), request(cards('hasOne'), replies(limit=2)),
          request(note(), parent(), source='replies'), request(parent(), cards(), source='cards')]


def model(data, spec):
    # Filter and sort one parent's rows at a time without a join or a window.
    def take(rows, options):
        for term in options['filters']:
            rows = [r for r in rows if r[term['name']] == term['value']]
        for term in reversed(options['sort']):
            field = term['name']
            rows = sorted(rows, key=lambda r: (r[field] is not None, r[field]),
                          reverse=term['order'] == 'desc')
        return rows[options['offset']:][:options['limit']]

    def group(row, edge, child=None):
        source, link = edge['target_key'], edge['foreign_key']
        if edge['kind'] == 'belongsTo':
            source, link = link, source
        key = row.get(source)
        matches = [r for r in data[edge['table']] if key is not None and r[link] == key]
        rows = take(matches, edge['page'])
        if child:
            rows = [dict(r, related=group(r, child)) for r in rows]
        if edge['kind'] == 'hasMany':
            return rows
        return rows[0] if rows else None

    out = []
    for row in take(data[spec['table']], spec['root']):
        if spec['select']:
            row = {s['name']: row[s['column']] for s in spec['select']}
        out.append(dict(row, items=group(row, spec['outer'], spec['inner'])))
    return out


def check(answers, corpus, data):
    classes = {'column': r'unknown (predicate |list )?column|no such column',
               'direction': r'^invalid order by direction',
               'limit': r'^List limit exceeds 1000 rows$', 'missing': r'^Missing relation source column$'}
    for ans, (spec, reason) in zip(answers, corpus, strict=True):
        if reason:
            assert ans['rows'] is None and re.search(classes[reason], ans['error'], re.I), (spec, ans)
        else:
            expected = model(data, spec)
            assert ans['error'] is None and same_json(ans['rows'], expected), (spec, ans, expected)


def compare(root, binary):
    path = root / 'fixture.sqlite'
    (root / '.nested-test').touch()
    assert len(SHAPES + MORE) == 46 and len(ERRORS) == 9
    assert len(REOPEN) == 4 and len(DIFFERENCES) == 8
    for edits, successes, refused, different in [(CREATE, SHAPES + MORE, ERRORS, DIFFERENCES),
                                                 (CHANGE, REOPEN, [], [])]:
        with closing(sqlite3.connect(path)) as db:
            db.row_factory = sqlite3.Row
            db.executescript(edits)
            data = {name: [dict(r) for r in db.execute('SELECT * FROM ' + name)]
                    for name in ('teams', 'cards', 'replies')}
        expected = [(req, None) for req in successes] + refused
        content = path.read_bytes()
        for native, run in [(False, ['node', ORACLE]), (True, [binary])]:
            extra = different if native else [(req, None) for req, _ in different]
            corpus = expected + extra
            for i in range(0, len(corpus), 16):
                batch = corpus[i:i+16]
                payload = json.dumps([spec for spec, _ in batch], ensure_ascii=False)
                raw = subprocess.check_output([*run, payload], cwd=root, timeout=30,
                                              env=dict(os.environ, TZ='UTC'))
                assert path.read_bytes() == content
                check_rows(check, json.loads(raw), batch, data)
    print('59 nested relation cases including nine refusals and four reads after edits.')
    print('Eight separate differences for empty sources, missing keys and page limits.')


def build(root):
    subprocess.run([CLI, 'new', 'boards', '--sqlite'], cwd=root, check=True)
    app = root / 'boards'
    for name in ['relations', 'nested']:
        for suffix in ['', '_tests']:
            file = f'sqlite/{name}{suffix}.blood'
            assert (ROOT / file).read_bytes() == (app / file).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    guide, = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'NESTED.md').read_text(), re.DOTALL)
    (app / 'app/guide_tests.blood').write_text(guide + '\n')
    shutil.copyfile(ROOT / 'tests/nested.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-nested-') as tmp:
        home = Path(tmp).resolve()
        compare(home, build(home))
