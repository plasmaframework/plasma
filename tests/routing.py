"""Exercise the CLI starter through both native adapters against the locked Remix routes."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import urlsplit

from fixture_cache import temporary_project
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
    assert adapter in ('Router.fetch', 'serial HTTP', 'concurrent HTTP')
    wire = adapter != 'Router.fetch'
    wire_head = wire and row['method'] == 'HEAD'
    if action:
        assert bool(actual['body']) == (row['body'] and not wire_head), (adapter, row, actual)
    params = json.loads(actual['body']) if action and actual['body'] else {}
    actual = dict(status=actual['status'], action=action, params=params, allow=actual['allow'])
    expected = {k: row[k] for k in actual}
    if wire_head:
        expected['params'] = {}
    # Both HTTP adapters check escapes. Only the worker checks segment endings.
    malformed = wire and row['target'] == '/files/%ZZ.json'
    worker_rejection = adapter == 'concurrent HTTP' and row['target'] == '/assets/sky.'
    if malformed or worker_rejection:
        assert expected == dict(status=404, action='', params={}, allow='')
        expected['status'] = 400
    assert actual == expected, (adapter, row, actual)


def observe(app, binary, declarations, command, values):
    return json.loads(subprocess.check_output(
        [binary, json.dumps(declarations), command, json.dumps(values, ensure_ascii=False)],
        cwd=app, timeout=30
    ))


def dispatch(app, binary, declarations, links, cases):
    args = [{key: row[key] for key in ('name', 'params', 'search')} for row in links]
    for row, actual in zip(links, observe(app, binary, declarations, 'href', args), strict=True):
        assert row['href'] == actual, (row, actual)
    args = [dict(method=row['method'], target=row['target']) for row in cases]
    for row, actual in zip(cases, observe(app, binary, declarations, 'match', args), strict=True):
        compare(row, actual, 'Router.fetch')
    for extra in [['serial'], []]:
        with serve(app, binary, name='Routing', args=[json.dumps(declarations), *extra],
                   clean_path=True, check_exit=True) as origin:
            with ThreadPoolExecutor(max_workers=4) as pool:
                jobs = [(row, pool.submit(request, origin, row)) for row in cases]
                for row, job in jobs:
                    compare(row, job.result(), 'serial HTTP' if extra else 'concurrent HTTP')
    print(f'{len(links)} links and {len(cases)} requests each over Router.fetch, serial and concurrent HTTP')


@contextmanager
def generated(guides=False):
    """All three comparisons can share one independently generated application."""
    with temporary_project('plasma-routing-') as tmp:
        app = Path(tmp).resolve() / 'probe'
        subprocess.run([CLI, 'new', app.name], cwd=tmp, check=True)
        for name in ('routes', 'route_pattern', 'route_match', 'resources', 'resources_tests'):
            path = f'runtime/{name}.blood'
            assert (app / path).read_bytes() == (ROOT / path).read_bytes(), path
        lock = (app / 'package.lock').read_bytes()
        shutil.copyfile(ROOT / 'tests/routing.blood.in', app / 'app/main.blood')
        if guides:
            snippets = re.findall(r'```blood\n(.*?)\n```', (ROOT / 'ROUTING.md').read_text(), re.DOTALL)
            assert len(snippets) == 3
            source = ['namespace app']
            for index, code in enumerate(snippets, start=1):
                assert 'assert ' in code
                source.append(f'test "routing guide example {index}" {{\n{code}\n}}')
            (app / 'app/guide_tests.blood').write_text('\n\n'.join(source) + '\n')
            subprocess.run([CLI, 'test'], cwd=app, check=True, timeout=600)
        subprocess.run([CLI, 'build'], cwd=app, check=True, timeout=600)
        assert (app / 'package.lock').read_bytes() == lock
        yield app, app / 'bin/app'


def check(app, binary):
    fixtures = json.loads(subprocess.check_output(['node', ORACLE], cwd=ROOT, timeout=30))
    expected = {'routes': 53, 'observations': 191, 'links': 59, 'invalid': 16}
    assert {name: len(rows) for name, rows in fixtures.items()} == expected
    routes = fixtures['routes']
    cases, links, invalid = (fixtures[key] for key in ('observations', 'links', 'invalid'))

    assert [r['target'] for r in cases if r['target'].endswith('.') or '%ZZ' in r['target']] == [
        '/assets/sky.', '/files/%ZZ.json',
    ]
    query = json.loads(subprocess.check_output(['node', ORACLE.with_name('blood-query.mjs')], cwd=ROOT, timeout=30))
    assert (len(query['keys']), len(query['cases'])) == (15, 30)
    lookups = dict(keys=query['keys'], targets=[r['target'] for r in query['cases']])
    for row, results in zip(query['cases'], observe(app, binary, routes, 'query', lookups), strict=True):
        for key, expected, actual in zip(query['keys'], row['expected'], results, strict=True):
            assert expected == actual, (row['target'], key, expected, actual)
    print('450 first query values matched the Remix request context')

    for pattern, rejected in zip(invalid, observe(app, binary, routes, 'reject', invalid), strict=True):
        assert rejected, pattern
    dispatch(app, binary, routes, links, cases)
    # Replay an independent subset without a single dynamic declaration.
    # Each expected response still comes from the same installed Remix router.
    names = {'search', 'query', 'jet', 'aircraft', 'map', 'post', 'flag', 'time', 'index', 'home'}
    literals = [row for row in routes if row['name'] in names]
    targets = {'/search', '/flag', '/time/12:30', '/time/12%3A30', '/'}
    requests = [row for row in cases if row['target'].split('?', 1)[0] in targets]
    assert len(literals) == len(names) and {row['status'] for row in requests} == {200, 404, 405}
    assert all(row['action'] in names or not row['action'] for row in requests)
    dispatch(app, binary, literals, [row for row in links if row['name'] in names], requests)
    print(f'Remix 3.5.0 compared {len(invalid)} invalid declarations. '
          'Both servers refused the malformed escape. The worker also refused the trailing dot.')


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
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--alloc', action='store_true', help='profile capture allocations')
    group.add_argument('--all', action='store_true', help='include joined patterns and resources')
    args = parser.parse_args()
    if args.alloc:
        with temporary_project('plasma-routing-') as tmp:
            app = Path(tmp).resolve() / 'probe'
            subprocess.run([CLI, 'new', app.name], cwd=tmp, check=True)
            shutil.copyfile(ROOT / 'tests/routing_alloc.blood.in', app / 'app/main.blood')
            subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True)
            allocations(app)
    else:
        with generated(guides=args.all) as (app, binary):
            check(app, binary)
            if args.all:
                import pattern_join
                import resources
                for suite in (pattern_join, resources):
                    suite.check(app, binary, suite.reference())
