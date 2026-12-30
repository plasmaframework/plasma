"""Compare direct, nested and through composite links in a generated app."""
from contextlib import closing
import itertools
import json
import os
from pathlib import Path
import sqlite3
import subprocess
from tempfile import TemporaryDirectory

from differential import generated, PARITY
from typed_values import same_json

CREATE = """
CREATE TABLE shelves(id INTEGER, tenant TEXT COLLATE NOCASE, label TEXT, PRIMARY KEY(tenant,id));
CREATE TABLE books(id INTEGER, owner TEXT COLLATE NOCASE, shelf INTEGER, code TEXT, score INTEGER, PRIMARY KEY(owner,id));
CREATE TABLE notes(tenant TEXT, id INTEGER, code TEXT COLLATE NOCASE, rank INTEGER, PRIMARY KEY(tenant,id));
INSERT INTO shelves VALUES (1,'a','first'),(1,'B','another'),(2,'a','second'),(1,'e','empty'),(3,NULL,'null');
INSERT INTO books VALUES (7,'a',1,'X',10),(9,'a',1,'Y',9),(8,'a',1,'X',5),(1,'a',2,'X',6),
    (7,'B',1,'X',8),(8,'B',1,'Y',9),(11,'A',1,'X',12),(6,NULL,3,'Z',3),(3,'a',NULL,NULL,2);
INSERT INTO notes VALUES ('a',1,'X',10),('a',2,'X',9),('a',3,'Y',2),('a',4,'x',11),
    ('B',1,'X',5),('B',2,'Y',3),('B',3,'X',7),('a',NULL,'X',22),('a',NULL,'Y',19),(NULL,2,'Z',5);
"""
CHANGE = """
UPDATE books SET code='Y', score=23 WHERE id=7 AND owner='a';
DELETE FROM notes WHERE tenant='B' AND id=1;
INSERT INTO notes VALUES('a',6,'Y',12);
"""


def corpus():
    for kind, direction, (limit, offset), (take, skip), flag in itertools.product(
        ('hasMany', 'hasOne', 'belongsTo', 'nested', 'through'), ('asc', 'desc'),
        ((10, 0), (1, 1), (2, 0), (0, 1)), ((10, 0), (1, 1)), (False, True)
    ):
        if (kind not in ('nested', 'through') and skip) or (kind == 'belongsTo' and flag):
            continue
        yield dict(kind=kind, limit=limit, offset=offset, skip=skip, take=take,
                   direction=direction, filter=flag, bad='')
    for bad, kind in itertools.product(('missing', 'width'), ('hasMany', 'nested', 'through')):
        yield dict(kind=kind, limit=10, offset=0, skip=0, take=10, direction='asc', filter=False, bad=bad)


def reference(work, cases):
    return json.loads(subprocess.check_output(['node', PARITY / 'blood-composite.mjs'],
                      cwd=work, input=json.dumps(cases).encode(), timeout=30))


def prepare(work):
    (work / '.plasma-composite').touch()
    with closing(sqlite3.connect(work / 'fixture.sqlite')) as db:
        db.executescript(CREATE)


def check(app):
    cases = list(corpus())
    assert len(cases) == 110
    with TemporaryDirectory(prefix='plasma-composite-rows-') as tmp:
        work = Path(tmp)
        prepare(work)
        path = work / 'fixture.sqlite'
        for change in ('', CHANGE):
            if change:
                with closing(sqlite3.connect(path)) as db:
                    db.executescript(change)
            before = path.read_bytes()
            expected = reference(work, cases)
            assert expected.count('refused') == 6
            assert len(expected[0]) == 5 and expected[0][0][0]['owner'] is None
            assert all(r['owner'] == 'a' for r in expected[0][1])
            actual = json.loads(subprocess.check_output(
                [app / 'bin/app', json.dumps(cases)], cwd=work, env=dict(os.environ, PATH=''), timeout=60))
            for case, a, b in zip(cases, actual, expected, strict=True):
                assert same_json(a, b), (case, a, b)
            assert path.read_bytes() == before
    print('220 composite comparisons including 12 refusals, direct and nested pages, through '
          'identity, duplicate links, nulls, case, tenant isolation and edits')


if __name__ == '__main__':
    with generated('composite', ['sqlite/composite.blood', 'sqlite/composite_tests.blood'],
                   flags=['--sqlite']) as app:
        check(app)
