"""Real HTTP pulls and independent frame completion against the locked renderer."""
from http.client import parse_headers
import json
import re
import shutil
import socket
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

from fixture_cache import require_source, temporary_project
from files import script

from server import ROOT, request, wait_for, reset_on_close, serve
from workers import raw


def reset(app):
    for name in ('first', 'second', 'title', 'tail', 'end'):
        for prefix in ('release-', 'started-', 'cancelled-'):
            (app / (prefix + name)).unlink(missing_ok=True)
    (app / 'fail').unlink(missing_ok=True)


def normalise(chunks):
    ids = re.findall(r'<!-- rmx:f:(f[a-f0-9]{8}) -->', chunks[0])
    assert len(set(ids)) == len(ids) == 3
    for index, frame in enumerate(ids):
        chunks = [c.replace(frame, f'frame-{index}') for c in chunks]
    return chunks


def chunk(reader):
    # TCP can split a single HTTP chunk into several reads.
    size = int(reader.readline(64), 16)
    data = reader.read(size)
    assert len(data) == size and reader.read(2) == b'\r\n'
    return data.decode()


def compare(app, origin, port):
    expected = json.loads(subprocess.check_output(
        ['node', ROOT / 'framework/parity/blood-streams.mjs'], timeout=15))
    assert set(expected) == {'document', 'fragment', 'failure', 'blocked'}, expected
    for mode, ref in expected.items():
        reset(app)
        if mode == 'blocked':
            assert ref == {'chunks': [], 'errors': ['unavailable']}
            body = request(origin, '/page/blocked', status=500)
            assert json.loads(body) == {'error': 'Frame rendering failed'}
            assert not (app / 'started-first').exists() and not (app / 'started-second').exists()
            continue
        if mode == 'failure':
            (app / 'fail').touch()
        assert ref['errors'] == (['unavailable'] if mode == 'failure' else [])
        with held(port, '/page/' + mode) as sock, sock.makefile('rb') as reply:
            assert reply.readline().startswith(b'HTTP/1.1 200 ')
            headers = parse_headers(reply)
            assert headers.get('Transfer-Encoding') == 'chunked' and 'Content-Length' not in headers
            chunks = [chunk(reply)]
            wait_for(app / 'started-first')
            wait_for(app / 'started-second')
            assert request(origin, '/fast') == b'ready'
            (app / 'release-second').touch()
            chunks.append(chunk(reply))
            (app / 'release-first').touch()
            if mode != 'failure':
                chunks.append(chunk(reply))
            assert chunk(reply) == '' and reply.read() == b''
            assert normalise(chunks) == ref['chunks'], chunks
    print('Remix shell, metadata, markers, reverse completion, blocking and late failure passed')


def held(port, path):
    sock = socket.create_connection(('127.0.0.1', port), timeout=8)
    sock.sendall(f'GET {path} HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n'.encode())
    return sock


