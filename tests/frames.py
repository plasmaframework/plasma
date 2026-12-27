"""Compare persistent and targeted frames with the installed Remix 3.5.0 runtime.

Build bin/plasma first. All network traffic is intercepted or sent to a disposable
generated server on loopback. Never import a test module from a shipped app.
"""
from contextlib import contextmanager
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from files import script
from server import ROOT, serve

PARITY = ROOT / 'framework/parity'
DIST = (PARITY / 'node_modules/@remix-run/component/dist').resolve()
SCRIPT = PARITY / 'blood-frames.mjs'
DOCS = {'/': 'A', '/next': 'B', '/invalid': 'C', '/post': 'D'}
ORACLE = 'https://reference.invalid'
TRACK = {*DOCS, '/lazy', '/piece', '/save', '/saved', '/denied', '/again', '/bad', '/revision'}


def reference(route, pages):
    url = urlsplit(route.request.url)
    if url.hostname != 'reference.invalid':
        return route.abort()
    path = url.path
    if path in DOCS:
        status = 422 if path in ('/invalid', '/post') else 200
        return route.fulfill(content_type='text/html', status=status, body=pages[DOCS[path]])
    if path.startswith('/reference/'):
        module = (DIST / path.removeprefix('/reference/')).resolve()
        if module.is_relative_to(DIST) and module.is_file() and module.suffix == '.js':
            return route.fulfill(content_type='text/javascript', path=module)
    if path == '/piece':
        value = 'Saved' if route.request.method == 'POST' else 'Details'
        return route.fulfill(content_type='text/html', body=f'<strong id="readout">{value}</strong>')
    if path == '/lazy':
        return route.fulfill(content_type='text/html', body='<b id="loaded">Visible</b>')
    return route.abort()


@contextmanager
def session(browser, origin, pages, *, handles=False, fallback=False):
    page = browser.new_page(viewport={'width': 660, 'height': 530})
    page.set_default_timeout(7000)
    if fallback:
        page.add_init_script("Object.defineProperty(window, 'NavigationPrecommitController', {value:undefined})")
    errors = []
    requests = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    prefix = 'x-remix-' if origin == ORACLE else 'x-plasma-'

    def track(request):
        url = urlsplit(request.url)
        if url.path in TRACK:
            headers = request.headers
            requests.append([url.path, request.method, request.resource_type,
                             headers.get(prefix + 'frame'), headers.get(prefix + 'target'),
                             request.post_data, urlsplit(headers.get('referer', '')).path])

    page.on('request', track)

    def resolve(route):
        request = route.request
        path = urlsplit(request.url).path
        if path == '/probe.mjs':
            return route.fulfill(path=SCRIPT, content_type='text/javascript')
        if handles:
            values = {'/next': 'Next', '/echo': request.method, '/unavailable': 'Try again',
                      '/latest': 'Latest', '/error': 'Error', '/json': '{}', '/delayed': 'Stale'}
            if path in values:
                code = {'/unavailable': 422, '/error': 500, '/json': 409}.get(path, 200)
                return route.fulfill(status=code,
                                     content_type='application/json' if code == 409 else 'text/html',
                                     body=f'<strong id="readout">{values[path]}</strong>')
        if origin == ORACLE:
            return reference(route, pages)
        if request.url.startswith(origin + '/'):
            return route.continue_()
        return route.abort()

    page.route('**/*', resolve)
    try:
        page.goto(origin + '/')
        if origin == ORACLE:
            page.evaluate("async () => (await import('/probe.mjs')).reference()")
        else:
            page.wait_for_function('document.querySelector("#outer")?.dataset.label === "A"')
        expect(page.locator('#inner')).to_have_text('A')
        yield page, requests
        assert not errors, errors
    finally:
        page.close()


def exercise(browser, origin, pages):
    with session(browser, origin, pages, handles=True) as (page, _):
        outgoing = []

        def collect(request):
            url = urlsplit(request.url)
            if url.path in ('/next', '/echo', '/unavailable', '/latest', '/error', '/json'):
                outgoing.append([url.path, url.query, request.method,
                                 request.headers.get('content-type'), request.post_data])

        page.on('request', collect)
        result = page.evaluate("async which => (await import('/probe.mjs')).exercise(which)",
                               'remix' if origin == ORACLE else 'plasma')
        return result, outgoing


