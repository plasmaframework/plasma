"""Check local database selection and Connector/C library discovery without Docker."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from disposable_docker import fixture_image
from mysql import environment


class FixtureSelection(unittest.TestCase):
    @patch.dict(os.environ, {'DOCKER_HOST': 'unix:///var/run/docker.sock'}, clear=True)
    def test_immutable_override_for_one_engine(self):
        image = 'sha256:' + 'a9' * 32
        self.assertEqual(fixture_image('mysql', 'original'), 'original')
        os.environ['PLASMA_MYSQL_FIXTURE_IMAGE'] = image
        self.assertEqual(fixture_image('mysql', 'original'), image)
        self.assertEqual(fixture_image('postgres', 'other'), 'other')
        for bad in ('', 'mysql:8.4', image[7:], image[:-1], image + '\n', 'sha256:' + 'g' * 64):
            with self.subTest(image=bad), self.assertRaises(ValueError):
                os.environ['PLASMA_MYSQL_FIXTURE_IMAGE'] = bad
                fixture_image('mysql', 'original')

    @patch.dict(os.environ, {'DOCKER_HOST': 'tcp://test.invalid:1234'}, clear=True)
    def test_local_context_required_even_with_image_id(self):
        os.environ['PLASMA_POSTGRES_FIXTURE_IMAGE'] = 'sha256:' + 'b' * 64
        with self.assertRaises(RuntimeError):
            fixture_image('postgres', 'original')
        os.environ.update(DOCKER_CONTEXT='another', DOCKER_HOST='unix:///var/run/docker.sock')
        with patch.object(subprocess, 'check_output', return_value='ssh://test.invalid\n') as inspect:
            with self.assertRaises(RuntimeError):
                fixture_image('postgres', 'original')
            inspect.assert_called_once()

    @patch.dict(os.environ, {'LD_LIBRARY_PATH': '/previous'}, clear=True)
    @patch.object(sys, 'platform', 'linux')
    def test_private_connector_directory(self):
        with TemporaryDirectory(prefix='connector-paths-') as tmp:
            lib = Path(tmp) / 'libmariadb.so'
            self.assertNotIn('MARIADB_PLUGIN_DIR', environment(lib))
            for relative in ('libmariadb3/plugin', 'mariadb/plugin'):
                folder = Path(tmp) / relative
                folder.mkdir(parents=True)
                self.assertEqual(environment(lib)['MARIADB_PLUGIN_DIR'], str(folder))
            os.environ['MARIADB_PLUGIN_DIR'] = '/custom'
            env = environment(lib)
            self.assertEqual(env['MARIADB_PLUGIN_DIR'], '/custom')
            self.assertEqual(env['LD_LIBRARY_PATH'], tmp + os.pathsep + '/previous')
            self.assertEqual(os.environ['LD_LIBRARY_PATH'], '/previous')


if __name__ == '__main__':
    unittest.main()
