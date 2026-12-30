"""Both runtimes write, page, replace and remove files in one private directory."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from itertools import product
import json
import os
from pathlib import Path
import stat
import subprocess
from tempfile import TemporaryDirectory

from differential import compare, generated, native, reference


def case(root, op, key='', text='A & 雪', *, name='file.txt', mime='Text/Plain', time=123.75,
         prefix='', limit=32, cursor=None):
    return dict(dir=str(root), op=op, key=key, text=text, name=name, type=mime, time=time,
                prefix=prefix, limit=limit, cursor=cursor)


def pinned(rows):
    return reference('blood-directory-files.mjs', rows)


def paths(root, key):
    digest = sha256(key.encode()).hexdigest()
    folder = root / digest[:2]
    return folder / (digest + '.dat'), folder / (digest + '.meta.json')


def check(app):
    with TemporaryDirectory(prefix='sidecar-') as folder:
        root = Path(folder) / 'store'
        total = 0

        def paired(rows):
            nonlocal total
            control = pinned(rows)
            current = native(app, rows)
            total += compare(rows, control, current)
            return current

        keys = ['../album/é/🦀\0', 'other', '', 'a/one', 'constructor', '__proto__']
        keys.extend(('a/' if i % 2 else 'b/') + str(i) for i in range(65))
        entries = [case(root, 'put' if i % 3 else 'set', key, ('item' + str(i)) * i,
                        name='../../' + str(i), time=i + 0.125, mime='Text/Custom')
                   for i, key in enumerate(keys)]
        assert paired([case(root, 'get', keys[0]), case(root, 'has', keys[0])]) == [None, False]
        assert 'error' not in pinned(entries[::2])
        assert 'error' not in native(app, entries[1::2])
        reads = [case(root, op, key) for key, op in product(keys, ['get', 'has'])]
        assert 'error' not in paired(reads)
        for row in entries:
            path, meta = paths(root, row['key'])
            assert path.read_bytes() == row['text'].encode()
            expected = dict(key=row['key'], lastModified=row['time'], name=row['name'],
                            size=len(row['text'].encode()), type=row['type'])
            assert meta.read_text() == json.dumps(expected, separators=(',', ':'), ensure_ascii=False)
        first = paired([case(root, 'keys', limit=5)])[0]
        assert len(first['files']) == 5 and first['cursor'] == sha256(first['files'][-1].encode()).hexdigest()
        rows = [case(root, op, prefix=prefix, limit=limit, cursor=cursor)
                for op, prefix, limit, cursor in product(['list', 'keys'], ['', 'a/', 'b/', 'none'],
                                                         [0, 1, 5, 32, 100], [None, first['cursor'], '', 'unknown'])]
        assert 'error' not in paired(rows)
        for start in [False, True]:
            cursor, actual = None, []
            while True:
                query = [case(root, 'keys', prefix='a/', limit=3, cursor=cursor)]
                page, = pinned(query) if start else native(app, query)
                actual.extend(page['files'])
                cursor = page['cursor']
                if cursor is None:
                    break
                assert len(actual) < len(keys) and cursor == sha256(actual[-1].encode()).hexdigest()
                start = not start
            assert sorted(actual) == sorted(k for k in keys if k.startswith('a/'))

        key = keys[0]
        data, meta = paths(root, key)
        before = (data.read_bytes(), meta.read_bytes())
        assert native(app, [case(root, 'cancel', key, 'changed')]) == ['cancelled']
        assert (data.read_bytes(), meta.read_bytes()) == before
        data.chmod(0o640)
        meta.chmod(0o660)
        change = case(root, 'put', key, 'replacement', time=27.75)
        result = subprocess.run([app / 'bin/app', json.dumps([change])], umask=0o077, capture_output=True,
                                cwd=app, timeout=10, check=True)
        assert json.loads(result.stdout) == pinned([case(root, 'get', key)])
        assert [stat.S_IMODE(f.stat().st_mode) for f in (data, meta)] == [0o640, 0o660]
        data.unlink()
        assert paired([case(root, op, key) for op in ('has', 'get')]) == [True, None]
        assert native(app, [change])[0]['size'] == 11
        assert stat.S_IMODE(data.stat().st_mode) == 0o660
        meta.write_text('{')
        assert paired([case(root, op, key, limit=len(keys)) for op in ('has', 'get', 'list')]) == [True, 'error', 'error']
        assert pinned([change]) == native(app, [change])
        other = root.parent / 'other'
        other.write_text('untouched')
        data.unlink()
        data.symlink_to(other)
        assert native(app, [case(root, op, key) for op in ('set', 'get', 'remove')]) == ['error'] * 3
        assert data.is_symlink() and other.read_text() == 'untouched'
        data.unlink()
        assert 'error' not in native(app, [change])
        with ThreadPoolExecutor(max_workers=4) as pool:
            batch = [case(root, 'put', 'parallel/' + str(i), 'message' * (200 + i)) for i in range(16)]
            results = list(pool.map(lambda r: native(app, [r])[0], batch))
            assert results == pinned([r | dict(op='get') for r in batch])
        assert not [p for p in root.rglob('*') if p.is_file() and not p.name.endswith(('.dat', '.meta.json'))]
        for rows in (entries[::2], entries[1::2]):
            changes = [item | dict(op='remove') for item in rows]
            writer = pinned if rows[0] is entries[1] else lambda group: native(app, group)
            assert all(result is True for result in writer(changes))
        assert paired(reads) == [None, False] * len(keys)
        assert paired([case(root, 'remove', key)]) == [True]
        assert all(any(folder.iterdir()) for folder in root.iterdir())
        for item in batch:
            assert native(app, [item | dict(op='remove')]) == [True]
        assert not list(root.iterdir())
        print(total, 'paired filesystem calls, 71 shared records, both cursor directions and 16 concurrent writers')

        file = root.parent / 'receipt.txt'
        for size in (0, 1, 37, 5000, 3):
            file.write_text('previous' * 200)
            old = file.stat().st_ino
            text = '新' * size
            assert paired([case(file, 'path', text=text)]) == [True]
            assert file.stat().st_ino == old and file.read_text() == text
            ns = 1700000123123456789
            os.utime(file, ns=(ns, ns))
            assert paired([case(file, 'open')])[0]['size'] == len(text.encode())
        file.unlink()
        file.symlink_to(other)
        assert native(app, [case(file, 'open'), case(file, 'path')]) == ['error', 'error']
        assert other.read_text() == 'untouched'
        file.unlink()
        assert paired([case(file, 'open'), case(root, 'open')]) == ['error', 'error']
        print(total, 'paired calls including in-place truncation, fractional mtime and missing paths')


if __name__ == '__main__':
    with generated('directory_files', ['runtime/directory_files.blood', 'runtime/storage_modes.blood'],
                   native_directory=True) as app:
        check(app)
