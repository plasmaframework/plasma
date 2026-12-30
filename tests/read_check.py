"""Generated application checks for bounded read validation on the worker reactor."""

import json
import shutil
import socket
import subprocess
from contextlib import ExitStack, closing
from http.client import HTTPConnection
from pathlib import Path
from select import select
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import HOST, ROOT, reset_on_close, serve, wait_for
from workers import raw


def response(client, method, path, status, body=None, headers=None):
    client.request(method, path, body=body, headers=headers or {})
    sock = client.sock
    with client.getresponse() as reply:
        data = reply.read()
        assert reply.status == status, (path, reply.status, data)
        assert client.sock is sock and not reply.will_close
        if method == 'HEAD':
            assert not data
        else:
            assert int(reply.getheader('Content-Length')) == len(data)
        if status == 400:
            assert reply.getheader('Cache-Control') == 'no-store'
            assert reply.headers.get_content_type() == 'application/json'
        if status == 503:
            assert reply.getheader('Retry-After') == '1'
        return data, reply.headers


def requests(port):
    with closing(HTTPConnection(HOST, port, timeout=5)) as conn:
        initial, _ = response(conn, 'GET', '/read?q=no&q=ok', 400)
        assert json.loads(initial) == {'error': 'Invalid query'}
        _, head = response(conn, 'HEAD', '/read', 400)
        assert int(head['Content-Length']) == len(initial)
        assert response(conn, 'GET', '/read?%71=o%6B&q=no', 200)[0] == b'read'
        assert response(conn, 'POST', '/read', 200, body=b'body')[0] == b'submit'
        assert response(conn, 'OPTIONS', '/read', 405)[1]['Allow'] == 'GET, HEAD, POST'
        assert response(conn, 'GET', '/duplicate', 200)[0] == b'first'
        assert response(conn, 'GET', '/choose?view=full', 200)[0] == b'full'
        assert response(conn, 'GET', '/choose', 400)[0] == initial
        assert response(conn, 'HEAD', '/filter', 200)[1]['Content-Length'] == '8'
        assert response(conn, 'GET', '/filter', 200, headers={'X-Test': 'yes'})[0] == b'filter'
        assert json.loads(response(conn, 'GET', '/filter', 400)[0]) == {'error': 'Invalid filter'}
        for opts in [{'body': b'x'}, {'headers': {'X-Padding': 'x' * 4200}}]:
            assert response(conn, 'GET', '/read', 400, **opts)[0] == initial
        assert response(conn, 'GET', '/read?q=' + 'z' * 2048, 400)[0] == initial
        assert response(conn, 'GET', '/read?q=ok', 200)[0] == b'read'
    pipeline = raw(port, b'GET /read HTTP/1.1\r\nHost: local\r\n\r\n'
                         b'HEAD /read HTTP/1.1\r\nHost: local\r\n\r\n'
                         b'GET /read?q=ok HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n')
    assert pipeline.count(b'HTTP/1.1 400 ') == 2 and pipeline.count(initial) == 1, pipeline
    assert pipeline.endswith(b'\r\n\r\nread'), pipeline
    reply = raw(port, b'GET /read HTTP/1.1\r\nHost: local\r\nExpect: 100-continue\r\n'
                      b'Content-Length: 8193\r\n\r\n')
    assert reply.startswith(b'HTTP/1.1 413 ') and b'100 Continue' not in reply


def saturation(port, app):
    with ExitStack() as stack:
        def connect():
            return stack.enter_context(closing(HTTPConnection(HOST, port, timeout=4)))

        active = connect()
        active.request('GET', '/hold')
        wait_for(app / 'started')
        # The only worker is busy. Both public checks can still reject.
        direct = connect()
        assert json.loads(response(direct, 'GET', '/read', 400)[0]) == {'error': 'Invalid query'}
        assert json.loads(response(direct, 'GET', '/filter', 400)[0]) == {'error': 'Invalid filter'}
        clients = {}
        for _ in range(2):
            waiting = connect()
            waiting.request('GET', '/read?q=ok')
            clients[waiting.sock] = waiting
        ready, _, _ = select(list(clients), [], [], 3)
        assert len(ready) == 1
        with clients.pop(ready[0]).getresponse() as refused:
            assert refused.status == 503 and refused.getheader('Retry-After') == '1'
            refused.read()
        # Rejections share admission with running, queued and uncollected work.
        response(direct, 'GET', '/read', 503)
        reset_on_close(active.sock)
        active.close()
        wait_for(app / 'cancelled')
        with next(iter(clients.values())).getresponse() as queued:
            assert queued.status == 200 and queued.read() == b'read'
        response(direct, 'GET', '/read', 400)
        response(direct, 'GET', '/read?q=ok', 200)


