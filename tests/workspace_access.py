"""Exercise Folio's private mode with generated keys, a temporary database and real browsers."""
import argparse
from base64 import b64decode
from contextlib import closing, contextmanager, ExitStack
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright

from server import serve
from workspace import BROWSERS, folio_project
from workspace_cancellation import pending_readers
from workspace_controls import status_button
from workspace_import import batch, item
from workspace_store import page
from workspace_tables import HARBOUR, button, table, title


def key():
    return secrets.token_hex(32)


def replace_json(path, value):
    replacement = path.with_suffix('.next')
    replacement.touch(mode=0o600)
    replacement.write_text(json.dumps(value))
    replacement.replace(path)


class Workspace:
    def __init__(self, app, folder):
        self.app = app
        self.path = folder / 'members.json'
        self.members = {role: dict(id=role, name=name, role=role, key=key()) for role, name in (
            ('admin', 'Jo & Co'), ('editor', 'Pat "P" Lee'), ('viewer', 'Alex Nguyen'))}
        self.publish()
        self.environment = dict(FOLIO_DB=str(folder / 'notes.sqlite'), FOLIO_ACCESS_FILE=str(self.path),
                                FOLIO_SESSION_KEY=key(), FOLIO_EMPTY='0')

    def publish(self, workspace='atlas'):
        replace_json(self.path, dict(workspace=workspace, members=list(self.members.values())))

    def refuse(self, **changes):
        env = dict(self.environment, FOLIO_ORIGIN='https://notes.example', HOST='127.0.0.1', PORT='0')
        settings = {k: v for k, v in (dict(os.environ) | env | changes).items() if v is not None}
        result = subprocess.run([self.app / 'bin/app'], cwd=self.app, env=settings, capture_output=True, timeout=10)
        assert result.returncode == 1 and result.stdout == b''
        assert env['FOLIO_SESSION_KEY'].encode() not in result.stderr
        assert all(m['key'].encode() not in result.stderr for m in self.members.values())

    @contextmanager
    def running(self, public=None, **settings):
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        self.origin = f'http://127.0.0.1:{port}'
        self.public = public or self.origin
        with patch.dict(os.environ, self.environment | settings | {'FOLIO_ORIGIN': self.public}):
            with serve(self.app, self.app / 'bin/app', name='Folio', clean_path=True, check_exit=True, port=port) as url:
                assert url == self.origin
                yield

    def request(self, path, status=200, session=None, *, body=None, token=None, source=None,
                headers=(), media='application/json', host=None, method=None, check_cache=True):
        fields = [('Host', host or urlsplit(self.public).netloc), *headers]
        if session:
            fields.append(('Cookie', session[0]))
        if body is not None:
            if isinstance(body, dict):
                body = json.dumps(body).encode()
            fields += [('Content-Type', media), ('X-Folio', '1'), ('X-Folio-Name', 'Forged'), ('Content-Length', len(body))]
            if source != '':
                fields.append(('Origin', self.public if source is None else source))
            if token is None and session:
                token = session[1]
            if token:
                fields.append(('X-CSRF-Token', token))
        with closing(HTTPConnection(urlsplit(self.origin).netloc, timeout=10)) as conn:
            conn.putrequest(method or ('GET' if body is None else 'POST'), path, skip_host=True)
            for name, value in fields:
                conn.putheader(name, value)
            conn.endheaders(body)
            with conn.getresponse() as reply:
                assert reply.status in (status if isinstance(status, tuple) else (status,)), (path, reply.status, status)
                if check_cache:
                    assert reply.getheader('Cache-Control') == 'no-store', (path, reply.status)
                raw = reply.read()
                for account in self.members.values():
                    assert account['key'].encode() not in raw
                assert self.environment['FOLIO_SESSION_KEY'].encode() not in raw
                if reply.getheader('Content-Type', '').startswith('application/json') and raw:
                    raw = json.loads(raw)
                if isinstance(status, tuple):
                    return raw, reply.headers, reply.status
                return raw, reply.headers

    def login(self, who, *, denied=False):
        member = self.members[who]
        login, headers = self.request('/p/home')
        assert b'Sign in to your workspace' in login and b'Studio home' not in login
        challenge = re.search(rb'name="_csrf" value="([a-f0-9]{64})"', login).group(1).decode()
        cookie = headers['Set-Cookie'].split(';')[0]
        guest = (cookie, challenge)

        def attempt(status, credential, token=challenge, **extra):
            form = urlencode(dict(user=who, key=credential, _csrf=token, next='/p/home')).encode()
            return self.request('/login', status, guest, body=form, media='application/x-www-form-urlencoded',
                                token='', **extra)

        attempt(403, member['key'], token='')
        attempt(403, member['key'], source='https://untrusted.example')
        refusal, _ = attempt(401, key())
        assert b'Check your account' in refusal
        if denied:
            attempt(401, member['key'])
            return
        _, headers = attempt(303, member['key'])
        assert headers['Location'] == '/p/home'
        signed = headers['Set-Cookie'].split(';')[0]
        assert signed != cookie and 'HttpOnly' in headers['Set-Cookie']
        if self.public.startswith('https:'):
            assert signed.startswith('__Host-plasma=') and '; Secure;' in headers['Set-Cookie']
        self.request('/api/pages', 401, guest)
        shell, _ = self.request('/p/home', 200, (signed, ''))
        csrf = re.search(rb'(?:data-csrf=|name="_csrf" value=)"([a-f0-9]{64})"', shell).group(1).decode()
        assert csrf != challenge
        return signed, csrf


