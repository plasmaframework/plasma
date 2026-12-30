"""Compare overlapping requests, child tasks, error unwinding and worker reuse."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
from urllib.parse import urlsplit

from differential import compare, generated, reference
from server import serve


def observe(base, path, meet=False):
    with closing(HTTPConnection(urlsplit(base).netloc, timeout=10)) as client:
        client.request('GET', path, headers={'X-Meet': 'yes'} if meet else {})
        with client.getresponse() as res:
            assert res.status == 200, (res.status, res.read())
            return json.load(res)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use normal Python')
    cases = ['/notes/' + str(i) + ('?fail=1' if i % 2 else '') for i in range(64)]
    expected = reference('blood-request-scope.mjs', cases)
    with generated('request_scope', ['runtime/request_scope.blood']) as app:
        with serve(app, app / 'bin/app', name='Scope', clean_path=True) as url:
            with ThreadPoolExecutor(max_workers=4) as jobs:
                # The first two handlers must reach a shared barrier before either returns.
                first = [jobs.submit(observe, url, path, True) for path in cases[:2]]
                actual = [job.result() for job in first]
                actual += list(jobs.map(lambda path: observe(url, path), cases[2:]))
            print(compare(cases, expected, actual), 'request, nested and task scopes matched Remix 3.5.0')
            assert observe(url, cases[0]) == expected[0]
            print('Scopes removed on exit, including early failure and worker reuse')