def reserved(port, app):
    with ExitStack() as stack:
        def connect():
            return stack.enter_context(closing(HTTPConnection(HOST, port, timeout=5)))

        main = connect()
        main.request('GET', '/hold')
        wait_for(app / 'main-started')
        # Both public handlers must be available while the main pool is busy.
        fast = connect()
        assert response(fast, 'GET', '/read?q=ok', 200)[0] == b'read'
        assert response(fast, 'GET', '/filter', 200, headers={'X-Test': 'yes'})[0] == b'filter'
        held = connect()
        held.request('GET', '/read?q=ok&wait=yes')
        wait_for(app / 'reader-started')
        # The reactor can still reject while both workers are busy.
        response(fast, 'GET', '/read', 400)
        waiting = {}
        for _ in range(2):
            client = connect()
            client.request('GET', '/read?q=ok')
            waiting[client.sock] = client
        ready, _, _ = select(list(waiting), [], [], 3)
        assert len(ready) == 1
        with waiting.pop(ready[0]).getresponse() as refused:
            assert refused.status == 503 and refused.getheader('Retry-After') == '1'
            refused.read()
        response(fast, 'GET', '/read', 503)
        reset_on_close(held.sock)
        held.close()
        wait_for(app / 'reader-cancelled')
        client = next(iter(waiting.values()))
        with client.getresponse() as answered:
            assert answered.status == 200 and answered.read() == b'read'
        # Alternate pairs of requests with isolated completions. No other
        # socket traffic should be needed to wake the waiting reactor.
        for _ in range(64):
            fast.request('HEAD', '/read?q=ok')
            client.request('GET', '/read?q=ok')
            with fast.getresponse() as head:
                assert head.status == 200 and head.getheader('Content-Length') == '4'
                assert head.read() == b''
            with client.getresponse() as answer:
                assert answer.status == 200 and answer.read() == b'read'
            assert response(fast, 'GET', '/read?q=ok', 200)[0] == b'read'
        reset_on_close(main.sock)
        main.close()
        wait_for(app / 'main-cancelled')
        assert response(fast, 'POST', '/read', 200)[0] == b'submit'


def response_limit(port):
    # The queue bounds the whole serialised response including its head.
    # A HEAD with the same number of decimal digits gives that overhead.
    limit = 17 * 1024 * 1024
    with socket.create_connection((HOST, port), timeout=10) as conn, conn.makefile('rb') as replies:
        def request(method, size):
            conn.sendall(f'{method} /read?q=ok&bytes={size} HTTP/1.1\r\nHost: local\r\n\r\n'.encode())

        def head(size):
            fields = bytearray()
            while True:
                line = replies.readline(4096)
                assert line.endswith(b'\r\n'), line
                fields.extend(line)
                if line == b'\r\n':
                    break
            assert fields.startswith(b'HTTP/1.1 200 ')
            assert f'Content-Length: {size}\r\n'.encode() in fields
            return len(fields)

        request('HEAD', limit)
        count = limit - head(limit)
        request('GET', count)
        assert len(str(count)) == len(str(limit)) and head(count) + count == limit
        content = replies.read(count)
        assert len(content) == count and content.count(b'X') == count
        request('GET', count + 1)
        assert replies.read(1) == b''
    with closing(HTTPConnection(HOST, port, timeout=5)) as check:
        assert response(check, 'GET', '/read?q=ok', 200)[0] == b'read'


def check(app):
    def local():
        return serve(app, app / 'bin/app', name='Checked', clean_path=True, check_exit=True)

    with local() as origin:
        port = urlsplit(origin).port
        requests(port)
        saturation(port, app)
        response_limit(port)
    (app / 'reserved').touch()
    with local() as origin:
        port = urlsplit(origin).port
        requests(port)
        reserved(port, app)
        response_limit(port)
    (app / 'mixed').touch()
    with local() as origin:
        port = urlsplit(origin).port
        requests(port)
        with closing(HTTPConnection(HOST, port, timeout=5)) as conn:
            assert response(conn, 'GET', '/other', 200)[0] == b'dynamic'
    (app / 'mixed').unlink()
    (app / 'protected').touch()
    with local() as origin, closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=5)) as conn:
        for path in ['/read', '/read?q=ok']:
            assert response(conn, 'GET', path, 403)[0] == b'Denied'
    print('Read validation passed on two public paths, fallback, saturation, cancellation and middleware')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-checked-') as temp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app'], cwd=temp, check=True)
        app = Path(temp) / 'app'
        shutil.copyfile(ROOT / 'tests/read_check.blood.in', app / 'app/main.blood')
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app)
