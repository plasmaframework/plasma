"""Per-file middleware decisions on a disposable consumer and the live reference."""
from differential import generated, native, compare, reference
from parts import record


def expected(result):
    if 'error' in result:
        kind = result['error'][0]
        if kind.startswith('Max'):
            return 413
        if kind == 'Error':
            return 500
        assert kind in ('FormDataParseError', 'TypeError'), kind
        return 400
    entries = []
    for key, value in result['result']:
        entry = dict(name=key, file=None, text='', media='', data=[])
        if isinstance(value, str):
            entry['text'] = value
        else:
            entry['file'], entry['media'], entry['data'] = value
        entries.append(entry)
    return entries


def main():
    fixtures = reference('blood-parts.mjs', None)
    rows, labels, outcomes = [], [], []
    for case in fixtures['forms']:
        if case['streaming'] or case['middleware'] not in ('strict', 'quiet'):
            continue
        item = fixtures['cases'][case['i']]
        row = record(item, 0)
        for name in ('body', 'boundary', 'width'):
            del row[name]
        rows.append(dict(row, method=item['method'], action=case['action'],
                         files=item['options'].get('maxFiles', 20), quiet=case['middleware'] == 'quiet'))
        labels.append((case['i'], case['action'], case['middleware']))
        outcomes.append(expected(case['expected']))
    assert len(labels) == 164 and all(code in outcomes for code in [400, 413, 500])
    with generated('upload_choices', ['runtime/uploads.blood', 'runtime/middleware.blood']) as app:
        actual = native(app, rows)
        # The final three-byte payload is unambiguously larger than two
        # bytes. The three-byte reference stream still holds its last byte.
        different = {(43, 'keep', 'strict'): 400, (43, 'keep', 'quiet'): []}
        for label, value in different.items():
            i = labels.index(label)
            assert rows[i]['size'] == 2 and outcomes[i] == value and actual[i] == 413
        same = [(label, a, b) for label, a, b in zip(labels, outcomes, actual, strict=True) if label not in different]
        print(compare(*zip(*same)), 'middleware upload outcomes matched, two stricter 413 responses checked')


if __name__ == '__main__':
    main()
