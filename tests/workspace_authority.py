"""Folio's read-only authority, behind a disposable TLS terminator on loopback."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager, ExitStack
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import sqlite3
import ssl
import subprocess
from threading import Thread
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from s3 import certificates
from server import serve
from workspace_access import key, publish_roles, registry_command, replace_json, role_pair
from workspace_recovery import guest, submit
from workspace_store import page


@contextmanager
def receiver(folder, handle):
    ca = certificates(folder)

    class Receiver(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = self.rfile.read(int(self.headers['Content-Length']))
            status, payload = handle(self.path, self.headers, body)
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            if status == 307:
                self.send_header('Location', '/unexpected')
            self.end_headers()
            self.wfile.write(payload)

    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(folder / 'server/public.crt', folder / 'server/private.key')
    with ThreadingHTTPServer(('127.0.0.1', 0), Receiver) as server:
        server.socket = context.wrap_socket(server.socket, server_side=True)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'https://127.0.0.1:{server.server_port}', str(ca)
        finally:
            server.shutdown()
            thread.join()


@contextmanager
def authority(app, registry, roles, keys, counters=None):
    settings = dict(FOLIO_REVOCATIONS_DB=str(registry), FOLIO_ROLES_FILE=str(roles),
                    FOLIO_AUTHORITY_KEYS=str(keys))
    if counters:
        settings['FOLIO_ATTEMPTS_DB'] = str(counters)
    with ExitStack() as stack:
        with patch.dict(os.environ, settings):
            origin = stack.enter_context(serve(app, app / 'bin/app', name='Folio authority',
                                               args=('access', 'serve-shared'), clean_path=True, check_exit=True))
        yield origin


def check(app, folder):
    atlas, coast, roles = role_pair(app, folder)
    keys = folder / 'services.json'
    left, right = key(), key()
    services = [dict(workspace='atlas', key=left), dict(workspace='coast', key=right)]
    replace_json(keys, services)
    allowed = dict(admin='admin', editor='admin', viewer='admin')
    publish_roles(roles, allowed, allowed)
    registry = folder / 'group.sqlite'
    registry.touch(mode=0o600)
    registry_command(app, registry, 'init-shared')
    with atlas.running(FOLIO_REVOCATIONS_DB=str(registry)):
        before = atlas.login('editor')
    calls = []
    fault = None
    saved = None

    def forward(path, headers, body):
        nonlocal saved
        assert path == '/folio/v1/access'
        query = json.loads(body)
        assert set(query) == {'nonce', 'workspace', 'account', 'attempt'}
        assert not headers.get('Cookie') and headers['Cache-Control'] == 'no-store'
        calls.append(query)
        if fault == 'replay':
            return 200, saved
        if fault == 'redirect':
            return 307, b''
        if fault == 'commit' and len(calls) == 3:
            return 503, b''
        with closing(HTTPConnection(urlsplit(upstream).netloc, timeout=3)) as conn:
            conn.request('POST', path, body, {'Content-Type': 'application/json',
                                              'Authorization': headers['Authorization']})
            with conn.getresponse() as reply:
                assert reply.getheader('Cache-Control') == 'no-store'
                raw = reply.read()
                if reply.status == 200:
                    data = json.loads(raw)
                    assert set(data) == {'query', 'group', 'role', 'stamp', 'limited'} and data['query'] == query
                    saved = raw
                return reply.status, raw

    with authority(app, registry, roles, keys) as upstream, receiver(folder, forward) as (url, ca):
        settings = dict(FOLIO_AUTHORITY=url, FOLIO_AUTHORITY_CA=ca, FOLIO_AUTHORITY_KEY=left,
                        FOLIO_SELF_RECOVERY='1')
        atlas.refuse(**(settings | dict(FOLIO_AUTHORITY_CA=str(folder / 'unrelated.pem'))))
        assert not calls
        atlas.refuse(**(settings | dict(FOLIO_AUTHORITY_KEY=right)))
        atlas.refuse(**settings, FOLIO_REVOCATIONS_DB=str(registry))
        atlas.refuse(FOLIO_AUTHORITY=url)
        coast.environment.update(settings | dict(FOLIO_AUTHORITY_KEY=right))
        atlas.environment.update(settings)
        with atlas.running():
            atlas.request('/api/pages', 401, before)
            first = atlas.login('editor')
            admin = atlas.login('admin')
            atlas.request('/admin', 403, first)
            code = submit(atlas, first, 200, issue=True, key=atlas.members['editor']['key'])
            with coast.running():
                offline = coast.login('editor')
            registry_command(app, registry, 'revoke-shared', 'editor')
            atlas.request('/api/pages', 401, first)
            submit(atlas, guest(atlas), 401, user='editor', code=code)
            with coast.running():
                coast.request('/api/pages', 401, offline)
                second = coast.login('editor')
                writer = atlas.login('editor')
                publish_roles(roles, dict(allowed, editor='viewer'), dict(admin='admin'))
                atlas.request('/api/pages', 401, writer)
                coast.request('/api/pages', 401, second)
                coast.login('editor', denied=True)
                atlas.request('/api/pages/a', 403, atlas.login('editor'), body={})
                publish_roles(roles, allowed, allowed)
                dormant = coast.login('editor')
                registry_command(app, registry, 'suspend-shared', 'editor')
                atlas.login('editor', denied=True)
                registry_command(app, registry, 'resume-shared', 'editor')
                coast.request('/api/pages', 401, dormant)
            atlas.request('/api/pages', 200, admin)
            for fault in ('replay', 'redirect'):
                count = len(calls)
                atlas.request('/api/pages', 503, admin)
                assert len(calls) == count + 1
            fault = None
            replace_json(keys, [services[0], dict(workspace='coast', key=left)])
            atlas.request('/api/pages', 503, admin)
            replace_json(keys, services)
            draft = dict(revision=0, state=page('Commit check'))
            calls.clear()
            fault = 'commit'
            atlas.request('/api/pages/remote', 503, admin, body=draft)
            assert len(calls) == 3 and len({r['nonce'] for r in calls}) == 3
            fault = None
            atlas.request('/api/pages/remote', 404, admin)
            atlas.request('/api/pages/remote', 200, admin, body=draft)
            atlas.request('/api/pages/remote', 200, admin)
        other = folder / 'other.sqlite'
        other.touch(mode=0o600)
        registry_command(app, other, 'init-shared')
        with authority(app, other, roles, keys) as wrong:
            atlas.refuse(FOLIO_AUTHORITY=wrong, FOLIO_AUTHORITY_CA=None)
    atlas.refuse()
    for local in (None, str(roles)):
        atlas.refuse(FOLIO_AUTHORITY=None, FOLIO_AUTHORITY_CA=None, FOLIO_AUTHORITY_KEY=None,
                     FOLIO_REVOCATIONS_DB=str(registry), FOLIO_ROLES_FILE=local)
    print('Private Folio • TLS trust, workspace keys, remote revocation, role limits, rollback and binding passed.')


def admission(app, folder):
    atlas, coast, roles = role_pair(app, folder)
    keys = folder / 'services.json'
    people = dict(admin='admin', editor='editor')
    publish_roles(roles, people, people)
    services = [dict(workspace=name, key=key()) for name in ('atlas', 'coast')]
    replace_json(keys, services)
    registry = folder / 'group.sqlite'
    counters = folder / 'limits.sqlite'
    registry.touch(mode=0o600)
    registry_command(app, registry, 'init-shared')
    for space, service in zip((atlas, coast), services):
        space.environment.update(FOLIO_SELF_RECOVERY='1', FOLIO_AUTHORITY_KEY=service['key'])
    with authority(app, registry, roles, keys) as origin, atlas.running(FOLIO_AUTHORITY=origin):
        previous = atlas.login('editor')
    counters.touch(mode=0o600)
    env = dict(os.environ, FOLIO_REVOCATIONS_DB=str(registry), FOLIO_ATTEMPTS_DB=str(counters))
    for status in (0, 1):
        result = subprocess.run([app / 'bin/app', 'access', 'init-limits'], cwd=app, env=env,
                                capture_output=True, timeout=10)
        assert result.returncode == status and not result.stdout

    def attempt(space, value=None, status=(401, 303)):
        session = guest(space)
        user = 'editor'
        body = urlencode(dict(user=user, key=value or space.members[user]['key'], _csrf=session[1])).encode()
        result = space.request('/login', status, session, body=body, token='',
                               media='application/x-www-form-urlencoded')
        if isinstance(status, tuple):
            return result[2]

    def limited():
        return authority(app, registry, roles, keys, counters)

    with limited() as origin, atlas.running(FOLIO_AUTHORITY=origin), coast.running(FOLIO_AUTHORITY=origin):
        atlas.request('/api/pages', 401, previous)
        signed = atlas.login('editor')
        valid = submit(atlas, signed, 200, issue=True, key=atlas.members['editor']['key'])
        # Two login attempts, confirmation and four bad keys total seven.
        for space in (atlas, coast, atlas, coast):
            attempt(space, key(), 401)
        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(attempt, (atlas, coast))) == [303, 401]
        for space in (atlas, coast):
            attempt(space, status=401)
        atlas.request('/api/pages', 200, signed)
        coast.login('admin')
        submit(atlas, guest(atlas), 200, user='editor', code=valid)
    with limited() as origin, coast.running(FOLIO_AUTHORITY=origin), closing(sqlite3.connect(counters)) as db:
        attempt(coast, status=401)
        rows = db.execute("SELECT kind, failures FROM folio_attempts WHERE account='editor' ORDER BY kind")
        assert rows.fetchall() == [('code', 1), ('key', 8)]
        with db:
            db.execute('UPDATE folio_attempts SET started=started-61')
        attempt(coast, status=303)
        missing = folder / 'unavailable'
        counters.rename(missing)
        try:
            attempt(coast, status=503)
            assert not counters.exists()
        finally:
            missing.rename(counters)
        attempt(coast, status=303)
    with authority(app, registry, roles, keys) as origin:
        coast.refuse(FOLIO_AUTHORITY=origin)
    print('Private Folio • shared admission race, separate code allowance, expiry, outage and restart passed.')


if __name__ == '__main__':
    from workspace_access import main
    main('authority')
