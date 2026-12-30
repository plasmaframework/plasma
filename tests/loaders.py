"""Exercise a generated app's parallel data sources over loopback."""
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
import shutil
import socket
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from server import ROOT, request, reset_on_close, wait_for, serve


def start(origin, route):
    c = HTTPConnection('127.0.0.1', urlsplit(origin).port, timeout=12)
    c.request('GET', '/' + route)
    return c


def finish(c):
    with c.getresponse() as response:
        data = response.read()
        assert response.status == 200, (response.status, data)
        return data


def check(app, binary):
    (app / 'catalogue.txt').write_text('A & B')
    with serve(app, binary, name='Loaders', clean_path=True, check_exit=True) as origin:
        # The same Loader works inside a deferred frame, with a file, a
        # controlled HTTP client and one unavailable source. Escape both values.
        fragment = request(origin, '/dashboard')
        assert b'Loading' in fragment and b'<!-- rmx:flush fragment -->' in fragment
        assert b'<b>A &amp; B: &lt;42&gt; (offline)</b>' in fragment, fragment
        with closing(start(origin, 'progress')) as current:
            # Both sources really started. A blocked source does not occupy
            # the other loader lane or prevent unrelated request handlers.
            wait_for(app / 'started-first')
            wait_for(app / 'started-second')
            assert not (app / 'started-third').exists()
            assert request(origin, '/ping') == b'ok'
            (app / 'release-second').touch()
            wait_for(app / 'completed-1')
            wait_for(app / 'started-third')
            (app / 'release-third').touch()
            wait_for(app / 'completed-3')
            assert not (app / 'completed-0').exists()
            (app / 'release-first').touch()
            assert finish(current) == b'1=second,2=third,3=Missing source,0=first'

        # A second request with a shorter budget should time out without
        # invoking the source again or cancelling the original request.
        with closing(start(origin, 'leader')) as current:
            wait_for(app / 'started-shared-1')
            # A caller finished sending can still be waiting for this value.
            current.sock.shutdown(socket.SHUT_WR)
            assert request(origin, '/follower') == b'timeout'
            assert not (app / 'started-shared-2').exists()
            assert not (app / 'cancelled-shared-1').exists()
            (app / 'release-shared-1').touch()
            assert finish(current) == b'1'
            assert request(origin, '/leader') == b'1'
            assert request(origin, '/follower') == b'1'

        # A short-lived leader cannot cancel a different request for the
        # same key. The surviving reader retries and publishes the new value.
        with closing(start(origin, 'renew-now')) as current:
            wait_for(app / 'started-renew-1')
            with closing(start(origin, 'renew')) as waiting:
                assert finish(current) == b'timeout'
                wait_for(app / 'cancelled-renew-1')
                wait_for(app / 'started-renew-2')
                (app / 'release-renew-2').touch()
                assert finish(waiting) == b'2'
        assert request(origin, '/renew') == b'2'
        assert request(origin, '/deadline') == b'timeout,ready'
        wait_for(app / 'cancelled-slow')
        with closing(start(origin, 'disconnect')) as dropped:
            wait_for(app / 'started-absent')
            reset_on_close(dropped.sock)
        wait_for(app / 'cancelled-absent')
        assert not (app / 'started-queued').exists()
        assert request(origin, '/ping') == b'ok'
        pending = start(origin, 'shutdown')
        wait_for(app / 'started-end')
    pending.close()
    wait_for(app / 'cancelled-end')
    print('Parallel admission, completion order, failure, shared reads, deadlines, disconnect and shutdown passed')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-loaders-') as tmp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app', '--client'], cwd=tmp, check=True)
        app = Path(tmp) / 'app'
        shutil.copyfile(ROOT / 'tests/loaders.blood.in', app / 'app/main.blood')
        subprocess.run(['blood', 'pkg', 'fetch'], cwd=app, check=True)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