def configuration_errors(space):
    refuse = space.refuse
    for name in ('FOLIO_ACCESS_FILE', 'FOLIO_ORIGIN', 'FOLIO_SESSION_KEY'):
        refuse(**{name: None})
    refuse(FOLIO_PRIVATE='0')
    refuse(FOLIO_ORIGIN='http://notes.example')
    refuse(FOLIO_ORIGIN='http://127.0.0.1:8055', HOST='0.0.0.0')
    refuse(FOLIO_SESSION_KEY=space.members['admin']['key'])
    refuse(FOLIO_SESSION_TTL='0')
    refuse(FOLIO_ACCESS_FILE='public/style.css')
    refuse(FOLIO_ROLES_FILE='public/style.css')
    refuse(FOLIO_ROLES_FILE=str(space.path))
    refuse(FOLIO_ROLES_FILE=str(space.path.with_name('absent.json')))
    refuse(FOLIO_DB='public/unavailable.sqlite')
    bad = space.path.with_suffix('.link')
    bad.symlink_to(space.path)
    refuse(FOLIO_ACCESS_FILE=str(bad))
    space.path.chmod(0o644)
    refuse()
    space.path.chmod(0o600)
    space.path.write_text('{}')
    refuse()
    space.publish()
    with space.running():
        space.request('/api/pages', 401)
    refuse(FOLIO_ACCESS_FILE=None, FOLIO_SESSION_KEY=None, FOLIO_ORIGIN=None)
    space.publish(workspace='wrong')
    refuse()
    space.publish()


def role_pair(app, folder):
    spaces = []
    for name in ('atlas', 'coast'):
        (folder / name).mkdir()
        space = Workspace(app, folder / name)
        space.publish(name)
        spaces.append(space)
    return *spaces, folder / 'roles.json'


def publish_roles(path, atlas, coast):
    replace_json(path, [
        dict(workspace=workspace, members=[dict(id=user, role=role) for user, role in accounts.items()])
        for workspace, accounts in [('atlas', atlas), ('coast', coast)]
    ])


def coordinated_roles(app, folder):
    atlas, coast, roles = role_pair(app, folder)

    # Join an existing private database to a shared file. An old session
    # must be checked against the new policy even when its role is unchanged.
    with atlas.running('https://atlas.example'):
        before = atlas.login('editor')
    both = dict(editor='editor', admin='admin', viewer='admin')
    publish_roles(roles, both, both)
    roles.chmod(0o644)
    atlas.refuse(FOLIO_ROLES_FILE=str(roles))
    roles.chmod(0o600)
    link = roles.with_suffix('.link')
    link.symlink_to(roles)
    atlas.refuse(FOLIO_ROLES_FILE=str(link))
    endpoint = '/api/pages/shared'
    draft = dict(revision=0, state=page('Atlas only'))
    with atlas.running('https://atlas.example', FOLIO_ROLES_FILE=str(roles)), coast.running(FOLIO_ROLES_FILE=str(roles)):
        atlas.request('/api/pages', 401, before)
        left, right = atlas.login('editor'), coast.login('editor')
        admin = coast.login('admin')
        atlas.request(endpoint, 403, atlas.login('viewer'), body=draft)
        atlas.request(endpoint, 200, left, body=draft)
        coast.request(endpoint, 404, right)
        coast.request(endpoint, 200, right, body=dict(revision=0, state=page('Coast only')))

        # A single replacement demotes one editor and removes the other.
        publish_roles(roles, dict(editor='viewer'), dict(admin='admin'))
        edit = dict(revision=1, state=page('Must not be saved'))
        atlas.request(endpoint, 401, left, body=edit)
        coast.request(endpoint, 401, right, body=edit)
        reader = atlas.login('editor')
        atlas.request(endpoint, 403, reader, body=edit)
        coast.login('editor', denied=True)
        assert atlas.request(endpoint, 200, reader)[0]['state']['title'] == 'Atlas only'
        assert coast.request(endpoint, 200, admin)[0]['state']['title'] == 'Coast only'

        # Validate the entire file before using any entry. A missing
        # workspace also fails closed, even on a previously valid session.
        publish_roles(roles, dict(editor='viewer'), dict(admin='invalid'))
        atlas.request(endpoint, 503, reader)
        coast.request(endpoint, 503, admin)
        replace_json(roles, [dict(workspace='atlas', members=[])])
        coast.request(endpoint, 503, admin)
        atlas.request(endpoint, 401, reader)
        roles.unlink()
        coast.request(endpoint, 503, admin)
        publish_roles(roles, both, both)
        coast.request(endpoint, 200, admin)
        coast.request(endpoint, 401, right)
        atlas.request(endpoint, 401, left)
        atlas.request(endpoint, 200, atlas.login('editor'), body=dict(revision=1, state=page('Restored')))
    # Forgetting the shared file on restart must never restore local access.
    atlas.refuse()
    coast.refuse()
    with coast.running(FOLIO_ROLES_FILE=str(roles)):
        coast.request(endpoint, 200, coast.login('admin'))
    print('Private Folio • coordinated role changes, isolated data and restart binding passed.')