def navigate(browser, origin, pages):
    with session(browser, origin, pages) as (page, requests):
        rows = []
        page.evaluate("window.initial = document")
        for selector, label in [(None, 'A'), ('#next', 'B'), ('#invalid', 'C'), ('#send', 'D')]:
            if selector:
                page.locator(selector).click()
            expect(page.locator('#sibling')).to_have_text(label)
            rows.append(page.evaluate("""() => [document===window.initial, document.title,
                document.querySelector('meta[name=description]').content,
                document.getElementById('outer').dataset.label, document.getElementById('inner').textContent,
                document.getElementById('sibling').textContent, location.pathname]"""))
        return rows, requests


def targeted(browser, origin, pages):
    with session(browser, origin, pages) as (page, requests):
        field = page.locator('#draft')
        field.fill('unsaved')
        rows = []
        for selector, label in [('#target', 'Details'), ('#save', 'Saved')]:
            page.locator(selector).click()
            expect(page.locator('#readout')).to_have_text(label)
            expect(field).to_have_value('unsaved')
            rows.append([label, urlsplit(page.url).path, page.title()])
        assert not [r for r in requests if r[0] == '/lazy'], requests
        page.locator('#pending').evaluate("el => el.scrollIntoView()")
        expect(page.locator('#loaded')).to_have_text('Visible')
        return rows, requests


def sample(browser, origin, pages):
    handles, outgoing = exercise(browser, origin, pages)
    views, visits = navigate(browser, origin, pages)
    targets, trips = targeted(browser, origin, pages)
    return handles, outgoing, views, visits, targets, trips


def compare(browser, origin, pages):
    expected = sample(browser, ORACLE, pages)
    handles, outgoing, views, visits, targets, trips = expected
    assert handles['failures'] == ['500', '409']
    assert handles['aborted'] == [True, True, False]
    assert handles['results'][-1] == ['Latest', True, 'my notes', True, '/']
    assert [r[0] for r in outgoing] == [
        '/next', '/echo', '/echo', '/unavailable', '/error', '/json', '/latest'
    ]
    assert views == [[True] + [label] * 5 + [path] for path, label in DOCS.items()]
    assert [r[:3] for r in visits] == [['/', 'GET', 'document'], ['/next', 'GET', 'fetch'],
                                     ['/invalid', 'GET', 'fetch'], ['/post', 'POST', 'fetch']]
    assert [r[-1] for r in visits[1:]] == ['/', '/next', '/invalid']
    assert targets == [['Details', '/piece', 'A'], ['Saved', '/piece', 'A']]
    assert [r[4] for r in trips] == [None, 'panel', 'panel', 'later']
    actual = sample(browser, origin, {})
    for key, got, want in zip(('reload', 'encoding', 'views', 'visits', 'targets', 'lazy'),
                              actual, expected, strict=True):
        assert got == want, (key, got, want)


def frame_race(browser, origin, pages):
    def sample_race(base, mode, fallback=False):
        with session(browser, base, pages, fallback=fallback) as (page, _):
            return page.evaluate("""async ([which, mode]) =>
                (await import('/probe.mjs')).race(which, mode)""",
                ['remix' if base == ORACLE else 'plasma', mode])

    for mode in ('422', '500', '409', 'offline', 'post', 'cross'):
        ref = sample_race(ORACLE, mode)
        turns = ['direct', 'first', 'latest', 'after']
        cross = mode == 'cross'
        starts = [[step, 'get', 'target' if i else None] for i, step in enumerate(turns)]
        if mode == 'post':
            starts[1] = ['first', 'post', 'edit']
        assert ref['starts'] == starts, ref
        assert ref['aborted'] and ref['requests'] == [
            [step, 'later' if cross and i >= 2 else 'panel', i < 3,
             'v=hello' if i == 1 and mode == 'post' else None] for i, step in enumerate(turns)
        ], ref
        cancelled = ['aborted', 'aborted']
        shown = mode in ('422', 'cross', 'post')
        result = cancelled + ['shown' if shown else mode]
        errors = [] if shown else [mode]
        history = [None, 'latest']
        assert ref['pending'] == ['Initial', None, 'latest', 'latest', 'unsaved', True, 0,
                                  cancelled + ['pending'], [], history], ref
        delivered = ['Current' if shown and not cross else 'Initial', 'Current' if cross else None]
        state = [*delivered, 'latest', 'latest', 'unsaved', True]
        assert ref['settled'] == [*state, 1, result, errors, history], ref
        assert ref['late'] == [*state, 1 + cross, result, errors, history], ref
        assert ref['after'] == ['Initial' if cross else 'Recovered', 'Recovered' if cross else None,
                                'after', 'after', 'unsaved', True, 2 + cross,
                                result + ['shown'], errors,
                                history + ['after'] if shown else [None, 'after']], ref
        actual = sample_race(origin, mode)
        assert actual == ref, (mode, actual, ref)
        # Exercise GET replacement without a history precommit hook even if the
        # installed browsers all provide one. The original POST still runs once.
        if browser.browser_type.name == 'chromium' and mode in ('500', 'post'):
            assert sample_race(ORACLE, mode, True) == ref
            assert sample_race(origin, mode, True) == ref


