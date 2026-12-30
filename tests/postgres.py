"""Replay the optional Blood adapter and locked Remix driver in disposable PostgreSQL 18.7."""
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
from tempfile import TemporaryDirectory
import time

from disposable_docker import fixture_image


ROOT = Path(__file__).resolve().parents[1]
ADAPTER = ROOT / 'adapters/postgres'
ORACLE = ROOT / 'framework/parity/blood-postgres.mjs'
IMAGE = 'postgres:18.7-alpine'
SCHEMA = """
CREATE SCHEMA "Work";
CREATE TABLE "Work"."No""tes"(
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title text NOT NULL UNIQUE,
    done boolean NOT NULL DEFAULT false,
    token bytea NOT NULL DEFAULT ''::bytea,
    note text
);
CREATE TABLE "Work"."Labels"(
    room text NOT NULL,
    "part no" integer NOT NULL,
    label text NOT NULL,
    PRIMARY KEY("part no", room)
);
CREATE TABLE events(label text PRIMARY KEY);
CREATE TABLE refs(label text REFERENCES events(label) DEFERRABLE INITIALLY DEFERRED);
"""
SNAPSHOT = """
SELECT json_build_object(
    'notes', (SELECT json_agg(t ORDER BY id) FROM "Work"."No""tes" t),
    'labels', (SELECT json_agg(t ORDER BY room, "part no") FROM "Work"."Labels" t),
    'events', (SELECT json_agg(label ORDER BY label) FROM events),
    'transient', to_regclass('public.transient') IS NOT NULL,
    'references', (SELECT count(*) FROM refs));
"""


def invoke(command, *, cwd=None, data=None, env=None, timeout=60):
    result = subprocess.run(command, text=True, input=data, cwd=cwd, capture_output=True,
                            env=env, timeout=timeout, check=False)
    if result.returncode:
        raise RuntimeError(f'{command[0]} exited {result.returncode}\n{result.stderr[-2000:]}')
    return result.stdout.strip()


