"""Replay locked parsers and a native filesystem consumer, then exercise Parcel."""
import argparse
from contextlib import ExitStack
from hashlib import sha256
from http.client import HTTPResponse
import json
from pathlib import Path
from select import select
import shutil
import signal
import socket
import sys
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

from server import ROOT, request, wait_for, serve
from uploads import CLI, ORACLE, TYPE, post, start, upload, verify

STREAM_ORACLE = ROOT / 'framework/parity/blood-uploads-stream.mjs'


def eventually(check, timeout=5):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if check():
            return
        time.sleep(.01)
    assert check(), check


def raw(origin, headers, target='/inspect', body=b''):
    peer = socket.create_connection(('127.0.0.1', urlsplit(origin).port), timeout=10)
    peer.sendall((f'POST {target} HTTP/1.1\r\nHost: local\r\nConnection: close\r\n'
                  f'Content-Type: {TYPE}\r\n{headers}\r\n\r\n').encode() + body)
    return peer


def response(peer):
    with HTTPResponse(peer) as res:
        res.begin()
        return res.status, res.getheader('Location'), res.read()


def compare(app):
    with TemporaryDirectory(prefix='parcel-reference-') as folder:
        baseline = json.loads(subprocess.check_output(['node', ORACLE], timeout=25))
        streamed = json.loads(subprocess.check_output(['node', STREAM_ORACLE, folder], timeout=25))
    assert len(baseline) == 42 and len(streamed['multipart']) == 18
    stage = app / 'stage'
    with serve(app, app / 'bin/app', clean_path=True, name='Uploads', check_exit=True) as origin:
        for case in baseline + streamed['multipart']:
            data = bytes.fromhex(case['hex'])
            for chunked in (False, True):
                try:
                    observed = post(origin, '/inspect', case['media'], data, chunks=chunked)
                except OSError as error:
                    raise RuntimeError((case['label'], chunked)) from error
                verify(dict(after='yes') | case, observed)
                assert not list(stage.iterdir()), case['label']
        print('60 multipart cases matched in both Content-Length and one-byte chunked requests')
        result = post(origin, '/storage', 'application/json', b'{}')
        assert result['status'] == 200, result
        records = json.loads(result['body'])
        records['afterRestart'] = records.pop('after_restart')
        assert records == streamed['storage'], (records, streamed['storage'])
        assert not (app / 'blob.bin').exists()
        entries = list((app / 'objects').iterdir())
        assert len(entries) == 4
        assert all(p.name.endswith('.pfs') and p.stat().st_mode & 0o077 == 0 for p in entries)
        print('Filesystem storage matched the reference across metadata, cancellation, reopen, paging and delete')
        assert post(origin, '/plain', 'application/x-www-form-urlencoded', b'value=caf%C3%A9')['body'] == 'café'
        assert post(origin, '/inspect?guard', TYPE, upload(b'ok'))['status'] == 409
        assert post(origin, '/inspect?guard', TYPE, upload(b'truncated')[:-5])['status'] == 400
        switch = b'--xY\r\nContent-Disposition: form-data; name="_method"\r\n\r\nDELETE\r\n--xY--\r\n'
        assert post(origin, '/inspect', TYPE, switch)['status'] == 400
        assert not list(stage.iterdir())
        assert post(origin, '/plain', TYPE, b'x' * 129)['status'] == 413
        assert post(origin, '/inspect', 'text/plain', b'x' * 129)['status'] == 413
        assert post(origin, '/inspect', TYPE, b'x' * 8193, chunks=True)['status'] == 413
        for header, status in [
            ('X-Deny: yes\r\nContent-Length: 512', 403),
            ('Sec-Fetch-Site: cross-site\r\nContent-Length: 512', 403),
            ('Origin: https://elsewhere.invalid\r\nContent-Length: 512', 403),
            ('Content-Length: 8193', 413),
            ('Transfer-Encoding: chunked\r\nContent-Length: 2', 400),
        ]:
            with raw(origin, header + '\r\nExpect: 100-continue') as peer:
                reply = peer.makefile('rb').read()
                assert reply.startswith(f'HTTP/1.1 {status}'.encode()) and b'100 Continue' not in reply, reply
        with raw(origin, 'Transfer-Encoding: chunked', body=b'z\r\n') as peer:
            assert response(peer)[0] == 400
        with raw(origin, 'Content-Length: 400', body=upload(b'partial')[:-9]) as peer:
            eventually(lambda: any(stage.iterdir()))
            assert response(peer)[0] == 408
        assert not list(stage.iterdir())
        latest = app / 'latest'
        data = upload(b'previous')
        assert post(origin, '/inspect?save', TYPE, data)['status'] == 201
        assert latest.read_bytes() == b'previous'
        with start(origin, upload(b'replacement'), '/inspect?save&hold') as peer:
            wait_for(app / 'staged')
            assert latest.read_bytes() == b'previous' and any(stage.iterdir())
            assert request(origin, '/health') == b'ready'
            peer.shutdown(socket.SHUT_RDWR)
        wait_for(app / 'cancelled')
        eventually(lambda: not any(stage.iterdir()))
        assert latest.read_bytes() == b'previous'
        assert post(origin, '/inspect?save', TYPE, upload(b'final'))['status'] == 201
        assert latest.read_bytes() == b'final'
        print('Early refusal, malformed framing, body deadlines, cancelled atomic save and retry passed')



