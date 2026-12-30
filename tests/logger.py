"""Compare the access middleware, log adapters and host terminal policy."""
from datetime import datetime
from itertools import product
import subprocess
from zoneinfo import ZoneInfo

from differential import compare, generated, native, reference

FORMAT = ('%date|%dateISO|%duration|%contentLength|%contentType|%host|%hostname|%method|%path|%pathname|'
          '%port|%protocol|%query|%referer|%search|%status|%statusText|%url|%userAgent|%x|%bad_key|%9|%%date|% 🌡')


def row(origin='https://example.test', path='/log', method='GET', status=200, reason='', length=None, media=None,
        agent=None, referer=None, zone='UTC', start=0, duration=0, colours=False, format=FORMAT,
        handler=False, fail='', middleware=False):
    offset = int(datetime.fromtimestamp(start / 1000, ZoneInfo(zone)).utcoffset().total_seconds())
    return locals()


def cases():
    for method, status, colours in product(('HEAD', 'GET', 'PUT', 'POST', 'PATCH', 'DELETE', 'OPTIONS', 'COPY'),
                                           (200, 204, 299, 300, 308, 399, 400, 404, 499, 500, 599), (False, True)):
        yield row(method=method, status=status, colours=colours, reason='Note', agent='Test/2.0', referer='https://site/')
    for length, duration, colours in product((None, '', '0', '1023', '1024', '102399', '102400', '1048575', '1048576',
                                              '10.5', '0x1000', '2e3', '-9000', '9007199254740991', '9007199254740992',
                                              '1024x', 'Infinity', 'bad'), (-1, 0, 99, 100, 499, 500, 999, 1000), (True, False)):
        yield row(length=length, duration=duration, colours=colours, media='image/png')
    for origin, path in product(('https://exAMPLE.test:443', 'http://site:80', 'https://[::1]:9876', 'http://host:8000'),
                                ('/', '/docs/v1', '/%E5%A4%A9?a=2&b=%2F+%25', '/p?key&key=&a=?q', '/a//b')):
        yield row(origin=origin, path=path)
    for zone, stamp, format in product(('Australia/Adelaide', 'Asia/Kathmandu', 'America/St_Johns', 'UTC'),
                                       (-1, 0, 1577836800120, 1709164800007, 1787518799999, 1809000011123),
                                       (None, FORMAT)):
        yield row(zone=zone, start=stamp, format=format)
    for handler, fail, status, colours, format in product((True, False), ('', 'route', 'write'), (200, 302, 403, 500),
                                                          (True, False), (None, FORMAT)):
        if handler and fail == 'write':
            continue
        yield row(handler=handler, fail=fail, status=status, colours=colours, format=format, middleware=True,
                  media='text/plain; charset=utf-8', duration=500)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows = list(cases())
    assert len(rows) == 612, len(rows)
    expected = reference('blood-logger.mjs', rows)
    with generated('logger', ['runtime/logger.blood', 'runtime/terminal.blood'], guides=[('LOGGING.md', 2)]) as app:
        print(compare(rows, expected, native(app, rows)), 'access log observations matched Remix 3.5.0')
        for colour in (True, False):
            config = {'PATH': '', 'FORCE_COLOR': '1' if colour else '0'}
            actual = subprocess.check_output([app / 'bin/app'], cwd=app, env=config, timeout=5)
            control = row(colours=colour, format='%method %pathname %status', path='/test')
            line = reference('blood-logger.mjs', [control])[0]['messages'][0]
            assert actual == (line + '\n').encode()
        print('Host clock and output service passed with forced colour on and off')
