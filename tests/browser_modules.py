"""Exercise native browser modules from a generated Blood project."""
import json
import re
import subprocess

from differential import PARITY, compare, reference
from files import exchange
from ui_pages import document, run

CORE = ('client.js', 'navigation.js', 'frame-assets.js', 'prefetch.js', 'reconcile.js', 'typed-target.js',
        'mixins.js', 'styles.js', 'component.js', 'component-test.js', 'refresh.js', 'jsx-dev-runtime.js',
        'jsx-runtime.js')


def inventory(origin):
    status, _, body = exchange(origin, 'GET', '/modules')
    modules = json.loads(body)
    assert status == 200 and set(CORE) <= set(modules)
    assert len(modules) == len(set(modules))
    sources = {}
    for name in modules:
        assert re.fullmatch('[a-z-]+[.]js', name)
        status, fields, data = exchange(origin, 'GET', '/modules/' + name)
        assert status == 200 and fields['content-type'] == 'text/javascript; charset=utf-8'
        assert data and b'node_modules' not in data
        sources[name] = data.decode()
        # The assertion API shares an interoperable Symbol.for() key with the
        # pinned matcher. It is a literal value, never a package import.
        if name == 'assert.js':
            marker = b"Symbol.for('@remix-run/assert/partialMatcher')"
            assert data.count(marker) == 1
            data = data.replace(marker, b'')
        assert b'@remix-run/' not in data
    stats = reference('blood-module-links.mjs', sources)
    assert stats['links'] > 0 and stats['computed'] > 0, stats
    print(stats['links'], 'literal module links checked,', stats['computed'], 'dynamic expressions')
    for path in ('unknown.js', 'component.js.map', 'node_modules', 'component.JS'):
        assert exchange(origin, 'GET', '/modules/' + path)[0] == 404
    print(len(modules), 'native ES modules and local imports checked')


def import_catalogue(browser, origin):
    # A syntactically valid path can still be missing a named export.
    # Evaluate the shipped files together without the oracle's import map.
    names = json.loads(exchange(origin, 'GET', '/modules')[2])
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    allowed = {origin + '/modules/' + name for name in names} | {origin + '/'}
    try:
        page.route('**/*', lambda req: req.continue_() if req.request.url in allowed else req.abort())
        page.goto(origin + '/')
        entries = page.evaluate("""async names => Promise.all(names.map(async name =>
            [name, Object.keys(await import('/modules/' + name))]))""", names)
        assert [name for name, _ in entries] == names
        for name, keys in entries:
            if name in ('choice-controllers.js', 'ui-dialog.js', 'ui-listbox.js', 'ui-select.js', 'ui-menu.js'):
                assert not set(keys) & {'bindListboxKeys', 'listboxModel', 'typeahead', 'watchApproach', 'focusCandidates'}
        assert not errors, errors
    finally:
        page.close()


def compiled():
    source = """import ts from 'typescript'
        const tsx = 'export default <><button key={0} disabled class="a">{"<test>"} {2n}</button><i>Hi</i></>'
        const output = [ts.JsxEmit.ReactJSX, ts.JsxEmit.ReactJSXDev].map(jsx =>
          ts.transpileModule(tsx, {compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.ESNext,
            jsx, jsxImportSource:'remix/component'}, fileName:'case.tsx'}).outputText)
        console.log(JSON.stringify(output))
    """
    js = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', source], cwd=PARITY, timeout=20))
    for path, module in zip(('jsx-runtime', 'jsx-dev-runtime'), js, strict=True):
        assert 'remix/component/' + path in module
    return js


def check(browser, origin, engine):
    import_catalogue(browser, origin)
    samples = compiled()
    def observe(pinned):
        with document(browser, origin, 'remix/component', pinned, 'blood-browser.mjs', modules=CORE) as page:
            elements = page.evaluate('() => probe.elements()')
            assert len(elements) == 1826
            def deliver(route):
                js = samples[int(route.request.url.rsplit('-', 1)[1][0])]
                if not pinned:
                    js = re.sub(r'remix/component/(jsx(?:-dev)?-runtime)', r'/modules/\1.js', js)
                route.fulfill(content_type='text/javascript', body=js)
            page.route('**/compiled-*.mjs', deliver)
            examples = page.evaluate('() => probe.compiler()')
            assert len(examples) == 2 and examples[0] == examples[1] and '&lt;test&gt;' in examples[0]
            legacy = page.evaluate('() => probe.handles(true)')
            ordinary = page.evaluate('() => probe.handles(false)')
            assert len(legacy) == 18 and legacy[:2] == [['c1', 'c2', 'c1'], ['frame', 'props']]
            assert [ok for _, ok in legacy[2:10]] == [False] * 6 + [True, True]
            assert legacy[10:] == ordinary == [
                ['container', False], ['root', False],
                ['first', 'first', True, 'local', True, True],
                ['first', 'first', True, 'first', False, True],
                ['parent', 'first', True, 'parent', False, True],
                ['parent', 'TypeError'],
                ['recovered', 'first', False, 'recovered', False, True],
                [2, True],
            ], ordinary
            roots = page.evaluate('() => probe.roots()')
            assert len(roots) == 25 and roots[-1][0] == 0 and all(roots[-1][1])
            return elements + examples, roots, legacy + ordinary

    expected = observe(True)
    actual = observe(False)
    for label, reference, seen in zip(('JSX', 'test and refresh', 'component handle'), expected, actual, strict=True):
        total = compare(range(len(reference)), reference, seen)
        print(engine, total, label, 'observations matched Remix 3.5.0')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/component.js', setup=inventory)
