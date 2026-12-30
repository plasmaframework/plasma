"""Serve shared browser test inputs against the two independent module graphs."""
from contextlib import contextmanager
import re
from functools import cache

from browser_modules import CORE
from differential import PARITY
from ui_pages import document

CLIENT = tuple(s for s in CORE if s not in ('refresh.js', 'jsx-dev-runtime.js', 'component-test.js'))
SERVER = ('component-server.js', 'server-resources.js', 'server-stream.js')


@contextmanager
def components(browser, origin, pinned, names, fixture, extras, dependencies, *, server=True, viewport=(800, 600)):
    assets = CLIENT + (SERVER if server else ()) + tuple(dependencies) + tuple('ui-' + s + '.js' for s in names)
    with document(browser, origin, names[0], pinned, fixture, extras, viewport, assets, aliases=('/ui',)) as page:
        yield page


def lifecycle(page, pinned):
    # ui-lifecycle exercises the mixin side in both documents. Route only the
    # fixture's import specifiers to the relevant browser modules.
    def adapt(req):
        text = (PARITY / 'ui-lifecycle.mjs').read_text()
        text = text.replace("'/ui/dist/'+file", ("'/ui/'" if pinned else "'/modules/ui-'") + '+file')
        if not pinned:
            text = text.replace("'@remix-run/component'", "'/modules/component.js'")
        req.fulfill(content_type='text/javascript', body=text)
    page.route('**/ui-lifecycle.mjs', adapt)


def assert_exports(expected, actual):
    assert expected.keys() == actual.keys()
    for name in expected:
        assert expected[name] and set(expected[name]) <= set(actual[name]), (name, expected[name], actual[name])


def example(page, filename):
    # The installed comparison's example is already a regular ES module.
    def supply(req):
        source = (PARITY / filename).read_text()
        source = source.replace("'plasma/component/jsx-runtime'", "'/modules/jsx-runtime.js'")
        source = re.sub(r"""(['"])plasma-ui/([a-z-]+)\1""", r"'/modules/ui-\2.js'", source)
        source = re.sub(r"""(['"])plasma/component\1""", "'/modules/component.js'", source)
        req.fulfill(content_type='text/javascript', body=source)
    page.route('**/' + filename, supply)
    page.evaluate("async file => { document.body.innerHTML='<main></main>'; await import('/'+file) }", filename)


@cache
def scenarios(entries):
    from differential import reference
    return reference('blood-ui-scenarios.mjs', dict(entries))


def install_scenarios(page, spec):
    modules = scenarios(tuple(spec.items()))
    source = ',\n'.join(name + ':(' + value + ')' for name, value in modules.items())
    page.evaluate('() => {window.scenarios={' + source + '}}')
