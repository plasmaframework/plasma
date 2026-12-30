"""Use an installed MariaDB Connector/C for one Blood command."""
import os
from pathlib import Path
import shlex
import shutil
import signal
import subprocess
import sys


def pkg(option):
    return subprocess.check_output(['pkg-config', option, 'libmariadb'], text=True, timeout=10).strip()


def installed():
    if sys.platform not in ('darwin', 'linux'):
        raise SystemExit('This adapter currently builds on macOS and Linux')
    library = 'libmariadb.dylib' if sys.platform == 'darwin' else 'libmariadb.so'
    includes = [Path(arg[2:]) for arg in shlex.split(pkg('--cflags-only-I')) if arg.startswith('-I')]
    libs = [Path(arg[2:]) for arg in shlex.split(pkg('--libs-only-L')) if arg.startswith('-L')]
    for paths, key in ((includes, 'includedir'), (libs, 'libdir')):
        base = pkg('--variable=' + key)
        if base:
            paths.append(Path(base))
    header = next((path for path in includes if (path / 'mariadb_stmt.h').is_file()
                   and (path / 'mysql.h').is_file()), None)
    shared = next((path / library for path in libs if (path / library).is_file()), None)
    if not header or not shared:
        raise SystemExit('Install MariaDB Connector/C development files and check PKG_CONFIG_PATH')
    return header, shared


def environment(library):
    env = os.environ.copy()
    key = 'DYLD_LIBRARY_PATH' if sys.platform == 'darwin' else 'LD_LIBRARY_PATH'
    env[key] = os.pathsep.join([str(library.parent), *filter(None, env.get(key, '').split(os.pathsep))])
    # Debian and Ubuntu put the bundled authentication plugins below
    # libmariadb3. A private extraction may be outside the compiled prefix.
    for folder in ('mariadb/plugin', 'libmariadb3/plugin'):
        plugins = library.parent / folder
        if plugins.is_dir():
            env.setdefault('MARIADB_PLUGIN_DIR', str(plugins))
            break
    return env


def main(args):
    package = Path(__file__).resolve().parent / 'mysql'
    if args[:1] == ['--package'] and len(args) >= 2:
        package, args = Path(args[1]).resolve(), args[2:]
    tool = Path(args[0]).name if args else ''
    valid = tool == 'blood' or (tool == 'plasma' and len(args) >= 2 and args[1] in {'build', 'test', 'dev'})
    if not valid or not (package / 'connector.c').is_file():
        raise SystemExit('Usage: python3 connector.py [--package path/to/mysql] blood COMMAND ...\n'
                         '   or: python3 connector.py [--package path/to/mysql] plasma build|test|dev ...')
    header, library = installed()
    # Blood accepts include_dirs and lib_dirs only inside the FFI package.
    # Own this directory exclusively and never overwrite a previous build.
    stage = package / '.connector'
    stage.mkdir()
    try:
        (stage / 'lib').mkdir()
        staged = stage / 'lib' / library.name
        shutil.copyfile(library, staged)
        if sys.platform == 'darwin':
            # The native test runner sanitises DYLD_LIBRARY_PATH. Resolve a
            # relocatable install name in this throwaway linker input only.
            names = subprocess.check_output(['otool', '-D', staged], text=True).splitlines()
            if len(names) >= 2 and names[1].startswith('@'):
                subprocess.run(['install_name_tool', '-id', library.resolve(), staged], check=True)
        elif sys.platform == 'linux' and os.environ.get('PLASMA_MYSQL_PRIVATE_CONNECTOR') == '1':
            # Blood's isolated native tests drop LD_LIBRARY_PATH. Link to
            # the selected private installation, never to this short-lived stage.
            if not shutil.which('patchelf'):
                raise SystemExit('Private Linux connector builds need patchelf on PATH')
            subprocess.run(['patchelf', '--set-soname', library.resolve(), staged], check=True)
        for source in header.rglob('*.h'):
            target = stage / 'include' / source.relative_to(header)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
        # Keep the stage for every rebuild and remove it on ordinary shutdown.
        with subprocess.Popen(args, env=environment(library)) as child:
            def forward(signum, _frame):
                child.send_signal(signum)

            previous = {sig: signal.signal(sig, forward) for sig in (signal.SIGINT, signal.SIGTERM)}
            try:
                return child.wait()
            finally:
                for sig, handler in previous.items():
                    signal.signal(sig, handler)
    finally:
        shutil.rmtree(stage)


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
