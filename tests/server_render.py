"""Render native components with and without a flush marker, then hydrate a real document."""
from collections import Counter
import json
import re
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from controls import ENGINES
from differential import PARITY, compare, generated, native, reference
from server import serve


def element(tag, props=None, *children, **options):
    return dict(tag=tag, props=props or {}, children=children, **options)


def component(name, *children, entry='', props=None, **options):
    return element('Component', props, *children, name=name, entry=entry, **options)


def document(head=(), body=()):
    return element('html', {'lang': 'en-AU'}, element('head', {}, *head), element('body', {}, *body))


def cases():
    e, c = element, component
    hosts = ['Nested <&> α', 1.25, [None, True, False, 'A', -45, ['Z']], e('broken tag'), e('0tag'),
             e('x-task:task', {'data-Name': 'a"\'&', 'aria-label': False, 'label': 5, 'style': '--x:y'}),
             e('label', {'htmlFor': 'gift', 'acceptCharset': 'UTF-8', 'httpEquiv': 'X', 'tabIndex': -1}),
             e('div', {'onload': 'bad', 'OnClick': 'bad', 'bad key': '1', 'a=b': '2', 'id': 'hello'}),
             e('svg', {'viewBox': '0 0 20 20', 'xmlLang': 'en'},
               e('path', {'d': 'M2 3', 'strokeWidth': 2, 'fillRule': 'evenodd', 'xlinkHref': '#a'}),
               e('foreignObject', {}, e('label', {'htmlFor': 'x', 'tabIndex': 3}))),
             e('div', {'style': {'color': 'red', 'marginTop': 2, 'opacity': 0.5, 'msFlex': 2,
                                 '--rating': 5, 'left': 0, 'width': None, 'fontFamily': ['Arial', 'sans-serif']}}),
             e('script', {}, "x && '<ScRiPt' + '</script>'; i < 4;"), e('script', {}, 2),
             e('iframe', srcdoc='<p id="hello">a & b</p>'), e('div', html='<p>raw &</p>'),
             e('template', {'innerHTML': 'no'}), e('iframe', {'srcDoc': 'no'}),
             e('input', {'defaultValue': 'yes', 'defaultChecked': True, 'placeholder': 'x'}),
             e('input', {'defaultValue': 'yes', 'value': None, 'checked': False, 'defaultChecked': True}),
             e('textarea', {'value': None, 'defaultValue': 'a&b<3'}, 'ignored'), e('textarea', {}, 'ignored')]
    for tag in 'area base br col embed hr img input link meta param source track wbr'.split():
        hosts.append(e(tag, {'class': 'test', 'id': 'a'}, 'ignored'))
    for name in ('class', 'className', 'aria-checked', 'data-real', 'data-rmx-document', 'data-rmx-preserve-dom',
                 'contentEditable', 'draggable', 'value', 'disabled', 'hidden', 'defaultValue', 'allowFullScreen'):
        for value in (None, False, True, '', 8, 'α', ['yes', 'no']):
            hosts.append(e('span', {name: value, 'id': 'abc'}, 'Value'))
    for tag, name in [('a', 'href'), ('img', 'src'), ('form', 'action'), ('button', 'formAction'), ('object', 'data')]:
        for value in ('https://site.invalid/?a=1&b=2', '/page', '  vbscript:x', '\njava\tscript:void(0)'):
            hosts.append(e(tag, {name: value}))
    for field in ('defaultValue', 'value'):
        for multiple in (False, True, ''):
            for selected in ('A & B', 2, ['A & B', 2], None):
                hosts.append(e('select', {field: selected, 'multiple': multiple},
                               e('option', {'selected': False}, '  A \n ', e('strong', {}, '& B')),
                               e('optgroup', {'label': 'Other'}, e('option', {'value': 'A & B'}, 'duplicate'),
                                 e('option', {'value': 2, 'selected': True}, 'number'))))
    for tag in ('select', 'optgroup', 'option'):
        raw = e(tag, {'value': 1} if tag == 'select' else {}, html='raw')
        hosts.append(raw if tag == 'select' else e('select', {'value': 1}, raw))
    styles = [{'color': 'red'}, {'padding': 5, 'opacity': 0.25, 'lineHeight': 1.2, 'WebkitTransform': 'none'},
              {'&:hover': {'backgroundColor': 'navy'}, '@media (min-width: 10px)': {'width': 45}},
              {'content': '"雪👋</style>"', '--theme': 'blue'},
              {'@keyframes show': {'from': {'opacity': 0}, 'to': {'opacity': 1}}, 'animation': 'show 1s'}]
    for style in styles:
        for props in ({}, {'className': 'own', 'id': 'abc'}, {'class': 'one', 'className': 'two', 'id': 'abc'}):
            child = e('button', props, 'hit', styles=[style, {'margin': 1}])
            hosts.extend([child, document([], [child, child])])
    box = lambda *kids, **opts: c('Box', *kids, entry='/box.js#Box', **opts)
    counter = c('Counter', entry='/counter.js#Counter', props={'label': 'Tea'}, key='a')
    nested = e('span', {'id': 'child'}, 'α', key='test', styles=[{'color': 'red'}])
    frame = e('Frame', {'src': '/card', 'name': 'search', 'loading': 'lazy'})
    consumer = c('Consumer')
    provider = c('Provider', consumer, props={'value': 'first'})
    maps = e('ImportMap', {'id': 'local', 'value': {'imports': {'__proto__': '/a', 'bad': None}}})
    hosts.extend([counter, box(counter), box(counter, counter), box(nested), box(e('Fragment', {}, nested, 'x', key='k')),
                  box(c('Box', 'server')), box(frame, slots={'detail': counter, 'hidden': e('Portal', {}, 'text')}),
                  box('body', props={'text': '</script><!--', '__proto__': 'ok', 'item': {'$rmx': True, 'type': 'script'},
                                     'other': [{key: 'x'} for key in ('$rmxEntry', '$rmxPortal', '$rmxObject',
                                                                       '$rmxFrame', '$rmxFragment', '$rmxMixin')]}),
                  c('Probe'), [c('Probe'), c('Probe')], provider, [consumer, provider, consumer], c('Fail'), frame,
                  e('Frame', {'src': '/child?x=<', 'name': 'n', 'loading': 'lazy', 'fallback': 'please wait'}),
                  document([maps], [frame, counter]), e('html', {}, counter), document([maps, maps]), maps,
                  document([e('ImportMap', {'value': {'imports': {'bad': 5}}})]),
                  document([e('script', {}, 'console.log("</head></body>")'), e('style', {}, '.a { color: red }')],
                           [e('div', html='<head></head><body></body>'), box('x')])])
    for tree in hosts:
        for stream in (False, True):
            yield dict(tree=tree, stream=stream, nonce='good-123' if stream else None)
    link = c('Box', 'value', entry='file:///box.ts#Box')
    imports = {'imports': {'@app': '/app.js', 'missing': None}, 'scopes': {'/': {'dep': '/dep.js'}},
               'integrity': {'/app.js': 'sha384-test'}}
    entry = {'href': '/box.js', 'preloads': ['/early?x=1&a=2', '/dep.js', '/dep.js'], 'importMap': imports}
    for managed in [None, {}, {'imports': {}}, imports, {'imports': {'@app': 'conflict'}},
                    {'scopes': {'/': {'dep': None}}}, {'integrity': {'/app.js': 'different'}}]:
        head = [] if managed is None else [e('ImportMap', {'value': managed})]
        yield dict(tree=document(head, [link, link]), entries={'file:///box.ts': entry}, stream=True, nonce='yes')
    for authored in [imports, {'imports': {'@app': '/old.js'}}, {'imports': {'missing': 5}}, {'scopes': {}}]:
        head = [e('script', {'type': 'importmap'}, json.dumps(authored, separators=(',', ':')))]
        yield dict(tree=document(head, [link]), entries={'file:///box.ts': entry}, stream=True)
    for changes in [{'href': ''}, {'preloads': ['']}, {'importMap': {'integrity': {'foo': None}}},
                    {'importMap': {'scopes': {'/': False}}}]:
        yield dict(tree=link, entries={'file:///box.ts': entry | changes}, stream=True)


