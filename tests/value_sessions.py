"""Compare sessions across requests, independent stores and real shared files."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import stat
import subprocess
from uuid import UUID

from differential import compare, generated, native, reference


def row(*ops, store='memory', first=None, initial=None, keep=False, root=''):
    def operation(name, key='notice', item=None):
        return dict(kind=name, key=key, item=item)
    return dict(store=store, first=first, initial=initial, root=str(root), keep=keep, cache=None,
                operations=[operation(*op) if isinstance(op, tuple) else operation(op) for op in ops])


def cases(stores=('memory', 'cookie', 'files')):
    for store, keep, first in product(stores, (False, True), (None, '', 'unknown')):
        yield row('save', 'destroy', 'destroy', 'save', 'read', 'new', store=store, first=first, keep=keep)
        for value in [None, False, True, 0, '', '🌦', {'list': ['one', 2, None]}]:
            yield row(('set', 'account', value), ('flash', 'notice', value), 'save', 'read',
                      ('get', 'account'), ('set', 'notice', 'visible'), 'unset', ('flash', 'notice', 'new'),
                      'save', 'read', 'save', 'read', 'save', ('set', 'account', None),
                      'save', 'read', ('get', 'account'), first=first, store=store, keep=keep)
    for store, rotate in product(stores, [('rotate',), ('keep',), ('keep', 'rotate'), ('rotate', 'keep'), ()]):
        yield row(('set', 'notice', 'initial'), 'save', 'read', *rotate, 'save', 'read',
                  'original', 'destroy', 'save', first='known', initial=[{}, {}], store=store)
        yield row(*rotate, 'destroy', ('flash', 'x', False), 'set', 'unset', 'rotate',
                  'destroy', 'save', 'read', initial=[{'notice': 0}, {'notice': True}], store=store)
    if 'cookie' in stores:
        for data in ['not-json', '{', 'null', '{"i":"loaded","d":[{"a":1},{"notice":true}]}']:
            yield row('save', 'read', 'destroy', 'save', first=data, store='cookie')
    if 'memory' in stores:
        for v, f, key in product([None, 0, 'seen'], [None, False, 'first'], ['', 'name', '名', 'notice']):
            yield row(('get', key), ('unset', key), ('get', key), ('set', key, 2), ('set', key, None),
                      ('flash', key, 'next'), 'save', ('read', key), ('save', key), ('read', key),
                      initial=[{key: v}, {key: f}])


def normalise(rows):
    for result in rows:
        identifiers = {}

        def identifier(value):
            if value in (None, '', 'known', 'trusted', 'loaded', 'unknown', 'account Å'):
                return value
            uuid = UUID(value)
            assert uuid.version == 4 and str(uuid) == value, value
            return identifiers.setdefault(value, len(identifiers) + 1)

        for state in result['states']:
            for k in ['id', 'deleted']:
                state[k] = identifier(state[k])
            saved = state['saved']
            if saved and saved.startswith('{'):
                body = json.loads(saved)
                body['i'] = identifier(body['i'])
                state['saved'] = body
            else:
                state['saved'] = identifier(saved)
    return rows


def shared(app):
    root = app / 'shared'
    who = 'account Å'
    digest = sha256(who.encode()).hexdigest()
    record = root / digest[:2] / digest[2:]

    def shared_row(*ops, **kwargs):
        return [row(*ops, first=who, store='files', root=root, **kwargs)]

    def pinned(rows):
        return reference('blood-value-sessions.mjs', rows)[0]['states']

    seed = shared_row(('set', 'visitor', 23), ('flash', 'notice', 'Hello'), 'save', initial=[{}, {}])
    assert pinned(seed)[-1]['saved'] == who
    record.chmod(0o600)
    update = shared_row(('set', 'visitor', 42), ('flash', 'notice', 'Bye'), 'save')
    output = native(app, update)[0]['states']
    assert output[0]['value'] == 'Hello' and output[0]['data'][0] == {'visitor': 23}
    assert output[-1]['saved'] == who and stat.S_IMODE(record.stat().st_mode) == 0o600
    reloaded = pinned(shared_row('save', 'read'))
    assert reloaded[0]['value'] == 'Bye' and reloaded[0]['data'][0] == {'visitor': 42}
    assert not reloaded[-1]['has']
    # Use the same previously created files, with a deliberately restrictive
    # umask. Replacing a record must retain all nine bits in managed mode.
    for permissions in (0o640, 0o660, 0o710, 0o600):
        record.chmod(permissions)
        assert pinned(update)[-1]['saved'] == who
        assert stat.S_IMODE(record.stat().st_mode) == permissions
        command = [app / 'bin/app', json.dumps([update[0] | dict(store='shared-files')])]
        result = subprocess.run(command, cwd=app, umask=0o077, check=True, capture_output=True, timeout=5)
        assert json.loads(result.stdout)[0]['states'][-1]['saved'] == who
        assert stat.S_IMODE(record.stat().st_mode) == permissions, oct(record.stat().st_mode)
        assert pinned(shared_row('read'))[0]['data'][0] == {'visitor': 42}
    record.chmod(0o640)
    assert native(app, update)[0]['states'][-1]['saved'] == who
    assert stat.S_IMODE(record.stat().st_mode) == 0o600
    updates = [shared_row(('set', 'message', str(n) * 2048), 'save', 'read') for n in range(1, 9)]
    with ThreadPoolExecutor(max_workers=4) as workers:
        for output in workers.map(lambda rows: native(app, rows)[0]['states'], updates):
            assert output[-1]['id'] == who
            assert output[-1]['data'][0]['message'] in {str(n) * 2048 for n in range(1, 9)}
    assert list(record.parent.iterdir()) == [record]
    record.write_text('{')
    for keep in [True, False]:
        inputs = shared_row('save', keep=keep)
        compare(inputs, normalise(reference('blood-value-sessions.mjs', inputs)), normalise(native(app, inputs)))

    def refused(inputs):
        try:
            native(app, inputs)
        except subprocess.CalledProcessError as e:
            assert e.returncode == 5
        else:
            raise AssertionError('Expected a storage error')

    alias = root / 'other'
    alias.hardlink_to(record)
    refused(shared_row('read'))
    refused(seed)
    assert alias.samefile(record)
    alias.unlink()
    record.unlink()
    record.symlink_to(app / 'package.lock')
    refused(seed)
    refused(shared_row('read'))
    assert record.is_symlink()
    record.unlink()
    assert native(app, seed)[0]['states'][-1]['saved'] == who
    assert stat.S_IMODE(record.stat().st_mode) == 0o600
    assert pinned(shared_row('destroy', 'save'))[-1]['saved'] == '' and not record.exists()
    refused([row(store='files', root=app / 'package.lock')])


def main():
    with generated('value_sessions', ['runtime/value_session.blood', 'runtime/value_storage.blood']) as app:
        inputs = list(cases())
        for i, item in enumerate(inputs):
            if item['store'] == 'files':
                item['root'] = str(app / 'rows' / str(i))
        # The reference and Blood run in different storage directories.
        expected = reference('blood-value-sessions.mjs', inputs)
        for item in inputs:
            if item['root']:
                item['root'] = item['root'] + '-blood'
        actual = native(app, inputs)
        compare(inputs, normalise(expected), normalise(actual))
        total = sum(len(r['states']) for r in actual)
        shared(app)
        print(f'value sessions: {len(inputs)} sequences, {total} states, shared file exchange and concurrent writers')


if __name__ == '__main__':
    main()
