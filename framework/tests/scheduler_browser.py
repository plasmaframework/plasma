"""Compare scheduler phases, component updates, failures and bounded cascades."""
from component_browser import execute
from ui_fixture import run_browsers


def compare(browser):
    expected = execute(browser, 'reference', 'scheduler')
    actual = execute(browser, 'plasma', 'scheduler')
    assert expected['directFrame'] is True
    assert expected['initial sync'][-1] == 'onetwothree'
    assert not expected['initial flush']
    assert expected['update order'][1] == ['beforeUpdate', ['p', 'article']]
    assert expected['child first'].count('child') == 1
    assert expected['cascade'][:2] == [51, '51']
    assert 'infinite loop' in expected['cascade'][2][0][1]
    for boundary in ['root', 'range', 'portal']:
        changes = expected['transitions'][boundary]
        assert changes[:3] == [
            ['render', 'one', True, None, None, False, True],
            ['cleanup', 'one'],
            ['render', 'two', True, None, 'light', True, True],
        ]
        assert [row[1] for row in changes if row[0] == 'cleanup'] == ['one', 'two', 'three', 'retry', 'retry']
        assert ['failed', True, 'three'] in changes
        assert ['error', 'failed prop'] in changes and ['updated', True] in changes
        assert changes[-7:] == [
            ['rest', True, False], ['default', True], ['rest', True, True], ['default', True],
            ['rest', False, False], ['default', False], ['required', False],
        ]
    providers = expected['providers']
    assert len(providers) == 30
    for boundary in ['root', 'range', 'portal']:
        def rows(mode):
            return providers[f'{boundary} {mode}']

        assert rows('before commit')[1][0] == 'rejected'
        assert "before Parent's initial render commits" in rows('before commit')[1][1]
        assert ['deferred', False, '2ok'] in rows('reentrant')
        assert ['updated', False] in rows('reentrant')
        assert ['context', 'external', None, None] in rows('lookup')
        for mode in ['remove', 'dispose', 'task throws']:
            assert rows(mode)[-2] == ['cancelled', True, True, None]
        assert rows('task throws')[-3] == ['error', 'cleanup failure']
        for mode in ['sibling', 'scheduled']:
            assert rows(mode)[5:7] == [['error', 'sibling failure'], ['task', 1, False, 'blue1']]
        assert rows('scheduled')[7] == ['child updated', False]
        assert [row[0] for row in rows('order')[5:8]] == ['before', 'resolved', 'after']
        assert ['same retry', True] in rows('retry')
        assert ['retried', False] in rows('retry')
    assert actual.keys() == expected.keys()
    for key, trace in expected.items():
        if key == 'providers':
            assert actual[key].keys() == trace.keys()
            for name, steps in trace.items():
                assert actual[key][name] == steps, (name, steps, actual[key][name])
        else:
            assert actual[key] == trace, (key, trace, actual[key])
    print(len(expected) - 1, 'scheduler traces and', len(providers), 'provider lifecycles matched')
    for script, count in [('root-handles', 22), ('early-edits', 66), ('select-hydration', 16)]:
        expected = execute(browser, 'reference', script)
        actual = execute(browser, 'plasma', script)
        assert len(expected) == count and actual.keys() == expected.keys()
        if script == 'early-edits':
            assert expected['text start capture'][-1] == ['again', 'mine', 'start', True]
            assert expected['text start controlled'][-1] == ['again', 'start', 'start', True]
            assert [row[0] for row in expected['text start focused']] == [
                'insert', 'input', 'render', 'settled', 'again'
            ]
        elif script == 'select-hydration':
            assert expected['true/option/true'][0][2] == [[False, True], [True, False], [True, False]]
        else:
            assert expected['range'][1][3] and not expected['nested'][1][3]
            assert expected['leading'][-1] == '<i>A</i>'
        for key, trace in expected.items():
            assert actual[key] == trace, (key, trace, actual[key])
        print(count, script, 'traces matched')


if __name__ == '__main__':
    run_browsers(compare)
