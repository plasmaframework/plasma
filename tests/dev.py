"""Exercise a copied Plasma Blood CLI and its generic starter on loopback.

Run python3 -B tests/dev.py after bundling bin/plasma.
Everything the test edits, compiles and serves lives in a temporary project.
"""

import argparse
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from contextlib import closing
from http.client import HTTPConnection, parse_headers
from pathlib import Path
from tempfile import TemporaryDirectory

from fixture_cache import temporary_project
from server import serve

HOST = '127.0.0.1'
BLOOD = Path(__file__).resolve().parents[1]


def request(port, path='/', method='GET', status=200):
    with closing(HTTPConnection(HOST, port, timeout=5)) as client:
        client.request(method, path)
        response = client.getresponse()
        body = response.read()
        assert response.status == status, (method, path, response.status, body[:200])
        assert response.getheader('Cache-Control') == 'no-store'
        return body, response.headers


def check_routes(port):
    body, headers = request(port)
    assert headers['Content-Type'].startswith('text/html')
    assert b'<h1>Hello, Plasma</h1>' in body
    assert body.endswith(b'<!-- rmx:flush document -->')
    path = '/hello/%3CSydney%20%26%20Perth%3E%2FA%252FB?name=ignored'
    greeting, get_headers = request(port, path)
    assert b'<h1>Hello, &lt;Sydney &amp; Perth&gt;/A%2FB</h1>' in greeting
    # HTTPConnection discards HEAD bodies. Check the actual bytes up to EOF.
    with socket.create_connection((HOST, port), timeout=5) as sock, sock.makefile('rb') as reply:
        sock.sendall(
            f'HEAD {path} HTTP/1.1\r\nHost: {HOST}:{port}\r\nConnection: close\r\n\r\n'.encode()
        )
        assert reply.readline().split()[:2] == [b'HTTP/1.1', b'200']
        headers = parse_headers(reply)
        for name in ('Content-Length', 'Content-Type', 'Cache-Control'):
            assert headers[name] == get_headers[name]
        assert int(headers['Content-Length']) == len(greeting)
        assert reply.read() == b''
    denied, headers = request(port, path, 'POST', 405)
    assert headers['Allow'] == 'GET, HEAD'
    assert denied == b'Method Not Allowed: POST'
    request(port, '/missing', status=404)
    request(port, '/hello/a/b', status=404)
    return body


