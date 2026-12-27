"""Check every generated starter against Blood, including its application tests."""
import argparse
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from portable import ROOT, variants


def check(cli, name, flags):
    print('Checking', name, flush=True)
    with TemporaryDirectory(prefix='plasma-starter-') as tmp:
        subprocess.run([cli, 'new', name, *flags], cwd=tmp, env={'PATH': ''}, check=True, timeout=60)
        app = Path(tmp) / name
        lock = (app / 'package.lock').read_bytes()
        subprocess.run(['blood', 'check', '--frozen'], cwd=app, check=True, timeout=600)
        if (app / 'package.lock').read_bytes() != lock:
            raise RuntimeError(f'{name} changed its lockfile')


if __name__ == '__main__':
    plans = dict(variants())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=ROOT / 'bin/plasma')
    parser.add_argument('--only', action='append', choices=plans, help='Limit the check to named variants')
    args = parser.parse_args()
    cli = args.cli.resolve(strict=True)
    selected = args.only or plans
    for name in selected:
        check(cli, name, plans[name])
    print(f'Blood checked {len(selected)} generated projects with frozen dependencies.')
