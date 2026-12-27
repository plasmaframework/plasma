"""Check Cirrus and the bucket example using external Git dependencies.

Workspace members and external dependencies have different capability checks in
Blood. Stage only the package sources in a private, temporary Git repository.
"""

import argparse
import os
import re
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
PACKAGES = {'plasma': 'runtime', 'plasma.client': 'client', 'plasma.sqlite': 'sqlite'}
WORKSPACE = """Workspace {
    members: ["cirrus"]
    grants: [
        Grant { via: ["plasma.sqlite", "bsqlite"], caps: [.Clock, .Fs, .Stdio] }
        Grant { via: ["plasma", "http"], caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { via: ["plasma", "http", "schedule"], caps: [.Clock] }
        Grant { via: ["plasma", "http", "tls"], caps: [.Fs] }
        Grant { via: ["plasma", "http", "tls.io"], caps: [.Fs, .Net] }
    ]
    toolchain: "0.0.24"
}
"""


def run(cwd, *args):
    subprocess.run(args, cwd=cwd, timeout=600, check=True)


def copy_package(path, name):
    dest = path / name
    dest.mkdir()
    for source in (ROOT / name).glob('*.blood'):
        shutil.copyfile(source, dest / source.name)


def check(folder, *, workspace_lock=False):
    repo = folder / 'framework'
    repo.mkdir()
    members = [*PACKAGES.values(), 's3']
    for name in members:
        copy_package(repo, name)
    # The downloaded S3 package resolves its runtime by workspace name.
    workspace = (ROOT / 'workspace.blood').read_text()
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
    run(app, 'blood', 'pkg', 'lock')
    run(app, 'blood', 'check', '--frozen')
    run(app, 'blood', 'test', '--frozen')
    run(app, 'blood', 'build', '--frozen', 'cirrus.main', '-o', 'weather')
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
    env = dict(os.environ, BLOOD_PKG_ALLOW_LOCAL='1')
    for args in [('pkg', 'lock'), ('check', '--frozen'), ('build', '--frozen', 'app.main', '-o', 'bucket')]:
        subprocess.run(['blood', *args], cwd=bucket, check=True, timeout=600, env=env)
    print('Built the bucket reader with the external S3 package and its runtime dependency.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace-lock', action='store_true', help='Start with the pinned Blood dependencies')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-packages-') as temp:
        check(Path(temp).resolve(), workspace_lock=args.workspace_lock)
