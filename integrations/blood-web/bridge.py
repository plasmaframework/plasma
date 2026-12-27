#!/usr/bin/env python3
"""Opt in to a pinned Blood Web workspace without changing the Plasma toolchain."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
REVISION = '328759dad33720f41270fd8295c7d2e09df8872e'
SHA256 = '6ce44dd235414d466b9f2cd49f06e25914375c77d26f97bc51265be092c104d1'
URL = 'https://codeload.github.com/anomalyco/blood-web/tar.gz/' + REVISION
PACKAGES = ['pkg/web', 'pkg/web_build', 'components', 'site', 'worker']


def new_directory(path):
    if path.is_symlink() or path.exists():
        raise ValueError(f'Choose a new directory. {path} already exists.')


def initialise(args):
    new_directory(args.workspace)
    if args.archive:
        raw = args.archive.read_bytes()
    else:
        with urlopen(URL, timeout=45) as source:
            raw = source.read(4 * 1024 * 1024)
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError('Blood Web archive checksum mismatch')
    with TemporaryDirectory(dir=args.workspace.parent) as tmp:
        root = Path(tmp) / 'project'
        with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
            for member in archive:
                name = Path(member.name).relative_to('blood-web-' + REVISION)
                if not member.isfile() or '..' in name.parts:
                    continue
                if not (name.parts[:2] in (('pkg', 'web'), ('pkg', 'web_build')) or
                        str(name) in ('LICENSE', 'js/blood-dom.min.js', 'js/blood-worker.js')):
                    continue
                dest = root / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(archive.extractfile(member).read())
        shutil.copyfile(HERE.parents[1] / 'LICENSE', root / 'PLASMA-LICENSE')
        for folder in ('components', 'site', 'worker'):
            for source in (HERE / folder).iterdir():
                if source.is_file() and source.suffix in ('.blood', '.js', '.mjs', '.ts', '.json',
                                                          '.svg', '.css', '.md'):
                    (root / folder).mkdir(exist_ok=True)
                    shutil.copyfile(source, root / folder / source.name)
        members = ', '.join(f'"{name}"' for name in PACKAGES)
        (root / 'workspace.blood').write_text(
            'Workspace {\n    members: [' + members + ']\n    toolchain: "0.0.24"\n}\n')
        (root / 'BLOOD-WEB').write_text(REVISION + '\n')
        (root / '.gitignore').write_text('.blood/\ntarget/\ndist/\nworker/handler.wasm\nworker/.cloudflare/\nnode_modules/\n')
        root.rename(args.workspace)


def wasm(root, package, dest):
    subprocess.run(['blood', 'build', package + '.root', '-o', dest, '--emit', 'cdylib',
                    '--target', 'wasm32-unknown-unknown', '--opt', 'z'], cwd=root, check=True)


def fingerprint(folder):
    """Only replace a previous export if the user hasn't changed the public files."""
    digest = hashlib.sha256()
    for file in sorted(folder.rglob('*')):
        if file.is_symlink():
            raise ValueError(f'Unexpected symlink in export at {file}')
        if file.is_dir():
            digest.update(b'dir:' + file.relative_to(folder).as_posix().encode() + b'\0')
        elif file.is_file():
            digest.update(file.relative_to(folder).as_posix().encode() + b'\0')
            digest.update(hashlib.sha256(file.read_bytes()).digest())
        else:
            raise ValueError(f'Unexpected entry in export at {file}')
    return digest.hexdigest()


