"""Compare trusted templates, documents, redirects and actual HTTP stream framing."""
from collections import Counter
from http.client import HTTPConnection, parse_headers
from itertools import product
import socket
import subprocess
from urllib.parse import urlsplit

from differential import compare, generated, native, reference
from server import reset_on_close, serve, wait_for
from workers import raw


def row(kind, value='', n=0, status=0, headers=(), data=b''):
    return dict(kind=kind, value=value, n=n, status=status, headers=list(headers), data=list(data))


def cases():
    texts = ['', 'Hello', 'é☁', "'&<>\"", '</i><script>bad</script>', '<!DOCTYPE html>',
             '\t \n<!doctype HTML><h1>ok', '\ufeff<!DOCTYPE html>', '\u2003<!doctype html',
             '\u0085<!doctype html>', '<!DOCTYPE HTML5', '<!-- doc --><!doctype html>',
             '<!doctyp', 'doctype html', '<!doctype\thtml>', '<!doctype  html>', '&amp;@@name@@', '\0',
             '\u2000' * 21 + '\u2000<!doctype html>', ' ' * 99 + '<!DOCTYPE html>']
    for text, number in product(texts, [0, -0.0, 2, 1e-6, 1e-12, -0.4, 1.25e23, 9007199254740991]):
        yield row('template', text, n=number)
    for kind, text in product(('text', 'markup'), texts):
        yield row(kind, text)
    for data in [*(v.encode() for v in texts), b'abc\xff', b'\xef\xbb\xbf\xff',
                 b'\xf1\x80\x80z', b'\xe0\x80\x80', b'\xc2', b'\xf0\x9f\x8c', b'\xef\xbb',
                 b'\xef\xbb\xbf\xef\xbb\xbftext', b'\x00\xff', bytes(range(256))]:
        for kind in ('bytes', 'view', 'blob'):
            yield row(kind, data=data)
    for kind, status, headers in product(
            ('text', 'blob', 'bytes', 'markup', 'redirect'),
            (100, 199, 200, 201, 204, 205, 206, 301, 302, 303, 304, 307, 308, 400, 418, 500, 599, 600),
            [[], [['X-Note', 'yes']], [['content-TYPE', 'text/custom'], ['Set-Cookie', 'a=1'], ['set-cookie', 'b=2']],
             [['Location', '/override'], ['x-note', 'a'], ['X-Note', 'b']],
             [['Bad Name', 'x']], [['x-note', 'bad\nvalue']]]):
        yield row(kind, '/here', status=status, headers=headers, data=b'<p>hey')
    for url in ('https://example.invalid/a?q=x#top', 'https://example.invalid/', 'http://example.invalid:3000/'):
        yield row('url', url)
        yield row('url', url, status=307, headers=[['location', '/override']])
    for value in ('', '  /city  ', '//example.invalid', 'https://example.invalid/x?q=1', 'relative?a=1#x',
                  '/x/%20?a&b', 'a b', '#here', 'a\nbad', '\n/doc\r', '©', '🌏', 'q\0q', '\t/abc'):
        yield row('redirect', value)
        yield row('redirect', value, status=301, headers=[['LOCATION', '/chosen']])


def plans():
    doc = b'<!DOCTYPE html><b>note</b>'
    yield []
    yield [b'']
    yield [b'', doc]
    yield [None]
    yield [doc, None]
    yield [b'a', b'b', b'\0\xff', None]
    yield [b'A' * 16384]
    for pos in range(1, len(doc)):
        yield [doc[:pos], doc[pos:]]
    for size in [0, 1, 48, 49, 50, 51, 52, 63, 64, 65, 90, 128]:
        for space in [' ', '\u00a0', '\u2000', '\u0085', '\n']:
            yield [(space * size).encode() + doc, b'last']
    for first in ['\ufeff', '\ufeff<!doctype html', ' <!doctype HTML', '☀', '\t<!doctype htmlish']:
        yield [first.encode(), doc]


def schedules():
    for chunks in [[], [''], ['61'], ['', ''], ['61', '62', '00ff'], ['00ff', '', 'e2', '80'],
                   [b'<!doctype html>'.hex(), 'f09f8c8f'], ['ab' * 16385, 'efbbbf']]:
        for count in range(len(chunks) + 1):
            base = chunks + ['read'] * count
            yield base + ['fail', 'read', 'cancel', 'read']
            yield base + ['cancel', 'read', 'cancel', 'read']
            yield base + ['close', 'cancel', 'read']
            yield base + ['close'] + ['read'] * (max(len(chunks), 1) - count + 2)
    for parts in plans():
        if None not in parts:
            yield [step for part in parts for step in (part.hex(), 'read')] + ['close', 'read', 'read']


def request(plan, method='GET'):
    return (f'{method} /doc HTTP/1.1\r\nHost: local\r\nX-Chunks: {plan}\r\nConnection: close\r\n\r\n').encode()


def read_head(reader):
    assert reader.readline().startswith(b'HTTP/1.1 201 ')
    headers = parse_headers(reader)
    assert headers['content-type'] == 'text/html; charset=UTF-8'
    assert headers['transfer-encoding'] == 'chunked' and headers['x-note'] == 'streamed'
    assert headers.get_all('set-cookie') == ['a=1', 'b=2']