def waiting_writer(app, folder):
    space = Workspace(app, folder)
    roles = folder / 'roles.json'
    registry = folder / 'group.sqlite'
    registry.touch(mode=0o600)
    registry_command(app, registry, 'init-shared')
    both = dict(admin='admin', editor='editor')
    publish_roles(roles, both, {})
    with space.running(FOLIO_ROLES_FILE=str(roles), FOLIO_REVOCATIONS_DB=str(registry)), \
            closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
        admin = space.login('admin')
        initial = space.request('/api/pages', session=admin)[0]
        address = urlsplit(space.origin)
        for change in ['limit', 'local', 'invalid', 'revoked', 'unchanged']:
            writer = space.login('editor')
            path = '/api/pages/waiting'
            with ExitStack() as stack, db:
                db.execute('BEGIN IMMEDIATE')
                conn = stack.enter_context(closing(HTTPConnection(address.netloc, timeout=8)))
                conn.request('POST', path, json.dumps(dict(revision=0, state=page('Waiting'))), {
                    'Origin': space.origin, 'Content-Type': 'application/json', 'X-Folio': '1',
                    'Cookie': writer[0], 'X-CSRF-Token': writer[1]})
                # Admission refusal proves the app holds its mutex awaiting our writer.
                readers = pending_readers(stack, address.port, conn.sock, initial, cookie=admin[0])
                if change == 'limit':
                    publish_roles(roles, dict(admin='admin', editor='viewer'), {})
                elif change == 'local':
                    space.members['editor']['role'] = 'viewer'
                    space.publish()
                elif change == 'invalid':
                    replace_json(roles, [])
                elif change == 'revoked':
                    registry_command(app, registry, 'revoke-shared', 'editor')
                db.commit()
                with conn.getresponse() as response:
                    assert response.status == {'unchanged': 200, 'invalid': 503}.get(change, 401), (change, response.status)
                    response.read()
                for reader in readers:
                    with reader.getresponse() as response:
                        assert response.status == (503 if change == 'invalid' else 200)
                        response.read()
            publish_roles(roles, both, {})
            space.members['editor']['role'] = 'editor'
            space.publish()
            if change != 'unchanged':
                space.request(path, 404, admin)
                assert space.request('/api/pages', session=admin)[0] == initial
                if change != 'invalid':
                    space.request('/api/pages', 401, writer)
            else:
                assert space.request(path, 200, admin)[0]['revision'] == 1
    print('Private Folio • membership changes while waiting for SQLite passed.')


def registry_command(app, path, action, *args, ok=True):
    env = dict(os.environ, FOLIO_REVOCATIONS_DB=str(path))
    result = subprocess.run([app / 'bin/app', 'access', action, *args], cwd=app, env=env,
                            timeout=10, capture_output=True)
    assert result.returncode == (0 if ok else 1), (action, result.stderr)
    assert not result.stdout


