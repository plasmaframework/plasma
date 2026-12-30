"""Verify that a disconnected Folio writer does not outlive its SQLite lock wait."""
from base64 import b64decode
from contextlib import ExitStack, closing
from http.client import HTTPConnection, HTTPResponse
import json
import os
from pathlib import Path
from select import select
import socket
import sqlite3
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlsplit

from events import exchange, frame, next_event
from server import HOST, reset_on_close, serve
from workspace_extras import fetch
from workspace_import import batch, item
from workspace_store import page, read, save


def headers(origin, kind):
    return {'X-Folio': '1', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': kind}


def refuse(conn):
    with conn.getresponse() as response:
        assert response.status == 503 and response.getheader('Retry-After') == '1'
        response.read()


def pending_readers(stack, port, client, initial, *, cookie=None):
    # One active POST owns Folio's mutex while waiting for our external
    # writer. Fill the other 15 slots. A refusal is a positive barrier.
    readers = {}
    for _ in range(48):
        conn = stack.enter_context(closing(HTTPConnection(HOST, port, timeout=8)))
        conn.request('GET', '/api/pages', headers={'Cookie': cookie} if cookie else {})
        readers[conn.sock] = conn
        if len(readers) != 16:
            continue
        ready, _, _ = select([client, *readers], [], [], 3)
        assert ready and client not in ready, 'Expected a waiting writer'
        done = readers.pop(ready[0])
        with done.getresponse() as res:
            body = res.read()
            if res.status == 503:
                assert res.getheader('Retry-After') == '1' and len(readers) == 15
                return readers.values()
            assert res.status == 200 and json.loads(body) == initial
    raise AssertionError('Did not reach Folio admission limit')


def delayed(origin, locker, path, data, *, kind='application/json', disconnect=True, half_close=False):
    address = urlsplit(origin)
    port = address.port
    body = data if isinstance(data, bytes) else json.dumps(data).encode()
    fields = ''.join(f'{k}: {v}\r\n' for k, v in headers(origin, kind).items())
    # Use the *second* request on a persistent connection. Bytes already
    # queued behind an active response need not signal peer closure yet.
    wire = (f'GET /drafts.js HTTP/1.1\r\nHost: {address.netloc}\r\n\r\n'
            f'POST {path} HTTP/1.1\r\nHost: {address.netloc}\r\n{fields}'
            f'Content-Length: {len(body)}\r\n\r\n').encode() + body
    initial = read(origin)
    before = tuple(locker.iterdump())
    with ExitStack() as stack, locker:
        locker.execute('BEGIN IMMEDIATE')
        sock = stack.enter_context(socket.create_connection((HOST, port), timeout=8))
        sock.sendall(wire)
        with HTTPResponse(sock) as first:
            first.begin()
            assert first.status == 200 and first.read() and not first.will_close
        pending = pending_readers(stack, port, sock, initial)
        if half_close:
            assert not disconnect
            sock.shutdown(socket.SHUT_WR)
        if disconnect:
            reset_on_close(sock)
            sock.close()
            # Drive the reactor past the close on new connections while the
            # database writer is still held. No sleeps or guessed duration.
            for _ in range(2):
                with closing(HTTPConnection(HOST, port, timeout=3)) as conn:
                    conn.request('GET', '/api/pages')
                    refuse(conn)
        locker.commit()
        if not disconnect:
            with HTTPResponse(sock) as current:
                current.begin()
                assert current.status == 200 and json.loads(current.read())['revision'] == 1
        for reader in pending:
            with reader.getresponse() as res:
                assert res.status == 200
                reply = json.loads(res.read())
                if disconnect:
                    assert reply == initial, path
        if disconnect:
            assert tuple(locker.iterdump()) == before, path
            assert read(origin) == initial


def check(app):
    with TemporaryDirectory(prefix='folio-disconnect-') as tmp:
        db = Path(tmp) / 'pages.sqlite'
        with patch.dict(os.environ, FOLIO_DB=str(db), FOLIO_EMPTY='1'), \
             serve(app, app / 'bin/app', name='Folio', check_exit=True) as origin, \
             closing(sqlite3.connect(db)) as locker:
            save(origin, 'first', 0, page('First'))
            comments = '/api/pages/first/comments'
            comment = dict(revision=0, state=dict(body='Review', author='Jo', quote='', block='', parent=''))
            root = fetch(origin, comments, body=comment)[1]
            with exchange(urlsplit(origin).port, '/api/events') as stream:
                assert frame(stream)[0] == ': connected'
                delayed(origin, locker, '/api/pages/first', dict(revision=1, state=page('Abandoned')))
                # Exercise the full 201-page batch. Neither the documents,
                # revision history nor the search index may change.
                children = [item(f'child-{i}', parent='parent') for i in range(200)]
                delayed(origin, locker, '/api/import', batch(item('parent'), *children))
                delayed(origin, locker, comments, comment)
                delayed(origin, locker, f'{comments}/{root["id"]}', dict(revision=1, state={'resolved': True}))
                png = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
                upload = (b'--x\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\n'
                          b'Content-Type: image/png\r\n\r\n' + png + b'\r\n--x--\r\n')
                delayed(origin, locker, '/api/media', upload, kind='multipart/form-data; boundary=x')
                delayed(origin, locker, '/api/pages/live', dict(revision=0, state=page('Live')), disconnect=False)
                event, _, data = next_event(stream)
                assert event == 'event: changed' and json.loads(data[6:])['id'] == 'live'
                delayed(origin, locker, '/api/pages/fin', dict(revision=0, state=page('Half closed')),
                        disconnect=False, half_close=True)
                event, _, data = next_event(stream)
                assert event == 'event: changed' and json.loads(data[6:])['id'] == 'fin'
            assert read(origin, 'first') == dict(revision=1, state=page('First'))
            assert read(origin, 'live') == dict(revision=1, state=page('Live'))
            assert read(origin, 'fin') == dict(revision=1, state=page('Half closed'))
            assert locker.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
            assert locker.execute('PRAGMA foreign_key_check').fetchall() == []
    print('Folio skipped five reset writes and committed the connected and half-closed edits.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    check(Path(sys.argv[1]).resolve())
