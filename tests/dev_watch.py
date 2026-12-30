"""Race real builds and equal-length saves under native and polling supervisors."""
import argparse
import os
from pathlib import Path
import shutil
import signal
import subprocess
import time
from unittest.mock import patch

from dev import BLOOD, build_state, expect_log, request, save, session
from fixture_cache import compiler_batch, workspace


def gate(root):
    # Stop immediately after Blood has produced a candidate, while the
    # supervisor is still waiting for its compiler to return.
    binary = root / 'blood'
    binary.write_text('''#!/usr/bin/env python3
import os
from pathlib import Path
import subprocess
import sys
import time

root = Path(__file__).parent
if (root / "cold").exists():
    os.environ["BLOOD_PKG_CACHE"] = str(Path(os.environ["BLOOD_CACHE_DIR"]) / "missing")
if (root / "calls").exists():
    if sys.argv[1:3] == ["pkg", "fetch"]:
        assert "--frozen" in sys.argv and "--offline" in sys.argv and "--json" in sys.argv
        assert os.environ.get("BLOOD_OFFLINE") == "1"
    with (root / "calls").open("a") as calls:
        print(*sys.argv[1:], file=calls)
if sys.argv[1:3] == ["pkg", "info"]:
    assert os.environ.get("BLOOD_OFFLINE") == "1" and "--frozen" in sys.argv
    with (root / "lookups").open("a") as calls:
        print(sys.argv[3], file=calls)
args = [os.environ["REAL_BLOOD"], *sys.argv[1:]]
flag = root / "pause"
if flag.exists() and sys.argv[1] == "build":
    flag.unlink()
    status = subprocess.run(args).returncode
    print("Candidate failed and paused" if status else "Candidate compiled and paused", flush=True)
    deadline = time.monotonic() + 30
    while not (root / "resume").exists():
        if time.monotonic() > deadline:
            sys.exit(4)
        time.sleep(.01)
    sys.exit(status)
else:
    os.execv(args[0], args)
''')
    binary.chmod(0o700)


def dependency_startup(cli, app, real):
    # Change which real cache the compiler sees without touching the shared
    # package tree or any of the application's watched files.
    root = app.parent
    trace = root / 'calls'
    missing = root / 'cold'
    missing.touch()
    original = {p: p.read_bytes() for p in [app / 'package.lock', *app.rglob('*.blood')]}
    log = root / 'start.log'
    for interrupt in (signal.SIGINT, signal.SIGTERM, None):
        trace.write_text('')
        with log.open('wb') as stream, subprocess.Popen(
            [cli, 'dev', '--port', '0'], cwd=app / 'app', stdout=stream, stderr=subprocess.STDOUT,
            start_new_session=True, env=dict(os.environ, HOST='127.0.0.1', BLOOD_OFFLINE='1'),
        ) as child:
            try:
                message = 'Run blood pkg fetch in the project root.'
                expect_log(child, log, 0, message, timeout=30)
                if interrupt is None:
                    # Remain cold for one retry. The supervisor should only
                    # check availability, without repeating a failed build.
                    deadline = time.monotonic() + 10
                    while trace.read_text().count('pkg fetch') < 2:
                        if time.monotonic() > deadline:
                            raise AssertionError(log.read_text())
                        time.sleep(.05)
                    calls = trace.read_text()
                    assert calls.count('build ') == 1 and calls.count('pkg fetch') == 2, calls
                    offset = log.stat().st_size
                    subprocess.run([real, 'pkg', 'fetch', '--frozen', '--offline'], cwd=app, check=True, timeout=30)
                    missing.unlink()
                    ready = 'Plasma · http://127.0.0.1:'
                    output = expect_log(child, log, offset, ready, timeout=180)
                    port = int(output.split(ready)[1].split()[0])
                    assert b'Hello, Plasma' in request(port)[0]
                    assert trace.read_text().count('build ') == 2
                    assert log.read_text().count(message) == 1
            finally:
                if child.poll() is None:
                    child.send_signal(interrupt or signal.SIGINT)
                    child.wait(timeout=10)
        assert child.returncode == 0 and not list((app / 'bin').glob('.plasma-dev-*'))
        assert all(p.read_bytes() == data for p, data in original.items())
    trace.unlink()
    print('Cold start stopped on SIGINT and SIGTERM and recovered from missing packages without a source edit')