def expect_log(child, log, offset, marker, timeout=180):
    """Only accept a new event produced after this edit."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if child.poll() is not None:
            raise RuntimeError(f'Dev supervisor exited with {child.returncode}')
        output = log.read_bytes()[offset:].decode(errors='replace')
        if marker in output:
            return output
        if 'Build failed.' in output:
            raise RuntimeError(f'Unexpected build failure while waiting for {marker}')
        time.sleep(0.05)
    raise TimeoutError(f'Did not observe {marker}')


def save(path, text):
    temporary = path.with_suffix('.edit')
    temporary.write_text(text)
    temporary.replace(path)


def build_state(port, failed=False):
    path = '/__plasma/state'
    body, headers = request(port, path)
    # The build marker is out of band. Do not change file validators,
    # publish compiler messages or force a document reload.
    expected = 'failed' if failed else None
    assert headers.get('X-Plasma-Build') == expected, (expected, headers.items())
    assert b'private_diagnostic' not in body
    tag = headers['ETag']
    assert tag
    with closing(HTTPConnection(HOST, port, timeout=5)) as client:
        client.request('GET', path, headers={'If-None-Match': tag})
        reply = client.getresponse()
        assert reply.status == 304 and reply.read() == b''
        assert reply.getheader('X-Plasma-Build') == expected
        assert reply.getheader('Cache-Control') == 'no-store'
    return tag, body


def check_edits(app, child, log, port, ready, original):
    source = app / 'app/main.blood'
    starter = source.read_text()
    assert starter.count('Hello, $name') == 1
    offset = log.stat().st_size
    initial = build_state(port)
    save(source, starter + '\ninvalid syntax !!! private_diagnostic\n')
    failed = expect_log(child, log, offset, 'Build failed.')
    assert 'Edited since last run · "app/main.blood"' in failed
    assert request(port)[0] == original
    assert initial == build_state(port, failed=True)

    # Simulate an editor replacing a file and changing only five bytes.
    offset = log.stat().st_size
    edited = starter.replace('Hello, $name', 'Howdy, $name')
    save(source, edited)
    expect_log(child, log, offset, ready)
    current = original.replace(b'Hello, Plasma', b'Howdy, Plasma')
    assert request(port)[0] == current
    edited_state = build_state(port)
    assert edited_state != initial

    offset = log.stat().st_size
    moved = source.with_suffix('.saving')
    source.rename(moved)
    failed = expect_log(child, log, offset, 'Build failed.')
    assert 'Removed since last run · "app/main.blood"' in failed
    assert request(port)[0] == current
    offset = log.stat().st_size

    def binaries():
        return {p: (p.stat().st_ino, p.stat().st_mtime_ns) for p in (app / 'bin').glob('.plasma-dev-*/*')}

    live = binaries()
    [marker] = [p for p in live if p.name == 'failed']
    assert marker.is_file() and marker.read_bytes() == b''
    del live[marker]
    assert live and all(p.name in {'one', 'two'} for p in live)
    assert build_state(port, failed=True) == edited_state
    moved.replace(source)
    output = expect_log(child, log, offset, 'Sources match the running build.')
    assert 'built app.main' not in output and ready not in output and binaries() == live, output
    assert request(port)[0] == current

    assert build_state(port) == edited_state

    # A successful compile can still fail before binding the port.
    offset = log.stat().st_size
    save(source, 'namespace app\npub fn main() -> u8 { 3 }\n')
    output = expect_log(child, log, offset, ready)
    assert 'Restoring the previous build.' in output
    assert build_state(port, failed=True) == edited_state
    assert request(port)[0] == current
    offset = log.stat().st_size
    save(source, starter)
    expect_log(child, log, offset, ready)
    assert request(port)[0] == original

    assert build_state(port) == initial
    runtime = app / 'runtime/html.blood'
    contents = runtime.read_text()
    flush = '<!-- rmx:flush document -->'
    assert contents.count(flush) == 1
    offset = log.stat().st_size
    save(runtime, contents.replace(flush, '<!-- runtime edit -->' + flush))
    expect_log(child, log, offset, ready)
    assert request(port)[0].endswith(b'<!-- runtime edit --><!-- rmx:flush document -->')
    offset = log.stat().st_size
    save(runtime, contents)
    expect_log(child, log, offset, ready)
    assert request(port)[0] == original
    print(
        'Failed builds, missing source, restart, previous build recovery and runtime edits passed'
    )


def check_package_edits(app, child, log, port, ready, page):
    for module in ('client', 'sqlite'):
        source = app / module / 'package.blood'
        initial = source.read_text()
        for body in (initial + '\n// local edit\n', initial):
            offset = log.stat().st_size
            save(source, body)
            expect_log(child, log, offset, ready)
            assert request(port)[0] == page
    print('Both optional framework packages restarted the development server')


def session(command, app, shutdown, *, optional=False, on_ready=None):
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    ready = f'Plasma · http://{HOST}:{port}\n'
    # The explicit flag must take precedence over this inherited port.
    env = dict(os.environ, HOST=HOST, PORT='0', PLASMA_DEV='0', PLASMA_DEV_SESSION='inherited')
    log = app.parent / 'dev.log'
    with (
        log.open('wb') as stream,
        subprocess.Popen(
            [command, 'dev', '--port', str(port)],
            cwd=app,
            env=env,
            stdout=stream,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        ) as child,
    ):
        try:
            output = expect_log(child, log, 0, ready, timeout=600)
            assert 'Plasma is a developer alpha and Blood is pre-alpha.' in output
            assert 'Do not use in production.' in output
            page = check_routes(port)
            if on_ready:
                on_ready(app, child, log, port, ready, page)
            elif optional:
                check_package_edits(app, child, log, port, ready, page)
            elif shutdown == signal.SIGINT:
                check_edits(app, child, log, port, ready, page)
            # Signal only the supervisor. It must shut down its own server.
            child.send_signal(shutdown)
            assert child.wait(timeout=12) == 0
            with socket.socket() as sock:
                sock.settimeout(2)
                assert sock.connect_ex((HOST, port)) != 0, 'Orphan server still listening'
            assert not list((app / 'bin').glob('.plasma-dev-*'))
            print(f'GET, HEAD, escaped parameters, 404, 405 and {shutdown.name} cleanup passed')
        except BaseException:
            print(log.read_text(errors='replace')[-3500:], file=sys.stderr)
            raise
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


def check_defaults(command, app):
    # Opt-in because the documented port must be available for this check.
    with serve(app, command, dev=True, default_port=True, name='Plasma'):
        check_routes(8055)
    subprocess.run([command, 'build'], cwd=app, check=True, timeout=600)
    with serve(app, app / 'bin/app', default_port=True, clean_path=True, name='Plasma'):
        check_routes(8055)
    first = app.parent / 'sydney'
    subprocess.run(
        [command, 'new', first.name, '--weather', '--lesson', '1'],
        cwd=first.parent,
        check=True,
        timeout=30,
    )
    with serve(first, command, dev=True, default_port=True):
        assert b'<h1>Sydney</h1>' in request(8055)[0]
        assert b'BOSS' in request(8055, '/tutorial')[0]
    print(
        'No HOST, PORT or --port set. The starter, standalone app and lesson one used 127.0.0.1:8055'
    )


def check(cli, root, defaults):
    command = root / 'plasma'
    shutil.copy2(cli, command)
    app = root / 'hello'
    help_text = subprocess.check_output([command, '--help'], cwd=root, text=True, timeout=30)
    assert '127.0.0.1:8055' in help_text and '[--client] [--sqlite]' in help_text
    release = '0.1.0-alpha.6'
    assert f'Plasma {release} · developer alpha' in help_text and 'Blood is pre-alpha' in help_text
    assert 'Plasma and Blood are early pre-alpha' not in help_text
    assert 'Do not use in production.' in help_text
    for flag in ('-v', '--version'):
        output = subprocess.check_output([command, flag], cwd=root, env={'PATH': ''}, timeout=30)
        assert output == f'{release}\n'.encode()
    for flags in (['--unknown'], ['--version', 'new', 'hello']):
        result = subprocess.run([command, *flags], cwd=root, env={'PATH': ''}, capture_output=True, timeout=30)
        assert result.returncode == 1 and not result.stdout and b'Unknown command' in result.stderr
        assert not app.exists()
    output = subprocess.check_output([command, 'new', app.name], cwd=root, env={'PATH': ''}, timeout=30)
    assert b'blood pkg fetch, then plasma dev' in output
    assert (app / 'PLASMA_VERSION').read_bytes() == f'{release}\n'.encode()
    version = subprocess.check_output(['blood', '--version'], cwd=app, text=True, timeout=30).split()[1]
    assert help_text.splitlines()[0] == f'Plasma · Blood {version}'
    assert f'toolchain: "{version}"' in (app / 'workspace.blood').read_text()
    assert f'Blood {version}' in (app / 'README.md').read_text()
    lock = (app / 'package.lock').read_bytes()
    assert b'bsqlite' not in lock and not (app / 'cirrus').exists()
    assert all(not (app / name).exists() for name in ('client', 'sqlite', 'site'))
    assert '8055' in (app / 'README.md').read_text() and 'BOSS' in (app / 'README.md').read_text()
    subprocess.run(['blood', 'pkg', 'fetch'], cwd=app, check=True, timeout=180)
    assert (app / 'package.lock').read_bytes() == lock
    subprocess.run([command, 'test'], cwd=app, check=True, timeout=600)
    if defaults:
        check_defaults(command, app)
    (app / 'bin').mkdir(exist_ok=True)
    sentinel = app / 'bin/app'
    sentinel.write_bytes(b'preserve deployment output')
    for shutdown in (signal.SIGINT, signal.SIGTERM):
        session(command, app, shutdown)
        assert sentinel.read_bytes() == b'preserve deployment output'
        assert (app / 'package.lock').read_bytes() == lock


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=BLOOD / 'bin/plasma')
    parser.add_argument(
        '--default-port', action='store_true', help='Also use port 8055, which must be free'
    )
    args = parser.parse_args()
    with temporary_project('plasma dev ') as temp:
        check(args.cli.resolve(strict=True), temp.resolve(), args.default_port)
