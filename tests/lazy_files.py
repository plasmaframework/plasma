"""Compare native file reads, clipping and in-memory pagination with Remix."""
from itertools import product
import os
import select
import subprocess

from differential import compare, generated, native, reference


def cases():
    endpoints = (-200, -18, -17, -11, -4, -1, 0, 1, 3, 4, 8, 13, 14, 17, 18, 19, 100)
    inner = ((0, 100), (1, -1), (0, 3), (-10, 17), (-3, -1), (9, 2))
    for i, (start, end, (first, last)) in enumerate(product(endpoints, endpoints, inner)):
        yield dict(kind='clip', start=start, end=end, inner=first, stop=last, offset=i % 7, limit=i % 9)
    keys = ('', 'miss', 'k/one', 'a', '日本', 'k/two', 'z')
    matrix = product(('', 'k/', 'K', '日', 'x'), (0, 1, 2, 3, 8, 20), (None, *keys), keys)
    for i, (prefix, limit, cursor, key) in enumerate(matrix):
        yield dict(kind='memory', key=key, prefix=prefix, cursor=cursor, limit=limit,
                   deleted=keys[(i // 5) % len(keys)], restore=i % 2 == 0)
    for path in ('sample.txt', 'clip.mp4', 'EMPTY', 'picture.PNG', 'absent', 'runtime'):
        for start, end in ((0, 0), (0, 10), (-12, -4), (-300, 300), (65_530, 65_542), (0, 240_000)):
            yield dict(kind='disk', key='cover', path=path, start=start, end=end)


def replace_during_write(app):
    if not hasattr(os, 'mkfifo'):
        return
    original = bytes(range(256)) * 8192
    (app / 'source').write_bytes(original)
    (app / 'replacement').write_bytes(b'b' * len(original))
    pipe = app / 'pipe'
    os.mkfifo(pipe, 0o600)
    with os.fdopen(os.open(pipe, os.O_RDONLY | os.O_NONBLOCK), 'rb', buffering=0) as reader:
        proc = subprocess.Popen([app / 'bin/app', 'pipe'], cwd=app, env=dict(os.environ, PATH=''))
        try:
            assert select.select([reader], [], [], 10)[0]
            data = bytearray(reader.read(1))
            assert len(data) == 1 and proc.poll() is None
            (app / 'replacement').replace(app / 'source')
            while select.select([reader], [], [], 10)[0]:
                chunk = reader.read(65536)
                if not chunk:
                    break
                data.extend(chunk)
            assert proc.wait(timeout=5) == 0 and data == original
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)
    print('The two MiB copy kept its original descriptor through a source replacement')


def main():
    with generated('lazy_files', ['runtime/lazy_file.blood', 'runtime/memory_files.blood']) as app:
        for path, data in [('sample.txt', b'\xef\xbb\xbfAn album'), ('clip.mp4', bytes(range(256)) * 620),
                           ('EMPTY', b''), ('picture.PNG', bytes(range(256)) * 5)]:
            (app / path).write_bytes(data)
        replace_during_write(app)
        rows = list(cases())
        result = reference('blood-lazy-files.mjs', dict(rows=rows, dir=str(app)))
        observed = native(app, rows)
        assert result[5]['bytes'] == '' and result[0]['size'] == 0
        assert any(r and len(r.get('bytes') or '') > 262144 for r in result)
        assert sum(r is None for r in result) == 12
        assert (app / 'result.bin').read_bytes() == (app / 'expected.bin').read_bytes()
        assert (app / 'result.bin').stat().st_mode & 0o777 == 0o600
        print(compare(rows, result, observed), 'native slices, store pages and filesystem outcomes matched')


if __name__ == '__main__':
    main()
