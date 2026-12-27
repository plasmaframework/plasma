"""Compare named singletons and collections with the locked Remix route helpers."""
import argparse
import json
import subprocess

from routing import ORACLE, ROOT, dispatch, generated


def reference():
    oracle = ORACLE.with_name('blood-route-resources.mjs')
    data = json.loads(subprocess.check_output(['node', oracle], cwd=ROOT, timeout=30))
    assert [len(data[k]) for k in ('observations', 'trips', 'links', 'invalid', 'differences')] == [
        301, 35, 85, 10, 11,
    ]
    methods = {'GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'}
    matrix = data['observations']
    targets = {row['target'] for row in matrix}
    assert len(targets) == 43
    assert {(row['target'], row['method']) for row in matrix} == {
        (target, method) for target in targets for method in methods}
    assert {r['status'] for r in matrix} == {200, 404, 405}
    assert all(r['allow'] for r in matrix if r['status'] == 405)
    names = {r['action'] for r in matrix if r['status'] == 200}
    assert len(names) == 35 and names == {r['action'] for r in data['trips']}
    assert sum(r['href'] is None for r in data['links']) == 15
    assert sum(len(group['items']) for group in data['plan']['groups']) == 11
    return data


def check(app, binary, data):
    for category in ('invalid', 'differences'):
        for plan in data[category]:
            observed = subprocess.run([binary, json.dumps(plan), 'href', '[]'], cwd=app,
                                      capture_output=True, text=True, timeout=10)
            # Code 4 is a router validation failure. Reject a decode failure or a panic.
            assert observed.returncode == 4 and observed.stderr.strip(), (plan, observed)

    rows = data['observations'] + data['trips']
    dispatch(app, binary, data['plan'], data['links'], rows)
    print('10 shared refusals and 11 documented local restrictions on resource declarations.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reference', action='store_true', help='run the locked helper comparisons only')
    args = parser.parse_args()
    data = reference()
    if args.reference:
        print({key: len(data[key]) for key in ('observations', 'trips', 'links', 'invalid', 'differences')})
    else:
        with generated() as (app, binary):
            check(app, binary, data)
