"""Check command help and run a generated app from below its project root."""
import argparse
import json
import signal
import socket
import time
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fixture_cache import compiler_batch, workspace
from server import ROOT, request, serve


def run(cwd, *args, clean=False, status=0):
    env = dict(os.environ, PATH='') if clean else os.environ
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True,
                            timeout=10 if clean else 600)
    assert result.returncode == status, (args, result)
    return result


def help_topics(cli):
    with TemporaryDirectory(prefix='plasma-help-') as tmp:
        root = Path(tmp)
        (root / 'plasma.json').write_text('incomplete')
        for name in ('version', '--version', '-v'):
            expected = run(root, cli, name, clean=True)
            pin = run(root, cli, name, '--blood', clean=True)
            assert not expected.stderr and expected.stdout == '0.1.0-alpha.6\n'
            assert not pin.stderr and pin.stdout == '0.0.28\n'
            for options in [('--blood', '--blood'), ('--blood', 'extra'), ('--blo',), ('new', 'oops')]:
                failed = run(root, cli, name, *options, status=1, clean=True)
                assert not failed.stdout
                assert failed.stderr == 'plasma · Unknown command or options. Use plasma version [--blood].\n'
        topics = dict(new='--workspace', dev='--port', build='bin/', test='tests', typecheck='ownership',
                      doctor='--fix', routes='--table', lesson='lesson', skills='install',
                      completion='bash', version='--version', help='--help')
        for command, keyword in topics.items():
            outputs = []
            for args in [('help', command), (command, '--help'), (command, '-h'), ('--help', command)]:
                result = run(root, cli, *args, clean=True)
                assert not result.stderr and keyword in result.stdout, result
                assert 'Blood 0.0.28' in result.stdout and 'Do not use in production.' in result.stdout
                if command != 'help':
                    assert f'plasma {command}' in result.stdout and 'plasma help COMMAND' not in result.stdout
                if command in ('dev', 'build'):
                    assert '--frozen' in result.stdout
                if command == 'version':
                    assert '--blood' in result.stdout
                outputs.append(result.stdout)
            assert len(set(outputs)) == 1, command
        for args in [('help', 'typo'), ('typo', '--help'), ('--help', 'new', 'oops'),
                     ('dev', '--port', '65536'), ('dev', '--port', '-1'), ('new', 'oops', '--help')]:
            result = run(root, cli, *args, clean=True, status=1)
            assert not result.stdout and result.stderr.strip()
            if '--port' in args:
                assert 'Invalid port' in result.stderr and '65535' in result.stderr
        for args in [('dev', '--port'), ('dev', '--frozen', '--frozen'), ('dev', '--port', '1', '--port', '2'),
                     ('dev', '--watch'), ('build', '--port', '1'), ('build', '--frozen', '--frozen'),
                     ('build', '--app')]:
            error = run(root, cli, *args, clean=True, status=1)
            assert not error.stdout and f'plasma {args[0]}' in error.stderr and 'plasma.json' not in error.stderr
        assert list(root.iterdir()) == [root / 'plasma.json']
        print('12 help topics, four forms per command and invalid options passed without Blood')


