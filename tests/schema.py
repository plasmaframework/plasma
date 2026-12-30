"""Compare SQLite existence checks and independent read-only schema snapshots."""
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
ORACLE = ROOT / 'framework/parity/blood-schema.mjs'

PROBES = [
    dict(name=name, column=column, schema=schema) for name, column, schema in [
        ('Pages', 'Title', ''), ('Pages', 'title', 'main'), ('pages', 'Title', 'MAIN'),
        ('Pages', 'next_rank', ''), ('Pages', 'last_seen', 'main'), ('Pages', 'made_up', ''),
        ('overview', 'heading', ''), ('select', 'group', 'main'), ('main.Pages', 'Title', ''),
        ('odd." ☁', 'He"llo', ''), ('odd." ☁', 'missing', ''), ('other', 'key', ''),
        ('sqlite_sequence', 'seq', ''), ('sqlite_schema', 'sql', 'main'),
        ('Pages', 'Title', 'missing'), ('Pages', 'Title', 'odd." ☁'),
    ]
]

CREATE = """
CREATE TABLE Pages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    Title TEXT NOT NULL DEFAULT 'new ''page''',
    summary DEFAULT NULL,
    rank INTEGER NOT NULL DEFAULT -1,
    next_rank INTEGER GENERATED ALWAYS AS (rank + 1) VIRTUAL,
    slug TEXT UNIQUE
);
INSERT INTO Pages(Title, slug) VALUES('Morning', 'morning');
CREATE VIEW overview AS SELECT Title AS heading FROM Pages;
CREATE INDEX "rank ""desc"" only" ON Pages(rank DESC, Title) WHERE slug IS NOT NULL;
CREATE UNIQUE INDEX visible ON Pages(Title);
CREATE TABLE other (
    region TEXT, "key" INTEGER, PRIMARY KEY ("key", region)
) WITHOUT ROWID;
CREATE TABLE "select" (
    "group" INTEGER, region TEXT, page INTEGER REFERENCES Pages ON DELETE SET NULL,
    FOREIGN KEY ("group", region) REFERENCES other("key", region) ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE TABLE "odd."" ☁" ("He""llo" BLOB, stamp TEXT DEFAULT CURRENT_TIMESTAMP);
"""
STAGES = [
    'PRAGMA user_version=23;',
    CREATE,
    "ALTER TABLE Pages ADD COLUMN last_seen TEXT DEFAULT 'today'; DROP INDEX visible;",
    'DROP VIEW overview; DROP TABLE "select"; DROP TABLE Pages; DROP TABLE other;',
]


def pragma(db, name, identifier):
    quoted = '"' + identifier.replace('"', '""') + '"'
    return db.execute(f'PRAGMA main.{name}({quoted})').fetchall()


def describe(db, name):
    columns = [
        dict(name=column, declared_type=kind, not_null=bool(required), default_sql=value, primary_key=pk)
        for _, column, kind, required, value, pk in pragma(db, 'table_info', name)
    ]
    indexes = []
    for _, key, unique, origin, partial in pragma(db, 'index_list', name):
        terms = [dict(cid=i, name=col) for _, i, col in pragma(db, 'index_info', key)]
        indexes.append(dict(name=key, is_unique=bool(unique), origin=origin, partial=bool(partial), terms=terms))
    indexes.sort(key=lambda index: index['name'])
    foreign_keys = [
        dict(id=i, position=pos, parent_table=parent, column=child, parent_column=target,
             on_update=update, on_delete=delete, match_rule=rule)
        for i, pos, parent, child, target, update, delete, rule in pragma(db, 'foreign_key_list', name)
    ]
    return dict(name=name, columns=columns, indexes=indexes, foreign_keys=foreign_keys)


