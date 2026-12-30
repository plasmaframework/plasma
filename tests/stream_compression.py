"""Independent stream decoders, visible flushes and native HTTP shutdown."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection, parse_headers
from itertools import product
from random import Random
import socket
from urllib.parse import urlsplit

from differential import generated, native, reference
from documents import take
from server import HOST, reset_on_close, serve, wait_for


CODINGS = ['gzip', 'deflate', 'br']


def sample(encoding, data, **changes):
    defaults = dict(encoding=encoding, level=4, memory=8, window=22 if encoding == 'br' else 15,
                    strategy='default', flush='sync', dictionary='', chunks=[v.hex() for v in data])
    return defaults | changes


def corpus():
    rng = Random(57)
    mixed = [b'', b'x', bytes(range(256)), b'abc' * 80, '🌏 Plasma\n'.encode() * 240, b'final']
    for coding in CODINGS:
        for data, flush in product([
                [], [b''], [b'a'], mixed, [rng.randbytes(500), b'abc' * 600, b'abc' * 1200],
                [b'x' * 16383, b'x', b'x' * 16385], [rng.randbytes(16384)],
                [b'aaaaaaaaaaabbbbb' * 2200], [b'abcd' * 64] * 8,
                [rng.randbytes(32) + b'y' * n for n in [16, 17, 18, 19, 69, 70, 134, 326, 1094, 2118, 4111]],
        ], ('sync', 'full', 'buffer')):
            yield sample(coding, data, flush=flush)
        if coding == 'br':
            for window, quality in product(range(10, 25), [0, 1, 4, 6, 7, 8, 9, 10, 11]):
                yield sample(coding, mixed, level=quality, window=window)
        else:
            for window, strategy in product(range(8 if coding == 'deflate' else 9, 16),
                                            ['default', 'fixed', 'filtered', 'huffman', 'rle']):
                yield sample(coding, mixed, level=9, window=window, strategy=strategy)
            for level, memory in product(range(10), [1, 5, 9]):
                yield sample(coding, mixed, level=level, memory=memory)
    for phrase in ['new page', 'The working library on the hill', '雨' * 11000]:
        yield sample('deflate', [phrase.encode()[:2048], b'new page' * 150], dictionary=phrase)


def invalid():
    for coding in ('gzip', 'deflate'):
        for key, value in [('level', 10), ('window', 7), ('window', 16), ('memory', 0), ('memory', 10)]:
            yield sample(coding, [b'x'], **{key: value})
    yield sample('gzip', [b'x'], window=8)
    yield sample('br', [b'x'], window=9)
    yield sample('br', [b'x'], window=25)
    yield sample('br', [b'x'], level=12)


def check_native(app):
    rows = list(corpus())
    wire = native(app, rows)
    assert all(wire)
    assert reference('blood-stream-compression.mjs', dict(mode='encode', rows=rows, wire=wire)) == len(rows)
    bad = list(invalid())
    assert native(app, bad) == [None] * len(bad)
    print(len(rows), 'encoded streams with buffered controls and', len(bad), 'invalid configurations passed')


def fetch(port, row):
    with closing(HTTPConnection(HOST, port, timeout=10)) as client:
        client.request(row['method'], f"/{row['route']}/{row['source']}", headers={'Accept-Encoding': row['accept']})
        with client.getresponse() as res:
            data = res.read()
            if row['method'] == 'HEAD':
                assert not data
            if row['method'] == 'GET' and row['source'] == 'large' and row['accept'] in CODINGS:
                assert 0 < len(data) < 100_000 and res.chunked
            h = res.getheader
            return dict(status=res.status, encoding=h('Content-Encoding'), tag=h('ETag'), vary=h('Vary'),
                        ranges=h('Accept-Ranges'), media=h('Content-Type'), cookies=res.headers.get_all('Set-Cookie', []),
                        data=data.hex())


def matrix(port):
    rows = [dict(accept=coding, method=method, route=route, source=source)
            for coding, method, route, source in product(
                [*CODINGS, 'identity', 'br;q=0.2,gzip', '*;q=0'], ['GET', 'HEAD'], ['direct', 'middleware'],
                ['plain', 'doc', 'empty', 'private', 'large'])]
    with ThreadPoolExecutor(max_workers=4) as threads:
        wire = list(threads.map(lambda row: fetch(port, row), rows))
    assert reference('blood-stream-compression.mjs', dict(mode='http', rows=rows, wire=wire)) == len(rows)
    print(len(rows), 'HTTP metadata and decoded bodies matched')


@contextmanager
def connection(port, path, coding):
    with socket.create_connection((HOST, port), timeout=8) as sock:
        reset_on_close(sock)
        sock.sendall(f'GET /{path} HTTP/1.1\r\nHost: local\r\nAccept-Encoding: {coding}\r\n\r\n'.encode())
        with sock.makefile('rb') as reader:
            assert reader.readline().startswith(b'HTTP/1.1 200 ')
            headers = parse_headers(reader)
            assert headers.get('Content-Encoding') == coding and headers.get('Transfer-Encoding') == 'chunked', headers
            assert not headers.get('Content-Length')
            yield reader


def decode(coding, data, early=True):
    row = dict(coding=coding, data=data.hex(), early=early)
    return reference('blood-stream-compression.mjs', dict(mode='decode', rows=[row]))[0]


def gated(app, port):
    for coding, kind in product(CODINGS, ['hold', 'dochold', 'frame', 'cancelhold']):
        name = kind + coding
        with connection(port, 'middleware/' + name, coding) as reader:
            data = take(reader)
            prefix = decode(coding, data)
            if kind == 'frame':
                assert 'Shell' in prefix and 'Waiting' in prefix and 'Complete' not in prefix
            else:
                assert prefix == ('<!DOCTYPE html>' if kind == 'dochold' else '') + '<p>First</p>'
            wait_for(app / ('started-' + name))
            if kind != 'cancelhold':
                (app / ('release-' + name)).touch()
                while True:
                    chunk = take(reader)
                    assert chunk is not None
                    if not chunk:
                        break
                    data += chunk
                result = decode(coding, data, False)
                if kind == 'frame':
                    assert 'Complete' in result and result.startswith(prefix)
                else:
                    assert result == prefix + '<p>Last 🌱</p>'
        if kind == 'cancelhold':
            wait_for(app / ('cancelled-' + name))
    for coding in CODINGS:
        with connection(port, 'direct/abort', coding) as reader:
            assert decode(coding, take(reader)) == '<p>First</p>'
            assert take(reader) is None
        with connection(port, 'direct/oversize', coding) as reader:
            assert take(reader) is None
    print('Gated flush, deferred frames, failure, cancellation and reuse passed')


def pressure(app, port):
    # The first child can complete even when all producers are occupied
    # by its siblings. No application producer is available to compress it.
    with connection(port, 'middleware/framebusy', 'gzip') as reader:
        wire = take(reader)
        assert 'Waiting' in decode('gzip', wire)
        for name in ['framebusy', 'two', 'three']:
            wait_for(app / ('started-' + name))
        assert not (app / 'started-four').exists()
        # A live channel still needs to compress its opening and a published
        # event without borrowing one of the three busy body producers.
        event_round_trip(port, 'br', 'pressure')
        assert not (app / 'started-four').exists()
        (app / 'release-framebusy').touch()
        wait_for(app / 'started-four')
        wire += take(reader)
        assert decode('gzip', wire).count('Complete') == 1
        for name in ['two', 'three', 'four']:
            (app / ('release-' + name)).touch()
        while chunk := take(reader):
            wire += chunk
        assert decode('gzip', wire, False).count('Complete') == 4
    print('Live event and ready frame delivered under producer pressure')


def event_round_trip(port, coding, channel):
    with connection(port, 'events/' + channel, coding) as reader:
        data = take(reader)
        assert decode(coding, data).startswith(': connected\nid: ')
        with closing(HTTPConnection(HOST, port, timeout=8)) as client:
            client.request('POST', '/publish/' + channel)
            res = client.getresponse()
            assert res.status == 200
            token = res.read().decode()
        data += take(reader)
        assert f'event: tick\nid: {token}\ndata: Hello from Plasma\n\n' in decode(coding, data)


def events(port):
    for name, method in product(['denied', 'late'], ['GET', 'HEAD']):
        denied = fetch(port, dict(method=method, route='events', source=name, accept='gzip'))
        assert denied['status'] == 403 and denied['encoding'] is None and not denied['ranges'], denied
        assert bytes.fromhex(denied['data']) == (b'Forbidden' if method == 'GET' else b''), denied
    for coding in CODINGS:
        event_round_trip(port, coding, coding)
    print('Incremental SSE across all three codecs passed')


if __name__ == '__main__':
    with generated('stream_compression', ['runtime/content_encoder.blood', 'runtime/stream_coding.blood',
                                           'runtime/deflate_blocks.blood', 'runtime/brotli_blocks.blood']) as app:
        check_native(app)
        with serve(app, app / 'bin/app', name='Compressed', clean_path=True, check_exit=True) as origin:
            port = urlsplit(origin).port
            matrix(port)
            gated(app, port)
            pressure(app, port)
            events(port)
        with serve(app, app / 'bin/app', name='Compressed', clean_path=True, check_exit=True, args=['events']) as origin:
            events(urlsplit(origin).port)
