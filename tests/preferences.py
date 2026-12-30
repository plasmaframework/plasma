"""Compare weighted choices and the Vary field with the four locked Remix classes."""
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
from typed_values import same_json

ORACLE = ROOT / 'framework/parity/blood-preferences.mjs'
CLI = ROOT / 'bin/plasma'
PATHS = {'Accept': '/media', 'Accept-Language': '/language', 'Accept-Encoding': '/coding'}
VARY = [[], ['User-Agent'], ['ACCEPT, Accept-Encoding'], ['*'],
        ['Cookie', 'cookie, User-Agent'], ['Origin, *', 'Accept-Language'], ['Origin, ,origin']]


def fixtures():
    groups = [
        ('Accept', ['application/json', 'text/html', 'IMAGE/WebP', 'text/plain', 'application/ld+json'], [
            [], [''], ['*/*'], ['*/*;q=0'], ['text/*, application/*'], ['text/*;q=0.25, */*;q=0.5'],
            ['text/html;q=0, */*'], ['application/json;q=0.123', 'text/plain;q=0.124'],
            ['text/html, application/json'], ['text/*;q=0.1, text/html;level=2;q=0.8'],
            ['APPLICATION/JSON; charset=utf-8; q=0.99, text/plain'],
            ['text/html;q=0', 'TEXT/HTML;q=0.123'], ['image/*;q=1.000, */*;q=0.001'],
            ['audio/wav'], [', , , text/plain,,,'], ['application/ld+json;v="a,b;c";q=0.321'],
            ['text/html;q=0.4;q=0.8,text/plain;q=0.5'], ['*/json;q=0.6,application/*;q=0.5'],
        ]),
        ('Accept-Language', ['en-AU', 'fr-CA', 'EN', 'zh-Hant-TW', 'es-419'], [
            [], [''], ['*'], ['*;q=0'], ['en'], ['en-AU'], ['fr-CA, EN-us'],
            ['fr;q=0.3, *;q=0.4'], ['EN-AU;q=0.0, en;q=0.9'],
            ['zh-Hant;q=0.1,zh;q=0.8,*;q=0'], ['zh-Hans'], ['en-US;q=0.2, en-GB;q=0.4'],
            ['EN-US;q=0.4, en-GB;q=0.2, fr-CA;q=0.4'], ['en-us, en;q=0, *;q=0.2'],
            ['es-419-variant'], ['ES-419;q=0.001', 'fr-CA;q=0.000'], ['de,ar,pt-BR'],
            ['en;q=0.1,fr;q=0.8', 'EN;q=1.'],
        ]),
        ('Accept-Encoding', ['gzip', 'identity', 'Br', 'zstd'], [
            [], [''], ['*'], ['*;q=0'], ['gzip'], ['gzip, br'], ['GZIP;q=0.100, BR;q=0.101'],
            ['gzip;q=0.1, identity;q=1'], ['zstd;q=0.1, *;q=0.8'], ['br;q=0.5, identity;q=0.5'],
            ['compress'], ['identity;q=0, *;q=1'], ['*;q=0,gzip;q=0.001'],
            ['gzip;q=0', 'GZIP;q=0.2'], ['identity;q=0, gzip;q=0, br;q=0'],
            ['gzip;q=1.000,br;q=0.'], ['deflate, zstd;q=0.123, *;q=0.01'],
            ['gzip;q=0.5;q=0, br;q=0.4'],
        ]),
    ]
    rows = []
    for name, offer, examples in groups:
        assert len(examples) == 18
        for i, lines in enumerate(examples):
            rows.append(dict(name=name, lines=lines, offer=offer, vary=VARY[i % len(VARY)]))
        for values in ([], offer[::-1], [offer[0].upper(), offer[0]], ['*/*' if name=='Accept' else '*']):
            rows.append(dict(name=name, lines=[offer[0] + ';q=0.1, ' + offer[1]], offer=values, vary=[name.lower()]))
    assert len(rows) == 66
    return rows


def combinations():
    # Duplicate ranges, zero exclusions, quality ties, partial matches,
    # competing wildcard ranges and first-offer ordering on repeated fields.
    weights = [('1','0'), ('0','1'), ('0.5','0.5'), ('0.001','0.999'), ('0.25','0.125')]
    groups = [
        ('Accept', ['text/html','application/json','text/*','*/json','*/*'],
         ['text/HTML','text/plain','application/json','application/xml','*/*']),
        ('Accept-Language', ['en','en-GB','en-AU','fr','*'],
         ['en-AU','en','fr-CA','es-419','*']),
        ('Accept-Encoding', ['br','gzip','identity','deflate','*'],
         ['identity','GZIP','br','zstd','*']),
    ]
    for name, ranges, choices in groups:
        for left in ranges:
            for right in ranges:
                for i, (a,b) in enumerate(weights):
                    lines = [left+';q='+a, right.upper()+';q='+b]
                    yield dict(name=name, lines=lines, offer=choices[i:] + choices[:i], vary=VARY[i])


def oracle(rows):
    data = subprocess.check_output(['node', ORACLE], input=json.dumps(rows), text=True, timeout=30)
    result = json.loads(data)
    assert len(result) == len(rows)
    return result


