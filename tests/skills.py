"""Exercise the portable CLI, project-local installation and skill examples."""

import os
import re
import shutil
import subprocess
from pathlib import Path
from urllib.request import urlopen

from fixture_cache import temporary_project
from server import serve

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ('plasma-start', 'plasma-routes', 'plasma-data')
FOLDER = Path('.agents/skills')
GUIDE = Path('AGENTS.md')


def command(cli, cwd, *args, ok=True):
    # Setup and discovery should work with just the one installed executable.
    env = dict(os.environ, PATH='') if args[0] in ('skills', 'new', 'lesson') else None
    run = subprocess.run(
        [cli, *args], check=False, cwd=cwd, env=env, capture_output=True, timeout=600
    )
    assert (run.returncode == 0) == ok, (args, run.returncode, run.stdout, run.stderr)
    return run.stdout


def path(name):
    return FOLDER / name / 'SKILL.md'


def check_bundle(cli, tmp):
    listing = command(cli, tmp, 'skills', 'list')
    assert command(cli, tmp, 'skills') == listing
    assert {p.parent.name for p in (ROOT / FOLDER).glob('*/SKILL.md')} == set(SKILLS)
    for name in SKILLS:
        assert name.encode() in listing
        document = command(cli, tmp, 'skills', 'show', name)
        assert document == (ROOT / path(name)).read_bytes()
        assert document.startswith(f'---\nname: {name}\ndescription: '.encode())
    for args in [('install',), ('show', '../AGENTS.md'), ('show',), ('list', 'other'), ('other',)]:
        command(cli, tmp, 'skills', *args, ok=False)
    assert not (tmp / GUIDE).exists() and not (tmp / '.agents').exists()


def check_project(folder):
    instructions = (folder / GUIDE).read_text()
    assert instructions == (ROOT / 'tutorial/AGENTS.md.in').read_text()
    for name in SKILLS:
        file = path(name)
        assert file.as_posix() in instructions
        assert (folder / file).read_bytes() == (ROOT / file).read_bytes()


def check_install(cli, tmp):
    command(cli, tmp, 'new', 'plain')
    project = tmp / 'plain'
    check_project(project)
    saved = tmp / 'original'
    (project / '.agents').rename(saved)
    (project / GUIDE).rename(tmp / 'original.md')
    # An older app can opt in. Repeating the command makes no further writes.
    command(cli, project, 'skills', 'install')
    check_project(project)
    edited = project / GUIDE
    edited.write_text('Instructions from the app owner.\n')
    sample = project / path('plasma-start')
    stamp = sample.stat().st_mtime_ns
    command(cli, project, 'skills', 'install')
    assert sample.stat().st_mtime_ns == stamp
    assert edited.read_text() == 'Instructions from the app owner.\n'

    # A conflict anywhere in the set must stop the installation before writing.
    sample.rename(tmp / 'copy.md')
    custom = project / path('plasma-data')
    custom.write_text('Locally customised skill.\n')
    command(cli, project, 'skills', 'install', ok=False)
    assert not sample.exists() and custom.read_text() == 'Locally customised skill.\n'
    (project / '.agents').rename(tmp / 'custom')
    for i, item in enumerate(
        ('.agents', '.agents/skills', '.agents/skills/plasma-start', path('plasma-start'))
    ):
        dest = project / item
        target = tmp / f'target-{i}'
        if dest.name == 'SKILL.md':
            target.write_text('Leave this file alone.')
        else:
            target.mkdir()
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.symlink_to(target)
        command(cli, project, 'skills', 'install', ok=False)
        assert dest.is_symlink()
        assert not (project / path('plasma-data')).exists()
        if target.is_file():
            assert target.read_text() == 'Leave this file alone.'
        else:
            assert not list(target.iterdir())
        dest.unlink()
    command(cli, project, 'skills', 'install')
    assert edited.read_text() == 'Instructions from the app owner.\n'
    assert custom.read_bytes() == (ROOT / path('plasma-data')).read_bytes()

    command(cli, tmp, 'new', 'cirrus', '--weather', '--lesson', '1')
    weather = tmp / 'cirrus'
    check_project(weather)
    local = weather / path('plasma-start')
    local.write_text('Keep this local skill.\n')
    command(cli, weather, 'lesson', '2')
    assert local.read_text() == 'Keep this local skill.\n'


def check_examples(cli, tmp):
    command(cli, tmp, 'new', 'inventory', '--client', '--sqlite')
    app = tmp / 'inventory'
    check_project(app)
    for name, filename in [('plasma-routes', 'health'), ('plasma-data', 'import')]:
        text = (app / path(name)).read_text()
        (block,) = re.findall(r'```blood\n(.*?)```', text, re.DOTALL)
        assert block.count('test "') == 2, name
        (app / 'app' / f'{filename}_tests.blood').write_text(block)
    source = app / 'app/main.blood'
    routes = (app / path('plasma-routes')).read_text()
    additions = re.findall(r'`(routes\.add\([^\n`]*\)|if req\.route == [^\n`]*)`', routes)
    add, handle = additions
    catalogue = app / 'app/route_map.blood'
    catalogue.write_text(catalogue.read_text().replace('    routes\n}', f'    {add}\n    routes\n}}'))
    entry = 'fn greeting(req: plasma.Request) -> plasma.Response {'
    body = source.read_text()
    assert body.count(entry) == 1 and 'start of `greeting`' in routes
    source.write_text(body.replace(entry, f'{entry}\n    {handle}'))
    command(cli, app, 'test')
    command(cli, app, 'build')
    with serve(app, app / 'bin/app', name='Plasma', clean_path=True) as origin:
        with urlopen(origin + '/health', timeout=5) as response:
            assert response.status == 200 and response.read() == b'ok'
        with urlopen(origin + '/hello/Plasma', timeout=5) as response:
            assert b'Hello, Plasma' in response.read()


if __name__ == '__main__':
    with temporary_project('plasma-skills-') as directory:
        executable = Path(shutil.copy2(ROOT / 'bin/plasma', directory))
        check_bundle(executable, directory)
        check_install(executable, directory)
        check_examples(executable, directory)
        print('Portable skills, installation, lesson updates and all four guide tests passed.')
