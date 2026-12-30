"""Compare the same file variants, conditional requests, bytes and digest calls."""
import json
import subprocess

from differential import compare, generated, native, PARITY


def main():
    data = json.loads(subprocess.check_output(['node', PARITY / 'file-boundaries.mjs', '--json'], timeout=60))
    assert len(data['cases']) == 1420
    inputs, expected = [], []
    for row in data['cases']:
        # JavaScript-only timestamps run in the installed ES module comparison.
        ms = float(row['modified'])
        if not -9223372036854 <= ms <= 9223372036854:
            continue
        test = row['test']
        options = test.get('options', {})
        media = test.get('type', 'application/octet-stream')
        if row['kind'] == 'file':
            media = '' if any(ord(c) < 32 or ord(c) > 126 for c in media) else media.lower()
        fields = test.get('headers', {})
        headers = {}
        for name, value in fields.items() if isinstance(fields, dict) else fields:
            headers.setdefault(name.lower(), []).append(value.strip(' \t\r\n'))
        inputs.append(dict(method=test.get('method', 'GET'), modified=ms, media=media,
                           data=[] if test.get('empty') else data['bytes'],
                           headers=[dict(name=k, value=', '.join(v)) for k, v in headers.items()],
                           dates=options.get('lastModified', True), cache=options.get('cacheControl', ''),
                           etag=options.get('etag', 'weak') or '', digest=options.get('digest', 'SHA-256'),
                           ranges=options.get('acceptRanges')))
        outcome = row.get('response', dict(status=0, headers={}, bytes=[]))
        expected.append(dict(calls=row['calls'], **outcome))
    assert len(inputs) == 1366
    assert {r['status'] for r in expected} == {0, 200, 206, 304, 400, 412, 416}
    with generated('lazy_responses', ['runtime/lazy_response.blood', 'runtime/exchange.blood']) as app:
        print(compare(inputs, expected, native(app, inputs)), 'native conditional file responses matched')


if __name__ == '__main__':
    main()
