"""Replay JSON comparisons against a generated CLI app with all three native adapters."""
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from typed_values import same_json
from server import ROOT, serve

CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-json-actions.mjs'
JSON = 'application/json'


def post(origin, method, path, media, data, extra=()):
    with closing(HTTPConnection(urlsplit(origin).netloc, timeout=15)) as conn:
        conn.putrequest(method, path, skip_accept_encoding=True)
        if media is not None:
            conn.putheader('Content-Type', media)
        for key, value in extra:
            conn.putheader(key, value)
        conn.putheader('Content-Length', len(data))
        conn.endheaders(data)
        with conn.getresponse() as response:
            assert response.getheader('Content-Type') == JSON, (path, response.status, response.getheaders())
            assert response.getheader('Cache-Control') == 'no-store'
            if response.status == 405:
                assert response.getheader('Allow') == 'POST'
            return response.status, json.loads(response.read())


def memory(app, binary):
    def submit(method, path, media, data):
        output = subprocess.check_output([binary, method, path, media, data.hex()], cwd=app, timeout=15)
        reply = json.loads(output)
        assert reply['media'] == JSON and reply['cache'] == 'no-store'
        return reply['status'], json.loads(reply['body'])
    return submit


def problem(data):
    assert isinstance(data, dict) and isinstance(data.get('error'), str) and data['error'].strip(), data


def compare(submit, cases):
    for row in cases:
        status, data = submit(row['method'], '/json', row['type'], bytes.fromhex(row['body']))
        assert status == row.get('plasmaStatus', row['status']), (row, status, data)
        if 'plasmaStatus' in row:
            problem(data)
            assert row['status'] == 200 and status != row['status'], row
        else:
            assert same_json(data, row['value']), (row, data)
    note = '{"title":"Page 📖","done":false}'
    for revision, expected in [('0', 200), ('9007199254740991', 200), ('9007199254740992', 400),
                               ('null', 400), ('1.0', 400), ('1e0', 400), ('-1', 400),
                               ('1,"revi\\u0073ion":2', 400)]:
        body = ('{"revision":' + revision + ',"state":' + note + '}').encode()
        status, data = submit('POST', '/notes', JSON, body)
        assert status == expected, (revision, data)
        if status == 200:
            assert same_json(data, json.loads(body)), data
        else:
            problem(data)


def check_action(origin):
    def send(data, expected, headers=(), media=JSON, method='POST', path='/notes'):
        status, body = post(origin, method, path, media, data, headers)
        assert status == expected, (path, method, headers, status, body)
        if status == 200:
            assert same_json(body, json.loads(data)), body
        else:
            problem(body)

    note = b'{"revision":7,"state":{"title":"draft","done":true}}'
    send(note, 200, [('Origin', origin), ('Sec-Fetch-Site', 'same-origin')])
    send(note, 200, [('Content-Encoding', 'identity')])
    send(note, 405, method='PUT')
    send(note, 403, [('Origin', 'http://other.test')])
    send(note, 403, [('Sec-Fetch-Site', 'same-site')])
    send(note, 403, [('Sec-Fetch-Site', 'cross-site')])
    send(note, 400, [('Origin', origin), ('Origin', origin)])
    send(note, 400, [('Content-Type', JSON)])
    send(note, 400, [('Origin', b'\xff')])
    send(note, 400, [('Content-Type', b'\xff')])
    send(note, 400, [('Content-Encoding', 'identity'), ('Content-Encoding', 'identity')])
    send(note, 415, [('Content-Encoding', 'gzip')])
    send(note, 415, media=None)
    send(note, 415, media='text/plain')
    send(note.replace(b'"done":true', b'"done":"true"'), 400)
    send(note.replace(b'"done":true', b'"done":true,"extra":0'), 400)
    send(note[:-1] + b',"state":{}}', 400)
    for path, limit in [('/json', 8192), ('/notes', 32768)]:
        exact = note.replace(b'draft', b'draft' + b'x' * (limit - len(note)))
        send(exact, 200, path=path)
        send(exact + b' ', 413, path=path)


def check(app, binary):
    cases = json.loads(subprocess.check_output(['node', ORACLE], cwd=ROOT, timeout=30))
    assert len(cases) == 18 and sum('plasmaStatus' in row for row in cases) == 3
    assert sum(row['status'] == 200 and 'plasmaStatus' not in row for row in cases) == 8
    assert sum(row['status'] == 400 for row in cases) == 7
    compare(memory(app, binary), cases)
    for flags in ((), ('--workers',)):
        with serve(app, binary, clean_path=True, name='Notes', args=flags, check_exit=True) as origin:
            compare(lambda *args: post(origin, *args), cases)
            check_action(origin)
    print('Remix 3.5.0 JSON • 15 matching decoded results, 3 stricter Plasma responses and 8 typed writes '
          'across Router.fetch and both HTTP adapters. Additional wire checks passed.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable assertions for the JSON comparisons')
    with TemporaryDirectory(prefix='plasma-json-') as folder:
        app = Path(folder).resolve() / 'notes'
        subprocess.run([CLI, 'new', app.name], cwd=app.parent, check=True)
        shutil.copyfile(ROOT / 'tests/json_actions.blood.in', app / 'app/main.blood')
        subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
