"""Compare a portable Plasma command against its sources and all three offline guides.

Only Python, a compiled CLI and the checkout that produced it are required.
Keep this driver independent of Blood, Git, browsers and the comparison packages.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]


def variants():
    yield 'hello', []
    yield 'client', ['--client']
    yield 'sqlite', ['--sqlite']
    yield 'both', ['--sqlite', '--client']
    yield 's3', ['--s3']
    yield 's3-client', ['--s3', '--client']
    yield 's3-sqlite', ['--sqlite', '--s3']
    yield 's3-all', ['--client', '--s3', '--sqlite']
    for example in ('albums', 'stream', 'uploads', 'workspace'):
        yield example, ['--' + example]
    for example, last in (('weather', 7), ('airspace', 8)):
        for n in range(1, last + 1):
            yield f'{example}{n}', ['--' + example, '--lesson', str(n)]


def inventory(root):
    result = {}
    for path in sorted(root.rglob('*')):
        assert not path.is_symlink(), path
        if path.is_dir():
            continue
        assert path.is_file(), path
        name = path.relative_to(root).as_posix()
        assert not set(path.relative_to(root).parts) & {'.blood', '.git', 'bin', 'out', 'node_modules'}, name
        assert not re.search(r'(^|/)\.env($|\.)|\.sqlite|\.db($|-)', name), name
        result[name] = sha256(path.read_bytes()).hexdigest()
    return result


def same(project, name, source):
    assert (project / name).read_bytes() == source.read_bytes(), (project.name, name, source)


def expected_workspace(members):
    source_workspace = (ROOT / 'workspace.blood').read_bytes().decode()
    source_workspace, skipped = re.subn(r'^ +Grant \{ via: \["watch", "walk"\].*\n', '', source_workspace, flags=re.M)
    assert skipped == 1 and 'allow_ffi' not in source_workspace
    workspace = re.sub(r'members: \[.*?\]', 'members: ' + json.dumps(members), source_workspace)
    return workspace.encode()


def expected_lock(members):
    lock = (ROOT / 'package.lock').read_bytes().decode()
    for package, dependency in (('sqlite', 'bsqlite'), ('s3', 'xml'),
                                ('cli', 'watch'), ('cli', 'walk'), ('cli', 'git.config')):
        if package not in members:
            pin = r'    LockedDep \{\n      name: "' + re.escape(dependency) + r'"\n.*?\n    \}\n'
            lock, n = re.subn(pin, '', lock, flags=re.DOTALL)
            assert n == 1
    assert 'allow_ffi' not in lock
    return lock.encode()


def common(project, version, members):
    assert (project / 'PLASMA_VERSION').read_text() == version + '\n'
    assert not (project / 'LICENSE').exists()
    same(project, 'licenses/Plasma.txt', ROOT / 'LICENSE')
    same(project, 'AGENTS.md', ROOT / 'tutorial/AGENTS.md.in')
    for path in ('.gitignore', '.gitattributes'):
        same(project, path, ROOT / path)
    for path in ('.agents/skills', 'licenses/blood', 'runtime'):
        assert inventory(project / path) == inventory(ROOT / path) != {}, path
    for path in ('client', 'sqlite', 's3'):
        if path in members:
            assert inventory(project / path) == inventory(ROOT / path) != {}, path
        else:
            assert not (project / path).exists(), path
    assert (project / 'workspace.blood').read_bytes() == expected_workspace(members), project.name
    assert sorted(p.parent.name for p in project.glob('*/package.blood')) == sorted(members)
    assert (project / 'package.lock').read_bytes() == expected_lock(members)
    entry = (project / members[-1] / 'package.blood').read_text()
    assert ('"plasma.s3"' in entry) == ('s3' in members)


def sky(project, lesson, guides):
    template = ROOT / 'tutorial/airspace'
    same(project, 'public/tutorial.html', guides / 'airspace.html')
    catalogue = (project / 'airspace/catalogue.blood').read_text()
    assert f'const LESSON: u64 = {lesson}\n' in catalogue
    files = json.loads(catalogue.split('Vec<str> {', 1)[1].rsplit('}', 1)[0])
    actual = {f'{d}/{n}' for d in ('data', 'public') for n in inventory(project / d)}
    assert len(files) == len(actual) and set(files) == actual
    actual.remove('public/tutorial.html')
    for name in actual:
        same(project, name, template / name)
    assert {n for n in actual if n.startswith('data/tracks-')} == {
        f'data/tracks-{i}.gz' for i in range(12 if lesson >= 4 else 0)
    }
    assert ('public/parts.js' in actual) == (lesson >= 4)
    for first, path in [(2, 'public/replay.js'), (3, 'public/feed.js'),
                        (4, 'public/exposure.js'), (5, 'public/flight.js'),
                        (6, 'public/recordings.js'), (7, 'public/qr.js'), (7, 'public/pair.js')]:
        assert (path in actual) == (first <= lesson), (lesson, path)
    main = {1: 'first', 2: 'atlas'}.get(lesson, 'main')
    host = 'connected' if lesson < 7 else 'shared'
    for module in (project / 'airspace').glob('*.blood'):
        if module.stem != 'catalogue':
            source = {'main': main, 'host': host}.get(module.stem, module.stem)
            if module.stem != 'package' or lesson >= 3:
                same(project, 'airspace/' + module.name, template / f'airspace/{source}.blood.in')
    if lesson == 8:
        expected = {f'{d}/{n}' for d in ('data', 'public') for n in inventory(template / d)}
        assert expected == actual, (expected - actual, actual - expected)


def folio(project, guides):
    template = ROOT / 'tutorial/workspace'
    same(project, 'README.md', template / 'README.md')
    same(project, 'data/seed.json', template / 'data/seed.json')
    assert set(inventory(project / 'data')) == {'seed.json'}
    sources = inventory(template / 'app')
    assert all(n.endswith('.blood.in') for n in sources)
    modules = inventory(project / 'app')
    modules.pop('package.blood')
    same(project, 'app/route_map.blood', ROOT / 'tutorial/route_map.blood.in')
    modules.pop('route_map.blood')
    assert modules == {n.removesuffix('.in'): digest for n, digest in sources.items()}
    manifest = (project / 'app/package.blood').read_text()
    assert '"plasma.sqlite"' in manifest and '"plasma.client"' not in manifest
    assert 'Dep { name: "http", source: .Blood,' in manifest
    assert 'Dep { name: "tls", source: .Blood, caps: [.Fs] }' in manifest
    catalogue = (project / 'app/assets.blood').read_text()
    paths = re.findall(r'"([^"]+)"', catalogue)
    public = inventory(project / 'public')
    assert len(paths) == len(public) and set(paths) == set(public)
    same(project, 'public/tutorial.html', guides / 'folio.html')
    public.pop('tutorial.html')
    assert public == inventory(template / 'public') != {}


def check(cli, guides, root):
    def generate(name, args):
        output = subprocess.check_output(
            [cli, 'new', name, *args], cwd=root, env={'PATH': ''}, stderr=subprocess.PIPE, timeout=60
        )
        assert b'blood pkg fetch, then plasma dev' in output, output
        if name == 'workspace':
            assert b'Folio created in workspace' in output and b'open /tutorial' in output, output
        return root / name

    def reject(*args):
        result = subprocess.run([cli, 'new', 'bad', *args], cwd=root,
                                env={'PATH': ''}, capture_output=True, timeout=10)
        assert result.returncode > 0 and not (root / 'bad').exists(), args

    help_text = subprocess.check_output([cli, '--help'], env={'PATH': ''}, text=True)
    assert 'plasma new DIR --workspace' in help_text
    compiler = re.search(r'toolchain: "([^"]+)"', (ROOT / 'workspace.blood').read_text())[1]
    assert help_text.splitlines()[0] == f'Plasma · Blood {compiler}'
    for guide in ('folio', 'airspace', 'tutorial'):
        assert f'Blood {compiler}' in (guides / f'{guide}.html').read_text(), guide
    version = subprocess.check_output([cli, '--version'], env={'PATH': ''}, text=True).strip()
    assert f'const PLASMA_VERSION: str = "{version}"' in (ROOT / 'cli/compiler.blood').read_text()
    combined = {}
    for name, args in variants():
        project = generate(name, args)
        lesson = int(args[-1]) if '--lesson' in args else 0
        if '--airspace' in args:
            module, binary = 'airspace', 'airspace'
            client = sqlite = lesson >= 3
            sky(project, lesson, guides)
        elif '--weather' in args:
            module, binary = 'cirrus', 'weather'
            client, sqlite = lesson >= 2, lesson >= 5
            same(project, 'README.md', ROOT / 'tutorial/weather.md')
            same(project, 'public/tutorial.html', guides / 'tutorial.html')
            if lesson == 1:
                main = 'tutorial/first.blood.in'
            elif lesson < 6:
                main = 'tutorial/reader-main.blood.in'
            else:
                main = 'cirrus/main.blood'
            same(project, 'cirrus/main.blood', ROOT / main)
            assert (project / 'cirrus/notes.blood').exists() == (lesson >= 6)
            if lesson == 7:
                assert inventory(project / 'cirrus') == inventory(ROOT / 'cirrus')
                for path in ('data/cities.json', 'data/forecast.json', 'data/history.csv.gz',
                             'shared/shell.html', 'public/weather.css', 'public/weather.js'):
                    same(project, path, ROOT / path)
        elif name == 'workspace':
            module, binary = 'app', 'app'
            client, sqlite = False, True
            folio(project, guides)
        else:
            module, binary = 'app', 'app'
            client = '--client' in args
            sqlite = '--sqlite' in args or name == 'albums'
            example = name if name in ('albums', 'stream', 'uploads') else 'hello'
            entry = 'hello.blood.in' if example == 'hello' else example + '/main.blood.in'
            same(project, 'app/main.blood', ROOT / 'tutorial' / entry)
        assert json.loads((project / 'plasma.json').read_bytes()) == {
            'entry': module + '.main', 'binary': binary, 'lesson': lesson
        }
        members = ['runtime'] + (['client'] if client else []) + (['sqlite'] if sqlite else []) + (['s3'] if '--s3' in args else []) + [module]
        basic = module == 'app' and name not in ('albums', 'stream', 'uploads', 'workspace')
        entry = 'tutorial/hello-routes.blood.in' if basic else 'tutorial/route_map.blood.in'
        source = {'app': entry, 'airspace': 'tutorial/airspace/airspace/route_map.blood.in',
                  'cirrus': 'cirrus/route_map.blood'}[module]
        same(project, module + '/route_map.blood', ROOT / source)
        common(project, version, members)
        files = inventory(project)
        combined.update({name + '/' + n: digest for n, digest in files.items()})
        print(name, len(files), 'files')
    for example, last in (('weather', 7), ('airspace', 8)):
        default = generate(example, ['--' + example])
        assert inventory(default) == inventory(root / f'{example}{last}')
        for args in (['--lesson', '0'], ['--lesson', str(last + 1)], ['--client']):
            reject('--' + example, *args)
    for flag in ('--client', '--sqlite', '--s3', '--weather', '--airspace', '--albums', '--stream', '--uploads', '--workspace'):
        reject('--workspace', flag)
        reject(flag, '--workspace')
    reject('--s3', '--s3')
    reject('--workspace', '--lesson', '1')
    print(len(list(variants())), 'variants,', len(combined), 'files')
    print('Generated inventory SHA-256', sha256(json.dumps(combined, sort_keys=True).encode()).hexdigest())


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', type=Path, default=ROOT / 'bin/plasma')
    parser.add_argument('--guides', type=Path, default=ROOT / 'bin')
    opts = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-starters-') as temp:
        check(opts.cli.resolve(strict=True), opts.guides.resolve(strict=True), Path(temp))
