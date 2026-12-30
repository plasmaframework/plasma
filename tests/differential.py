"""Run the same JSON inputs through a generated Blood app and a locked Node fixture."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from fixture_cache import compiler_batch, require_source
from server import ROOT

PARITY = ROOT / 'framework/parity'


def reference(name, data):
    return json.loads(subprocess.check_output(
        ['node', PARITY / name], input=json.dumps(data, allow_nan=False).encode(), timeout=30))


def browser_inputs():
    # The catalogue can stay unchanged when one of its ES modules changes.
    modules = sorted(path.relative_to(ROOT) for path in (ROOT / 'runtime').glob('browser*.blood'))
    for name in ('browser', 'browser_applications', 'browser_component'):
        assert Path(f'runtime/{name}.blood') in modules
    return modules


@contextmanager
def generated(name, modules=(), flags=(), guides=(), *, http=False, native_directory=False):
    """Keep all source and run data in the disposable project."""
    cli = ROOT / 'bin/plasma'
    with compiler_batch() as batch, TemporaryDirectory(prefix='plasma-' + name + '-') as temp:
        app = Path(temp).resolve() / 'probe'
        subprocess.run([cli, 'new', app.name, *flags], cwd=temp, check=True, timeout=90)
        for module in modules:
            require_source(app, module)
        shutil.copyfile(ROOT / f'tests/{name}.blood.in', app / 'app/main.blood')
        for guide, count in guides:
            blocks = re.findall(r'```blood\n(.*?)\n```', (ROOT / guide).read_text(), re.S)
            assert len(blocks) == count, guide
            with (app / 'app/main.blood').open('a') as source:
                source.write('\n' + '\n\n'.join(blocks) + '\n')
        if http:
            # Reuse the generated runtime's exact HTTP dependency and grants
            # for fixtures that configure their own loopback-only provider.
            deps = (app / 'runtime/package.blood').read_text().splitlines()
            network = [line for line in deps if 'Dep { name: "http"' in line or 'Dep { name: "tls"' in line]
            assert len(network) == 2
            dependency = '\n'.join(network)
            manifest = app / 'app/package.blood'
            manifest.write_text(manifest.read_text().replace('    deps: [\n', '    deps: [\n' + dependency + '\n'))
        if native_directory:
            # Only this disposable consumer opts in to the standard library's
            # directory descriptor API. Portable starters retain their grants.
            manifest = app / 'app/package.blood'
            shutil.copyfile(ROOT / 'adapters/posix/directories.blood', app / 'app/directories.blood')
            body = manifest.read_text()
            assert body.startswith('Package {') and 'ffi:' not in body
            manifest.write_text(body.replace('Package {', 'Package {\n    ffi: Ffi {}', 1))
        lock = (app / 'package.lock').read_bytes()
        # TMPDIR can be inside a checkout. Keep this private store under
        # Blood's cache, apart from the source and any caller-owned BLOOD_DB.
        env = dict(os.environ, BLOOD_DB=str(batch / 'store'))
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, env=env, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, env=env, check=True, timeout=600)
        assert lock == (app / 'package.lock').read_bytes()
        yield app


def native(app, data):
    args = json.dumps(data, separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    # Linux also limits the size of an individual argument. Each row is
    # independent, so split large lists without rebuilding the consumer.
    if len(args.encode()) > 112 * 1024 and isinstance(data, list) and len(data) > 1:
        middle = len(data) // 2
        return native(app, data[:middle]) + native(app, data[middle:])
    return json.loads(subprocess.check_output(
        [app / 'bin/app', args], cwd=app, env=dict(os.environ, PATH=''), timeout=30))


def compare(inputs, expected, actual):
    def serial(value):
        return json.dumps(value, sort_keys=True, allow_nan=False)

    differences = []
    for case, ref, observed in zip(inputs, expected, actual, strict=True):
        if serial(ref) == serial(observed):
            continue
        if isinstance(ref, dict) and isinstance(observed, dict) and ref.keys() == observed.keys():
            keys = [key for key in ref if serial(ref[key]) != serial(observed[key])]
            changes = {key: (ref[key], observed[key]) for key in keys}
        else:
            changes = (ref, observed)
        differences.append((case, changes))
    if differences:
        sample = differences if len(differences) <= 10 else differences[:5] + differences[-5:]
        raise AssertionError(f'{len(differences)} differences (expected, observed)\n' +
                             '\n'.join(repr(entry) for entry in sample))
    return len(inputs)
