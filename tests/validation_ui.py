"""Compare client-side schema and form modules in real documents."""
from functools import cache
import json
import re
from server import ROOT
import subprocess

from browser_modules import CORE
from differential import PARITY, compare
from ui_pages import document, run

MODULES = tuple(s for s in CORE if s not in ('refresh.js', 'jsx-dev-runtime.js', 'component-test.js')) + (
    'ui-form.js', 'bindings.js', 'ui-control.js', 'ui-events.js', 'data-schema.js', 'data-schema-internal.js',
    'data-schema-checks.js', 'data-schema-coerce.js', 'data-schema-lazy.js', 'data-schema-form-data.js',
    'data-schema-experimental.js', 'data-schema-experimental-form.js', 'component-server.js',
    'server-resources.js', 'server-stream.js')


@cache
def samples():
    rows = json.loads(subprocess.check_output(['node', PARITY / 'schema-addresses.mjs'], timeout=20))
    assert len(rows) == 1656
    return [[row['kind'], row['input']] for row in rows]


def observe(browser, origin, pinned):
    with document(browser, origin, 'form', pinned, 'blood-validation.mjs', ['ui-form.mjs'],
                  modules=MODULES, aliases=('/data-schema',)) as page:
        results = {'addresses': page.evaluate('inputs => probe.addresses(inputs)', samples())}
        for test in ('core', 'submission', 'constraints', 'feedback', 'unbound', 'privateAlias', 'markup', 'protocols', 'syncOnly', 'compatibility'):
            results[test] = page.evaluate('name => probe[name]()', test)
        if not pinned:
            assert page.evaluate("() => probe.refusals()") == ['TypeError'] * 6 + [{}] * 3 + ['TypeError'] * 2 + [True]
            _, sample = re.findall(r'```js\n(.*?)\n```', (ROOT / 'BROWSER.md').read_text(), re.S)
            page.route('**/profile.mjs', lambda route: route.fulfill(content_type='text/javascript', body=sample))
            example = page.evaluate('() => probe.guide()')
            assert example[:5] == [True, 2, True, ['', False, True], ['Ada', True, False]], example
            assert example[-1][-1] == ['name', True, 0], example
            assert page.evaluate('() => probe.standalone()') == [
                ['name', True, 'required'], ['name', False, 'reserved'], [True, 'ok', 'reserved'], True]
        return results


def check(browser, origin, engine):
    expected = observe(browser, origin, True)
    seen = observe(browser, origin, False)
    assert {name: len(rows) for name, rows in expected.items()} == {
        'addresses': 1656, 'core': 933, 'submission': 173, 'constraints': 385, 'feedback': 143, 'unbound': 34,
        'privateAlias': 1, 'markup': 34, 'protocols': 15, 'syncOnly': 4, 'compatibility': 24}
    assert sum(bool(item['errors']) for item in expected['markup']) == 18
    assert 'scope-field-tags-option-A%20B' in expected['markup'][0]['html']
    assert all(f'value="{v}"' not in expected['markup'][0]['html'] for v in ('hidden', 'sensitive'))
    assert len(expected['constraints']) == 385
    assert expected['constraints'][0] == {'required': True, 'minLength': 2, 'maxLength': 11}
    assert sum(item[0] == 'validation' for item in expected['feedback']) > 50
    assert expected['feedback'][-1][2:] == [True, True, 0]
    assert expected['unbound'][-1] == ['unbound', True, True]
    assert expected['privateAlias'] == {'echo': 'private'} and seen['privateAlias'] == {}
    assert expected['syncOnly'] == ['absent', 'true'] * 2
    assert expected['compatibility'][:4] == expected['syncOnly']
    assert expected['compatibility'][-4:] == [{'publicAnswer': 'Canberra'}] * 4
    assert seen['syncOnly'] == ['TypeError'] * 4
    count = 0
    for name, results in expected.items():
        if name in ('privateAlias', 'syncOnly'):
            continue
        count += compare([(name, i) for i in range(len(results))], results, seen[name])
    print(engine, count, 'validation observations matched, private alias and four async refusals checked separately')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-form.js')
