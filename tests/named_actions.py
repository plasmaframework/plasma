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
        if row['path'] == '/%ZZ':
            # Fetch accepts this URL. Blood's wire parser stops it before dispatch.
            assert expected == {
                'status': 404,
                'location': None,
                'trace': None,
                'allow': None,
                'output': 'Missing /%ZZ',
            }
            assert actual == {
                'status': 400,
                'location': None,
                'trace': None,
                'allow': None,
                'output': 'Bad Request\n',
            }
        else:
            assert actual == expected, (row, actual)


def compare(tmp):
    rows = json.loads(subprocess.check_output(['node', ROOT / 'framework/parity/blood-form-actions.mjs'], cwd=ROOT))
    assert len(rows) == 24 and sum(row['fallback'] for row in rows) == 6
    assert sum(row['path'] == '/%ZZ' for row in rows) == 1
    cli = ROOT / 'bin/plasma'
    app = tmp / 'forms'
    subprocess.run([cli, 'new', app.name], cwd=tmp, check=True)
    shutil.copyfile(ROOT / 'tests/named_actions.blood.in', app / 'app/main.blood')
    subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
    for fallback in (False, True):
        flags = ('--fallback',) if fallback else ()
        with serve(app, app / 'bin/app', name='Actions', clean_path=True, args=flags) as origin:
            for row in rows:
                if row['fallback'] == fallback:
                    replay(origin, row)
    print('Matched 23 Remix 3.5.0 requests and verified the malformed URL transport difference.')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='plasma-forms-') as folder:
        compare(Path(folder))
