"""Compare ordered, bounded SQLite reads against the pinned Remix driver."""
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
ORACLE = ROOT / 'framework/parity/blood-find-many.mjs'
RANK = 'rank"by'
LATEST = [(RANK, 'desc'), ('id', 'asc')]
CREATE = """
CREATE TABLE "in""box" (
    id INTEGER PRIMARY KEY, team TEXT NOT NULL,
    status TEXT, "rank""by" INTEGER, "due day" TEXT
);
INSERT INTO "in""box" VALUES
    (1,'North','todo',3,'Mon'),(2,'North',NULL,5,'Tue'),(3,'North','todo',5,'Tue'),
    (4,'South','todo',5,'Mon'),(5,'South','done',NULL,'Tue'),(6,'North','O''Neil',3,''),
    (7,'North',NULL,NULL,NULL),(8,'South','todo',5,NULL),(9,'North','todo',5,'Wed'),
    (10,'雪','',0,'Mon');
"""
CHANGE = """
UPDATE "in""box" SET "rank""by"=6 WHERE id=1;
DELETE FROM "in""box" WHERE id=3;
UPDATE "in""box" SET status='todo' WHERE id=7;
INSERT INTO "in""box" VALUES(11,'South',NULL,5,'Tue');
"""


def page(expected, where=None, order=(('id', 'asc'),), limit=200, offset=0):
    fields = [dict(name=name, text=v if isinstance(v, str) else None,
                   number=v if isinstance(v, int) else None) for name, v in (where or {}).items()]
    ordering = [dict(name=name, direction=direction) for name, direction in order]
    return dict(filter=fields, order_by=ordering, limit=limit, offset=offset), expected


CASES = [
    page(list(range(1, 11))),
    page([10, 9, 8], order=[('id', 'DESC')], limit=3),
    page([2, 3, 4, 8, 9, 1, 6, 10, 5, 7], order=LATEST),
    page([7, 5, 10, 6, 1, 9, 8, 4, 3, 2], order=[(RANK, 'aSc'), ('id', 'dEsC')], limit=1000),
    page([2, 3], {'team': 'North'}, LATEST, 2),
    page([9, 1], {'team': 'North'}, LATEST, 2, 2),
    page([6, 7], {'team': 'North'}, LATEST, 2, 4),
    page([], {'team': 'North'}, LATEST, 2, 6),
    page([], limit=0),
    page([], offset=1000),
    page([3, 9, 1], {'team': 'North', 'status': 'todo'}, LATEST),
    page([2, 3, 9], {RANK: 5, 'team': 'North'}),
    page([2], {'team': 'North', 'status': None, RANK: 5}),
    page([2, 7], {'status': None}),
    page([5, 7], {RANK: None}),
    page([8], {'due day': None, 'status': 'todo'}),
    page([2, 3, 5], {'due day': 'Tue'}),
    page([10], {'status': ''}),
    page([10], {'team': '雪', RANK: 0}),
    page([6], {'status': "O'Neil"}),
    page([], {'team': 'South', 'status': 'todo', 'id': 1}),
    page('column', {'absent': 'test'}),
    page('column', {'TEAM': 'North'}),
    page('column', {'other.id': 1}),
    page('column', order=[('other.id', 'asc')]),
    page('direction', order=[('id', 'sideways')]),
    page('direction', order=[(RANK, 'desc'), ('id', ' asc')]),
]
REOPEN = [
    page([1, 2, 4, 8, 9, 11, 6, 10, 5, 7], order=LATEST),
    page([1, 9, 7], {'team': 'North', 'status': 'todo'}, LATEST),
    page([2, 11], {'status': None}),
    page([4, 5], limit=2, offset=2),
    page([], {'id': 3}),
]


def check(answer, corpus, rows):
    errors = {'column': 'unknown predicate column|no such column|unknown list column',
              'direction': 'invalid order by direction'}
    for actual, (request, expected) in zip(answer, corpus, strict=True):
        if isinstance(expected, str):
            assert actual['rows'] is None and re.search(errors[expected], actual['error'], re.I), (request, actual)
        else:
            wanted = dict(error=None, rows=[rows[i] for i in expected])
            assert same_json(actual, wanted), (request, actual, wanted)


def compare(root, binary):
    (root / '.list-test').touch()
    path = root / 'fixture.sqlite'
    for script, corpus in [(CREATE, CASES), (CHANGE, REOPEN)]:
        with closing(sqlite3.connect(path)) as db:
            db.executescript(script)
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            db.row_factory = sqlite3.Row
            rows = {r['id']: dict(r) for r in db.execute('SELECT * FROM "in""box"')}
        before = path.read_bytes()
        data = json.dumps([request for request, _ in corpus])
        for command, env in [(['node', ORACLE], None), ([binary], dict(os.environ, PATH=''))]:
            raw = subprocess.check_output([*command, data], cwd=root, timeout=30, env=env)
            assert path.read_bytes() == before, command
            check_rows(check, json.loads(raw), corpus, rows)
    outcomes = [v for _, v in CASES + REOPEN]
    assert len(outcomes) == 32 and outcomes.count([]) == 5
    assert sum(isinstance(v, str) for v in outcomes) == 6
    print('32 ordered pages matched Remix 3.5.0, including five empty lists and six refusals.')


def build(root):
    subprocess.run([CLI, 'new', 'inbox', '--sqlite'], cwd=root, check=True)
    app = root / 'inbox'
    for file in ['sqlite/find_many.blood', 'sqlite/find_many_tests.blood']:
        assert (app / file).read_bytes() == (ROOT / file).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'FIND-MANY.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/find_many.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-list-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