def snapshot(path, script):
    with closing(sqlite3.connect(path)) as db:
        db.executescript(script)
        assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        names = [row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")]
        tables = [describe(db, name) for name in names if not name.lower().startswith('sqlite_')]
        checks = []
        for probe in PROBES:
            if probe['schema'].lower() not in {'', 'main'}:
                checks.append(dict(table=None, column=None))
                continue
            name = probe['name']
            columns = [row[1] for row in pragma(db, 'table_info', name)]
            checks.append(dict(table=name in names, column=probe['column'] in columns))
        return dict(checks=checks, tables=tables)


def compare(root, binary):
    (root / '.schema-test').touch()
    path = root / 'fixture.sqlite'
    data = json.dumps(PROBES)
    for stage, script in enumerate(STAGES):
        expected = snapshot(path, script)
        before = path.read_bytes()
        for command, env in [(['node', ORACLE], None), ([binary], dict(os.environ, PATH=''))]:
            observed = json.loads(subprocess.check_output([*command, data], cwd=root, timeout=30, env=env))
            assert path.read_bytes() == before, (command, 'database changed')
            assert observed == expected, (command, stage, observed, expected)
    assert 2 * len(STAGES) * len(PROBES) == 128
    # Keep the writable driver's refusal separate from read-only metadata.
    script = 'CREATE TABLE Pages(Title TEXT); CREATE UNIQUE INDEX folded ON Pages(lower(Title));'
    expected = snapshot(path, script)
    before = path.read_bytes()
    answer = json.loads(subprocess.check_output(['node', ORACLE, data], cwd=root, timeout=30))
    assert answer == expected and path.read_bytes() == before
    result = subprocess.run([binary, data], cwd=root, env=dict(os.environ, PATH=''), capture_output=True, timeout=30)
    assert (result.returncode, result.stderr.strip()) == (4, b'unsupported SQLite feature'), result
    assert not result.stdout and path.read_bytes() == before
    for extra in ['', """
        INSERT INTO Pages VALUES ('First');
        CREATE INDEX terms ON Pages(substr(Title, 1, 3), Title DESC, length(Title)) WHERE Title IS NOT NULL;
        CREATE TABLE Projects(id INTEGER PRIMARY KEY, title TEXT REFERENCES Pages(Title));
        CREATE TABLE Link(owner TEXT REFERENCES Projects(id) ON DELETE SET NULL,
                          "key" INT, region TEXT, FOREIGN KEY ("key",region) REFERENCES States(k,r) ON UPDATE CASCADE);
        CREATE TABLE States(k INT, r TEXT, PRIMARY KEY(k,r));
        CREATE INDEX regional ON Link(lower(region), "key");
    """]:
        if extra:
            # The reference to Pages uses a separate ordinary unique index.
            expected = snapshot(path, 'CREATE UNIQUE INDEX plain ON Pages(Title);' + extra)
        before = path.read_bytes()
        for command, env in [(['node', ORACLE, data], None),
                             ([binary, data, '--read-only'], dict(os.environ, PATH=''))]:
            actual = json.loads(subprocess.check_output(command, cwd=root, timeout=30, env=env))
            assert path.read_bytes() == before
            assert actual == expected, (actual, expected)
        assert any(term['cid'] == -2 and term['name'] is None
                   for table in expected['tables'] for ix in table['indexes'] for term in ix['terms'])
    print('Two read-only expression catalogues matched including mixed terms and foreign keys.')
    print('128 SQLite predicates matched, including 16 unknown-schema errors. '
          'Index, column and foreign key metadata matched four read-only snapshots.')


def build(folder):
    subprocess.run([CLI, 'new', 'catalogue', '--sqlite'], cwd=folder, check=True)
    app = folder / 'catalogue'
    for source in (ROOT / 'sqlite').glob('*.blood'):
        assert (app / 'sqlite' / source.name).read_bytes() == source.read_bytes()
    lock = (app / 'package.lock').read_bytes()
    examples = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'SCHEMA.md').read_text(), re.DOTALL)
    assert len(examples) == 1
    (app / 'app/guide_tests.blood').write_text(examples[0] + '\n')
    shutil.copyfile(ROOT / 'tests/schema.blood.in', app / 'app/main.blood')
    for action in ['test', 'build']:
        subprocess.run([CLI, action], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()
    return app / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    with TemporaryDirectory(prefix='plasma-schema-') as tmp:
        root = Path(tmp).resolve()
        compare(root, build(root))