def project(root, cli):
    app = root / 'Ferry board'
    run(root, cli, 'new', app.name, '--stream', clean=True)
    nested = app / 'app' / 'deep folder'
    nested.mkdir()
    lock = (app / 'package.lock').read_bytes()
    for action in ('dev', 'test', 'typecheck', 'build', 'routes'):
        error = run(nested, cli, action, clean=True, status=1)
        assert 'Cannot run blood' in error.stderr and 'Blood 0.0.28' in error.stderr, error
    assert not (nested / 'bin').exists() and not list((app / 'bin').glob('.plasma-dev-*'))

    # A nearer broken descriptor must prevent any command from using the parent.
    marker = nested / 'plasma.json'
    for descriptor in ['{}', 'invalid', (app / 'plasma.json').read_text(), None]:
        if descriptor is None:
            marker.symlink_to('missing-manifest')
        else:
            marker.write_text(descriptor)
        for action in ('dev', 'test', 'typecheck', 'build', 'routes'):
            failure = run(nested, cli, action, clean=True, status=1)
            assert 'Cannot run blood' not in failure.stderr and not failure.stdout, failure
            assert ('workspace.blood' if descriptor and 'entry' in descriptor else 'plasma.json') in failure.stderr, failure
        marker.unlink()
    assert not (nested / 'bin').exists()
    run(app, 'blood', 'pkg', 'fetch', '--offline')
    run(nested, cli, 'test')
    run(nested, cli, 'build')
    binary = app / 'bin/app'
    deployment = binary.read_bytes()
    sheet = (app / 'public/board.css').read_bytes()
    with serve(app, binary, name='Harbour', clean_path=True) as origin:
        assert request(origin, '/board.css') == sheet
    with serve(nested, cli, dev=True, name='Harbour', check_exit=True) as origin:
        assert request(origin, '/board.css') == sheet
        assert len(list((app / 'bin').glob('.plasma-dev-*'))) == 1
        assert not (nested / 'bin').exists()
    assert not list((app / 'bin').glob('.plasma-dev-*'))
    assert binary.read_bytes() == deployment and (app / 'package.lock').read_bytes() == lock
    print('Nested test, build, dev, public files, missing compiler, invalid project and cleanup passed')


def frozen(root, cli):
    """Frozen starts and rebuilds must never regenerate an absent lock."""
    from dev import HOST, build_state, check_routes, expect_log, save

    app = root / 'locked app'
    run(root, cli, 'new', app.name, clean=True)
    run(app, 'blood', 'pkg', 'fetch', '--offline')
    nested = app / 'app'
    lock = app / 'package.lock'
    original = lock.read_text()
    run(nested, cli, 'build', '--frozen')
    binary = app / 'bin/app'
    deployment = binary.read_bytes()
    assert lock.read_text() == original
    lock.unlink()
    refusal = run(nested, cli, 'build', '--frozen', status=1)
    assert 'package.lock' in refusal.stdout + refusal.stderr and not lock.exists()
    assert binary.read_bytes() == deployment

    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    ready = f'Plasma · http://{HOST}:{port}\n'
    log = root / 'dev.log'
    command = [cli, 'dev', '--frozen', '--port', str(port)]
    with log.open('wb') as stream, subprocess.Popen(
        command, cwd=nested, env=dict(os.environ, HOST=HOST, PORT='0'), stdout=stream,
        stderr=subprocess.STDOUT, start_new_session=True,
    ) as child:
        try:
            failed = expect_log(child, log, 0, 'Build failed.')
            assert 'package.lock' in failed and not lock.exists() and ready not in failed
            assert 'since last run ·' not in failed
            offset = log.stat().st_size
            save(lock, original)
            expect_log(child, log, offset, ready, timeout=600)
            page = check_routes(port)
            first = build_state(port)
            offset = log.stat().st_size
            lock.unlink()
            failed = expect_log(child, log, offset, 'Build failed.')
            assert 'package.lock' in failed and not lock.exists() and check_routes(port) == page
            assert 'Removed since last run · "package.lock"' in failed
            assert build_state(port, failed=True) == first
            offset = log.stat().st_size
            save(lock, original)
            expect_log(child, log, offset, 'Sources match the running build.')
            assert build_state(port) == first and check_routes(port) == page
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=15)
    assert child.returncode == 0
    assert not list((app / 'bin').glob('.plasma-dev-*'))
    assert binary.read_bytes() == deployment and lock.read_text() == original
    print('Frozen nested builds, missing lock refusal, restoration, serving and exact undo passed')


def assert_clean_stage(root):
    # Every slot here belongs to the test. Inspect the recorded origin too,
    # since the old CLI removed the stage but left a large persistent store.
    cache = Path(os.environ['BLOOD_CACHE_DIR'])
    for parent in (root, cache):
        assert not list(parent.glob('.plasma-*.blood-tmp-*')), parent
    for origin in (cache / 'v1/ws').glob('*/origin'):
        source = Path(json.loads(origin.read_bytes())['physical_path'])
        assert source.exists() and not source.name.startswith('.plasma-'), source


