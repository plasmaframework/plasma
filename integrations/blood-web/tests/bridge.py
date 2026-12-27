"""Exercise the offline opt-in boundary with a verified archive and local compiler."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

BRIDGE = Path(__file__).resolve().parents[1] / 'bridge.py'


def invoke(*args, error=None):
    run = subprocess.run([sys.executable, BRIDGE, *args], capture_output=True, text=True)
    assert bool(run.returncode) == bool(error), (args, run.stdout, run.stderr)
    if error:
        assert error in run.stderr, run.stderr


def check(archive, root):
    fresh = root / 'new'
    bad = root / 'bad.tar.gz'
    bad.write_bytes(b'wrong source')
    invoke('init', fresh, error='--archive')
    invoke('init', fresh, '--archive', bad, error='checksum mismatch')
    assert not fresh.exists()
    invoke('init', fresh, '--archive', archive)
    invoke('init', fresh, '--archive', archive, error='already exists')
    assert not (fresh / 'dist').exists()
    assert not (fresh / 'node_modules').exists()
    assert not (fresh / '.github').exists()
    assert not (fresh / 'examples').exists()
    keep = root / 'existing'
    keep.mkdir()
    (keep / 'note').write_text('mine')
    invoke('folio', fresh, keep, error='already exists')
    assert (keep / 'note').read_text() == 'mine'
    invoke('build', fresh, '--origin', 'https://studio.example')
    dist = fresh / 'dist'
    original = (dist / 'index.html').read_bytes()
    assert not (fresh / 'worker/handler.wasm').exists()
    invoke('build', fresh, '--origin', 'bad', error='Static export failed')
    assert original == (dist / 'index.html').read_bytes()
    invoke('build', fresh, '--origin', 'https://second.example', '--worker')
    assert b'second.example' in (dist / 'index.html').read_bytes()
    assert (fresh / 'worker/handler.wasm').is_file()
    edited = dist / 'index.html'
    edited.write_text('manual change')
    invoke('build', fresh, error='modified dist')
    assert edited.read_text() == 'manual change'
    shutil.move(dist, keep / 'previous')
    dist.symlink_to(keep / 'previous', target_is_directory=True)
    invoke('build', fresh, error='Expected a directory')
    assert edited.read_text() == 'manual change'
    (fresh / 'BLOOD-WEB').write_text('wrong revision')
    invoke('build', fresh, error='matching Blood Web')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as temp:
        check(args.archive.resolve(), Path(temp))
    print('Offline setup, bad input, clean rebuild and preservation checks passed')