def edits(app, child, log, port, ready, page):
    main = app / 'app/main.blood'
    original = main.read_bytes()
    old = main.stat()
    offset = log.stat().st_size
    with main.open('r+b') as f:
        f.write(original.replace(b'Hello, $name', b'Ahoy!, $name'))
    os.utime(main, ns=(old.st_atime_ns, old.st_mtime_ns))
    today = main.stat()
    assert (today.st_ino, today.st_mtime_ns, today.st_size) == (old.st_ino, old.st_mtime_ns, old.st_size)
    expect_log(child, log, offset, ready)
    current = page.replace(b'Hello, Plasma', b'Ahoy!, Plasma')
    assert request(port)[0] == current
    method = 'polling project sources' if os.environ.get('PLASMA_DEV_POLL') == '1' else 'native file notifications enabled'
    assert method in log.read_text(), log.read_text()[-512:]

    # A duplicate atomic save, unrelated asset, hidden source and another
    # package outside the build must leave the active binary alone.
    offset = log.stat().st_size
    save(main, main.read_text())
    (app / 'app/.hidden.blood').write_text('invalid syntax')
    (app / 'public').mkdir(exist_ok=True)
    (app / 'public/temp.blood').write_text('not source')
    (app / 'unrelated').mkdir(exist_ok=True)
    (app / 'unrelated/ignore.blood').write_text('not source')
    # Complete the check with a real edit through a name outside the watched
    # tree. A directory subscription on Linux can miss this entirely. The
    # periodic content check must still notice it without a second save.
    time.sleep(.45)
    assert log.stat().st_size == offset and request(port)[0] == current
    (app / 'app/.hidden.blood').unlink()
    alias = app.parent / 'outside'
    os.link(main, alias)
    try:
        alias.write_bytes(original.replace(b'Hello, $name', b'Again, $name'))
        os.utime(alias, ns=(old.st_atime_ns, old.st_mtime_ns))
        expect_log(child, log, offset, ready)
        current = page.replace(b'Hello, Plasma', b'Again, Plasma')
        assert request(port)[0] == current
        assert log.read_bytes()[offset:].decode().count(ready) == 1
    finally:
        alias.unlink()

    offset = log.stat().st_size
    (app.parent / 'pause').touch()
    save(main, original.replace(b'Hello, $name', b'Stale, $name').decode())
    expect_log(child, log, offset, 'Candidate compiled and paused')
    assert request(port)[0] == current
    try:
        for i in range(12):
            save(main, original.replace(b'Hello, $name', f'S{i:04}, $name'.encode()).decode())
        assert request(port)[0] == current
    finally:
        (app.parent / 'resume').touch()
    expect_log(child, log, offset, ready)
    assert request(port)[0] == page.replace(b'Hello, Plasma', b'S0011, Plasma')
    output = log.read_bytes()[offset:].decode()
    assert output.count(ready) == 1 and 'Build failed.' not in output, output

    # The same rule applies to a superseded failure. Keep the compiler
    # diagnostics, without marking the running page as a failed save.
    (app.parent / 'resume').unlink()
    (app.parent / 'pause').touch()
    offset = log.stat().st_size
    save(main, 'namespace app\nfailed syntax !!!\n')
    expect_log(child, log, offset, 'Candidate failed and paused')
    try:
        build_state(port)
        save(main, original.replace(b'Hello, $name', b'Fixed, $name').decode())
    finally:
        (app.parent / 'resume').touch()
    output = expect_log(child, log, offset, ready)
    assert output.count(ready) == 1 and 'Build failed.' not in output, output
    assert request(port)[0] == page.replace(b'Hello, Plasma', b'Fixed, Plasma')
    build_state(port)

    # Watch directory changes as well as leaf files. Adding a source beneath a
    # new subdirectory changes Plasma's build ID even if Blood ignores the file.
    extra = app / 'app/new'
    extra.mkdir()
    offset = log.stat().st_size
    save(extra / 'extra.blood', 'namespace app\n// nested\n')
    expect_log(child, log, offset, ready)
    offset = log.stat().st_size
    extra.rename(app / 'unrelated/moved')
    expect_log(child, log, offset, ready)
    assert request(port)[0] == page.replace(b'Hello, Plasma', b'Fixed, Plasma')
    offset = log.stat().st_size
    save(main, original.decode())
    expect_log(child, log, offset, ready)
    assert request(port)[0] == page
    print(f'{method} · restored timestamp, no-op, outside write, rapid saves, superseded success and failure, and nested directory passed')

    members(app, child, log, port, ready, page)


