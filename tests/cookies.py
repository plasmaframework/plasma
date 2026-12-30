"""Cross-read deterministic cookie wires and exercise the value session middleware."""
from itertools import product
import json
from secrets import token_hex

from differential import compare, generated, native, reference

CURRENT, PREVIOUS, OLDER = (token_hex(32) for _ in range(3))


def settings(age=None, http=None, site=None, expires=None, secure=None, partitioned=None, path=None, domain=None):
    return locals()


def row(value='', name='theme', keys=(), custom=False, base=None, edit=None, header=None, operation='', https=True, delay=0):
    base = base or settings()
    edit = edit or settings()
    keys = list(keys)
    return locals()


def direct():
    for value, custom, keys in product(['', 'ok', 'a.b.c', 'one+two/three', 'refuse'],
                                        [True, False], [[], [CURRENT], [PREVIOUS, OLDER]]):
        yield row(value, keys=keys, custom=custom)
    for value, keys in product(['🎉', '日付', 'a b', 'abc=+/&&', '\x00\na;b', '{"role":"guest"}'],
                               [[], [CURRENT], [PREVIOUS, OLDER]]):
        yield row(value, keys=keys)
    for header in [None, '', 'unrelated=42', 'theme=', 'theme=oops!', 'theme=zh==', 'theme=YQ', 'theme=YQ==',
                   'theme=AA==', 'theme=YQ==; theme=Yg==', 'theme="YWI="', 'theme=data.refuse', 'theme=data.good']:
        for custom in [False, True]:
            yield row('hello', custom=custom, header=header)
    for site, age, http, secure, partitioned in product([None, 'lax', 'strict', 'none'], [None, 0, -1, 600],
                                                       [None, True, False], [None, True, False], [None, False, True]):
        base = settings(age, http, site, 1700000000999, secure, partitioned, '/settings', '.example.test')
        yield row('updates', keys=[CURRENT, PREVIOUS], base=base)
        yield row('updates', keys=[CURRENT, PREVIOUS], base=base,
                  edit=settings(0, False, 'lax', 0, True, False, '/test', 'app.example.test'))


def seed():
    value = json.dumps(dict(i='known', d=[{'visitor': 'abc'}, {}]), separators=(',', ':'))
    for age, expires in [(None, None), (60, None), (0, None), (None, 61800), (15, 50000)]:
        for secure, http in product([None, True, False], [True, False, None]):
            base = settings(age=age, expires=expires, secure=secure, http=http)
            wrapped = value if age is None and expires is None else json.dumps(
                dict(value=value, expires=60000), separators=(',', ':'))
            yield row(wrapped, keys=[OLDER], base=base)


def rows(app):
    inputs = list(direct())
    anchors = list(seed())
    anchors.extend(row(text, keys=[OLDER], base=settings(age=10)) for text in [
        'not-json', 'null', '{"value":"x","expires":"20"}', '{"value":{},"expires":100}', '{}'])
    expected = reference('blood-cookies.mjs', anchors)
    actual = native(app, anchors)
    compare(anchors, expected, actual)
    for base, out in zip(anchors, expected, strict=True):
        pair = out['line'].split(';')[0]
        for keys in [[CURRENT], [CURRENT, PREVIOUS, OLDER]]:
            inputs.append(row('original', header=pair, keys=keys))
        for op, https in product(['read', 'destroy', 'swap', 'duplicate', 'throw'], [True, False]):
            inputs.append(row(header=pair, keys=[CURRENT, OLDER], base=base['base'], operation=op, https=https))
        if base['value'].startswith(('{"value":"{', '{"i":')):
            for delay in [59999, 60000, 60001]:
                for https in [True, False]:
                    inputs.append(row(header=pair, keys=[CURRENT, OLDER], base=base['base'],
                                      operation='read', delay=delay, https=https))
            inputs.append(row(header=pair, keys=[CURRENT, OLDER], base=base['base'], operation='change', delay=123))
    inputs.extend([row(operation='read'), row(operation='destroy', keys=[CURRENT]),
                   row(operation='read', header='theme=unparseable', keys=[CURRENT])])
    expected = reference('blood-cookies.mjs', inputs)
    actual = native(app, inputs)
    total = compare(inputs, expected, actual)
    # The locked implementation also reads the native middleware's signed outputs.
    replies = [row(keys=[CURRENT], header=item['fields'][-1].split(';')[0]) for item in actual
               if len(item['fields']) == 2 and not item['fields'][-1].startswith('theme=;')]
    assert len(replies) == 45
    decoded = reference('blood-cookies.mjs', replies)
    assert all('visited' in item['read'] for item in decoded)
    compare(replies, decoded, native(app, replies))
    strict = [row('ok', keys=['short']), row(keys=[CURRENT], operation='read', header='theme=; theme=')]
    pinned = reference('blood-cookies.mjs', strict)
    assert pinned[0]['roundtrip'] == 'ok' and pinned[1]['status'] == 202
    refused = native(app, strict)
    assert refused[0]['error'] == 'options' and refused[1]['status'] == 0 and refused[1]['error'] == 'read'
    print(f'cookies: {len(anchors)} issued, {total} comparisons, {len(replies)} native responses cross-read')


if __name__ == '__main__':
    with generated('cookies', ['runtime/cookie_codec.blood', 'runtime/value_middleware.blood']) as app:
        rows(app)
