"""Check workspace and app diagnostics without linking or running any tests."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shutil
import signal
import time

from cli_test_scope import ROOT, call
from cli_test_watch import gate, watching
from dev import expect_log, save
from fixture_cache import temporary_project


def checked(cwd, cli, *args, status=0):
    result = call(cwd, cli, 'typecheck', '--json', *args, status=status)
    assert not result.stderr and len(result.stdout.splitlines()) == 1
    data = json.loads(result.stdout)
    assert data['ok'] == (status == 0)
    return data


def compare(cli, app, deep):
    # A failing assertion must not run during type checking.
    save(app / 'app/skipped_tests.blood', 'namespace app\ntest "never run" { assert false }\n')
    for args, targets in (([], []), (['--app'], ['app'])):
        data = checked(deep, cli, '--frozen', *args)
        direct = json.loads(call(app, 'blood', 'check', *targets, '--frozen', '--json').stdout)
        for key in ('stage', 'ok', 'packages', 'evaluated', 'roots', 'diagnostics'):
            assert data[key] == direct[key], key
        assert data['stage'] == 'check'
        assert call(deep, cli, 'typecheck', *args).stdout == call(app, 'blood', 'check', *targets).stdout

    unrelated = app / 'sqlite/unrelated.blood'
    save(unrelated, 'namespace plasma.sqlite\nfn wrong() -> str { 4u64 }\n')
    assert checked(deep, cli, '--app', '--frozen')['diagnostics'] == []
    invalid = checked(deep, cli, '--frozen', status=1)
    assert any('sqlite/unrelated.blood' in d for d in invalid['diagnostics'])
    unrelated.unlink()
    kind = app / 'app/invalid.blood'
    save(kind, 'namespace app\nfn first() -> bool { 1u64 }\nfn second() -> str { 2u64 }\n')
    diagnostics = checked(deep, cli, '--app', '--all-errors', '--frozen', status=1)['diagnostics']
    assert len(diagnostics) == 2 and all('app/invalid.blood' in d for d in diagnostics)
    kind.unlink()
    lock = app / 'package.lock'
    previous = lock.read_bytes()
    lock.unlink()
    refusal = checked(deep, cli, '--frozen', status=1)
    assert not lock.exists() and 'package.lock' in refusal['message']
    lock.write_bytes(previous)
    print('App and workspace matched Blood, including two errors, a broken sibling and a missing frozen lock')


def reconcile(app, child, log, report, unchanged, broken):
    # Inotify cannot see a write through a hard link outside the project.
    # Repeating a different file's exact contents must leave the scheduled
    # full check due. Keep writing until the checker notices the other edit.
    alias = app.parent / 'outside'
    os.link(broken, alias)
    good = unchanged.read_text()
    try:
        alias.write_text('namespace app\nfn book_title() -> str { 17u64 }\n')
        with ThreadPoolExecutor(max_workers=1) as pool:
            result = pool.submit(report, 1)
            while not result.done():
                save(unchanged, good)
                time.sleep(.2)
            messages = result.result()['diagnostics']
        assert any('app/title.blood' in m and '17u64' in m for m in messages), messages
    finally:
        alias.unlink()
    save(broken, 'namespace app\nfn book_title() -> str { "Title" }\n')
    assert not report(0)['diagnostics']

    # A directory can have the same suffix as a file we would ignore.
    outside = app.parent / 'files.json'
    outside.mkdir()
    save(outside / 'message.blood', 'namespace app\nfn message() -> str { false }\n')
    moved = app / 'app/files.json'
    outside.rename(moved)
    assert any('message.blood' in m for m in report(1)['diagnostics'])
    moved.rename(outside)
    assert not report(0)['diagnostics']
    assert child.poll() is None
    assert 'Added since last run · "app/files.json/message.blood"' in log.read_text()
    print('Repeated saves preserved the scheduled check and a moved directory triggered a fresh check')


def cascade(cli, app):
    # A delimiter error prevents the loader from finding the function in
    # several callers. Keep all of Blood's diagnostics in their original order.
    caller = app / 'app/caller.blood'
    edited = app / 'app/title.blood'
    save(caller, 'namespace app\nfn read_title() -> str { book_title() }\n')
    save(edited, 'namespace app\nfn book_title() -> str { "Title" }\n')
    try:
        with watching(cli, app, False, '--app', command='typecheck') as (child, log, report):
            assert not report(0)['diagnostics']
            save(edited, 'namespace app\nfn book_title() -> str { ) }\n')
            data = report(1)
            messages = data['diagnostics']
            assert any('app/caller.blood' in msg for msg in messages), messages
            assert any('app/title.blood' in msg and 'delimiter' in msg for msg in messages), messages
            assert 'Edited since last run · "app/title.blood"' in log.read_text()
            direct = call(app, 'blood', 'check', 'app', '--frozen', '--json', status=1)
            assert json.loads(direct.stdout)['diagnostics'] == messages
            save(edited, 'namespace app\nfn book_title() -> str { "Repaired" }\n')
            assert not report(0)['diagnostics']
            assert log.read_text().count('since last run ·') == 1
            reconcile(app, child, log, report, caller, edited)
    finally:
        caller.unlink()
        edited.unlink()
    print('A broken delimiter produced caller diagnostics and a separate hint for the edited file')


def edits(cli, app, poll):
    root = app.parent
    source = app / 'app/main.blood'
    original = source.read_text()
    valid = original + '\nfn watch_this() -> str { "green" }\n'
    broken = valid.replace('"green"', '  1u64 ')
    assert len(broken) == len(valid) and broken != valid
    save(source, valid)
    method = 'polling project sources' if poll else 'native file notifications enabled'
    with watching(cli, app, poll, '--app', '--all-errors', command='typecheck') as (child, log, report):
        assert report(0)['diagnostics'] == []
        expect_log(child, log, 0, method)
        save(source, valid)
        save(app / 'app/notes.txt', 'no change')
        time.sleep(.65)
        assert len((root / 'calls').read_text().splitlines()) == 1
        before = source.stat()
        source.write_text(broken)
        os.utime(source, ns=(before.st_atime_ns, before.st_mtime_ns))
        failure = report(1)['diagnostics']
        assert len(failure) == 1 and 'app/main.blood' in failure[0]
        assert 'Edited since last run · "app/main.blood"' in log.read_text()
        (root / 'pause').touch()
        save(source, valid)
        expect_log(child, log, 0, 'Test result held')
        save(source, broken)
        save(source, valid)
        save(source, broken.replace('1u64', '2u64'))
        (root / 'resume').touch()
        report(0)
        assert '2u64' in report(1)['diagnostics'][0]
        save(source, original)
        report(0)
        calls = [json.loads(line) for line in (root / 'calls').read_text().splitlines()]
        assert calls == [['check', 'app', '--all-errors', '--frozen', '--json']] * 5, calls
        assert len((root / 'reports').read_text().splitlines()) == 5
        child.send_signal(signal.SIGTERM if poll else signal.SIGINT)
        assert child.wait(timeout=12) == 0
    print(method, '· checked stable saves, restored timestamps, queued edits, recovery and shutdown')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled')
    with temporary_project('plasma typecheck ') as root:
        cli = Path(shutil.copy2(ROOT / 'bin/plasma', root))
        for flags in [['--release'], ['--fail-fast'], ['-k', 'bad'], ['--app', '--app'], ['--watch', '--watch'],
                      ['--all-errors', '--all-errors'], ['--json', '--json'], ['--db', 'here'], ['--', 'app']]:
            result = call(root, cli, 'typecheck', *flags, status=1, clean=True)
            assert 'plasma typecheck' in result.stderr and 'plasma.json' not in result.stderr
        call(root, cli, 'new', 'My project', '--sqlite', clean=True)
        app = root / 'My project'
        folder = app / 'app/deep folder'
        folder.mkdir()
        lock = (app / 'package.lock').read_bytes()
        compare(cli, app, folder)
        gate(root)
        cascade(cli, app)
        for polling in (False, True):
            edits(cli, app, polling)
        assert lock == (app / 'package.lock').read_bytes()
        assert not list(folder.iterdir()) and not (app / 'bin').exists()