def block(part):
    return f'{len(part):x};ok=1\r\n'.encode() + part + b'\r\n'


def parcels(app):
    binary = app / 'bin/app'
    private = app / 'out/parcel'
    stage, objects = private / 'staging', private / 'files'
    data = bytes(range(256)) * 12288 + b'\r\n--x\0Y' * 40
    changed = data[::-1]

    def examine(expected):
        target, = objects.iterdir()
        assert target.stat().st_mode & 0o077 == 0
        raw_file = target.read_bytes()
        assert raw_file[:4] == b'PFS1'
        count = int.from_bytes(raw_file[4:8], 'little')
        metadata = json.loads(raw_file[8:8 + count])
        assert metadata['name'] == '../outside' and metadata['key'] == 'latest', metadata
        assert metadata['size'] == len(expected) and metadata['media_type'] == 'application/octet-stream'
        assert raw_file[8 + count:] == expected
        return target.stat().st_mtime_ns

    def halfway(peer, payload, chunked):
        body = upload(payload)
        cut = 1024 * 1024
        peer.sendall(block(body[:cut]) if chunked else body[:cut])
        eventually(lambda: any(p.stat().st_size >= 900000 for p in stage.iterdir()))
        temp, = stage.iterdir()
        assert temp.stat().st_mode & 0o077 == 0
        preview = temp.read_bytes()
        assert payload.startswith(preview) and len(preview) < len(payload)
        assert b'Inspect files' in request(origin, '/')
        return body[cut:]

    # Keep the client connected until the server exits. Disconnect cleanup
    # must not hide a failure to observe the signal while a worker is reading.
    with ExitStack() as peers, serve(
        app, binary, clean_path=True, name='Parcel', check_exit=True, shutdown=signal.SIGINT
    ) as origin:
        assert b'No saved file' in request(origin, '/store')
        assert b'scrollbar-width: thin' in request(origin, '/parcel.css')
        assert not list(objects.iterdir())
        assert stage.stat().st_mode & 0o077 == 0 and objects.stat().st_mode & 0o077 == 0
        with start(origin, b'', '/store', length=len(upload(data)), expect=True) as peer:
            with peer.makefile('rb') as stream:
                assert stream.readline() == b'HTTP/1.1 100 Continue\r\n'
                assert stream.readline() == b'\r\n'
            tail = halfway(peer, data, False)
            assert not list(objects.iterdir())
            peer.sendall(tail)
            assert response(peer)[:2] == (303, '/store')
        assert not list(stage.iterdir())
        initial = examine(data)
        for _ in range(2):
            page = request(origin, '/store')
            assert str(len(data)).encode() + b' bytes' in page and b'../outside' in page
            assert examine(data) == initial
        # Only the multipart closing marker has arrived, not the HTTP terminator.
        # No data may be published before both are validated.
        with raw(origin, 'Transfer-Encoding: chunked', '/store') as peer:
            tail = halfway(peer, changed, True)
            peer.sendall(block(tail))
            eventually(lambda: any(p.stat().st_size == len(changed) for p in stage.iterdir()))
            assert examine(data) == initial
            peer.shutdown(socket.SHUT_RDWR)
        eventually(lambda: not any(stage.iterdir()))
        with raw(origin, 'Content-Length: 9437185\r\nExpect: 100-continue', '/store') as peer:
            reply = peer.makefile('rb').read()
            assert reply.startswith(b'HTTP/1.1 413') and b'100 Continue' not in reply
        for payload, code in [
            (upload(data[:333])[:-4], 400),
            (upload(b'x' * (8 * 1024 * 1024 + 1)), 413),
            (upload(b'first')[:-8] + upload(b'second'), 413),
            (b'--xY--', 422),
        ]:
            actual = post(origin, '/store', TYPE, payload)
            assert actual['status'] == code, actual
            assert not list(stage.iterdir()) and examine(data) == initial
        with raw(origin, 'Transfer-Encoding: chunked', '/store') as peer:
            tail = halfway(peer, changed, True)
            for pos in range(0, len(tail), 32771):
                peer.sendall(block(tail[pos:pos + 32771]))
            peer.sendall(b'0\r\n\r\n')
            assert response(peer)[:2] == (303, '/store')
        updated = examine(changed)
        assert not (app / 'outside').exists() and not list(stage.iterdir())
        assert post(origin, '/store', 'text/plain', b'x')['status'] == 415
        assert post(origin, '/store', 'text/plain', b'x' * (272 * 1024 + 1))['status'] == 413
        assert examine(changed) == updated
        print('3 MiB files through raw and chunked requests, on-disk growth before EOF, 303, limits and disconnect cleanup passed')
        pending = peers.enter_context(raw(origin, 'Transfer-Encoding: chunked', '/store'))
        halfway(pending, data, True)
    assert not list(stage.iterdir()) and examine(changed) == updated
    with ExitStack() as peers, serve(app, binary, clean_path=True, name='Parcel', check_exit=True) as origin:
        assert b'../outside' in request(origin, '/store') and examine(changed) == updated
        with raw(origin, 'Sec-Fetch-Site: cross-site\r\nContent-Length: 0', '/store/clear') as peer:
            assert response(peer)[0] == 403 and examine(changed) == updated
        with raw(origin, 'Content-Length: 0', '/store/clear') as peer:
            assert response(peer)[:2] == (303, '/store')
        assert b'No saved file' in request(origin, '/store')
        assert not list(objects.iterdir())
        if sys.platform != 'win32':
            candidate = objects / (sha256(b'latest').hexdigest() + '.pfs')
            canary = app / 'canary'
            canary.write_bytes(b'unchanged')
            candidate.symlink_to(canary)
            request(origin, '/store', 500)
            assert post(origin, '/store', TYPE, upload(b'replacement'))['status'] == 500
            assert post(origin, '/store/clear', 'application/x-www-form-urlencoded', b'')['status'] == 500
            assert candidate.is_symlink() and canary.read_bytes() == b'unchanged'
            candidate.unlink()
        pending = peers.enter_context(start(origin, b'', '/store', length=len(upload(data))))
        halfway(pending, data, False)
    assert not list(stage.iterdir()) and not list(objects.iterdir())
    print('Restart, cross-site refusal, deletion, SIGINT replacement and SIGTERM upload cleanup passed')


