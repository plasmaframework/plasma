"""Compare through-table reads with Remix and an independent row-by-row model."""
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
ORACLE = ROOT / 'framework/parity/blood-through.mjs'
CREATE = """
CREATE TABLE playlists(id INTEGER PRIMARY KEY, slug TEXT COLLATE NOCASE, label TEXT);
CREATE TABLE picks(id INTEGER PRIMARY KEY, owner TEXT COLLATE NOCASE, code TEXT COLLATE NOCASE,
                   track INTEGER, rank INTEGER, state TEXT);
CREATE TABLE songs(id INTEGER PRIMARY KEY, tag TEXT COLLATE NOCASE, score INTEGER, state TEXT);
CREATE TABLE albums(id TEXT PRIMARY KEY, tag TEXT, score INTEGER);
INSERT INTO playlists VALUES
  (1,'x','One'), (2,'X','Two'), (3,'x','Three'), (4,NULL,'Four'),
  (5,'','Five'), (6,'none','Six'), (7,'冬''s','Seven');
INSERT INTO picks VALUES
  (11,'x','j',1,8,'open'), (12,'x','j',1,8,'closed'), (13,'x','k',2,7,'open'),
  (14,'x',NULL,NULL,6,'open'), (15,'x','J',3,4,'open'), (16,'X','J',3,NULL,'open'),
  (17,'X','k',2,7,'closed'), (18,NULL,'k',2,1,'open'), (19,'','',4,0,'open'),
  (20,'other','1',5,1,'open'), (21,'冬''s','冬''s',6,9,NULL),
  (22,'X','1',1,4,'open'), (23,'x','dangling',99,1,'open');
INSERT INTO songs VALUES
  (1,'j',4,'open'), (2,'k',9,'closed'), (3,'J',8,'open'), (4,'',NULL,'open'),
  (5,'1',1,'open'), (6,'冬''s',4,NULL), (7,'j',10,'closed'), (8,'k',4,'open'),
  (9,NULL,12,'open'), (10,'K',11,'open');
INSERT INTO albums VALUES
  (NULL,'j',3), (NULL,'k',2), ('a','j',1), ('b','k',0);
"""
CHANGE = """
DELETE FROM picks WHERE id=12;
UPDATE picks SET owner='X' WHERE id=11;
UPDATE songs SET score=14 WHERE id=1;
INSERT INTO songs VALUES(11,'k',12,'open');
INSERT INTO playlists VALUES(8,'other','Eight');
"""
ASC = (('id', 'asc'),)
DESC = (('id', 'desc'),)
RANK = (('rank', 'desc'), *ASC)
SCORE = (('score', 'desc'), *DESC)


def page(sort=ASC, *, limit=200, offset=0, where=None):
    return dict(filters=[dict(name=k, value=v) for k, v in (where or {}).items()],
                sort=[dict(name=k, order=v) for k, v in sort], limit=limit, offset=offset)


def picks(source='slug', link='owner', order=RANK, **options):
    return dict(table='picks', target_key=source, foreign_key=link, page=page(order, **options))


def songs(source='code', link='tag', order=SCORE, table='songs', **options):
    return dict(table=table, target_key=source, foreign_key=link, page=page(order, **options))


def request(outer=None, inner=None, *, root=None, select=None):
    return dict(table='playlists', root=root or page(), outer=outer or picks(), inner=inner or songs(),
                select=[dict(name=k, column=v) for k, v in (select or {}).items()])


# A repeated link consumes two slots on the first page, one on the second.
# A target key can also lead to several distinct rows. Sort the union.
PAGES = [{}, dict(limit=2), dict(limit=2, offset=1), dict(limit=3, offset=1, where={'state': 'open'})]
SHAPES = [request(picks(**a), songs(source, link, **b)) for a in PAGES for b in PAGES
          for source, link in [('code', 'tag'), ('track', 'id')]]
