"""Compare styling, ANSI parsing, TTY settings, writes and process output."""
from itertools import product
import subprocess

from differential import compare, generated, native, reference


def row(names=(), value='Test', stdin=True, stdout=True, detect=None, colours=None, ci=None, term=None,
        no=None, force=None, x=-2.4, y=3.6, exceptional=False):
    return dict(names=list(names), value=value, stdin=stdin, stdout=stdout, detect=detect, colours=colours, ci=ci,
                term=term, no=no, force=force, x=x, y=y, exceptional=exceptional)


def cases(names):
    for name, enabled in product([*names, 'invalid', 'Bright', 'bgBright', ''], (True, False)):
        yield row([name], '🌧\x1b[0mclear\x1b[39m', colours=enabled)
        yield row([name, 'blue', 'bold', 'blue'], '\x1b[49m\x1b[22m', colours=enabled)
    for no, force, ci, term, tty in product((None, '', '0'), (None, '0', 'FALSE', 'Yes', '', '1'),
                                             (None, 'true', 'TRUE'), (None, 'dumb', 'screen'), (True, False)):
        yield row(['grey'], no=no, force=force, ci=ci, term=term, stdout=tty)
    for stdin, stdout, detect, colours in product((True, False), (True, False), (None, True, False), (None, True, False)):
        yield row(['bgGrey'], stdin=stdin, stdout=stdout, detect=detect, colours=colours)
    for x, y in product((-30.5, -1.9, -0.5, 0, 1.25, 1e21), (-1, 0.4, 2, 900)):
        yield row(x=x, y=y)
    yield row(exceptional=True)
    for start, finish in product(['', '🌦\x1b[', '\x1b]', 'before\x1b]8;;https://example.org', '\x1b\x1b[', '\x1b[?'],
                                 ['\x07end', '\x1b\\ok', '\x1b[0m', '\x1b]open\n\x07', '1;2;3m', '12  @', '中', '25l', '1']):
        yield row(value=start + finish)
    yield row(value='\x1b]' * 1024 + '\x1b[35m')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    names = reference('blood-terminal.mjs', [])['names']
    rows = list(cases(names))
    assert len(names) == 43 and len(rows) == 628, len(rows)
    expected = reference('blood-terminal.mjs', rows)['result']
    with generated('terminal', ['runtime/terminal.blood']) as app:
        print(compare(rows, expected, native(app, rows)), 'terminal observations matched Remix 3.5.0')
        for env in ({}, {'FORCE_COLOR': '1'}, {'FORCE_COLOR': '1', 'NO_COLOR': ''}, {'TERM': 'dumb'}):
            run = subprocess.run([app / 'bin/app'], cwd=app, env=dict(env, PATH=''), capture_output=True,
                                 timeout=5, check=True)
            ref = reference('blood-terminal.mjs', [row(['blue'], 'live', stdin=False, stdout=False,
                                                      no=env.get('NO_COLOR'), force=env.get('FORCE_COLOR'),
                                                      term=env.get('TERM'))])['result'][0]
            assert run.stdout == ref['out'].replace('test', ref['formatted']).encode()
            assert run.stderr == ref['err'].encode()
        print('Four process environments matched on stdout and stderr')