def take(reader):
    line = reader.readline()
    if not line:
        return None
    count = int(line, 16)
    value = reader.read(count)
    assert len(value) == count and reader.read(2) == b'\r\n'
    return value


def wire(port, chunks):
    plan = ','.join('FAIL' if b is None else 'EMPTY' if not b else 'MAX' if len(b) == 16384 else b.hex()
                    for b in chunks)
    with socket.create_connection(('127.0.0.1', port), timeout=5) as stream:
        stream.sendall(request(plan))
        with stream.makefile('rb') as reader:
            read_head(reader)
            seen = []
            while True:
                value = take(reader)
                if not value:
                    return dict(bytes=seen, aborted=value is None)
                seen.append(value.hex())


def interruptions(app, port):
    for method, path in product(('HEAD', 'GET'), ('/html', '/redirect')):
        client = HTTPConnection('127.0.0.1', port, timeout=5)
        try:
            client.request(method, path)
            with client.getresponse() as response:
                assert response.headers.get_all('Set-Cookie') == ['a=1', 'b=2']
                if path == '/html':
                    assert response.status == 200 and response.headers['Content-Type'] == 'text/html; charset=UTF-8'
                    payload = b'<!DOCTYPE html>&lt;x&gt;'
                    assert int(response.headers['Content-Length']) == len(payload)
                    assert response.read() == (payload if method == 'GET' else b'')
                else:
                    assert response.status == 303 and response.headers['Location'] == '/here'
                    assert response.read() == b''
        finally:
            client.close()
    reply = raw(port, request('NO', 'HEAD'))
    assert reply.startswith(b'HTTP/1.1 201 ') and reply.endswith(b'\r\n\r\n')
    assert not (app / 'unexpected').exists()
    for plan in ('BIG', '41,EMPTY'):
        head, body = raw(port, request(plan)).split(b'\r\n\r\n', 1)
        assert head.startswith(b'HTTP/1.1 201 ')
        if plan == 'BIG':
            assert not body, body[:50]
        else:
            assert body == b'10\r\n<!DOCTYPE html>A\r\n', body
    with socket.create_connection(('127.0.0.1', port), timeout=5) as stream:
        stream.sendall(request('3c70,WAIT'))
        with stream.makefile('rb') as reader:
            read_head(reader)
            assert take(reader) == b'<!DOCTYPE html><p'
            wait_for(app / 'started')
            reset_on_close(stream)
    wait_for(app / 'cancelled')
    assert wire(port, [b'ready']) == dict(bytes=[b'<!DOCTYPE html>ready'.hex()], aborted=False)


def brand_check(app):
    # The public consumer cannot label an unescaped value as trusted by
    # directly constructing a SafeHtml struct.
    bad = app / 'app/invalid.blood'
    bad.write_text('namespace app\npub fn forge() -> plasma.SafeHtml { plasma.SafeHtml { markup: "<x>" } }\n')
    try:
        run = subprocess.run(['blood', 'check', '--frozen'], cwd=app, capture_output=True, text=True, timeout=90)
        message = run.stdout + run.stderr
        assert run.returncode and 'privacy_violation' in message and 'invalid.blood' in message, message
    finally:
        bad.unlink()


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows, inputs = list(cases()), list(plans())
    assert len(rows) == 864 and len(inputs) == 97
    print(Counter(r['kind'] for r in rows), len(inputs), 'streams')
    serial = [[None if part is None else part.hex() for part in pieces] for pieces in inputs]
    traces = list(schedules())
    ref = reference('blood-documents.mjs', dict(cases=rows, streams=serial, schedules=traces))
    with generated('documents', ['runtime/document_response.blood', 'runtime/html_template.blood', 'runtime/html_stream.blood']) as app:
        actual = native(app, rows)
        print(compare(rows, ref['expected'], actual), 'document, template and redirect cases matched Remix 3.5.0')
        observed = native(app, traces)
        print(compare(traces, ref['traces'], observed), 'queued document schedules matched')
        before_failure = ['61', '62', '00ff', 'read', 'read', 'fail', 'read', 'cancel', 'read']
        result = observed[traces.index(before_failure)]
        assert result[:2] == ref['eager']['bytes'] and result[2] == 'error/stopped'
        brand_check(app)
        with serve(app, app / 'bin/app', name='Documents', clean_path=True) as origin:
            port = urlsplit(origin).port
            responses = [wire(port, chunks) for chunks in inputs]
            print(compare(inputs, ref['outputs'], responses), 'streams matched including chunk boundaries and failures')
            eager = inputs.index([b'a', b'b', b'\x00\xff', None])
            assert ref['eager'] == dict(bytes=[b'<!DOCTYPE html>a'.hex(), '62'], aborted=True)
            assert responses[eager] == dict(bytes=[b'<!DOCTYPE html>a'.hex(), '62', '00ff'], aborted=True)
            interruptions(app, port)
            print('Private markup, HEAD, chunk limits, disconnect and reuse passed')