def shared_revocations(app, folder):
    registry = folder / 'group.sqlite'
    settings = dict(FOLIO_REVOCATIONS_DB=str(registry))
    registry_command(app, registry, 'revoke-shared', 'editor', ok=False)
    assert not registry.exists()
    registry.touch(mode=0o600)
    registry_command(app, registry, 'init-shared')
    registry_command(app, registry, 'init-shared', ok=False)
    registry_command(app, registry, 'revoke-shared', 'bad id', ok=False)
    spaces = []
    for name in ('atlas', 'coast', 'inland'):
        (folder / name).mkdir()
        space = Workspace(app, folder / name)
        space.publish(name)
        spaces.append(space)
    atlas, coast, inland = spaces
    with atlas.running():
        old = atlas.login('editor')
    with atlas.running(**settings), coast.running(**settings):
        atlas.request('/api/pages', 401, old)
        sessions = [s.login('editor') for s in (atlas, coast)]
        keep = [s.login('admin') for s in (atlas, coast)]
        with inland.running(**settings):
            offline = inland.login('editor')
        registry_command(app, registry, 'revoke-shared', 'editor')
        for s, removed, admin in zip((atlas, coast), sessions, keep):
            s.request('/api/pages', 401, removed)
            s.request('/api/pages', 200, admin)
        with inland.running(**settings):
            inland.request('/api/pages', 401, offline)
        dormant = coast.login('editor')
        registry_command(app, registry, 'suspend-shared', 'editor')
        registry_command(app, registry, 'revoke-shared', 'editor')
        atlas.login('editor', denied=True)
        coast.login('editor', denied=True)
        registry_command(app, registry, 'resume-shared', 'editor')
        registry_command(app, registry, 'resume-shared', 'editor', ok=False)
        coast.request('/api/pages', 401, dormant)
        coast.login('editor')
        moved = folder / 'held.sqlite'
        registry.rename(moved)
        try:
            atlas.request('/api/pages', 503, keep[0])
            assert not registry.exists()
        finally:
            moved.rename(registry)
        atlas.request('/api/pages', 200, keep[0])
    atlas.refuse(FOLIO_REVOCATIONS_DB=None)
    other = folder / 'other.sqlite'
    other.touch(mode=0o600)
    registry_command(app, other, 'init-shared')
    atlas.refuse(FOLIO_REVOCATIONS_DB=str(other))
    registry.chmod(0o644)
    atlas.refuse(**settings)
    registry.chmod(0o600)
    with closing(sqlite3.connect(registry)) as db:
        assert db.execute('pragma integrity_check').fetchall() == [('ok',)]
        db.execute('DROP TABLE folio_revocations')
    atlas.refuse(**settings)
    print('Private Folio • group revocation, suspension, offline member, isolation and binding passed.')


def recovery(app, folder):
    space = Workspace(app, folder)
    original = space.members['editor']['key']
    settings = space.environment | dict(FOLIO_ORIGIN='https://atlas.example')

    def manage(action, who='editor', *, ok=True, **changes):
        env = dict(os.environ) | settings | changes
        result = subprocess.run([app / 'bin/app', 'access', action, who], cwd=app,
                                env=env, capture_output=True, timeout=10)
        assert result.returncode == (0 if ok else 1), result.returncode
        assert not result.stdout
        for secret in [original, space.members['editor']['key'], settings['FOLIO_SESSION_KEY']]:
            assert secret.encode() not in result.stderr

    missing = folder / 'absent.sqlite'
    manage('suspend', ok=False, FOLIO_DB=str(missing))
    assert not missing.exists()
    with space.running(settings['FOLIO_ORIGIN']):
        first, second, admin = map(space.login, ('editor', 'editor', 'admin'))
        manage('suspend', 'unknown', ok=False)
        manage('recover', ok=False)
        space.request('/api/pages', 200, first)
        manage('suspend')
        with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
            assert not db.execute("SELECT 1 FROM plasma_sessions WHERE user='editor'").fetchone()
        manage('recover', ok=False)
        space.login('editor', denied=True)
        space.request('/api/pages', 200, admin)
        space.members['editor']['key'] = key()
        space.publish()
        space.login('editor', denied=True)
    # Neither existing session contacted the server during the suspension.
    with space.running(settings['FOLIO_ORIGIN']):
        space.login('editor', denied=True)
        manage('recover')
        space.request('/api/pages', 401, first)
        space.request('/api/pages', 401, second)
        space.request('/api/pages', 200, admin)
        fresh = space.login('editor')
        space.request('/api/pages', 200, fresh)
        # Restoring an earlier members file must not reactivate a retired key.
        space.members['editor']['key'] = original
        space.publish()
        space.request('/api/pages', 401, fresh)
        space.login('editor', denied=True)
    roles = folder / 'roles.json'
    publish_roles(roles, dict(admin='admin', editor='viewer'), {})
    settings['FOLIO_ROLES_FILE'] = str(roles)
    with space.running(settings['FOLIO_ORIGIN'], FOLIO_ROLES_FILE=str(roles)):
        space.login('editor', denied=True)
        dormant = space.login('admin')
        publish_roles(roles, dict(editor='viewer'), {})
        manage('revoke-sessions', 'admin')
        publish_roles(roles, dict(admin='admin', editor='viewer'), {})
        space.request('/api/pages', 401, dormant)
        space.login('admin')
        manage('suspend', 'admin')
        space.members['admin']['key'] = key()
        space.publish()
        manage('recover', 'admin')
        space.login('admin')
    space.refuse()
    with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
        assert not db.execute("SELECT 1 FROM plasma_sessions WHERE user='editor'").fetchone()
        db.execute('DROP TABLE folio_retired')
    space.refuse(FOLIO_ROLES_FILE=str(roles))
    print('Private Folio • suspension, recovery, stale file, restart and shared policy binding passed.')


