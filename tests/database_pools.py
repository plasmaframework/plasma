"""Exercise both pools through disposable TLS servers and a loopback relay."""
import argparse
from contextlib import contextmanager
from hashlib import sha256
import ipaddress
import os
from pathlib import Path
import re
import select
import shutil
import socket
import socketserver
import subprocess
import sys
from threading import Lock, Thread
from urllib.parse import urlsplit

from fixture_cache import temporary_project
import mysql
import postgres
from s3 import certificates

ROOT = Path(__file__).resolve().parents[1]
ORACLE = ROOT / 'framework/parity/blood-pools.mjs'
DRIVERS = {
    'mysql': dict(source='plasma.mysql.Config', query='plasma.mysql.Native', open='plasma.mysql.Native',
                  identity='SELECT CONNECTION_ID()', encrypted="SHOW SESSION STATUS LIKE 'Ssl_cipher'",
                  tls='!(row.values[1].as_str() ?? "").is_empty()'),
    'postgres': dict(source='str', query='tls.Tls, std.sys.Net, std.sys.Poll',
                     open='crypto.Crypto, tls.Tls, std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots',
                     identity='SELECT pg_backend_pid()',
                     encrypted='SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()',
                     tls='row.values[0].as_bool() ?? false'),
}


def build(work, driver):
    src = ROOT / 'adapters' / driver
    app = work / 'adapter'
    for folder in (driver, 'example'):
        (app / folder).mkdir(parents=True, exist_ok=True)
        for path in (src / folder).iterdir():
            if path.suffix in {'.blood', '.c'}:
                shutil.copyfile(path, app / folder / path.name)
    for path in ('workspace.blood', 'package.lock'):
        shutil.copyfile(src / path, app / path)
    manifest = app / 'example/package.blood'
    manifest.write_text(manifest.read_text().replace('caps: [', 'caps: [.Scheduler, ', 1))
    command = []
    if driver == 'mysql':
        shutil.copyfile(src / 'connector.py', app / 'connector.py')
        command = [sys.executable, '-B', 'connector.py']
    else:
        subprocess.run(['blood', 'pkg', 'fetch', '--offline'], cwd=app, check=True, timeout=120)
    main = (ROOT / f'tests/{driver}_pool.blood.in').read_text()
    body = (ROOT / 'tests/database_pools.blood.in').read_text()
    for key, value in dict(driver=driver, main=main, **DRIVERS[driver]).items():
        body = body.replace(f'@{key}@', value)
    (app / 'example/main.blood').write_text(body)
    subprocess.run([*command, 'blood', 'build', '--frozen', 'notebook.main', '-o', work / 'probe'],
                   cwd=app, check=True, timeout=600)
    assert (app / 'package.lock').read_bytes() == (src / 'package.lock').read_bytes()
    assert not (app / driver / '.connector').exists()


class Channel(socketserver.BaseRequestHandler):
    """Forward opaque TCP in both directions. Never inspect the TLS records."""
    def handle(self):
        with socket.create_connection(('127.0.0.1', self.server.destination), timeout=20) as backend:
            ends = (self.request, backend)
            with self.server.lock:
                self.server.channels.add(ends)
            try:
                while True:
                    sources, _, _ = select.select(ends, [], [], 25)
                    if not sources:
                        return
                    for source in sources:
                        chunk = source.recv(65536)
                        if not chunk:
                            return
                        (self.request if source is backend else backend).sendall(chunk)
            except (ConnectionError, TimeoutError):
                pass
            finally:
                with self.server.lock:
                    self.server.channels.discard(ends)


@contextmanager
def relay(address, port):
    assert ipaddress.ip_address(address).is_loopback
    with socketserver.ThreadingTCPServer((address, 0), Channel) as proxy:
        proxy.daemon_threads = False
        proxy.lock = Lock()
        proxy.channels = set()
        proxy.destination = int(port)
        thread = Thread(target=proxy.serve_forever, args=(.05,))
        thread.start()
        try:
            yield proxy
        finally:
            proxy.shutdown()
            thread.join()


