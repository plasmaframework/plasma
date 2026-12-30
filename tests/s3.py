"""Exercise the pinned file store and a copied Blood runtime against private MinIO."""
import argparse
from contextlib import closing, contextmanager
from hashlib import sha256
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import ssl
import subprocess
from tempfile import TemporaryDirectory
from threading import Event, Thread
import time
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import build_opener, HTTPSHandler, ProxyHandler

from fixture_cache import temporary_project
from server import ROOT, serve


PARITY = ROOT / 'framework/parity'
ORACLE = PARITY / 'blood-s3.mjs'


def certificates(home, *, alt_name='IP:127.0.0.1'):
    """Keep the one-run authority outside the MinIO certificate directory."""
    (home / 'server').mkdir(mode=0o700)

    def openssl(*args):
        subprocess.run(['openssl', *args], cwd=home, check=True, timeout=30, stdout=subprocess.DEVNULL)

    key = ('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-noenc')
    for name in ('ca', 'unrelated'):
        openssl(*key, '-x509', '-days', '1', '-subj', f'/CN=Plasma temporary {name}',
                '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign',
                '-keyout', name + '.key', '-out', name + '.pem')
    openssl(*key, '-subj', '/CN=127.0.0.1', '-addext', 'basicConstraints=critical,CA:FALSE',
            '-addext', 'extendedKeyUsage=serverAuth', '-addext', f'subjectAltName={alt_name}',
            '-keyout', 'server/private.key', '-out', 'server.csr')
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
            '-days', '1', '-copy_extensions', 'copy', '-out', 'server/public.crt')
    return home / 'ca.pem'


@contextmanager
def bucket_server(root, *, tls=False):
    # This test never accepts a remote endpoint or customer credentials.
    binary = Path(os.environ.get('PLASMA_MINIO') or shutil.which('minio') or 'minio').resolve(strict=True)
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        host = '127.0.0.1:' + str(listener.getsockname()[1])
    credentials = dict(PLASMA_TEST_ACCESS=secrets.token_hex(12), PLASMA_TEST_SECRET=secrets.token_hex(24),
                       PLASMA_TEST_S3=('https://' if tls else 'http://') + host)
    home = root / 'private'
    home.mkdir()
    env = dict(PATH=os.environ['PATH'], HOME=str(home), MINIO_ROOT_USER=credentials['PLASMA_TEST_ACCESS'],
               MINIO_ROOT_PASSWORD=credentials['PLASMA_TEST_SECRET'], MINIO_BROWSER='off', MINIO_UPDATE='off')
    url = credentials['PLASMA_TEST_S3'] + '/minio/health/ready'
    command = [binary, 'server', '--quiet', '--address', host]
    handlers = [ProxyHandler({})]
    if tls:
        ca = certificates(home)
        credentials['PLASMA_TEST_CA'] = str(ca)
        command.extend(['--certs-dir', home / 'server'])
        handlers.append(HTTPSHandler(context=ssl.create_default_context(cafile=ca)))
    opener = build_opener(*handlers)
    with (home / 'log').open('wb') as log:
        service = subprocess.Popen([*command, home / 'data'], cwd=home, env=env, stdout=log, stderr=log)
        try:
            deadline = time.monotonic() + 30
            while True:
                if service.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError('Isolated MinIO instance did not start')
                try:
                    with opener.open(url, timeout=1) as response:
                        if response.status == 200:
                            break
                except OSError:
                    pass
                time.sleep(.1)
            yield credentials
        finally:
            if service.poll() is None:
                service.terminate()
                try:
                    service.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    service.kill()
                    service.wait(timeout=5)


def reference(creds, mode):
    name = 'plasma-oracle' if mode == 'oracle' else 'plasma-native'
    env = dict(PATH=os.environ['PATH'], **creds)
    if 'PLASMA_TEST_CA' in creds:
        env['NODE_EXTRA_CA_CERTS'] = creds['PLASMA_TEST_CA']
    output = subprocess.check_output(['node', ORACLE, mode, name], cwd=PARITY, timeout=90, env=env)
    if mode != 'init':
        return json.loads(output)


