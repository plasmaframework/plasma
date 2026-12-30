"""Compare raw part events and buffered outcomes with live pinned uploads."""
from differential import compare, generated, native, reference


def record(test, width):
    options = test['options']
    return dict(data=test['raw'] or '', body=test['raw'] is not None, media=test['type'],
                boundary=test['boundary'] or '', width=width, count=options.get('maxParts', 1000),
                size=options.get('maxFileSize', 2097152), total=options.get('maxTotalSize', 42991616),
                header=options.get('maxHeaderSize', 8192))


def report(trace, buffered=False):
    parts = []
    for metadata, file, text, data in trace['result']:
        assert file != text
        parts.append(dict(headers=metadata['headers'], name=metadata['name'], filename=metadata['filename'],
                          media=metadata['mediaType'], file=file, bytes=data))
    error = trace['error'][1] if 'error' in trace else ''
    # A complete-body result cannot publish partial input on an error.
    return dict(parts=[] if buffered and error else parts, error=error)


def main():
    fixtures = reference('blood-parts.mjs', None)
    rows, labels, expected = [], [], []
    for case in fixtures['multipart']:
        item = fixtures['cases'][case['i']]
        rows.append(record(item, case['width']))
        labels.append(('stream', case['i'], case['width']))
        expected.append(report(case['next']))
        if case['bytes'] is not None:
            rows.append(record(item, 0))
            labels.append(('buffer', case['i']))
            expected.append(report(case['bytes'], True))
    assert len(rows) > 275 and any(item['parts'] and item['error'] for item in expected)
    with generated('parts', ['runtime/parts.blood']) as app:
        print(compare(labels, expected, native(app, rows)), 'buffered and streamed multipart outcomes matched')


if __name__ == '__main__':
    main()