def build(args):
    root = args.workspace
    public = root / 'dist'
    previous = root / 'target/dist.sha256'
    if public.is_symlink() or (public.exists() and not public.is_dir()):
        raise ValueError('Expected a directory at dist')
    original = fingerprint(public) if public.exists() else None
    if original is not None and any(public.iterdir()):
        if not previous.is_file() or original != previous.read_text().strip():
            raise ValueError('Refusing to replace unrecognised or modified dist files')
    wasm(root, 'plasma_components', 'target/components.wasm')
    subprocess.run(['blood', 'build', 'plasma_site.main', '-o', 'target/export-site'], cwd=root, check=True)
    with TemporaryDirectory(dir=root) as tmp:
        staging = Path(tmp)
        output = staging / 'dist'
        subprocess.run([root / 'target/export-site', args.origin, output], cwd=root, check=True)
        if args.worker:
            wasm(root, 'plasma_worker', staging / 'handler.wasm')
        stamp = fingerprint(output)
        if public.is_symlink() or (fingerprint(public) if public.exists() else None) != original:
            raise ValueError('The export changed during the build')
        if public.exists():
            public.rename(staging / 'previous')
        try:
            output.rename(public)
        except OSError:
            if (staging / 'previous').exists():
                (staging / 'previous').rename(public)
            raise
        previous.write_text(stamp + '\n')
        if args.worker:
            (staging / 'handler.wasm').replace(root / 'worker/handler.wasm')


def folio(args):
    root = args.workspace
    plasma = shutil.which(args.plasma)
    if not plasma:
        raise ValueError('Supply the Plasma CLI from this checkout with --plasma')
    wasm(root, 'plasma_components', 'target/components.wasm')
    with TemporaryDirectory(dir=args.destination.parent) as temp:
        app = Path(temp) / 'folio'
        subprocess.run([Path(plasma).resolve(), 'new', 'folio', '--workspace'], cwd=temp, check=True)
        # Avoid inheriting a surrounding repository's Git prefix or touching its index.
        env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        env['GIT_CEILING_DIRECTORIES'] = str(app.parent.resolve())
        subprocess.run(['git', 'apply', '--no-index', '-p1', HERE / 'folio/starter.patch'],
                       env=env, cwd=app, check=True)
        if 'statusView' not in (app / 'public/tables.js').read_text():
            raise ValueError('The Folio extension could not be applied to this starter')
        shutil.copytree(HERE / 'renderer', app / 'renderer')
        shutil.copytree(root / 'pkg/web', app / 'web', ignore=shutil.ignore_patterns('*_tests.blood'))
        shutil.copyfile(root / 'BLOOD-WEB', app / 'BLOOD-WEB')
        shutil.copyfile(HERE / 'folio/reader.blood', app / 'app/reader.blood')
        for source, dest in [(root / 'LICENSE', 'blood-web.txt'),
                             (root / 'target/components.wasm', 'components.wasm'),
                             (root / 'js/blood-dom.min.js', 'blood-dom.js'),
                             (root / 'components/status.css', 'status.css'),
                             (HERE / 'folio/status.js', 'status.js')]:
            if source.stat().st_size > 256 * 1024:
                raise ValueError(f'{source.name} exceeds the Folio preload limit')
            shutil.copyfile(source, app / 'public' / dest)
        app.rename(args.destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    for name, callback in (('init', initialise), ('build', build), ('folio', folio)):
        command = commands.add_parser(name)
        command.set_defaults(run=callback)
        command.add_argument('workspace', type=Path)
        if name == 'init':
            source = command.add_mutually_exclusive_group(required=True)
            source.add_argument('--archive', type=Path)
            source.add_argument('--download', action='store_true')
        elif name == 'build':
            command.add_argument('--origin', default='https://plasma.example')
            command.add_argument('--worker', action='store_true')
        else:
            command.add_argument('destination', type=Path)
            command.add_argument('--plasma', default='plasma')
    args = parser.parse_args()
    try:
        args.workspace = args.workspace.absolute()
        if args.run == folio:
            new_directory(args.destination)
        if args.run != initialise:
            if (args.workspace / 'BLOOD-WEB').read_text().strip() != REVISION:
                raise ValueError('Use a matching Blood Web workspace')
            (args.workspace / 'target').mkdir(exist_ok=True)
        args.run(args)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'bridge: {exc}\n')


if __name__ == '__main__':
    main()
