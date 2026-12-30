"""Build and exercise an unsigned Plasma CLI in a disposable source archive.

Run tools/native-build.py from a fresh git archive with Python 3.11+, Git and
a native compiler and linker. The calling job owns this source tree and cache.
This command never publishes a release.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
VERSION = '0.1.0-alpha.6'
BLOOD = '0.0.28'
TARGETS = {('Linux', 'x86_64'): 'linux-x86_64', ('Linux', 'aarch64'): 'linux-arm64',
           ('Darwin', 'arm64'): 'macos-arm64'}
OUTPUT = ('plasma', 'airspace.html', 'folio.html', 'tutorial.html')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def check(condition, message):
    if not condition:
        raise ValueError(message)


def command(*args, cwd=ROOT, capture=False):
    print('+', *args, flush=True)
    return subprocess.run(args, cwd=cwd, check=True, timeout=1200, text=True,
                          stdout=subprocess.PIPE if capture else None).stdout


def compiler(target, work, installed):
    pin = json.loads((ROOT / 'tools/native-compilers.json').read_bytes())[target]
    if installed:
        path = Path(shutil.which('blood')).resolve(strict=True)
    else:
        url = f'https://github.com/anomalyco/blood/releases/download/v{BLOOD}/' + pin['filename']
        archive = work / 'archive.tar.gz'
        command('curl', '--proto', '=https', '--fail', '--silent', '--show-error', '--location',
                '--retry', '3', '--max-time', '360', '-o', archive, url)
        check(digest(archive) == pin['sha256'], 'Blood archive digest mismatch')
        tools = work / 'compiler'
        tools.mkdir()
        command('tar', '-xzf', archive, '-C', tools)
        archive.unlink()
        path = tools / 'blood'
    check(path.is_file() and not path.is_symlink() and digest(path) == pin['executable'],
          'Blood executable digest mismatch')
    for name in ('LICENSE', 'THIRD-PARTY-NOTICES.md', 'UNICODE-LICENSE.txt'):
        check((path.parent / name).read_bytes() == (ROOT / 'licenses/blood' / name).read_bytes(),
              f'Blood notice differs at {name}')
    os.environ['PATH'] = str(path.parent) + os.pathsep + os.environ['PATH']
    version = command('blood', '--version', capture=True).strip()
    print(version)
    check(version.split()[:2] == ['blood', BLOOD], 'Unexpected Blood version')
    return {'compiler': version, 'executable': digest(path), 'archive': pin['sha256']}


def generated(project):
    return {p.relative_to(project).as_posix(): digest(p) for p in sorted(project.rglob('*')) if p.is_file()}


def exercise(work, cli):
    inputs = {}
    for name, flag in (('airspace', '--airspace'), ('folio', '--workspace'), ('harbour', '--stream')):
        app = work / name
        command(cli, 'new', name, flag, cwd=work)
        inputs[name] = generated(app)
        command('blood', 'pkg', 'fetch', '--offline', cwd=app)
        command('blood', 'check', '--frozen', cwd=app)
        if name == 'folio':
            command('blood', 'lint', 'app/', cwd=app)
        command(cli, 'doctor', '--compiler', '--strict', cwd=app)
        command(cli, 'typecheck', '--app', '--frozen', cwd=app)
        command(cli, 'test', '--frozen', cwd=app)
        if name != 'harbour':
            command('blood', 'test', '--release', '--frozen', cwd=app)
        if name == 'airspace':
            command('blood', 'build', 'airspace.main', '--release', '--frozen', '-o', 'bin/disk', cwd=app)
        command(cli, 'build', cwd=app)
        if name == 'airspace':
            command(sys.executable, '-Bu', 'tests/airspace.py', '--app', app)
            command(sys.executable, '-Bu', 'tests/files.py', '--airspace', app)
            command(sys.executable, '-Bu', 'tests/airspace_room.py', app)
        if name == 'folio':
            command(sys.executable, '-Bu', 'tests/workspace_store.py', app)
            command(sys.executable, '-Bu', 'tests/workspace_import.py', app)
        for path, expected in inputs[name].items():
            check(digest(app / path) == expected, f'{name}/{path} changed during verification')
    return inputs


def build(target, work, opts):
    check(not (ROOT / '.git').exists() and not (ROOT / 'bin').exists(), 'Use a fresh source archive')
    check(not opts.out.exists(), 'Choose a new output directory')
    check(re.fullmatch('[0-9a-f]{40}', opts.commit), 'Supply the full source revision')
    check(TARGETS.get((platform.system(), platform.machine())) == target, 'Unexpected native architecture')
    os.environ.update(AIRSPACE_OFFLINE='1', BLOOD_NO_VERDICT_CACHE='1', BLOOD_CPU='generic')
    tools = compiler(target, work, opts.installed)
    clang = command('clang', '--version', capture=True).splitlines()[0]
    print(clang)
    host = ('macOS ' + platform.mac_ver()[0] if platform.system() == 'Darwin'
            else platform.freedesktop_os_release()['PRETTY_NAME'] + ' (glibc ' + platform.libc_ver()[1] + ')')
    print(target, host, platform.python_version())
    locks = {p: digest(ROOT / p) for p in ('package.lock', 'tutorial/package.lock')}
    for app in (ROOT, ROOT / 'tutorial'):
        command('blood', 'pkg', 'fetch', cwd=app)
    os.environ['BLOOD_OFFLINE'] = '1'
    for app in (ROOT, ROOT / 'tutorial'):
        command('blood', 'pkg', 'fetch', '--offline', cwd=app)
        command('blood', 'check', '--frozen', cwd=app)
        packages = ('runtime/', 'client/', 'sqlite/', 's3/', 'cirrus/', 'cli/', 'tools/build/', 'modules/', 'site/host/', 'site/effect/')
        command('blood', 'lint', *(packages if app == ROOT else ('reader/',)), cwd=app)
        command('blood', 'test', '--frozen', cwd=app)
        command('blood', 'test', '--release', '--frozen', cwd=app)
    command('blood', 'run', 'plasmac.main', '--', 'bundle')
    cli = ROOT / 'bin/plasma'
    check(command(cli, '--version', capture=True).strip() == VERSION, 'Unexpected CLI version')
    check(command(cli, 'version', '--blood', capture=True).strip() == BLOOD, 'Unexpected compiler pin')
    report = command(sys.executable, '-Bu', 'tests/portable.py', capture=True)
    print(report)
    match = re.search(r'^(\d+) variants, (\d+) files\nGenerated inventory SHA-256 ([0-9a-f]{64})\n\Z', report, re.M)
    check(match and match.group(1, 2) == ('27', '7162'), 'Review the generated inventory')
    if platform.system() == 'Linux':
        command('blood', 'run', 'showcase.main', '--', 'build')
        command('blood', 'build', 'showcase.main', '--release', '--frozen', '-o', 'bin/showcase')
        command(sys.executable, '-Bu', 'tests/files.py', '--site')
    apps = exercise(work, cli)
    command(sys.executable, '-Bu', 'tests/docs.py')
    check(all(digest(ROOT / p) == original for p, original in locks.items()), 'Dependency lock changed')
    outputs = {name: digest(ROOT / 'bin' / name) for name in OUTPUT}
    record = dict(commit=opts.commit, target=target, version=VERSION, host=host, clang=clang,
                  blood=tools, cpu=os.environ['BLOOD_CPU'], locks=locks, outputs=outputs,
                  inventory=dict(variants=27, files=7162, sha256=match.group(3)), projects=apps)
    opts.out.mkdir()
    for name in OUTPUT:
        shutil.copy2(ROOT / 'bin' / name, opts.out / name)
    (opts.out / 'native.json').write_text(json.dumps(record, indent=2, sort_keys=True) + '\n')
    print('Verified', target, 'Plasma', VERSION, outputs['plasma'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--target', required=True, choices=TARGETS.values())
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--installed', action='store_true', help='Use an existing official compiler via PATH')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='native-') as directory:
        build(args.target, Path(directory), args)