def wire(app, origin, port):
    for method, path, code in [('HEAD', 'head', 200), ('GET', 'empty', 204)]:
        data = raw(port, f'{method} /bytes/{path} HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n'.encode())
        assert data.startswith(f'HTTP/1.1 {code} '.encode()) and data.endswith(b'\r\n\r\n'), data
    assert not (app / 'unexpected').exists()
    for version in ['1.0', '1.1']:
        data = raw(port, f'GET /bytes/data HTTP/{version}\r\nHost: local\r\n\r\n'.encode())
        head, body = data.split(b'\r\n\r\n', 1)
        assert head.count(b'Set-Cookie: ') == 2 and b'Content-Length' not in head
        lines = head.split(b'\r\n')
        assert [x for x in lines if x.startswith(b'Set-Cookie:')] == [b'Set-Cookie: one=1', b'Set-Cookie: two=2']
        assert b'X-Empty: ' in lines, lines
        assert [x for x in lines if x.startswith(b'X-Detail:')] == [b'X-Detail: \tone:two \t', b'X-Detail: caf\xc3\xa9'], lines
        assert b'Content-Type: application/octet-stream' in head and b'Cache-Control: no-store' in head
        if version == '1.1':
            assert b'Transfer-Encoding: chunked' in head
            assert body == b'4\r\n\x00\xff\r\n\r\n4\r\ndata\r\n0\r\n\r\n', body
        else:
            assert b'Transfer-Encoding' not in head and body == b'\x00\xff\r\ndata'
    for path in ['zero', 'abort', 'oversize']:
        data = raw(port, f'GET /bytes/{path} HTTP/1.1\r\nHost: local\r\n\r\n'.encode())
        assert data.split(b'\r\n\r\n', 1)[1] == b'4\r\n\x00\xff\r\n\r\n', data[:300]
    reset(app)
    with held(port, '/page/hold') as blocked:
        wait_for(app / 'started-title')
        assert request(origin, '/fast') == b'ready'
        assert not (app / 'started-first').exists()
        (app / 'release-title').touch()
        assert blocked.recv(1024).startswith(b'HTTP/1.1 200')
        wait_for(app / 'started-first')
        wait_for(app / 'started-second')
        reset_on_close(blocked)
    wait_for(app / 'cancelled-first')
    wait_for(app / 'cancelled-second')
    with held(port, '/bytes/other') as other:
        wait_for(app / 'started-other')
        with held(port, '/bytes/wait') as abandoned:
            wait_for(app / 'started-wait')
            assert request(origin, '/fast') == b'ready'
            busy = raw(port, b'GET /bytes/full HTTP/1.1\r\nHost: local\r\nConnection: close\r\n\r\n')
            assert busy.startswith(b'HTTP/1.1 503 ') and b'Retry-After: 1' in busy
            reset_on_close(abandoned)
        wait_for(app / 'cancelled-wait')
        assert request(origin, '/bytes/again') == b'\x00\xff\r\nagain'
        # An orderly half-close still needs the remainder of the stream.
        other.shutdown(socket.SHUT_WR)
        (app / 'release-other').touch()
        with other.makefile('rb') as reader:
            assert reader.read().endswith(b'5\r\nother\r\n0\r\n\r\n')
        assert not (app / 'cancelled-other').exists()
    with held(port, '/bytes/pressure') as slow:
        wait_for(app / 'chunk-0')
        # Leave a 128 MiB stream unread while another response completes.
        assert request(origin, '/bytes/quick') == b'\x00\xff\r\nquick'
        assert not (app / 'chunk-8192').exists()
        assert slow.recv(1024).startswith(b'HTTP/1.1 200')
    print('Binary framing, HEAD, 204, aborts, capacity, disconnect and stalled reader passed')


def browsers(app, origin):
    with sync_playwright() as pw:
        for engine in [pw.chromium, pw.firefox, pw.webkit]:
            browser = engine.launch()
            try:
                for mode in ('success', 'failure', 'noscript'):
                    reset(app)
                    if mode == 'failure':
                        (app / 'fail').touch()
                    page = browser.new_page(java_script_enabled=mode != 'noscript')
                    errors = []
                    page.on('pageerror', lambda err: errors.append(str(err)))
                    page.goto(origin + '/page/browser', wait_until='commit')
                    expect(page.locator('h1')).to_have_text('Today')
                    expect(page.locator('p')).to_have_text(['First pending', 'Second pending'])
                    field = page.locator('input')
                    field.fill('my draft')
                    (app / 'release-second').touch()
                    if mode != 'noscript':
                        expect(page.locator('b')).to_have_text('Second')
                        expect(page.locator('p')).to_have_text('First pending')
                        expect(field).to_be_focused()
                    (app / 'release-first').touch()
                    page.wait_for_load_state()
                    expected = {'success': ['First', 'Second'], 'failure': ['Second'], 'noscript': []}
                    expect(page.locator('b')).to_have_text(expected[mode])
                    expect(page.locator('p')).to_have_count(2 - len(expected[mode]))
                    expect(field).to_have_value('my draft')
                    page.locator('button').click()
                    page.wait_for_url(origin + '/fast?q=my+draft')
                    assert page.locator('body').inner_text() == 'ready' and not errors, errors
                    page.close()
                reset(app)
                page = browser.new_page()
                page.goto(origin + '/bytes/split', wait_until='commit')
                page.wait_for_function("document.querySelector('template')?.content.textContent.includes('Part')")
                expect(page.locator('main')).to_have_text('Pending')
                (app / 'release-tail').touch()
                expect(page.locator('main')).to_have_text('Part two')
                (app / 'release-end').touch()
                page.wait_for_load_state()
                page.close()
                print(engine.name, browser.version, 'progressive reveal, split template, failure, focus and native form passed')
            finally:
                browser.close()


def check(app, binary, *, browser=True):
    with serve(app, binary, name='Streams', clean_path=True, check_exit=True) as origin:
        port = urlsplit(origin).port
        wire(app, origin, port)
        compare(app, origin, port)
        if browser:
            browsers(app, origin)
        stop = held(port, '/bytes/stop')
        wait_for(app / 'started-stop')
    stop.close()
    wait_for(app / 'cancelled-stop')
    print('Producer shutdown passed')