MORE = [
    request(picks(order=DESC), songs(order=ASC), root=page(DESC, offset=1, limit=4)),
    request(picks(where={'state': None}), songs(where={'state': None})),
    request(picks(where={'rank': None})),
    request(picks(where={'state': 'unknown'})),
    request(picks(limit=0)),
    request(inner=songs(limit=0)),
    request(picks(offset=50)),
    request(inner=songs(offset=50)),
    request(root=page(where={'slug': None})),
    request(root=page(limit=0)),
    request(root=page(offset=9)),
    request(root=page(limit=1000), select={'slug': 'slug'}),
    request(select={'id': 'id', 'slug': 'slug', 'title': 'label'}),
    request(inner=songs('code', 'id')),
    request(inner=songs('track', 'tag')),
    request(picks('id', 'track'), songs('track', 'id')),
    request(picks('id', 'track'), songs(limit=1, offset=1)),
    request(picks(where={'code': None})),
    request(inner=songs(table='albums')),
    request(inner=songs(table='albums', offset=1, limit=1)),
]
ERRORS = [
    (request(picks(source='missing')), 'column'),
    (request(picks(link='missing')), 'column'),
    (request(inner=songs(source='missing')), 'column'),
    (request(inner=songs(link='missing')), 'column'),
    (request(picks(where={'missing': 'x'})), 'column'),
    (request(picks(order=(('oops', 'asc'),))), 'column'),
    (request(picks(order=(('rank', 'wrong'),))), 'direction'),
    (request(inner=songs(where={'missing': 'x'})), 'column'),
    (request(inner=songs(order=(('oops', 'asc'),))), 'column'),
    (request(inner=songs(order=(('score', 'wrong'),))), 'direction'),
    (request(inner=songs(where={'missing': 'x'}, limit=0)), 'column'),
]
# The locked implementation skips the target query after paging the bridge.
DIFFERENCES = [
    (request(picks(where={'state': 'missing'}), songs(where={'missing': 'x'})), 'column'),
    (request(picks(limit=0), songs(where={'missing': 'x'})), 'column'),
    (request(picks(offset=42), songs(order=(('missing', 'asc'),))), 'column'),
    (request(inner=songs(where={'missing': 'x'}), root=page(limit=0)), 'column'),
    (request(select={'id': 'id'}), 'missing'),
    (request(select={'id': 'id', 'playlist': 'slug'}), 'missing'),
    (request(root=page(limit=1001)), 'limit'),
    (request(picks(limit=1001)), 'limit'),
    (request(inner=songs(limit=1001)), 'limit'),
]
REOPEN = [request(), request(picks(limit=2), songs(offset=1, limit=1)),
          request(inner=songs('track', 'id')), request(inner=songs(table='albums')),
          request(picks(where={'state': 'open'}), songs(where={'state': 'open'}, limit=1))]


def model(data, spec):
    # Work one source at a time. Do not share the SQL or the grouping algorithm.
    def take(rows, options, *, unique=False):
        for term in options['filters']:
            rows = [r for r in rows if r[term['name']] == term['value']]
        for term in reversed(options['sort']):
            field = term['name']
            rows = sorted(rows, key=lambda r: (r[field] is not None, r[field]),
                          reverse=term['order'] == 'desc')
        if unique:
            found = {}
            for row in rows:
                found.setdefault(row['id'], row)
            rows = list(found.values())
        return rows[options['offset']:][:options['limit']]

    outer, inner = spec['outer'], spec['inner']
    out = []
    for row in take(data[spec['table']], spec['root']):
        if spec['select']:
            row = {s['name']: row[s['column']] for s in spec['select']}
        key = row.get(outer['target_key'])
        links = [r for r in data[outer['table']] if key is not None and r[outer['foreign_key']] == key]
        codes = [r[inner['target_key']] for r in take(links, outer['page'])]
        targets = [r for r in data[inner['table']] if r[inner['foreign_key']] is not None
                   and r[inner['foreign_key']] in codes]
        out.append(dict(row, items=take(targets, inner['page'], unique=True)))
    return out


def check(answers, corpus, data):
    classes = {'column': r'unknown (predicate |list |relation )?column|no such column',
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
    (root / '.through-test').touch()
    assert len(SHAPES + MORE) == 52 and len(ERRORS) == 11
    assert len(REOPEN) == 5 and len(DIFFERENCES) == 9
    for edits, successes, refused, different in [(CREATE, SHAPES + MORE, ERRORS, DIFFERENCES),
                                                 (CHANGE, REOPEN, [], [])]:
        with closing(sqlite3.connect(path)) as db:
            db.row_factory = sqlite3.Row
            db.executescript(edits)
            data = {name: [dict(r) for r in db.execute('SELECT * FROM ' + name)]
                    for name in ('playlists', 'picks', 'songs', 'albums')}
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
    print('68 through relation cases including eleven refusals and five reads after edits.')
    print('Nine separate differences for empty inputs, missing keys and page limits.')


def build(root):
    subprocess.run([CLI, 'new', 'playlists', '--sqlite'], cwd=root, check=True)
    app = root / 'playlists'
    for name in ['relations', 'nested', 'through']:
        for suffix in ['', '_tests']:
            file = f'sqlite/{name}{suffix}.blood'
            assert (ROOT / file).read_bytes() == (app / file).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    guide, = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'THROUGH.md').read_text(), re.DOTALL)
    (app / 'app/guide_tests.blood').write_text(guide + '\n')
    shutil.copyfile(ROOT / 'tests/through.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-through-') as tmp:
        home = Path(tmp).resolve()
        compare(home, build(home))