def members(app, child, log, port, ready, page):
    # Introduce a transitive local dependency while the original server is up.
    # The folder name differs from the package and a wildcard also covers a
    # valid sibling that is deliberately outside the application graph.
    main = app / 'app/main.blood'
    manifest = app / 'app/package.blood'
    project = app / 'workspace.blood'
    source, package = main.read_text(), manifest.read_text()
    assert not (app.parent / 'lookups').exists(), 'stock project queried the package graph'
    labels = app / 'components/labels'
    words = app / 'text/copy'
    other = app / 'components/other'
    for folder in (labels, words, other):
        folder.mkdir(parents=True)
    save(other / 'package.blood', 'Package { name: "other" }\n')
    save(other / 'other.blood', 'namespace other\n')
    save(labels / 'package.blood', 'Package { name: "labels", deps: [Dep { name: "words" }] }\n')
    save(labels / 'lib.blood', 'namespace labels\npub fn title() -> str { words.word() }\n')
    save(words / 'package.blood', 'Package { name: "words" }\n')
    word = words / 'greet.blood'
    save(word, 'namespace words\npub fn word() -> str { "Greet" }\n')
    offset = log.stat().st_size
    save(project, project.read_text().replace('"app"]', '"components/*", "text/copy", "app"]'))
    save(manifest, package.replace('deps: [', 'deps: [\n        Dep { name: "labels" }'))
    save(main, source.replace('Hello, $name', '${labels.title()}, $name'))
    expect_log(child, log, offset, ready)
    assert request(port)[0] == page.replace(b'Hello, Plasma', b'Greet, Plasma')

    calls = app.parent / 'lookups'
    discovered = calls.read_text()
    assert 'words\n' in discovered and 'other\n' not in discovered, discovered
    offset = log.stat().st_size
    save(word, word.read_text().replace('Greet', 'Salut'))
    expect_log(child, log, offset, ready)
    current = page.replace(b'Hello, Plasma', b'Salut, Plasma')
    assert request(port)[0] == current
    assert calls.read_text() == discovered, 'ordinary source edit queried the graph again'

    # Keep observing the last resolved set during a manifest error.
    offset = log.stat().st_size
    saved = (words / 'package.blood').read_text()
    save(words / 'package.blood', 'invalid !!!\n')
    expect_log(child, log, offset, 'Build failed.')
    assert request(port)[0] == current
    offset = log.stat().st_size
    save(words / 'package.blood', saved)
    expect_log(child, log, offset, 'Sources match the running build.')
    assert request(port)[0] == current

    offset = log.stat().st_size
    save(main, source)
    save(manifest, package)
    expect_log(child, log, offset, ready)
    assert request(port)[0] == page
    offset = log.stat().st_size
    save(word, word.read_text().replace('Salut', 'Adieu'))
    save(other / 'other.blood', 'namespace other\n// unrelated edit\n')
    time.sleep(.5)
    assert log.stat().st_size == offset and request(port)[0] == page
    calls.unlink()
    print('Added and removed a transitive local dependency, recovered a broken manifest and ignored an unused member')


def run(cli, mode):
    with compiler_batch() as batch, workspace(batch, 'plasma watch ') as (root, env):
        gate(root)
        real = shutil.which('blood')
        assert real
        env.update(PATH=str(root) + os.pathsep + env['PATH'], REAL_BLOOD=real)
        with patch.dict(os.environ, env, clear=True):
            for method in (['native', 'poll'] if mode == 'both' else [mode]):
                os.environ['PLASMA_DEV_POLL'] = '1' if method == 'poll' else '0'
                app = root / method
                subprocess.run([cli, 'new', app.name], cwd=root, check=True, timeout=30)
                subprocess.run([real, 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=180)
                dependency_startup(cli, app, real)
                session(cli, app, signal.SIGINT, on_ready=edits)
                (root / 'resume').unlink()


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=BLOOD / 'bin/plasma')
    parser.add_argument('--mode', choices=('native', 'poll', 'both'), default='both')
    opts = parser.parse_args()
    run(opts.cli.resolve(strict=True), opts.mode)
