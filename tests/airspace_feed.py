"""Check the generated Airspace server with a local, counted upstream.

Only the HTTP client provider is replaced in a fresh temporary project.
The router, worker pool, event stream, SQLite transactions, feed, assets
and browser code are the generated versions. No public API is contacted.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager, ExitStack
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Barrier
import time
from unittest.mock import patch
from urllib.parse import urlsplit

from airspace import CLI, run
from server import serve, request, HOST

TEST_PROVIDER = r"""
pub fn main() -> u8 {
    provide { std.sys.Host, std.tasks.PoolTasks, plasma.client.Fake, plasma.Events.Memory(plasma.EventOptions {}), Sources } {
        let bytes = std.sys.Fs.read_regular_bounded_nofollow("source.json", FLEET_MAX_BYTES) catch { _ => return 1 }
        plasma.client.Stub.reply(.Get, FLEET_URL, plasma.client.Response { status: 200, body: bytes.into_vec() })
        let result = report(run())
        let path = std.sys.Env.var("AIRSPACE_TEST_COUNT") ?? "count"
        let count = plasma.client.Stub.request_count()
        std.sys.write_text(path, "$count") catch { _ => return 1 }
        result
    }
}
"""


def build(root):
    run(root, CLI, 'new', 'sky', '--airspace', clean=True)
    app = root / 'sky'
    source = app / 'airspace/main.blood'
    prefix, marker, entry = source.read_text().partition('pub fn main() -> u8 {')
    assert marker and 'plasma.client.Live' in entry and 'report(run())' in entry
    source.write_text(prefix + TEST_PROVIDER)
    run(app, 'blood', 'pkg', 'fetch', '--offline')
    run(app, 'blood', 'build', 'airspace.main', '-o', 'bin/test-feed')
    return app


def fixture(app, count=4096):
    """Generate regional coverage and independently specify the public fields."""
    rows, expected = [], []
    for i in range(count):
        call = f'TST{i:04d}'
        model = ('A20N', 'B788', 'A388', 'E190')[i % 4]
        lat, lon = i % 161 - 80.25, i * 17 % 360 - 179.5
        alt, speed, heading, age = 31000 + i % 80 * 100, 380 + i % 130, i % 360, i % 61
        expected.append(dict(flight=call, type=model, lat=lat, lon=lon, alt=alt,
                             speed=speed, track=heading, age=age))
        rows.append(dict(flight=call + ' ', t=model, lat=lat, lon=lon, alt_baro=alt,
                         gs=speed, track=heading, seen_pos=age, dbFlags=0,
                         r=f'REG-{i}', hex='private-id', desc='discard me'))
    # Rejected observations must not extend the count or leak into the recording.
    for bad in [dict(dbFlags=1), dict(track=360), dict(seen_pos=61), dict(t='C172'),
                dict(r='TST-0000'), dict(gs=0), dict(lat=91), dict(alt_baro='ground'),
                dict(flight='PRIVATE'), dict(lon=None)]:
        rows.append({**rows[0], **bad})
    timestamp = time.time_ns() // 1_000_000
    (app / 'source.json').write_text(json.dumps(dict(now=timestamp, ac=rows), separators=(',', ':')))
    return timestamp, expected


@contextmanager
def native(app, *, name='server', offline=False, database='feed.sqlite'):
    path = app / f'{name}.count'
    assert not path.exists()
    with patch.dict(os.environ, AIRSPACE_TEST_COUNT=str(path), AIRSPACE_OFFLINE='1' if offline else '0',
                    AIRSPACE_DB=str(app / f'{name}.sqlite'), AIRSPACE_FEED_DB=str(app / database)):
        with serve(app, app / 'bin/test-feed', name='Airspace', clean_path=True, check_exit=True) as origin:
            yield origin


def live_view(browser, origin, expected, stale):
    from playwright.sync_api import expect
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, reduced_motion='reduce')
    page.set_default_timeout(8000)
    errors, external = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: external.append(r.url) if
            r.url.startswith(('https://', 'http://')) and not r.url.startswith(origin + '/') else None)
    try:
        page.goto(origin)
        expect(page.locator('#scope')).to_have_text('Global air traffic', timeout=25000)
        page.locator('#live').tap()
        expect(page.locator('#liveMessage')).to_contain_text(
            'Last known snapshot' if stale else 'Latest live snapshot')
        expect(page.locator('#total')).to_have_text(f'{len(expected):,}')
        page.locator('#openSearch').tap()
        page.locator('#search').fill('TST0001')
        page.locator('.flightRow').first.tap()
        expect(page.locator('#callsign')).to_have_text('TST0001')
        expect(page.locator('#route')).to_be_hidden()
        page.locator('#follow').tap()
        expect(page.locator('#follow')).to_have_attribute('aria-pressed', 'true')
        page.locator('#toggleDetail').tap()
        expect(page.locator('#alt')).to_have_text('31,100')
        expect(page.locator('#speed')).to_have_text('381')
        expect(page.locator('#profile')).to_be_hidden()
        page.locator('#toggleDetail').tap()
        page.locator('#saved').tap()
        expect(page.locator('#recordings button')).to_have_count(1)
        page.locator('#recordings button').first.tap()
        expect(page.locator('#liveMessage')).to_contain_text('Saved snapshot')
        expect(page.locator('#total')).to_have_text(f'{len(expected):,}')
        page.locator('#replay').tap()
        expect(page.locator('#total')).to_have_text('4,745')
        assert not external and not errors, (external,errors)
    finally:
        page.close()


def check_views(pw, origin, expected, stale=False):
    if not pw:
        return
    for engine in ['chromium', 'firefox', 'webkit']:
        with getattr(pw, engine).launch() as browser:
            live_view(browser, origin, expected, stale)
            print(engine, 'stale' if stale else 'fresh', 'mobile selection, following and recordings passed',flush=True)


def verify(app, pw):
    timestamp, expected = fixture(app)
    with native(app) as origin:
        assert request(origin, '/api/recordings') == {'recordings': []}
        assert request(origin, '/api/recordings/000', 404)['error']
        assert request(origin, '/api/recordings/1', 404)['error']
        with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=20)) as conn:
            for method, headers in [('HEAD', {}), ('GET', {'Sec-Fetch-Site': 'cross-site'}),
                                    ('GET', {'Sec-Purpose': 'prefetch'}), ('GET', {'Purpose': 'prefetch'})]:
                conn.request(method, '/api/live', headers=headers)
                with conn.getresponse() as response:
                    raw = response.read()
                    assert response.status == 503, (response.status, raw[:100])
                    if method == 'GET':
                        assert json.loads(raw)['stale'] is True
            assert request(origin, '/api/recordings') == {'recordings': []}
            conn.request('GET', '/api/events')
            with conn.getresponse() as events:
                assert events.status == 200
                fence = Barrier(8)
                def read(_):
                    fence.wait(timeout=12)
                    return request(origin, '/api/live')
                with ThreadPoolExecutor(max_workers=8) as pool:
                    rows = list(pool.map(read, range(8)))
                first = rows[0]
                assert first['aircraft'] == expected and first['asOf'] == timestamp
                assert all(row == first for row in rows) and first['stale'] is False
                assert first['nextRefresh'] >= timestamp + 240_000
                lines = []
                for _ in range(15):
                    line = events.readline().decode().strip()
                    if line:
                        lines.append(line)
                    if line.startswith('data:'):
                        break
                assert 'event: fleet' in lines and f'data: {timestamp}' in lines, lines
                assert not any('private' in line or 'TST' in line for line in lines)
        saved = {'recordings': [{'id': str(timestamp), 'asOf': timestamp, 'count': len(expected)}]}
        assert request(origin, '/api/recordings') == saved
        historical = request(origin, f'/api/recordings/{timestamp}')
        assert historical == {'asOf': timestamp, 'aircraft': expected}
        check_views(pw, origin, expected)
    assert (app / 'server.count').read_text() == '1'
    (app / 'source.json').write_text('malformed')
    with native(app, name='restart') as origin:
        assert request(origin, '/api/live') == first
        assert request(origin, '/api/recordings') == saved
    assert (app / 'restart.count').read_text() == '0'
    with closing(sqlite3.connect(app / 'feed.sqlite')) as db, db:
        assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',)
        assert db.execute('SELECT next_ms,failed FROM flight_state').fetchone() == (first['nextRefresh'],0)
        assert db.execute('SELECT COUNT(*) FROM flight_recordings').fetchone() == (1,)
        assert 'private-id' not in db.execute('SELECT aircraft FROM flight_recordings').fetchone()[0]
        db.execute('UPDATE flight_state SET next_ms=0')
    with native(app, name='failure') as origin:
        stale = request(origin, '/api/live')
        assert stale['aircraft'] == expected and stale['stale'] is True and stale['asOf'] == timestamp
        assert request(origin, '/api/live') == stale
        check_views(pw, origin, expected, True)
    assert (app / 'failure.count').read_text() == '1'
    with native(app, name='offline', offline=True) as origin:
        offline = request(origin, '/api/live', 503)
        assert offline['stale'] is True and offline['aircraft'] == [] and offline['nextRefresh'] is None
        assert request(origin, '/api/recordings') == saved
    assert (app / 'offline.count').read_text() == '0'
    print('Eight clients, 4,096 filtered positions, one upstream read, events, quota and restart passed',flush=True)


def shared(app):
    timestamp, expected = fixture(app, 512)
    fence = Barrier(2)
    def read(origin):
        fence.wait(timeout=10)
        with closing(HTTPConnection(HOST, urlsplit(origin).port, timeout=12)) as conn:
            conn.request('GET', '/api/live')
            with conn.getresponse() as res:
                data=json.load(res)
                # The other process may still be filling the first reserved snapshot.
                if res.status == 503:
                    assert data['stale'] and data['aircraft'] == [] and data['nextRefresh']
                    return None
                assert res.status == 200
                return data
    with ExitStack() as stack:
        origins=[stack.enter_context(native(app,name=n,database='race.sqlite')) for n in ('a','b')]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(read,origins))
        first=next(row for row in results if row)
        assert first['asOf']==timestamp and first['aircraft']==expected
        assert all(request(origin,'/api/live')==first for origin in origins)
        assert all(request(origin,'/api/recordings')['recordings'][0]['asOf']==timestamp for origin in origins)
    assert sum(int((app/f'{name}.count').read_text()) for name in ('a','b')) == 1
    print('Two independent native processes sharing one SQLite quota made one upstream request',flush=True)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browsers', action='store_true')
    args=parser.parse_args()
    with TemporaryDirectory(prefix='airspace-feed-') as tmp, ExitStack() as stack:
        app=build(Path(tmp))
        shared(app)
        pw=None
        if args.browsers:
            from playwright.sync_api import sync_playwright
            pw=stack.enter_context(sync_playwright())
        verify(app,pw)
