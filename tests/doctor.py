"""Check the optional Blood readiness probe without running a project."""
import json
import os
from unittest.mock import patch

from fixture_cache import temporary_project
from inspect_project import call, read


def assert_tool(root, code=None, clean=False):
    status = int(code is not None)
    result = call(root, 'doctor', '--compiler', '--strict', '--json', clean=clean, status=status)
    assert not result.stderr, result
    report = json.loads(result.stdout)
    suite, = [s for s in report['suites'] if s['name'] == 'compiler']
    assert suite['status'] == ('issues' if status else 'ok')
    assert suite['findings'] == report['findings']
    assert [f['code'] for f in suite['findings']] == ([code] if code else [])
    if code:
        return suite['findings'][0]['message']
    output = call(root, 'doctor', '--compiler', '--strict').stdout
    assert 'Blood 0.0.28' in output and 'offline' in output, output


def check(root):
    app = root / 'Ferry office'
    call(root, 'new', app.name, '--client', clean=True)
    deep = app / 'app/nested folder'
    deep.mkdir()
    # The checker should work even before a successful compilation. This
    # project cannot compile or run, but still has a valid workspace and lock.
    source = app / 'app/main.blood'
    source.write_text('namespace app\npub fn main() -> u8 { invalid code !!! }\n')
    before = {p: p.read_bytes() for p in app.rglob('*') if p.is_file()}
    reserved = root / 'keep-store'
    reserved.mkdir()
    with patch.dict(os.environ, BLOOD_DB=str(reserved)):
        assert_tool(deep)
        assert not list(reserved.iterdir())
        assert 'PATH' in assert_tool(deep, 'compiler-missing', clean=True)
        assert call(deep, 'doctor', '--compiler', clean=True).returncode == 0
        assert 'compiler' not in call(deep, 'doctor', clean=True).stdout
        error = call(deep, 'routes', '--compiler', status=1, clean=True)
        assert 'Unknown option' in error.stderr

        empty = root / 'unpopulated packages'
        empty.mkdir(mode=0o700)
        with patch.dict(os.environ, BLOOD_PKG_CACHE=str(empty)):
            assert 'blood pkg fetch' in assert_tool(deep, 'packages-unavailable')
        lock = app / 'package.lock'
        contents = lock.read_bytes()
        lock.write_bytes(b'invalid lock\n')
        assert_tool(deep, 'packages-unavailable')
        assert lock.read_bytes() == b'invalid lock\n'
        lock.write_bytes(contents)
        print('The real compiler found cached dependencies and reported an empty package cache offline')

    tools = root / 'tools'
    tools.mkdir()
    compiler = tools / 'blood'
    trace = app / 'tool.invocations'
    with patch.dict(os.environ, PATH=str(tools)):
        for version, exit_code, expected in [('0.0.280', 0, 'compiler-version'),
                                              ('0.0.28', 2, 'compiler-failed')]:
            compiler.write_text('#!/bin/sh\n'
                                'printf "%s %s\\n" "$*" "$BLOOD_OFFLINE" >>tool.invocations\n'
                                'echo "this diagnostic is deliberately private" >&2\n'
                                f'echo "blood {version} (test)"\nexit {exit_code}\n')
            compiler.chmod(0o700)
            assert not read(deep, 'doctor', '--strict')['findings'] and not trace.exists()
            assert_tool(deep, expected)
            assert trace.read_text().splitlines() == ['--version 1']
            trace.unlink()
        # A broken descriptor must not make Blood select an ancestor.
        for path, code in [('workspace.blood', 'blood-version'),
                           ('app/package.blood', 'package-file-missing'),
                           ('package.lock', 'package-file-missing')]:
            descriptor = app / path
            descriptor.rename(app / 'broken')
            result = read(deep, 'doctor', '--compiler', '--strict', status=1)
            assert [f['code'] for f in result['findings']] == [code, 'compiler-skipped']
            assert not trace.exists()
            (app / 'broken').rename(descriptor)
    assert {p: p.read_bytes() for p in app.rglob('*') if p.is_file()} == before
    assert not (app / 'bin').exists()
    print('Missing and wrong compilers, failed probe, nested paths, strict/JSON output and static isolation passed')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled')
    with temporary_project('plasma doctor ') as root:
        check(root)
