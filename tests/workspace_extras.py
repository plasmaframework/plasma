"""Replay Folio's image and discussion endpoints on a built --workspace app."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from base64 import b64decode
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from events import exchange, frame, next_event
from server import serve


def fetch(origin, path, expected=(200,), body=None, **headers):
    if isinstance(body, dict):
        headers = {'Content-Type': 'application/json', **headers}
        body = json.dumps(body, ensure_ascii=False).encode()
    if body is not None:
        headers = {'X-Folio': '1', 'Origin': origin, **headers}
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)) as client:
        client.request('GET' if body is None else 'POST', path, body, headers)
        response = client.getresponse()
        raw = response.read()
        assert response.status in expected, (path, response.status, raw[:300])
        if response.getheader('Content-Type', '').startswith('image/'):
            assert response.getheader('X-Content-Type-Options') == 'nosniff'
            assert response.getheader('Cross-Origin-Resource-Policy') == 'same-origin'
            assert 'private' in response.getheader('Cache-Control', '')
            assert 'sandbox' in response.getheader('Content-Security-Policy', '')
            return response.getheader('Content-Type'), raw
        assert response.getheader('Content-Type') == 'application/json', (response.headers, raw[:100])
        assert response.getheader('Cache-Control') == 'no-store'
        return response.status, json.loads(raw)


def discussions(origin):
    page = dict(title='Spec', icon='book', cover='', parent='', rank=1, trashed=False,
                wide=False, font='sans', kind='page', fields=[], values=[],
                blocks=[dict(id='b1', type='paragraph', depth=0, tone='default',
                             target='', checked=False, runs=[])])
    for name in ['one', 'two']:
        fetch(origin, f'/api/pages/{name}', body=dict(revision=0, state=page))
    path = '/api/pages/one/comments'
    other = '/api/pages/two/comments'
    state = dict(body='Rain ☁\n<note>', author='Jo', quote='Plan', block='b1', parent='')
    start = dict(revision=0, state=state)
    fetch(origin, '/api/pages/unknown/comments', (404,), body=start)
    fetch(origin, path, (403,), body=start, **{'X-Folio': ''})
    fetch(origin, path, (403,), body=start, Origin='https://another.test')
    fetch(origin, path, (422,), body=dict(revision=0, state={**state, 'body': '☁' * 1366}))
    fetch(origin, path, (422,), body=dict(revision=0, state={**state, 'body': ' '}))
    assert fetch(origin, path)[1] == {'comments': []}
    root = fetch(origin, path, body=start)[1]
    assert root == {**state, 'id': root['id'], 'created': root['created'], 'resolved': False, 'revision': 1}
    assert root['created'] > 1_000_000_000_000
    assert isinstance(root['id'], str) and root['id']
    reply = dict(revision=0, state={**state, 'parent': root['id'], 'body': 'Certainly.'})
    fetch(origin, other, (404,), body=reply)
    child = fetch(origin, path, body=reply)[1]
    assert child['parent'] == root['id']
    resolve = dict(revision=1, state={'resolved': True})
    target = path + '/' + root['id']
    fetch(origin, other + '/' + root['id'], (404,), body=resolve)
    fetch(origin, path + '/' + child['id'], (422,), body=resolve)
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(fetch, origin, target, (200, 409), resolve) for _ in range(2)]
        winner, stale = sorted((job.result() for job in attempts), key=lambda result: result[0])
    latest = {**root, 'revision': 2, 'resolved': True}
    assert winner == (200, latest) and stale == (409, latest)
    assert fetch(origin, path, (409,), body=reply)[1] == latest
    reopen = dict(revision=2, state={'resolved': False})
    assert fetch(origin, target, body=reopen)[1] == {**root, 'revision': 3}
    expected = {'comments': [{**root, 'revision': 3}, child]}
    assert fetch(origin, path)[1] == expected
    assert fetch(origin, other)[1] == {'comments': []}
    assert fetch(origin, '/api/pages/one')[1]['revision'] == 1
    fetch(origin, '/api/pages/three', body=dict(revision=0, state=page))
    print('Comments passed page scoping, rejected writes, concurrent resolve, reopen and page independence.')
    return expected


def discussion_events(origin):
    with exchange(urlsplit(origin).port, '/api/events') as stream:
        assert frame(stream)[0] == ': connected'
        comments = discussions(origin)
        # The last page save marks the end without waiting for a timeout.
        for name, key in [('changed', 'one'), ('changed', 'two')] + [('discussion', 'one')] * 4 + [('changed', 'three')]:
            event, _, data = next_event(stream)
            assert event == 'event: ' + name and data.startswith('data: '), (event, data)
            assert json.loads(data[6:])['id'] == key
        print('SSE published one notification for each committed discussion change.')
        return comments


def upload(origin, data, expected=(200,), mime='image/png', **headers):
    start = (f'--boundary\r\nContent-Disposition: form-data; name="file"; filename="../image.svg"\r\n'
             f'Content-Type: {mime}\r\n\r\n').encode()
    body = start + data + b'\r\n--boundary--\r\n'
    return fetch(origin, '/api/media', expected, body,
                 **{'Content-Type': 'multipart/form-data; boundary=boundary', **headers})[1]


def reject_media(origin):
    fetch(origin, '/api/media', (415,), body={})
    upload(origin, b'<svg/>', (403,), **{'X-Folio': ''})
    upload(origin, b'<svg/>', (415,))
    upload(origin, b'x' * 4_194_304, (415,))
    upload(origin, b'x' * 4_194_305, (413,))
    fetch(origin, '/api/media/missing', (404,))
    fetch(origin, '/api/media/' + '0' * 64, (404,))
    print('Media rejected wrong forms, false file types, missing IDs and uploads above 4 MiB.')


def round_trip(origin):
    # Produce tiny local fixtures with the browser's native encoders. Every
    # browser displays the same bytes returned over the real media route.
    photos = {}
    with sync_playwright() as pw:
        for engine in [pw.chromium, pw.firefox, pw.webkit]:
            with engine.launch() as browser:
                page = browser.new_page()
                page.route('**/*.js*', lambda route: route.abort())
                assert page.goto(origin + '/').status == 200
                if engine == pw.chromium:
                    for mime in ['image/png', 'image/jpeg', 'image/webp']:
                        image_id = page.evaluate("""async mime => {
                            const canvas = document.createElement('canvas')
                            canvas.width = 13
                            canvas.height = 8
                            const ctx = canvas.getContext('2d')
                            ctx.fillStyle = '#004bae'
                            ctx.fillRect(1,1,10,6)
                            const file = await new Promise(done => canvas.toBlob(done, mime))
                            if (file.type !== mime) throw Error('No encoder ' + mime)
                            const form = new FormData()
                            form.append('file', file, 'local.dat')
                            const response = await fetch('/api/media', {
                                method: 'POST', headers: {'X-Folio':'1'}, body: form
                            })
                            if (!response.ok) throw Error(mime + ' ' + await response.text())
                            return (await response.json()).id
                        }""", mime)
                        assert re.fullmatch('[0-9a-f]{64}', image_id)
                        kind, data = fetch(origin, '/api/media/' + image_id)
                        assert kind == mime
                        assert upload(origin, data, mime=mime) == {'id': image_id}
                        upload(origin, data, (415,), mime='image/svg+xml')
                        upload(origin, data[:-1], (415,), mime=mime)
                        photos[image_id] = (mime, data)
                    assert len(photos) == 3
                for image_id in photos:
                    dimensions = page.evaluate("""async id => {
                        const img = new Image()
                        img.src = '/api/media/' + id
                        await img.decode()
                        return [img.naturalWidth, img.naturalHeight]
                    }""", image_id)
                    assert dimensions == [13, 8], (engine.name, image_id, dimensions)
                print(engine.name, browser.version, 'decoded PNG, JPEG and WebP from the native server.')
    return photos


def check(app):
    binary = app / 'bin/app'
    with TemporaryDirectory(prefix='plasma-folio-extras-') as root:
        db = Path(root) / 'test.sqlite'
        with patch.dict(os.environ, FOLIO_DB=str(db), FOLIO_EMPTY='1'):
            with serve(app, binary, name='Folio', clean_path=True, check_exit=True) as origin:
                comments = discussion_events(origin)
                reject_media(origin)
                images = round_trip(origin)
            with closing(sqlite3.connect(db)) as conn:
                assert conn.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
                assert conn.execute('SELECT count(*) FROM folio_media').fetchone() == (3,)
                assert conn.execute('SELECT count(*) FROM folio_comments').fetchone() == (2,)
                for key, mime, data in conn.execute('SELECT id,mime,content FROM folio_media'):
                    assert images[key] == (mime, data)
                # Fill the count allowance in this temporary database. Reuse
                # the existing payload to avoid allocating 128 MiB in CI.
                conn.execute("""
                    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<1021)
                    INSERT INTO folio_media(id,mime,size,content) SELECT printf('%064x',n),mime,size,content
                    FROM ids,(SELECT mime,size,content FROM folio_media LIMIT 1)
                """)
                conn.commit()
            with serve(app, binary, name='Folio', clean_path=True, check_exit=True) as origin:
                assert fetch(origin, '/api/pages/one/comments')[1] == comments
                for image_id, expected in images.items():
                    assert fetch(origin, '/api/media/' + image_id) == expected
                    assert upload(origin, expected[1], mime=expected[0]) == {'id': image_id}
                another = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
                assert '128 MiB' in str(upload(origin, another, (507,)))
    print('SQLite integrity, exact bytes, deduplication, image quota and restart passed.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    check(Path(sys.argv[1]).resolve())