@contextmanager
def fixture(*, tls=None):
    image = fixture_image("postgres", IMAGE)
    password = secrets.token_hex(24)
    admin = secrets.token_hex(24)
    container = invoke([
        'docker', 'run', '--pull=never', '--detach', '--rm',
        '--tmpfs', '/var/lib/postgresql:rw,nosuid,nodev,size=256m',
        '--publish', '127.0.0.1::5432', '--env', 'POSTGRES_PASSWORD', image,
    ], env={**os.environ, 'POSTGRES_PASSWORD': admin})
    assert re.fullmatch('[0-9a-f]{64}', container)

    def sql(statement, database='postgres', user='postgres'):
        return invoke(['docker', 'exec', '-i', container, 'psql', '-X', '-qAt',
                       '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database], data=statement)

    try:
        for _ in range(120):
            probe = subprocess.run(['docker', 'exec', container, 'pg_isready', '-q',
                                    '-h', '127.0.0.1', '-U', 'postgres'], timeout=5)
            if probe.returncode == 0:
                break
            time.sleep(.25)
        else:
            raise RuntimeError('Disposable PostgreSQL did not start')
        assert sql('SHOW server_version_num;') == '180007'
        binding = invoke(['docker', 'port', container, '5432/tcp'])
        port = re.fullmatch(r'127\.0\.0\.1:(\d+)', binding).group(1)
        sql(f"CREATE ROLE plasma_fixture LOGIN PASSWORD '{password}';")
        urls = {}
        for name in ('plasma_reference', 'plasma_candidate'):
            sql(f'CREATE DATABASE {name} OWNER plasma_fixture;')
            sql(SCHEMA, name, 'plasma_fixture')
            urls[name] = f'postgresql://plasma_fixture:{password}@127.0.0.1:{port}/{name}?sslmode=disable'
        if tls:
            # Copy only the leaf pair. The CA key stays in the test workspace.
            for src, dest in [('private.key', 'server.key'), ('public.crt', 'server.crt')]:
                invoke(['docker', 'exec', '-i', '-u', 'postgres', container, 'sh', '-c',
                        f'umask 077; cat > "$PGDATA/{dest}"'], data=(tls / src).read_text())
            sql("ALTER SYSTEM SET ssl = 'on';")
            assert sql("SELECT pg_reload_conf();") == 't'
            for _ in range(40):
                if sql("SHOW ssl;") == 'on':
                    break
                time.sleep(.1)
            else:
                raise RuntimeError('PostgreSQL TLS failed to initialise')
            urls = {name: url.replace('sslmode=disable', 'sslmode=verify-full') for name, url in urls.items()}
        yield urls, sql
    finally:
        subprocess.run(['docker', 'rm', '-f', container], check=True, capture_output=True, timeout=30)


def field(item, name=''):
    return dict(name=name,
                text=item if isinstance(item, str) else None,
                number=item if type(item) is int else None,
                flag=item if type(item) is bool else None,
                real=item if type(item) is float else None,
                blob=list(item) if isinstance(item, bytes) else None)


def fields(values):
    if isinstance(values, dict):
        return [field(v, k) for k, v in values.items()]
    return [field(v) for v in values]


def operation(kind, sql='', values=(), *, keys=(), name='No"tes', schema='Work'):
    return dict(kind=kind, sql=sql, values=fields(values), keys=fields(keys), name=name, schema=schema)


def cases():
    text = "Brisbane's $2; ? – ☁"
    binary = bytes([0, 34, 92, 127, 128, 255])
    key = {'room': 'blue', 'part no': 4}
    yield operation('raw', 'select $1::text as title, $2::integer as rank, $3::boolean as done, '
                    '$4::bytea as bytes, $5::text as absent, $6::double precision as ratio',
                    [text, -42, False, binary, None, 1.25])
    yield operation('one', 'select $1::text as echo', ['first'])
    yield operation('one', 'select $1::text as echo', ['next'])
    yield operation('one', 'select null::text as blank')
    yield operation('one', 'select 1 as absent where false')
    yield operation('one', 'select 9223372036854775807::bigint as large')
    yield operation('one', 'select 1234567890.012300::numeric as exact')
    yield operation('raw', 'select $1::integer as bad', ['x'])
    yield operation('raw', 'select * from nonexistent_fixture')
    yield operation('exists')
    yield operation('exists', schema='public')
    yield operation('column', 'title')
    yield operation('column', 'absent')
    yield operation('create', values={'title': text, 'token': binary})
    yield operation('create', values={'title': text})
    yield operation('create', values={'title': 'Second', 'done': True, 'note': 'Ready'})
    yield operation('find', keys=[1])
    yield operation('find', keys=[2])
    yield operation('update', values={'note': text, 'done': True, 'token': b''}, keys=[1])
    yield operation('update', values={'title': 'Absent'}, keys=[404])
    yield operation('delete', keys=[404])
    yield operation('delete', keys=[3])
    yield operation('create', name='Labels', values={**key, 'label': 'first'})
    yield operation('find', name='Labels', keys=key)
    yield operation('update', name='Labels', keys=key, values={'label': 'updated'})
    yield operation('delete', name='Labels', keys=key)
    yield operation('find', name='Labels', keys=key)
    yield operation('create', name='Labels', values={**key, 'label': 'returned'})
    yield operation('exec', 'insert into events(label) values ($1), ($2)', ['green', 'gold'])
    yield operation('exec', 'update events set label = $1 where label = $2', ['white', 'green'])
    yield operation('exec', 'delete from events where label = $1', ['absent'])
    yield operation('raw', 'insert into events(label) values ($1) on conflict(label) do update '
                    'set label = excluded.label returning label', ['white'])
    for kind in ('commit', 'rollback', 'nested', 'readonly', 'ddl-rollback', 'deferred', 'isolation'):
        yield operation(kind)
    yield operation('raw', 'select label from events order by label')
    yield operation('exists', name='transient', schema='public')
    yield operation('one', 'select 1 as ready')
    yield from migrations()


JOURNAL = 'data_table_migrations'
CREATE = dict(id='001', name='notebook', up='CREATE TABLE pages(id int PRIMARY KEY, title text UNIQUE NOT NULL)',
              down='DROP TABLE pages')
SEED = dict(id='002', name='seed', up="-- data-table/transaction: required\nINSERT INTO pages VALUES (1, 'Notes; ☁')",
            down='DELETE FROM pages WHERE id = 1')
EXTRA = dict(id='003', name='next', up="INSERT INTO pages VALUES (2, 'New')", down='DELETE FROM pages WHERE id = 2')
ENTRIES = [EXTRA, SEED, CREATE]


def migrate(action, entries=ENTRIES, journal=JOURNAL, dry=False, step=None, to=None):
    return operation('migration', json.dumps(dict(action=action, entries=entries, journal=journal,
                                                  dry=dry, step=step, to=to)))


def migrations():
    yield migrate('status')
    yield migrate('up', dry=True)
    yield operation('exists', name=JOURNAL, schema='public')
    yield migrate('up', step=0)
    yield migrate('up', step=1, to='001')
    yield migrate('up', to='404')
    yield migrate('up', to='001_notebook')
    yield migrate('status')
    yield migrate('up', step=1, dry=True)
    yield migrate('up')
    yield migrate('up')
    yield migrate('status')
    drift = [CREATE, SEED | {'up': SEED['up'] + '\n'}, EXTRA]
    yield migrate('status', drift)
    yield migrate('up', drift)
    yield migrate('status', [CREATE, SEED])
    yield migrate('up', [CREATE, SEED])
    yield migrate('down', [CREATE, SEED, EXTRA | {'down': None}], step=1)
    yield migrate('down', to='002_seed', dry=True)
    yield migrate('down', step=1)
    yield migrate('down', to='002')
    yield migrate('status')
    yield migrate('down')
    yield operation('exists', name='pages', schema='public')
    yield migrate('up', [CREATE, SEED, EXTRA | {'up': "INSERT INTO pages VALUES (2, 'Notes; ☁')"}])
    yield migrate('status')
    yield migrate('up')
    yield migrate('down', [CREATE, SEED, EXTRA | {'down': 'DROP TABLE absent_fixture'}], step=1)
    yield migrate('status')
    yield operation('raw', 'SELECT * FROM pages ORDER BY id')
    yield migrate('down')
    yield migrate('up', [CREATE, SEED], journal='review_history')
    yield migrate('status', [CREATE, SEED], journal='review_history')


def reference(directory, url, suite):
    env = {**os.environ, 'PLASMA_PG_FIXTURE': url, 'TZ': 'UTC'}
    return json.loads(invoke(['node', ORACLE, json.dumps(suite)], cwd=directory, env=env))

def build(directory):
    app = directory / 'adapter'
    for folder in ('postgres', 'example'):
        (app / folder).mkdir(parents=True)
        for path in (ADAPTER / folder).glob('*.blood'):
            shutil.copyfile(path, app / folder / path.name)
    for path in ('workspace.blood', 'package.lock'):
        shutil.copyfile(ADAPTER / path, app / path)
    invoke(['blood', 'pkg', 'fetch', '--offline'], cwd=app, timeout=180)
    for output in ('notebook', 'probe'):
        if output == 'probe':
            shutil.copyfile(ROOT / 'tests/postgres.blood.in', app / 'example/main.blood')
        invoke(['blood', 'build', '--release', '--frozen', 'notebook.main', '-o', directory / output],
               cwd=app, timeout=600)
    assert (app / 'package.lock').read_bytes() == (ADAPTER / 'package.lock').read_bytes()


def migration_rows(raw):
    result = json.loads(raw)
    rows = result if isinstance(result, list) else result['applied'] + result['reverted']
    for row in rows:
        stamp = row.pop('appliedAt', None)
        if isinstance(result, list) and row['status'] != 'pending':
            assert stamp and datetime.fromisoformat(stamp).year >= 2000, row
            assert row['batch'] > 0 and re.fullmatch('[0-9a-f]{64}', row['checksum']), row
        else:
            assert stamp is None, row
        # The pinned JS object omits unset fields. Blood serialises .None to null.
        row.setdefault('checksum', None)
        row.setdefault('batch', None)
    return result


def compare(suite, expected, actual):
    differences = {
        45: ('positive integer', 'positive migration step'),
        46: ('Cannot combine "to" and "step"', 'target or a step count'),
        47: ('Unknown migration target: 404', 'Unknown migration target'),
        55: ('checksum drift detected for "002"', 'Migration 002 has changed'),
        57: ('"003_next" is missing', 'Missing applied migration 003'),
        58: ('"003" has no down script', '003 has no down script'),
        65: ('SQLSTATE 23505', 'Migration 003 failed. SQLSTATE 23505'),
        68: ('SQLSTATE 42P01', 'Migration 003 failed. SQLSTATE 42P01'),
    }
    assert len(suite) == len(expected) == len(actual) == 74
    for index, (item, left, right) in enumerate(zip(suite, expected, actual, strict=True)):
        if index == 5:
            # node-postgres returns int8 as a string by default. Blood returns an i64.
            assert left['rows'] == [[field('9223372036854775807', 'large')]]
            assert right['rows'] == [[field(9223372036854775807, 'large')]]
            left['rows'] = right['rows']
        if item['kind'] == 'migration':
            if index in differences:
                expected_message, candidate_message = differences[index]
                assert expected_message in left['error'] and candidate_message in right['error'], (
                    index, left['error'], right['error'])
                assert left['migration'] is None and right['migration'] is None
                left['error'] = right['error']
            else:
                assert left['error'] is None and right['error'] is None, (index, left, right)
                for result in (left, right):
                    result['migration'] = migration_rows(result['migration'])
        assert json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True), (index, item, left, right)

    assert [actual[i]['count'] for i in (28, 29, 30)] == [2, 1, 0]
    assert [actual[i]['error'] for i in (7, 8, 14, 35, 37)] == [
        'SQLSTATE 22P02', 'SQLSTATE 42P01', 'SQLSTATE 23505', 'SQLSTATE 25006', 'SQLSTATE 23503']
    assert actual[3]['rows'] == [[field(None, 'blank')]] and actual[4]['rows'] == []
    assert actual[13]['rows'][0][0] == field(1, 'id') and actual[15]['rows'][0][0] == field(3, 'id')
    assert actual[44]['flag'] is False
    assert [row['batch'] for row in actual[53]['migration']] == [1, 2, 2]
    assert actual[54]['migration'][1]['status'] == 'drifted'
    assert actual[56]['migration'][2]['status'] == 'missing'
    assert actual[66]['migration'][2]['status'] == 'pending'
    assert actual[69]['migration'][2]['status'] == 'applied'


def readback(sql, database):
    state = json.loads(sql(SNAPSHOT, database))
    assert state['events'] == ['commit', 'gold', 'inner', 'outer', 'tail', 'white'], state
    assert not state['transient'] and state['references'] == 0
    assert state['notes'][0]['id'] == 1 and len(state['notes']) == 1
    assert state['labels'] == [dict(room='blue', **{'part no': 4}, label='returned')]
    assert sql("SELECT to_regclass('\"Work\".\"A.B\"') IS NULL;", database) == 't'
    assert sql('SELECT count(*) FROM data_table_migrations;', database) == '0'
    assert sql('SELECT title FROM pages ORDER BY id;', database) == 'Notes; ☁'
    history = sql('SELECT id, name, checksum, batch FROM review_history ORDER BY id;', database)
    assert history == '\n'.join('|'.join([entry['id'], entry['name'], sha256(entry['up'].encode()).hexdigest(), '1'])
                                for entry in (CREATE, SEED))
    return state


def main():
    with TemporaryDirectory(prefix='plasma-postgres-') as tmp:
        directory = Path(tmp)
        (directory / '.plasma-postgres-test').touch()
        build(directory)
        suite = list(cases())
        with fixture() as (urls, sql):
            url = urls['plasma_candidate']
            example = invoke([directory / 'notebook'], cwd=directory, env={**os.environ, 'PLASMA_POSTGRES_URL': url})
            assert example == '1. Field notes'
            expected = reference(directory, urls['plasma_reference'], suite)
            env = {**os.environ, 'PLASMA_PG_FIXTURE': url, 'PLASMA_PG_CASES': json.dumps(suite)}
            actual = json.loads(invoke([directory / 'probe'], cwd=directory, env=env, timeout=120))
            compare(suite, expected, actual)
            assert readback(sql, 'plasma_reference') == readback(sql, 'plasma_candidate')
            assert sql("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory';") == '0'
    print('PostgreSQL 18.7 passed 74 paired operations, separate psql readback, example and adapter guards')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    main()
