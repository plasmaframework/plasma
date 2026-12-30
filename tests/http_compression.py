"""Check response and route-level coding against the pinned Remix adapters."""
from collections import Counter
from contextlib import closing
from http.client import HTTPConnection
from itertools import product
from urllib.parse import urlsplit

from differential import compare, generated, native, reference
from server import serve

DEFAULT = ['br', 'gzip', 'deflate']


def row(accept='gzip', method='GET', encodings=DEFAULT, *, headers=(), status=200, empty=False,
        value='Iñtër 🌂\0', count=3, known=False, threshold=1024, level=6, quality=4, route=None):
    result = dict(method=method, accept=accept, value=value, count=count, empty=empty,
                  status=status, headers=list(headers), known=known, threshold=threshold,
                  level=level, quality=quality, encodings=encodings)
    if route:
        result['route'] = route
    return result


def direct():
    accepts = ['', ',', 'br', 'gzip', 'deflate', 'identity', 'identity;q=0', '*', '*;q=0', 'bogus',
               'GZIP, br', 'gzip, deflate, br', 'gzip;q=0, gzip;q=1', 'br;q=0.1,*;q=1',
               '*,br;q=0', 'gzip;q=0, *;q=0.5', 'br;q=0,deflate;q=1,identity;q=1',
               'identity;q=1,gzip;q=0.01', 'gzip;q=invalid, br;q=0.3', 'gzip;q=0.33, br;q=.32, deflate',
               'gzip;q=0, deflate;q=0, br;q=0, identity;q=0', 'GZip;Q=0,identity;q=0', 'unknown, *;q=0.5']
    for accept, method, codings in product(accepts, ['GET', 'HEAD', 'POST'],
                                           [DEFAULT, [], ['gzip'], ['deflate', 'gzip'], ['br', 'br']]):
        yield row(accept, method, codings, headers=[['Vary', 'Origin'], ['ETag', '"v1"'],
                                                   ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']])
    for accept, method, headers in product(['br', 'gzip', 'deflate', '*;q=0', 'identity'], ['GET', 'HEAD'], [
            [], [['Vary', '*']], [['Vary', 'User-Agent, accept-encoding']], [['Vary', 'Origin'], ['Vary', 'x-Trace']],
            [['ETag', 'W/"v1"']], [['ETag', 'w/"v1"']], [['ETag', '']], [['Content-Encoding', 'existing']],
            [['Cache-Control', 'Public, No-Transform']], [['Cache-Control', 'public, max-age=32']],
            [['Accept-Ranges', 'bytes']], [['Accept-Ranges', 'Bytes']], [['Accept-Ranges', 'none']]]):
        yield row(accept, method, headers=headers)
    for accept, method, size in product(DEFAULT, ['GET', 'HEAD'], [0, 1, 1023, 1024, 1025, 8192]):
        yield row(accept, method, value='A', count=size, known=True)
        yield row(accept, method, value='A', count=size, known=False)
    for accept, method in product(DEFAULT, ['GET', 'HEAD']):
        yield row(accept, method, status=302, empty=True)
        yield row(accept, method, status=206)
        yield row(accept, method, status=503, known=True, threshold=0)
    for accept in DEFAULT:
        for level in range(7 if accept == 'br' else 10):
            yield row(accept, value='Testing é', count=200, level=level, quality=min(level, 6))


def middleware():
    for method, accept, (path, media) in product(
            ['GET', 'HEAD'], ['', '*;q=0', '*', 'identity', 'br', 'gzip', 'deflate', 'gzip, deflate, br'],
            [('public', 'text/plain'), ('public', 'application/json; charset=UTF-8'),
             ('public', 'APPLICATION/JSON'), ('public', 'IMAGE/thing+JSON'), ('public', 'image/png'),
             ('public', ';charset=utf-8'), ('skip', 'text/plain'), ('filter', 'image/png; q=0.5'),
             ('filter', 'application/xml'), ('custom', 'text/html'), ('missing', None), ('small', 'text/plain')]):
        if media is None:
            yield row(accept, method, status=302, empty=True, headers=[['Cache-Control', 'no-store']], route=path)
        else:
            yield row(accept, method, value='Walking 雨\n', count=10 if path == 'small' else 500,
                      status=201, headers=[['Content-Type', media], ['Vary', 'Origin'], ['ETag', '"test"'],
                                          ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2'], ['Cache-Control', 'public']],
                      known=path == 'small', route=path)


def wire(origin, rows):
    lengths = {}
    with closing(HTTPConnection(urlsplit(origin).netloc, timeout=5)) as client:
        for r in rows:
            method, path, accept = r['method'], r['route'], r['accept']
            media = dict(r['headers']).get('Content-Type')
            client.putrequest(method, '/' + path, skip_accept_encoding=True)
            if accept:
                client.putheader('Accept-Encoding', accept)
            if media:
                client.putheader('X-Type', media)
            client.endheaders()
            with client.getresponse() as response:
                h = response.getheader
                body = response.read()
                key = path, media, accept
                if method == 'GET':
                    lengths[key] = len(body)
                    if h('Content-Encoding'):
                        assert 0 < len(body) < len(r['value'].encode()) * r['count']
                else:
                    assert body == b''
                assert int(h('Content-Length')) == lengths[key], (r, lengths[key], response.headers)
                yield dict(status=response.status, encoding=h('Content-Encoding'), vary=h('Vary'),
                           ranges=h('Accept-Ranges'), media=h('Content-Type'), tag=h('ETag'),
                           cache=h('Cache-Control'), cookies=response.headers.get_all('Set-Cookie', []), data=body.hex())


def check(rows, results):
    assert len(rows) == len(results)
    ref = reference('blood-compression.mjs', dict(rows=rows, observed=results))
    print(Counter(x['encoding'] for x in results))
    print(compare(rows, ref['expected'], ref['observed']), 'metadata and decoded bodies matched Remix 3.5.0')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows, live = list(direct()), list(middleware())
    assert len(rows) == 592 and len(live) == 192
    with generated('compression', ['runtime/compression.blood']) as app:
        check(rows, native(app, rows))
        with serve(app, app / 'bin/app', name='Coding', clean_path=True) as url:
            check(live, list(wire(url, live)))
