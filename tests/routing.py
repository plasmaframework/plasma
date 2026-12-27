"""Exercise the CLI starter through both native adapters against the locked Remix routes."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import serve

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'
ORACLE = ROOT / 'framework/parity/blood-routing.mjs'


def request(origin, row):
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=15)) as client:
        client.request(row['method'], row['target'])
        res = client.getresponse()
        body = res.read().decode()
        if row['method'] == 'HEAD':
            assert not body
        return dict(status=res.status, action=res.getheader('X-Action', ''),
                    allow=res.getheader('Allow', ''), body=body)


def compare(row, actual, adapter):
    action = actual['action']
    wire_head = adapter == 'HTTP' and row['method'] == 'HEAD'
    if action:
        assert bool(actual['body']) == (row['body'] and not wire_head), (adapter, row, actual)
    params = json.loads(actual['body']) if action and actual['body'] else {}
    actual = dict(status=actual['status'], action=action, params=params, allow=actual['allow'])
    expected = {k: row[k] for k in actual}
    if wire_head:
        expected['params'] = {}
    # Blood checks segment endings and malformed escapes before dispatch.
    if adapter == 'HTTP' and (row['target'].endswith('.') or '%ZZ' in row['target']):
        assert expected == dict(status=404, action='', params={}, allow='')
        expected['status'] = 400
    assert actual == expected, (adapter, row, actual)


def check(app, binary):
    fixtures = json.loads(subprocess.check_output(['node', ORACLE], cwd=ROOT, timeout=30))
    expected = {'routes': 53, 'observations': 191, 'links': 59, 'invalid': 16}
    assert {name: len(rows) for name, rows in fixtures.items()} == expected
    routes = json.dumps(fixtures['routes'])
    cases, links, invalid = (fixtures[key] for key in ('observations', 'links', 'invalid'))

    def observe(command, values):
        return json.loads(subprocess.check_output(
            [binary, routes, command, json.dumps(values, ensure_ascii=False)], cwd=app, timeout=30
        ))

    query = json.loads(subprocess.check_output(['node', ORACLE.with_name('blood-query.mjs')], cwd=ROOT, timeout=30))
    assert (len(query['keys']), len(query['cases'])) == (15, 30)
    lookups = dict(keys=query['keys'], targets=[r['target'] for r in query['cases']])
    for row, results in zip(query['cases'], observe('query', lookups), strict=True):
        for key, expected, actual in zip(query['keys'], row['expected'], results, strict=True):
            assert expected == actual, (row['target'], key, expected, actual)
    print('450 first query values matched the Remix request context')

    for pattern, rejected in zip(invalid, observe('reject', invalid), strict=True):
        assert rejected, pattern
    values = [{k: row[k] for k in ('name', 'params', 'search')} for row in links]
    for row, actual in zip(links, observe('href', values), strict=True):
        assert row['href'] == actual, (row, actual)
    values = [{k: row[k] for k in ('method', 'target')} for row in cases]
    for row, actual in zip(cases, observe('match', values), strict=True):
        compare(row, actual, 'Router.fetch')
    with serve(app, binary, clean_path=True, name='Routing', args=[routes], check_exit=True) as origin:
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = [(row, pool.submit(request, origin, row)) for row in cases]
            for row, job in jobs:
                compare(row, job.result(), 'HTTP')
    print(f'Remix 3.5.0 compared {len(cases)} requests over Router.fetch and HTTP '
          f'(Blood rejects trailing dots and malformed escapes), '
          f'{len(links)} links and {len(invalid)} invalid declarations')


def profile_allocations(app, *args):
    profile = json.loads(subprocess.check_output([
        'blood', 'profile', 'app.main', '--release', '--alloc', '--warmup', '0',
        '--runs', '1', '--limit', '128', '--json', '--', *map(str, args),
    ], cwd=app, timeout=600))
    assert profile['ok'] and profile['exit_code'] == 0
    counters = profile['alloc']
    assert not counters['incomplete'] and not counters['overflow_count'], counters
    return counters


def allocations(app):
    """Compare identical setup with and without lookups, then profile route binding."""
    iterations = 40
    for size in (0, 16, 256):
        idle = profile_allocations(app, 'query', size, 0)
        busy = profile_allocations(app, 'query', size, iterations)
        for k in ('heap_allocs', 'heap_bytes'):
            assert idle[k] == busy[k], (size, k, idle[k], busy[k])
        print(f'{size:4d} extra fields, {iterations} query hits and misses, no additional heap allocations')
    for size in (1, 32, 256, 1024):
        counters = profile_allocations(app, size, iterations)
        bindings = sum(site['count'] for site in counters['runtime_sites']
                       if site['fn_name'].endswith('.bind_winner'))
        assert bindings == iterations, (size, bindings, counters['runtime_sites'])
        print(f'{size:4d} routes, {iterations} hits, {iterations} misses, '
              f'{iterations} method mismatches, {bindings} winner allocations')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--alloc', action='store_true',
                        help='profile capture allocations instead of the HTTP comparisons')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-routing-') as tmp:
        app = Path(tmp).resolve() / 'probe'
        subprocess.run([CLI, 'new', app.name], cwd=tmp, check=True)
        fixture = 'routing_alloc.blood.in' if args.alloc else 'routing.blood.in'
        shutil.copyfile(ROOT / 'tests' / fixture, app / 'app/main.blood')
        if args.alloc:
            subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True)
            allocations(app)
        else:
            subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
            check(app, app / 'bin/app')
