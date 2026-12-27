"""Exercise a generated Plasma app through the optional MySQL adapter and a private database."""
from contextlib import closing
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlsplit

from mysql import ADAPTER, environment, fixture, installed, invoke
from server import ROOT, serve

CLI = ROOT / 'bin/plasma'
EXAMPLE = ROOT / 'examples/mysql/main.blood'
TABLE = """CREATE TABLE notes (
    id int AUTO_INCREMENT PRIMARY KEY,
    title varchar(120) NOT NULL UNIQUE
) ENGINE=InnoDB;"""


def amend(path, marker, replacement):
    source = path.read_text()
    assert source.count(marker) == 1, path
    path.write_text(source.replace(marker, replacement))


def build(directory):
    invoke([CLI, 'new', 'notebook'], cwd=directory)
    app = directory / 'notebook'
    binary = json.loads((app / 'plasma.json').read_text())['binary']
    lock = (app / 'package.lock').read_bytes()
    shutil.copytree(ADAPTER / 'mysql', app / 'mysql', ignore=shutil.ignore_patterns('.connector'))
    shutil.copyfile(ADAPTER / 'connector.py', app / 'connector.py')
    shutil.copyfile(EXAMPLE, app / 'app/main.blood')
    amend(app / 'workspace.blood', '["runtime", "app"]', '["runtime", "app", "mysql"]')
    amend(app / 'app/package.blood', '    deps: [', '''    ffi: Ffi { symbols: [] }
    deps: [
        Dep { name: "plasma.mysql", allow_ffi: true }''')
    invoke(['blood', 'pkg', 'lock', '--offline'], cwd=app, timeout=180)
    invoke(['blood', 'pkg', 'fetch', '--offline'], cwd=app, timeout=180)
    for command in ('test', 'build'):
        invoke([sys.executable, '-B', 'connector.py', CLI, command], cwd=app, timeout=600)
        assert not (app / 'mysql/.connector').exists()
    assert (app / 'package.lock').read_bytes() == lock, 'The native dependency must leave the starter pins intact'
    return app, app / 'bin' / binary


def notes(origin, body=None, status=200, **headers):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as client:
        if body is None:
            client.request('GET', '/notes')
        else:
            client.request('POST', '/notes', json.dumps(body).encode(), {'Content-Type': 'application/json', **headers})
        response = client.getresponse()
        raw = response.read()
        assert response.status == status, (status, response.status, raw)
        assert response.getheader('Content-Type').startswith('application/json')
        assert response.getheader('Cache-Control') == 'no-store'
        return json.loads(raw)


def exercise(app, binary, sql):
    def saved():
        return sql('SELECT title FROM notes ORDER BY id;', 'plasma_candidate').splitlines()

    title = "Murphy's $2 ? – ☁"
    pair = ['Night watch', 'Tide charts']
    with serve(app, binary, name='MySQL notes', check_exit=True) as origin:
        assert notes(origin) == []
        assert notes(origin, {'title': title}, 201) == [title]
        assert notes(origin, {'title': 'Rolled back', 'also': title}, 409) == {'error': 'Title already exists'}
        assert notes(origin) == saved() == [title]
        notes(origin, {'title': 'Invalid', 'also': '   '}, 422)
        notes(origin, {'title': 'x' * 121}, 422)
        notes(origin, {'title': 'Unused', 'unknown': True}, 400)
        notes(origin, {'title': 'Cross-site'}, 403, Origin='https://other.invalid')
        notes(origin, {'title': 'Wrong type'}, 415, **{'Content-Type': 'text/plain'})
        assert notes(origin, {'title': pair[0], 'also': pair[1]}, 201) == pair
        assert notes(origin) == saved() == [title, *pair]

    # The helper must retain its private compiler inputs while dev runs.
    with serve(app, sys.executable, args=('-B', 'connector.py', CLI), dev=True, name='MySQL notes') as origin:
        assert (app / 'mysql/.connector').is_dir()
        assert notes(origin) == [title, *pair]
        assert notes(origin, {'title': 'Development'}, 201) == ['Development']
    assert not (app / 'mysql/.connector').exists()
    assert saved() == [title, *pair, 'Development']


def main():
    with TemporaryDirectory(prefix='plasma-mysql-app-') as tmp:
        app, binary = build(Path(tmp))
        with fixture() as (db, sql):
            sql(TABLE, 'plasma_candidate')
            env = environment(installed()[1])
            env.update(PLASMA_MYSQL_HOST='127.0.0.1', PLASMA_MYSQL_USER='plasma_fixture',
                       PLASMA_MYSQL_PORT=db['PLASMA_MYSQL_PORT'], PLASMA_MYSQL_PASSWORD=db['PLASMA_MYSQL_PASSWORD'],
                       PLASMA_MYSQL_DATABASE='plasma_candidate', PLASMA_MYSQL_LOCAL='1', PLASMA_MYSQL_CA='')
            with patch.dict(os.environ, env):
                exercise(app, binary, sql)
    print('Generated MySQL app passed Plasma test, build, dev, bound JSON writes, rollback and recovery')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    main()
