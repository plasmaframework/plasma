"""Replay live Remix TAR reads, plus archives produced by an independent writer."""
import base64
from io import BytesIO
import json
import tarfile

from differential import compare, generated, native, PARITY, reference


def extras():
    for kind in (tarfile.USTAR_FORMAT, tarfile.GNU_FORMAT, tarfile.PAX_FORMAT):
        source = BytesIO()
        with tarfile.open(fileobj=source, mode='w', format=kind) as archive:
            for name, data in [('tracks/', None), ('tracks/one', b''), ('tracks/two', bytes(range(256)) * 3),
                               ('set/' * 32 + 'show', b'extra'), ('notes', b'\0\xffcrab')]:
                info = tarfile.TarInfo(name)
                if data is None:
                    info.type = tarfile.DIRTYPE
                    archive.addfile(info)
                else:
                    if kind == tarfile.PAX_FORMAT:
                        info.pax_headers = {'vendor.key': '🌿', 'owner': 'Band', 'name': 'a=b=c'}
                    info.size = len(data)
                    archive.addfile(info, BytesIO(data))
            link = tarfile.TarInfo('tracks/latest')
            link.type = tarfile.SYMTYPE
            link.linkname = '../notes'
            archive.addfile(link)
        data = base64.b64encode(source.getvalue()).decode()
        for options in ({}, {'maxEntries': 3}, {'maxEntrySize': 767}, {'maxTotalSize': len(source.getvalue()) - 1}):
            yield [f'writer {kind}', data, options]


def row(encoded, options, width):
    return dict(data=encoded, width=width,
                known=not options.get('allowUnknownFormat', True), keep=options.get('pathPolicy') == 'preserve',
                per_file=options.get('maxEntrySize', 2097152), count=options.get('maxEntries', 5000),
                total=options.get('maxTotalSize', 20971520), encoding=options.get('filenameEncoding', 'utf-8'))


def main():
    results = reference('blood-tar.mjs', list(extras()))
    pinned = json.loads((PARITY / 'tar.json').read_bytes())
    assert results['headers'] == pinned['headers']
    assert results['archives'][:len(pinned['archives'])] == pinned['archives']
    rows, inputs, expected = [], [], []
    for i, (encoded, options, outcome) in enumerate(results['headers']):
        rows.append(row(encoded, options, 0))
        inputs.append(('header', i, options))
        expected.append(outcome)
    for label, encoded, options, outcome in results['archives']:
        if label.startswith('writer ') and not options:
            assert len(outcome) == 6 and outcome[-1][0]['linkname'] == '../notes'
        for width in (1, 7, 511, 512, 513, 1025, 65536):
            rows.append(row(encoded, options, width))
            inputs.append((label, options, width))
            expected.append(outcome)
    assert any(x == 'Unexpected end of archive' for x in expected)
    with generated('tar_files', ['runtime/tar.blood', 'runtime/tar_header.blood'], guides=[('TAR.md', 1)]) as app:
        observed = native(app, rows)
        print(compare(inputs, expected, observed), 'TAR headers, archives and chunk boundaries matched live Remix')


if __name__ == '__main__':
    main()
