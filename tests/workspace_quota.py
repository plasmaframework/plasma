"""Charge private Folio image bytes to the authenticated first uploader."""
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from copy import copy
import sqlite3
from threading import Barrier
from zlib import crc32

from playwright.sync_api import expect


def image(n):
    png = b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
    content = b'tEXtLabel\0' + bytes([65 + n])
    chunk = (len(content) - 4).to_bytes(4, 'big') + content + crc32(content).to_bytes(4, 'big')
    return png[:-12] + chunk + png[-12:]


def save(space, session, data, status=200):
    form = (b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n'
            b'Content-Type: image/png\r\n\r\n' + data + b'\r\n--x--\r\n')
    return space.request('/api/media', status, session, body=form, media='multipart/form-data; boundary=x',
                         headers=[('X-Folio-Owner', 'admin')])


def check(space):
    size = len(image(1))
    db_path = space.environment['FOLIO_DB']
    for invalid in (-1, 134217729, '100', 1.5):
        space.members['editor']['media_bytes'] = invalid
        space.publish()
        space.refuse()
    space.members['editor']['media_bytes'] = size
    space.members['admin']['media_bytes'] = 0
    space.publish()
    peer = copy(space)
    with space.running(), peer.running():
        admin = space.login('admin')
        clients = [(s, s.login('editor')) for s in (space, peer)]
        space.request('/admin', 401)
        space.request('/admin', 403, clients[0][1])
        save(space, admin, image(0), 507)
        gate = Barrier(2, timeout=5)

        def compete(i):
            gate.wait()
            return save(*clients[i], image(i), (200, 507))

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(compete, range(2)))
        winner, = [i for i, (_, _, status) in enumerate(results) if status == 200]
        saved = results[winner][0]
        assert [r[2] for r in results].count(507) == 1
        # Deduplication never incurs a second charge, even for a different user.
        assert save(space, admin, image(winner))[0] == saved
        assert save(*clients[0], image(winner))[0] == saved
        html, _ = space.request('/admin', 200, admin)
        assert b'Pat &quot;P&quot; Lee' in html and f'{size} / {size} bytes'.encode() in html
        assert b'Jo &amp; Co' in html
        space.members['editor']['media_bytes'] = 2 * size
        space.publish()
        save(*clients[0], image(2), 401)
        editor = space.login('editor')
        assert save(space, editor, image(2))[0] != saved
        space.members['admin']['role'] = 'viewer'
        space.publish()
        space.request('/admin', 401, admin)
    with space.running():
        editor = space.login('editor')
        save(space, editor, image(3), 507)
        assert space.request('/api/media/' + saved['id'], 200, editor)[0] == image(winner)
    with closing(sqlite3.connect(db_path)) as db:
        assert db.execute('SELECT owner,count(*),sum(size) FROM folio_media GROUP BY owner').fetchall() == [('editor', 2, size * 2)]
        assert db.execute('pragma integrity_check').fetchall() == [('ok',)]
    print('Private Folio • two publishers, owner allowance, duplicates, changed limits, admin role and restart passed.')


def browser_flow(browser, space):
    from workspace_access import sign_in
    space.members['admin']['media_bytes'] = 2000
    space.publish()
    with space.running(), browser.new_context(viewport={'width': 320, 'height': 700}) as ctx:
        tab = ctx.new_page()
        tab.set_default_timeout(8000)
        tab.goto(space.origin)
        sign_in(tab, 'admin', space.members['admin']['key'])
        tab.get_by_role('button', name='Open sidebar').click()
        tab.get_by_role('button', name='Workspace settings').click()
        with ctx.expect_page() as opened:
            tab.get_by_role('link', name='Workspace access').click()
        view = opened.value
        expect(view.get_by_role('heading', name='Workspace access')).to_be_visible()
        expect(view.get_by_text('0 / 2000 bytes', exact=True)).to_be_visible()
        expect(view.get_by_text('Pat "P" Lee', exact=True)).to_be_visible()
        for width in (320, 390, 1100):
            view.set_viewport_size({'width': width, 'height': 700})
            assert view.evaluate('document.body.scrollWidth <= innerWidth')


if __name__ == '__main__':
    from workspace_access import main
    main('quota')
