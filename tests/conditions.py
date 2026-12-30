"""Check the public conditional response API against Remix's locked entity-tag classes."""
import argparse
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit

from fixture_cache import temporary_project
from server import ROOT, serve

ORACLE = ROOT / 'framework/parity/blood-conditions.mjs'
CLI = ROOT / 'bin/plasma'
STRONG = '"edition-3"'
WEAK = 'W/' + STRONG
ETAGS = {'/edition': STRONG, '/weak': WEAK, '/revision': '"v/1.12-a"', '/comma': '"current,three"'}
DATE = 'Thu, 01 Jan 1970 00:00:01 GMT'
OLDER = 'Thu, 01 Jan 1970 00:00:00 GMT'
NEWER = 'Thu, 01 Jan 1970 00:00:02 GMT'


def fixtures():
    for method in ('GET','HEAD','PUT','DELETE'):
        for tag in (STRONG, WEAK, ETAGS['/revision']):
            strong = tag.removeprefix('W/')
            weak = 'W/' + strong
            for headers in [
                    [], [('If-Match', strong)], [('If-Match', weak)], [('If-Match','*')],
                    [('If-Match','"older", '+strong)], [('If-Match','"older"'),('if-match',strong)],
                    [('If-Match','"absent"')], [('If-Match','*'),('If-None-Match',weak)],
                    [('If-Match',strong), ('If-None-Match','"different"')],
                    [('If-Match','"absent"'), ('If-None-Match','*')],
                    [('If-None-Match','*')], [('If-None-Match', strong)], [('If-None-Match', weak)],
                    [('If-None-Match','"older", '+weak)],
                    [('if-none-match','"older"'), ('If-None-Match', strong)],
                    [('If-None-Match', strong.upper())], [('If-None-Match','""')],
                    [('If-Match',strong),('If-None-Match',strong)]]:
                yield dict(method=method, tag=tag, headers=headers)


def oracle(rows):
    out = json.loads(subprocess.check_output(['node', ORACLE], input=json.dumps(rows).encode(), timeout=20))
    assert len(out) == len(rows)
    for item in out:
        assert type(item['matches']) is bool and type(item['cached']) is bool
        assert type(item['status']) is int and item['status'] in (200,304,412)
    return [item['status'] for item in out]


def list_edges():
    # Each pair gives GET status for If-Match then If-None-Match.
    # Preserve repeated lines on the wire and let Fetch combine them.
    probes = [
        ([''], (200, 200), (412, 200)),
        (['*', '*'], (200, 304), (412, 200)),
        (['*', ''], (200, 304), (412, 200)),
        (['*', STRONG], (200, 304), (412, 200)),
        ([STRONG, 'old'], (200, 304), (412, 200)),
        ([STRONG + ','], (200, 304), (200, 304)),
        ([', ' + STRONG], (200, 304), (200, 304)),
        (['"*"'], (412, 200), (412, 200)),
    ]
    rows = []
    for lines, remix, native in probes:
        for i, name in enumerate(('If-Match','If-None-Match')):
            rows.append(([(name, value) for value in lines], remix[i], native[i]))
    assert oracle([dict(method='GET', tag=STRONG, headers=h) for h, _, _ in rows]) == [r for _, r, _ in rows]
    assert len(rows) == 16 and sum(r != p for _, r, p in rows) == 9
    return rows


def exchange(conn, method, path, headers, status):
    conn.putrequest(method, path)
    for name, value in headers:
        conn.putheader(name,value)
    if method in ('PUT', 'DELETE'):
        conn.putheader('Content-Length','0')
    conn.endheaders()
    with conn.getresponse() as response:
        raw = response.read()
        assert response.status == status, (method,path,headers,response.status,status,raw)
        assert response.headers.get_all('ETag') == [ETAGS[path]]
        assert response.headers.get_all('Last-Modified') == [DATE]
        assert response.headers.get_all('Cache-Control') == ['no-store']
        assert response.getheader('X-Rendered') == ('yes' if status == 200 else None)
        assert raw == (b'Current edition' if status == 200 and method != 'HEAD' else b''), raw