def shell_history(browser, origin, pages):
    for fallback in ([False, True] if browser.browser_type.name == 'chromium' else [False]):
        for mode in ('failed', 'malformed', 'missing', 'stream'):
            with session(browser, origin, pages, fallback=fallback) as (page, _):
                result = page.evaluate("""async mode =>
                    (await import('/probe.mjs')).shellHistory(mode)""", mode)
            shown = mode == 'stream'
            previous = '/next' if shown else '/'
            visits = ['/', '/next', '/piece'] if shown else ['/', '/piece']
            assert result['first'] == ['Initial', ['/', '/next'], int(not shown)], result
            assert result['after'] == ['Changed', visits, not shown], result
            assert result['back'] == ['Initial', previous] and result['forward'] == ['Changed', '/piece'], result
            assert result['retained'] and len(result['errors']) == int(not shown), result
            target = 'panel' if mode in ('malformed', 'missing') else None
            assert result['requests'] == [
                ['/next', 'get', target], ['/piece', 'get', 'panel'],
                [previous, 'get', None], ['/piece', 'get', 'panel'],
            ], result


def ownership(browser, origin):
    with session(browser, origin, {}) as (page, _):
        observed = page.evaluate("async () => (await import('/probe.mjs')).nested()")
        focus = [True, 'draft', True, 1, 4]
        expected = [
            [True, True, True, 'B', 'B', 'B', True, *focus],
            [['New', 'C'], True, *focus],
            [['C', 'New'], True, *focus],
            [['First'], False, True, *focus],
            [True, 'Changed', True, 'B'],
            ['mount outer', 'mount inner', 'mount sibling', 'mount alternative', 'dispose inner',
             'mount sibling', 'dispose sibling'],
        ]
        assert observed == expected, observed
        observed = page.evaluate("async () => (await import('/probe.mjs')).streams()")
        assert observed == [
            ['Wait', 'Café'], 1, ['Response too large', 'Unexpected document base', 'Different frame'],
            ['Expected a same-origin frame URL'] * 4, 'Current', True, True, True,
        ], observed


def lifecycle(browser, origin):
    with session(browser, origin, {}) as (page, _):
        observed = page.evaluate("async () => (await import('/probe.mjs')).transfers()")
        assert observed == [True, True, True, '/start'], observed
        observed = page.evaluate("async () => (await import('/probe.mjs')).documents()")
        assert observed == [['Current', 'Current', 'Current', 'Inside'],
                            ['Different frame'] * 2, ['Different frame'], False], observed
    for action, methods, content in [('resume', ['get', 'get'], 'Visible'),
                                     ('immediate', ['get', 'get'], 'Visible'),
                                     ('post', ['post'], 'Pending'),
                                     ('replace', ['get'], 'Chosen')]:
        with session(browser, origin, {}) as (page, requests):
            observed = page.evaluate(
                "async action => (await import('/probe.mjs')).interruptedLazy(action)", action)
            assert observed == [methods, True, content], (action, observed)
            # Only a resumed request goes through to the server.
            assert [row[1] for row in requests if row[0] == '/lazy'] == (
                ['GET'] if content == 'Visible' else []), requests