def invoke(origin, action, status=200, *, data=None, filename='', content='text/plain', **args):
    url = '/' + action + '?' + urlencode(args)
    method = {'create':'POST', 'delete':'DELETE', 'upload':'POST'}.get(action, 'GET')
    headers = {}
    body = None
    if data is not None:
        body = (f'--bucket\r\nContent-Disposition: form-data; name="doc"; filename="{filename}"\r\n'
                f'Content-Type: {content}\r\n\r\n').encode() + data + b'\r\n--bucket--\r\n'
        headers['Content-Type'] = 'multipart/form-data; boundary=bucket'
    with closing(HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=40)) as sock:
        sock.request(method, url, body, headers)
        res = sock.getresponse()
        result = res.read().decode()
        assert res.status == status, (url, res.status, result[:200])
        return result if status != 200 or method == 'DELETE' else json.loads(result)


def paired(origin, expected, *, reference_bucket=False):
    extra = {'read_reference':1} if reference_bucket else {}
    def get(method, status=200, **kwargs):
        return invoke(origin, method, status, **extra, **kwargs)
    first = get('list', prefix='works/', limit=2)
    assert first['cursor'] and len(first['files']) == 2, first
    second = get('list', prefix='works/', cursor=first['cursor'], limit=2)
    assert not second.get('cursor') and len(second['files']) == 1
    files = first['files'] + second['files']
    assert files == expected['files'], (files, expected['files'])
    for meta, digest in zip(files, expected['objects'], strict=True):
        key = meta['key']
        assert get('has', key=key) is True
        full = get('get', key=key)
        assert full['file'] == meta and full['hash'] == digest
        stream = get('read', key=key, limit=meta['size'])
        assert stream['file'] == meta and stream['hash'] == digest
        assert stream['chunks'] >= (meta['size'] + 65535) // 65536
    assert get('list', limit=0)['files'] == []
    assert get('list', prefix='works/no matches')['files'] == []
    assert get('has', key='missing') is False
    assert get('get', 404, key='missing') == 'missing'
    assert get('read', 404, key='missing') == 'missing'
    odd = get('list', prefix='odd/')['files']
    assert [x['key'] for x in odd] == ['odd/space + plus.txt']
    legacy = get('list', prefix='odd/', compatible=1)['files']
    assert [x['key'] for x in legacy] == [expected['listed']] == ['odd/space+++plus.txt']
    assert get('has', key=expected['listed']) is False
    unnamed = get('get', key='other/untitled')
    assert dict(name=unnamed['file']['name'], type=unnamed['file']['media_type'],
                hash=unnamed['hash']) == expected['unnamed'], unnamed
    assert get('get', key=odd[0]['key'])['hash'] == sha256(b'spaces').hexdigest()
    for action in ('get', 'read'):
        error = get(action, 502, key='works/long.bin', bounded=1, limit=65536)
        assert 'TooLarge' in error, error
    assert 'Cancelled' in get('read', 502, key='works/long.bin', stop=1)


def upload_set(origin, expected):
    def put(key, filename, data, content='text/plain'):
        result = invoke(origin, 'upload', key=key, filename=filename, data=data, content=content)
        assert result == dict(key=key, name=filename, media_type=content, size=len(data), last_modified=1712345678901)
    key, large, empty = [item['key'] for item in expected['files']]
    for invalid in ['', 'folder/../name', './x', 'a/.']:
        assert 'InvalidKey' in invoke(origin, 'has', 502, key=invalid)
    assert 'InvalidPage' in invoke(origin, 'list', 502, limit='1001')
    assert invoke(origin, 'delete', key='missing') == 'removed'
    unnamed = 'other/untitled'
    assert 'Metadata' in invoke(origin, 'create', 502, key=unnamed, unnamed=1)
    assert 'TooLarge' in invoke(origin, 'create', 502, key=unnamed, unnamed=1, compatible=1, bounded=1)
    assert invoke(origin, 'has', key=unnamed) is False
    saved = invoke(origin, 'create', key=unnamed, unnamed=1, compatible=1)
    assert saved['file']['name'] == saved['file']['media_type'] == ''
    assert saved['hash'] == expected['unnamed']['hash']
    assert invoke(origin, 'create', key=key, discard=1) is True
    assert invoke(origin, 'get', key=key)['hash'] == sha256(b'draft').hexdigest()
    assert invoke(origin, 'create', key=key)['name'] == 'early.txt'
    assert invoke(origin, 'get', key=key)['hash'] == sha256(b'draft').hexdigest()
    put(key, 'Résumé (1).txt', 'Ocean ☁\n'.encode())
    put(empty, 'blank.txt', b'')
    put('odd/space + plus.txt', 'odd.txt', b'spaces')
    put('other/filtered', 'other.txt', b'skip')
    data = b'a' * (5*1024*1024+37)
    put(large, 'samples.bin', data, 'application/octet-stream')
    saved = invoke(origin, 'upload', key=large, filename='samples.bin', data=data, retain=1,
                   content='application/octet-stream')
    assert saved['hash'] == sha256(data).hexdigest() and saved['file'] == expected['files'][1]
    error = invoke(origin, 'upload', 502, key=key, filename='stop', data=data, stop=4)
    assert 'Cancelled' in error, error
    assert invoke(origin, 'get', key=key)['hash'] == expected['objects'][0]
    put('works/deleted', 'discard.txt', b'temporary')
    assert invoke(origin, 'delete', key='works/deleted') == 'removed'
    assert invoke(origin, 'has', key='works/deleted') is False


