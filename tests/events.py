"""Exercise a bundled CLI's SSE route, live delivery, replay and client reconnect."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager, ExitStack
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Queue
import os
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import time
from unittest.mock import patch
from urllib.parse import urlsplit

from server import HOST, ROOT, reset_on_close, serve
from workers import raw


@contextmanager
def exchange(port, path, body=None, *, method=None, cursor=None, status=200, half_close=False):
    with closing(HTTPConnection(HOST, port, timeout=5)) as conn:
        headers = {} if cursor is None else {'Last-Event-ID': cursor}
        conn.request(method or ('GET' if body is None else 'POST'), path, body, headers)
        if path.startswith('/watch/') and method != 'HEAD' and status == 200:
            # A listener abandoning its unread stream must reset the socket.
            # FIN alone permits continuing to read until the next heartbeat.
            reset_on_close(conn.sock)
            if half_close:
                conn.sock.shutdown(socket.SHUT_WR)
        with conn.getresponse() as response:
            assert response.status == status, (path, response.status, response.headers)
            yield response


def send(port, topic, body, *, event='tick', status=200):
    with exchange(port, f'/send/{topic}?event={event}', body.encode(), status=status) as reply:
        return reply.read().decode()


def frame(response):
    """Read an uncompressed SSE block independently of HTTP chunk boundaries."""
    lines = []
    while True:
        line = response.readline()
        assert line.endswith(b'\n'), ('truncated event', line, lines)
        if line == b'\n':
            return lines
        lines.append(line[:-1].decode())


def next_event(response):
    for _ in range(8):
        block = frame(response)
        if block != [': keepalive']:
            return block
    raise AssertionError('Expected an event, received heartbeats only')


def initial(response):
    assert response.getheader('Content-Type') == 'text/event-stream'
    assert response.getheader('Cache-Control') == 'no-store'
    assert response.getheader('X-Accel-Buffering') == 'no'
    assert response.getheader('X-Probe') == 'intact'
    assert response.chunked and response.getheader('Content-Length') is None
    comment, line = frame(response)
    assert comment == ': connected' and line.startswith('id: ')
    return line[4:]


def delivery(port):
    # More idle listeners than request workers or offload slots. No stream
    # producers are running, yet regular requests and publishing must progress.
    with ExitStack() as stack:
        clients = [stack.enter_context(exchange(port, '/watch/red')) for _ in range(3)]
        blue = stack.enter_context(exchange(port, '/watch/blue'))
        assert len({initial(client) for client in clients}) == 1
        start_blue = initial(blue)
        with exchange(port, '/watch/red', status=503) as busy:
            assert busy.getheader('Retry-After') == '1'
        with exchange(port, '/watch/red', method='HEAD') as head:
            assert head.read() == b''
        with exchange(port, '/chunk', status=500):
            pass
        with exchange(port, '/') as home:
            assert b'<title>Events' in home.read()
        first = send(port, 'red', 'snow ☃\r\nid: wrong\revent: wrong\n\n')
        for client in clients:
            assert next_event(client) == [
                'event: tick', 'id: ' + first, 'data: snow ☃', 'data: id: wrong',
                'data: event: wrong', 'data: ', 'data: ',
            ]
        second = send(port, 'blue', 'blue', event='')
        assert second != first and second != start_blue
        assert next_event(blue) == ['id: ' + second, 'data: blue']
        assert frame(blue) == [': keepalive']
        # Two publishers may complete in either order. All listeners observe
        # the same order and each ID remains paired with its payload.
        with ThreadPoolExecutor(max_workers=2) as pool:
            pairs = {pool.submit(send, port, 'red', v): v for v in ('left', 'right')}
            expected = {task.result(): value for task, value in pairs.items()}
        assert len(expected) == 2
        sequences = [[next_event(client), next_event(client)] for client in clients]
        assert sequences[0] == sequences[1] == sequences[2]
        assert {lines[1][4:]: lines[2][6:] for lines in sequences[0]} == expected
        # A closed listener must free exactly its own slot.
        blue.close()
        deadline = time.monotonic() + 4
        while True:
            with closing(HTTPConnection(HOST, port, timeout=5)) as conn:
                conn.request('GET', '/watch/blue')
                reset_on_close(conn.sock)
                with conn.getresponse() as reopened:
                    if reopened.status == 200:
                        assert initial(reopened) == second
                        break
                    assert reopened.status == 503 and time.monotonic() < deadline
            time.sleep(.02)
    print('Independent channel fan-out, framing, heartbeats, admission and cleanup passed')


def recovery(port):
    first = send(port, 'one', 'before')
    replay = [send(port, 'one', str(i)) for i in range(3)]
    with exchange(port, '/watch/one', cursor=first) as stream:
        for index, event_id in enumerate(replay):
            assert next_event(stream) == ['event: tick', 'id: ' + event_id, f'data: {index}']
    current = send(port, 'one', 'missed')
    foreign = send(port, 'two', 'private')
    for invalid in (first, 'incorrect', foreign):
        with exchange(port, '/watch/one', cursor=invalid) as stream:
            assert next_event(stream) == ['event: reset', 'id: ' + current, 'data: {}']
    # The client has finished writing. It still wants the next publication.
    with exchange(port, '/watch/one', cursor=current, half_close=True) as stream:
        assert initial(stream) == current
        next_id = send(port, 'one', '', event='pick')
        assert next_event(stream) == ['event: pick', 'id: ' + next_id, 'data: ']
    with exchange(port, '/watch/one') as stream:
        assert initial(stream) == next_id
    print('Last-Event-ID replay, retained boundary, reset and fresh subscriptions passed')


def failures(port):
    with exchange(port, '/watch/denied', status=403) as denied:
        assert denied.read() == b''
    with exchange(port, '/watch/rewritten', status=500):
        pass
    for path in ('/watch/bad%20room', '/watch/' + 'a' * 97):
        with exchange(port, path, status=400):
            pass
    with exchange(port, '/watch/red', cursor='x' * 129, status=400):
        pass
    repeated = raw(port, b'GET /watch/one HTTP/1.1\r\nHost: local\r\nLast-Event-ID: 1\r\n'
                         b'last-event-id: 2\r\nConnection: close\r\n\r\n')
    assert repeated.startswith(b'HTTP/1.1 400 '), repeated[:160]
    for event in ('bad%0Aname', 'line%0Dname', 'reset', 'open', 'error', 'e' * 65):
        send(port, 'red', 'not sent', event=event, status=422)
    send(port, 'red', '\n' * 3000, status=422)
    print('Invalid topics, duplicate and long cursors, injected fields and oversized frames passed')


def pressure(port):
    # This client advertises a small window and then stops reading. Traffic
    # continues on another channel while the bounded replay window turns over.
    with socket.socket() as slow, exchange(port, '/watch/quick') as fast:
        initial(fast)
        slow.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1024)
        slow.settimeout(5)
        reset_on_close(slow)
        slow.connect((HOST, port))
        slow.sendall(b'GET /watch/slow HTTP/1.1\r\nHost: local\r\n\r\n')
        with slow.makefile('rb') as reader:
            assert reader.readline().startswith(b'HTTP/1.1 200 ')
            with exchange(port, '/burst/slow', b'') as burst:
                assert burst.read() == b'ok'
            event_id = send(port, 'quick', 'ready')
            assert next_event(fast) == ['event: tick', 'id: ' + event_id, 'data: ready']
    print('An unread socket did not block other channels')


def browser(port):
    from playwright.sync_api import sync_playwright

    # Force a transport interruption after the first event. A second event
    # is published while the browser is offline. Native EventSource supplies
    # Last-Event-ID on the next HTTP request, without a test-side cursor.
    class Relay(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path != '/listen':
                self.send_response(200)
                self.send_header('Content-Type', 'text/html')
                self.end_headers()
                self.wfile.write(b'<!doctype html><title>Relay</title>')
                return
            cursor = self.headers.get('Last-Event-ID')
            with exchange(port, '/watch/browser', cursor=cursor) as stream:
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                if cursor is None:
                    initial(stream)
                    first = send(port, 'browser', 'first')
                    packet = next_event(stream)
                    assert packet == ['event: tick', 'id: ' + first, 'data: first']
                else:
                    packet = next_event(stream)
                self.wfile.write(('\n'.join(packet) + '\n\n').encode())
            if cursor is None:
                sent.put([first, send(port, 'browser', 'second')])
            else:
                resumed.put(cursor)
                finished.get(timeout=15)

    with ThreadingHTTPServer((HOST, 0), Relay) as relay, sync_playwright() as pw:
        thread = Thread(target=relay.serve_forever, daemon=True)
        thread.start()
        try:
            for engine in ('chromium', 'firefox', 'webkit'):
                sent, resumed, finished = Queue(), Queue(), Queue()
                client = getattr(pw, engine).launch()
                try:
                    page = client.new_page()
                    page.goto(f'http://{HOST}:{relay.server_port}/')
                    page.evaluate("""() => {
                        window.log = []
                        const events = new EventSource('/listen')
                        events.addEventListener('tick', event => {
                            window.log.push([event.lastEventId, event.data])
                            if (window.log.length === 2) events.close()
                        })
                    }""")
                    page.wait_for_function('window.log.length === 2', timeout=20000)
                    first_id, second_id = sent.get(timeout=2)
                    assert resumed.get(timeout=2) == first_id
                    assert page.evaluate('window.log') == [[first_id, 'first'], [second_id, 'second']]
                    print(engine, client.version, 'automatically resumed the interrupted event stream')
                finally:
                    finished.put(True)
                    client.close()
        finally:
            relay.shutdown()
            thread.join()


def check(app, binary):
    with serve(app, binary, name='Events', clean_path=True, check_exit=True) as origin:
        port = urlsplit(origin).port
        delivery(port)
        recovery(port)
        failures(port)
        pressure(port)
        browser(port)
    with patch.dict(os.environ, {'PRODUCERS': '1', 'BACKGROUND': '1'}):
        with serve(app, binary, name='Events', clean_path=True, check_exit=True) as origin:
            port = urlsplit(origin).port
            with exchange(port, '/watch/background') as stream:
                initial(stream)
                with exchange(port, '/chunk') as chunk:
                    assert chunk.read() == b'ok'
                (app / 'send').touch()
                assert next_event(stream)[2] == 'data: awake'
                # Keep the connection open while the server drains.
                with closing(HTTPConnection(HOST, port, timeout=5)) as conn:
                    conn.request('GET', '/watch/other')
                    idle = conn.getresponse()
                    initial(idle)
        idle.close()
    print('An independent task woke the reactor and shutdown cleaned up an idle stream')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-events-') as temp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app'], cwd=temp, check=True)
        app = Path(temp) / 'app'
        shutil.copyfile(ROOT / 'tests/events.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
