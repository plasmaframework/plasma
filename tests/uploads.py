"""Compare multipart forms in memory and on the wire, then interrupt an atomic save."""
import argparse
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import ROOT, request, wait_for, reset_on_close, serve

CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-uploads.mjs'
TYPE = 'multipart/form-data; boundary="xY"'


def post(origin, target, media, body, *, chunks=False):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=10)) as conn:
        data = (body[i:i + 1] for i in range(len(body))) if chunks else body
        conn.request('POST', target, data, {'Content-Type': media}, encode_chunked=chunks)
        res = conn.getresponse()
        return dict(status=res.status, after=res.getheader('X-After'), body=res.read().decode())


def verify(case, actual):
    result = json.loads(actual['body']) if actual['status'] == 200 else actual['body']
    assert (case['status'], case['after'], case['result']) == (
        actual['status'], actual['after'], result), (case['label'], case['result'], actual)


def compare(app, binary):
    cases = json.loads(subprocess.check_output(['node', ORACLE], timeout=20))
    assert len(cases) == 42
    with serve(app, binary, clean_path=True, name='Uploads', check_exit=True) as origin:
        for case in cases:
            direct = subprocess.check_output([binary, case['media'], case['hex']], cwd=app, timeout=10)
            verify(case, json.loads(direct))
            body = bytes.fromhex(case['hex'])
            for chunks in (False, True):
                verify(case, post(origin, '/inspect', case['media'], body, chunks=chunks))
        verify(cases[0], post(origin, '/inspect', TYPE, bytes.fromhex(cases[0]['hex'])))
    print('42 Remix forms matched in memory, with Content-Length and with one-byte HTTP chunks')


def upload(data):
    return (b'--xY\r\nContent-Disposition: form-data; name="doc"; filename="../outside"\r\n'
            b'Content-Type: application/octet-stream\r\n\r\n' + data + b'\r\n--xY--\r\n')


def start(origin, body, target='/save', *, length=None, expect=False):
    sock = socket.create_connection(('127.0.0.1', urlsplit(origin).port), timeout=7)
    size = len(body) if length is None else length
    headers = (f'POST {target} HTTP/1.1\r\nHost: local\r\nConnection: close\r\n'
               f'Content-Type: {TYPE}\r\nContent-Length: {size}\r\n')
    if expect:
        headers += 'Expect: 100-continue\r\n'
    sock.sendall(headers.encode() + b'\r\n' + body)
    return sock


def storage(app, binary):
    folder = app / 'private'
    saved = folder / 'latest'
    original = b'previous version'
    data = (bytes(range(256)) * 600)[:150000]
    body = upload(data)
    with serve(app, binary, name='Storage', args=['storage'], clean_path=True, check_exit=True) as origin:
        def save(payload):
            return post(origin, '/save', TYPE, payload)['status']

        assert save(body) == 500 and not folder.exists()
        folder.mkdir()
        assert save(upload(original)) == 201 and saved.read_bytes() == original
        assert saved.stat().st_mode & 0o077 == 0
        for payload, expected in [(body[:-2] + b'!', 400), (body[:-4], 400), (upload(data + b'x'), 413),
                                  (b'--xY--', 422), (upload(original)[:-8] + body, 413)]:
            actual = save(payload)
            assert actual == expected, (actual, expected)
            assert saved.read_bytes() == original and list(folder.iterdir()) == [saved]
        with start(origin, b'', length=262145, expect=True) as sock:
            reply = sock.makefile('rb').read()
            assert reply.startswith(b'HTTP/1.1 413') and b'100 Continue' not in reply
        with start(origin, body[:500], length=len(body)):
            pass
        with start(origin, body, '/save?hold') as client:
            wait_for(app / 'staged')
            temps = set(folder.iterdir()) - {saved}
            assert len(temps) == 1 and temps.pop().stat().st_size == 65536
            assert saved.read_bytes() == original
            assert request(origin, '/health') == b'ready'
            # FIN can still mean the client is waiting for the response.
            reset_on_close(client)
        wait_for(app / 'cancelled')
        assert list(folder.iterdir()) == [saved] and saved.read_bytes() == original
        with start(origin, body) as client:
            client.shutdown(socket.SHUT_WR)
            with client.makefile('rb') as reply:
                assert reply.read().startswith(b'HTTP/1.1 201 ')
        assert saved.read_bytes() == data
        assert save(upload(original)) == 201 and saved.read_bytes() == original
        assert list(folder.iterdir()) == [saved] and not (app / 'outside').exists()
    print('Nested upload, private mode, limits, early refusal, interrupted save, cleanup and recovery passed')


def check(app, binary):
    compare(app, binary)
    storage(app, binary)


def parcel(app):
    from playwright.sync_api import expect, sync_playwright

    def sample(name, data):
        return {'name': name, 'mimeType': 'application/octet-stream', 'buffer': data}

    def submit(page, files, expected):
        page.locator('#files').set_input_files(files)
        with page.expect_navigation(wait_until='load') as navigation:
            page.get_by_role('button', name='Inspect files').click()
        assert navigation.value.status == expected, (navigation.value.status, expected)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    with serve(app, app / 'bin/app', name='Parcel', clean_path=True, check_exit=True) as origin:
        with sync_playwright() as pw:
            for engine in (pw.chromium, pw.firefox, pw.webkit):
                browser = engine.launch()
                try:
                    page = browser.new_page(java_script_enabled=False, viewport={'width': 320, 'height': 820})
                    page.goto(origin)
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    page.locator('#title').fill('<img src=x> & notes')
                    name = '<mark>résumé.bin'
                    files = [sample(name, b'\x00\xff\x80'), sample('same.txt', b''), sample('same.txt', b'do not echo')]
                    submit(page, files, 200)
                    expect(page.locator('h1')).to_have_text('<img src=x> & notes')
                    expect(page.locator('li bdi')).to_have_text([name, 'same.txt', 'same.txt'])
                    expect(page.locator('li strong')).to_have_text(['3 bytes', '0 bytes', '11 bytes'])
                    expect(page.locator('.total strong')).to_have_text('14 bytes')
                    assert not page.locator('img, mark').count() and 'do not echo' not in page.content()
                    page.get_by_role('link', name='Inspect another batch').click()
                    submit(page, [sample('large', b'x' * 131073)], 413)
                    expect(page.get_by_role('alert')).to_be_visible()
                    submit(page, [sample('a', b'abc')] * 4, 413)
                    expect(page.get_by_role('alert')).to_be_visible()
                    submit(page, [sample('ok', b'x' * 131072)] * 2, 200)
                    expect(page.locator('.total strong')).to_have_text('262144 bytes')
                    print(engine.name, browser.version, 'native form, escaping, empty files, 413 and retry passed')
                finally:
                    browser.close()


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--http-only', action='store_true', help='Run the native and HTTP checks without Playwright')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-uploads-') as temp:
        subprocess.run([CLI, 'new', 'app'], cwd=temp, check=True)
        app = Path(temp) / 'app'
        shutil.copyfile(ROOT / 'tests/uploads.blood.in', app / 'app/main.blood')
        subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
        subprocess.run([CLI, 'new', 'parcel', '--uploads'], cwd=temp, check=True)
        demo = Path(temp) / 'parcel'
        for command in ['test', 'build']:
            subprocess.run([CLI, command], cwd=demo, check=True, timeout=600)
        if args.http_only:
            print('HTTP checks complete. Run again without --http-only to check the browser forms.')
        else:
            parcel(demo)
