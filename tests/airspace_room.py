"""Check a generated Airspace app's persistent shared room on loopback."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Barrier
import time
from unittest.mock import patch
from urllib.parse import urlencode, urlsplit

from events import exchange, frame, next_event
from server import HOST, serve


INITIAL = dict(mode='replay', at=52_200_000, rate=60, playing=True, selected='', lat=32, lon=5, zoom=1, follow=False)
ROOM = '/api/room'
EVENTS = '/api/events'


def snapshot(port):
    with exchange(port, ROOM) as response:
        assert response.getheader('Cache-Control') == 'no-store'
        assert response.getheader('Content-Type') == 'application/json'
        return json.load(response)


def encode(fields):
    return urlencode({name: str(value).lower() if isinstance(value, bool) else value
                      for name, value in fields.items()})


def post(port, fields, *expected, headers=None):
    data = fields if isinstance(fields, str) else encode(fields)
    values = {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'Origin': f'http://{HOST}:{port}',
        'X-Airspace-Control': '1',
        **(headers or {}),
    }
    with closing(HTTPConnection(HOST, port, timeout=6)) as conn:
        conn.request('POST', ROOM, data, {k: v for k, v in values.items() if v is not None})
        with conn.getresponse() as response:
            raw = response.read()
            assert response.status in expected, (data[:240], values, response.status, raw[:240])
            if response.status in (200, 409):
                assert response.getheader('Cache-Control') == 'no-store'
                assert response.getheader('Content-Type') == 'application/json'
                return response.status, json.loads(raw)


def rejections(port, first):
    valid = dict(INITIAL, revision=0)
    for headers, status in [
        ({'Origin': 'http://other.example'}, 403),
        ({'Sec-Fetch-Site': 'cross-site'}, 403),
        ({'Sec-Fetch-Site': 'same-site'}, 403),
        ({'X-Airspace-Control': None}, 403),
        ({'x-airspace-control': '1'}, 403),
        ({'Content-Type': 'application/json'}, 415),
    ]:
        post(port, valid, status, headers=headers)
    for key in valid:
        post(port, {k: v for k, v in valid.items() if k != key}, 422)
        post(port, encode(valid) + '&' + encode({key: valid[key]}), 422)
    for change in [
        dict(revision='-1'), dict(revision='9007199254740992'), dict(mode='archive'), dict(mode='tour'),
        dict(mode='tour', rate=1440, follow=True), dict(mode='tour', rate=1440, selected='ABC123'),
        dict(at=86400000), dict(at=-1), dict(rate=5), dict(playing='False'),
        dict(selected='TOOLONG99'), dict(selected='QF 1'), dict(selected='aa'),
        dict(selected='QF.01'), dict(selected='.4'), dict(selected='AA.3.6'),
        dict(selected='ABC.50000'), dict(selected='AA.2', mode='live'),
        dict(lat='NaN'), dict(lat='-90.001'), dict(lon='Infinity'), dict(lon='181'),
        dict(zoom='1e400'), dict(zoom='0.999'), dict(follow='1'), dict(stamp=1),
    ]:
        post(port, {**valid, **change}, 422)
    for value in ['%FF', '%2', 'AA%00BB']:
        post(port, encode(valid).replace('selected=', 'selected=' + value), 422)
    post(port, 'x=' + 'a' * 2048, 413)
    assert snapshot(port) == first


def read_push(stream, expected):
    name, cursor, data = next_event(stream)
    assert name == 'event: playback' and cursor.startswith('id: ') and data.startswith('data: ')
    assert json.loads(data[6:]) == expected
    return cursor[4:]


def racing_writers(port, first):
    with exchange(port, EVENTS) as one, exchange(port, EVENTS) as two:
        assert frame(one) == frame(two)
        rejections(port, first)
        gate = Barrier(2)

        def change(callsign):
            update = dict(INITIAL, revision=0, mode='live', at=86_399_999, selected=callsign, playing=False,
                          lat=-43.329, lon=172.68, zoom=8.25, rate=1440, follow=True)
            gate.wait(timeout=5)
            return post(port, update, 200, 409)

        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(change, ['QF12', 'BA5']))
        assert sorted(code for code, _ in replies) == [200, 409]
        current = snapshot(port)
        assert current['revision'] == 1 and current == replies[0][1] == replies[1][1]
        assert current['state']['selected'] == ('QF12' if replies[0][0] == 200 else 'BA5')
        assert current['state']['stamp'] >= first['state']['stamp']
        cursor = read_push(one, current)
        assert read_push(two, current) == cursor
        cleared = dict(INITIAL, at=0, rate=1, lat=90, lon=-180, zoom=24)
        _, saved = post(port, dict(cleared, revision=1), 200)
        assert saved == dict(revision=2, state=dict(cleared, stamp=saved['state']['stamp']))
        tip = read_push(one, saved)
        assert read_push(two, saved) == tip and tip != cursor
    with exchange(port, EVENTS, cursor=cursor) as resumed:
        assert read_push(resumed, saved) == tip
    print('Room validation, racing writers, full conflict snapshot, two subscribers and replay passed')
    return tip


def browser_controls(engine, port):
    base = f'http://{HOST}:{port}'
    browser = engine.launch()
    try:
        start = snapshot(port)
        clients = [browser.new_page(viewport={'width': w, 'height': 810}) for w in (1200, 390)]
        for page in clients:
            page.route('**/__room-client', lambda route: route.fulfill(content_type='text/html', body='<title>Room</title>'))
            page.goto(base + '/__room-client')
            page.evaluate("""async () => {
                const {createActions} = await import('/plasma-actions.js')
                window.pushed = []
                window.events = new EventSource('/api/events')
                await new Promise((ok, fail) => { events.onopen = ok; events.onerror = fail })
                window.room = createActions({
                    initial: await (await fetch('/api/room')).json(),
                    action: '/api/room', headers: {'X-Airspace-Control': '1'}
                })
                events.addEventListener('playback', event => {
                    const record = JSON.parse(event.data)
                    room.apply(record)
                    pushed.push(record)
                })
            }""")
        for step, author in enumerate(clients, 1):
            state = dict(INITIAL, at=72_000_000 + step, playing=step == 1, selected='CX8' if step == 1 else '')
            result = author.evaluate('fields => room.submit(fields)', state)
            assert result['ok'] and result['revision'] == start['revision'] + step, result
            saved = snapshot(port)
            assert saved['state'] == dict(state, stamp=saved['state']['stamp'])
            for page in clients:
                page.wait_for_function('count => pushed.length >= count', arg=step, timeout=6000)
                assert page.evaluate('pushed.at(-1)') == saved
                assert page.evaluate('room.snapshot') == dict(saved, pending=0, error=None)
        invalid = clients[0].evaluate('fields => room.submit(fields)', dict(INITIAL, lat='NaN'))
        assert invalid['status'] == 422 and not invalid['ok']
        for page in clients:
            assert page.evaluate('room.snapshot.state') == saved['state']
            page.evaluate('events.close(); room.dispose()')
        print(f'{engine.name} desktop and mobile action clients received both playback changes and rejected NaN')
    finally:
        browser.close()


def check_room(app, binary, *, browsers=False):
    with TemporaryDirectory(prefix='airspace-room-') as tmp:
        database = Path(tmp) / 'room.sqlite'

        @contextmanager
        def run():
            with patch.dict(os.environ, AIRSPACE_DB=str(database), AIRSPACE_OFFLINE='1'):
                with serve(app, binary, name='Airspace', check_exit=True) as origin:
                    yield urlsplit(origin).port

        before = time.time_ns() // 1_000_000
        with run() as port:
            first = snapshot(port)
            stamp = first['state']['stamp']
            assert before <= stamp <= time.time_ns() // 1_000_000
            assert first == dict(revision=0, state=dict(INITIAL, stamp=stamp))
            cursor = racing_writers(port, first)
            if browsers:
                from playwright.sync_api import sync_playwright

                with sync_playwright() as pw:
                    for engine in (pw.chromium, pw.firefox, pw.webkit):
                        browser_controls(engine, port)
            last = snapshot(port)

        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            rows = db.execute('SELECT revision, state FROM airspace_playback ORDER BY revision').fetchall()
            assert [row[0] for row in rows] == list(range(last['revision'] + 1))
            assert json.loads(rows[-1][1]) == last['state']

        with run() as port, exchange(port, EVENTS, cursor=cursor) as stream:
            reset, new_cursor, data = next_event(stream)
            assert reset == 'event: reset' and data == 'data: {}' and new_cursor != 'id: ' + cursor
            assert snapshot(port) == last
            _, conflict = post(port, dict(INITIAL, revision=0), 409)
            assert conflict == last
            _, after = post(port, dict(INITIAL, revision=last['revision']), 200)
            assert after['revision'] == last['revision'] + 1
            read_push(stream, after)
        print('Independent SQLite read, persisted replay clock, stale cursor reset and restart passed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('binary', type=Path, nargs='?')
    parser.add_argument('--browsers', action='store_true')
    args = parser.parse_args()
    check_room(args.app, args.binary or args.app / 'bin/airspace', browsers=args.browsers)