def prepared(space):
    with space.running(FOLIO_PRELOAD='1'):
        space.request('/api/pages', 401)
        body, headers = space.request('/editor-engine.js', check_cache=False)
        assert body == (space.app / 'public/editor-engine.js').read_bytes()
        assert headers['Cache-Control'] == 'no-cache'
        assert headers['Cross-Origin-Resource-Policy'] == 'same-origin'
        session = space.login('viewer')
        space.request('/api/pages', session=session)
        space.request('/api/pages', 401)


def wire(space):
    with space.running('https://notes.example'):
        call = space.request
        admin, editor, viewer = map(space.login, ['admin', 'editor', 'viewer'])
        call('/api/pages', 400, admin, host='internal', headers=[('X-Forwarded-Host', 'notes.example')])
        call('/api/pages', 401, (admin[0] + '; ' + admin[0], admin[1]))
        call('/api/pages', 401, (admin[0] + '00', admin[1]))
        call('/api/pages', 401, admin, headers=[('X-CSRF-Token', editor[1])])
        base = '/api/pages/private'
        created = dict(revision=0, state=page('Private plan'))
        for fields in [dict(source=''), dict(token=''), dict(token=editor[1]),
                       dict(source='http://notes.example', headers=[('X-Forwarded-Proto', 'https')]),
                       dict(headers=[('Origin', space.public)]), dict(headers=[('Sec-Fetch-Site', 'cross-site')]),
                       dict(headers=[('X-CSRF-Token', admin[1])])]:
            call(base, 403, admin, body=created, **fields)
        call(base, 412, admin, body=created, headers=[('X-Folio-Space', 'wrong')])
        call(base, 404, admin)
        call(base, 200, admin, body=created)
        history, _ = call(base + '/history', 200, viewer)
        assert history[0]['author'] == space.members['admin']['name']
        comment = dict(revision=0, state=dict(author='Forged', body='One idea', quote='', block='', parent=''))
        message, _ = call(base + '/comments', 200, editor, body=comment)
        assert message['author'] == space.members['editor']['name']
        thread = base + '/comments/' + message['id']
        resolve = dict(revision=1, state=dict(resolved=True))
        call(thread, 200, editor, body=resolve)
        imported = batch(item('imported'))
        call('/api/import', 200, editor, body=imported)
        history, _ = call('/api/pages/imported/history', 200, viewer)
        assert history[0]['author'] == space.members['editor']['name']
        image = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
        upload = (b'--x\r\nContent-Disposition: form-data; name="file"; filename="dot.png"\r\n'
                  b'Content-Type: image/png\r\n\r\n' + image + b'\r\n--x--\r\n')
        media = 'multipart/form-data; boundary=x'
        file, _ = call('/api/media', 200, editor, body=upload, media=media)
        url = '/api/media/' + file['id']
        assert call(url, 200, viewer)[0] == image
        workspace = call('/api/pages', 200, editor)[0]['space']
        for path in ['/api/pages', '/api/changes?after=expired']:
            snapshot, fields = call(path, 200, editor, headers=[('Accept-Encoding', 'gzip')])
            assert snapshot['space'] == workspace and int(fields['Content-Length']) >= 1024
            assert 'Content-Encoding' not in fields and 'Accept-Encoding' not in fields.get('Vary', '')
        bound = [('X-Folio-Space', workspace), ('X-CSRF-Token', editor[1])]
        stale = [('X-Folio-Space', 'different')]
        for path in [base, url, '/api/changes?after=none', '/api/events']:
            call(path, 204 if path == '/api/events' else 200, editor, headers=bound)
            call(path, 400, editor, headers=bound + [('x-folio-space', workspace)])
            call(path, 412, viewer, headers=stale)
            # Authentication and the signed-in tab still take precedence.
            call(path, 401, headers=stale)
            call(path, 401, editor, headers=stale + [('X-CSRF-Token', viewer[1])])
        for path in ['/api/pages', '/api/changes?after=none', base, base + '/comments', base + '/backlinks',
                     base + '/history', base + '/history/1', '/api/search?q=Private', url, '/api/events']:
            call(path, 401)
            call(path, 204 if path == '/api/events' else 200, viewer)
        call(url, 401, method='HEAD')
        for session, status in [(None, 401), (viewer, 403)]:
            for path, value in [(base, created), (base + '/comments', comment), (thread, resolve),
                                ('/api/import', imported)]:
                call(path, status, session, body=value)
            call('/api/media', status, session, body=upload, media=media)
        call('/logout', 403, admin, body=b'', token='')
        _, headers = call('/logout', 303, admin, body=b'')
        assert 'Max-Age=0' in headers['Set-Cookie']
        call(url, 401, admin)
        call('/api/events', 401, admin)
        space.members['editor']['role'] = 'viewer'
        space.publish()
        call(base, 401, editor)
        call(url, 200, viewer)
        space.members['editor']['role'] = 'editor'
        space.publish()
        call(base, 401, editor)
        active = space.login('editor')
        space.members['editor']['key'] = key()
        space.publish()
        call(base, 401, active)
        space.publish(workspace='other')
        call(base, 503, viewer)
        space.path.write_text('{}')
        call(base, 503, viewer)
        space.publish()
        former = space.members.pop('viewer')
        space.publish()
        call(base, 401, viewer)
        space.members['viewer'] = former
        space.publish()
    print('Private Folio • membership, all data routes, authorship, rotation, origin and revocation passed.')