def run_probe(work, env, proxy):
    with subprocess.Popen([work / 'probe'], cwd=work, env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        try:
            for marker in [b'idle\n', b'active\n']:
                if not select.select([proc.stdout], [], [], 30)[0]:
                    raise RuntimeError(f'Missing {marker} notification')
                signal = proc.stdout.readline()
                if not signal:
                    _, errors = proc.communicate(timeout=5)
                    raise RuntimeError(f'Probe exited {proc.returncode} before {marker!r}. {errors.decode()}')
                assert signal == marker, signal
                with proxy.lock:
                    assert len(proxy.channels) == 1
                    client, _ = next(iter(proxy.channels))
                    client.shutdown(socket.SHUT_RDWR)
                proc.stdin.write(b'1')
                proc.stdin.flush()
            out, err = proc.communicate(timeout=40)
            assert proc.returncode == 0 and not out, (proc.returncode, out, err)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def loopback_name():
    # Connector/C treats "localhost" and literal loopback specially. Require
    # a real DNS name whose only address is local to this test machine.
    for host in (socket.gethostname(), 'ip4-localhost', 'localhost.localdomain'):
        if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9.-]*', host) or host.lower() == 'localhost':
            continue
        try:
            addresses = {v[4][0] for v in socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)}
        except socket.gaierror:
            continue
        if len(addresses) == 1:
            address = addresses.pop()
            if isinstance(ipaddress.ip_address(address), ipaddress.IPv4Address) and ipaddress.ip_address(address).is_loopback:
                return host, address
    raise RuntimeError('Verified TLS requires a hostname resolving only to IPv4 loopback')


def exercise(work, driver):
    (work / '.plasma-pool-test').touch()
    is_mysql = driver == 'mysql'
    host, address = loopback_name()
    ca = certificates(work, alt_name=f'DNS:{host}')
    tls = work / 'server'
    if is_mysql:
        # MySQL reads only this directory through a read-only bind. The
        # enclosing private workspace and the signing key remain inaccessible.
        shutil.copyfile(ca, tls / 'ca.pem')
        tls.chmod(0o755)
        for file in tls.iterdir():
            file.chmod(0o644)
    module = mysql if is_mysql else postgres
    with module.fixture(tls=tls) as (settings, sql):
        if is_mysql:
            target = settings['PLASMA_MYSQL_PORT']
            password = settings['PLASMA_MYSQL_PASSWORD']
        else:
            url = urlsplit(settings['plasma_candidate'])
            target, password = url.port, url.password
        with relay(address, target) as proxy:
            port = str(proxy.server_address[1])
            env = dict(os.environ, PLASMA_POOL_HOST=host, PLASMA_POOL_PORT=port, PLASMA_POOL_PASSWORD=password,
                       PLASMA_POOL_CA='ca.pem', TZ='UTC')
            subprocess.run(['node', ORACLE, driver, 'seed'], cwd=work, env=env, check=True, timeout=30)
            if is_mysql:
                native = dict(env, PLASMA_MYSQL_PASSWORD=password, PLASMA_MYSQL_PORT=port)
                native.update({k: v for k, v in mysql.environment(mysql.installed()[1]).items()
                               if k in ('MARIADB_PLUGIN_DIR', 'LD_LIBRARY_PATH', 'DYLD_LIBRARY_PATH')})
            else:
                native = dict(env, PLASMA_PG_FIXTURE=settings['plasma_candidate'].replace(f'@127.0.0.1:{target}/', f'@{host}:{port}/'))
            module.invoke([work / 'probe'], cwd=work, env=dict(native, PLASMA_POOL_CA='unrelated.pem'))
            run_probe(work, native, proxy)
            subprocess.run(['node', ORACLE, driver, 'check'], cwd=work, env=env, check=True, timeout=30)
        for name in ('plasma_candidate', 'plasma_reference'):
            assert sql('SELECT label FROM events ORDER BY label;', name).splitlines() == [
                'once', 'persisted', 'single', 'twice']
            assert sql('SELECT id FROM stories;', name) == '7'
            journal = sql('SELECT id,checksum,batch FROM data_table_migrations ORDER BY id;', name)
            sep = '\t' if is_mysql else '|'
            scripts = ['CREATE TABLE stories (id integer PRIMARY KEY)', 'INSERT INTO stories VALUES (7)']
            assert journal.splitlines() == [sep.join([f'{i:03}', sha256(script.encode()).hexdigest(), str(i)])
                                            for i, script in enumerate(scripts, 1)], journal
    print(f'{driver} TLS, unrelated CA, two concurrent checkouts, saturation, idle reconnect, '
          'active loss without replay, nested rollback, reset and shared migration batches passed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--driver', choices=DRIVERS)
    args = parser.parse_args()
    for dialect in ([args.driver] if args.driver else DRIVERS):
        with temporary_project(f'plasma-{dialect}-pool-') as root:
            build(Path(root), dialect)
            exercise(Path(root), dialect)
