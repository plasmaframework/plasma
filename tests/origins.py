"""Check Fetch Metadata, legacy Origin, route exemptions and form overrides."""
from contextlib import closing
from http.client import HTTPConnection
from itertools import product
import json
from urllib.parse import urlencode, urlsplit

from differential import compare, generated, native, reference
from server import serve

HERE = 'https://app.example'
TRUSTED = 'https://ui.example'
OTHER = 'https://outside.example'
RULES = ['POST /events/{id}', 'DELETE /objects/{all...}', '/hooks/']


def case(method='POST', path='/update', *, site=None, origin=None, trusted=(), rules=(), custom=False,
         field='verb', body=None, scoped=False, public=HERE, extras=()):
    headers = list(extras)
    if site is not None:
        headers.append(['Sec-Fetch-Site', site])
    if origin is not None:
        headers.append(['Origin', origin])
    if body is not None:
        headers.append(['Content-Type', 'application/x-www-form-urlencoded'])
    return dict(method=method, path=path, headers=headers, body=body or '', public_origin=public,
                origins=list(trusted), bypass=list(rules), custom=custom, override=body is not None,
                field=field, scoped=scoped)


def signals():
    for method, site, origin in product(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
                                        [None, '', 'none', 'same-Origin', 'same-site', 'cross-site', 'unknown'],
                                        [None, '   ', HERE, OTHER, TRUSTED, 'null', 'https://[::1]', 'HTTP://APP.EXAMPLE',
                                         'https://APP.EXAMPLE:443', HERE + ':8443', 'not an origin']):
        yield case(method, site=site, origin=origin, trusted=[TRUSTED])
    for site, source, public in product(
            ['cross-site', None], [HERE, 'http://localhost:8181', 'https://[::1]:8443', TRUSTED, OTHER],
            [HERE, 'http://localhost:8181', 'https://[::1]:8443']):
        yield case(site=site, origin=source, public=public, trusted=['  HTTPS://UI.Example:443 '], custom=True)
    for value in ['', 'null', ' ', 'user@example.com', 'http://', HERE + '/', HERE + '/p', HERE + '?q',
                  HERE + '#top', 'custom://host', 'https://user@host', 'https://user:pass@host', 'https://host:99999']:
        yield case(trusted=[value], site='cross-site', origin=value)
    for pattern in ['', 'GET', 'GET hello', 'post /test', 'TRACE /test', 'ANY /test', '/a?b', '/a#z',
                    '/a//b', '/{}', '/{$}', '/{...}', '/{tail...}/next', 'relative', '/{a...}/{b}']:
        yield case(site='cross-site', rules=[pattern])


def routes():
    for pattern, method, path in product(
            ['/', '/items', ' POST\t/items ', '/items/', '/items/{id}', '/items/{tail...}', 'PUT /items/{id}/',
             '/items/{id}/edit', 'POST /items/edit', 'PATCH /items/{a}/{b...}', '/ite{ms', '/%23'],
            ['POST', 'PUT', 'PATCH'],
            ['/', '/items', '/items/', '/itemsx', '/items/1', '/items/1/', '/items/edit?a=1', '/items/1/edit',
             '/items/1/edit/', '/items/1/edit/name', '/items/a%2Fb', '/%23', '/other/items', '/items?a=1']):
        yield case(method, path, rules=[pattern], site='cross-site', custom=True)


def overrides():
    yield case(body='other=PUT', extras=[['X-HTTP-Method-Override', 'OPTIONS']])
    yield case(body='', extras=[['X-HTTP-Method-Override', 'OPTIONS']])
    for field, target, scoped in product(
            ['verb', '_method', '', 'X', 'x.y'], ['GET', 'head', 'OPTIONS', 'post', 'PUT', 'pAtCh', 'DELETE',
                                                  ' patch ', 'any', '', 'TRACE', 'foo', 'poſt', 'optıons', 'poﬆ', 'poﬅ'], [True, False]):
        form = urlencode([(field, target), (field, 'GET'), ('_method', 'DELETE')])
        yield case(field=field, body=form, scoped=scoped, extras=[['X-HTTP-Method-Override', 'OPTIONS']])
    for target, scopes, site in product(['GET', 'HEAD', 'PATCH', 'DELETE'], [True, False], ['same-origin', 'cross-site']):
        yield case(path='/events/1', body='_method=put&verb=' + target, scoped=scopes, site=site,
                   custom=True, rules=['PUT /events/{id}'])
        yield case(path='/events/1', body='_method=put&verb=' + target, scoped=scopes, site=site,
                   custom=True, rules=['POST /events/{id}'])


def live():
    for path, site, origin, target in product(
            ['/events', '/events/5', '/events/5/', '/objects/1', '/hooks/', '/other'],
            [None, 'same-origin', 'same-site', 'cross-site'], [HERE, TRUSTED, OTHER], ['PATCH', 'GET']):
        yield case(path=path, site=site, origin=origin, trusted=[TRUSTED], rules=RULES,
                   body='_method=DELETE&verb=' + target, scoped=True, custom=True)


def wire(app, cases):
    args = [json.dumps(cases[:1]), 'serve']
    with serve(app, app / 'bin/app', name='Origins', clean_path=True, args=args) as origin:
        with closing(HTTPConnection(urlsplit(origin).netloc, timeout=5)) as client:
            for row in cases:
                client.request(row['method'], row['path'], row['body'], dict(row['headers']))
                with client.getresponse() as res:
                    yield dict(status=res.status, body=res.read().decode(), outer=res.getheader('X-Outer'),
                               reached=res.getheader('X-Reached'), method=res.getheader('X-Method'))
            for key, value in [('Origin', TRUSTED), ('Sec-Fetch-Site', 'same-origin')]:
                client.putrequest('POST', '/events/5')
                client.putheader(key, value)
                client.putheader(key, value)
                client.putheader('Content-Length', '0')
                client.endheaders()
                with client.getresponse() as res:
                    assert res.status == 409 and res.getheader('X-Reached') is None, (key, res.status)
                    assert res.read().startswith(b'cross-origin-request')


def differences(app):
    rows = [case(site='cross-site', origin=TRUSTED + '/path', trusted=[TRUSTED]),
            case(origin=HERE + '/'), case(site='cross-site', rules=['/a/'], path='/a//b'),
            case(site='cross-site', origin='wss://host', trusted=['wss://host'])]
    expected = reference('blood-origins.mjs', rows)
    actual = native(app, rows)
    assert all(r['status'] == 202 for r in expected), expected
    assert all(r['status'] == 403 and r['reached'] is None for r in actual[:3]) and actual[3] is None, actual
    print('Four stricter decisions checked separately')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    with generated('origins', ['runtime/cross_origin.blood']) as app:
        for source, size in [(signals, 597), (routes, 504), (overrides, 194), (live, 144)]:
            rows = list(source())
            assert len(rows) == size, (source.__name__, len(rows))
            expected = reference('blood-origins.mjs', rows)
            actual = list(wire(app, rows)) if source == live else native(app, rows)
            print(source.__name__, compare(rows, expected, actual), 'matched Remix 3.5.0')
        differences(app)
