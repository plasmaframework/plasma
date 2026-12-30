"""Exercise the native MySQL adapter against a pinned Remix driver on a disposable MySQL 8.4."""
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
import json
import os
import select
import sys
from pathlib import Path
import re
import secrets
import shutil
import subprocess
from tempfile import TemporaryDirectory
import time

from disposable_docker import fixture_image

ROOT = Path(__file__).resolve().parents[1]
ADAPTER = ROOT / 'adapters/mysql'
sys.path.insert(0, str(ADAPTER))
from connector import environment, installed

ORACLE = ROOT / 'framework/parity/blood-mysql.mjs'
IMAGE = 'mysql:8.4@sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac'
SCHEMA = """
CREATE TABLE `No``tes` (
    id integer AUTO_INCREMENT PRIMARY KEY,
    title varchar(120) NOT NULL UNIQUE,
    done boolean NOT NULL DEFAULT false,
    token varbinary(1024) NOT NULL DEFAULT X'',
    note varchar(255)
) ENGINE=InnoDB;
CREATE TABLE `Labels` (
    room varchar(40) NOT NULL, `part no` integer NOT NULL,
    label varchar(80) NOT NULL, PRIMARY KEY(`part no`,room)
) ENGINE=InnoDB;
CREATE TABLE events(label varchar(100) PRIMARY KEY) ENGINE=InnoDB;
CREATE TABLE refs(label varchar(100), FOREIGN KEY(label) REFERENCES events(label)) ENGINE=InnoDB;
"""
SNAPSHOT = """
SELECT id,title,done,hex(token),note FROM `No``tes` ORDER BY id;
SELECT room,`part no`,label FROM `Labels` ORDER BY room,`part no`;
SELECT label FROM events ORDER BY label;
SELECT count(*) FROM refs;
"""


def invoke(command, *, cwd=None, data=None, env=None, timeout=90):
    result = subprocess.run(command, text=True, input=data, cwd=cwd, capture_output=True,
                            env=env, timeout=timeout, check=False)
    if result.returncode:
        raise RuntimeError(f'{command[0]} exited {result.returncode}\n{result.stderr[-2400:]}')
    return result.stdout.strip()


@contextmanager
def fixture(*, tls=None):
    image = fixture_image("mysql", IMAGE)
    admin = secrets.token_hex(24)
    password = secrets.token_hex(24)
    mounts = []
    flags = []
    if tls:
        mounts = ['--mount', f'type=bind,src={tls},dst=/tls,readonly']
        flags = ['--ssl-key=/tls/private.key', '--ssl-cert=/tls/public.crt',
                 '--ssl-ca=/tls/ca.pem', '--require-secure-transport=ON']
    container = invoke([
        'docker', 'run', '--pull=never', '--detach', '--rm',
        '--tmpfs', '/var/lib/mysql:rw,nosuid,nodev,size=768m',
        '--publish', '127.0.0.1::3306', '--env', 'MYSQL_ROOT_PASSWORD', *mounts, image, *flags,
        '--skip-log-bin', '--innodb-buffer-pool-size=64M',
    ], env={**os.environ, 'MYSQL_ROOT_PASSWORD': admin})
    assert re.fullmatch('[0-9a-f]{64}', container)

    def sql(statement, database='mysql'):
        return invoke(['docker', 'exec', '-i', '-e', 'MYSQL_PWD', container, 'mysql',
                       '--default-character-set=utf8mb4', '-uroot', '-BNr', database],
                      data=statement, env={**os.environ, 'MYSQL_PWD': admin})

    try:
        for _ in range(160):
            check = subprocess.run(['docker', 'exec', container, 'mysqladmin', '--protocol=tcp', 'ping'],
                                   capture_output=True, timeout=5)
            if check.returncode == 0:
                break
            time.sleep(.5)
        else:
            raise RuntimeError('Disposable MySQL did not start')
        version = sql('SELECT VERSION();')
        assert version.startswith('8.4.'), version
        binding = invoke(['docker', 'port', container, '3306/tcp'])
        port = re.fullmatch(r'127\.0\.0\.1:(\d+)', binding).group(1)
        sql(f"CREATE USER 'plasma_fixture'@'%' IDENTIFIED BY '{password}';")
        for name in ('plasma_reference', 'plasma_candidate'):
            sql(f"CREATE DATABASE {name} CHARACTER SET utf8mb4;"
                f"GRANT ALL ON {name}.* TO 'plasma_fixture'@'%';")
            sql(SCHEMA, name)
        env = {**os.environ, 'PLASMA_MYSQL_PORT': port, 'PLASMA_MYSQL_PASSWORD': password, 'TZ': 'UTC'}
        # Authenticate the reference with the disposable server's public key
        # obtained directly from the local Docker daemon.
        env['PLASMA_MYSQL_PUBLIC_KEY'] = invoke(['docker', 'exec', container, 'cat',
                                                '/var/lib/mysql/public_key.pem']).rstrip('\0').strip()
        yield env, sql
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