def normalise(text):
    if text is None:
        return None
    # Keep references, reuse and order. Only the per-render random prefix varies.
    assigned, counts = {}, Counter()

    def replace(match):
        key = match[0]
        if key not in assigned:
            counts[key[0]] += 1
            assigned[key] = key[0] + '_' + str(counts[key[0]])
        return assigned[key]

    return re.sub(r'(?:\b[hfe][0-9a-f]{8}\b|s[0-9a-f]{8}(?=-\d+\|))', replace, text)


def check(app):
    rows = list(cases())
    expected = [normalise(s) for s in reference('blood-server-render.mjs', rows)]
    actual = [normalise(s) for s in native(app, rows)]
    assert len(rows) == 461 and expected.count(None) == 25
    paired, differences = [], Counter()
    for row, ref, got in zip(rows, expected, actual, strict=True):
        tree = row['tree']
        tag = tree.get('tag') if isinstance(tree, dict) else None
        if tag in ('broken tag', '0tag'):
            assert ref.startswith('<' + tag + '>') and got is None
            differences['element name'] += 1
        elif tag and '  vbscript:x' in tree['props'].values():
            assert 'vbscript:x' in ref and re.sub(r' [a-z]+="  vbscript:x"', '', ref) == got
            differences['legacy URL'] += 1
        elif tag == 'html' and ref and 'id="local"' in ref:
            assert '"__proto__"' not in ref and ref.replace('"bad":null', '"__proto__":"/a","bad":null') == got
            differences['own module key'] += 1
        else:
            paired.append((row, ref, got))
    assert differences == {'element name': 4, 'legacy URL': 10, 'own module key': 2}, differences
    print(compare(*zip(*paired)), 'server documents matched including', expected.count(None), 'rejections')
    print('Explicit policy differences', dict(differences))
    trusted = [dict(row, trusted=True) for row in rows]
    legacy = [normalise(s) for s in native(app, trusted)]
    assert compare(trusted, expected, legacy) == 461
    print('461 trusted string and stream conversions matched the pinned renderer')


