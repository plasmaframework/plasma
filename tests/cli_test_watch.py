"""Keep a copied CLI running through successful, failed and concurrent test edits."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

from cli_test_scope import ROOT, call
from dev import expect_log, save
from fixture_cache import temporary_project


def gate(root):
    """Hold a real compiler result while several more saves reach the watcher."""
    wrapper = root / 'blood'
    wrapper.write_text(f'#!{sys.executable}\n' + r'''
import json, os, sys, subprocess, time
from pathlib import Path
root = Path(__file__).parent
args = [os.environ['REAL_BLOOD'], *sys.argv[1:]]
with (root / 'calls').open('a') as calls:
    print(json.dumps(args[1:]), file=calls)
flag = root / 'pause'
if sys.argv[1] not in ('test', 'check') or not flag.exists():
    os.execv(args[0], args)
flag.unlink()
result = subprocess.run(args)
(root / 'held').write_text(str(os.getpid()))
print('Test result held', file=sys.stderr, flush=True)
until = time.monotonic() + 30
while not (root / 'resume').exists():
    if time.monotonic() > until:
        sys.exit(91)
    time.sleep(.01)
(root / 'resume').unlink()
sys.exit(result.returncode)
''')
    wrapper.chmod(0o700)


@contextmanager
def watching(cli, app, poll, *args, command='test'):
    root = app.parent
    log, output = root / 'log', root / 'reports'
    (root / 'calls').write_text('')
    env = dict(os.environ, PLASMA_DEV_POLL=str(int(poll)), REAL_BLOOD=shutil.which('blood'),
               PATH=str(root) + os.pathsep + os.environ['PATH'])
    with log.open('wb') as err, output.open('wb') as out, subprocess.Popen(
        [cli, command, '--watch', '--json', '--frozen', *args], cwd=app / 'app/deep folder',
        env=env, stdout=out, stderr=err, start_new_session=True
    ) as child:
        offset = 0
        count = 0

        def report(status):
            nonlocal offset, count
            # A busy host can deliver several reports between two reads.
            marker = 'Waiting for edits.'
            log_text = expect_log(child, log, offset, marker, timeout=90)
            batch, _, _ = log_text.partition(marker)
            assert f'exit {status}.' in batch, (
                batch, (root / 'calls').read_text()[-500:], output.read_text()[-1000:]
            )
            offset += len((batch + marker).encode())
            count += 1
            reports = output.read_text().splitlines()
            assert len(reports) >= count, reports
            item = json.loads(reports[count - 1])
            if command == 'typecheck':
                assert item['ok'] == (status == 0), item
            else:
                assert item['exit_code'] == status, item
            return item

        try:
            yield child, log, report
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=12)
            if child.returncode:
                print(log.read_text()[-1200:], file=sys.stderr)


def edits(cli, app, poll):
    root = app.parent
    test = app / 'app/watch_tests.blood'
    source = 'namespace app\n\ntest "watch this" { assert 1u64 == 1 }\n'
    save(test, source)
    with watching(cli, app, poll, '--app', '-k', 'watch this', '--fail-fast') as (child, log, report):
        assert report(0)['passed'] == 1
        method = 'polling project sources' if poll else 'native file notifications enabled'
        expect_log(child, log, 0, method)
        # No rerun for an identical rename, ignored file or unrelated asset.
        save(test, source)
        save(app / 'app/.hidden.blood', 'invalid')
        save(app / 'app/notes.txt', 'unrelated')
        save(app / 'public/example.js', 'export const x = 1')
        time.sleep(.6)
        assert len((root / 'calls').read_text().splitlines()) == 1
        before = test.stat()
        test.write_text(source.replace('== 1', '== 2'))
        os.utime(test, ns=(before.st_atime_ns, before.st_mtime_ns))
        assert report(1)['failed'] == 1
        assert 'Edited since last run · "app/watch_tests.blood"' in log.read_text()

        (root / 'pause').touch()
        save(test, source)
        expect_log(child, log, 0, 'Test result held')
        save(test, source.replace('== 1', '== 3'))
        save(test, source.replace('== 1', '== 4'))
        save(test, source.replace('== 1', '== 5'))
        assert log.read_text().count('Waiting for edits.') == 2
        (root / 'resume').touch()
        assert report(0)['passed'] == 1
        assert report(1)['failed'] == 1
        test.unlink()
        assert report(2)['refused'] == 1
        save(test, source)
        assert report(0)['passed'] == 1
        calls = [json.loads(line) for line in (root / 'calls').read_text().splitlines()]
        assert [args for args in calls if args[0] == 'test'] == [
            ['test', 'app', '--fail-fast', '--frozen', '--json', '-k', 'watch this']
        ] * 6, calls
        # Only the empty selection was a compiler refusal. An assertion
        # failure cannot be repaired by an external package fetch.
        assert [args for args in calls if args[0] != 'test'] == [
            ['pkg', 'fetch', '--offline', '--frozen', '--json']
        ], calls
        assert len((root / 'reports').read_text().splitlines()) == 6

        # Signal the supervisor alone with the seventh child still running.
        offset = log.stat().st_size
        (root / 'pause').touch()
        save(test, source.replace('1u64 == 1', '2u64 == 2'))
        expect_log(child, log, offset, 'Test result held')
        pid = int((root / 'held').read_text())
        child.send_signal(signal.SIGTERM if poll else signal.SIGINT)
        assert child.wait(timeout=12) == 0
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            pass
        else:
            raise AssertionError('Test child still running')
    print(method, '· save, failure, burst, deletion, repair and interrupt passed')


def custom(cli, app, poll):
    extra = app / 'libraries/extra folder'
    extra.mkdir(parents=True, exist_ok=True)
    save(extra / 'package.blood', 'Package { name: "extra" }\n')
    test = extra / 'extra_tests.blood'
    source = 'namespace extra\n\ntest "tugboat case" { assert true }\n'
    save(test, source)
    workspace = app / 'workspace.blood'
    save(workspace, workspace.read_text().replace('"app"]', '"libraries/*", "app"]'))
    with watching(cli, app, poll, '--list', '-k', 'tugboat') as (child, log, report):
        current = report(0)
        assert current['scope'] == 'Workspace' and current['listed'] == 1, current['choices']
        assert current['choices'][0]['path'] == 'libraries/extra folder/extra_tests.blood'
        method = 'polling project sources' if poll else 'native file notifications enabled'
        expect_log(child, log, 0, method)
        save(test, source + 'test "tugboat new" { assert false }\n')
        revised = report(0)
        assert revised['listed'] == 2 and not revised['executed']
        # An editor can add a complete member in one rename. No existing
        # manifest or watched source changes in either direction.
        pending = app.parent / f'pending-{poll}'
        pending.mkdir()
        save(pending / 'package.blood', 'Package { name: "third" }\n')
        save(pending / 'tests.blood', 'namespace third\ntest "tugboat launch" { assert true }\n')
        sibling = app / 'libraries/third'
        pending.rename(sibling)
        added = report(0)
        assert added['listed'] == 3
        assert any(choice['path'] == 'libraries/third/tests.blood' for choice in added['choices'])
        sibling.rename(pending)
        assert report(0)['choices'] == revised['choices']
        child.send_signal(signal.SIGINT)
        assert child.wait(timeout=12) == 0
    calls = [json.loads(line) for line in (app.parent / 'calls').read_text().splitlines()]
    assert len([args for args in calls if args[0] == 'test']) == 4
    loads = [args for args in calls if args[0] == 'load']
    assert len(loads) == 3, calls
    for load in loads:
        assert '--stage-only' in load and '--frozen' in load
        store = Path(load[load.index('--db') + 1])
        assert store.parent.parent.resolve() == app.parent.resolve() and store.name == 'store', store
        assert store.parent.name.startswith('.plasma-members.blood-tmp-'), store
        assert not store.parent.exists(), store
    packages = [args[2] for args in calls if args[:2] == ['pkg', 'info']]
    assert packages.count('extra') == 3 and packages.count('third') == 1 and 'std' not in packages
    assert all(packages.count(name) == 3 for name in set(packages) - {'third'})
    print(method, '· workspace listing followed sibling edits, addition and removal under a wildcard')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled')
    with temporary_project('plasma watch tests ') as directory:
        copied = Path(shutil.copy2(ROOT / 'bin/plasma', directory))
        gate(directory)
        call(directory, copied, 'new', 'My ferry', clean=True)
        project = directory / 'My ferry'
        (project / 'app/deep folder').mkdir()
        (project / 'public').mkdir(exist_ok=True)
        lock = (project / 'package.lock').read_bytes()
        for polling in (False, True):
            edits(copied, project, polling)
        for polling in (False, True):
            custom(copied, project, polling)
        assert lock == (project / 'package.lock').read_bytes()
        assert not list((project / 'app/deep folder').iterdir())
        assert not list((project / 'bin').glob('.plasma-dev-*'))
