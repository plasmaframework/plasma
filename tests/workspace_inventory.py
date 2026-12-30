"""Check the read-only retention report against a native workspace and independent SQLite reads."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess

from workspace_access import Workspace
from workspace_quota import image, save
from workspace_store import block, page


def check(app, folder):
    space = Workspace(app, folder)
    path = Path(space.environment['FOLIO_DB'])
    secret = 'Private draft text'
    credentials = [a['key'] for a in space.members.values()]

    def inventory(ok=True, database=path):
        env = {'PATH': '', 'FOLIO_DB': str(database)}
        result = subprocess.run([app / 'bin/app', 'inventory'], cwd=app, env=env, capture_output=True, timeout=12)
        assert result.returncode == (0 if ok else 1), result.stderr
        for value in [secret, *credentials, 'Pat', 'Jo & Co']:
            assert value.encode() not in result.stdout + result.stderr
        if ok:
            return json.loads(result.stdout)
        assert not result.stdout

    inventory(False)
    assert not path.exists()
    with space.running(FOLIO_EMPTY='1'):
        empty = inventory()
        assert empty['pages'] == empty['revisions'] == 0 and not empty['images']
        editor = space.login('editor')
        admin = space.login('admin')
        old, used, spare = [save(space, who, image(i))[0]['id'] for i, who in enumerate([editor, editor, admin])]
        assert save(space, admin, image(0))[0]['id'] == old

        def write(name, revision, **changes):
            data = dict(revision=revision, state=page(secret, **changes))
            space.request('/api/pages/' + name, 200, editor, body=data)

        write('parent', 0, cover=old, blocks=[block('b', 'image', target=old)])
        write('child', 0, parent='parent', blocks=[block('b', 'image', target=used),
                                                  block('c', 'page', target='parent'),
                                                  block('d', 'database', target='absent'),
                                                  block('e', text=secret, href='/p/lost')])
        thread = '/api/pages/child/comments'
        post = dict(body=secret, author='Pat', quote='', block='b', parent='')
        root = space.request(thread, 200, admin, body=dict(revision=0, state=post))[0]
        post['parent'] = root['id']
        space.request(thread, 200, editor, body=dict(revision=0, state=post))
        space.request(thread + '/' + root['id'], 200, admin, body=dict(revision=1, state=dict(resolved=True)))
        write('parent', 1, cover=used, trashed=True, blocks=[block('b', 'image', target='missing')])
        current = inventory()
        assert current['space'] == empty['space']
        assert current['pages'] == 2 and current['revisions'] == 3
        assert current['trashed'] == ['parent'] and current['hidden'] == ['child']
        assert current['unreferenced'] == [spare]
        assert current['owners'] == [dict(owner='admin', bytes=len(image(2))),
                                     dict(owner='editor', bytes=len(image(0)) + len(image(1)))]
        assert [(row['current'], row['history']) for row in sorted(current['images'],
                key=lambda r: [old, used, spare].index(r['id']))] == [(0, 2), (2, 0), (0, 0)]
        assert current['missing_count'] == 3
        assert current['missing_examples'] == [
            dict(page='child', revision=1, kind='database', target='absent'),
            dict(page='child', revision=1, kind='link', target='lost'),
            dict(page='parent', revision=2, kind='image', target='missing')]
        assert current['discussions'] == [dict(page='child', threads=1, resolved=1, replies=1, orphan_replies=0)]
        # An incomplete update must not be included in the snapshot.
        with closing(sqlite3.connect(path)) as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM folio_media WHERE id=?', (used,))
            assert inventory() == current
            db.rollback()
    original = path.read_bytes()
    assert inventory() == current
    assert path.read_bytes() == original
    with closing(sqlite3.connect(path)) as db:
        assert dict(db.execute('SELECT id,content FROM folio_media')) == {
            old: image(0), used: image(1), spare: image(2)}
        db.execute("UPDATE folio_media SET owner='' WHERE id=?", (spare,))
        db.commit()
        assert inventory()['owners'][0] == dict(owner='', bytes=len(image(2)))
        db.execute("UPDATE plasma_revisions SET body='{}' WHERE id='parent' AND revision=1")
        db.commit()
        inventory(False)
    print('Private Folio • history, trash, descendants, links, discussion, byte accounting and invalid inventory passed.')


if __name__ == '__main__':
    from workspace_access import main
    main('inventory')