def run_real(app, example=None, *, tls=False):
    with TemporaryDirectory(prefix='plasma-minio-') as tmp, bucket_server(Path(tmp), tls=tls) as creds:
        expected = reference(creds, 'oracle')
        reference(creds, 'init')
        if tls:
            for name in ('absent.pem', 'unrelated.pem'):
                roots = Path(creds['PLASMA_TEST_CA']).with_name(name)
                assert roots.exists() == (name == 'unrelated.pem')
                bad = dict(creds, PLASMA_TEST_CA=str(roots))
                with patch.dict(os.environ, bad), serve(app, app / 'bin/app', name='Bucket', check_exit=True) as origin:
                    for action in ('get', 'read'):
                        result = invoke(origin, action, 502, key=expected['files'][0]['key'], read_reference=1)
                        assert 'Transport' in result, result
            print('HTTPS buffered and streamed reads rejected missing and unrelated CA files')
        with patch.dict(os.environ, creds), serve(app, app / 'bin/app', name='Bucket', check_exit=True) as origin:
            paired(origin, expected, reference_bucket=True)
            print('Plasma read, hashed, streamed and paged the reference bucket')
            upload_set(origin, expected)
            paired(origin, expected)
            assert reference(creds, 'inspect') == expected
            if example is not None:
                env = dict(PATH=os.environ['PATH'], S3_LOCAL='1', S3_ENDPOINT=creds['PLASMA_TEST_S3'],
                           S3_REGION='us-east-1', S3_BUCKET='plasma-native', S3_PREFIX='works/',
                           S3_ACCESS_KEY_ID=creds['PLASMA_TEST_ACCESS'], S3_SECRET_ACCESS_KEY=creds['PLASMA_TEST_SECRET'])
                result = subprocess.check_output([example], env=env, cwd=app, timeout=20)
                assert json.loads(result) == [row['key'] for row in expected['files']]
                # Without the explicit opt-in, a plaintext endpoint is refused.
                refused = subprocess.run([example], env={**env, 'S3_LOCAL':'0'}, cwd=app,
                                         timeout=20, capture_output=True, text=True)
                assert refused.returncode == 2 and 'Check the endpoint' in refused.stderr
            assert not list((app / 'staging').glob('*'))
            print('Remix read and hashed the Plasma bucket, aborted replacement kept prior bytes, no pending parts')