def hydrate(browser, origin, pinned):
    page = browser.new_page()
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    base = (PARITY / 'node_modules/@remix-run/component/dist').resolve()

    def route(req):
        path = urlsplit(req.request.url).path
        if req.request.url != origin + path:
            return req.abort()
        if path == '/' or not pinned and path.startswith('/modules/'):
            return req.continue_()
        if path == '/counter.js':
            return req.fulfill(body='export const name="Counter"', content_type='text/javascript')
        if pinned and path.startswith('/reference/'):
            file = (base / path.removeprefix('/reference/')).resolve()
            if file.is_relative_to(base) and file.suffix == '.js' and file.is_file():
                return req.fulfill(path=file, content_type='text/javascript')
        return req.abort()

    try:
        page.route('**/*', route)
        response = page.goto(origin + '/')
        assert response.status == 200, response.status
        text = response.text()
        assert text.startswith('<!DOCTYPE html><html><head>'), text
        nonce = re.search(r"'nonce-([a-f0-9]{64})'", response.headers['content-security-policy'])[1]
        assert text.count('nonce="' + nonce + '"') == 3, text
        result = page.evaluate("""async pinned => {
          if ((await import('counter')).name !== 'Counter') throw Error('Import map was ignored')
          const node = document.querySelector('button')
          const style = document.querySelector('style')
          const path = pinned ? '/reference/' : '/modules/'
          const {run, clientEntry, on, css} = await import(path + (pinned ? 'index.js' : 'component.js'))
          const {jsx} = await import(path + 'jsx-runtime.js')
          const calls = [], failed = []
          const exports = {
            Counter: clientEntry('/entry.js#Counter', function Counter(handle) {
              let n = 0
              return () => jsx('button', {
                mix: [css({color: 'rgb(22, 44, 66)'}), on('click', () => { n++; handle.update() })],
                children: handle.props.label + ' ' + n
              })
            }),
            Box: clientEntry('/entry.js#Box', function Box(handle) {
              const data = handle.props.data
              if (!data.$rmx || data.$rmxObject.$rmxEntry !== 'hidden' || data.__proto__ !== 'own') {
                throw Error('Descriptor-shaped data changed during hydration')
              }
              let open = false
              window.reveal = () => {open=true; handle.update()}
              return () => jsx('section', { children: open ? [handle.props.children,handle.props.detail] : handle.props.children })
            })
          }
          const app = run({async loadModule(url, name) {
            calls.push([url, name])
            return exports[name]
          }})
          app.addEventListener('error', event => failed.push(event.error.message))
          await app.ready()
          app.flush()
          const same = node === document.querySelector('button')
          const collect = () => [...document.querySelectorAll('button')].map(el => el.textContent)
          const steps = [collect()]
          node.click()
          app.flush()
          steps.push(collect())
          window.reveal()
          app.flush()
          await app.ready()
          app.flush()
          steps.push(collect())
          document.querySelector('button:last-child').click()
          app.flush()
          steps.push(collect())
          const colour = getComputedStyle(document.querySelector('button')).color
          const rules = document.adoptedStyleSheets.flatMap(s => [...s.cssRules]).flatMap(r => [...r.cssRules])
          const shared = !style.isConnected && !document.querySelector('style[data-rmx-style]') &&
            rules.length === 1 && rules[0].selectorText === '.' + style.dataset.rmxStyle &&
            [...document.querySelectorAll('button')].every(el => el.className === style.dataset.rmxStyle)
          app.dispose()
          return {same, shared, steps, calls, failed, colour}
        }""", pinned)
        assert not errors, errors
        assert result['same'] and result['shared'] and not result['failed'], result
        assert result['colour'] == 'rgb(22, 44, 66)' and result['steps'] == [
            ['Click 0'], ['Click 1'], ['Click 1', 'More 0'], ['Click 1', 'More 1']], result
        return result
    finally:
        page.close()


def browsers(app):
    with serve(app, app / 'bin/app', name='Render', clean_path=True, check_exit=True) as origin, sync_playwright() as pw:
        for engine in ENGINES:
            with getattr(pw, engine).launch() as browser:
                print(engine, browser.version)
                expected = hydrate(browser, origin, True)
                actual = hydrate(browser, origin, False)
                assert actual == expected, (expected, actual)
                print('Both runtimes reused the native button, adopted one CSS rule and updated both counters')


if __name__ == '__main__':
    with generated('server_render', ['runtime/render_' + name + '.blood' for name in
                                     ('nodes', 'assets', 'attributes', 'children', 'elements', 'host', 'imports', 'styles')]) as app:
        check(app)
        browsers(app)