def fare_during_navigation(browser, origin):
    page = browser.new_page()
    page.goto(origin + '/')
    # Submit as soon as the new shell appears, before its deferred lookups.
    page.evaluate("""() => {
      const observer = new MutationObserver(() => {
        if (!document.title.startsWith('Manly')) return
        observer.disconnect()
        window.pendingTimetable = !document.querySelector('table')
        const button = document.querySelector('button[name=party][value="3"]')
        button.form.requestSubmit(button)
      })
      observer.observe(document.head, {subtree:true, childList:true})
    }""")
    page.get_by_text('Reverse route').click()
    expect(page.locator('.total')).to_have_text('AUD 27.00 for 3 adults')
    assert page.evaluate('window.pendingTimetable')
    expect(page.locator('tbody tr')).to_have_count(4)
    expect(page.locator('.wharf strong')).to_have_text('Wharf 1')
    expect(page.locator('.wharf')).to_contain_text('Step-free boarding')
    expect(page.locator('.total')).to_have_text('AUD 27.00 for 3 adults')
    # The timetable was still arriving, but the board had already rendered.
    assert page.evaluate("navigation.entries().slice(-2).map(entry => entry.url)") == [
        origin + '/?from=manly', origin + '/?from=manly&party=3'
    ]
    page.close()


def failed_board(browser, origin):
    page = browser.new_page()
    requests = []

    def unavailable(route):
        requests.append(route.request.is_navigation_request())
        route.fulfill(status=503, content_type='text/html', body='<h1>Unavailable</h1>')

    page.route('**/?from=manly', unavailable)
    response = page.goto(origin + '/')
    policy = response.headers['content-security-policy']
    assert "default-src 'self'" in policy and "'unsafe-eval'" not in policy
    page.locator('#draft').fill('Meet at the ferry')
    page.evaluate("""() => {
      window.failures = []
      window.initialBoard = document
      addEventListener('plasma:error', e => {
        failures.push(e.detail.message)
        document.documentElement.dataset.boardFailures = String(failures.length)
      })
    }""")
    page.get_by_text('Reverse route').click()
    # WebKit enforces the document CSP when Playwright evaluates a polling string.
    expect(page.locator('html')).to_have_attribute('data-board-failures', '1')
    assert requests == [False], requests
    assert page.evaluate("window.initialBoard === document && failures.length === 1 && failures[0].includes('503')")
    expect(page.locator('#draft')).to_have_value('Meet at the ferry')
    expect(page.locator('.wharf strong')).to_have_text('Wharf 3')
    # This board never rendered. The fare should take its place in history.
    page.get_by_role('button', name='3 adults').click()
    expect(page.locator('.total')).to_have_text('AUD 27.00 for 3 adults')
    for direction, path, price in [('back', '/', 'AUD 9.00 for 1 adult'),
                                   ('forward', '/?from=quay&party=3', 'AUD 27.00 for 3 adults')]:
        page.evaluate('d => navigation[d]().finished.then(() => null)', direction)
        expect(page).to_have_url(origin + path)
        expect(page.locator('.total')).to_have_text(price)
        expect(page.locator('#draft')).to_have_value('Meet at the ferry')
        assert page.evaluate('window.initialBoard === document && failures.length === 1')
        assert requests == [False], requests
    page.close()


