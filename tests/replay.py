"""Plan or replay Blood comparisons by public name or guide, from blood/."""
import argparse
from hashlib import file_digest
import shlex
import subprocess
import sys
from time import monotonic

from fixture_cache import compiler_batch, workspace
from parity import REGISTER, ROOT, inventory, read_register

# Some evidence comes from helpers that need the generated consumer or share
# a compiled application with their parent. Never run those files standalone.
PARENTS = {
    'resources': 'routing', 'pattern_join': 'routing',
    'hydration_modes': 'browser_replay', 'single_map': 'browser_replay',
    'map_navigation': 'browser_replay', 'map_urls': 'browser_replay', 'preloads': 'browser_replay',
}
OPTIONS = {
    'routing': '--all', 'auth': '--browsers', 'outbound': '--remix',
    'weather': '--remix', 's3': '--tls', 'installed': '--workspace-lock --directory-host',
}
BROWSER = {
    'remix/component': 'component lifecycle compatibility',
    'remix/multiple-import-maps-polyfill': 'maps registration preloads',
    'remix/spa': 'spa',
    'remix/component-hmr/runtime/browser': 'component node',
    'remix/component-hmr/runtime/server': 'node',
    'remix/assert': 'component node',
}
ASSETS = 'assets asset-host asset-maps asset-workspace asset-watch asset-oracles asset-importer'
# The most specific prefix wins. A missing family requires a decision.
PACKAGES = {
    'router': 'routes', 'routes': 'routes', 'route-pattern': 'routes',
    'node-fetch-server': 'network', 'fetch-proxy': 'network', 'fs': 'network',
    'response': 'http', 'response/compress': 'gateway', 'headers': 'http',
    'auth': 'gateway', 'cookie': 'sessions', 'session': 'sessions', 'session-storage': 'sessions',
    'middleware': 'gateway', 'middleware/async-context': 'gateway routes',
    'middleware/render': 'render', 'middleware/session': 'sessions gateway',
    'middleware/static': 'network', 'middleware/form-data': 'gateway forms',
    'file-storage': 'files', 'file-storage/fs': 'files network', 'file-storage/s3': 's3',
    'form-data-parser': 'forms gateway', 'lazy-file': 'files http',
    'multipart-parser': 'forms', 'tar-parser': 'tar', 'data-table': 'tables',
    'component': 'components render', 'multiple-import-maps-polyfill': 'asset-importer',
    'assets': ASSETS, 'component-hmr': 'loaders hmr bun', 'component-hmr/assets': 'loaders ' + ASSETS,
    'bun-hmr': 'bun bun-edges', 'node-hmr': 'hmr edges', 'node-tsx': 'loaders',
    'remix': 'contracts', 'package.json': 'contracts', '@remix-run/ui/package.json': 'contracts',
    'cli': 'cli cli-starter development', 'terminal': 'gateway', 'test': 'test coverage runner',
    '03': 'gateway network', '06': 'components render', '10': 'gateway sessions',
    '11': ASSETS + ' files forms tar s3', '12': 'render network',
    '13': 'test coverage runner', '14': 'cli cli-starter development',
    '15': 'network render gateway',
}


def suites(name):
    key = name[:2] if name.endswith('.md') else name.removeprefix('remix/')
    while key:
        if key in PACKAGES:
            return PACKAGES[key].split()
        key = key.rpartition('/')[0]
    raise ValueError(f'No installed suites selected for {name}')


def chapter(name):
    if name.endswith('.md'):
        return name[:2]
    return {'remix/auth': '10', 'remix/data-table/mysql': '08', 'remix/data-table/postgres': '08'}[name]


def switches(option, values):
    return [token for value in sorted(set(values)) for token in (option, value)]