def run(app):
    cases = list(fixtures())
    answers = oracle(cases)
    edges = list_edges()
    assert len(cases) == 216 and all(x in answers for x in (200,304,412))
    differences = [
        ('If-Match', 'edition-3', 200, 412),
        ('If-None-Match', 'edition-3', 304, 200),
        ('If-Match', '*, "absent"', 200, 412),
        ('If-None-Match', '*, "absent"', 304, 200),
    ]
    assert oracle([dict(method='GET',tag=STRONG,headers=[(name, value)])
                   for name, value, _, _ in differences]) == [r for _, _, r, _ in differences]
    comma = ETAGS['/comma']
    quoted = [('If-None-Match', 304), ('If-Match', 200)]
    assert oracle([dict(method='GET',tag=comma,headers=[(name,comma)])
                   for name,_ in quoted]) == [200,412]
    dates = [
        ('GET', [('If-Modified-Since', DATE)],304),
        ('GET', [('If-Modified-Since', OLDER)],200),
        ('GET', [('If-Modified-Since', NEWER)],304),
        ('HEAD', [('If-Modified-Since', NEWER)],304),
        ('GET', [('If-Modified-Since', 'later')],200),
        ('GET', [('If-Modified-Since', DATE), ('If-Modified-Since', DATE)],200),
        ('GET', [('If-None-Match', '"old"'), ('If-Modified-Since', NEWER)],200),
        ('GET', [('If-Match', '"old"'), ('If-Modified-Since', NEWER)],412),
        ('PUT', [('If-Modified-Since', NEWER)],200),
        ('DELETE', [('If-Unmodified-Since', OLDER)],412),
        ('GET', [('If-Unmodified-Since', DATE)],200),
        ('PUT', [('If-Match', STRONG), ('If-Unmodified-Since', OLDER)],200),
        ('GET', [('If-Unmodified-Since', OLDER), ('If-None-Match', STRONG)],412),
    ]
    for args in (['serial'], []):
        with serve(app, app/'bin/app', args=args, name='Conditions', check_exit=True) as origin, closing(
                HTTPConnection(urlsplit(origin).netloc, timeout=10)) as conn:
            for case, status in zip(cases, answers, strict=True):
                path, = [url for url,tag in ETAGS.items() if tag == case['tag']]
                exchange(conn, case['method'], path, case['headers'], status)
            for headers, _, status in edges:
                exchange(conn, 'GET', '/edition', headers, status)
            for name, value, _, status in differences:
                exchange(conn, 'GET', '/edition', [(name,value)], status)
            for name, status in quoted:
                exchange(conn, 'GET', '/comma', [(name, comma)], status)
            for method, headers, status in dates:
                exchange(conn, method, '/edition', headers, status)
    print('Checked 216 existing-resource conditions per server, including', answers.count(304),
          'cache hits and', answers.count(412), 'refusals. Six differences and 13 date checks per server.')
    print('Also checked 16 list boundaries per server, with seven matches and nine differences.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path)
    options = parser.parse_args()
    if options.app:
        run(options.app.resolve())
    else:
        with temporary_project('plasma-conditions-') as tmp:
            app = Path(tmp) / 'conditions'
            subprocess.run([CLI,'new',app], cwd=tmp, check=True, timeout=120)
            src = (ROOT/'tests/conditions.blood.in').read_text()
            snippet, = re.findall(r'```blood\n(.*?)\n```', (ROOT/'CONDITIONS.md').read_text(), re.S)
            assert ' '.join(snippet.split()) in ' '.join(src.split())
            (app / 'app/main.blood').write_text(src)
            subprocess.run([CLI,'build'], cwd=app, check=True, timeout=600)
            run(app)
