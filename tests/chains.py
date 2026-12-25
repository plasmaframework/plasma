"""Compare the same action requests in Remix, Router.fetch and a native worker."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import serve

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-actions.mjs'


def request(origin, method, path, media, body):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=10)) as client:
        headers = {'Content-Type': media} if body else {}
        client.request(method, path, body.encode() if body else None, headers)
        res = client.getresponse()
        return dict(status=res.status, body=res.read().decode(), trace=res.getheader('X-Trace', ''),
                    location=res.getheader('Location', ''), allow=res.getheader('Allow', ''))


def compare(app, binary):
    cases = json.loads(subprocess.check_output(['node', ORACLE], timeout=20))
    assert len(cases) == 21
    pairs = [(case.pop('input'), case) for case in cases]
    for args, expected in pairs:
        actual = json.loads(subprocess.check_output([binary, *args], cwd=app, timeout=10))
        assert expected == actual, (args, expected, actual)
    with serve(app, binary, clean_path=True, name='Actions', check_exit=True) as origin:
        with ThreadPoolExecutor(max_workers=6) as pool:
            jobs = [(args, expected, pool.submit(request, origin, *args)) for args, expected in pairs]
            for args, expected, job in jobs:
                actual = job.result()
                assert expected == actual, (args, expected, actual)
    print(f'{len(cases)} Remix action and middleware cases matched through Router.fetch and concurrent HTTP')


def check(root):
    app = root / 'probe'
    subprocess.run([CLI, 'new', app], cwd=root, check=True)
    main = app / 'app/main.blood'
    shutil.copyfile(ROOT / 'tests/chains.blood.in', main)
    subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
    compare(app, app / 'bin/app')
    # Reject a value whose type disagrees with the key at compile time.
    original = main.read_text()
    assert original.count('req.put(trace(),') == 1
    main.write_text(original.replace('req.put(trace(), "$current/$mark")', 'req.put(trace(), 123u64)'))
    bad = subprocess.run(['blood', 'check'], cwd=app, capture_output=True, text=True, timeout=180)
    output = bad.stdout + bad.stderr
    assert bad.returncode and 'type_mismatch' in output and 'req.put' in output, output
    print('The compiler rejected writing u64 through a string key')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-actions-') as tmp:
        check(Path(tmp).resolve())
