"""Check a generated Folio index against Remix gzip negotiation."""
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import argparse
import gzip
import json
import subprocess

from workspace import generate, instance

ROOT = Path(__file__).resolve().parents[1]
ORACLE = ROOT / 'framework/parity/blood-public-json.mjs'


def check(app):
    cases = json.loads(subprocess.check_output(['node', ORACLE], cwd=ROOT, timeout=30))
    assert len(cases) == 16
    with instance(app) as origin, closing(HTTPConnection(urlsplit(origin).netloc, timeout=15)) as client:
        sizes = {}
        plain = None
        for row in cases:
            method, coding = row['method'], row['coding']
            client.putrequest(method, '/api/pages', skip_accept_encoding=True)
            if coding:
                client.putheader('Accept-Encoding', coding)
            client.endheaders()
            with client.getresponse() as res:
                actual = dict(method=method, coding=coding, status=res.status,
                              encoding=res.getheader('Content-Encoding'), vary=res.getheader('Vary'),
                              range=res.getheader('Accept-Ranges'))
                assert row == actual, (row, actual)
                assert res.getheader('Cache-Control') == 'no-store'
                assert res.getheader('X-Content-Type-Options') == 'nosniff'
                data = res.read()
                if method == 'GET':
                    sizes[coding] = len(data)
                    if res.status == 200:
                        if actual['encoding'] == 'gzip':
                            data = gzip.decompress(data)
                        if plain is None:
                            plain = data
                        assert data == plain and len(data) >= 1024
                    else:
                        assert res.status == 406 and json.loads(data)['error']
                else:
                    assert data == b'' and int(res.getheader('Content-Length')) == sizes[coding]
    assert sizes['gzip'] < sizes['identity'] and json.loads(plain)['pages']
    print('16 public JSON negotiation decisions matched Remix across GET and HEAD.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path, help='Reuse a disposable Folio build')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='public-json-') as tmp:
        check(args.app.resolve() if args.app else generate(Path(tmp).resolve()))
