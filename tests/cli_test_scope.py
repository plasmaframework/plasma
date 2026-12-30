"""Verify local test selection and exit codes using a copied Plasma CLI."""
import json
import os
from pathlib import Path
import shutil
import subprocess

from fixture_cache import temporary_project
from server import ROOT


def call(cwd, *args, status=0, clean=False):
    env = dict(os.environ, PATH='') if clean else os.environ
    process = subprocess.run(args, cwd=cwd, capture_output=True, text=True, env=env, timeout=300)
    assert process.returncode == status, (args, process.returncode, process.stdout[:500], process.stderr[:500])
    return process


def sample(cwd, cli, *args, status=0):
    result = call(cwd, cli, 'test', *args, '--json', status=status)
    report = json.loads(result.stdout)
    assert report['exit_code'] == status and report['ok'] == (status == 0)
    return report


def exercise(root):
    cli = Path(shutil.copy2(ROOT / 'bin/plasma', root))
    for flags in [['--all'], ['--app', '--app'], ['--list', '--list'], ['--watch', '--watch'], ['--json', '--json'],
                  ['--list', '--release'], ['--fail-fast', '--list'], ['--list', '--fail-fast'],
                  ['--app', '-k'], ['-k', '  '], ['-k', '--update'], ['--', '--version']]:
        result = call(root, cli, 'test', *flags, status=1, clean=True)
        assert 'plasma test' in result.stderr and 'plasma.json' not in result.stderr
    for name, package, flags in [('My ferry', 'app', ['--sqlite']), ('Studio', 'app', ['--workspace']),
                                 ('Sydney', 'cirrus', ['--weather']), ('Sky', 'airspace', ['--airspace'])]:
        call(root, cli, 'new', name, *flags, clean=True)
        project = root / name
        deep = project / package / 'deeper folder'
        deep.mkdir()
        lock = (project / 'package.lock').read_bytes()
        args = ['--app', '--frozen', '--list']
        report = sample(deep, cli, *args)
        direct = json.loads(call(project, 'blood', 'test', package, '--frozen', '--list', '--json').stdout)
        assert report['scope'] == direct['scope'] and report['scope'] != 'Workspace'
        assert report['choices'] == direct['choices']
        assert report['listed'] == len(direct['choices']) > 0 and not report['executed']
        assert all(item['path'].startswith(package + '/') for item in report['choices'])
        native = call(project, 'blood', 'test', package, '--frozen', '--list')
        assert native.stdout == call(deep, cli, 'test', *args).stdout
        print(name, report['listed'], 'matches from Blood in', package)
        if name == 'My ferry':
            full = sample(deep, cli, '--list')
            assert full['scope'] == 'Workspace' and full['listed'] > report['listed'] == 1
            assert any(item['path'].startswith('sqlite/') for item in full['choices'])
            assert any(item['path'].startswith('runtime/') for item in full['choices'])
            optimised = sample(deep, cli, '--app', '--release', '--fail-fast', '--frozen')
            assert optimised['release'] and optimised['passed'] == 1
            bad = project / 'app/extra_tests.blood'
            bad.write_text('namespace app\n\ntest "broken ferry" { assert false }\n')
            result = sample(deep, cli, '--app', '-k', 'dynamic route', '--fail-fast', '--frozen')
            assert result['picked'] == result['passed'] == 1
            both = sample(deep, cli, '-k', 'dynamic route', '--app', '-k', 'broken ferry', '--list')
            assert both['listed'] == 2
            failed = sample(deep, cli, '--app', '-k', 'broken ferry', status=1)
            assert failed['picked'] == failed['failed'] == 1
            empty = sample(deep, cli, '--app', '-k', 'no matching case', status=2)
            assert empty['refused'] == 1 and not empty['picked']
            bad.unlink()
            assert not list(deep.iterdir())
        assert (project / 'package.lock').read_bytes() == lock
    print('Workspace default, listing, filters, failed assertion, empty selection and invalid flags passed')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled')
    with temporary_project('plasma test ') as folder:
        exercise(folder)
