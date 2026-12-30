"""Private Folio recovery in disposable workspaces, including the no-script forms."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import re
import sqlite3
from urllib.parse import urlencode

from playwright.sync_api import expect


def guest(space):
    html, headers = space.request('/recovery')
    assert b'Get a new access key' in html
    return (headers['Set-Cookie'].split(';')[0],
            re.search(rb'name="_csrf" value="([a-f0-9]{64})"', html).group(1).decode())


def submit(space, session, status, *, issue=False, source=None, **fields):
    body = urlencode(dict(_csrf=session[1], **fields), doseq=True).encode()
    endpoint = '/recovery/code' if issue else '/recovery/reset'
    result = space.request(endpoint, status, session, token='', source=source,
                           body=body, media='application/x-www-form-urlencoded')
    html, headers = result[:2]
    if isinstance(status, tuple):
        status = result[2]
    if status == 200:
        assert "form-action 'self'" in headers['Content-Security-Policy']
        return re.search(rb'<code>([0-9a-f]{64})</code>', html).group(1).decode()
    assert b'<code>' not in html
    return html


def check(space):
    from workspace_access import key, registry_command
    original = space.members['editor']['key']
    space.refuse(FOLIO_SELF_RECOVERY='yes')
    with space.running():
        space.request('/recovery', 404)
        prior = space.login('editor')
    registry = space.path.with_name('group.sqlite')
    registry.touch(mode=0o600)
    registry_command(space.app, registry, 'init-shared')
    space.environment.update(FOLIO_SELF_RECOVERY='1', FOLIO_REVOCATIONS_DB=str(registry))
    with space.running():
        space.request('/api/pages', 401, prior)
        signed, other = space.login('editor'), space.login('editor')
        admin = space.login('admin')
        anon = guest(space)
        submit(space, anon, 403, issue=True, key=original)
        submit(space, signed, 403, issue=True, key=original, source='https://untrusted.example')
        submit(space, signed, 401, issue=True, key=key())
        first = submit(space, signed, 200, issue=True, key=original)
        second = submit(space, signed, 200, issue=True, key=original)
        assert first != second
        submit(space, anon, 401, user='editor', code=first)
        wrong = submit(space, anon, 401, user='missing', code=second)
        assert wrong == submit(space, anon, 401, user='viewer', code=second)
        submit(space, anon, 401, user='editor', code=[second, second])
        submit(space, anon, 403, user='editor', code=second, source='https://untrusted.example')
        submit(space, signed, 403, user='editor', code=second)
        with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db, db:
            db.execute("UPDATE folio_credentials SET expires=1")
        submit(space, anon, 401, user='editor', code=second)
        before = submit(space, signed, 200, issue=True, key=original)
        registry_command(space.app, registry, 'revoke-shared', 'editor')
        submit(space, anon, 401, user='editor', code=before)
        signed, other = space.login('editor'), space.login('editor')
        code = submit(space, signed, 200, issue=True, key=original)
        with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
            db.executescript("""CREATE TRIGGER refuse BEFORE DELETE ON plasma_sessions WHEN OLD.user='editor'
                BEGIN SELECT RAISE(ABORT,'failed'); END;""")
            submit(space, anon, 503, user='editor', code=code)
            db.execute("DROP TRIGGER refuse")
        space.request('/api/pages', 200, other)
        peers = [anon, guest(space)]
        def reset(session):
            # A concurrent winner consumes the code. Both guests were issued
            # separately, so a stale cookie cannot mask a duplicate redemption.
            return submit(space, session, (200, 401), user='editor', code=code)
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(reset, peers))
        new, = [v for v in responses if isinstance(v, str)]
        assert new not in (code, original)
        submit(space, guest(space), 401, user='editor', code=code)
        for old in signed, other:
            space.request('/api/pages', 401, old)
        space.request('/api/pages', 200, admin)
        space.login('editor', denied=True)
        with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
            records = str(db.execute("SELECT * FROM folio_credentials").fetchall())
            assert all(secret not in records for secret in (original, first, second, code, new))
    space.refuse(FOLIO_SELF_RECOVERY=None)
    with space.running():
        # The private file remains operator-owned and unchanged.
        assert new not in space.path.read_text()
        space.members['editor']['key'] = new
        restored = space.login('editor')
        next_code = submit(space, restored, 200, issue=True, key=new)
        replacement = submit(space, guest(space), 200, user='editor', code=next_code)
        space.login('editor', denied=True)
        space.members['editor']['key'] = replacement
        again = space.login('editor')
        backup = submit(space, again, 200, issue=True, key=replacement)
        registry_command(space.app, registry, 'suspend', 'editor')
        space.login('editor', denied=True)
        submit(space, guest(space), 401, user='editor', code=backup)
        registry_command(space.app, registry, 'recover', 'editor', ok=False)
        space.members['editor']['key'] = key()
        space.publish()
        registry_command(space.app, registry, 'recover', 'editor')
        space.login('editor')
        submit(space, guest(space), 401, user='editor', code=backup)
    with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
        db.execute('DROP TABLE folio_credentials')
    space.refuse()
    print('Private Folio • expiring recovery, revocation, rollback, single use, rotation and restart passed.')


def browser_flow(browser, space):
    from workspace_access import sign_in
    # A read-only member must be able to recover without JavaScript and
    # without any ability to edit the workspace.
    space.environment['FOLIO_SELF_RECOVERY'] = '1'
    with space.running(), browser.new_context(java_script_enabled=False, viewport={'width': 320, 'height': 700}) as ctx:
        tab = ctx.new_page()
        tab.set_default_timeout(7000)
        original = space.members['viewer']['key']
        tab.goto(space.origin + '/read')
        sign_in(tab, 'viewer', original)
        tab.get_by_role('link', name='Account recovery').click()
        tab.get_by_label('Current access key').fill(original)
        tab.get_by_role('button', name='Create recovery code').click()
        code = tab.locator('code').inner_text()
        assert re.fullmatch(r'[0-9a-f]{64}', code)
        assert tab.evaluate('document.body.scrollWidth <= innerWidth')
        tab.get_by_role('link', name='Return to Folio').click()
        tab.get_by_role('button', name='Sign out').click()
        tab.get_by_role('link', name='Use a recovery code').click()
        tab.get_by_label('Account', exact=True).fill('viewer')
        tab.get_by_label('Recovery code', exact=True).fill(code)
        tab.get_by_role('button', name='Replace access key').click()
        new = tab.locator('code').inner_text()
        assert re.fullmatch(r'[0-9a-f]{64}', new) and new not in (original, code)
        assert tab.evaluate('document.body.scrollWidth <= innerWidth')
        tab.get_by_role('link', name='Sign in').click()
        sign_in(tab, 'viewer', new)
        expect(tab.get_by_role('heading', name='Studio home', exact=True)).to_be_visible()
        expect(tab.get_by_role('link', name='Open editor')).to_have_count(0)
        assert new not in tab.content() and code not in tab.content()
        with browser.new_context() as editor:
            page = editor.new_page()
            page.goto(space.origin)
            sign_in(page, 'editor', space.members['editor']['key'])
            page.get_by_role('button', name='Workspace settings').click()
            with editor.expect_page() as new_page:
                page.get_by_role('link', name='Account recovery').click()
            expect(new_page.value.get_by_role('heading', name='Save a recovery code')).to_be_visible()


def throttle(space):
    from workspace_access import key
    space.environment['FOLIO_SELF_RECOVERY'] = '1'
    original = space.members['editor']['key']

    def login(session, user, value, status=401):
        body = urlencode(dict(user=user, key=value, _csrf=session[1])).encode()
        return space.request('/login', status, session, body=body, token='',
                             media='application/x-www-form-urlencoded')[0]

    with space.running():
        signed = space.login('editor')
        code = submit(space, signed, 200, issue=True, key=original)
        challenge = guest(space)
        for _ in range(8):
            refusal = login(challenge, 'editor', key())
        assert refusal == login(challenge, 'missing', key())
        assert refusal == login(challenge, 'editor', original)
        space.login('admin')
        space.request('/api/pages', 200, signed)
        # Credential confirmation shares the sign-in budget.
        submit(space, signed, 401, issue=True, key=original)
    with space.running():
        challenge = guest(space)
        login(challenge, 'editor', original)
        # The recovery budget is independent of failed key attempts.
        for _ in range(8):
            submit(space, challenge, 401, user='editor', code=key())
        submit(space, challenge, 401, user='editor', code=code)
        with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db, db:
            assert db.execute("SELECT failures FROM folio_attempts WHERE account='editor'").fetchall() == [(8,), (8,)]
            assert not db.execute("SELECT 1 FROM folio_attempts WHERE account='missing'").fetchone()
            db.execute("UPDATE folio_attempts SET started=started-61 WHERE account='editor'")
        login(challenge, 'editor', original, 303)
        replacement = submit(space, guest(space), 200, user='editor', code=code)
        space.members['editor']['key'] = replacement
        space.login('editor')
        with closing(sqlite3.connect(space.environment['FOLIO_DB'])) as db:
            assert not db.execute("SELECT 1 FROM folio_attempts WHERE account='editor'").fetchone()
    print('Private Folio • independent key and recovery throttles, restart, expiry and retry passed.')


if __name__ == '__main__':
    from workspace_access import main
    main('recovery')