def full_pool(app):
    """Check admission and shutdown on a host with all four Parcel workers."""
    private = app / 'out/parcel'
    stage, objects = private / 'staging', private / 'files'
    body = upload(b'x' * (1024 * 1024))
    for stop in (signal.SIGINT, signal.SIGTERM):
        # Leave peers connected until after shutdown. A local close would
        # otherwise hide a worker failing to notice cancellation.
        with ExitStack() as peers:
            with serve(app, app / 'bin/app', clean_path=True, name='Parcel',
                       check_exit=True, shutdown=stop) as origin:
                address = ('127.0.0.1', urlsplit(origin).port)
                assert post(origin, '/store', TYPE, upload(b'saved'))['status'] == 303
                saved, = objects.iterdir()
                original = saved.read_bytes()
                assert original.endswith(b'saved')

                def partial(count):
                    peer = peers.enter_context(start(origin, body[:524288], '/store', length=len(body)))
                    eventually(lambda: sum(path.stat().st_size > 0 for path in stage.iterdir()) == count)
                    return peer

                def fill_queue():
                    # The rejected socket need not be the last one opened.
                    waiting = [peers.enter_context(socket.create_connection(address, timeout=5)) for _ in range(5)]
                    rejected, = select(waiting, [], [], 5)[0]
                    assert response(rejected) == (503, None, b'')
                    waiting.remove(rejected)
                    return waiting

                active = [partial(i) for i in range(1, 5)]
                queued = fill_queue()
                for peer in queued:
                    peer.sendall(b'GET /store HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n')
                active[0].close()
                for peer in queued:
                    status, _, page = response(peer)
                    assert status == 200 and b'../outside' in page
                assert len(list(stage.iterdir())) == 3 and saved.read_bytes() == original
                partial(4)
                queued = fill_queue()
            assert not any(stage.iterdir())
            assert list(objects.iterdir()) == [saved] and saved.read_bytes() == original
            for peer in queued:
                assert peer.recv(1) == b''
        print(f'{stop.name} with four active uploads and four queued sockets, 503, recovery and cleanup passed')


