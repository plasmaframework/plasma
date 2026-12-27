"""Compare mounted local patterns, reverse links, dispatch and ranking with the pinned router."""
import argparse
import json
import subprocess

from routing import ORACLE, ROOT, dispatch, generated, observe


def reference():
    oracle = ORACLE.with_name('blood-pattern-join.mjs')
    data = json.loads(subprocess.check_output(['node', oracle], cwd=ROOT, timeout=30))
    assert [len(data[k]) for k in ('joins', 'links', 'invalid', 'differences')] == [30, 42, 14, 10]
    rows = data['observations']
    targets = {row['target'] for row in rows}
    assert len(targets) == 69
    assert {(row['target'], row['method']) for row in rows} == {
        (target, method) for target in targets for method in ('GET', 'HEAD', 'POST')}
    assert len(rows) == len(targets) * 3
    assert {row['status'] for row in rows} == {200, 404, 405}
    assert max(row['matching'] for row in rows) >= 6
    assert sum(row['href'] is None for row in data['links']) == 2
    return data


def check(app, binary, data):
    pairs = data['joins'] + data['invalid'] + data['differences']
    joined = observe(app, binary, [], 'join', [dict(base=row['base'], child=row['child']) for row in pairs])
    declarations = []
    for i, (pair, actual) in enumerate(zip(pairs, joined, strict=True)):
        if i >= len(data['joins']):
            assert actual is None, (pair, actual)
            continue
        assert isinstance(actual, str) and actual.startswith('/') and not actual.startswith('//')
        if pair['source'] is not None:
            assert actual == pair['source'], (pair, actual)
        else:
            # The pinned joined object can contain an empty optional group.
            assert actual == {'mount18': '/project/summary', 'mount19': '/nested/summary'}[pair['name']]
        declarations.append(dict(method='GET', name=pair['name'], pattern=actual))

    rows = data['observations']
    dispatch(app, binary, declarations, data['links'], rows)
    competing = sum(row['matching'] > 1 and row['method'] == 'GET' for row in rows)
    print('30 joins, 42 links, 14 matching refusals and ten local restrictions.')
    print(f'{len(rows)} requests per adapter, including {competing} GETs with competing matches.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference', action='store_true', help='check only the locked fixtures')
    options = parser.parse_args()
    data = reference()
    if options.reference:
        print({k: len(v) for k, v in data.items()})
    else:
        with generated() as (app, binary):
            check(app, binary, data)
