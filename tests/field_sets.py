"""Compare the combined fields, which have different append and replacement rules."""
from collections import Counter
from itertools import product
from differential import compare, generated, native, reference

NAMES = """
    Accept Accept-Encoding Accept-Language Cache-Control If-Match If-None-Match
    Accept-Charset Accept-Patch Accept-Post Accept-Ranges Access-Control-Allow-Headers
    Access-Control-Allow-Methods Access-Control-Expose-Headers Access-Control-Request-Headers
    Allow Connection Content-Encoding Content-Language Link Permissions-Policy Pragma Prefer
    Preference-Applied Tracestate Via WWW-Authenticate X-Forwarded-For X-Robots-Tag
    Access-Control-Allow-Credentials Access-Control-Allow-Origin Access-Control-Request-Method
    Authorization Content-Location Content-Security-Policy Content-Security-Policy-Report-Only
    Cross-Origin-Embedder-Policy Cross-Origin-Embedder-Policy-Report-Only Cross-Origin-Opener-Policy
    Cross-Origin-Opener-Policy-Report-Only Cross-Origin-Resource-Policy ETag Expect Forwarded From
    Host Idempotency-Key Keep-Alive Location Origin Referer Referrer-Policy Refresh Retry-After
    Server Strict-Transport-Security Traceparent User-Agent X-Content-Type-Options X-Forwarded-Host
    X-Forwarded-Proto X-Frame-Options X-Powered-By Access-Control-Max-Age Age Content-Length
    Max-Forwards Upgrade-Insecure-Requests Date Expires If-Modified-Since If-Unmodified-Since
    Last-Modified Content-Disposition Content-Range Content-Type Cookie Vary If-Range Range
    Set-Cookie X-App
""".split()


def row(kind, name='', one='', two='', start=None, end=None, length=None, size=20):
    return dict(kind=kind, name=name, one=one, two=two, start=start, end=end, length=length, size=size)


def fixtures():
    for name in NAMES:
        for one, two in [('x', 'Y'), ('', 'y'), ('a', ''), (' x  ', ' g ; X=Y  ')]:
            yield row('apply', name, one, two)
    for name in ('Link', 'Vary', 'Cookie', 'Set-Cookie', 'Custom', '', 'bad name', 'ä'):
        for two in ('ok', 'abc\r\ndef', 'x\0y', '☁', '\t  ', 'a=2; b=3', 'Origin, *', 'a=2; Secure', '\nfoo\r'):
            yield row('apply', name, 'a=1', two)
    for name, one, two in product(('blue', 'orange'), ('tag', '*', 'W/"old"', '"value"', 'a b'),
                                  ('42', 'no', '+10', '-2', '3.5', '45end', '', ' 0')):
        yield row('types', name, one, two)
    for first in ('', 'Accept: text/html\r\nAccept-Encoding: gzip\r\nAccept-Language: fr',
                  'range: bytes=0-9,-5\r\nif-match: "q"\r\nIf-None-Match: "z"\r\nIf-Range: "t"',
                  'Content-Disposition: inline; name=x\r\nContent-Type: text/html; charset=old',
                  'set-cookie: a=b\r\nSet-Cookie: c=d; HttpOnly\r\nSet-cookie: e=f\r\nCookie: a=1; a=2',
                  'Vary: Origin, Link\r\nCache-Control: public\r\nX-Meta: 1'):
        for value in ('one', 'a;b', 'x "q"', 'é', ''):
            yield row('edit', one=first, two=value)
    for name, (a, b), total, size in product(
            ('bytes', '', 'unit-x'), [(None, None), (None, 2), (0, None), (0, 0), (2, 1), (1, 2), (2, 4),
                                       (0, 9007199254740991)], ['*', None, 0, 2, 9], [0, 1, 4, 9007199254740992]):
        yield row('bounds', name, '*' if total == '*' else '', '', a, b, None if total == '*' else total, size)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows = list(fixtures())
    print(Counter(row['kind'] for row in rows))
    assert len(NAMES) == 81 and len(rows) == 986
    expected = reference('blood-field-sets.mjs', rows)
    with generated('field_sets', ['runtime/raw_headers.blood', 'runtime/typed_headers.blood']) as app:
        actual = native(app, rows)
        print(compare(rows, expected, actual), 'combined header and structured range cases matched Remix 3.5.0')
