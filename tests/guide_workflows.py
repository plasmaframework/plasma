"""Replay the pinned guides in private consumers served by a native Blood app."""
import argparse
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from controls import locked
from differential import generated
from module_packages import fixtures, install, packages
from parity import inventory
from server import serve

CHAPTERS = {
    '01': ('parity/blood-start-guide.mjs',),
    '02': (
        'parity/blood-controllers-guide.mjs',
        'parity/guide-controller-scopes.test.mjs',
    ),
    '03': ('parity/blood-request-guide.mjs',),
    '04': ('parity/blood-rendering-guide.mjs',),
    '05': (
        'parity/blood-interactivity-guide.mjs',
        'parity/component-prefetch.test.mjs',
        'parity/mixin-contract.test.mjs',
        'parity/mixin-tasks.test.mjs',
        'parity/mixin-moves.test.mjs',
        'parity/mixin-recovery.test.mjs',
    ),
    '06': (
        'parity/blood-frames-guide.mjs',
        'parity/guide-frame-failures.test.mjs',
    ),
    '08': ('parity/blood-data-guide.mjs',),
    '09': ('parity/blood-forms-guide.mjs',),
    '10': (
        'parity/blood-security-guide.mjs',
        'parity/auth-middleware-api.test.mjs',
        'parity/auth-package-api.test.mjs',
        'parity/session-cache-api.test.mjs',
        'parity/session-cookie-api.test.mjs',
        'parity/guide-controller-scopes.test.mjs',
        'parity/origin-api.test.mjs',
    ),
    '11': (
        'parity/blood-files-guide.mjs',
        'parity/tar-package-api.test.mjs',
        'parity/multipart-package-api.test.mjs',
    ),
    '12': (
        'parity/blood-errors-guide.mjs',
        'parity/guide-frame-failures.test.mjs',
        'parity/package-router-lifetime.test.mjs',
        'parity/package-render-recheck.test.mjs',
        'parity/package-render-lifetime.test.mjs',
        'parity/server-stream.test.mjs',
        'parity/server-stream-review.test.mjs',
        'parity/mixin-tasks.test.mjs',
        'parity/mixin-recovery.test.mjs',
    ),
    '13': ('parity/blood-testing-guide.mjs',),
    '14': ('parity/blood-tooling-guide.mjs',),
    '15': (
        'parity/blood-production-guide.mjs',
        'parity/node-fetch-server.test.mjs',
        'parity/server-stream.test.mjs',
        'parity/server-stream-review.test.mjs',
    ),
}
EXTRAS = ('parity/ui-fixture.mjs', 'parity/blood-workflows.mjs', 'parity/fetch-host-reference.mjs',
          'parity/render-recheck.mjs', 'parity/router-method-work.mjs', 'parity/blood-production-host.ts')


def run_data(oracle, env):
    # Database apps receive no external application URL. Each invocation
    # starts its own server, with separate candidate and reference databases.
    from mysql import fixture as mysql
    from postgres import fixture as postgres

    def compare(engine, port, password, sql, public_key=''):
        config = dict(env, PLASMA_GUIDE_DB=engine, PLASMA_GUIDE_PORT=str(port),
                      PLASMA_GUIDE_PASSWORD=password, PLASMA_GUIDE_PUBLIC_KEY=public_key)
        subprocess.run(['node', '--test', *CHAPTERS['08']], cwd=oracle,
                       env=config, check=True, timeout=150)
        schema = "current_schema()" if engine == 'postgres' else "database()"
        for name in ('plasma_reference', 'plasma_candidate'):
            assert sql('SELECT count(*) FROM data_table_migrations;', name) == '0'
            assert sql(f"SELECT count(*) FROM information_schema.tables WHERE table_schema = {schema} "
                       "AND table_name IN ('albums','tracks');", name) == '0'

    with postgres() as (urls, sql):
        address = urlsplit(urls['plasma_reference'])
        assert address.hostname == '127.0.0.1'
        compare('postgres', address.port, address.password, sql)
    with mysql() as (settings, sql):
        compare('mysql', settings['PLASMA_MYSQL_PORT'], settings['PLASMA_MYSQL_PASSWORD'],
                sql, settings['PLASMA_MYSQL_PUBLIC_KEY'])


def run_bucket(root, oracle, env):
    from s3 import bucket_server
    with bucket_server(root) as details:
        config = dict(env, PLASMA_GUIDE_BUCKET='1', **details)
        subprocess.run(['node', '--test', '--test-name-pattern=^11 S3', CHAPTERS['11'][0]],
                       cwd=oracle, env=config, check=True, timeout=100)


def run(root, chapters, engine, databases, s3):
    locked()
    inventory(installed=True)
    output = packages(root)
    install(root, output)
    selected = list(dict.fromkeys(file for n in chapters for file in CHAPTERS[n]))
    if engine:
        # Additional standalone checks always run their full browser matrix.
        selected = [file for file in selected if file.startswith('parity/blood-')]
    oracle = fixtures(root, output, EXTRAS + tuple(selected))
    with generated('guide_host', ['runtime/browser.blood']) as app:
        with serve(app, app / 'bin/app', clean_path=True, name='Guide', check_exit=True) as origin:
            env = dict(os.environ, PLASMA_TEST_PACKAGES=str(root), PLASMA_GUIDE_ORIGIN=origin,
                       PLASMA_GUIDE_APP=str(app), PLASMA_GUIDE_ENGINE=engine)
            for key in ('DATABASE_URL', 'PLASMA_GUIDE_DB', 'PLASMA_GUIDE_PORT',
                        'PLASMA_GUIDE_PASSWORD', 'PLASMA_GUIDE_PUBLIC_KEY'):
                env.pop(key, None)
            for key in ('PLASMA_GUIDE_BUCKET', 'PLASMA_TEST_S3', 'PLASMA_TEST_ACCESS', 'PLASMA_TEST_SECRET',
                        'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN'):
                env.pop(key, None)
            dependencies = {'11': ('sharp', 'date-fns'), '13': ('vite',)}
            required = [dep for n in chapters for dep in dependencies.get(n, ())]
            if required:
                default = Path(__file__).resolve().parent / 'guide-packages/node_modules'
                packages_dir = Path(env.get('PLASMA_GUIDE_MODULES', default)).resolve()
                if not all((packages_dir / dep / 'package.json').is_file() for dep in required):
                    raise RuntimeError('Guide dependencies need npm ci --prefix tests/guide-packages --include=dev --ignore-scripts')
                env['PLASMA_GUIDE_MODULES'] = str(packages_dir)
            # One writer owns the app's three static files at a time.
            subprocess.run(['node', '--test', '--test-concurrency=1', *selected], cwd=oracle,
                           env=env, check=True, timeout=300 * len(chapters))
    if databases:
        run_data(oracle, env)
    if s3:
        run_bucket(root, oracle, env)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chapter', choices=CHAPTERS, action='append')
    parser.add_argument('--engine', choices=['chromium', 'firefox', 'webkit'], default='')
    parser.add_argument('--databases', action='store_true', help='also run chapter 08 with disposable PostgreSQL and MySQL')
    parser.add_argument('--s3', action='store_true', help='exercise chapter 11 with a fresh MinIO bucket')
    args = parser.parse_args()
    if args.s3 and args.chapter and '11' not in args.chapter:
        parser.error('--s3 requires chapter 11')
    if args.databases and args.chapter and '08' not in args.chapter:
        parser.error('--databases requires chapter 08')
    with TemporaryDirectory(prefix='plasma-guides-') as temp:
        run(Path(temp).resolve(), args.chapter or CHAPTERS, args.engine, args.databases, args.s3)