def operation(kind, sql='', values=(), *, keys=(), name='No`tes', schema=''):
    return dict(kind=kind, sql=sql, values=fields(values), keys=fields(keys), name=name, schema=schema)


def cases():
    text = "Brisbane's $2; ? – ☁"
    binary = bytes([0, 34, 92, 127, 128, 255])
    key = {'room': 'blue', 'part no': 4}
    yield operation('raw', 'SELECT ? as title, CAST(? AS SIGNED) as ranking, CAST(? AS SIGNED) as done, '
                    '? as bytes, ? as absent, CAST(? AS DOUBLE) as ratio',
                    [text, -42, False, binary, None, 1.25])
    yield operation('one', 'SELECT ? as echo', ['first'])
    yield operation('one', 'SELECT ? as echo', ['next'])
    yield operation('one', 'SELECT NULL AS blank')
    yield operation('one', 'SELECT 1 as absent WHERE false')
    yield operation('one', 'SELECT CAST(9223372036854775807 AS SIGNED) as large')
    yield operation('one', 'SELECT CAST(1234567890.012300 AS DECIMAL(20,6)) AS exact')
    yield operation('raw', 'SELECT missing_column')
    yield operation('raw', 'select * from nonexistent_fixture')
    yield operation('exists')
    yield operation('exists', schema='mysql')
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
    yield operation('exec', 'insert into events(label) values (?), (?)', ['green', 'gold'])
    yield operation('exec', 'update events set label = ? where label = ?', ['white', 'green'])
    yield operation('exec', 'delete from events where label = ?', ['absent'])
    yield operation('exec', 'UPDATE events SET label=? WHERE label=?', ['white', 'white'])
    for kind in ('commit', 'rollback', 'nested', 'readonly', 'foreign'):
        yield operation(kind)
    yield operation('raw', 'SELECT label FROM events ORDER BY label')
    yield operation('one', "SELECT '?' AS literal, ? AS bound /* ? */", [text])
    yield operation('one', 'SELECT 1 AS ready')
    yield from migrations()


JOURNAL = 'data_table_migrations'
CREATE = dict(id='001', name='notebook', up='CREATE TABLE pages(id int PRIMARY KEY, title varchar(120) UNIQUE NOT NULL)',
              down='DROP TABLE pages')
SEED = dict(id='002', name='seed', up="INSERT INTO pages VALUES (1, 'Notes; ☁')",
            down='DELETE FROM pages WHERE id = 1')
EXTRA = dict(id='003', name='next', up="INSERT INTO pages VALUES (2, 'New')", down='DELETE FROM pages WHERE id = 2')
ENTRIES = [EXTRA, SEED, CREATE]


def migrate(action, entries=ENTRIES, journal=JOURNAL, dry=False, step=None, to=None):
    return operation('migration', json.dumps(dict(action=action, entries=entries, journal=journal,
                                                  dry=dry, step=step, to=to)))


