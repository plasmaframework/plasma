"""Authority, method and controller comparisons over all three Blood adapters."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
from itertools import product
import json
import os
import subprocess
from urllib.parse import urlsplit

from differential import compare, generated, native, reference
from server import serve


def request(origin, row):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=10)) as client:
        client.request(row['method'], row['target'], headers={'Host': row['host'], 'X-Forwarded-Host': 'changed.test'})
        res = client.getresponse()
        return dict(status=res.status, body=res.read().decode(), route=res.getheader('X-Route', ''),
                    kind=res.getheader('X-Kind', ''), trace=res.getheader('X-Trace', ''),
                    allow=res.getheader('Allow', ''))


def canonical(results):
    return [row | dict(body=json.loads(row['body'])) if row['route'] and row['body'] else row for row in results]


def main():
    rows = [dict(host=host, method=method, target=target)
            for host, method, target in product(
                ('blue.test', 'Red.TEST:443', 'view.test:8443', 'other.example.org'),
                ('GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'),
                ('/alias', '/library/about', '/library/ALBUMS', '/library/albums/new', '/library/albums/ABC',
                 '/library/albums/a%2Fb', '/LIBRARY/ALBUMS/a%2Fb', '/library/albums/A%2EB/edit', '/library/albums/blocked',
                 '/library/find', '/library/find?x=1&flag', '/library/find?x=2&flag',
                 '/library/public/one/two', '/missing', '/absent', '/assets/a/b.jpg', '/two/parts'))]
    shared = reference('blood-route-resources.mjs', None)
    maps = [item | dict(form=None) for entry in [shared['plan'], *shared['invalid'], *shared['differences']]
            for group in entry['groups'] for item in group['items']]
    for method, page, action in [('POST', 'index', 'action'), ('PATCH', 'edit', 'save'), ('DELETE', 'page', 'delete'),
                                 ('POST', 'same', 'same'), ('HEAD', 'index', 'headers')]:
        maps.append(maps[0] | dict(base='/albums/:id/', form=dict(page=page, method=method, action=action)))
    oracle = reference('blood-mounts.mjs', dict(rows=rows, maps=maps))
    assert len(maps) == 37 and oracle['catalogues'].count(None) == 10
    assert len(oracle['links']) == 18
    expected = canonical(oracle['results'])
    assert {r['status'] for r in expected} == {200, 403, 404, 405}
    assert any(r['trace'] == 'GCAacg' for r in expected)
    assert any(r['body'] == dict(team='blue', id='a/b', seed='yes') for r in expected)
    with generated('mounts', ['runtime/route_map.blood', 'runtime/url_router.blood', 'runtime/controllers.blood'],
                   guides=[('MOUNTS.md', 1)]) as app:
        binary = app / 'bin/app'
        links = json.loads(subprocess.check_output([binary, 'links'], env=dict(os.environ, PATH=''), timeout=20))
        compare(oracle['links'], oracle['links'], links)
        observed = json.loads(subprocess.check_output(
            [binary, 'maps', json.dumps(maps)], env=dict(os.environ, PATH=''), timeout=20))
        compare(maps, oracle['catalogues'], observed)
        compare(rows, expected, canonical(native(app, rows)))
        wire = [r | dict(body='') if row['method'] == 'HEAD' else r for row, r in zip(rows, expected, strict=True)]
        for args in (['serial'], []):
            with serve(app, binary, name='Mounted', args=args, clean_path=True, check_exit=True) as origin:
                with ThreadPoolExecutor(max_workers=4) as threads:
                    actual = list(threads.map(lambda row: request(origin, row), rows))
                compare(rows, wire, canonical(actual))
        print(len(maps), 'route maps,', len(links), 'mounted declarations and links,', len(rows),
              'requests each over Router.fetch, serial HTTP and concurrent HTTP')


if __name__ == '__main__':
    main()
