"""Run the existing independent comparison inputs against native module bytes."""
import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from controls import ENGINES, locked
from differential import PARITY, browser_inputs, generated
from files import exchange
from server import ROOT, serve

SUITES = ('component', 'lifecycle', 'compatibility', 'spa', 'maps', 'registration', 'preloads', 'node')
TESTS = PARITY.parent / 'tests'
# Copy Node producers so relative imports resolve in this consumer.
ORACLES = ('parity/assert.test.mjs', 'parity/hot.test.mjs')
PAGES = ('parity/hydration-pages.mjs', 'parity/prop-pages.mjs')
# Node resolves a symlink's imports beside the original module. Keep this
# compiler in the consumer so it reads Blood's adapters and served hot runtime.
HOT = ('parity/hot-fixture.mjs', 'parity/compiler.mjs')
ADAPTERS = ('transform.mjs', 'hmr-loaders.mjs', 'node-components.mjs')


@contextmanager
def consumer():
    """Write the served files, without falling back to the reference source tree."""
    locked()
    with TemporaryDirectory(prefix='plasma-modules-') as directory:
        root = Path(directory)
        src, tests = root / 'src', root / 'parity'
        src.mkdir()
        tests.mkdir()
        (root / 'package.json').write_text('{"type":"module"}\n')
        (tests / 'node_modules').symlink_to(PARITY / 'node_modules', target_is_directory=True)
        with generated('browser', browser_inputs()) as app:
            with serve(app, app / 'bin/app', name='Browser', check_exit=True) as origin:
                status, _, data = exchange(origin, 'GET', '/modules')
                assert status == 200
                for name in json.loads(data):
                    assert re.fullmatch(r'[a-z-]+\.js', name)
                    status, headers, data = exchange(origin, 'GET', '/modules/' + name)
                    assert status == 200 and headers['content-type'] == 'text/javascript; charset=utf-8'
                    with (src / name).open('xb') as out:
                        out.write(data)
        print(len(list(src.iterdir())), 'modules from the generated Blood application', flush=True)
        yield root


def execute(root, args):
    print(*map(str, args), flush=True)
    subprocess.run(args, cwd=root, check=True, timeout=480)


def components(engines):
    # Run in the consumer so the shared browser driver serves ./src there.
    from playwright.sync_api import sync_playwright
    sys.path.insert(0, str(TESTS))
    import component_browser as driver
    assert driver.source == Path('src').resolve()
    with sync_playwright() as pw:
        for name in engines:
            with getattr(pw, name).launch() as browser:
                print(name, browser.version, flush=True)
                for script in ('assertions', 'components', 'style-browser', 'mixins', 'exits', 'recovery', 'hosts',
                               'interactive', 'attributes', 'hot-browser', 'browser-frames'):
                    driver.compare(browser, script)


def main():
    if not __debug__:
        raise SystemExit('Use normal Python')
    parser = argparse.ArgumentParser()
    parser.add_argument('--engine', choices=ENGINES)
    parser.add_argument('--suite', choices=SUITES, action='append')
    args = parser.parse_args()
    engines = (args.engine,) if args.engine else ENGINES
    suites = args.suite or SUITES
    with consumer() as root:
        for name in ADAPTERS:
            shutil.copyfile(ROOT / 'modules/adapters' / name, root / 'src' / name)
        for path in ORACLES + PAGES + HOT:
            shutil.copyfile(PARITY / Path(path).name, root / path)
        for file in PARITY.glob('*.mjs'):
            link = root / 'parity' / file.name
            if not link.exists():
                link.symlink_to(file)
        if 'node' in suites:
            execute(root, ['node', PARITY / 'blood-applications.mjs'])
            execute(root, ['node', '--test', *ORACLES])
        if 'component' in suites:
            execute(root, [sys.executable, '-Bu', Path(__file__).resolve(), '--components', *engines])
        if 'compatibility' in suites:
            execute(root, [sys.executable, '-Bu', Path(__file__).with_name('hydration_modes.py').resolve(), *engines])
        if 'lifecycle' in suites:
            for driver in ['hydration_lifecycle', 'frame_lifecycle', 'scheduler_browser', 'keyed_children',
                           'navigation_state']:
                execute(root, [sys.executable, '-Bu', TESTS / (driver + '.py'), '--engines', *engines])
            execute(root, [sys.executable, '-Bu', TESTS / 'navigation_state.py', '--url-commit', '--engines', *engines])
            execute(root, [sys.executable, '-Bu', TESTS / 'prop_browser.py'])
        for suite, driver in [('spa', 'spa_browser'), ('maps', 'import_maps'), ('registration', 'import_map_registration')]:
            selected = [e for e in engines if suite == 'spa' or e != 'firefox']
            if suite in suites and selected:
                execute(root, [sys.executable, '-Bu', TESTS / (driver + '.py'), '--engines', *selected])
        if 'maps' in suites:
            for script in ('map_navigation.py', 'map_urls.py'):
                execute(root, [sys.executable, '-Bu', Path(__file__).with_name(script).resolve(), *engines])
        if 'preloads' in suites:
            execute(root, [sys.executable, '-Bu', Path(__file__).with_name('preloads.py').resolve(), *engines])
        single = [name for name in ('maps', 'registration') if name in suites]
        if 'firefox' in engines and single:
            execute(root, [sys.executable, '-Bu', Path(__file__).with_name('single_map.py').resolve(), *single])


if __name__ == '__main__':
    if sys.argv[1:2] == ['--components']:
        components(sys.argv[2:])
    else:
        main()
