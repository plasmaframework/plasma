"""Verify opt-in text revision dispatch in an independent generated application."""
from contextlib import ExitStack, closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from read_check import response
from server import HOST, ROOT, reset_on_close, serve, wait_for
from workers import raw


APPLY = {'X-Apply': 'yes'}
URL = '/entries?key=note'


def call(conn, expected, method='POST', path=URL, body=b'x', headers=APPLY):
    data, fields = response(conn, method, path, 200, body=body, headers=headers)
    assert data == expected, (data, expected)
    if expected.startswith(b'0 '):
        assert fields.get_all('Set-Cookie') == ['first=1', 'second=2']
    assert fields['Cache-Control'] == ('private' if path.endswith('=cache') else 'no-store')


def boundaries(conn):
    expected = b'0 POST apply note 7 x'
    prefix = URL + '&s='
    for n in [2048, 2049]:
        target = prefix + 'y' * (n - len(prefix))
        call(conn, expected if n == 2048 else b'ordinary apply', path=target)
    # Include each field's CRLF, excluding the empty line after the fields.
    names = [('Host', 'local'), ('Content-Length', '1'), ('X-Apply', 'yes'), ('X-Pad', '')]
    size = sum(len(f'{k}: {v}\r\n'.encode('ascii')) for k, v in names)
    for n in [4096, 4097]:
        conn.putrequest('POST', URL, skip_host=True, skip_accept_encoding=True)
        for key, value in names:
            conn.putheader(key, value if value else 'z' * (n - size))
        conn.endheaders(b'x')
        sock = conn.sock
        with conn.getresponse() as reply:
            wire = reply.read()
            assert reply.status == 200 and not reply.will_close and conn.sock is sock
            assert wire == (expected if n == 4096 else b'ordinary apply'), (n, wire)
            assert int(reply.getheader('Content-Length')) == len(wire)
    call(conn, b'0 POST apply ' + b'y' * 2048 + b' 7 exact', body=b'exact')
    call(conn, b'0 POST apply note 7 ' + b'x' * 512, body=b'fill')
    call(conn, expected)


def eligibility(port):
    with closing(HTTPConnection(HOST, port, timeout=6)) as conn:
        boundaries(conn)
        for method in ['POST', 'DELETE']:
            for size in [1, 511, 512]:
                body = b'v' * size
                call(conn, f'0 {method} apply note 7 '.encode() + body, method, body=body)
            for body in [b'', b'z' * 513, b'expand', b'length', b'\xff']:
                call(conn, b'ordinary apply', method, body=body)
        for headers in [{}, APPLY | {'X-Plasma-Frame': 'true'}, APPLY | {'X-Pad': 'z'*4100}]:
            call(conn, b'ordinary apply', headers=headers)
        for path in ['/regular?key=note', '/entries', URL + '&s=' + 'y'*2048]:
            call(conn, b'ordinary apply', path=path)
        call(conn, b'ordinary apply', method='PUT')
        call(conn, '0 POST apply 雪 7 café'.encode(), path='/entries?key=%E9%9B%AA&key=no', body='café'.encode())
        call(conn, b'0 POST apply cache 7 x', path='/entries?key=cache')
        for key in ['short', 'long']:
            raw, fields = response(conn, 'POST', '/entries?key=' + key, 500, body=b'x', headers=APPLY)
            assert json.loads(raw) == {'error': 'Wrong number of write responses'}
            assert fields['Cache-Control'] == 'no-store'
            call(conn, b'0 POST apply note 7 x')


def redirects_and_pipeline(port):
    # A plain redirect is unchanged. Only a frame POST can be translated.
    with closing(HTTPConnection(HOST, port, timeout=5)) as conn:
        for method in ('POST', 'DELETE'):
            for frame in (False, True):
                fields = APPLY | ({'X-Plasma-Frame': 'true'} if frame else {})
                conn.request(method, '/entries?key=redirect', body=b'x', headers=fields)
                sock = conn.sock
                with conn.getresponse() as reply:
                    changed = frame and method == 'POST'
                    assert reply.status == (204 if changed else 303)
                    assert reply.getheader('Location') == (None if changed else '/done')
                    assert reply.getheader('X-Plasma-Redirect') == ('/done' if changed else None)
                    assert reply.getheader('Cache-Control') == 'no-store'
                    assert not reply.read() and not reply.will_close and conn.sock is sock
        call(conn, b'0 POST apply note 7 x')
    # Alternate the revision channel and the shared pool on a single socket.
    result = raw(port, b'POST /entries?key=first HTTP/1.1\r\nHost: local\r\nX-Apply: yes\r\n'
                       b'Transfer-Encoding: chunked\r\n\r\n2\r\nab\r\n1\r\nc\r\n0\r\n\r\n'
                       b'PUT /entries?key=second HTTP/1.1\r\nHost: local\r\nX-Apply: yes\r\n'
                       b'Content-Length: 1\r\n\r\nd'
                       b'DELETE /entries?key=last HTTP/1.1\r\nHost: local\r\nX-Apply: yes\r\n'
                       b'Content-Length: 1\r\nConnection: close\r\n\r\ne')
    assert result.count(b'HTTP/1.1 200 ') == 3, result
    assert b'\r\n\r\n0 POST apply first 7 abcHTTP/1.1' in result, result
    assert b'\r\n\r\nordinary applyHTTP/1.1' in result, result
    assert result.endswith(b'\r\n\r\n0 DELETE apply last 7 e'), result