@contextmanager
def failures():
    """Injected service failures against another private listener, never a live bucket."""
    records = []
    closed_early = Event()
    class Endpoint(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        def log_message(self, *args):
            pass

        def reply(self, code, body=b'', **headers):
            self.send_response(code)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Connection', 'close')
            for name, value in headers.items():
                self.send_header(name, value)
            self.end_headers()
            if body:
                self.wfile.write(body)

        def respond(self):
            route = urlsplit(self.path)
            query = parse_qs(route.query, keep_blank_values=True)
            key = route.path.rsplit('/', 1)[-1]
            body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
            fields = self.headers.get('Authorization', '')
            assert self.headers.get('X-Amz-Security-Token') == 'test+session='
            assert 'x-amz-security-token, Signature=' in fields
            assert self.headers.get('X-Amz-Content-Sha256') == sha256(body).hexdigest()
            records.append((self.command, key, query.get('partNumber', [''])[0], len(body)))
            if self.command == 'HEAD':
                if key in ('live', 'gone'):
                    self.send_response(200 if key == 'live' else 404)
                    self.send_header('Connection', 'close')
                    self.end_headers()
                    self.close_connection = True
                    return
                if key == 'redirect':
                    return self.reply(307, Location='/plasma-native/wrong')
                return self.reply(403)
            if self.command == 'GET':
                if key == 'absent':
                    return self.reply(404, b'<Error><Code>NoSuchKey</Code></Error>')
                if key == 'live':
                    self.send_response(200)
                    self.send_header('Transfer-Encoding', 'chunked')
                    self.send_header('Content-Type', 'Image/JPEG')
                    self.send_header('Last-Modified', 'Sun, 06 Nov 1994 08:49:37 GMT')
                    self.end_headers()
                    self.wfile.write(b'3\r\nleg\r\n3\r\nacy\r\n0\r\n\r\n')
                    return
                if key == 'plasma-native' and query.get('prefix') == ['archive/']:
                    return self.reply(200, b'<ListBucketResult><IsTruncated>false</IsTruncated>'
                        b'<Contents><Key>archive%2Flive</Key><Size>6</Size><LastModified>1994-11-06T08:49:37Z</LastModified></Contents>'
                        b'<Contents><Key>archive%2Fgone</Key><Size>12</Size><LastModified>1994-11-06T08:49:37Z</LastModified></Contents>'
                        b'</ListBucketResult>')
                if key == 'early':
                    self.send_response(200)
                    self.send_header('Content-Length', '131072')
                    self.end_headers()
                    self.wfile.write(b'a' * 65536)
                    self.wfile.flush()
                    self.connection.settimeout(5)
                    try:
                        if not self.connection.recv(1):
                            closed_early.set()
                    except ConnectionResetError:
                        closed_early.set()
                    except TimeoutError:
                        pass
                    self.close_connection = True
                    return
                if key == 'plasma-native':
                    return self.reply(200, b'<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>')
                return self.reply(200, b'legacy', **{'Last-Modified': 'Sun, 06 Nov 1994 08:49:37 GMT'})
            if key == 'lost-put':
                assert self.command == 'PUT' and body == b'draft'
                self.close_connection = True
                return
            if 'uploads' in query:
                return self.reply(200, b'<InitiateMultipartUploadResult><UploadId>a+/==&amp;bc</UploadId></InitiateMultipartUploadResult>')
            assert query['uploadId'] == ['a+/==&bc']
            if self.command == 'DELETE':
                if key.startswith('lost-final'):
                    return self.reply(500 if key.endswith('cleanup') else 404)
                return self.reply(500 if key == 'failed-abort' else 204)
            if self.command == 'PUT':
                if key == 'no-etag':
                    return self.reply(200)
                if key in ('failed-part', 'failed-abort') and query['partNumber'] == ['2']:
                    return self.reply(503)
                return self.reply(200, ETag='"test&value"')
            assert self.command == 'POST'
            assert b'test&amp;value' in body and body.count(b'<PartNumber>') == 2
            if key.startswith('lost-final'):
                self.close_connection = True
                return
            if key == 'malformed':
                return self.reply(200, b'<CompleteMultipartUploadResult><ETag>unfinished')
            return self.reply(200, b'   \r\n<Error><Code>Failed</Code></Error>')

        do_GET = do_PUT = do_POST = do_DELETE = do_HEAD = respond

    with ThreadingHTTPServer(('127.0.0.1', 0), Endpoint) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', records, closed_early
        finally:
            server.shutdown()
            worker.join(5)
            assert not worker.is_alive()


def check_failures(app):
    with failures() as (url, records, closed_early):
        env = dict(PLASMA_FAULT_S3=url, PLASMA_TEST_ACCESS=secrets.token_hex(12), PLASMA_TEST_SECRET=secrets.token_hex(24))
        with patch.dict(os.environ, env), serve(app, app / 'bin/app', name='Bucket', check_exit=True) as origin:
            def reject(action, key, reason, **args):
                result = invoke(origin, action, 502, key=key, fault=1, **args)
                assert reason in result, (action, key, result)
                assert not any(value in result for value in env.values())
            reject('has', 'private', '403')
            reject('has', 'redirect', '307')
            assert [x[1] for x in records] == ['private', 'redirect']
            baseline = reference(dict(env, PLASMA_TEST_S3=url), 'compat')
            for action in ('get', 'read'):
                value = invoke(origin, action, key='archive/live', fault=1, limit=6)
                assert value['file'] == dict(baseline['files'][0], media_type=baseline['type']) and value['hash'] == baseline['hash']
            reject('get', 'archive/live', 'TooLarge', bounded=1)
            assert invoke(origin, 'get', 404, key='absent', fault=1, bounded=1) == 'missing'
            reject('read', 'archive/live', 'TooLarge', limit=5)
            assert invoke(origin, 'has', key='archive/live', fault=1) is baseline['has'] is True
            assert invoke(origin, 'list', prefix='archive/', fault=1)['files'] == baseline['files']
            reject('list', '', 'InvalidReply')
            reject('read', 'early', 'Cancelled', stop=1)
            assert closed_early.wait(6), 'reader buffered the complete object or did not close on cancellation'
            legacy = invoke(origin, 'get', fault=1, key='folder/old.txt')
            assert legacy['file'] == dict(key='folder/old.txt', name='old.txt', size=6, media_type='',
                                          last_modified=784111777000), legacy
            for key, reason in [('failed-part', '503'), ('failed-abort', 'AbortFailed'), ('no-etag', 'InvalidReply'),
                                ('embedded', 'Completion'), ('malformed', 'InvalidReply')]:
                records.clear()
                reject('upload', key, reason, filename='failure', data=b'x' * (5*1024*1024+37))
                assert records[0] == ('POST', key, '', 0) and records[-1] == ('DELETE', key, '', 0), records
                assert sum(method == 'DELETE' for method, *_ in records) == 1
                assert records[1] == ('PUT', key, '1', 5*1024*1024)
                if key != 'no-etag':
                    assert records[2] == ('PUT', key, '2', 37)
                if key in ('embedded', 'malformed'):
                    assert records[3][:2] == ('POST', key)
            # The service took the entire write, then closed before replying.
            # A 404 on abort cannot tell us whether the write took effect.
            lost = reference(dict(env, PLASMA_TEST_S3=url), 'lost')
            for key, action in [('lost-put', 'create'), ('lost-final', 'upload'), ('lost-final-cleanup', 'upload')]:
                records.clear()
                data = {} if action == 'create' else dict(filename='test', data=b'a' * (5*1024*1024+37))
                result = invoke(origin, action, 502, key=key, fault=1, **data)
                assert [row[0] for row in records] == lost[key], (key, records, lost)
                assert 'CommitUnconfirmed' in result, (key, result)
                assert ('true' in result) == key.endswith('cleanup'), (key, result)
            assert not list((app / 'staging').glob('*'))
            print('Interrupted PUT and completion agreed on no replay and a single multipart abort')
            print('Redirect, access denial, interrupted reader, malformed pages, part, completion and abort failures passed')


def build(root):
    cli = ROOT / 'bin/plasma'
    subprocess.run([cli, 'new', 'cloud', '--s3'], cwd=root, check=True, timeout=30)
    app = root / 'cloud'
    for source in (ROOT / 's3').glob('*.blood'):
        assert (app / 's3' / source.name).read_bytes() == source.read_bytes(), source
    shutil.copyfile(ROOT / 'tests/s3.blood.in', app / 'app/main.blood')
    for command in (['blood', 'check', '--frozen'], ['blood', 'lint', 'app/', 's3/'], [cli, 'build']):
        subprocess.run(command, cwd=app, check=True, timeout=600)
    subprocess.run([cli, 'new', 'all', '--s3', '--client', '--sqlite'], cwd=root, check=True, timeout=30)
    combined = root / 'all'
    shutil.copyfile(ROOT / 'examples/bucket/main.blood', combined / 'app/main.blood')
    for command in (['blood', 'check', '--frozen'], ['blood', 'lint', 'app/'], [cli, 'build']):
        subprocess.run(command, cwd=combined, check=True, timeout=600)
    return app, combined / 'bin/app'


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Assertions are required')
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--faults-only', action='store_true', help='Use just the private fault responder without MinIO')
    mode.add_argument('--tls', action='store_true', help='Repeat the bucket checks over private HTTPS with OpenSSL')
    args = parser.parse_args()
    with temporary_project('plasma-bucket-') as tmp:
        app, example = build(Path(tmp))
        if not args.faults_only:
            run_real(app, example)
        check_failures(app)
        if args.tls:
            run_real(app, tls=True)
