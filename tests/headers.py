"""Compare typed response ranges and raw metadata with the pinned header classes."""
from differential import compare, generated, native, reference


def fixtures():
    for name in ('content-type', 'SET-cookie', 'Cookie', 'ETag', 'X-XSS-Protection', 'x-www-te-ct',
                 'x--path', 'bad name', 'bad:name', ' X-Field ', '', '\ufefftest', '\u0085test', 'x-©'):
        for value in ('', '  abc ', 'é', '\t one:two\t', 'x\ry', 'xy\nstale', 'hé\0', 'a\x03b',
                      '\ufeffyes\ufeff', '\u0085ok', 'a\u2028rest', '🪐'):
            raw = f'{name}: {value}\r\n{name}: more\r\nNo delimiter\r\nX-Date: 42'
            yield dict(kind='raw', value=raw, size=0)
    for value in (
        '', ' :a', 'invalid', 'X-Field: first: second', 'Content-Type: text/html\r\nCache-Control: no-cache',
        'Unknown line\r\nZ: z\r\n\r\nA: a\r\n', 'X-Field:  \t a \r\nx-fiELD: b\r\nX-Field:  ',
        'ETag: "abc"\r\nWWW-Authenticate: Basic\r\nX-Xss-Protection: 1\r\nTE: trailers\r\nExpect-CT: abc',
        'X--CT-: a\r\n-Header: b\r\nX-Field: 0', 'Cookie: a=1\r\ncoOkie: b=2\r\nCookie: c=3',
        'SET-COOKIE: a=1; Path=/\r\nx-field: ok\r\nset-cookie: b=2; HttpOnly\r\nSet-cookie: a=3',
        ' x-field : text \r\n Bad name: skip\r\nX-Field: yes\r\nHeader\t: allow',
        'X-Field: \0\r\nX-Field: 日本\r\nX-Field: café\r\nX-Field: 😊',
        'X-Field: first\nsecond: ignored', 'A: 0\rB: 1', '\ufeffX-Field: \u2002space\u2002',
        'X-Field: \u0085a\u0085', 'X-Field: \xa0a\xa0', 'X-Field: a\u2028b',
        'X-Field:\r\nX-Field: 2\r\nX-Field:\r\nX-Field: 3',
        "a!#$%&'*+-.^_`|~: punctuation", 'Vary: Origin\r\nVary: Accept\r\nCookie: a=b',
        'Connection: close\r\nContent-Length: 7\r\nTransfer-Encoding: chunked',
        '\r\n'.join(f'x-field: {n}\r\nitem-{n:02d}: ok' for n in range(40, 0, -1)),
    ):
        yield dict(kind='raw', value=value, size=0)
    for value in ('', '""', '"A"', '"a"', '"🎵"', '"é"', '"a,b"', '"a b"', '"bad"tag"', 'W/"A"', '*',
                  'Wed, 31 Dec 1969 23:59:59 GMT', 'Thu, 01 Jan 1970 00:00:00 GMT',
                  'Thu, 01 Jan 1970 00:00:01 GMT', 'Thu, 01 Jan 1970 00:00:02 GMT',
                  'Thu, 01 Jan 1970 00:00:00 GMT ', 'Thu Jan  1 00:00:00 1970', 'invalid'):
        yield dict(kind='if-range', value=value, size=0)
    for value in ('bytes=0-0', 'bytes=1-', 'bytes=-0', 'bytes=-1', 'bytes=-20', 'bytes=2-5, 6-9',
                  'p_2=  2-6 , 4-4 , 15- , -3 ', 'BYTES=90-100,0-2', 'bytes=1-0', 'bytes=3-3,2-1',
                  'bytes=00-0001', 'bytes=1-2,', 'bytes=,-4', 'bytes=-', 'bytes=', '=', '',
                  'bytes=1 -2', ' bytes=1-2', 'bytes =1-3', 'X-Range=1-2', 'words=1-3,abc', 'bytes=+2-3',
                  'bytes=\t0-1\t', 'bytes=0-1\n', 'bytes=\u00a01-2  ', 'bytes=99999999999999999999-', 'bytes雨=1-2',
                  'bytes=9007199254740993-9007199254740992', 'bytes=0-' + '9' * 200,
                  'bytes=' + '0' * 70 + '3-4', 'bytes=0-2,3-6,0-2', 'bytes=-99999999999999999999'):
        for size in (0, 1, 4, 10, 9007199254740991, 9007199254740992):
            yield dict(kind='range', value=value, size=size)
    for unit in ('bytes', 'pages_2', 'x-y', ''):
        for part in ('0-0/1', '00-03/004', '2-1/4', '2-8/8', '9-9/*', '0-0/0', '*/*', '*/123',
                     '*/0', '0-/1', '-2/3', '0-0/', '0-0/-1', '5-6/7 ', '1-2/3/4', '1-2/3\n',
                     '1-2/9007199254740991', '2-2/4,3-3/4'):
            yield dict(kind='content', value=unit + ' ' + part, size=0)
    for value in ('bytes\t0-1/2', 'bytes  2-3/4', 'bytes\u20029-10/11', 'bytes\u00851-2/3', 'bytes\n1-2/3', ''):
        yield dict(kind='content', value=value, size=0)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows = list(fixtures())
    expected = reference('blood-headers.mjs', rows)
    assert len(rows) == 486
    with generated('headers', ['runtime/raw_headers.blood', 'runtime/range_headers.blood']) as app:
        actual = native(app, rows)
        print(compare(rows, expected, actual), 'raw, If-Range, Range and Content-Range cases matched Remix 3.5.0')
