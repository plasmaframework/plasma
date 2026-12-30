"""Install the optional member in a regular starter and test one shared connection."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from unittest.mock import patch

from fixture_cache import temporary_project
from postgres import ADAPTER, ROOT, fixture
from server import request, serve

CLI = ROOT / 'bin/plasma'


def build(root):
    def run(*command):
        subprocess.run(command, cwd=app, check=True, timeout=600)

    app = root / 'notebook'
    subprocess.run([CLI, 'new', app.name], cwd=root, check=True, timeout=60)
    shutil.copytree(ADAPTER / 'postgres', app / 'postgres')
    workspace = app / 'workspace.blood'
    # Blood keys grants by the final package. The tls.io grant is already
    # present via http, and adding a second path to that target is invalid.
    grants = [line for line in (ADAPTER / 'workspace.blood').read_text().splitlines() if 'via: ["pg",' in line]
    assert len(grants) == 1 and all(line.replace('["pg",', '["http",') in workspace.read_text() for line in grants)
    workspace.write_text(workspace.read_text().replace('"app"]', '"postgres", "app"]'))
    package = app / 'app/package.blood'
    deps = [line for line in (ADAPTER / 'example/package.blood').read_text().splitlines() if 'Dep {' in line]
    assert len(deps) == 3
    package.write_text(package.read_text().replace('deps: [', 'deps: [\n' + '\n'.join(deps)))
    shutil.copyfile(ROOT / 'examples/postgres/main.blood', app / 'app/main.blood')
    lock = app / 'package.lock'
    original = lock.read_text()
    run('blood', 'pkg', 'lock', '--offline')
    merged = lock.read_text()
    for name in ('crypto', 'pg'):
        pin = re.search(r'    LockedDep \{\n      name: "' + name + r'"\n.*?\n    \}\n',
                        (ADAPTER / 'package.lock').read_text(), re.DOTALL).group()
        assert merged.count(pin) == 1
        merged = merged.replace(pin, '')
    assert merged == original
    run('blood', 'pkg', 'fetch', '--offline')
    run('blood', 'check', '--frozen')
    run('blood', 'lint', 'app/')
    run(CLI, 'build')
    return app


def check(app):
    name = 'plasma_candidate'
    with fixture() as (urls, sql), patch.dict(os.environ, PLASMA_POSTGRES_URL=urls[name]):
        sql('CREATE TABLE public.notes(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, '
            'title text NOT NULL UNIQUE);', name, 'plasma_fixture')

        def connection():
            return sql("SELECT pid FROM pg_stat_activity WHERE datname = 'plasma_candidate' "
                       "AND usename = 'plasma_fixture';")

        def verify(expected):
            assert json.loads(request(origin, '/notes')) == expected
            assert json.loads(sql('SELECT json_agg(title ORDER BY id) FROM public.notes;', name,
                                  'plasma_fixture')) == expected
            assert connection() == pid

        with serve(app, app / 'bin/app', name='Notebook', clean_path=True, check_exit=True) as origin:
            pid = connection()
            assert pid.isdigit() and json.loads(request(origin, '/notes')) == []
            title = "Brisbane's $2? – ☁"
            request(origin, '/notes', 201, {'title': title})
            verify([title])
            problem = request(origin, '/notes', 409, {'title': 'Next', 'also': title})
            assert problem == b'Title already exists'
            verify([title])
            request(origin, '/notes', 422, {'title': '   '})
            request(origin, '/notes', 201, {'title': 'Next', 'also': 'Last'})
            verify([title, 'Next', 'Last'])
        assert connection() == ''
    print('PostgreSQL starter, bound titles, rollback, same-connection recovery and shutdown passed')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with temporary_project('plasma-pg-http-') as tmp:
        check(build(Path(tmp)))
