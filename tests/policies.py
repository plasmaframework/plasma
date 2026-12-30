"""Compare CORS resolvers and nested CSP middleware in a generated application."""
from itertools import product

from differential import compare, generated, native, reference


def cases():
    for path, origin, request, forward in product(
            ['/public', '/fixed', '/empty', '/users'],
            [None, 'https://app.allowed.example', 'http://app.allowed.example', 'https://site.example',
             'https://allowed.example', 'https://service.example'],
            ['get', 'options', 'simple', 'preflight', 'private', 'headers'], [False, True]):
        method = 'GET' if request == 'get' else 'OPTIONS'
        headers = [['Origin', origin]] if origin else []
        if request not in ['get', 'options']:
            headers.append(['Access-Control-Request-Method', 'PUT'])
        if request in ['preflight', 'private', 'headers']:
            headers.append(['Access-Control-Request-Headers', 'X-Api, x-api, X-A'])
        if request in ['private', 'headers']:
            headers.append(['Access-Control-Request-Private-Network', 'TRUE' if request == 'private' else 'false'])
        yield dict(kind='cors', path=path, headers=headers, method=method, status=201, media='', filtered=False,
                   forward=forward)
    for status, media, filtered in product([200, 201, 204, 304, 404, 500], [
            'text/html', 'text/plain', 'application/xhtml+xml', 'TEXT/HTML; charset=UTF-8', 'image/svg+xml',
        ], [True, False]):
        yield dict(kind='csp', path='/page', headers=[], method='GET', status=status, media=media, filtered=filtered,
                   forward=False)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows = list(cases())
    assert len(rows) == 348
    rows.extend(dict(row, kind='base64') for row in rows[:] if row['kind'] == 'csp')
    assert len(rows) == 408
    expected = reference('blood-policies.mjs', rows)
    with generated('policies', ['runtime/cors.blood', 'runtime/csp.blood', 'runtime/middleware.blood']) as app:
        print(compare(rows, expected, native(app, rows)), 'CORS and nested CSP cases matched Remix 3.5.0')
