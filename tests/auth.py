"""Compare a fresh SQLite starter's access controls with the locked Remix packages."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from fixture_cache import require_source, temporary_project
from server import ROOT, serve

ORACLE = ROOT / 'framework/parity/blood-auth.mjs'
CLI = ROOT / 'bin/plasma'
PUBLIC = 'https://notes.example'
COOKIE = '__Host-plasma='
MODULES = ('auth', 'auth_tests', 'session_store', 'cors', 'csp', 'policy_tests', 'middleware', 'session')


def oracle():
    data = json.loads(subprocess.check_output(['node', ORACLE], cwd=ROOT, timeout=30))
    assert len(data['rows']) == 45 and len(data['sessions']) == 15
    assert len(data['headers']) == 13
    return data


@contextmanager
def portal(app, path, key, mode='usual'):
    with patch.dict(os.environ, PORTAL_DB=str(path), PORTAL_KEY=key, PORTAL_CORS=mode):
        with serve(app, app / 'bin/app', clean_path=True, name='Portal', check_exit=True) as url:
            yield url


def request(url, method, path, fields, body=b''):
    headers = {'Host': 'notes.example', **fields}
    with closing(HTTPConnection('127.0.0.1', urlsplit(url).port, timeout=15)) as client:
        client.request(method, path, body, headers)
        with client.getresponse() as reply:
            data = reply.read()
            assert reply.getheader('Cache-Control') == 'no-store', (method, path, reply.status)
            lines = reply.getheaders()
            return reply.status, data.decode(), lines


def compare(url, reference, mode='usual'):
    nonces = set()

    def probe(row):
        status, body, lines = request(url, row['method'], row['path'], row['fields'])
        fields = {}
        for name, value in lines:
            key = name.lower()
            if key == 'set-cookie':
                raise AssertionError('A public route issued a session cookie')
            if key in reference['headers']:
                fields[key] = fields[key] + ', ' + value if key in fields else value
        nonce = None
        if row['result']['body'] == '{nonce}':
            nonce = body
            assert re.fullmatch(r'[0-9a-f]{64}', nonce)
            fields = {k: v.replace(nonce, '{nonce}') for k, v in fields.items()}
            body = '{nonce}'
        result = dict(status=status, body=body, headers=fields)
        assert result == row['result'], (row['label'], result, row['result'])
        return nonce

    rows = [row for row in reference['rows'] if row['mode'] == mode]
    assert len(rows) == {'usual': 38, 'public': 2, 'closed': 2, 'fixed': 3}[mode]
    with ThreadPoolExecutor(max_workers=5) as pool:
        for nonce in pool.map(probe, rows):
            if nonce:
                assert nonce not in nonces, 'Nonce reused across requests'
                nonces.add(nonce)
    if mode != 'usual':
        return
    assert len(nonces) == 5
    status, body, lines = request(url, 'GET', '/profile', {})
    assert status == 200
    nonce = re.search(r'<script nonce="([0-9a-f]{64})">', body).group(1)
    assert nonce not in nonces
    assert ('content-security-policy', "default-src 'self'; script-src 'nonce-" + nonce + "'") in [
        (k.lower(), v) for k, v in lines
    ]
    status, _, lines = request(url, 'GET', '/missing', {'Origin': 'https://reader.example'})
    assert status == 404
    assert ('access-control-allow-origin', 'https://reader.example') in [(k.lower(), v) for k, v in lines]


def visit(url, client, path, *, missing=False, outside=False, invalid=False, repeated=False, reader=False):
    fields = {}
    if client:
        fields['Cookie'] = client['cookie']
    post = path not in ('/start', '/who')
    body = b''
    if post:
        fields['Origin'] = 'https://other.example' if outside else PUBLIC
        if reader:
            fields['Origin'] = 'https://reader.example'
        if not missing and client:
            fields['X-CSRF-Token'] = client['proof']
        fields['Content-Type'] = 'application/x-www-form-urlencoded'
        pairs = [('name', 'member'), ('code', 'other' if invalid else 'known')]
        if repeated:
            pairs.append(('name', 'member'))
        body = urlencode(pairs).encode()
    status, text, headers = request(url, 'POST' if post else 'GET', path, fields, body)
    if reader:
        assert ('access-control-allow-origin', fields['Origin']) in [(k.lower(), v) for k, v in headers]
    cookies = [v for k, v in headers if k.lower() == 'set-cookie']
    signed = [v for v in cookies if v.startswith(COOKIE)]
    result = dict(status=status)
    if status >= 400:
        assert not cookies and not any(value in text for value in client.values())
        assert 'known' not in text and 'fixture' not in text
    elif status == 204:
        assert len(signed) == 1 and signed[0].startswith(COOKIE + ';')
        assert 'Max-Age=0' in signed[0]
        client.clear()
        result['cleared'] = True
    elif path in ('/start', '/login'):
        if path == '/start':
            assert 'appearance=blue; Path=/' in cookies
        proof = json.loads(text)['csrf']
        assert re.fullmatch('[0-9a-f]{64}', proof)
        if signed:
            assert len(signed) == 1
            for attr in ('HttpOnly', 'Path=/', 'SameSite=Lax', 'Secure', 'Max-Age=600'):
                assert attr in signed[0]
            pair = signed[0].split(';')[0]
            assert pair != client.get('cookie') and proof != client.get('proof')
            assert proof not in pair and 'member' not in pair
            client.update(cookie=pair, proof=proof)
            result['issued'] = True
        else:
            assert proof == client['proof']
            result['existing'] = True
    else:
        assert not cookies
        result.update(json.loads(text))
    return result


def state(path):
    with closing(sqlite3.connect(path)) as db:
        return db.execute('SELECT user,workspace,notice FROM plasma_sessions ORDER BY user').fetchall()


def execute(path, sql):
    with closing(sqlite3.connect(path)) as db, db:
        db.execute(sql)


def lifecycle(app, reference):
    client = {}
    key = secrets.token_hex(32)
    with TemporaryDirectory(prefix='plasma-auth-store-') as tmp:
        path = Path(tmp) / 'sessions.sqlite'
        rows = reference['sessions']

        def run(url, row):
            result = visit(url, client, row['path'], **row['options'])
            assert result == row['result'], (row['label'], result, row['result'])

        with portal(app, path, key) as url:
            compare(url, reference)
            for row in rows[:7]:
                run(url, row)
            assert state(path) == [('', '', '')]
            assert visit(url, client, '/cancel') == {'status': 409}
            assert visit(url, client, '/duplicate') == {'status': 503}
            # Interrupt the insert after rotation has begun. The guest row must survive.
            execute(path, "CREATE TRIGGER stop_write BEFORE INSERT ON plasma_sessions "
                          "BEGIN SELECT RAISE(ABORT,'fixture'); END")
            assert visit(url, client, '/login') == {'status': 503}
            assert state(path) == [('', '', '')]
            execute(path, 'DROP TRIGGER stop_write')
            run(url, rows[7])
            assert state(path) == [('member', 'notes', 'Welcome')]
        # Restart on the same private fixture, preserving only the key and client.
        with portal(app, path, key) as url:
            for row in rows[8:-1]:
                run(url, row)
            assert state(path) == [('member', 'notes', '')]
            execute(path, "CREATE TRIGGER stop_revoke BEFORE DELETE ON plasma_sessions "
                          "BEGIN SELECT RAISE(ABORT,'fixture'); END")
            assert visit(url, client, '/logout') == {'status': 503}
            assert state(path) == [('member', 'notes', '')]
            execute(path, 'DROP TRIGGER stop_revoke')
            run(url, rows[-1])
            assert state(path) == []
            assert visit(url, client, '/write') == {'status': 401}
            # A new member session has one notice, even with parallel readers.
            assert visit(url, client, '/start')['issued']
            assert visit(url, client, '/login')['issued']
            with ThreadPoolExecutor(max_workers=6) as pool:
                requests = [pool.submit(visit, url, client.copy(), '/who') for _ in range(6)]
                results = [future.result() for future in requests]
            assert all(r['status'] == 200 and r['user'] == 'member' for r in results)
            assert sorted(r['notice'] for r in results) == [''] * 5 + ['Welcome']
            assert visit(url, client, '/logout')['cleared']
            # The signed cookie still has time left when the store expires this row.
            assert visit(url, client, '/start')['issued']
            assert visit(url, client, '/login')['issued']
            execute(path, "UPDATE plasma_sessions SET created_ms=1, expires_ms=2")
            assert visit(url, client, '/who') == {'status': 401}
            assert visit(url, client, '/write') == {'status': 401}
            assert visit(url, client, '/start')['issued']
            assert state(path) == [('', '', '')]
        for mode in ('fixed', 'public', 'closed'):
            with portal(app, path, key, mode) as url:
                compare(url, reference, mode)


def browser_checks(app):
    from playwright.sync_api import sync_playwright

    # The ports are distinct origins. All requests and test fields stay local.
    def fetch(page, target, key=False):
        return page.evaluate("""async ([url, key]) => {
            const headers = key ? { 'X-Api-Key': 'known' } : {}
            try {
                const response = await fetch(url, { headers, credentials: 'omit' })
                return [response.status, await response.text()]
            } catch (error) {
                return error.name
            }
        }""", [target, key])

    with (
        TemporaryDirectory(prefix='plasma-policies-') as tmp,
        portal(app, Path(tmp) / 'shared.sqlite', secrets.token_hex(32), 'public') as shared,
        portal(app, Path(tmp) / 'closed.sqlite', secrets.token_hex(32), 'closed') as closed,
        sync_playwright() as pw,
    ):
        assert shared != closed
        for engine in (pw.chromium, pw.firefox, pw.webkit):
            with engine.launch() as browser, browser.new_page() as page:
                assert page.goto(shared + '/profile').status == 200
                assert page.title() == 'Notes'
                assert page.goto(closed + '/text').status == 200
                assert fetch(page, shared + '/required', True) == [200, 'ok|api-key|editor|notes']
                assert fetch(page, shared + '/required') == [401, 'Unauthorized']
                assert page.goto(shared + '/text').status == 200
                assert fetch(page, closed + '/optional') == 'TypeError'
                assert fetch(page, closed + '/required', True) == 'TypeError'
            print(engine.name, '• CSP nonce, public preflight, visible 401, closed actual and preflight passed.')


def guide():
    snippets = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'AUTH.md').read_text(), re.DOTALL)
    source = (ROOT / 'tests/auth.blood.in').read_text()
    assert len(snippets) == 5
    for snippet in snippets:
        assert snippet in source, 'Guide code must match the generated application fixture'


def build(tmp):
    app = Path(tmp) / 'portal'
    subprocess.run([CLI, 'new', app.name, '--sqlite'], cwd=tmp, check=True, timeout=90)
    for module in MODULES:
        name = 'runtime/' + module + '.blood'
        require_source(app, name)
    shutil.copyfile(ROOT / 'tests/auth.blood.in', app / 'app/main.blood')
    assert (app / 'app/session_store.blood').read_bytes() == (ROOT / 'tutorial/session_store.blood.in').read_bytes()
    subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
    subprocess.run(['blood', 'lint', 'app/'], cwd=app, check=True, timeout=180)
    subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
    return app


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browsers', action='store_true', help='Also check real browser enforcement on loopback')
    args = parser.parse_args()
    guide()
    reference = oracle()
    with temporary_project('plasma-auth-') as tmp:
        application = build(tmp)
        lifecycle(application, reference)
        if args.browsers:
            browser_checks(application)
    print('45 auth, CORS and CSP comparisons and 15 session outcomes passed, including restart.')
    print('Additional checks cover HTML nonces, 404 headers, failed and cancelled writes, failed revocations,')
    print('duplicate cookies, concurrent readers and independent database expiry.')
