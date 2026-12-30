"""Check Cirrus and the bucket example using external Git dependencies.

Workspace members and external dependencies have different capability checks in
Blood. Stage only the package sources in a private, temporary Git repository.
"""

import argparse
from contextlib import contextmanager
import fcntl
import re
import shutil
import subprocess
from pathlib import Path

from fixture_cache import compiler_batch, workspace

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = {'plasma': 'runtime', 'plasma.client': 'client', 'plasma.sqlite': 'sqlite'}
WORKSPACE = """Workspace {
    members: ["cirrus"]
    grants: [
        Grant { via: ["plasma.sqlite", "bsqlite"], source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }
        Grant { via: ["plasma", "http"], source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { via: ["plasma", "http", "schedule"], source: .Blood, caps: [.Clock] }
        Grant { via: ["plasma", "tls"], source: .Blood, caps: [.Fs] }
        Grant { via: ["plasma", "http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
    ]
    toolchain: "0.0.28"
}
"""


def run(cwd, *args, env=None):
    subprocess.run(args, cwd=cwd, timeout=600, check=True, env=env)


@contextmanager
def private_packages(batch, env):
    """Keep Git mirrors and package hashes for the temporary URL in this batch."""
    mirrors = Path(env['BLOOD_PKG_CACHE']) / 'git'
    local = batch / 'packages'
    local.mkdir(mode=0o700)
    child = dict(env, BLOOD_PKG_CACHE=str(local))
    # Blood uses a bare mirror and a sibling advisory lock. A shared clone
    # reads the cached Blood objects without copying the history. New refs,
    # receipts and the two consumers' package trees stay private.
    for source in mirrors.glob('[a-f0-9]' * 64 + '.git'):
        lock = source.with_suffix('.lock')
        if source.is_symlink() or not source.is_dir() or lock.is_symlink() or not lock.is_file():
            continue
        with lock.open('rb') as handle:
            fcntl.flock(handle, fcntl.LOCK_SH)
            config = source / 'config'
            if config.is_symlink() or not config.is_file():
                continue
            url = subprocess.run(['git', 'config', '--file', config, '--no-includes', '--get', 'remote.origin.url'],
                                 capture_output=True, text=True, timeout=10)
            if url.returncode or url.stdout.strip() != 'https://github.com/anomalyco/blood.git':
                continue
            target = local / 'git' / source.name
            target.parent.mkdir(mode=0o700)
            run(local, 'git', 'clone', '--quiet', '--mirror', '--shared', source.resolve(), target)
            run(target, 'git', 'remote', 'set-url', 'origin', url.stdout.strip())
            yield child
            return
    # An empty or differently laid out cache uses normal Blood resolution.
    yield child


def copy_package(path, name):
    dest = path / name
    dest.mkdir()
    for source in (ROOT / name).glob('*.blood'):
        shutil.copyfile(source, dest / source.name)


