"""Check Cirrus with the framework fetched as three external Git dependencies.

Workspace members and external dependencies have different capability checks in
Blood. Stage only the package sources in a private, temporary Git repository.
"""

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
    toolchain: "0.0.22"
}
"""


def run(cwd, *args):
    subprocess.run(args, cwd=cwd, timeout=600, check=True)


def copy_package(path, name):
    dest = path / name
    dest.mkdir()
    for source in (ROOT / name).glob('*.blood'):
        shutil.copyfile(source, dest / source.name)


def check(folder):
    repo = folder / 'framework'
    repo.mkdir()
    for name in PACKAGES.values():
        copy_package(repo, name)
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
    run(app, 'blood', 'pkg', 'lock')
    run(app, 'blood', 'check')
    run(app, 'blood', 'test')
    run(app, 'blood', 'build', 'cirrus.main', '-o', 'weather')
    print('Built and tested Cirrus using the external runtime, client and SQLite packages.')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='plasma-packages-') as temp:
        check(Path(temp).resolve())
