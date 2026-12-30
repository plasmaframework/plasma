"""Compare the shared completion language and run the native scripts in real shells."""
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from differential import ROOT, reference

PROGRAM = ROOT / 'bin/plasma'


def call(*args, error=False):
    run = subprocess.run([PROGRAM, 'completion', *args], capture_output=True, text=True,
                         timeout=10, env={'PATH': ''})
    assert run.returncode == int(error), (args, run)
    assert bool(run.stderr) == error and bool(run.stdout) != error, run
    return run.stdout


def complete(*words):
    return call('--', str(len(words)), 'plasma', *words)


def compare():
    inputs = [[name] for name in ('c', 'do', 'he', 'ne', 'ro', 'te', 've', '--ver', '-h', '-v')]
    for before in [
            ['routes'], ['routes', '--table'], ['routes', '--table', '--verbose'], ['routes', '--json'],
            ['routes', '--verbose'], ['doctor'], ['doctor', '--fix'], ['doctor', '--json'], ['doctor', '--invalid'],
            ['help'], ['completion'], ['completion', 'bash'], ['version'], ['unknown']]:
        for word in ('--n', '--st', '--j', '--t', '--v', '--f', 'co', 'ba', 'z', 'do', 'ro'):
            if word == '--n' and before[0] in ('help', 'completion', 'version'):
                continue  # The native global colour flag applies only to project inspectors.
            inputs.append([*before, word])
    inputs += [['new', name] for name in ('', 'dir', 'a b', './sub/')]
    for words, expected in zip(inputs, reference('blood-completion.mjs', inputs), strict=True):
        actual = complete(*words)
        assert actual == expected, (words, repr(actual), repr(expected))
    print(len(inputs), 'paired completion queries')
    assert complete('new', 'hello', '--client', '--') == 'mode:values\n--s3\n--sqlite\n'
    assert complete('new', 'hello', '--client', '--client', '') == 'mode:values\n'
    assert complete('new', 'a', '--airspace', '--lesson', '8') == 'mode:values\n8\n'
    assert complete('new', 'c', '--weather', '--lesson', '8') == 'mode:values\n'
    for name in ('version', '--version', '-v'):
        assert complete(name, '--b') == 'mode:values\n--blood\n'
        assert complete(name, '--blood', '') == 'mode:values\n'
        assert complete(name, 'invalid', '--b') == 'mode:values\n'
    assert complete('ty') == 'mode:values\ntypecheck\n'
    assert complete('typecheck', '--') == 'mode:values\n--all-errors\n--app\n--frozen\n--json\n--watch\n'
    assert complete('typecheck', '--app', '--a') == 'mode:values\n--all-errors\n'
    assert complete('typecheck', '--watch', '--w') == 'mode:values\n'
    assert complete('typecheck', '-k', '') == 'mode:values\n'
    assert complete('test', '--') == 'mode:values\n--app\n--fail-fast\n--frozen\n--json\n--list\n--release\n--watch\n'
    assert complete('test', '--app', '--w') == 'mode:values\n--watch\n'
    assert complete('test', '--watch', '--w') == 'mode:values\n'
    assert complete('test', '-k', '') == 'mode:none\n'
    assert complete('test', '-k', 'many words', '-k') == 'mode:values\n-k\n'
    assert complete('test', '--list', '--f') == 'mode:values\n--frozen\n'
    assert complete('test', '--release', '--l') == 'mode:values\n'
    assert complete('test', '--fail-fast', '--l') == 'mode:values\n'
    assert complete('test', '--app', '--a') == 'mode:values\n'
    assert complete('test', '--app', '--app', '') == 'mode:values\n'
    assert complete('test', '--release', '-k', 'x', '--f') == 'mode:values\n--fail-fast\n--frozen\n'
    assert complete('build', '--') == 'mode:values\n--frozen\n'
    assert complete('build', '--frozen', '') == 'mode:values\n'
    assert complete('build', '--port', '') == 'mode:values\n'
    assert complete('dev', '--port', '') == 'mode:none\n'
    assert complete('dev', '--frozen', '--port', '') == 'mode:none\n'
    assert complete('dev', '--frozen', '-') == 'mode:values\n--port\n'
    assert complete('dev', '--port', '0', '') == 'mode:values\n--frozen\n'
    assert complete('dev', '--port', '99999', '') == 'mode:values\n'
    assert complete('dev', '--port', '65535', '--frozen', '') == 'mode:values\n'
    assert complete('dev', '--frozen', '--frozen', '') == 'mode:values\n'
    assert complete('skills', 'show', 'plasma-r') == 'mode:values\nplasma-routes\n'
    assert complete('routes', '--table', '--no-') == 'mode:values\n--no-headers\n--no-color\n'
    assert complete('doctor', '--co') == 'mode:values\n--compiler\n'
    assert complete('doctor', '--compiler', '--co') == 'mode:values\n'
    assert complete('routes', '--co') == 'mode:values\n'
    assert complete('doctor', '--strict', '--no-s') == 'mode:values\n'
    assert call('--', '1', 'routes', '--v', 'ignored') == 'mode:values\n--verbose\n'
    assert call('--', '0', 'plasma') == 'mode:values\n'
    assert call('--', '9', 'plasma', 'dev') == 'mode:values\n--frozen\n--port\n'
    for flags in ([], ['fish'], ['bash', 'extra'], ['--'], ['--', 'bad'], ['--', '-1'], ['--', '18446744073709551616']):
        call(*flags, error=True)


def scripts(folder):
    (folder / 'plasma').symlink_to(PROGRAM)
    (folder / 'album titles').touch()
    (folder / 'plasma.json').write_text('unreadable project')
    for shell, code, expected in [
        ('bash', '''
source ./script
COMP_CWORD=2
COMP_WORDS=(plasma routes --ver)
_plasma_complete
printf '%s\n' "${COMPREPLY[@]}"
COMP_WORDS=(plasma new alb)
_plasma_complete
printf '%s\n' "${COMPREPLY[@]}"
''', '--verbose\nalbum titles\n'),
        ('zsh', '''
compdef() { :; }
compadd() { shift; print -rl -- "$@"; }
_files() { print 'files called'; }
source ./script
CURRENT=3
words=(plasma routes --ver)
_plasma_complete
words=(plasma new alb)
_plasma_complete
''', '--verbose\nfiles called\n'),
    ]:
        script = folder / 'script'
        script.write_text(call(shell))
        program = shutil.which(shell)
        assert program, shell
        args = [program, '--norc', '--noprofile'] if shell == 'bash' else [program, '-f']
        env = dict(PATH=str(folder), HOME=str(folder), LC_ALL='C')
        run = subprocess.run([*args, '-c', code], cwd=folder, env=env, text=True, capture_output=True, timeout=10)
        assert run.returncode == 0 and not run.stderr and run.stdout == expected, run
        assert (folder / 'plasma.json').read_text() == 'unreadable project'
        print(shell, 'word and file completions passed')


if __name__ == '__main__':
    compare()
    with TemporaryDirectory(prefix='plasma-completion-') as tmp:
        scripts(Path(tmp))