def writes(browser, origin):
    with session(browser, origin, {}) as (page, requests):
        page.evaluate("""() => {
            window.initial = document
            window.errors = []
            addEventListener('plasma:error', e => errors.push(e.detail.message))
        }""")
        send = page.locator('#send')
        for i, path in enumerate(('/again', '/denied', '/bad'), 1):
            send.evaluate("(el, path) => el.form.action = path", path)
            send.click()
            page.wait_for_function("i => errors.length === i", arg=i)
            expect(page.locator('#inner')).to_have_text('A')
            assert page.evaluate('document === window.initial')
            assert len(requests) == i + 1 and requests[-1][:3] == [path, 'POST', 'fetch'], requests
        send.evaluate("el => el.form.action = '/save'")
        with page.expect_response(origin + '/save') as response:
            send.click()
        assert response.value.status == 204, response.value
        headers = response.value.headers
        assert headers['x-plasma-redirect'] == '/saved' and headers['cache-control'] == 'no-store', headers
        assert not {'location', 'content-type', 'content-encoding'}.intersection(headers), headers
        page.wait_for_url(origin + '/saved')
        expect(page.locator('#inner')).to_have_text('E')
        assert page.evaluate('document === window.initial')
        assert [r[:3] for r in requests[4:]] == [
            ['/save', 'POST', 'fetch'], ['/saved', 'GET', 'fetch']
        ], requests
        page.locator('#next').click()
        expect(page.locator('#inner')).to_have_text('B')
        for direction, expected in [('back', 'E'), ('forward', 'B')]:
            page.evaluate('op => navigation[op]().finished.then(() => null)', direction)
            expect(page.locator('#inner')).to_have_text(expected)
        assert page.evaluate('document === window.initial')
        assert [r[:3] for r in requests[6:]] == [
            ['/next', 'GET', 'fetch'], ['/saved', 'GET', 'fetch'], ['/next', 'GET', 'fetch']
        ], requests


def redirected_shell(page, origin):
    """Relative metadata and controls must use the final URL at the shell commit."""
    visits = []
    name = page.locator('[data-plasma-view]').get_attribute('data-plasma-view')

    def respond(route):
        path = urlsplit(route.request.url).path
        visits.append((path, route.request.method))
        if path.startswith('/orders/'):
            destination = '/receipts/42' if path == '/orders/save' else '/receipts/bad'
            route.fulfill(status=204, headers={'X-Plasma-Redirect': destination})
            return
        view = name if path == '/receipts/42' else 'incompatible'
        route.fulfill(content_type='text/html', body=f'''<!doctype html>
          <head><title>Receipt</title><link rel="canonical" href="42"></head>
          <body><main data-plasma-view="{view}"><a id="edit" href="edit">Edit</a></main></body>
          </html><!-- rmx:flush document -->''')

    page.route('**/orders/*', respond)
    page.route('**/receipts/*', respond)
    page.evaluate("""() => {
      addEventListener('plasma:error', e => document.documentElement.dataset.receiptError = e.detail.message)
      const observer = new MutationObserver(() => {
        const edit = document.getElementById('edit')
        if (!edit) return
        observer.disconnect()
        window.receipt = [location.href, edit.href, document.querySelector('link[rel=canonical]')?.href]
      })
      observer.observe(document.body, {childList:true, subtree:true})
      const form = document.createElement('form')
      form.method = 'post'
      form.setAttribute('data-plasma-nav','')
      form.action = '/orders/bad'
      document.body.append(form)
      window.order = form
      form.requestSubmit()
    }""")
    expect(page.locator('html')).to_have_attribute('data-receipt-error', 'Different document')
    expect(page).to_have_url(origin + '/orders/bad')
    expect(page.locator('#edit')).to_have_count(0)
    page.evaluate("() => { order.action = '/orders/save'; order.requestSubmit() }")
    expect(page.locator('#edit')).to_have_text('Edit')
    values = page.evaluate('window.receipt')
    assert values == [origin + '/receipts/' + leaf for leaf in ('42', 'edit', '42')], values
    assert visits == [('/orders/bad', 'POST'), ('/receipts/bad', 'GET'),
                      ('/orders/save', 'POST'), ('/receipts/42', 'GET')], visits


