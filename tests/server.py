"""Disposable loopback servers for the Blood integration tests."""
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import signal
import socket
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

HOST = '127.0.0.1'
ROOT = Path(__file__).resolve().parents[1]


def reset_on_close(sock):
    """Distinguish a TCP abort from a client that still wants its response after FIN."""
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0))


@contextmanager
def serve(app, binary, *, database=None, dev=False, clean_path=False, name='Cirrus', args=(),
          default_port=False, offline=True, check_exit=False, port=0, shutdown=signal.SIGTERM, with_pid=False):
    """Launch a local build, CLI or reference server against a private test DB."""
    with TemporaryDirectory(prefix='plasma-cirrus-') as tmp:
        log = Path(tmp) / 'server.log'
        db = Path(database).resolve() if database is not None else Path(tmp) / 'weather.sqlite'
        # The executable reports the OS-assigned port. The CLI needs an explicit
        # port so its development server can restart on the same address.
        command = [Path(binary).resolve(strict=True), *args]
        if dev:
            command.append('dev')
            if not default_port:
                with socket.socket() as sock:
                    sock.bind((HOST, 0))
                    port = sock.getsockname()[1]
                command += ['--port', str(port)]
        env = dict(os.environ, HOST=HOST, PORT=str(port), WEATHER_OFFLINE='1' if offline else '0',
                   WEATHER_DB=str(db))
        if default_port:
            port = 8055
            del env['HOST'], env['PORT']
        for key in ('PLASMA_DEV', 'PLASMA_DEV_RENDERER'):
            env.pop(key, None)
        if clean_path:
            env['PATH'] = ''
        with log.open('wb') as output, subprocess.Popen(
            command, cwd=app, env=env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True,
        ) as child:
            try:
                deadline = time.monotonic() + (600 if dev else 90)
                while child.poll() is None and time.monotonic() < deadline:
                    text = log.read_text(errors='replace')
                    match = re.search(rf'^{re.escape(name)} · http://127\.0\.0\.1:([1-9]\d*)$', text, re.M)
                    if match:
                        actual = int(match.group(1))
                        if port and port != actual:
                            raise RuntimeError(f'Expected port {port}, got {actual}')
                        url = f'http://{HOST}:{actual}'
                        yield (url, child.pid) if with_pid else url
                        if child.poll() is not None:
                            raise RuntimeError(f'{name} exited unexpectedly')
                        return
                    if 'Build failed.' in text:
                        break
                    time.sleep(.05)
                raise RuntimeError(f'{name} failed to announce its loopback address')
            except BaseException:
                print(log.read_text(errors='replace')[-2500:], file=sys.stderr)
                raise
            finally:
                if child.poll() is None:
                    try:
                        os.killpg(child.pid, shutdown)
                        child.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        os.killpg(child.pid, signal.SIGKILL)
                        child.wait()
                    except ProcessLookupError:
                        child.wait()
                if check_exit and sys.exception() is None and child.returncode != 0:
                    print(log.read_text(errors='replace')[-2500:], file=sys.stderr)
                    raise RuntimeError(f'{name} exited with {child.returncode} during shutdown')


def request(origin, path, status=200, body=None):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as conn:
        if body is None:
            conn.request('GET', path)
        else:
            conn.request('POST', path, json.dumps(body), {'Content-Type': 'application/json'})
        response = conn.getresponse()
        raw = response.read()
        assert response.status == status, (path, response.status, raw[:200])
        return json.loads(raw) if path.startswith('/api/') else raw


@contextmanager
def unfollowed_redirect(app, origin, path):
    """Chromium can announce an aborted redirect. Check what reached the server."""
    marker = app / 'followed'
    assert not marker.exists()
    for method in ('GET', 'POST'):
        with closing(HTTPConnection(urlsplit(origin).netloc, timeout=5)) as client:
            client.request(method, path, body=b'')
            with client.getresponse() as response:
                assert response.status == 200 and response.read() == b'Destination'
        assert marker.read_text() == method
        marker.unlink()
    yield
    assert not marker.exists(), f'{marker.read_text()} reached {path}'


def wait_for(path):
    deadline = time.monotonic() + 5
    while not path.exists():
        if time.monotonic() >= deadline:
            raise TimeoutError(path)
        time.sleep(.005)