def request(conn, name, lines, offer, vary, path=None, invalid_vary=False):
    conn.putrequest('GET', path or PATHS[name], skip_accept_encoding=True)
    for key, values in ((name,lines), ('X-Example-Offer',offer), ('X-Example-Vary',vary)):
        for value in values:
            conn.putheader(key,value)
    conn.endheaders()
    with conn.getresponse() as response:
        data = response.read()
        header = response.headers.get_all('Vary', [])
        assert len(header) <= 1
        if invalid_vary:
            # The fixture deliberately maps an unmergeable response field to 500.
            assert response.status == 500 and data == b'Vary' and not header
            return None
        if path:
            return response.status, data, header, response.getheader('Content-Language')
        if response.status == 400:
            assert not header and data == b'Malformed preferences'
            return None
        assert response.status == 200 and len(header) == 1, (response.status,data)
        assert response.headers.get_content_type() == 'application/json'
        return dict(json.loads(data), vary=header[0])


def run(app):
    rows = fixtures() + list(combinations())
    assert len(rows) == 441
    answers = oracle(rows)
    comma, = [i for i,row in enumerate(rows) if row['lines'] == ['application/ld+json;v="a,b;c";q=0.321']]
    assert answers[comma]['weights'] == [0,0,0,0,1000]
    # The pinned parser splits at the quoted comma. Preserve the complete
    # parameter and the following weight on the Plasma side.
    quoted = dict(answers[comma],weights=[0,0,0,0,321])
    assert all(set(row) == {'preferred','accepts','weights','vary'} for row in answers)
    assert any(row['preferred'] == '' for row in answers)
    assert any(0 in row['weights'] and True in row['accepts'] for row in answers)
    # These values pass through Number() or are ignored by the reference.
    # The native parser accepts only decimal HTTP quality values.
    differences = [dict(name='Accept-Encoding',lines=['gzip;' + part],offer=['gzip'],vary=[])
                   for part in ('q=1.1','q=0.0001','q=.5','q=2','q=0x1','q="0.5"','Q=0')]
    repeat = [dict(name='Accept-Encoding',lines=['gzip;' + part],offer=['gzip'],vary=[])
              for part in ('q=0.5;q=oops','q=oops;q=0.5')]
    first, invalid = oracle(repeat)
    assert same_json(first, dict(weights=[500], accepts=[True], preferred='gzip', vary='Accept-Encoding'))
    assert same_json(invalid, dict(weights=[None], accepts=[False], preferred='', vary='Accept-Encoding'))
    # The reference accepts arbitrary strings as Vary names. The Plasma API
    # requires a token even when the wildcard takes precedence in the output.
    bad_vary = [dict(repeat[0], vary=[value]) for value in ('*, Bad Name', 'Bad Name, *', 'Bad Name')]
    assert [r['vary'] for r in oracle(bad_vary)] == ['*', '*', 'Bad Name, Accept-Encoding']
    unusual = oracle(differences)
    assert [r['preferred'] for r in unusual] == ['gzip'] * 7, unusual
    for args in (['serial'], []):
        with serve(app, app/'bin/app', args=args, name='Negotiation', check_exit=True) as origin, closing(
                HTTPConnection(urlsplit(origin).netloc, timeout=10)) as conn:
            for i,(case, expected) in enumerate(zip(rows,answers,strict=True)):
                if i == comma:
                    expected = quoted
                got = request(conn, **case)
                assert json.dumps(got, sort_keys=True) == json.dumps(expected, sort_keys=True), (case,expected,got)
            for case in bad_vary:
                assert request(conn, **case, invalid_vary=True) is None
            assert same_json(request(conn, **repeat[0]), first)
            assert request(conn, **repeat[1]) is None
            for i, case in enumerate(differences):
                native = request(conn, **case)
                if i < 6:
                    assert native is None, case
                else:
                    assert same_json(native, dict(weights=[0],accepts=[False],preferred='',vary='Accept-Encoding'))
            for key, value in [('Accept', 'html'), ('Accept','text/html;note="no end'),
                               ('Accept-Encoding', 'gzip;q'),('Accept-Language','x--au'),
                               ('Accept-Encoding', 'gzip;q=oops'),('Accept', '*/*,'*128+'text/html')]:
                assert request(conn,key,[value],[],[]) is None
            for header, status, body, lang in [
                    ('en',200,b'Hello','en-AU'), ('fr, en;q=0.5',200,b'Bonjour','fr'),
                    ('*',200,b'Hello','en-AU'), ('xx',406,b'No translation',None),
                    ('fr;q=0,*;q=0',406,b'No translation',None)]:
                assert request(conn,'Accept-Language',[header],[],[],'/example') == (
                    status,body,['Accept-Language'],lang)
    print('441 weighted preference cases matched four Remix header classes on both servers.')
    print('Also checked nine parameter and three malformed Vary differences, six invalid inputs and five example requests per server.')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable comparisons')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path)
    options = parser.parse_args()
    if options.app:
        run(options.app.resolve())
    else:
        with temporary_project('plasma-preferences-') as tmp:
            app = Path(tmp) / 'prefs'
            subprocess.run([CLI,'new',app], cwd=tmp, check=True, timeout=120)
            src = (ROOT/'tests/preferences.blood.in').read_text()
            snippet, = re.findall(r'```blood\n(.*?)\n```', (ROOT/'PREFERENCES.md').read_text(), re.S)
            assert ' '.join(snippet.split()) in ' '.join(src.split())
            (app / 'app/main.blood').write_text(src)
            subprocess.run([CLI,'build'], cwd=app, check=True, timeout=600)
            run(app)
