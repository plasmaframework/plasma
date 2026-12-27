"""Check the authenticated upload boundary in a generated, loopback-only starter."""
from contextlib import closing
from http.client import HTTPConnection, HTTPResponse, parse_headers
from pathlib import Path
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import ROOT, serve
from upload_stream import eventually, raw
from uploads import CLI, upload

PATH = '/teams/design/files'
ORIGIN = 'http://local'
TOKEN = 'Authorization: Bearer example-editor'


def begin(origin, length, authority=TOKEN, path=PATH):
    headers = [f'Content-Length: {length}', 'Expect: 100-continue', f'Origin: {ORIGIN}']
    if authority:
        headers.append(authority)
    return raw(origin, '\r\n'.join(headers), path)


def first_reply(peer, expected):
    # HTTPResponse would skip an interim 100. Check the very first line.
    with peer.makefile('rb') as stream:
        line = stream.readline()
        assert line.startswith(f'HTTP/1.1 {expected} '.encode()), line
        headers = parse_headers(stream)
        if expected != 100:
            body = stream.read(int(headers['Content-Length']))
            assert b'example-editor' not in body
        return headers


def check(app, origin):
    folder = app / 'private'
    stage = folder / 'stage'
    saved = folder / 'latest'
    data = bytes(range(256)) * 4096
    body = upload(data)

    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=10)) as client:
        client.request('OPTIONS', PATH, headers={
            'Host': 'local', 'Origin': ORIGIN, 'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'Authorization, Content-Type',
        })
        with client.getresponse() as preflight:
            assert preflight.status == 204 and preflight.read() == b''
            assert preflight.getheader('Access-Control-Allow-Origin') == ORIGIN
            assert preflight.getheader('Access-Control-Allow-Methods') == 'POST'
            assert preflight.getheader('Access-Control-Allow-Headers') == 'Authorization, Content-Type'

    for credentials, path, code in [('', PATH, 401), ('Authorization: Bearer invalid', PATH, 401),
                                    (TOKEN + '\r\n' + TOKEN, PATH, 401),
                                    (TOKEN, '/teams/other/files', 403)]:
        with begin(origin, len(body), credentials, path) as peer:
            headers = first_reply(peer, code)
            assert headers['Cache-Control'] == 'no-store'
            assert 'X-Owner' not in headers
            if code == 401:
                assert headers['WWW-Authenticate'] == 'Bearer realm="files"'
        assert not list(stage.iterdir()) and not saved.exists()
    # Even a submitted body must not reach staging before authorisation.
    # The small control request proves that staging really is unavailable.
    empty = folder / 'empty-stage'
    stage.rename(empty)
    try:
        tiny = upload(b'covered')
        for token, status in [('', 401), (TOKEN, 500)]:
            headers = f'Content-Length: {len(tiny)}' + ('\r\n' + token if token else '')
            with raw(origin, headers, PATH, tiny) as peer:
                first_reply(peer, status)
        assert not stage.exists() and not saved.exists()
    finally:
        empty.rename(stage)

    with begin(origin, len(body)) as peer:
        first_reply(peer, 100)
        peer.sendall(body)
        with HTTPResponse(peer) as result:
            result.begin()
            assert result.status == 201 and result.read() == f'Stored {len(data)} bytes'.encode()
            assert result.getheader('X-Owner') == 'editor'
            assert result.getheader('Cache-Control') == 'no-store'
            assert result.getheader('Access-Control-Allow-Origin') == ORIGIN
            assert result.getheader('Access-Control-Expose-Headers') == 'X-Owner'
            assert 'Origin' in result.getheader('Vary', '')
            assert not result.getheader('WWW-Authenticate')
    assert saved.read_bytes() == data and not list(stage.iterdir())

    truncated = body[:-5]
    with begin(origin, len(truncated)) as peer:
        first_reply(peer, 100)
        peer.sendall(truncated)
        headers = first_reply(peer, 400)
        assert headers['X-Owner'] == 'editor' and headers['Access-Control-Allow-Origin'] == ORIGIN
    with begin(origin, len(body)) as peer:
        first_reply(peer, 100)
        peer.sendall(upload(data[::-1])[:300000])
        eventually(lambda: any(p.stat().st_size > 200000 for p in stage.iterdir()))
        peer.shutdown(socket.SHUT_RDWR)
    eventually(lambda: not any(stage.iterdir()))
    assert saved.read_bytes() == data and sorted(folder.iterdir()) == sorted([saved, stage])
    with begin(origin, len(body), '') as peer:
        first_reply(peer, 401)
    print('Bearer and team checks before 100, CORS preflight, 1 MiB authorised save, error unwind and cancellation passed')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-upload-policy-') as tmp:
        app = Path(tmp) / 'files'
        subprocess.run([CLI, 'new', app.name], cwd=tmp, check=True)
        shutil.copyfile(ROOT / 'tests/upload_policy.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'lint', 'app/'], cwd=app, check=True, timeout=180)
        subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
        with serve(app, app / 'bin/app', name='Protected files', clean_path=True, check_exit=True) as origin:
            check(app, origin)