def grouped_failure(port, app):
    # A wrong-sized result after pending() must fail all consumed commands.
    with ExitStack() as stack:
        pair = [stack.enter_context(closing(HTTPConnection(HOST, port, timeout=12))) for _ in range(2)]
        pair[0].request('POST', '/entries?key=pair', body=b'x', headers=APPLY)
        wait_for(app / 'waiting-pair')
        pair[1].request('DELETE', URL, body=b'x', headers=APPLY)
        for client in pair:
            sock = client.sock
            with client.getresponse() as reply:
                assert reply.status == 500 and reply.getheader('Cache-Control') == 'no-store'
                assert json.loads(reply.read()) == {'error': 'Wrong number of write responses'}
                assert not reply.will_close and client.sock is sock
            call(client, b'0 POST apply note 7 x')


def active_shutdown(launch, app):
    # Keep the peer open through process shutdown. A disconnected peer
    # would let the worker finish before the server begins to drain.
    with ExitStack() as stack:
        with launch() as origin:
            client = stack.enter_context(closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=12)))
            client.request('POST', '/entries?key=drain', body=b'x', headers=APPLY)
            wait_for(app / 'waiting-drain')
        assert (app / 'writer-stopped').is_file()


def cancellation(port, app):
    with ExitStack() as stack:
        def connect():
            return stack.enter_context(closing(HTTPConnection(HOST, port, timeout=12)))

        writers = []
        for index, key in enumerate(('hold', 'drop', 'last'), start=1):
            client = connect()
            writers.append(client)
            client.request('POST', '/entries?key=' + key, body=b'x', headers=APPLY)
            wait_for(app / f'batch-{index}')
        # Admission is shared across all three workers even before publication.
        with closing(HTTPConnection(HOST, port, timeout=4)) as conn:
            response(conn, 'POST', URL, 503, body=b'x', headers=APPLY)
            response(conn, 'GET', '/entries', 503)
            response(conn, 'GET', '/regular', 503)
        reset_on_close(writers[1].sock)
        writers[1].close()
        wait_for(app / 'abandoned')
        for index, key in ((0, 'hold'), (2, 'last')):
            with writers[index].getresponse() as reply:
                assert reply.status == 200 and reply.read() == f'{index} POST apply {key} 7 x'.encode()
            call(writers[index], b'0 POST apply note 7 x')


def check(app):
    def launch():
        return serve(app, app / 'bin/app', name='Edits', clean_path=True, check_exit=True)

    with launch() as origin:
        eligibility(urlsplit(origin).port)
        redirects_and_pipeline(urlsplit(origin).port)
        grouped_failure(urlsplit(origin).port, app)
        cancellation(urlsplit(origin).port, app)
    active_shutdown(launch, app)
    for switch in ['disabled', 'small', 'many', 'shared', 'captures', 'protected', 'automatic', 'streams']:
        token = app / switch
        token.touch(exist_ok=False)
        with launch() as origin, closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=5)) as conn:
            if switch == 'protected':
                assert response(conn, 'POST', URL, 403, body=b'x', headers=APPLY)[0] == b'Policy'
            else:
                call(conn, b'ordinary apply')
        token.unlink()
    print('Revision dispatch, redirects, pipelining, disconnects, grouped failures, shutdown and eight fallbacks passed.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-revisions-') as temp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app'], cwd=temp, check=True)
        app = Path(temp) / 'app'
        for name in ['revisions.blood', 'revisions_tests.blood']:
            assert (ROOT / 'runtime' / name).read_bytes() == (app / 'runtime' / name).read_bytes()
        shutil.copyfile(ROOT / 'tests/revisions.blood.in', app / 'app/main.blood')
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app)
