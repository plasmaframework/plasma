"""Compare reload events and server reconciliation in an isolated real page."""
from pathlib import Path
from component_browser import serve
from ui_fixture import run_browsers


def exercise(browser, runtime):
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    page.route('**/frame-lifecycle.mjs', lambda route: route.fulfill(
        path=Path('parity/frame-lifecycle.mjs'), content_type='text/javascript'))
    try:
        page.goto('https://app.invalid/')
        trace = page.evaluate("""async runtime => {
            const {compare} = await import('/frame-lifecycle.mjs')
            return compare(await import(runtime==='reference'?'/reference/index.js':'/plasma/component.js'))
        }""", runtime)
        assert not errors, errors
        return trace
    finally:
        page.close()


def compare(browser):
    expected = exercise(browser, 'reference')
    assert expected['normal']['events'][-4:] == ['side', 'inner', 'outer', 'top']
    assert expected['swap']['field'] == [True, 'edited']
    assert expected['swap']['retained'] == [True, True, True]
    assert expected['source']['retained'] == [False, False, True]
    assert expected['direct']['outcomes'] == [['outer', 'finished'], ['inner', 'aborted']]
    assert expected['error']['errors'] == ['Album failed']
    assert all(status == 'Album failed' for _, status in expected['error']['outcomes'])
    assert expected['supersede']['aborted']
    assert [status for _, status in expected['supersede']['outcomes']] == ['aborted']*4 + ['finished']*4
    assert expected['siblings']['abc-cba'][-1] == [0, 'local0', True, 'a']
    assert expected['siblings']['head'] == [['added', -1], ['colour', 1], ['description', 0]]
    assert expected['client-same']['content'] == '2'
    assert expected['client-change']['outcomes'] == [['parent', 'finished'], ['child', 'finished']]
    assert expected['client-failure']['outcomes'] == [['parent', 'finished'], ['child', 'Nested failure']]
    assert expected['pending-tail']['field'] == [True, 'local']
    assert expected['pending-independent']['content'] == 'Final'
    assert expected['pending-fail']['errors'] == ['Late failure']
    assert expected['pending-supersede']['aborted']
    for start in ('inner', 'top'):
        intercepted = expected[f'overlap-{start}-top-none']
        assert intercepted['events'][-4:] == ['side', 'inner', 'outer', 'top']
        assert intercepted['results'] == [['top', 'finished'], ['inner', 'aborted'], ['side', 'aborted']]
        assert intercepted['retained'] == [True]*3
        assert expected[f'overlap-{start}-top-top']['errors'] == ['top failed']
    resumed = expected['overlap-inner-inner-none']['events']
    assert [row[1] for row in resumed if isinstance(row, list)][-2:] == ['/albums', '/albums']
    assert sum(key.startswith('nested-') for key in expected) == 72
    fresh = expected['nested-outer+top-top-none-2']
    assert fresh['events'][-4:] == ['side', 'inner', 'outer', 'top']
    assert fresh['phases'][0][2] == [
        ['outer', 'aborted'], ['inner', 'aborted'], ['top', 'finished'], ['side', 'finished']]
    assert expected['nested-outer+top-top-outer-2']['errors'] == []
    reused = expected['nested-top+outer-top-none-1']
    assert reused['phases'][0][2][1:3] == [['outer', 'aborted'], ['inner', 'finished']]
    assert reused['results'] == [['top', 'finished'], ['outer', 'finished']]
    for trigger in ('abort', 'complete'):
        trace = expected['takeover-'+trigger]
        assert trace['starts'] == [trigger] and trace['aborted'] == [True, False]
        assert trace['text'].startswith('Replacement')
    assert expected['takeover-same']['aborted'] == [False, None]
    assert expected['takeover-same']['during'][0][0] == ['inner', 'pending']
    for renderer in ('client', 'server'):
        pending = expected[renderer+'-lazy-pending']
        assert pending['after'] == ['Fallback 2', 0, True]
        assert pending['visible'] == ['Resolved 1', 1, True]
        assert pending['outcomes'] == [['photo', 'finished']]
        assert expected[renderer+'-lazy-source']['visible'] == ['Resolved 1', 1, False]
        assert expected[renderer+'-lazy-loaded']['after'] == ['Resolved 2', 2, True]
        failed = expected[renderer+'-lazy-reject']
        assert failed['errors'] == ['lazy failure'] and failed['after'] == ['Resolved 2', 2, True]
    assert len(expected['submissions']['requests']) == 12
    assert expected['submissions']['requests'][0][1] == ['signal', 'target']
    assert expected['submissions']['requests'][-1][4] == 'application/x-www-form-urlencoded'
    assert expected['invalid']['invalid'] == [['TypeError', '/valid', 1]]*3 + [['RangeError', '/valid', 1]]
    assert expected['invalid']['aborted'] is False and expected['invalid']['content'] == 'Valid'
    actual = exercise(browser, 'plasma')
    for key, value in expected.items():
        if actual.get(key) != value:
            print(key, value, 'actual', actual.get(key))
    assert actual == expected, [k for k in expected if expected[k] != actual.get(k)]
    print(len(actual), 'server frame lifecycles matched')


if __name__ == '__main__':
    run_browsers(compare)
