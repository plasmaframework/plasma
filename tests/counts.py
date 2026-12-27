"""Compare filtered count and existence on a generated SQLite starter and locked Remix."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-counts.mjs'
CREATE = """
CREATE TABLE "in""box" (
    id INTEGER PRIMARY KEY, team TEXT COLLATE NOCASE, "due day" TEXT,
    "score""raw" REAL, rank INTEGER, token BLOB, opened TEXT
);
"""
SEED = """
INSERT INTO "in""box" VALUES
    (1,'North','Mon',2.5,3,X'00FF',NULL),(2,'NORTH','Mon',0.5,0,X'',''),
    (3,'North','Tue',2.5,3,X'00FF','Sat'),(4,'South','Mon',NULL,-1,NULL,NULL),
    (5,'South',NULL,-1.5,3,X'00FF',NULL),(6,'O''Neil','Tue',2.5,0,X'FE','Sun'),
    (7,'雪','',0.0,NULL,X'FE',''),(8,'',NULL,NULL,NULL,X'',NULL);
"""
CHANGE = """
UPDATE "in""box" SET opened='Fri' WHERE id=1;
DELETE FROM "in""box" WHERE id=2;
UPDATE "in""box" SET team='West' WHERE id=3;
"""


def case(total, *pairs, paged=False):
    fields = [dict(name=k, text=v if isinstance(v, str) else None,
                   number=v if isinstance(v, int) else None, real=v if isinstance(v, float) else None,
                   blob=list(v) if isinstance(v, bytes) else None) for k, v in pairs]
    return dict(filter=fields, paged=paged), total


EMPTY = [case(0), case(0, ('id', 1)), case(0, ('opened', None))]
SCORE = 'score"raw'
NORTH, SOUTH = ('team', 'north'), ('team', 'South')
UNREAD = ('opened', None)
TOKEN = ('token', b'\0\xff')
CASES = [
    case(8),
    case(3, NORTH),
    case(2, NORTH, ('due day', 'Mon')),
    case(1, NORTH, UNREAD),
    case(2, SOUTH, UNREAD),
    case(1, ('team', "O'Neil")),
    case(1, ('team', '雪')),
    case(1, ('team', '')),
    case(4, UNREAD),
    case(2, ('opened', '')),
    case(2, ('due day', None)),
    case(3, (SCORE, 2.5)),
    case(1, (SCORE, -1.5)),
    case(2, (SCORE, None)),
    case(3, TOKEN),
    case(2, ('token', b'')),
    case(1, ('token', None)),
    case(0, ('token', b'\xff')),
    case(1, TOKEN, (SCORE, 2.5), ('due day', 'Mon')),
    case(2, ('rank', 0)),
    case(1, ('rank', -1)),
    case(2, ('rank', None)),
    case(0, SOUTH, ('rank', None)),
    case(0, NORTH, ('rank', -1)),
    case(1, ('id', 1), UNREAD),
    case(0, ('team', 'Absent')),
    case(0, ('id', 9000)),
    case(8, paged=True),
    case(3, NORTH, paged=True),
    case(0, ('id', 9000), paged=True),
    case('column', ('missing', None)),
    case('column', ('TEAM', 'North')),
    case('column', ('other.id', 1)),
    case('column', ('team ', 'South'), paged=True),
]
REOPEN = [
    case(1008),
    case(1001, ('team', 'Bulk'), paged=True),
    case(1, NORTH),
    case(0, NORTH, UNREAD),
    case(501, ('team', 'Bulk'), UNREAD),
    case(504, UNREAD),
    case(0, ('id', 2)),
    case(1, ('team', 'West')),
    case(1, ('token', b'')),
]
# The second result is the Remix count. Plasma requires exact catalogue names
# and at most one equality value for each field.
DIFFERENCES = [
    (case('column', ('in"box.team', 'north')), 3),
    (case('duplicate', NORTH, SOUTH), 0),
    (case('duplicate', NORTH, ('team', 'NORTH')), 3),
]


def check(answers, corpus, reference):
    for item, (request, expected) in zip(answers, corpus, strict=True):
        assert set(item) == {'count', 'exists'}
        for terminal in ('count', 'exists'):
            value = item[terminal]
            assert set(value) == {'value', 'error'}, item
            if isinstance(expected, str):
                pattern = 'unknown predicate column|no such column' if reference else {
                    'column': 'unknown list column', 'duplicate': 'duplicate list filter',
                }[expected]
                assert value['value'] is None and re.search(pattern, value['error'], re.I), (item, request)
                continue
            wanted = expected if terminal == 'count' else expected > 0
            assert type(value['value']) is type(wanted), (item, request)
            assert value == dict(value=wanted, error=None), (request, item, wanted)


def compare(root, binary):
    (root / '.counts-test').touch()
    path = root / 'fixture.sqlite'
    for script, corpus in ((CREATE, EMPTY), (SEED, CASES), (CHANGE, REOPEN)):
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(script)
            if script == CHANGE:
                db.executemany('INSERT INTO "in""box"(team, opened) VALUES (?, ?)',
                               [('Bulk', 'Fri' if i % 2 else None) for i in range(1001)])
            assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
        before = path.read_bytes()
        variants = DIFFERENCES if script == SEED else []
        source = corpus + [test for test, _ in variants]
        reference = corpus + [(test, count) for (test, _), count in variants]
        data = json.dumps([test for test, _ in source])
        for command, expected, is_reference in [(['node', ORACLE], reference, True), ([binary], source, False)]:
            env = None if is_reference else dict(os.environ, PATH='')
            raw = subprocess.check_output([*command, data], cwd=root, timeout=30, env=env)
            assert path.read_bytes() == before, command
            check(json.loads(raw), expected, is_reference)
    outcomes = [v for _, v in EMPTY + CASES + REOPEN]
    assert len(outcomes) == 46 and len(DIFFERENCES) == 3
    assert sum(isinstance(v, str) for v in outcomes) == 4
    print('46 count and existence pairs matched Remix 3.5.0, including four refused filters.')
    print('Three filter differences checked separately for qualification and repeated fields.')


def build(root):
    subprocess.run([CLI, 'new', 'totals', '--sqlite'], cwd=root, check=True)
    app = root / 'totals'
    for file in ['sqlite/counts.blood', 'sqlite/counts_tests.blood', 'sqlite/find_many.blood']:
        assert (app / file).read_bytes() == (ROOT / file).read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'COUNTS.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/counts.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-counts-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