def persistence(space):
    origin = 'https://notes.example'
    with space.running(origin):
        session = space.login('admin')
    rolled = key()
    with space.running(origin, FOLIO_SESSION_KEY=rolled, FOLIO_PREVIOUS_SESSION_KEY=space.environment['FOLIO_SESSION_KEY']):
        space.request('/api/pages', 200, session)
    with space.running(origin, FOLIO_SESSION_KEY=rolled):
        space.request('/api/pages', 401, session)
    with space.running(origin, FOLIO_SESSION_TTL='1'):
        session = space.login('admin')
        space.request('/api/pages', 200, session)
        time.sleep(1.1)
        space.request('/api/events', 401, session)
        space.request('/api/changes', 401, session)
        html, _ = space.request('/p/home', 200, session)
        assert b'Sign in to your workspace' in html and b'Studio home' not in html
    print('Private Folio • restart, signing-key rotation, key retirement and expiry passed.')


def sign_in(tab, account, code):
    tab.get_by_label('Account', exact=True).fill(account)
    tab.get_by_label('Access key', exact=True).fill(code)
    button(tab, 'Sign in').click()


def coordinated_browsers(browser, app, folder):
    atlas, coast, roles = role_pair(app, folder)
    publish_roles(roles, dict(editor='editor'), dict(editor='editor'))
    with (atlas.running(FOLIO_ROLES_FILE=str(roles)), coast.running(FOLIO_ROLES_FILE=str(roles)),
          browser.new_page() as left, browser.new_page() as right):
        # Independent profiles keep loopback cookies separate across ports.
        for space, tab in [(atlas, left), (coast, right)]:
            tab.goto(space.origin + '/p/notes')
            sign_in(tab, 'editor', space.members['editor']['key'])
            expect(tab.get_by_role('textbox', name='Page title')).to_have_value('Weekly notes')
        publish_roles(roles, dict(editor='viewer'), {})
        for space, tab in [(atlas, left), (coast, right)]:
            tab.bring_to_front()
            expect(tab.get_by_label('Access key', exact=True)).to_be_visible(timeout=12000)
            expect(tab.get_by_role('textbox', name='Page title')).to_have_count(0)
            sign_in(tab, 'editor', space.members['editor']['key'])
        expect(left.get_by_role('heading', name='Weekly notes', exact=True)).to_be_visible()
        expect(left.locator('[contenteditable],textarea')).to_have_count(0)
        expect(right.get_by_role('alert')).to_have_text('Check your account and access key.')


def linked_editors(browser, space):
    errors = []

    def open_editor(tab, role):
        tab.on('pageerror', lambda e: errors.append(type(e).__name__))
        tab.goto(space.origin + '/p/home')
        sign_in(tab, role, space.members[role]['key'])
        title(tab, 'Studio home')
        expect(status_button(tab, 'In progress')).to_be_visible()

    # Independent accounts in separate profiles. Private mode polls while
    # visible, so explicitly foreground the browser waiting for each update.
    with (space.running(), browser.new_page(viewport={'width': 390, 'height': 844}) as admin,
          browser.new_page(viewport={'width': 1250, 'height': 900}) as editor):
        open_editor(editor, 'editor')
        open_editor(admin, 'admin')
        status_button(admin, 'In progress').press('Enter')
        admin.get_by_role('option', name='In review', exact=True).click()
        expect(status_button(admin, 'In review')).to_be_focused()
        editor.bring_to_front()
        expect(status_button(editor, 'In review')).to_be_visible(timeout=12000)
        owner = button(table(editor), f'Owner for {HARBOUR}, Maya Chen')
        owner.click()
        draft = editor.get_by_label('Owner', exact=True)
        draft.fill('Unsaved change')
        expect(draft).to_be_focused()
        assert editor.evaluate('!localStorage.length && !sessionStorage.length')
        space.members['editor']['role'] = 'viewer'
        space.publish()
        expect(editor.get_by_label('Access key', exact=True)).to_be_visible(timeout=12000)
        expect(draft).to_have_count(0)
        sign_in(editor, 'editor', space.members['editor']['key'])
        row = table(editor).get_by_role('row').filter(has_text=HARBOUR)
        expect(row).to_contain_text('In review')
        expect(row).to_contain_text('Maya Chen')
        expect(row.get_by_role('button')).to_have_count(0)
        assert 'Unsaved change' not in editor.content()
        admin.bring_to_front()
        admin.reload()
        expect(status_button(admin, 'In review')).to_be_visible()
        expect(button(table(admin), f'Owner for {HARBOUR}, Maya Chen')).to_be_visible()
        assert admin.evaluate('!localStorage.length && !sessionStorage.length')
        assert not errors, errors


