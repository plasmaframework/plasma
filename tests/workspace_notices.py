"""Recovery changes and their notifications commit together. Send only to temporary HTTPS."""
from contextlib import closing
import json
import os
import re
import sqlite3
import subprocess

from workspace_access import Workspace, key
from workspace_authority import receiver
from workspace_recovery import guest, submit


def check(app, folder):
    space = Workspace(app, folder)
    space.refuse(FOLIO_RECOVERY_NOTICES='1')
    space.environment['FOLIO_SELF_RECOVERY'] = '1'
    space.refuse(FOLIO_RECOVERY_NOTICES='yes')
    with space.running():
        old = space.login('editor')
    space.environment['FOLIO_RECOVERY_NOTICES'] = '1'
    original = space.members['editor']['key']
    path = space.environment['FOLIO_DB']
    command = [app / 'bin/app', 'access']
    token = key()
    secrets = [original, space.environment['FOLIO_SESSION_KEY'], token]

    def run(args, settings, ok=True):
        env = {k: v for k, v in os.environ.items() if not k.startswith('FOLIO_')}
        result = subprocess.run(command + args, cwd=app, env=env | settings, capture_output=True, timeout=10)
        assert result.returncode == (0 if ok else 1) and not result.stdout
        assert all(secret.encode() not in result.stderr for secret in secrets)

    with space.running(), closing(sqlite3.connect(path)) as db:
        space.request('/api/pages', 401, old)
        member = space.login('editor')
        submit(space, member, 401, issue=True, key=key())
        code = submit(space, member, 200, issue=True, key=original)
        anon = guest(space)
        submit(space, anon, 401, user='editor', code=key())
        db.executescript("""CREATE TRIGGER refuse_notice BEFORE INSERT ON folio_notices
            BEGIN SELECT RAISE(ABORT,'unavailable'); END;""")
        submit(space, anon, 503, user='editor', code=code)
        space.request('/api/pages', 200, member)
        db.execute('DROP TRIGGER refuse_notice')
        new = submit(space, anon, 200, user='editor', code=code)
        secrets.extend((code, new))
        space.request('/api/pages', 401, member)
        submit(space, guest(space), 401, user='editor', code=code)
    space.refuse(FOLIO_RECOVERY_NOTICES=None)
    manage = space.environment | dict(FOLIO_ORIGIN='https://atlas.example')
    run(['suspend', 'editor'], manage)
    run(['recover', 'editor'], manage, ok=False)
    space.members['editor']['key'] = key()
    secrets.append(space.members['editor']['key'])
    space.publish()
    run(['recover', 'editor'], manage)
    with space.running():
        space.login('editor')
    received = []

    def accept(route, headers, raw):
        assert route == '/folio/v1/recovery' and headers['Authorization'] == 'Bearer ' + token
        assert headers['Content-Type'] == 'application/json' and not headers.get('Cookie')
        assert all(secret.encode() not in raw for secret in secrets)
        notice = json.loads(raw)
        assert set(notice) == {'id', 'workspace', 'account', 'event', 'created'}
        assert notice['workspace'] == 'atlas' and notice['account'] == 'editor'
        assert re.fullmatch('[a-f0-9]{64}', notice['id']) and notice['created'] > 0
        received.append(notice)
        return status, b''

    with receiver(folder, accept) as (url, ca), closing(sqlite3.connect(path)) as db:
        config = dict(FOLIO_DB=path, FOLIO_NOTICE_WORKSPACE='atlas', FOLIO_NOTICE_ORIGIN=url,
                      FOLIO_NOTICE_CA=ca, FOLIO_NOTICE_KEY=token)

        def deliver(ok=False, **changes):
            run(['deliver-notices'], config | changes, ok=ok)

        def pending():
            return db.execute('SELECT id,event FROM folio_notices ORDER BY rowid').fetchall()

        rows = pending()
        assert [r[1] for r in rows] == ['code-created', 'key-replaced', 'operator-recovered']
        assert len({r[0] for r in rows}) == 3
        status = 204
        deliver(FOLIO_NOTICE_WORKSPACE='coast')
        deliver(FOLIO_NOTICE_CA=str(folder / 'unrelated.pem'))
        deliver(FOLIO_NOTICE_ORIGIN=url.replace('https:', 'http:'))
        assert not received
        for status in (307, 503, 200):
            deliver()
            assert pending() == rows
        status = 204
        db.executescript("""CREATE TRIGGER refuse_ack BEFORE DELETE ON folio_notices
            BEGIN SELECT RAISE(ABORT,'retry'); END;""")
        deliver()
        db.execute('DROP TRIGGER refuse_ack')
        assert pending() == rows and len(received) == 4
        deliver(ok=True)
        deliver(ok=True)
        assert received[:4] == [received[4]] * 4
        assert [(v['id'], v['event']) for v in received[4:]] == rows and not pending()
        # An extended outage limits creation without losing a valid code.
        with db:
            db.executemany("INSERT INTO folio_notices VALUES(?, 'atlas', 'editor', 'code-created', 1)",
                           [(key(),) for _ in range(127)])
        with space.running():
            current = space.members['editor']['key']
            member = space.login('editor')
            saved = submit(space, member, 200, issue=True, key=current)
            submit(space, member, 503, issue=True, key=current)
            assert len(pending()) == 128
            submit(space, guest(space), 200, user='editor', code=saved)
            assert len(pending()) == 129
        deliver(ok=True)
        assert len(pending()) == 97 and len(received) == 39
        db.execute('DROP TABLE folio_notices')
        deliver()
    space.refuse()
    print('Private Folio • recovery notices, rollback, operator changes, private HTTPS, retries and acknowledgement passed.')


if __name__ == '__main__':
    from workspace_access import main
    main('notices')
