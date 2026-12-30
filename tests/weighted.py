"""Compare mutable preference lists and the standalone date validator."""
from collections import Counter
from datetime import datetime, timezone
from itertools import permutations
from differential import compare, generated, native, reference


def fixtures():
    groups = {
        'media': (['TEXT/html', 'text/plain', 'IMAGE/WebP', 'image/*', '*/*', 'application/json', 'text', 'text/'],
                  ['*/*', 'text/*', '*/json', 'image/png', 'text/html/extra', 'IMAGE/webp', 'text',
                   '*/html;q=0.9,text/*;q=.8', 'text/html;level=2;q=0.1,*/*;q=1']),
        'language': (['en-AU', 'en', 'en-gb', 'fr', 'fr-CA', 'zh-Hant-CN', 'zh-Hans-CN', '*', 'en-'],
                     ['en', 'EN-au', '*-CN', 'fr-BE', 'zh-Hant', 'en-AU;q=.2,en-US;q=.3',
                      'zh-Hant-TW,zh;q=.2,zh-Hans-CN;q=.75', 'en-', 'fr-CA;q=0,FR;q=.9,*;q=.8']),
        'coding': (['GZIP', 'br', 'identity', 'compress', 'deflate', '*', 'zstd'],
                   ['*', 'gzip', 'BR', 'identity', 'identity;q=.1,*;q=.2', '*;q=0', 'br, deflate;q=0',
                    'gzip;q=0,identity,br;q=.1', 'x-gzip']),
    }
    for kind, (offers, extras) in groups.items():
        a, b = offers[:2]
        for part in ['', ' ', ' , ', '*', 'x=y', '; q=0', '=oops', 'foo ; q', 'A,"b,c"', 'x;x="a,b"',
                     'a, A, a', 'X/1/2', 'ä', '\ufeff*', 'x;Q=.1', *extras]:
            for init in (False, True):
                yield dict(kind=kind, raw=part, offers=offers, init=init, stamp=0)
        for q in ['0', '.25', '1.', '0.0', '1', '0.3333333333', '-1', '1e-6', '0x2', '1e-7', '2.5',
                  '0.5; q=0', '0 ;other=skip', '"1.5"', '"0;7"', '" .5 "', '', 'bogus', 'Infinity', '-Infinity']:
            for raw in [f'{a};q={q},{b};q=0.2', f'{b};q=0.75,{a};q={q},*;q=.5',
                        f'{a};Q={q},{a.lower()};q=0; q=1', f'{a};v="test;q=1";q={q}, {b}']:
                yield dict(kind=kind, raw=raw, offers=offers, init=False, stamp=0)
        for raw in [f'{a};q=0,{b};q=1,{a};q=.1', f'{a};q,{b};q=0.5', f'{a};q=1,{b};q=.9,{a};q=1',
                    ','.join(f'x{i};q=0.{(i * 7) % 10}' for i in range(80)) + f',{a};q=.5,{b};q=.5']:
            yield dict(kind=kind, raw=raw, offers=list(reversed(offers)), init=False, stamp=0)

        for numbers in permutations(['bad', '0', '0.5', '1', '2']):
            raw = ','.join(f'{name};q={score}' for name, score in zip(offers, numbers))
            yield dict(kind=kind, raw=raw, offers=offers, init=False, stamp=0)

    for day, actual in [('01 Jan 1970', '1970-01-01'), ('31 Dec 1969', '1969-12-31'),
                        ('01 Jan 0049', '2049-01-01'), ('01 Jan 0050', '1950-01-01'),
                        ('31 Feb 2020', '2020-03-02'), ('29 Feb 1900', '1900-03-01'),
                        ('01 Jan 0000', '2000-01-01'), ('01 Jan 0100', '0100-01-01'),
                        ('01 Jan 9999', '9999-01-01'), ('01 jan 1970', '1970-01-01'),
                        ('00 Jan 1970', '1969-12-31'), ('32 Jan 1970', '1970-02-01')]:
        base = int(datetime.fromisoformat(actual).replace(tzinfo=timezone.utc).timestamp()) * 1000
        for clock, seconds in [('00:00:00', 0), ('24:00:00', 86400), ('12:34:56', 45296),
                               ('23:59:60', 86340), ('00:60:00', 3600), ('24:00:01', 86401)]:
            for weekday in ('Mon', 'Thu', 'sun', 'Bad'):
                yield dict(kind='date', raw=f'{weekday}, {day} {clock} GMT', stamp=base + seconds * 1000,
                           offers=[], init=False)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    rows = list(fixtures())
    print(Counter(row['kind'] for row in rows))
    assert len(rows) == 1044
    expected = reference('blood-weighted.mjs', rows)
    with generated('weighted', ['runtime/weighted_header.blood', 'runtime/range_headers.blood']) as app:
        actual = native(app, rows)
        print(compare(rows, expected, actual), 'weighted field and conditional date cases matched Remix 3.5.0')
