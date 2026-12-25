"""Compile and run every Blood example in the public framework guide."""

import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'bin/plasma'


def run(tmp, name, blocks, *flags):
    subprocess.run([CLI, 'new', name, *flags], cwd=tmp, check=True, env=dict(os.environ, PATH=''))
    folder = tmp / name
    lock = (folder / 'package.lock').read_bytes()
    subprocess.run(['blood', 'pkg', 'fetch'], cwd=folder, check=True, timeout=180)
    assert (folder / 'package.lock').read_bytes() == lock
    for filename, body in blocks:
        assert filename.startswith('app/') and filename.endswith('_tests.blood')
        (folder / filename).write_text(body)
    subprocess.run([CLI, 'test'], cwd=folder, check=True, timeout=600)


def check(tmp):
    source = (ROOT / 'site/docs.md').read_text()
    examples = re.findall(r'```blood\n(.*?)```', source, re.DOTALL)
    files = re.findall(r'`(app/\w+_tests\.blood)`', source)
    assert len(examples) == len(set(files)) == 5
    blocks = list(zip(files, examples, strict=True))
    run(tmp, 'hello', blocks[:4])
    run(tmp, 'inventory', blocks[4:], '--client', '--sqlite')
    print('All five guide examples passed in two generated Plasma apps.')


if __name__ == '__main__':
    with TemporaryDirectory(prefix='plasma-docs-') as directory:
        check(Path(directory))