def controls(browser, origin):
    with session(browser, origin, {}) as (page, requests):
        page.evaluate("""() => {
            window.initial = document
            const submit = document.querySelector('#send')
            submit.form.method = 'get'
            submit.formAction = '/piece'
            submit.name = 'choice'
            submit.value = 'two'
            submit.dataset.plasmaTarget = 'panel'
        }""")
        button = page.locator('#send')
        button.click()
        expect(page.locator('#readout')).to_have_text('Details')
        assert urlsplit(page.url).query == 'v=hello&choice=two', page.url
        button.evaluate("""el => {
            el.formMethod = 'post'
            el.formEnctype = 'multipart/form-data'
        }""")
        with page.expect_request(origin + '/piece') as submission:
            button.click()
        request = submission.value
        assert request.method == 'POST', request
        assert request.headers['content-type'].startswith('multipart/form-data; boundary=')
        expect(page.locator('#readout')).to_have_text('Saved')
        assert page.evaluate('document === window.initial')
        assert len(requests) == 3 and [r[4] for r in requests] == [None, 'panel', 'panel'], requests
        page.evaluate("() => navigation.back().finished.then(() => null)")
        expect(page.locator('#readout')).to_have_text('Details')
        assert requests[-1][1:5] == ['GET', 'fetch', 'true', 'panel'], requests
        # A missing target should keep a normal full-page response.
        page.locator('#target').evaluate("el => el.dataset.plasmaTarget = 'missing'")
        page.locator('#target').click()
        expect(page.locator('#inner')).to_have_text('E')
        assert requests[-1][:5] == ['/piece', 'GET', 'document', None, None], requests


def enhancement(browser, origin):
    with session(browser, origin, {}) as (page, requests):
        page.evaluate("""async () => {
            const {createActions} = await import('/actions.js')
            const form = document.querySelector('#send').form
            form.action = '/revision'
            const edits = createActions({action:'/revision', initial:{revision:0, state:'Before'},
              optimistic: () => 'Pending'})
            window.states = []
            edits.subscribe(view => states.push(view.state))
            edits.enhance(form)
        }""")
        page.locator('#send').click()
        page.wait_for_function("states.at(-1) === 'Confirmed'")
        assert page.evaluate("states") == ['Before', 'Pending', 'Confirmed']
        assert len(requests) == 2 and requests[-1][:5] == ['/revision', 'POST', 'fetch', None, None]
        page.locator('#target').evaluate("""link => {
            link.href = '/departures/next'
            link.dataset.plasmaSrc = 'piece?source=alternative'
        }""")
        page.locator('#target').click()
        expect(page.locator('#readout')).to_have_text('Details')
        assert requests[-1][:5] == ['/piece', 'GET', 'fetch', 'true', 'panel']
        assert page.url == origin + '/departures/next' and page.title() == 'A'
        page.evaluate("""async () => {
            await plasmaFrames.get('later').replace('<b id="manual">Chosen</b>')
            document.getElementById('manual').scrollIntoView()
        }""")
        expect(page.locator('#manual')).to_be_in_viewport()
        assert all(r[0] != '/lazy' for r in requests)


def check(app):
    pages = json.loads(subprocess.check_output(['node', SCRIPT], cwd=ROOT, timeout=30))
    with serve(app, app / 'bin/app', name='Frames', clean_path=True, check_exit=True) as origin:
        script(origin, '/frames.js')
        script(origin, '/actions.js')
        with sync_playwright() as pw:
            for engine in (pw.chromium, pw.firefox, pw.webkit):
                with engine.launch() as browser:
                    compare(browser, origin, pages)
                    frame_race(browser, origin, pages)
                    shell_history(browser, origin, pages)
                    ownership(browser, origin)
                    lifecycle(browser, origin)
                    writes(browser, origin)
                    with session(browser, origin, {}) as (page, _):
                        redirected_shell(page, origin)
                    controls(browser, origin)
                    enhancement(browser, origin)
                    print(engine.name, browser.version,
                          'frames, pending navigations, lazy reveal and restoration, nested keys, form encodings, 422, redirects and history passed')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O')
    with TemporaryDirectory(prefix='plasma-frames-') as tmp:
        cli = ROOT / 'bin/plasma'
        app = Path(tmp) / 'app'
        subprocess.run([cli, 'new', 'app'], cwd=tmp, check=True, timeout=90)
        shutil.copyfile(ROOT / 'tests/frames.blood.in', app / 'app/main.blood')
        (app / 'public').mkdir(exist_ok=True)
        shutil.copyfile(PARITY / 'blood-frame-components.mjs', app / 'public/app.js')
        subprocess.run(['blood', 'pkg', 'fetch'], cwd=app, check=True, timeout=180)
        subprocess.run([cli, 'build'], cwd=app, check=True, timeout=600)
        check(app)