def harbour(app):
    with serve(app, app / 'bin/app', name='Harbour', clean_path=True, check_exit=True) as origin:
        script(origin, '/frames.js')
        with sync_playwright() as pw:
            for engine in [pw.chromium, pw.firefox, pw.webkit]:
                browser = engine.launch()
                try:
                    for scripts in (True, False):
                        page = browser.new_page(java_script_enabled=scripts, viewport={'width': 320, 'height': 800})
                        page.goto(origin + '/')
                        if not scripts:
                            page.get_by_text('View full board').first.click()
                        else:
                            page.evaluate('window.initialBoard = document')
                        for direction, wharf, from_name in [('quay', 'Wharf 3', 'Circular Quay'), ('manly', 'Wharf 1', 'Manly')]:
                            if direction == 'manly':
                                page.get_by_text('Reverse route').click()
                            expect(page.locator('.wharf strong')).to_have_text(wharf)
                            expect(page.locator('.wharf')).to_contain_text('Step-free boarding')
                            expect(page.locator('tbody tr')).to_have_count(4)
                            assert page.title().startswith(from_name + ' to ')
                            assert page.locator('script[src]').count() == int(scripts)
                            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                            csv = request(origin, '/sailings.csv?from=' + direction).decode().splitlines()
                            assert len(csv) == 5 and csv[0] == 'From,To,Departs,Arrives'
                            for i, row in enumerate(csv[1:]):
                                cells = page.locator('tbody tr').nth(i).locator('td').all_text_contents()
                                fields = row.split(',')
                                assert fields[0] == from_name and fields[2:] == cells[:2]
                        if scripts:
                            assert page.evaluate('window.initialBoard === document')
                            page.evaluate('() => navigation.back().finished.then(() => null)')
                            expect(page.locator('.wharf strong')).to_have_text('Wharf 3')
                            page.evaluate('() => navigation.forward().finished.then(() => null)')
                            expect(page.locator('.wharf strong')).to_have_text('Wharf 1')
                            expect(page.locator('.wharf')).to_contain_text('Step-free boarding')
                            assert page.evaluate('window.initialBoard === document')
                        expect(page.locator('.total')).to_have_text('AUD 9.00 for 1 adult')
                        if scripts:
                            page.locator('#draft').fill('Meet at the ferry')
                            page.evaluate("window.timetable = document.querySelector('table')")
                        for party, price in [(3, 27), (2, 18)]:
                            with page.expect_response(lambda r: f'party={party}' in r.url) as response:
                                page.get_by_role('button', name=f'{party} adults').click()
                            reply = response.value
                            assert reply.headers['vary'] == 'X-Plasma-Frame, X-Plasma-Target', reply.headers
                            assert reply.request.is_navigation_request() == (not scripts)
                            assert reply.request.headers.get('x-plasma-target') == ('fare' if scripts else None)
                            expect(page.locator('.total')).to_have_text(f'AUD {price}.00 for {party} adults')
                            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                        if scripts:
                            page.evaluate('() => navigation.back().finished.then(() => null)')
                            expect(page.locator('.total')).to_have_text('AUD 27.00 for 3 adults')
                            assert page.evaluate("window.timetable === document.querySelector('table')")
                            expect(page.locator('#draft')).to_have_value('Meet at the ferry')
                            # A fare entry belongs to a specific board. Back from
                            # another board must restore the whole parent first.
                            page.get_by_text('Reverse route').click()
                            expect(page.locator('.wharf strong')).to_have_text('Wharf 3')
                            # The wharf belongs to the first chunk. Complete
                            # the visit before testing ordinary traversal.
                            # fare_during_navigation covers an interrupted visit.
                            page.evaluate('async () => { await navigation.transition?.finished }')
                            expect(page.locator('tbody tr')).to_have_count(4)
                            for move, direction, header, wharf, price in [
                                    ('back', 'manly&party=3', 'Manly', 'Wharf 1', 'AUD 27.00 for 3 adults'),
                                    ('forward', 'quay', 'Circular Quay', 'Wharf 3', 'AUD 9.00 for 1 adult')]:
                                path = origin + '/?from=' + direction
                                with page.expect_request(path) as request_info:
                                    page.evaluate(f'() => navigation.{move}().finished.then(() => null)')
                                headers = request_info.value.headers
                                assert headers.get('x-plasma-frame') == 'true' and 'x-plasma-target' not in headers
                                expect(page).to_have_url(path)
                                expect(page).to_have_title(re.compile('^' + header + ' to '))
                                expect(page.locator('.wharf strong')).to_have_text(wharf)
                                expect(page.locator('input[name=from]').last).to_have_value(direction.split('&')[0])
                                expect(page.locator('tbody tr')).to_have_count(4)
                                expect(page.locator('.total')).to_have_text(price)
                                expect(page.locator('#draft')).to_have_value('Meet at the ferry')
                                assert page.evaluate('window.initialBoard === document')
                        else:
                            expect(page.locator('script[src]')).to_have_count(0)
                            expect(page.locator('tbody tr')).to_have_count(4)
                        page.close()
                    fare_during_navigation(browser, origin)
                    failed_board(browser, origin)
                    print(engine.name, 'Harbour, mobile layout, pending fares, board history, failed GET, script-free board and CSV passed')
                finally:
                    browser.close()


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with temporary_project('plasma-streams-') as temp:
        cli = ROOT / 'bin/plasma'
        subprocess.run([cli, 'new', 'app'], cwd=temp, check=True)
        app = temp / 'app'
        for module in ('runtime/exchange.blood', 'runtime/streams.blood'):
            require_source(app, module)
        shutil.copyfile(ROOT / 'tests/streams.blood.in', app / 'app/main.blood')
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app, app / 'bin/app')
        subprocess.run([cli, 'new', 'harbour', '--stream'], cwd=temp, check=True)
        demo = temp / 'harbour'
        for command in ['test', 'build']:
            subprocess.run([cli, command], cwd=demo, check=True, timeout=600)
        harbour(demo)