def migrations():
    yield migrate('status')
    yield migrate('up', dry=True)
    yield operation('exists', name=JOURNAL)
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
    yield operation('exists', name='pages')
    yield migrate('up', [CREATE, SEED, EXTRA | {'up': "INSERT INTO pages VALUES (2, 'Notes; ☁')"}])
    yield migrate('status')
    yield migrate('up')
    yield migrate('down', [CREATE, SEED, EXTRA | {'down': 'DROP TABLE absent_fixture'}], step=1)
    yield migrate('status')
    yield operation('raw', 'SELECT * FROM pages ORDER BY id')
    yield migrate('down')
    yield migrate('up', [CREATE, SEED], journal='review_history')
    yield migrate('status', [CREATE, SEED], journal='review_history')
    yield migrate('up', [CREATE | {'up': '-- data-table/transaction: required\n' + CREATE['up']}], dry=True)
    yield operation('raw', 'SELECT CAST(? AS BINARY) AS ascii_blob, CAST(? AS BINARY) AS empty_blob, '
                    '? AS empty_text', [b'abc', b'', ''])


def reference(directory, env, suite):
    return json.loads(invoke(['node', ORACLE, json.dumps(suite)], cwd=directory, env=env))


def build(directory):
    app = directory / 'adapter'
    for folder in ('mysql', 'example'):
        (app / folder).mkdir(parents=True)
        for path in (ADAPTER / folder).iterdir():
            if path.suffix in {'.blood', '.c'}:
                shutil.copyfile(path, app / folder / path.name)
    for path in ('workspace.blood', 'package.lock', 'connector.py'):
        shutil.copyfile(ADAPTER / path, app / path)
    for output in ('notebook', 'probe'):
        if output == 'probe':
            shutil.copyfile(ROOT / 'tests/mysql.blood.in', app / 'example/main.blood')
        invoke([sys.executable, '-B', 'connector.py', 'blood', 'build', '--release', '--frozen', 'notebook.main',
                '-o', directory / output], cwd=app, timeout=600)
        assert not (app / 'mysql/.connector').exists()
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
        43: ('positive integer', 'positive migration step'),
        44: ('Cannot combine "to" and "step"', 'target or a step count'),
        45: ('Unknown migration target: 404', 'Unknown migration target'),
        53: ('checksum drift detected for "002"', 'Migration 002 has changed'),
        55: ('"003_next" is missing', 'Missing applied migration 003'),
        56: ('"003" has no down script', '003 has no down script'),
        63: ('MySQL 1062', 'Migration 003 failed. MySQL 1062'),
        66: ('MySQL 1051', 'Migration 003 failed. MySQL 1051'),
        72: ('requires transactional DDL', 'MySQL lacks transactional DDL'),
    }
    assert len(suite) == len(expected) == len(actual) == 74
    for index, (item, left, right) in enumerate(zip(suite, expected, actual, strict=True)):
        if index == 5:
            # mysql2 returns large integers as strings with supportBigNumbers. Blood returns an i64.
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

    assert [actual[i]['count'] for i in (28, 29, 30, 31)] == [2, 1, 0, 1]
    assert [actual[i]['error'] for i in (7, 8, 14, 35, 36)] == [
        'MySQL 1054', 'MySQL 1146', 'MySQL 1062', 'MySQL 1792', 'MySQL 1452']
    assert actual[3]['rows'] == [[field(None, 'blank')]] and actual[4]['rows'] == []
    assert actual[13]['rows'][0][0] == field(1, 'id') and actual[15]['rows'][0][0] == field(3, 'id')
    assert actual[42]['flag'] is False
    assert [row['batch'] for row in actual[51]['migration']] == [1, 2, 2]
    assert actual[52]['migration'][1]['status'] == 'drifted'
    assert actual[54]['migration'][2]['status'] == 'missing'
    assert actual[64]['migration'][2]['status'] == 'pending'
    assert actual[67]['migration'][2]['status'] == 'applied'


