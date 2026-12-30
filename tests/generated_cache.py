"""Run the differential fixture builder without a parent replay process."""
import os
from pathlib import Path
import subprocess
from unittest.mock import patch

from differential import generated, native
from fixture_cache import compiler_batch, require_source, temporary_project, workspace


class EndComparison(Exception):
    pass


def check_standalone(root, reserved):
    cli = Path(__file__).resolve().parents[1] / 'bin/plasma'
    cache = Path(os.environ['BLOOD_CACHE_DIR'])
    with patch.dict(os.environ, BLOOD_DB=str(reserved)):
        caller = dict(os.environ)
        for changed in (True, False):
            try:
                with temporary_project('plasma standalone ') as project:
                    private = Path(os.environ['BLOOD_CACHE_DIR'])
                    assert private.is_relative_to(cache) and private != cache
                    assert project.parent == root and 'BLOOD_DB' not in os.environ
                    for name in ('BLOOD_OBJ_CACHE', 'BLOOD_PKG_CACHE'):
                        assert os.environ[name] == caller[name]
                    app = project / 'probe'
                    subprocess.run([cli, 'new', app.name], check=True, cwd=project, timeout=60)
                    module = Path('runtime/terminal.blood')
                    require_source(app, module)
                    if changed:
                        subprocess.run(['blood', 'pkg', 'fetch', '--frozen', '--offline'],
                                       check=True, cwd=app, timeout=90)
                        subprocess.run(['blood', 'check', '--frozen'], check=True, cwd=app, timeout=180)
                        assert list((private / 'v1/ws').glob('*/origin'))
                        (app / module).write_text('// changed fixture')
                    else:
                        (app / module).unlink()
                    require_source(app, module)
            except AssertionError as error:
                assert str(module) in str(error) and 'blood run plasmac.main -- bundle' in str(error), error
            else:
                raise AssertionError('A stale or missing generated file passed the source check')
            assert not private.exists() and not project.exists()
            assert dict(os.environ) == caller and not list(cache.glob('plasma-replay-*'))
    print('Standalone build retired its store after failure and diagnosed changed and missing modules')


def check(root):
    cache = Path(os.environ['BLOOD_CACHE_DIR'])
    objects = Path(os.environ['BLOOD_OBJ_CACHE'])
    reserved = cache / 'caller-store'
    reserved.mkdir()
    # Some developers put TMPDIR beneath a checkout. Blood rejects a store
    # under this marker, even when the source project below is temporary.
    (root / '.git').mkdir()
    marker = reserved / 'keep'
    marker.write_text('private project')
    # A failure inside the comparison must also release its build. Reuse the
    # object and package caches in both cases, as an individual developer would.
    for failed in [False, True]:
        extra = dict(BLOOD_DB=str(reserved)) if failed else {}
        with patch.dict(os.environ, extra):
            try:
                with generated('terminal', ['runtime/terminal.blood']) as app:
                    assert app.parent.parent == root.resolve()
                    assert native(app, []) == []
                    if failed:
                        raise EndComparison
            except EndComparison:
                assert failed
            else:
                assert not failed
        assert not app.parent.exists()
        assert list(reserved.iterdir()) == [marker] and marker.read_text() == 'private project'
        assert not list((cache / 'v1/ws').glob('*/origin')), 'generated project left a compiler workspace'
        assert not list(cache.glob('plasma-replay-*')), 'temporary compiler directory outlived its comparison'
        assert objects.is_dir() and any(objects.iterdir())
        assert Path(os.environ['BLOOD_PKG_CACHE']).is_dir()
    check_standalone(root, reserved)
    assert list(reserved.iterdir()) == [marker] and marker.read_text() == 'private project'
    print('Both comparisons retired their stores and kept the caller’s store, packages and object cache')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled')
    with compiler_batch() as batch, workspace(batch) as (root, env):
        with patch.dict(os.environ, env, clear=True), patch('tempfile.tempdir', str(root)):
            check(root)
