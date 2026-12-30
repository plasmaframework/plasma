"""Exercise the Plasma packages in a generic project, without weather code.

Run with --remix for the development-only Fetch and pinned SQLite comparison.
The socket probe is confined to a disposable build and a loopback listener.
"""

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Barrier, Event, Thread

from dev import session
from fixture_cache import temporary_project

BLOOD = Path(__file__).resolve().parents[1]
PARITY = BLOOD / 'framework/parity'
EMPTY = dict(os.environ, PATH='')


def run(cwd, *argv, **options):
    return subprocess.run(argv, cwd=cwd, check=True, timeout=600, **options)


def generate(root, cli, *features):
    app = root / '-'.join(features)
    run(root, cli, 'new', app.name, *('--' + f for f in features), env=EMPTY)
    assert not any(
        (app / p).exists() for p in ('cirrus', 'data', 'tutorial', 'site', 'public', 'cli')
    )
    assert b'source: .Blood' not in (app / 'app/package.blood').read_bytes()
    assert b'cirrus' not in (app / 'workspace.blood').read_bytes()
    assert not (app / 'LICENSE').exists()
    assert (app / 'licenses/Plasma.txt').read_bytes() == (BLOOD / 'LICENSE').read_bytes()
    for name in ('client', 'sqlite'):
        enabled = name in features
        assert (app / name).exists() == enabled
        assert (f'"plasma.{name}"' in (app / 'app/package.blood').read_text()) == enabled
        if enabled:
            expected = {f.name: f.read_bytes() for f in (BLOOD / name).glob('*.blood')}
            assert expected == {f.name: f.read_bytes() for f in (app / name).iterdir()}
    lock = (app / 'package.lock').read_bytes()
    assert (b'"bsqlite"' in lock) == ('sqlite' in features)
    run(app, cli, 'test')
    assert lock == (app / 'package.lock').read_bytes()
    return app


def snapshot(cwd, *args, **options):
    before = int(time.time())
    result = json.loads(run(cwd, *args, capture_output=True, **options).stdout)
    after = int(time.time())
    stamp = datetime.strptime(result.pop('stamp'), '%Y-%m-%d %H:%M:%S').replace(tzinfo=UTC)
    assert before <= stamp.timestamp() <= after, (before, stamp, after)
    return result


def guide_example(app, cli):
    blocks = re.findall(r'```blood\n(.*?)\n```', (BLOOD / 'PACKAGES.md').read_text(), re.DOTALL)
    assert len(blocks) == 1
    (app / 'app/inventory_tests.blood').write_text(blocks[0] + '\n')
    run(app, cli, 'test')
    print('Package guide example passed in the generic starter')


def consume(app, cli, remix):
    shutil.copyfile(BLOOD / 'tests/inventory.blood.in', app / 'app/main.blood')
    run(app, cli, 'build')
    result = snapshot(app, app / 'bin/app', env=EMPTY)
    assert result['sample'] == dict(kind='integer', bytes=17, minimum=1)
    assert result['rows'] == [dict(id=1, name="Kelly's ☁"), dict(id=3, name='last')]
    assert result['data'] == [0, 255, 39] and result['price'] == -3.75 and result['isNull']
    assert result['purchase'] == 3 and result['timeout'] == 5000 and result['foreign_keys'] == 1
    assert (
        result['ok']
        and result['status'] == 201
        and not result['missingOk']
        and result['missing'] == 404
    )
    if remix:
        expected = snapshot(PARITY, 'node', 'packages.mjs')
        assert result == expected, (result, expected)
        print('Fetch and Remix 3.5.0 matched, including rollback, retry, SQL random functions and a current UTC clock')
    print('Standalone inventory app passed with only Plasma dependencies and an empty PATH')


def wire(app):
    # Make the copied library the only entry package. The probe needs argv for
    # the listener port. No extra capability is granted to a shipped package.
    manifest = app / 'client/package.blood'
    manifest.write_text(manifest.read_text().replace('caps: [', 'caps: [.Env, ', 1))
    workspace = app / 'workspace.blood'
    workspace.write_text(
        workspace.read_text().replace('["runtime", "client", "app"]', '["client"]')
    )
    shutil.copyfile(BLOOD / 'tests/wire.blood.in', app / 'client/probe.blood')
    # Dropping the runtime removes its Brotli dependency. HTML becomes an
    # indirect HTTP dependency and loses its direct ref. Check all other bytes.
    lock = app / 'package.lock'
    before, removed = re.subn(rb'    LockedDep \{\n      name: "brotli"\n.*?\n    \}\n',
                              b'', lock.read_bytes(), flags=re.S)
    assert removed == 1
    expected, changed = re.subn(
        rb'(name: "html"\n[^\n]*\n[^\n]*\n)      ref: "refs/tags/v[^"]+"\n',
        rb'\1', before,
    )
    assert changed == 1
    run(app, 'blood', 'pkg', 'lock', '--offline')
    assert lock.read_bytes() == expected
    run(app, 'blood', 'build', 'plasma.client.main', '-o', 'probe')
    ready = Barrier(2, timeout=4)
    posted, release = Event(), Event()
    requests, completed, errors = [], [], []

    class Fixture(ThreadingHTTPServer):
        def handle_error(self, request, client_address):
            import traceback

            errors.append(traceback.format_exc())

    class API(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, data, status=200):
            self.send_response(status)
            self.send_header('X-Probe', 'A')
            self.send_header('x-probe', 'B')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            completed.append(self.path)

        def do_POST(self):
            requests.append(self.path)
            assert self.path == '/second'
            assert (
                self.headers['Content-Type'] == 'application/json' and self.headers['X-ID'] == '27'
            )
            assert self.rfile.read(int(self.headers['Content-Length'])) == '"東京"'.encode()
            ready.wait()
            self.reply('東京'.encode(), 418)
            posted.set()

        def do_GET(self):
            requests.append(self.path)
            if self.path == '/first':
                ready.wait()
                assert posted.wait(4)
                self.reply(b'one')
            elif self.path == '/third':
                release.wait(10)
            elif self.path == '/fourth':
                self.reply(b'abc')
            elif self.path == '/fifth':
                self.reply(b'abcd')
            else:
                raise AssertionError(self.path)

    with Fixture(('127.0.0.1', 0), API) as server:
        listener = Thread(target=server.serve_forever, daemon=True)
        listener.start()
        try:
            subprocess.run(
                [app / 'probe', str(server.server_port)], cwd=app, env=EMPTY, check=True, timeout=15
            )
        finally:
            release.set()
            server.shutdown()
            listener.join()
            assert not errors, errors
    assert sorted(requests) == sorted(['/first', '/second', '/third', '/fourth', '/fifth'])
    assert completed.index('/second') < completed.index('/first')
    print(
        'Loopback concurrency, ordering, JSON, repeated headers, errors, limits and timeout passed'
    )


def check(root, cli, remix):
    command = root / 'plasma'
    shutil.copy2(cli, command)
    http = generate(root, command, 'client')
    generate(root, command, 'sqlite')
    both = generate(root, command, 'sqlite', 'client')
    session(command, both, signal.SIGTERM, optional=True)
    guide_example(both, command)
    consume(both, command, remix)
    wire(http)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=BLOOD / 'bin/plasma')
    parser.add_argument('--remix', action='store_true')
    args = parser.parse_args()
    with temporary_project('plasma packages ') as folder:
        check(folder.resolve(), args.cli.resolve(strict=True), args.remix)