def readback(sql, database):
    state = sql(SNAPSHOT, database).splitlines()
    note = "Brisbane's $2; ? – ☁"
    assert state == [f'1\t{note}\t1\t\t{note}', 'blue\t4\treturned', 'commit', 'gold',
                     'inner', 'outer', 'tail', 'white', '0'], state
    assert sql("SELECT count(*) FROM information_schema.tables WHERE table_schema = DATABASE() "
               "AND table_name IN ('computed', 'unwanted', 'second_statement');", database) == '0'
    assert sql('SELECT count(*) FROM data_table_migrations;', database) == '0'
    assert sql('SELECT title FROM pages ORDER BY id;', database) == 'Notes; ☁'
    history = sql('SELECT id, name, checksum, batch FROM review_history ORDER BY id;', database)
    assert history == '\n'.join('\t'.join([entry['id'], entry['name'], sha256(entry['up'].encode()).hexdigest(), '1'])
                                for entry in (CREATE, SEED)), history
    return state


def failed_rollback(directory, env, sql):
    # Confirm ownership inside this disposable container before disconnecting the transaction.
    with subprocess.Popen([directory / 'probe'], cwd=directory, env={**env, 'PLASMA_MYSQL_CASES': 'rollback-loss'},
                          text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        try:
            if not select.select([proc.stdout], [], [], 20)[0]:
                raise RuntimeError('Missing local MySQL fixture acknowledgement')
            client = proc.stdout.readline().strip()
            assert re.fullmatch('[1-9][0-9]*', client), client
            assert sql(f"SELECT COUNT(*) FROM information_schema.processlist WHERE id={client} "
                       "AND user='plasma_fixture' AND db='plasma_candidate';") == '1'
            sql(f'KILL CONNECTION {client};')
            _, errors = proc.communicate('ok', timeout=15)
            assert proc.returncode == 0, errors
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def main():
    _, library = installed()
    with TemporaryDirectory(prefix='plasma-mysql-') as tmp:
        directory = Path(tmp)
        (directory / '.plasma-mysql-test').touch()
        build(directory)
        suite = list(cases())
        with fixture() as (fixture_env, sql):
            env = {**environment(library), **{key: value for key, value in fixture_env.items()
                                          if key.startswith('PLASMA_MYSQL_') or key == 'TZ'},
                   'PLASMA_MYSQL_HOST': '127.0.0.1', 'PLASMA_MYSQL_USER': 'plasma_fixture',
                   'PLASMA_MYSQL_DATABASE': 'plasma_candidate', 'PLASMA_MYSQL_LOCAL': '0', 'PLASMA_MYSQL_CA': ''}
            default = subprocess.run([directory / 'notebook'], cwd=directory, env=env,
                                     check=False, text=True, capture_output=True, timeout=15)
            assert default.returncode == 1 and 'Use explicit local mode' in default.stderr, default.stderr
            env['PLASMA_MYSQL_LOCAL'] = '1'
            assert invoke([directory / 'notebook'], cwd=directory, env=env) == '1. Field notes'
            expected = reference(directory, env, suite)
            actual = json.loads(invoke([directory / 'probe'], cwd=directory,
                                       env={**env, 'PLASMA_MYSQL_CASES': json.dumps(suite)}, timeout=120))
            compare(suite, expected, actual)
            invoke([directory / 'probe'], cwd=directory, env={**env, 'PLASMA_MYSQL_CASES': 'guards'})
            failed_rollback(directory, env, sql)
            assert readback(sql, 'plasma_reference') == readback(sql, 'plasma_candidate')
            assert sql("SELECT count(*) FROM performance_schema.metadata_locks WHERE object_type = 'USER LEVEL LOCK';") == '0'
    print('MySQL 8.4 passed 74 paired operations, independent SQL readback, example and adapter guards')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    main()