def check(folder, env, *, workspace_lock=False, directory_host=False):
    repo = folder / 'framework'
    repo.mkdir()
    members = [*PACKAGES.values(), 's3']
    for name in members:
        copy_package(repo, name)
    # The downloaded S3 package resolves its runtime by workspace name.
    workspace = (ROOT / 'workspace.blood').read_text()
    workspace = ''.join(line for line in workspace.splitlines(True) if 'via: ["watch", "walk"]' not in line)
    assert 'allow_ffi' not in workspace
    selected = ', '.join(f'"{name}"' for name in members)
    (repo / 'workspace.blood').write_text(re.sub(r'members: \[.*?\]', f'members: [{selected}]', workspace))
    run(repo, 'git', 'init', '-q')
    run(repo, 'git', 'add', '.')
    run(
        repo,
        'git',
        '-c',
        'user.name=Plasma tests',
        '-c',
        'user.email=tests@example.invalid',
        'commit',
        '--no-gpg-sign',
        '-qm',
        'Temporary package fixture',
    )
    rev = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()
    app = folder / 'consumer'
    app.mkdir()
    copy_package(app, 'cirrus')
    (app / 'workspace.blood').write_text(WORKSPACE)
    manifest = app / 'cirrus/package.blood'
    source = manifest.read_text()
    for name, path in PACKAGES.items():
        key = f'name: "{name}",'
        if source.count(key) != 1:
            raise RuntimeError(f'Expected one {name} dependency')
        dep = f'.Git {{ url: "{repo.as_uri()}", rev: "{rev}", path: "{path}" }}'
        source = source.replace(key, f'{key} source: {dep},')
    manifest.write_text(source)
    for name in ('shared', 'data', 'public'):
        shutil.copytree(ROOT / name, app / name)
    # Resolve the new local package even when the upstream tag is offline.
    if workspace_lock:
        shutil.copyfile(ROOT / 'package.lock', app / 'package.lock')
    run(app, 'blood', 'pkg', 'lock', env=env)
    run(app, 'blood', 'check', '--frozen', env=env)
    run(app, 'blood', 'test', '--frozen', env=env)
    run(app, 'blood', 'build', '--frozen', 'cirrus.main', '-o', 'weather', env=env)
    print('Built and tested Cirrus using the external runtime, client and SQLite packages.')
    bucket = folder / 'bucket'
    (bucket / 'app').mkdir(parents=True)
    grants = '\n'.join(line.replace('"cirrus"', '"app"') for line in WORKSPACE.splitlines() if 'sqlite' not in line)
    (bucket / 'workspace.blood').write_text(grants + '\n')
    shutil.copyfile(ROOT / 'examples/bucket/main.blood', bucket / 'app/main.blood')
    # Use the same direct dependency grants as the portable template.
    runtime = next(line for line in source.splitlines() if 'name: "plasma",' in line)
    storage = runtime.replace('"plasma",', '"plasma.s3",').replace('path: "runtime"', 'path: "s3"')
    (bucket / 'app/package.blood').write_text(
        'Package {\n    name: "app"\n    entry: "app.main"\n    deps: [\n'
        + runtime + '\n' + storage + '\n    ]\n}\n'
    )
    if workspace_lock:
        shutil.copyfile(ROOT / 'package.lock', bucket / 'package.lock')
    # Only this private fixture may resolve a transitive file:// URL.
    env = dict(env, BLOOD_PKG_ALLOW_LOCAL='1')
    for args in [('pkg', 'lock'), ('check', '--frozen'), ('build', '--frozen', 'app.main', '-o', 'bucket')]:
        subprocess.run(['blood', *args], cwd=bucket, check=True, timeout=600, env=env)
    print('Built the bucket reader with the external S3 package and its runtime dependency.')

    if directory_host:
        # Reuse the private consumer's dependency graph. Grant FFI only
        # to the application providing POSIX directory operations.
        from directory_files import check as compare_directory
        manifest = bucket / 'app/package.blood'
        text = manifest.read_text()
        assert 'allow_ffi:' not in text and 'ffi:' not in text
        shutil.copyfile(ROOT / 'tests/directory_files.blood.in', bucket / 'app/main.blood')
        shutil.copyfile(ROOT / 'adapters/posix/directories.blood', bucket / 'app/directories.blood')
        manifest.write_text(text.replace('Package {\n', 'Package {\n    ffi: Ffi {}\n', 1))
        (bucket / 'bin').mkdir(exist_ok=True)
        run(bucket, 'blood', 'check', '--frozen', env=env)
        run(bucket, 'blood', 'build', '--frozen', 'app.main', '-o', 'bin/app', env=env)
        compare_directory(bucket)
        print('Verified POSIX cursor exchange with the installed package.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace-lock', action='store_true', help='Start with the pinned Blood dependencies')
    parser.add_argument('--directory-host', action='store_true', help='Also compare POSIX cursors with the pinned Node package')
    args = parser.parse_args()
    with compiler_batch() as batch, workspace(batch, 'plasma-packages-') as (temp, env):
        with private_packages(batch, env) as child:
            check(temp.resolve(), child, workspace_lock=args.workspace_lock, directory_host=args.directory_host)
