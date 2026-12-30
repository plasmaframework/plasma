"""Exercise two local session caches. Never use an existing service or database."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from hashlib import sha256
import json
import os
import shutil
from socket import create_connection, socket
import subprocess
from tempfile import TemporaryDirectory
import time

from differential import compare, generated, native, reference
from value_sessions import cases, normalise, row


def vacant():
    with socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        return reservation.getsockname()[1]


@contextmanager
def daemon(kind, port):
    if kind == 'redis':
        command = ['redis-server', '--bind', '127.0.0.1', '--port', str(port), '--appendonly', 'no', '--save', '',
                   '--daemonize', 'no', '--maxmemory', '32mb']
    else:
        command = ['memcached', '-l', '127.0.0.1', '-p', str(port), '-U', '0', '-m', '32']
    with TemporaryDirectory(prefix='plasma-cache-') as folder:
        child = subprocess.Popen(command, cwd=folder, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            for _ in range(200):
                if child.poll() is not None:
                    raise RuntimeError(child.stderr.read().decode())
                try:
                    with create_connection(('127.0.0.1', port), 0.5):
                        break
                except OSError:
                    time.sleep(.015)
            else:
                raise RuntimeError('Session cache did not start')
            assert child.poll() is None
            yield
        finally:
            child.terminate()
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=3)
            child.stderr.close()


def cache(kind, port, prefix=None, ttl=None, split=False, limit=1048576, timeout=5000):
    return dict(store=kind, cache=dict(port=port, prefix=prefix, ttl=ttl, split=split, limit=limit, timeout=timeout))


def request(config, *ops, key='account Å', **kwargs):
    return {**row(*ops, first=key, **kwargs), **config}


def pinned(items):
    return reference('blood-value-sessions.mjs', items)


def redis(port, *args):
    return json.loads(subprocess.check_output(['redis-cli', '-h', '127.0.0.1', '-p', str(port), '--json',
                                               *map(str, args)], timeout=3))


def memcache(port, command):
    with create_connection(('127.0.0.1', port), 2) as conn:
        conn.sendall((command + '\r\n').encode())
        with conn.makefile('rb') as file:
            return file.readline().decode().strip()


def memcache_time(port):
    with create_connection(('127.0.0.1', port), 2) as conn:
        conn.sendall(b'stats\r\n')
        with conn.makefile('rb') as file:
            for line in file:
                if line.startswith(b'STAT time '):
                    return int(line.split()[2])
                if line == b'END\r\n':
                    break
    raise AssertionError('Missing Memcached clock')


def ttl_for(config, session='account Å'):
    opts = config['cache']
    prefix, port = opts['prefix'], opts['port']
    if config['store'] == 'redis':
        key = ('session:' if prefix is None else prefix) + session
        return redis(port, 'TTL', key)
    key = ('remix:session:' if prefix is None else prefix) + sha256(session.encode()).hexdigest()
    reply = memcache(port, 'mg ' + key + ' t')
    if reply == 'EN':
        return -2
    assert reply.startswith('HD t'), reply
    return int(reply[4:])


def refused(app, item):
    try:
        native(app, [item])
    except subprocess.CalledProcessError as e:
        assert e.returncode == 5, e
    else:
        raise AssertionError(f'Expected a cache error for {item}')


def shared(app, config):
    seed = request(config, ('flash', 'notice', 'Hello'), ('set', 'visitor', '雪'), 'save', initial=[{}, {}])
    assert pinned([seed])[0]['states'][-1]['saved'] == seed['first']
    update = request(config, ('set', 'visitor', 'local'), ('flash', 'notice', 'Hello again'), 'save')
    start = int(time.time())
    states = native(app, [update])[0]['states']
    finish = int(time.time())
    assert states[0]['value'] == 'Hello' and states[0]['data'][0] == {'visitor': '雪'}
    assert states[-1]['saved'] == seed['first']
    ttl = config['cache']['ttl']
    absolute = config['store'] == 'memcache' and ttl and ttl > 2592000
    if absolute:
        # Memcached ticks in whole seconds and can lag wall time by one tick.
        # Compare the absolute expiry against the service's own clock.
        before = memcache_time(config['cache']['port'])
    observed = ttl_for(config)
    if ttl is None or (ttl == 0 and config['store'] == 'memcache'):
        assert observed == -1, observed
    elif absolute:
        after = memcache_time(config['cache']['port'])
        assert before + observed <= finish + ttl and after + observed >= start + ttl, (
            before, after, observed, start, finish, ttl)
    else:
        target = max(1, int(ttl))
        assert max(0, target - 2) <= observed <= target, (config, observed)
    result = pinned([request(config, 'save', 'read')])[0]['states']
    assert result[0]['value'] == 'Hello again' and result[0]['data'][0] == {'visitor': 'local'}
    assert not result[-1]['has']
    deleted = native(app, [request(config, 'destroy', 'save', 'save')])[0]['states']
    assert deleted[-1]['saved'] == '' and ttl_for(config) == -2


def lifecycle(app, kind, port):
    rows = []
    for i, data in enumerate(cases([kind])):
        rows.append({**data, **cache(kind, port, f'pinned{i}:')})
    expected = pinned(rows)
    for i, item in enumerate(rows):
        item['cache']['prefix'] = f'local{i}:'
    actual = native(app, rows)
    compare(rows, normalise(expected), normalise(actual))
    controls = [(None, None, False), ('', 60, False), ('x' * 186, 2592001, False)]
    controls.extend([('abc:', 65.7, True), ('雪:', 300.9, False)] if kind == 'redis'
                    else [('30days:', 2592000, False), ('forever:', 0, False)])
    for prefix, ttl, split in controls:
        shared(app, cache(kind, port, prefix, ttl, split))
    print(f'{kind}: {len(rows)} sequences, {sum(len(r["states"]) for r in actual)} states, '
          f'{len(controls)} shared record exchanges')


def data_errors(app, kind, port):
    config = cache(kind, port, 'edge:')
    if kind == 'redis':
        assert redis(port, 'SET', 'edge:broken', '{') == 'OK'
    else:
        key = 'edge:' + sha256(b'broken').hexdigest()
        assert memcache(port, f'set {key} 0 0 1\r\n{{') == 'STORED'
        for prefix, ttl in [('bad key', 0), ('雪', 0), ('x' * 187, 0), ('', -1), ('', 1.5)]:
            invalid = request(cache(kind, port, prefix, ttl))
            assert pinned([{**invalid, 'expectFailure': True}]) == [{'rejected': True}]
            refused(app, invalid)
    broken = request(config, key='broken')
    assert pinned([{**broken, 'expectFailure': True}]) == [{'rejected': True}]
    refused(app, broken)
    large = request(config, ('set', 'body', 'x' * 9000), 'save', initial=[{}, {}])
    assert native(app, [large])[0]['states'][-1]['saved'] == 'account Å'
    restricted = cache(kind, port, 'edge:', limit=512)
    refused(app, request(restricted))
    refused(app, {**large, **restricted})
    assert len(native(app, [request(config)])[0]['states'][0]['data'][0]['body']) == 9000


def transport(app, kind):
    redis_protocol = kind == 'redis'
    key = 'p:' + sha256('account Å'.encode()).hexdigest()
    prefix = b'$7' if redis_protocol else ('VALUE ' + key + ' 0 7').encode()
    suffix = b'\r\n' if redis_protocol else b'\r\nEND\r\n'
    correct = prefix + b'\r\n[{},{}]' + suffix
    faults = [b'', b'-ERR unavailable\r\n', b'X' * 513, prefix + b'\n', correct[:-1],
              prefix + b'\r\n[{},{}]invalid\r\n', b'$99999999999\r\n', b'END\r\ngarbage\r\n', None]
    if not redis_protocol:
        faults.append(b'VALUE other 0 7\r\n[{},{}]\r\nEND\r\n')

    def serve(server, data):
        conn, _ = server.accept()
        with conn:
            conn.settimeout(1)
            assert conn.recv(1024)
            if data is None:
                # The client should time out and close while the peer stays silent.
                assert conn.recv(1024) == b''
            elif data == correct:
                for piece in [data[:1], data[1:-3], data[-3:]]:
                    conn.sendall(piece)
                    time.sleep(.005)
            elif data:
                conn.sendall(data)

    with socket() as listener, ThreadPoolExecutor(max_workers=1) as worker:
        listener.bind(('127.0.0.1', 0))
        listener.listen()
        listener.settimeout(3)
        opts = cache(kind, listener.getsockname()[1], 'p:', timeout=150)
        query = request(opts)
        for data in [*faults, correct]:
            task = worker.submit(serve, listener, data)
            if data == correct:
                assert native(app, [query])[0]['states'][0]['id'] == 'account Å'
            else:
                refused(app, query)
            task.result(timeout=4)
    print(f'{kind}: {len(faults)} refused replies and one fragmented value')


def expiration_wire(app):
    def capture(listener):
        conn, _ = listener.accept()
        with conn, conn.makefile('rb') as stream:
            conn.settimeout(1)
            command = stream.readline().decode().split()
            assert command[0] == 'set' and command[2] == '0'
            assert len(stream.read(int(command[4]))) == int(command[4])
            assert stream.read(2) == b'\r\n'
            conn.sendall(b'STORED\r\n')
            return int(command[3])

    with socket() as listener, ThreadPoolExecutor(max_workers=1) as worker:
        listener.bind(('127.0.0.1', 0))
        listener.listen()
        listener.settimeout(3)
        for ttl in [0, 1, 2592000, 2592001, 4000000]:
            config = cache('memcache', listener.getsockname()[1], ttl=ttl)
            seed = request(config, ('set', 'x', 1), 'save', initial=[{}, {}])
            for run in [pinned, lambda items: native(app, items)]:
                reading = worker.submit(capture, listener)
                start = int(time.time())
                assert run([seed])[0]['states'][-1]['saved'] == seed['first']
                end = int(time.time())
                sent = reading.result(timeout=2)
                if ttl <= 2592000:
                    assert sent == ttl
                else:
                    assert start + ttl <= sent <= end + ttl
    print('Checked ten Memcached expiry commands against the relative and absolute clock boundaries.')


def run(app):
    os.environ.pop('REDISCLI_AUTH', None)
    for name in ['redis-server', 'redis-cli', 'memcached']:
        assert shutil.which(name), f'Expected {name} on PATH'
    expiration_wire(app)
    expiring = []
    with ExitStack() as stack:
        for kind in ['redis', 'memcache']:
            port = vacant()
            stack.enter_context(daemon(kind, port))
            lifecycle(app, kind, port)
            data_errors(app, kind, port)
            transport(app, kind)
            config = cache(kind, port, 'short:', 0.9 if kind == 'redis' else 2)
            seed = request(config, ('set', 'visitor', 'temporary'), 'save', initial=[{}, {}])
            assert native(app, [seed])[0]['states'][-1]['saved'] == seed['first']
            assert ttl_for(config) in ((0, 1) if kind == 'redis' else (1, 2))
            expiring.append(config)
        deadline = time.monotonic() + 4
        while any(ttl_for(cfg) != -2 for cfg in expiring):
            assert time.monotonic() < deadline, 'Expected both cache records to expire'
            time.sleep(.05)
        for cfg in expiring:
            missing = native(app, [request(cfg)])[0]['states'][0]
            assert missing['id'] != 'account Å' and missing['size'] == 0
    for cfg in expiring:
        refused(app, request(cfg, keep=True))
        refused(app, request(cfg, ('set', 'a', 'value'), 'save', initial=[{}, {}]))
        refused(app, request(cfg, 'destroy', 'save', initial=[{}, {}]))
        with daemon(cfg['store'], cfg['cache']['port']):
            restored = cache(cfg['store'], cfg['cache']['port'])
            shared(app, restored)
    print('Both cache processes expired records, stopped, refused offline operations and restarted.')


if __name__ == '__main__':
    with generated('value_sessions', ['runtime/session_cache.blood', 'runtime/session_cache_wire.blood']) as app:
        run(app)
