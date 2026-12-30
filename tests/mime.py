"""Exercise every MIME mapping, registration order and type metadata."""
import json
from pathlib import Path
import subprocess
import sys

from differential import compare, generated, native, reference

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import mime_catalogue


def stage(names=(), types=(), definitions=()):
    return dict(names=list(names), types=list(types), definitions=list(definitions))


def groups():
    data = json.loads(mime_catalogue.SOURCE.read_text())
    extensions = list(data['extensions'])
    assert len(extensions) == 1239 and len(data['compressible']) == 41
    extra = ['', '.🟠', 'constructor', '__proto__', 'a.b.???', 'a.js?cache=1', 'folder/html',
             'toString', 'x.', 'a.html#top', '\x85xml', '\ufeff.xml\u2002', '.tar.gz', '.']
    yield [stage(names=extensions + extra)]
    yield [stage(names=['  /Web/Document.' + name.upper() + '\t' for name in extensions + extra])]
    types = sorted(set(data['extensions'].values()) | set(data['compressible']) | {
        'text/xml', '', ' text/plain ', 'x/r+Text', 'APPLICATION/JSON', 'application/example+json',
        'application/r+xml', 'text/csv; Charset=ascii', 'text/charset-example', 'unknown',
        'text/x; charset=latin1', 'text/html ', ' X/Y+JSON; lang=de', '__proto__', 'constructor',
    })
    for template in (str, str.upper, '{} ; q=1'.format):
        yield [stage(types=map(template, types))]
    names = ['zip', 'tar.zip', '.ZIP', 'tar.ZIP ', 'BOOK.TAR.ZIP', 'data/book.tar.zip',
             r'data\book.tar.zip', 'folder/zip', 'folder/zip.', '.demo.index', 'a..index', 'a.index',
             'key', 'foo', '.foo', 'constructor', 'file.constructor', 'tar.x', 'file.', '..', '', 'thing',
             '👍.☁', 'C:\\test\\a.b.tar.zip', 'book.' + 'x.' * 1600 + 'tar.zip', 'K', 'K', 'Key', 'x.']
    types = ['text/xml', 'text/demo', 'text/demo; param=1', 'application/arc+json', 'x/short',
             'x/long', 'X/short', 'x/short ; q=0.5', '', 'application/json']
    yield [stage(names, types, [dict(extensions=ext, mime=mime, coding=coding, charset=cs)])
           for ext, mime, coding, cs in [
               ([' .ZIP '], 'x/short', True, None), (['tar.ZIP', '.demo.index'], 'x/long', None, 'utf-16'),
               (['data/book.tar.zip', 'key'], 'text/demo', False, None), (['book.tar.zip'], 'text/xml', None, 'UTF-8'),
               (['constructor', '.index'], 'application/arc+json', False, ''), (['tar.zip'], 'x/short', None, None),
               (['zip'], 'x/short', False, None), (['..foo', '☁'], '', True, ''), (['', 'k'], 'x/long', True, None),
               ([], 'application/json', False, 'custom'), (['.foo'], 'text/demo', None, 'utf-16')]]


def negative(app):
    # Unsupported extension types fail before a native app can run.
    probe = app / 'app/invalid.blood'
    for body in ('let _ = plasma.MimeTypes.new().detect(false)',
                 'let _ = plasma.MimeDefinition { extensions: [false], mime_type: "x/no" }'):
        probe.write_text('namespace app\npub fn invalid() { ' + body + ' }\n')
        try:
            run = subprocess.run(['blood', 'check', '--frozen'], cwd=app, timeout=90, capture_output=True, text=True)
            output = run.stdout + run.stderr
            assert run.returncode and 'invalid.blood' in output and 'bool' in output and 'str' in output, output
        finally:
            probe.unlink()


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    mime_catalogue.check()
    with generated('mime', ['runtime/mime.blood', 'runtime/mime_data.blood']) as app:
        count = 0
        for rows in groups():
            inputs = [(i, key, x) for i, r in enumerate(rows) for key in ('names', 'types') for x in r[key]]
            assert len(json.dumps(rows, ensure_ascii=False).encode()) < 112 * 1024
            count += compare(inputs, reference('blood-mime.mjs', rows), native(app, rows))
        print(count, 'MIME observations matched Remix 3.5.0')
        negative(app)
        print('Invalid inputs refused at compile time')
