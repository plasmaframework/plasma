"""Exercise the portable CLI on real projects from inside and below their root."""
import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from differential import PARITY
from server import ROOT

CLI = ROOT / 'bin/plasma'


def call(cwd, *args, clean=False, private=False, status=0):
    env = {k: v for k, v in os.environ.items() if not k.startswith(('FOLIO_', 'PLASMA_'))}
    if clean:
        env['PATH'] = ''
    if private:
        env['FOLIO_PRIVATE'] = '1'
    result = subprocess.run([CLI, *args], cwd=cwd, capture_output=True, text=True, timeout=180, env=env)
    assert result.returncode == status, (args, result)
    if status and not result.stdout:
        assert result.stderr.strip(), args
    return result


def read(cwd, *args, **opts):
    result = call(cwd, *args, '--json', **opts)
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise AssertionError(result) from exc


def check(parent):
    reference = parent / 'reference'
    reference.mkdir()
    before = json.loads(subprocess.check_output(
        ['node', PARITY / 'blood-cli-project.mjs', reference], timeout=60))
    name = 'New album'
    created = call(parent, 'new', name, clean=True)
    app = parent / name
    deep = app / 'tools' / 'nested'
    deep.mkdir(parents=True)
    path = app / 'app/route_map.blood'
    original = path.read_bytes()
    lock = (app / 'package.lock').read_bytes()
    report = read(deep, 'doctor', '--strict', clean=True)
    initial = read(deep, 'routes')
    table = call(deep, 'routes', '--table')
    assert table.stdout.startswith('METHOD'), table
    for data in [report, initial]:
        assert data['appRoot'] == str(app) and data['routesFile'] == str(path), data
    assert not report['findings'] and not (app / 'bin').exists()
    options = []
    for flags in [('--table', '--json'), ('--verbose', '--json'), ('--no-headers',), ('--unknown',)]:
        bad = call(deep, 'routes', *flags, status=1, clean=True)
        assert 'Cannot run blood' not in bad.stderr
        options.append(bad.returncode)
    call(deep, 'doctor', '--strict', '--no-strict', status=1, clean=True)
    path.rename(path.with_suffix('.saved'))
    diagnosis = read(deep, 'doctor', '--strict', status=1, clean=True)
    assert not path.exists()
    assert 'doctor' in call(deep, 'routes', status=1, clean=True).stderr
    repaired = read(deep, 'doctor', '--fix', clean=True)
    assert path.read_bytes() == original and not repaired['remainingFindings']
    again = read(deep, 'doctor', '--fix', '--strict', clean=True)
    assert not again['appliedFixes']
    assert read(deep, 'routes') == initial
    rows = [{k: row[k] for k in ('key', 'name', 'kind', 'method', 'pattern', 'children')} for row in initial['tree']]
    assert all(row['owner'] == {'kind': 'directory', 'path': 'app', 'exists': True} for row in initial['tree'])
    seen = dict(statuses=[created.returncode, 0, 0, table.returncode, *options, 1, 0, 0, 0],
                suites=[[s['name'], s['status']] for s in report['suites']],
                issue=diagnosis['findings'][0]['code'], repair=repaired['appliedFixes'][0]['code'], routes=rows)
    assert seen == before, (before, seen)
    plain = call(deep, 'routes', '--table', '--no-headers', '--verbose')
    assert plain.stdout.splitlines() == ['GET  /  home  app', 'GET  /hello/:name  greeting  app']
    # Neither requests nor a hardcoded manifest drive the catalogue.
    text = path.read_text()
    code = '    routes.group("/bands/:id", "bands") { mut r => r.form("/edit", "edit") }\n'
    path.write_text(text.replace('    routes\n}', code + '    routes\n}'))
    branch = read(deep, 'routes')['tree'][-1]
    assert branch['key'] == 'bands' and branch['kind'] == 'group'
    leaves = branch['children'][0]['children']
    assert [(n['method'], n['pattern'], n['name']) for n in leaves] == [
        ('GET', '/bands/:id/edit', 'bands.edit.index'), ('POST', '/bands/:id/edit', 'bands.edit.action')]
    assert '    action  POST /bands/:id/edit' in call(deep, 'routes').stdout
    path.write_text(text.replace('"/hello/:name"', '"invalid"'))
    assert 'Invalid route' in call(deep, 'routes', status=1).stderr
    assert (app / 'package.lock').read_bytes() == lock
    assert not list(app.rglob('*.sqlite*'))
    path.write_text('not a valid entry')
    bad = read(deep, 'doctor', '--strict', '--fix', clean=True, status=1)
    assert not bad['appliedFixes'] and path.read_text() == 'not a valid entry'
    path.unlink()
    if os.name != 'nt':
        outside = parent / 'outside'
        outside.write_bytes(original)
        path.symlink_to(outside)
        call(deep, 'doctor', '--strict', '--fix', clean=True, status=1)
        assert path.is_symlink() and outside.read_bytes() == original
        path.unlink()
    (deep / 'plasma.json').write_text('{}')
    call(deep, 'doctor', '--fix', status=1, clean=True)
    assert not path.exists()
    (deep / 'plasma.json').unlink()
    (app / 'package.lock').unlink()
    bad = read(deep, 'doctor', '--strict', '--fix', clean=True, status=1)
    assert not bad['appliedFixes'] and not path.exists()
    print('12 paired command outcomes, three suites, restoration and named routes matched')
    print('Edits, dynamic groups, invalid routes, nested projects and refused repairs passed')


def examples(parent):
    plans = [
        ('albums', ['--albums'], '/albums/:id'), ('uploads', ['--uploads'], '/store'),
        ('stream', ['--stream'], '/sailings.csv'), ('workspace', ['--workspace'], '/api/pages'),
        ('first', ['--weather', '--lesson', '1'], '/'), ('cirrus', ['--weather'], '/api/notes'),
        ('airspace', ['--airspace'], '/api/room'),
    ]
    for name, flags, marker in plans:
        call(parent, 'new', name, *flags, clean=True)
        app = parent / name
        result = read(app, 'doctor', '--strict', clean=True)
        path = Path(result['routesFile'])
        original = path.read_bytes()
        path.unlink()
        read(app, 'doctor', '--strict', '--fix', clean=True)
        assert path.read_bytes() == original
        tree = read(app, 'routes')['tree']
        assert any(row.get('pattern') == marker for row in tree), (name, tree)
        if name == 'workspace':
            assert all(row.get('pattern') != '/admin' for row in tree)
            assert any(row.get('pattern') == '/admin' for row in read(app, 'routes', private=True)['tree'])
        assert not list(app.rglob('*.sqlite*')), name
        print(name, len(tree), 'root entries, repaired without starting a server')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    parser = argparse.ArgumentParser()
    parser.add_argument('--examples', action='store_true')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='plasma-inspection-') as folder:
        (examples if args.examples else check)(Path(folder).resolve())
