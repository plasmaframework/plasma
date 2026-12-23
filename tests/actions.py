"""Compare a generated Plasma app with actual Remix 3.5 form submissions."""

import json
import shutil
import subprocess
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import serve

ROOT = Path(__file__).resolve().parents[1]


def replay(origin, row):
    with closing(HTTPConnection(urlsplit(origin).netloc, timeout=10)) as client:
        client.request(row['method'], row['path'], row.get('body'), row['headers'])
        result = client.getresponse()
        data = result.read().decode()
        output = (
            json.loads(data) if 'application/json' in result.getheader('Content-Type', '') else data
        )
        actual = {
            'status': result.status,
            'location': result.getheader('Location'),
            'trace': result.getheader('X-Trace'),
            'allow': result.getheader('Allow'),
            'output': output,
        }
        expected = {key: row[key] for key in actual}
        assert actual == expected, (row, actual)


def compare(tmp):
    rows = json.loads(subprocess.check_output(['node', 'framework/parity/actions.mjs'], cwd=ROOT))
    assert len(rows) == 18
    cli = ROOT / 'bin/plasma'
    app = tmp / 'forms'
    subprocess.run([cli, 'new', app.name], cwd=tmp, check=True)
    shutil.copyfile(ROOT / 'tests/actions.blood.in', app / 'app/main.blood')
    subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
    with serve(app, app / 'bin/app', name='Actions', clean_path=True) as origin:
        for row in rows:
            replay(origin, row)
    print(f'Matched {len(rows)} Remix 3.5.0 form, routing and middleware cases over HTTP.')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='plasma-forms-') as folder:
        compare(Path(folder))