def interrupted_build(app, cli, sig):
    with subprocess.Popen([cli, 'build'], cwd=app, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          start_new_session=True) as child:
        try:
            # Wait for Blood to open its store, not an arbitrary sleep.
            end = time.monotonic() + 90
            while not list(app.parent.glob('.plasma-*.blood-tmp-*/store/*')):
                if child.poll() is not None or time.monotonic() > end:
                    raise AssertionError('No temporary compiler store observed')
                time.sleep(.01)
            child.send_signal(sig)
            output, _ = child.communicate(timeout=20)
            assert child.returncode == 128 + sig, (child.returncode, output[-500:])
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()


def airspace(root, cli):
    # Exercise the explicit --db stage. Blood rejects an equivalent
    # BLOOD_DB environment override when TMPDIR is under a checkout.
    (root / '.git').mkdir()
    app = root / 'sky'
    run(root, cli, 'new', app.name, '--airspace', clean=True)
    run(app, 'blood', 'pkg', 'fetch', '--offline')
    nested = app / 'public'
    run(nested, cli, 'build')
    assert not (nested / 'bin').exists()
    run(ROOT, sys.executable, '-Bu', 'tests/airspace.py', '--app', app)
    binary = app / 'bin/airspace'
    before = binary.read_bytes()
    assert_clean_stage(root)
    # The explicit store belongs to the caller's project, never to a stage.
    reserved = Path(os.environ['BLOOD_CACHE_DIR']) / 'reserved'
    reserved.mkdir()
    marker = reserved / 'keep'
    marker.write_text('existing')
    with patch.dict(os.environ, BLOOD_DB=str(reserved)):
        for sig in (signal.SIGINT, signal.SIGTERM):
            interrupted_build(app, cli, sig)
            assert_clean_stage(root)
            assert binary.read_bytes() == before
        main = app / 'airspace/main.blood'
        source = main.read_bytes()
        main.write_bytes(source + b'\ninvalid syntax !!!\n')
        error = run(nested, cli, 'build', '--frozen', status=1)
        assert 'main.blood' in error.stderr + error.stdout, error
        main.write_bytes(source)
        assert_clean_stage(root)
        assert binary.read_bytes() == before
    assert list(reserved.iterdir()) == [marker] and marker.read_text() == 'existing'
    print('Staging cleaned on success, compiler failure, SIGINT and SIGTERM. Existing store preserved.')
    asset = nested / 'parts.js'
    asset.rename(asset.with_suffix('.saved'))
    error = run(nested, cli, 'build', status=1)
    assert 'public/parts.js' in error.stderr, error
    assert binary.read_bytes() == before
    assert_clean_stage(root)
    print('Nested standalone Airspace build and failed asset replacement passed')


def bundle(root, cli):
    (root / '.git').mkdir()
    assert cli == (ROOT / 'bin/plasma').resolve()
    result = run(ROOT, 'blood', 'run', '--frozen', 'plasmac.main', '--', 'bundle')
    print(result.stdout, end='')
    assert_clean_stage(root)
    assert run(root, cli, '--version', clean=True).stdout.strip() == '0.1.0-alpha.6'
    print('Bundle left no temporary workspace or compiler slot')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=ROOT / 'bin/plasma')
    parser.add_argument('--only', choices=('help', 'project', 'frozen', 'airspace', 'bundle'),
                        help='Select one check. Only --only bundle rebuilds bin/plasma.')
    args = parser.parse_args()
    cli = args.cli.resolve(strict=args.only != 'bundle')
    if args.only in (None, 'help'):
        help_topics(cli)
    for check in ((bundle,) if args.only == 'bundle' else (project, frozen, airspace)):
        if args.only in (None, check.__name__):
            with compiler_batch() as batch, workspace(batch, 'plasma workflow ') as (tmp, env):
                with patch.dict(os.environ, env, clear=True):
                    check(tmp, cli)