def browsers(app):
    from playwright.sync_api import expect, sync_playwright

    with serve(app, app / 'bin/app', clean_path=True, name='Parcel', check_exit=True) as origin, sync_playwright() as pw:
        for engine in (pw.chromium, pw.firefox, pw.webkit):
            browser = engine.launch()
            try:
                page = browser.new_page(java_script_enabled=False, viewport={'width': 320, 'height': 810})
                hits = []
                page.on('response', lambda reply: hits.append((reply.request.method, reply.status, urlsplit(reply.url).path)))
                page.goto(origin)
                page.get_by_role('link', name='Save a larger file on this server').click()
                expect(page.get_by_role('heading', name='Save a file')).to_be_visible()
                name = '<b>été.bin'

                def submit(content):
                    page.locator('#doc').set_input_files({'name': name, 'mimeType': 'application/octet-stream',
                                                         'buffer': content})
                    with page.expect_navigation(wait_until='load') as event:
                        page.get_by_role('button', name='Save file').click()
                    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    return event.value.status

                data = b'private payload!' * 131072
                assert submit(data) == 200
                assert ('POST', 303, '/store') in hits and ('GET', 200, '/store') in hits, hits
                page.reload()
                assert hits.count(('POST', 303, '/store')) == 1
                expect(page.locator('li bdi')).to_have_text(name)
                expect(page.locator('li strong')).to_have_text(f'{len(data)} bytes')
                assert not page.locator('li b').count() and 'private payload!' not in page.content()
                assert submit(b'x' * (8 * 1024 * 1024 + 1)) == 413
                expect(page.get_by_role('alert')).to_be_visible()
                page.get_by_role('link', name='Try another file').click()
                expect(page.locator('li bdi')).to_have_text(name)
                expect(page.locator('li strong')).to_have_text(f'{len(data)} bytes')
                assert submit(b'') == 200
                expect(page.locator('li strong')).to_have_text('0 bytes')
                page.get_by_role('button', name='Remove file').click()
                expect(page.get_by_text('No saved file.')).to_be_visible()
                assert ('POST', 303, '/store/clear') in hits
                print(engine.name, browser.version, 'script-free save, redirect, reload, escaping, 413, retry, delete passed')
            finally:
                browser.close()


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--http-only', action='store_true', help='Run the native and HTTP checks without Playwright')
    parser.add_argument('--full-pool', action='store_true', help='Check the queue on a host with four Parcel workers')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-stream-upload-') as tmp:
        base = Path(tmp)
        subprocess.run([CLI, 'new', 'app'], cwd=base, check=True)
        app = base / 'app'
        for name in ['file_store', 'file_store_tests', 'multipart', 'upload_server', 'upload_stream',
                     'upload_stream_tests', 'uploads', 'middleware']:
            file = Path('runtime') / (name + '.blood')
            assert (app / file).read_bytes() == (ROOT / file).read_bytes(), name
        shutil.copyfile(ROOT / 'tests/upload_stream.blood.in', app / 'app/main.blood')
        subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
        compare(app)
        subprocess.run([CLI, 'new', 'parcel', '--uploads'], cwd=base, check=True)
        parcel = base / 'parcel'
        subprocess.run([CLI, 'build'], cwd=parcel, check=True, timeout=600)
        parcels(parcel)
        if args.http_only:
            print('HTTP checks complete. Run again without --http-only to check the browser forms.')
        else:
            browsers(parcel)
        if args.full_pool:
            full_pool(parcel)
