"""Bounded worker dispatch, pipelining, cooperative disconnect and shutdown."""
from contextlib import ExitStack, closing
from http.client import HTTPConnection
from pathlib import Path
from select import select
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import ROOT, request, wait_for, serve


def raw(port, data):
    with socket.create_connection(('127.0.0.1', port), timeout=5) as conn:
        conn.sendall(data)
        with conn.makefile('rb') as reply:
            return reply.read()


def wire(port):
    reply = raw(port, b'POST /echo HTTP/1.1\r\nHost: local\r\nTransfer-Encoding: chunked\r\n'
                      b'X-Item: one\r\nx-item: two\r\n\r\n2\r\nab\r\n1\r\nc\r\n0\r\n\r\n'
                      b'HEAD /fast HTTP/1.1\r\nHost: local\r\n\r\n'
                      b'GET /fast HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n')
    assert reply.count(b'HTTP/1.1 200 OK') == 3 and reply.endswith(b'\r\n\r\nfast'), reply
    assert b'\r\n\r\none,two/abcHTTP/1.1' in reply and b'Content-Length: 4\r\n\r\nHTTP/1.1' in reply
    for path, size, status in [('/echo', 8193, 413), ('http://local/echo', 1, 400)]:
        reply = raw(port, (f'POST {path} HTTP/1.1\r\nHost: local\r\nExpect: 100-continue\r\n'
                           f'Content-Length: {size}\r\n\r\n').encode())
        assert reply.startswith(f'HTTP/1.1 {status} '.encode()) and b'100 Continue' not in reply, reply


def hold(port, app, name):
    conn = HTTPConnection('127.0.0.1', port, timeout=5)
    conn.request('GET', '/wait/' + name)
    wait_for(app / ('started-' + name))
    return conn


def overload(port, app, first):
    # Two workers are already running. Race for the only queue slot without
    # assuming the order in which the server accepts the two connections.
    with ExitStack() as stack:
        clients = {}
        for _ in range(2):
            conn = stack.enter_context(closing(HTTPConnection('127.0.0.1', port, timeout=5)))
            conn.request('GET', '/wait/queued')
            clients[conn.sock] = conn
        ready, _, _ = select(list(clients), [], [], 3)
        assert len(ready) == 1, 'Expected one refusal and one queued request'
        response = clients.pop(ready[0]).getresponse()
        assert response.status == 503 and response.getheader('Retry-After') == '1'
        response.read()
        assert not (app / 'started-queued').exists()
        first.close()
        wait_for(app / 'cancelled-one')
        wait_for(app / 'started-queued')
        (app / 'release-queued').touch()
        queued, = clients.values()
        assert queued.getresponse().read() == b'queued'


def check(app, binary):
    with serve(app, binary, name='Workers', clean_path=True, check_exit=True) as origin:
        port = urlsplit(origin).port
        wire(port)
        assert request(origin, '/wait/a%2Fb', body={}) == b'a/b'
        assert request(origin, '/wait/a%252Fb', body={}) == b'a%2Fb'
        request(origin, '/wait/%ZZ', status=400, body={})
        with closing(hold(port, app, 'one')) as first:
            assert request(origin, '/fast') == b'fast'
            with closing(hold(port, app, 'two')) as second:
                overload(port, app, first)
                (app / 'release-two').touch()
                assert second.getresponse().read() == b'two'
        assert request(origin, '/fast') == b'fast'
        assert not (app / 'cancelled-two').exists()
        stop = hold(port, app, 'stop')
    stop.close()
    wait_for(app / 'cancelled-stop')
    print('Worker pipeline, refusals, concurrent handlers, 503, recovery, disconnect and shutdown passed')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-worker-pool-') as temp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app'], cwd=temp, check=True)
        app = Path(temp) / 'app'
        shutil.copyfile(ROOT / 'tests/workers.blood.in', app / 'app/main.blood')
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
