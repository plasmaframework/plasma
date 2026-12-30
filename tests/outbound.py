"""Observe the far end of interrupted HTTP reads without using live services."""
import argparse
from contextlib import ExitStack, closing
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
from threading import Event, Thread
from urllib.parse import urlsplit

from fixture_cache import temporary_project
from server import HOST, ROOT, request, reset_on_close, serve, wait_for

PARITY = ROOT / 'framework/parity'


def build(app, cli):
    """The generated client keeps its real adapter and loopback stays in this test."""
    shutil.copyfile(ROOT / 'tests/outbound.blood.in', app / 'app/main.blood')
    (app / 'client/local.blood').write_text('namespace plasma.client\npub bundle TestAdapter = { Adapter }\n')
    manifest = app / 'app/package.blood'
    deps = (app / 'client/package.blood').read_text().splitlines()
    network = [line for line in deps if 'Dep { name: "http"' in line or 'Dep { name: "tls"' in line]
    assert len(network) == 2
    http = '\n'.join(network)
    manifest.write_text(manifest.read_text().replace('    deps: [\n', f'    deps: [\n{http}\n'))
    lock = (app / 'package.lock').read_bytes()
    subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True)
    subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
    assert lock == (app / 'package.lock').read_bytes()


def open_path(origin, path):
    conn = HTTPConnection(HOST, urlsplit(origin).port, timeout=10)
    conn.request('GET', path)
    return conn


def check(app, *, remix=False):
    waiting = {name: Event() for name in ('pass', 'head', 'body', 'end')}
    closed = {name: Event() for name in ('head', 'body', 'end')}
    release = Event()
    seen, errors = [], []

    class Fixture(ThreadingHTTPServer):
        def handle_error(self, request, client_address):
            import traceback

            errors.append(traceback.format_exc())

    class Origin(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def respond(self, status, data, size=None):
            self.send_response(status)
            self.send_header('Content-Length', str(len(data) if size is None else size))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            name = self.path.removeprefix('/')
            seen.append(name)
            if name == 'pass':
                waiting[name].set()
                assert release.wait(20)
                self.respond(200, b'kept')
            elif name == 'again':
                self.respond(418, b'again')
            elif name == 'done':
                self.respond(200, b'complete')
            else:
                assert name in closed, name
                if name != 'head':
                    self.respond(200, b'initial', size=4096)
                waiting[name].set()
                self.connection.settimeout(12)
                try:
                    assert self.rfile.read(1) == b''
                except ConnectionResetError:
                    pass
                closed[name].set()

    with Fixture((HOST, 0), Origin) as upstream:
        listener = Thread(target=upstream.serve_forever, daemon=True)
        listener.start()
        try:
            command = shutil.which('node') if remix else app / 'bin/app'
            if command is None:
                raise RuntimeError('Install Node to run the Remix comparison')
            args = [str(upstream.server_port)]
            if remix:
                args.insert(0, str(PARITY / 'blood-outbound.mjs'))
            with (
                ExitStack() as pending,
                serve(app, command, name='Outbound', args=args, clean_path=True, check_exit=True) as origin,
            ):
                with closing(open_path(origin, '/pass')) as live:
                    assert waiting['pass'].wait(5)
                    for name in ('head', 'body'):
                        with closing(open_path(origin, '/hold/' + name)) as abandoned:
                            assert waiting[name].wait(5), name
                            reset_on_close(abandoned.sock)
                        assert closed[name].wait(5), name
                        wait_for(app / ('stopped-' + name))
                        assert request(origin, '/again', status=418) == b'again'
                    release.set()
                    with live.getresponse() as res:
                        assert res.status == 200 and res.read() == b'kept'
                if not remix:
                    pending.enter_context(closing(open_path(origin, '/hold/end')))
                    assert waiting['end'].wait(5)
            if not remix:
                assert closed['end'].wait(5)
                wait_for(app / 'stopped-end')
        finally:
            release.set()
            upstream.shutdown()
            listener.join()
            assert not errors, errors
    if not remix:
        assert seen[-2:] == ['done', 'end']
        seen = seen[:-2]
    assert seen == ['pass', 'done', 'head', 'again', 'done', 'body', 'again'], seen
    return seen


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser()
    parser.add_argument('--remix', action='store_true')
    options = parser.parse_args()
    with temporary_project('plasma-outbound-') as tmp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app', '--client'], cwd=tmp, check=True)
        app = Path(tmp) / 'app'
        build(app, cli)
        observed = check(app)
        print('Outbound cancellation before headers, after a partial reply and on shutdown passed.')
        if options.remix:
            assert check(Path(tmp), remix=True) == observed
            print('Two disconnects and an independent live request matched Remix 3.5.0 with Fetch.')
