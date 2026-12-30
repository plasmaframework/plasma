"""Check comparison selection and storage without starting services."""
from contextlib import redirect_stdout
from io import StringIO
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from parity import inventory, read_register, REGISTER
import check_starters
import fixture_cache
import replay


class Selection(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = read_register(REGISTER.read_text(), *inventory())

    def test_all(self):
        jobs = replay.plan(self.rows, list(self.rows))
        files = {test for _, drivers in self.rows.values() for test in drivers}
        self.assertEqual(len(files), 106)
        self.assertEqual(len(jobs), 100)
        self.assertIn(('actions',), jobs)
        self.assertIn(('chains',), jobs)
        self.assertIn(('installed', '--workspace-lock', '--directory-host'), jobs)
        self.assertEqual(len(set(jobs)), len(jobs))
        self.assertEqual({job[0] for job in jobs} | set(replay.PARENTS), files)
        self.assertIn(('module_packages',), jobs)
        self.assertIn(('browser_replay',), jobs)
        self.assertIn(('guide_workflows', '--databases', '--s3'), jobs)
        for job in jobs:
            self.assertTrue((replay.ROOT / replay.command(job)[2]).is_file(), job)

    def test_individual_plans_cover_every_suite(self):
        from browser_replay import SUITES as browsers
        from guide_workflows import CHAPTERS
        from module_packages import SUITES
        for driver, choices, flag in [('module_packages', SUITES, '--suite'),
                                      ('browser_replay', browsers, '--suite'),
                                      ('guide_workflows', CHAPTERS, '--chapter')]:
            covered = set()
            for name in self.rows:
                for job in replay.plan(self.rows, [name]):
                    if job[0] == driver:
                        self.assertIn(flag, job, name)
                        covered.update(job[i + 1] for i, arg in enumerate(job) if arg == flag)
            self.assertEqual(covered, set(choices))

    def test_helper_ownership(self):
        maps = 'remix/multiple-import-maps-polyfill'
        self.assertEqual(replay.plan(self.rows, [maps, maps]), [
            ('browser_replay', '--suite', 'maps', '--suite', 'preloads', '--suite', 'registration'),
            ('module_packages', '--suite', 'asset-importer', '--suite', 'contracts'),
        ])
        host = ('installed', '--workspace-lock', '--directory-host')
        self.assertIn(host, replay.plan(self.rows, ['remix/file-storage/fs']))
        self.assertNotIn(host, replay.plan(self.rows, ['remix/file-storage']))
        jobs = replay.plan(self.rows, ['remix/router', 'remix/route-pattern/join', 'remix/routes'])
        self.assertEqual(jobs.count(('routing', '--all')), 1)
        self.assertEqual([j for j in jobs if j[0] == 'module_packages'],
                         [('module_packages', '--suite', 'contracts', '--suite', 'routes')])

    def test_services_are_selected_by_chapter(self):
        def guides(*names):
            return [j for j in replay.plan(self.rows, names) if j[0] == 'guide_workflows']
        self.assertEqual(guides('07-animation.md'), [])
        self.assertEqual(guides('remix/auth'), [('guide_workflows', '--chapter', '10')])
        self.assertEqual(guides('remix/data-table/mysql', '11-files-and-assets.md'),
                         [('guide_workflows', '--chapter', '08', '--chapter', '11', '--databases', '--s3')])

    def test_empty_and_unknown(self):
        for name in ('missing', 'x', '../tests/actions.py'):
            with self.assertRaises(ValueError):
                replay.plan({'x': ('Open', ())}, [name])
        with self.assertRaises(ValueError):
            replay.suites('remix/unknown')
        with patch('sys.argv', ['replay.py', '--all']), patch('replay.run') as run, redirect_stdout(StringIO()):
            replay.main()
            run.assert_not_called()


class Storage(unittest.TestCase):
    def test_external_packages_borrow_only_the_blood_mirror(self):
        import fcntl
        from installed import private_packages

        def git(repo, *args):
            return subprocess.check_output(['git', '-C', repo, *args], input=b'', timeout=15).decode().strip()

        with TemporaryDirectory() as directory:
            shared = Path(directory) / 'shared'
            mirrors = shared / 'v1/pkgs/git'
            source = mirrors / ('a' * 64 + '.git')
            source.mkdir(parents=True)
            git(source, 'init', '-q', '--bare')
            git(source, 'remote', 'add', 'origin', 'https://github.com/anomalyco/blood.git')
            tree = git(source, 'hash-object', '-t', 'tree', '-w', '--stdin')
            git(source, 'update-ref', 'refs/tags/probe', tree)
            lock = source.with_suffix('.lock')
            lock.touch()
            sibling = mirrors / ('b' * 64 + '.git')
            sibling.mkdir()
            sentinel = sibling / 'config'
            sentinel.write_text('keep')
            sibling.with_suffix('.lock').touch()
            env = {'BLOOD_CACHE_DIR': str(shared), 'BLOOD_PKG_CACHE': str(mirrors.parent)}
            with patch.dict(os.environ, env), lock.open('rb') as handle:
                with self.assertRaisesRegex(RuntimeError, 'stopped'), fixture_cache.compiler_batch() as batch:
                    with private_packages(batch, env) as child:
                        local = Path(child['BLOOD_PKG_CACHE']) / 'git'
                        self.assertEqual([p.name for p in local.iterdir()], [source.name])
                        alternate = (local / source.name / 'objects/info/alternates').read_text().strip()
                        self.assertEqual(Path(alternate).resolve(), (source / 'objects').resolve())
                        self.assertEqual(git(local / source.name, 'rev-parse', 'probe'), tree)
                        with self.assertRaises(BlockingIOError):
                            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        raise RuntimeError('stopped')
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.assertFalse(batch.exists())
            self.assertEqual(git(source, 'rev-parse', 'probe'), tree)
            self.assertEqual(sentinel.read_text(), 'keep')
            self.assertEqual(env['BLOOD_PKG_CACHE'], str(mirrors.parent))

    def test_package_root(self):
        self.assertEqual(fixture_cache.packages({'XDG_CACHE_HOME': '/cache'}), '/cache/blood/v1/pkgs')
        self.assertEqual(fixture_cache.packages({'XDG_CACHE_HOME': './cache'}), str(Path.home() / '.cache/blood/v1/pkgs'))
        self.assertEqual(fixture_cache.packages({'BLOOD_CACHE_DIR': '/custom cache'}), '/custom cache/v1/pkgs')
        self.assertEqual(fixture_cache.packages({'BLOOD_CACHE_DIR': '/unused', 'BLOOD_PKG_CACHE': '/locked'}), '/locked')

    def test_starter_failure_or_changed_lock_retires_only_the_private_workspace(self):
        with TemporaryDirectory() as base:
            shared = Path(base)
            objects = shared / 'retain-objects'
            objects.mkdir()
            sentinel = objects / 'pre-existing'
            sentinel.write_bytes(b'ok')
            cli = shared / 'plasma'
            paths = []

            def execute(argv, cwd, env, check, timeout):
                self.assertTrue(check)
                if argv[0] == cli:
                    self.assertEqual(argv, [cli, 'new', 'demo', '--sqlite'])
                    self.assertEqual(env, {'PATH': ''})
                    self.assertFalse(any(p.exists() for p in paths))
                    paths.append(cwd)
                    (cwd / 'demo').mkdir()
                    (cwd / 'demo/package.lock').write_bytes(b'original')
                    return
                self.assertEqual(argv, ['blood', 'check', '--frozen'])
                self.assertEqual(cwd, paths[-1] / 'demo')
                self.assertEqual(Path(env['TMPDIR']), paths[-1])
                self.assertEqual(env['BLOOD_OBJ_CACHE'], str(objects))
                self.assertEqual(env['BLOOD_PKG_CACHE'], str(shared / 'v1/pkgs'))
                compiler = Path(env['BLOOD_CACHE_DIR'])
                self.assertEqual(compiler.parent, batch)
                paths.append(compiler)
                (compiler / 'compiler-output').touch()
                if len(paths) == 2:
                    raise subprocess.CalledProcessError(1, argv)
                (cwd / 'package.lock').write_bytes(b'changed')

            env = {'BLOOD_CACHE_DIR': str(shared), 'BLOOD_OBJ_CACHE': str(objects)}
            with patch.dict(os.environ, env, clear=True), fixture_cache.compiler_batch() as batch, \
                    patch('check_starters.subprocess.run', execute), redirect_stdout(StringIO()):
                with self.assertRaises(subprocess.CalledProcessError):
                    check_starters.check(cli, 'demo', ['--sqlite'], batch)
                with self.assertRaisesRegex(RuntimeError, 'demo changed its lockfile'):
                    check_starters.check(cli, 'demo', ['--sqlite'], batch)
                self.assertEqual(len(paths), 4)
                self.assertFalse(any(p.exists() for p in paths))
            self.assertEqual(list(shared.iterdir()), [objects])
            self.assertEqual(sentinel.read_bytes(), b'ok')

    def test_retire_private_workspaces_even_on_error(self):
        roots, compilers, objects = [], [], []
        with TemporaryDirectory() as base:
            shared = Path(base) / 'shared'
            shared.mkdir()
            sentinel = shared / 'keep'
            sentinel.write_text('retained')

            def execute(argv, cwd, env):
                self.assertEqual(cwd, replay.ROOT)
                self.assertEqual(argv, replay.command(('metadata',)))
                self.assertEqual(env['BLOOD_PKG_CACHE'], str(shared / 'v1/pkgs'))
                self.assertNotIn('BLOOD_DB', env)
                self.assertFalse(any(root.exists() for root in roots))
                job = Path(env['TMPDIR'])
                compiler = Path(env['BLOOD_CACHE_DIR'])
                self.assertFalse(any(p.exists() for p in compilers))
                self.assertTrue(job.is_dir() and compiler.is_dir())
                self.assertFalse(compiler.is_relative_to(job))
                self.assertEqual(compiler.parent.parent, shared)
                self.assertTrue(compiler.parent.name.startswith('plasma-replay-'))
                compilers.append(compiler)
                (compiler / 'link').symlink_to(shared, target_is_directory=True)
                roots.append(job)
                objects.append(Path(env['BLOOD_OBJ_CACHE']))
                objects[-1].mkdir(exist_ok=True)
                return SimpleNamespace(returncode=0 if len(roots) == 1 else 12)

            with patch.dict(os.environ, {'BLOOD_CACHE_DIR': str(shared), 'BLOOD_DB': str(shared)}, clear=True), \
                    patch('replay.subprocess.run', execute), redirect_stdout(StringIO()), \
                    self.assertRaisesRegex(SystemExit, 'status 12'):
                replay.run([('metadata',)] * 3)
            self.assertEqual(len(roots), 2)
            self.assertNotEqual(*roots)
            self.assertEqual(*objects)
            self.assertFalse(any(p.exists() for p in [*roots, *compilers, *objects]))
            self.assertEqual(list(shared.iterdir()), [sentinel])
            self.assertEqual(sentinel.read_text(), 'retained')


if __name__ == '__main__':
    unittest.main()