def browser_flow(browser, space, screenshots=None):
    member = space.members['editor']
    with space.running(), browser.new_context(viewport={'width': 390, 'height': 844}) as context:
        tab = context.new_page()
        errors, paths = [], []
        tab.on('pageerror', lambda error: errors.append(error))
        tab.on('request', lambda req: paths.append(urlsplit(req.url).path))
        assert tab.goto(space.origin + '/p/notes').status == 200
        expect(tab.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
        assert tab.evaluate('document.body.scrollWidth <= innerWidth')
        assert not tab.evaluate('document.cookie')
        if screenshots:
            tab.screenshot(path=screenshots / 'login-phone.png')
        tab.set_viewport_size({'width': 1260, 'height': 840})
        if screenshots:
            tab.screenshot(path=screenshots / 'login-desktop.png')
        assert not any(path.startswith('/api/') for path in paths)
        guest, = context.cookies()
        assert guest['httpOnly'] and guest['sameSite'] == 'Lax'

        sign_in(tab, 'editor', key())
        expect(tab.get_by_role('alert')).to_have_text('Check your account and access key.')
        with tab.expect_request(lambda request: urlsplit(request.url).path == '/api/changes') as first_poll:
            sign_in(tab, 'editor', member['key'])
        title = tab.get_by_role('textbox', name='Page title')
        expect(title).to_have_value('Weekly notes')
        assert tab.url == space.origin + '/p/notes'
        assert not tab.evaluate('document.cookie')
        signed, = context.cookies()
        assert signed['value'] != guest['value'] and signed['httpOnly']
        assert member['key'] not in tab.content()
        if screenshots:
            tab.screenshot(path=screenshots / 'private-editor.png')
        tab.get_by_role('button', name='Workspace settings').click()
        expect(tab.get_by_label('Display name')).to_have_value(member['name'])
        assert tab.get_by_label('Display name').evaluate('el => el.readOnly')
        tab.get_by_role('button', name='Cancel').click()
        with tab.expect_response(lambda r: r.request.method == 'POST' and '/api/pages/notes' in r.url) as saved:
            title.fill('Private editor note')
            assert tab.evaluate('!localStorage.length && !sessionStorage.length')
        assert saved.value.status == 200
        fields = saved.value.request.headers
        assert fields.get('x-folio-space') and fields.get('x-csrf-token')
        for name in ('x-folio-space', 'x-csrf-token'):
            assert first_poll.value.headers.get(name) == fields[name]
        expect(tab.locator('#save-state')).to_have_text('Saved')
        assert '/api/events' not in paths
        assert tab.evaluate('!localStorage.length && !sessionStorage.length')
        with context.new_page() as other:
            other.goto(space.origin + '/p/notes')
            expect(other.get_by_role('textbox', name='Page title')).to_have_value('Private editor note')
            tab.bring_to_front()
            tab.get_by_role('button', name='Sign out', exact=True).click()
            expect(tab.get_by_label('Access key', exact=True)).to_be_visible()
            other.bring_to_front()
            expect(other.get_by_label('Access key', exact=True)).to_be_visible(timeout=12000)
            assert 'Private editor note' not in other.content()
        tab.bring_to_front()
        tab.set_viewport_size({'width': 390, 'height': 844})
        sign_in(tab, 'admin', space.members['admin']['key'])
        expect(tab.get_by_role('textbox', name='Page title')).to_be_visible()
        assert tab.evaluate('!localStorage.length && !sessionStorage.length')
        space.members['admin']['key'] = key()
        space.publish()
        expect(tab.get_by_label('Access key', exact=True)).to_be_visible(timeout=12000)
        assert not errors, [type(err).__name__ for err in errors]
        assert '/api/changes' in paths


def reader_flow(browser, space):
    with space.running(), browser.new_context(java_script_enabled=False, viewport={'width': 390, 'height': 844}) as context:
        tab = context.new_page()
        tab.goto(space.origin + '/read/home')
        sign_in(tab, 'viewer', space.members['viewer']['key'])
        expect(tab.get_by_role('heading', name='Studio home', exact=True)).to_be_visible()
        assert tab.url == space.origin + '/read/home'
        assert tab.locator('[contenteditable],textarea').count() == 0
        tab.goto(space.origin + '/p/home')
        expect(tab.get_by_role('heading', name='Studio home', exact=True)).to_be_visible()
        tab.get_by_role('button', name='Sign out', exact=True).click()
        expect(tab.get_by_label('Access key', exact=True)).to_be_visible()


SUITES = ('access', 'authority', 'recovery', 'notices', 'inventory', 'quota', 'browser')


def check(app, engines=BROWSERS, selected=SUITES):
    import workspace_recovery
    import workspace_quota
    import workspace_authority
    import workspace_notices
    import workspace_inventory
    with patch.dict(os.environ):
        for name in list(os.environ):
            if name.startswith('FOLIO_'):
                del os.environ[name]
        if 'access' in selected:
            with TemporaryDirectory(prefix='folio-prepared-') as tmp:
                prepared(Workspace(app, Path(tmp)))
            with TemporaryDirectory(prefix='folio-private-') as tmp:
                space = Workspace(app, Path(tmp))
                configuration_errors(space)
                wire(space)
                persistence(space)
            with TemporaryDirectory(prefix='folio-roles-') as tmp:
                coordinated_roles(app, Path(tmp))
            with TemporaryDirectory(prefix='folio-writer-') as tmp:
                waiting_writer(app, Path(tmp))
            with TemporaryDirectory(prefix='folio-recovery-') as tmp:
                recovery(app, Path(tmp))
            with TemporaryDirectory(prefix='folio-revoke-') as tmp:
                shared_revocations(app, Path(tmp))
        if 'authority' in selected:
            with TemporaryDirectory(prefix="folio-authority-") as tmp:
                workspace_authority.check(app, Path(tmp))
            with TemporaryDirectory(prefix="folio-admission-") as tmp:
                workspace_authority.admission(app, Path(tmp))
        if 'recovery' in selected:
            with TemporaryDirectory(prefix='folio-self-') as tmp:
                workspace_recovery.check(Workspace(app, Path(tmp)))
        if 'notices' in selected:
            with TemporaryDirectory(prefix="folio-notices-") as tmp:
                workspace_notices.check(app, Path(tmp))
        if 'recovery' in selected:
            with TemporaryDirectory(prefix="folio-throttle-") as tmp:
                workspace_recovery.throttle(Workspace(app, Path(tmp)))
        if 'inventory' in selected:
            with TemporaryDirectory(prefix="folio-inventory-") as tmp:
                workspace_inventory.check(app, Path(tmp))
        if 'quota' in selected:
            with TemporaryDirectory(prefix="folio-quota-") as tmp:
                workspace_quota.check(Workspace(app, Path(tmp)))
        if 'browser' not in selected:
            return
        with sync_playwright() as pw:
            for engine in engines:
                with getattr(pw, engine).launch() as browser, TemporaryDirectory(prefix='folio-browser-') as tmp:
                    space = Workspace(app, Path(tmp))
                    browser_flow(browser, space)
                    reader_flow(browser, space)
                    linked_editors(browser, space)
                    coordinated_browsers(browser, app, Path(tmp))
                    with TemporaryDirectory(prefix='folio-codes-') as codes:
                        workspace_recovery.browser_flow(browser, Workspace(app, Path(codes)))
                    with TemporaryDirectory(prefix="folio-admin-") as admin:
                        workspace_quota.browser_flow(browser, Workspace(app, Path(admin)))
                    print(engine, '• private edits, phone status update, two-workspace role changes, sign-out, live revocation and no-script reading passed.')


def main(suite=None):
    if not __debug__:
        raise SystemExit('Enable assertions for private workspace checks.')
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--app', type=Path, help='Reuse a disposable Folio build with fresh test databases')
    if suite is None:
        parser.add_argument('--only', action='append', choices=SUITES, help='Run one group. Repeat for several.')
        parser.add_argument('--engine', action='append', choices=BROWSERS, help='Limit the browser group')
    else:
        parser.set_defaults(only=[suite], engine=None)
    args = parser.parse_args()
    selected = args.only or SUITES
    if args.engine and 'browser' not in selected:
        parser.error('--engine requires the browser group')
    if args.app and not all((args.app / f).is_file() for f in ('bin/app', 'app/authority.blood')):
        parser.error('--app requires a built Folio starter')
    with folio_project(args.app) as app:
        check(app, args.engine or BROWSERS, selected)


if __name__ == '__main__':
    main()
