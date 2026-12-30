"""Replay the shared proxy exchanges, then check a native worker against real sockets."""
from contextlib import closing
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import subprocess
from threading import Event, Thread
from urllib.parse import urlsplit

from differential import compare, generated, native, PARITY
from server import HOST, reset_on_close, serve


def fields(lines):
    return [dict(name=k, value=v) for k, v in lines]


def exchanges(app):
    # Exercise the pinned implementation now, including all 75 real HTTP
    # redirect cases. A native worker always returns redirects to its caller.
    fixture = 'parity/proxy.mjs'
    replay = f"import {{proxyCases}} from './{fixture}'; console.log(JSON.stringify(proxyCases))"
    data = json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', replay], cwd=PARITY.parent, timeout=45))
    assert data == json.loads((PARITY / 'proxy.json').read_text())
    assert len(data['exchanges']) == 140 and len(data['redirects']) == 75
    calls, answers = [], []
    for item in data['exchanges']:
        # Fetch folds duplicate Connection lines on Request construction.
        headers = {}
        for k, v in data['requestHeaders']:
            headers[k] = headers[k] + ', ' + v if k in headers else v
        if item['body'] is not None:
            headers['content-type'] = 'text/plain;charset=UTF-8'
        upstream = fields(item['responseHeaders'])
        if item['upstreamBody'] is not None:
            upstream.append(dict(name='content-type', value='text/plain;charset=UTF-8'))
        options = item['options']
        calls.append(dict(target=item['target'], origin=item['origin'], method=item['method'], path=item['path'],
                          request=fields(headers.items()), upstream=upstream, body=item['body'], status=item['status'],
                          content=item['upstreamBody'], trusted=True, forwarded=options.get('xForwardedHeaders', False),
                          domain=options.get('rewriteCookieDomain', True), rewrite=options.get('rewriteCookiePath', True)))
        sent, received = item['sent'], item['received']
        # The native wire adapter calculates length, and status text is a
        # property of that adapter. Check HEAD and body lengths on the wire.
        output = {k: v for k, v in received['headers'].items() if k != 'content-length'}
        answers.append(dict(url=sent['url'], method=sent['method'], body=sent['body'], headers=sent['headers'],
                            status=received['status'], received=output, cookies=received['cookies'],
                            content=received['body']))
    count = compare([(r['origin'], r['path'], r['method']) for r in calls], answers, native(app, calls))
    defaults = [dict(r, trusted=False) for r in calls if not r['forwarded']]
    expected = []
    for call, answer in zip(calls, answers, strict=True):
        if call['forwarded']:
            continue
        fields_kept = {k: v for k, v in answer['headers'].items()
                       if k not in {'authorization', 'cookie', 'forwarded'} and not k.startswith('x-forwarded-')}
        assert len(answer['headers']) - len(fields_kept) == 7
        expected.append(dict(answer, headers=fields_kept))
    assert compare(defaults, expected, native(app, defaults)) == 35
    print(f'Compared {count} trusted native proxy exchanges and 35 restricted defaults with Remix')


def sockets(app):
    started, ended = Event(), Event()
    seen, errors = [], []

    class Upstream(ThreadingHTTPServer):
        def handle_error(self, request, client_address):
            import traceback
            errors.append(traceback.format_exc())

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def respond(self):
            data = self.rfile.read(int(self.headers.get('content-length', '0')))
            seen.append((self.command, self.path, data))
            assert self.headers['host'] == f'{HOST}:{self.server.server_port}'
            assert self.headers['x-forwarded-host'] == 'shop.test'
            assert self.headers['x-forwarded-proto'] == 'https'
            assert self.headers['x-forwarded-port'] == '443'
            for header in ['authorization', 'cookie', 'forwarded', 'x-forwarded-for', 'x-local']:
                assert self.headers[header] is None, header
            if self.path == '/api/wait':
                self.send_response_only(200)
                self.send_header('Content-Length', '8192')
                self.end_headers()
                self.wfile.write(b'hello')
                started.set()
                self.connection.settimeout(12)
                try:
                    assert self.rfile.read(1) == b''
                except ConnectionResetError:
                    pass
                ended.set()
                return
            if self.path.startswith('/api/go/'):
                self.send_response_only(int(self.path.rsplit('/', 1)[1]))
                self.send_header('Location', '/destination')
                data = self.command.encode()
            else:
                self.send_response_only(200)
                data = b'x' * 65537 if self.path == '/api/large' else (data or b'response')
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Connection', 'X-Local, close')
            self.send_header('X-Local', 'drop')
            self.send_header('Set-Cookie', 'one=a; Path=/api; HttpOnly')
            self.send_header('Set-Cookie', 'two=b; Domain=internal.test; Path=/api/sub; Secure')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(data)

        do_GET = do_POST = do_HEAD = do_PUT = respond

    with Upstream((HOST, 0), Handler) as upstream:
        thread = Thread(target=upstream.serve_forever, daemon=True)
        thread.start()
        try:
            with serve(app, app / 'bin/app', args=[str(upstream.server_port)],
                       name='Relay', clean_path=True, check_exit=True) as origin:
                def open_request(method, path, payload=None):
                    conn = HTTPConnection(HOST, urlsplit(origin).port, timeout=12)
                    conn.request(method, path, payload, headers={
                        'Connection': 'close, X-Local', 'X-Local': 'remove', 'X-Forwarded-For': 'ignored',
                        'Cookie': 'theme=grey', 'Authorization': 'Fixture', 'Forwarded': 'for=fixture'})
                    return conn

                def send(method, path, payload=None, status=200):
                    with closing(open_request(method, path, payload)) as conn, conn.getresponse() as reply:
                        body = reply.read()
                        assert reply.status == status, (path, reply.status, body[:128])
                        if status == 502:
                            assert body == b'Upstream unavailable'
                            return
                        assert reply.getheader('X-Local') is None
                        cookies = [v for k, v in reply.getheaders() if k.lower() == 'set-cookie']
                        assert cookies == ['one=a; HttpOnly; Path=/', 'two=b; Domain=shop.test; Path=/sub; Secure'], cookies
                        data = method.encode() if 300 <= status < 400 else payload or b'response'
                        if 300 <= status < 400:
                            assert reply.getheader('Location') == '/destination'
                        assert int(reply.getheader('Content-length')) == len(data)
                        assert body == (b'' if method == 'HEAD' else data)

                for method in ['GET', 'HEAD', 'POST', 'PUT']:
                    data = bytes(range(256)) * 3 if method in ('POST', 'PUT') else None
                    send(method, '/album?q=a&q=b', data)
                    assert seen[-1] == (method, '/api/album?q=a&q=b', data or b''), seen[-1][:2]
                for status in [301, 302, 303, 307, 308]:
                    for method, payload in [('GET', None), ('POST', None), ('POST', b'payload'),
                                            ('PUT', None), ('PUT', b'payload')]:
                        send(method, f'/go/{status}', payload, status)
                assert len(seen) == 29
                send('GET', '/large', status=502)
                with closing(open_request('GET', '/wait')) as abandoned:
                    assert started.wait(5)
                    send('GET', '/concurrent')
                    reset_on_close(abandoned.sock)
                assert ended.wait(5), 'upstream still active after client disconnect'
                send('GET', '/after')
        finally:
            upstream.shutdown()
            thread.join()
            assert not errors, errors
    assert len(seen) == 33
    print('Checked 33 upstream requests including all manual redirects, HEAD, limits and cancellation')


if __name__ == '__main__':
    with generated('proxy', ['runtime/proxy.blood'], http=True) as generated_app:
        exchanges(generated_app)
        sockets(generated_app)
