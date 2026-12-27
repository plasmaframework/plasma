"""Compare a real Plasma login, protected write and logout with pinned Remix."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
from threading import Barrier
import time
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from playwright.sync_api import sync_playwright

from server import ROOT, serve

PUBLIC = 'https://notes.example'
COOKIE = '__Host-plasma'
ORACLE = ROOT / 'framework/parity/blood-sessions.mjs'
CLI = ROOT / 'bin/plasma'


def secret():
    return secrets.token_hex(32)


def configuration(path):
    return {
        'PORTAL_DB': str(path), 'PORTAL_KEY': secret(), 'PORTAL_TTL': '600',
        'PORTAL_ORIGIN': PUBLIC, 'PORTAL_BIND_PORT': '0',
        'PORTAL_FIRST_NAME': 'ada', 'PORTAL_FIRST_WORKSPACE': 'atlas', 'PORTAL_FIRST_CODE': secret(),
        'PORTAL_SECOND_NAME': 'bill', 'PORTAL_SECOND_WORKSPACE': 'orbit', 'PORTAL_SECOND_CODE': secret(),
    }


@contextmanager
def portal(app, env, **changes):
    with patch.dict(os.environ, env | changes):
        if 'PORTAL_PREVIOUS_KEY' not in changes:
            os.environ.pop('PORTAL_PREVIOUS_KEY', None)
        with serve(app, app / 'bin/app', clean_path=True, name='Portal', check_exit=True) as origin:
            yield origin


def send(origin, path, client, *, token=None, source=PUBLIC, name='', code='', form=False, extra=(),
         host='notes.example', data=(), allow_transport=False, sent=None):
    post = path in ('/login', '/write', '/logout')
    body = [('name', name), ('code', code), *data] if post else []
    headers = [('Host', host), *extra]
    if 'cookie' in client:
        headers.append(('Cookie', client['cookie']))
    if post:
        provided = client.get('token') if token is None else token
        if provided:
            (body if form else headers).append(('_csrf' if form else 'X-CSRF-Token', provided))
        if source:
            headers.append(('Origin', source))
        headers.append(('Content-Type', 'application/x-www-form-urlencoded'))
    raw = urlencode(body).encode()
    with closing(HTTPConnection(urlsplit(origin).netloc, timeout=10)) as conn:
        conn.putrequest('POST' if post else 'GET', path, skip_host=True, skip_accept_encoding=True)
        for key, value in headers:
            conn.putheader(key, value)
        conn.putheader('Content-Length', len(raw))
        conn.endheaders(raw)
        if sent is not None:
            sent()
        with conn.getresponse() as reply:
            if not allow_transport:
                assert reply.getheader('Cache-Control') == 'no-store', (path, reply.status)
            cookies = [v for k, v in reply.getheaders() if k.lower() == 'set-cookie']
            content = reply.read()
            if reply.status >= 400:
                assert not cookies, path
                for value in (client.get('cookie'), client.get('token'), code):
                    assert not value or value.encode() not in content, 'Error echoed credentials'
                return reply.status, {}, []
            return reply.status, json.loads(content) if content else {}, cookies


def compare(app, env):
    expected = json.loads(subprocess.check_output(['node', ORACLE], cwd=ROOT, timeout=30))
    assert len(expected) == 28 and sum(row['status'] >= 400 for row in expected) == 15
    peers = {}
    seen = []
    codes = {'ada': env['PORTAL_FIRST_CODE'], 'bill': env['PORTAL_SECOND_CODE']}

    def run(label, peer, path, *, valid=True, **kwargs):
        client = peers.setdefault(peer, {})
        code = codes.get(peer, '') if valid else 'invalid'
        status, value, cookies = send(origin, path, client, name=peer, code=code, **kwargs)
        row = {'label': label, 'status': status}
        if status == 200 and path in ('/start', '/login'):
            assert len(cookies) == 1
            pair, *attributes = cookies[0].split('; ')
            assert pair.startswith(COOKIE + '=') and pair != client.get('cookie')
            assert set(attributes) == {'Path=/', 'Max-Age=' + ttl, 'HttpOnly', 'Secure', 'SameSite=Lax'}
            assert re.fullmatch('[a-f0-9]{64}', value['csrf']) and value['csrf'] != client.get('token')
            assert set(value) == {'csrf'}
            assert all(key not in pair for key in [*codes.values(), env['PORTAL_KEY'], value['csrf']])
            client.update(cookie=pair, token=value['csrf'])
            row['issued'] = True
        elif path == '/logout' and status == 204:
            assert cookies == [COOKIE + '=; Path=/; Max-Age=0; SameSite=Lax; Secure; HttpOnly']
            row['cleared'] = True
        else:
            assert not cookies
            row.update(value)
        assert row == expected[len(seen)], (label, status, expected[len(seen)])
        seen.append(row)

    first, second = env['PORTAL_KEY'], secret()
    ttl = '600'
    with portal(app, env) as origin:
        run('no cookie', 'guest', '/who')
        run('new session', 'ada', '/start')
        run('anonymous', 'ada', '/who')
        run('missing token', 'ada', '/login', token='')
        run('wrong token', 'ada', '/login', token=secret())
        run('wrong origin', 'ada', '/login', source='https://wrong.example')
        run('missing origin', 'ada', '/login', source='')
        run('wrong credentials', 'ada', '/login', valid=False)
        peers['before'] = peers['ada'].copy()
        run('login by form', 'ada', '/login', form=True)
        run('replay old id', 'before', '/who')
        run('authenticated', 'ada', '/who')
        run('flash consumed', 'ada', '/who')
        run('replay old token', 'ada', '/write', token=peers['before']['token'])
        run('second client', 'bill', '/start')
        run('login by header', 'bill', '/login')
        run('isolated identity', 'bill', '/who')
        run('other token', 'ada', '/write', token=peers['bill']['token'])
        run('own token', 'ada', '/write', data=[('user', 'bill'), ('workspace', 'orbit')])
        key, raw = peers['ada']['cookie'].split('=')
        peers['tamper'] = {'cookie': key + '=' + ('b' if raw[0] == 'a' else 'a') + raw[1:]}
        run('changed cookie', 'tamper', '/who')
        strict_cases(origin, peers['ada'])
        rotation_race(origin, codes)
    with portal(app, env, PORTAL_KEY=second, PORTAL_PREVIOUS_KEY=first) as origin:
        run('old signing key accepted', 'ada', '/who')
    with portal(app, env, PORTAL_KEY=second) as origin:
        run('old signing key retired', 'ada', '/who')
    with portal(app, env, PORTAL_FIRST_WORKSPACE='new-scope') as origin:
        assert send(origin, '/who', peers['ada'])[0] == 403
        assert send(origin, '/write', peers['ada'])[0] == 403
    with portal(app, env, PORTAL_FIRST_NAME='other') as origin:
        assert send(origin, '/who', peers['ada'])[0] == 401
    with portal(app, env) as origin:
        run('unverified logout', 'ada', '/logout', token='')
        run('logout', 'ada', '/logout')
        run('replay logged out', 'ada', '/who')
        run('other session retained', 'bill', '/who')
    ttl = '1'
    with portal(app, env, PORTAL_TTL=ttl) as origin:
        run('short session', 'ada', '/start')
        run('short login', 'ada', '/login')
        assert send(origin, '/who', peers['ada'])[0] == 200
        time.sleep(1.1)
        run('expired', 'ada', '/who')
    assert seen == expected
    with closing(sqlite3.connect(env['PORTAL_DB'])) as db:
        assert db.execute('SELECT user,workspace FROM portal_writes').fetchall() == [('ada', 'atlas')]
    print('Remix 3.5.0 sessions • 28 lifecycle observations matched. Verified persistence, scope and revocation.')


def request_notices(app, env):
    oracle = ORACLE.with_name('blood-session-notices.mjs')
    expected = json.loads(subprocess.check_output(['node', oracle], cwd=ROOT, timeout=30))
    assert len(expected) == 8 and sum(status == 403 for _, status, _ in expected) == 1
    actual = []
    with portal(app, env) as origin:
        for route in ['direct', 'write', 'refused']:
            client = {}
            for path in ['/start', '/login']:
                status, value, lines = send(origin, path, client, name='ada', code=env['PORTAL_FIRST_CODE'])
                assert status == 200 and len(lines) == 1
                client.update(cookie=lines[0].split(';')[0], token=value['csrf'])
            if route != 'direct':
                token = '' if route == 'refused' else client['token']
                status, value, _ = send(origin, '/write', client, token=token)
                actual.append([route, status, value])
            for _ in range(2):
                status, value, _ = send(origin, '/who', client)
                actual.append([route, status, value])
    with closing(sqlite3.connect(env['PORTAL_DB'])) as db:
        assert db.execute('SELECT user,workspace FROM portal_writes').fetchall() == [('ada', 'atlas')]
    assert actual == expected, (actual, expected)
    print('Remix 3.5.0 flash • 8 observations matched after direct, successful and refused requests.')


def replica_notices(app, env, db, overlap):
    client, steps, notices = {}, [], []

    def request(origin, path, expect=200):
        status, body, lines = send(origin, path, client, name='ada', code=env['PORTAL_FIRST_CODE'])
        assert status == expect, (path, status)
        if path in ('/start', '/login'):
            assert len(lines) == 1 and body['csrf'] and body['csrf'] != client.get('token')
            value = lines[0].split(';')[0]
            assert value.startswith(COOKIE + '=') and value != client.get('cookie')
            client.update(cookie=value, token=body['csrf'])
            body = {}
        elif path == '/logout':
            assert len(lines) == 1 and lines[0].startswith(COOKIE + '=;')
        else:
            assert not lines
        steps.append([path, status, body])

    def failed_change(origin, path, operation):
        # Fail the SQL statement inside the application's transaction. Verify
        # the original row before sending a retry to the other process.
        current = 'SELECT user, workspace, notice FROM plasma_sessions'
        before = db.execute(current).fetchall()
        assert before == [('ada', 'atlas', 'Welcome' if path == '/who' else '')]
        db.execute(f"""CREATE TRIGGER refuse_change BEFORE {operation} ON plasma_sessions
                       BEGIN SELECT RAISE(ABORT, 'disposable test fault'); END""")
        try:
            assert send(origin, path, client) == (503, {}, [])
            assert db.execute(current).fetchall() == before
        finally:
            db.execute('DROP TRIGGER refuse_change')

    with portal(app, env) as first:
        with portal(app, env) as other:
            assert first != other
            request(first, '/start')
            request(other, '/login')
            if overlap:
                # Hold the writer until both requests have gone out. Neither
                # process can clear the notice during that interval.
                queued = Barrier(3, timeout=10)
                with ThreadPoolExecutor(max_workers=2) as pool:
                    db.execute('BEGIN IMMEDIATE')
                    try:
                        pending = [pool.submit(send, origin, '/who', client, sent=queued.wait)
                                   for origin in (first, other)]
                        queued.wait()
                    finally:
                        db.rollback()
                    for job in pending:
                        status, body, lines = job.result()
                        assert status == 200 and not lines
                        notices.append(body)
                assert sorted(notices, key=lambda item: item['notice']) == [
                    {'user': 'ada', 'notice': ''}, {'user': 'ada', 'notice': 'Welcome'},
                ]
            else:
                failed_change(other, '/who', 'UPDATE OF notice')
                request(first, '/who')
                request(other, '/who')
            request(first, '/who')
            request(other, '/who')
            request(first, '/write')
            if not overlap:
                failed_change(first, '/logout', 'DELETE')
                assert send(first, '/who', client) == (200, {'user': 'ada', 'notice': ''}, [])
            request(other, '/logout', 204)
            request(first, '/who', 401)
        with portal(app, env) as restarted:
            request(restarted, '/who', 401)
            assert send(restarted, '/write', client)[0] == 401
    return steps


def shared_sessions(app, folder):
    oracle = ORACLE.with_name('blood-session-replicas.mjs')
    expected = json.loads(subprocess.check_output(['node', oracle], cwd=ROOT, timeout=30))
    assert [len(case['steps']) for case in expected] == [10, 8]
    assert sum(status == 401 for case in expected for _, status, _ in case['steps']) == 4
    assert expected[0]['notices'] == []
    assert expected[1]['notices'] == [{'user': 'ada', 'notice': 'Welcome'}] * 2
    for mode in ('delete', 'wal'):
        for overlap, case in enumerate(expected):
            env = configuration(folder / f'replicas-{mode}-{overlap}.sqlite')
            with closing(sqlite3.connect(env['PORTAL_DB'])) as db:
                assert db.execute(f'PRAGMA journal_mode={mode}').fetchall() == [(mode,)]
                actual = replica_notices(app, env, db, overlap)
                assert actual == case['steps'], (mode, actual, case['steps'])
                assert db.execute('PRAGMA journal_mode').fetchall() == [(mode,)]
                assert db.execute('SELECT count(*) FROM plasma_sessions').fetchall() == [(0,)]
                assert db.execute('SELECT user,workspace FROM portal_writes').fetchall() == [('ada', 'atlas')]
                assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
                assert db.execute('PRAGMA foreign_key_check').fetchall() == []
    print('Remix 3.5.0 • 18 shared-store outcomes matched in DELETE and WAL modes. '
          'Overlapping notice reads delivered once in Plasma and twice with the reference file store.')


def strict_cases(origin, client):
    def denied(status, **options):
        actual = send(origin, '/write', client, **options)[0]
        assert actual == status, (actual, status)

    denied(400, host='untrusted.example', extra=[('X-Forwarded-Host', 'notes.example')])
    denied(403, source='http://notes.example', extra=[('X-Forwarded-Proto', 'https')])
    denied(403, source='null')
    denied(403, source='', extra=[('Referer', PUBLIC + '/')])
    denied(403, data=[('_csrf', client['token'])])
    denied(403, data=[('_csrf', client['token'])], form=True)
    denied(403, extra=[('Sec-Fetch-Site', 'cross-site')])
    denied(403, extra=[('Sec-Fetch-Site', 'same-site')])
    denied(403, extra=[('Sec-Fetch-Site', 'same-origin'), ('sec-fetch-site', 'same-origin')])
    denied(403, extra=[('origin', PUBLIC)])
    denied(403, extra=[('x-csrf-token', client['token'])])
    denied(403, extra=[('content-type', 'application/x-www-form-urlencoded')])
    denied(401, extra=[('Cookie', client['cookie'])])
    duplicate = client | {'cookie': client['cookie'] + '; ' + client['cookie']}
    assert send(origin, '/write', duplicate)[0] == 401
    assert send(origin, '/write', client, extra=[('Host', 'notes.example')], allow_transport=True)[0] == 400


def rotation_race(origin, codes):
    status, value, lines = send(origin, '/start', {})
    assert status == 200 and len(lines) == 1
    guest = {'cookie': lines[0].split(';')[0], 'token': value['csrf']}
    assert send(origin, '/login', guest, name='ada', code=codes['ada'], data=[('name', 'bill')])[0] == 401
    ready = Barrier(2, timeout=10)

    def login(user):
        ready.wait()
        return user, send(origin, '/login', guest, name=user, code=codes[user])

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = list(pool.map(login, codes))
    assert sorted(reply[0] for _, reply in attempts) == [200, 401]
    user, (_, value, lines) = next(record for record in attempts if record[1][0] == 200)
    winner = {'cookie': lines[0].split(';')[0], 'token': value['csrf']}
    assert send(origin, '/who', guest)[0] == 401
    assert send(origin, '/who', winner)[1]['user'] == user
    other = next(name for name in codes if name != user)
    status, value, lines = send(origin, '/login', winner, name=other, code=codes[other])
    assert status == 200 and value['csrf'] != winner['token']
    updated = {'cookie': lines[0].split(';')[0], 'token': value['csrf']}
    assert send(origin, '/who', winner)[0] == 401
    assert send(origin, '/who', updated)[1]['user'] == other
    assert send(origin, '/logout', updated)[0] == 204


def invalid_configuration(app, env):
    for changes in [
        {'PORTAL_KEY': 'short'}, {'PORTAL_ORIGIN': 'http://notes.example'}, {'PORTAL_TTL': '0'},
        {'PORTAL_PREVIOUS_KEY': 'short'}, {'PORTAL_FIRST_CODE': env['PORTAL_KEY']},
    ]:
        settings = dict(os.environ, **env) | changes
        if 'PORTAL_PREVIOUS_KEY' not in changes:
            settings.pop('PORTAL_PREVIOUS_KEY', None)
        result = subprocess.run([app / 'bin/app'], cwd=app, env=settings, capture_output=True, timeout=10)
        assert result.returncode == 1 and result.stdout == b''
        assert result.stderr.strip() == b'Could not start Portal'


def browser_check(browser, origin, env):
    with browser.new_page() as page, browser.new_page() as guest:
        assert page.goto(origin).status == 200
        assert guest.goto(origin).status == 200
        token = page.evaluate("async () => (await (await fetch('/start')).json()).csrf")
        before, = page.context.cookies()
        assert before['name'] == 'plasma-local' and before['httpOnly'] and not before['secure']
        assert before['sameSite'] == 'Lax' and before['path'] == '/'
        assert not page.evaluate('document.cookie')
        result = page.evaluate("""async ([token, code]) => {
          const res = await fetch('/login', { method: 'POST', body: new URLSearchParams({
            name: 'ada', code, _csrf: token
          }) })
          return [res.status, (await res.json()).csrf]
        }""", [token, env['PORTAL_FIRST_CODE']])
        assert result[0] == 200 and result[1] and result[1] != token
        current, = page.context.cookies()
        assert current['value'] != before['value'] and current['httpOnly']
        assert not page.evaluate('document.cookie')
        assert guest.evaluate("async () => (await fetch('/who')).status") == 401
        assert page.evaluate("async () => (await (await fetch('/who')).json())") == {'user': 'ada', 'notice': 'Welcome'}
        statuses = page.evaluate("""async ([old, token]) => {
          const post = async (path, secret) => (await fetch(path, {
            method: 'POST', headers: {'X-CSRF-Token': secret}
          })).status
          return [await post('/write', old), await post('/write', token),
                  await post('/logout', token), (await fetch('/who')).status]
        }""", [token, result[1]])
        assert statuses == [403, 200, 204, 401], statuses
        assert not page.context.cookies()


def check(app, folder):
    env = configuration(folder / 'portal.sqlite')
    invalid_configuration(app, env)
    compare(app, env)
    request_notices(app, configuration(folder / "notices.sqlite"))
    shared_sessions(app, folder)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    public = f'http://127.0.0.1:{port}'
    with portal(app, env, PORTAL_BIND_PORT=str(port), PORTAL_ORIGIN=public) as origin, sync_playwright() as pw:
        assert origin == public
        for engine in (pw.chromium, pw.firefox, pw.webkit):
            with engine.launch() as browser:
                browser_check(browser, origin, env)
            print(f'{engine.name} • HTTP-only loopback cookie, protected write, session isolation and logout passed.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable assertions for the session comparison')
    with TemporaryDirectory(prefix='plasma-portal-') as tmp:
        root = Path(tmp).resolve()
        app = root / 'portal'
        subprocess.run([CLI, 'new', app.name, '--sqlite'], cwd=root, check=True)
        shutil.copyfile(ROOT / 'tests/sessions.blood.in', app / 'app/main.blood')
        subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
        check(app, root)
