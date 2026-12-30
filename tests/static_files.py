"""Native static mounts, including index selection, directory responses and file callbacks."""
from contextlib import closing
from http.client import HTTPConnection
import json
import os
import re
import subprocess
from urllib.parse import urlsplit

from differential import compare, generated, native, PARITY
from server import HOST, serve


def setup(app, data):
    stamp = data['stamp'] * 1_000_000
    for name, content in data['files'].items():
        path = app / name
        assert path.resolve().is_relative_to(app)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        os.utime(path, ns=(stamp, stamp))
    for name, target in data['links'].items():
        path = app / name
        assert path.resolve().is_relative_to(app) and (path.parent / target).resolve().is_relative_to(app)
        path.symlink_to(target)
    blocked = app / 'public/unreadable'
    blocked.mkdir(mode=0o111)
    return blocked


def compare_files(app, cases):
    # Both handlers receive a Web URL's pathname. Dispatch raw origin-form
    # paths separately below to check the native refusal of dot segments.
    paths = json.loads(subprocess.check_output(['node', '-e',
        'console.log(JSON.stringify(JSON.parse(process.argv[1]).map(s=>new URL("http://site.test"+s).pathname)))',
        json.dumps([r['raw'] for r in cases])], timeout=10))
    calls, expected = [], []
    for row, path in zip(cases, paths, strict=True):
        index = row.get('index', True)
        calls.append(dict(path=path, method=row.get('method', 'GET'), mode=row.get('mode', 'weak'),
                          headers=[dict(name=k, value=v) for k, v in row.get('headers', {}).items()],
                          listing=row.get('listFiles', False), index=['index.html', 'index.htm'] if index is True else index or []))
        res = row['result']
        expected.append(dict(status=res.get('status', 0), headers=res.get('headers', {}), text=res.get('text', ''),
                             error=res.get('error', '')))
    actual = native(app, calls)
    listings = 0
    for row, value in zip(cases, actual, strict=True):
        if value['error'] == 'Invalid entity tag':
            value['error'] = 'invalid'
        listing = row['result'].get('listing')
        if not listing:
            continue
        listings += 1
        page = value['text']
        assert page.startswith('<!doctype html>') and 'scrollbar-width:thin' in page, (row['raw'], value['status'])
        assert re.search('<title>(.*?)</title>', page)[1] == listing['title']
        rows = [list(m) for m in re.findall(r'<tr><td><a href="([^"]*)">(.*?)</a></td><td>(.*?)</td><td>(.*?)</td></tr>', page)]
        assert rows == listing['rows'], (row['raw'], rows, listing['rows'])
        value['text'] = ''
    count = compare(calls, expected, actual)
    assert count == 282 and listings > 0
    print(f'Compared {count} native responses including {listings} ordered listings')


def mounted(app):
    with serve(app, app / 'bin/app', name='Mount', clean_path=True, check_exit=True) as origin:
        def request(path, status=200, method='GET', fields=None):
            with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=10)) as conn:
                conn.request(method, path, headers=fields or {})
                with conn.getresponse() as reply:
                    body = reply.read()
                    assert reply.status == status, (path, reply.status, body[:100])
                    if status == 400:
                        assert reply.getheader('X-Outer') is None
                        assert json.loads(body) == {'error': 'Invalid request target'}
                    else:
                        assert reply.getheader('X-Outer') == 'after'
                        assert reply.getheader('Cache-Control') == 'no-store'
                    return body, reply.getheader('Content-Length')

        assert request('/assets/text.txt') == (b'plain text', '10')
        assert request('/assets/text.txt', method='HEAD') == (b'', '10')
        assert request('/assets/dir')[0] == b'preferred'
        assert request('/assets/text.txt', 206, fields={'Range':'bytes=1-4'}) == (b'lain', '4')
        assert request('/assets/ok.css')[0] == b'plain text'
        listing = request('/assets/gallery')[0]
        assert b'/assets/gallery/folder2' in listing and b'<svg>' not in listing
        assert request('/assets/gallery', method='HEAD') == (b'', str(len(listing)))
        assert request('/assets/text.txt', 404, method='POST')[0] == b'Next POST'
        for path in ['/assets/private.txt', '/assets/blocked.css', '/assets/blocked-dir/secret.txt',
                     '/assets/broken.css', '/assetsX/text.txt', '/text.txt']:
            assert request(path, 404)[0] == b'Next GET'
        for path in ['/assets/../publicish/secret.txt', '/assets/dir/../text.txt', '/assets/dir/%2E%2e/text.txt']:
            request(path, 400)
        print('Checked a mounted worker with real HEAD, range, filter, links, traversal and fallthrough')


if __name__ == '__main__':
    fixtures = json.loads(subprocess.check_output(['node', PARITY / 'static-boundaries.mjs','--json'], timeout=45))
    with generated('static_files', ['runtime/static_files.blood', 'runtime/middleware.blood']) as project:
        folder = setup(project, fixtures)
        try:
            compare_files(project, fixtures['cases'])
            mounted(project)
        finally:
            folder.chmod(0o700)