def plan(rows, selected):
    by_driver = {}
    for name in selected:
        if name not in rows:
            raise ValueError(f'Unknown public path or guide {name}')
        drivers = rows[name][1]
        if not drivers:
            raise ValueError(f'No comparison recorded for {name}')
        for file in drivers:
            by_driver.setdefault(PARENTS.get(file, file), set()).add(name)
    whole = set(selected) == set(rows)
    jobs = []
    for driver, names in by_driver.items():
        args = OPTIONS.get(driver, '').split()
        if driver == 'guide_workflows':
            chapters = {chapter(name) for name in names}
            if not whole:
                args += switches('--chapter', chapters)
            if '08' in chapters:
                args.append('--databases')
            if '11' in chapters:
                args.append('--s3')
        if not whole and driver == 'module_packages':
            args += switches('--suite', ['contracts', *(s for name in names for s in suites(name))])
        if not whole and driver == 'browser_replay':
            args += switches('--suite', (s for name in names for s in BROWSER[name].split()))
        jobs.append((driver, *args))
        if driver == 'inspect_project':
            jobs.append((driver, '--examples'))
    return jobs


def command(job):
    driver, *args = job
    return [sys.executable, '-Bu', f'tests/{driver}.py', *args]


def cli_stamp(binary):
    try:
        st = binary.stat()
    except OSError as e:
        raise SystemExit(f'Cannot inspect the CLI during replay. Check {binary} and restart the replay. {e}')
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def cli_digest(binary):
    try:
        with binary.open('rb') as stream:
            return file_digest(stream, 'sha256').hexdigest()
    except OSError as e:
        raise SystemExit(f'Cannot read the CLI during replay. Check {binary} and restart the replay. {e}')


def run(jobs):
    """Give each driver its own workspace cache, reusing packages and object files."""
    binary = ROOT / 'bin/plasma'
    original = cli_stamp(binary)
    digest = cli_digest(binary)
    print('Local CLI SHA-256', digest, flush=True)

    def check_cli(final=False):
        # Check each job boundary cheaply. Read the bytes again at the end
        # even on filesystems with coarse timestamps or no useful inode.
        if cli_stamp(binary) != original or (final and cli_digest(binary) != digest):
            raise SystemExit('The local CLI changed during replay. Keep bin/plasma unchanged and restart the replay.')

    with compiler_batch() as batch:
        for i, job in enumerate(jobs, 1):
            start = monotonic()
            with workspace(batch) as (_, env):
                print(f'[{i}/{len(jobs)}]', shlex.join(command(job)), flush=True)
                env['PLASMA_ASSET_BROWSERS'] = '1'
                check_cli()
                result = subprocess.run(command(job), cwd=ROOT, env=env)
            if result.returncode:
                raise SystemExit(f'Failed {shlex.join(job)} with exit status {result.returncode}')
            check_cli(final=i == len(jobs))
            print(f'Passed {job[0]} in {monotonic() - start:.1f}s', flush=True)


def main():
    if not __debug__:
        raise SystemExit('Use normal Python without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--all', action='store_true', help='select every register entry')
    group.add_argument('--outstanding', action='store_true', help='select every unverified entry')
    parser.add_argument('names', nargs='*', help='exact public paths or guide filenames')
    parser.add_argument('--run', action='store_true', help='run the printed plan in temporary workspaces')
    args = parser.parse_args()
    if sum([bool(args.names), args.all, args.outstanding]) != 1:
        parser.error('choose public names, --all or --outstanding')
    rows = read_register(REGISTER.read_text(), *inventory(args.run))
    selected = list(dict.fromkeys(args.names))
    if args.all:
        selected = list(rows)
    if args.outstanding:
        selected = [name for name, (state, _) in rows.items() if state != 'Verified']
    try:
        jobs = plan(rows, selected)
    except ValueError as error:
        parser.error(str(error))
    differences = [name for name in selected if rows[name][0] != 'Verified']
    print(f'Selected {len(selected)} of {len(rows)} register entries · commands to run {len(jobs)}')
    for name in differences:
        print(rows[name][0], '·', name)
    if not args.run:
        for job in jobs:
            prefix = 'PLASMA_ASSET_BROWSERS=1 ' if job[0] == 'module_packages' else ''
            print(prefix + shlex.join(command(job)))
    elif jobs:
        binary = ROOT / 'bin/plasma'
        if not binary.is_file():
            parser.error('build the local CLI first with blood run plasmac.main -- bundle')
        run(jobs)
        print(f'Passed {len(jobs)} of {len(jobs)} commands. Register states are unchanged.')
        for name in differences:
            print(rows[name][0], '·', name)


if __name__ == '__main__':
    main()
