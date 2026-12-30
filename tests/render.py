"""Compare native rendering and every internal frame request with the Fetch middleware."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import re
from urllib.parse import urlsplit

from server import HOST, serve

from differential import compare, generated, native, reference


def ordered(result):
    for call in result['calls']:
        call['headers'].sort()
    result['headers'].sort()
    marker = re.search(r'<!-- rmx:f:(f[0-9a-f]+) -->', result['text'])
    if marker:
        result['text'] = result['text'].replace(marker.group(1), 'f_ID')
    return result


def live(port, item):
    path = '/other' if item == 'other' else '/item/' + item
    with closing(HTTPConnection(HOST, port, timeout=8)) as client:
        client.request('HEAD' if item == 'head' else 'GET', path)
        with client.getresponse() as response:
            headers = response.headers
            text = response.read().decode()
            if item in ('bad', 'other'):
                assert headers.get_all('Set-Cookie') == ['outer=2']
                assert 'Content-Security-Policy' not in headers
                if item == 'other':
                    assert response.status == 200 and text == 'other' and headers['X-After'] == 'other/false'
                else:
                    assert response.status == 500 and text == 'unavailable' and headers['X-After'] == 'detail/false'
                return
            assert response.status == 201 and headers['X-After'] == 'detail/true'
            assert headers.get_all('Set-Cookie') == ['inner=1', 'outer=2']
            nonce = re.fullmatch(r"script-src 'nonce-([0-9a-f]{64})'", headers['Content-Security-Policy'])[1]
            if item == 'head':
                assert not text
                return nonce
            assert text.startswith('<!DOCTYPE html><html><head>') and text.count('nonce="' + nonce + '"') == 2
            assert f'<body>{item}<script' in text
            if item == 'stream':
                assert response.chunked
                assert text.index('waiting') < text.index('rmx:flush document') < text.index('<b>ready</b>')
            return nonce


if __name__ == '__main__':
    cases = reference('blood-render.mjs', {})
    rows = [entry['request'] for entry in cases]
    assert Counter(row['frame'] for row in rows) == {False: 52, True: 86}
    expected = [ordered(entry['expected']) for entry in cases]
    with generated('render', ['runtime/renderer.blood', 'runtime/render_frames.blood', 'runtime/render_nodes.blood']) as app:
        actual = [ordered(row) for row in native(app, rows)]
        print(compare(range(len(rows)), expected, actual), 'render cases matched with',
              sum(len(row['calls']) for row in actual), 'internal calls')
        with serve(app, app / 'bin/app', name='Render', clean_path=True, check_exit=True) as origin:
            values = ['bad', 'stream', 'other', 'head'] + list(map(str, range(32)))
            with ThreadPoolExecutor(max_workers=6) as pool:
                replies = list(pool.map(lambda item: live(urlsplit(origin).port, item), values))
            assert len(set(filter(None, replies))) == 34
            print(len(values), 'requests passed with fresh nonces, scope isolation, late fields and shell failure')
