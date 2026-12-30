"""Compare identity, disposal and native input state against the pinned component runtime."""
from component_browser import execute
from ui_fixture import run_browsers


def compare(browser):
    failures = []
    for script, count in [('mixin-contract', 5), ('keyed-children', 53), ('output-keys', 54), ('keyed-focus', 30), ('control-attributes', 240)]:
        expected = execute(browser, 'reference', script)
        actual = execute(browser, 'plasma', script)
        assert len(expected) == count and actual.keys() == expected.keys()
        if script == 'keyed-children':
            fields, events, labels = expected['fragment'][1]
            assert fields == [['b', '2', 'user-2', 1], ['a', '1', 'user-1', 0]]
            assert events == [] and labels == ['b', 'a']
            assert expected['fragmentOne'][1][1] == ['gone-1', 'new-2']
            assert expected['text root merge'][0] == ['ABC', [[0, 'ABC']]]
            assert expected['text root split'][0] == ['ABC', [[0, 'AB'], [2, 'C']]]
            assert expected['text nested continue'][0] == ['ABCDEF', [[0, 'ABC'], [1, 'DEF']]]
            assert expected['text root code point'][0] == ['A🦘C', [[0, 'A🦘C']]]
            assert expected['text root suffix'][2:4] == ['DEF', [False, True, True]]
            assert expected['text root changed'][2:4] == ['XC', [False, False, True, True]]
            assert expected['text root comment'][2:4] == ['BC', [False, True, True, True]]
            assert expected['text range missing'][2:] == ['C', [False, False], True]
        elif script == 'output-keys':
            for name, rows in expected.items():
                _, parent, child = name.split('/')
                assert rows[-1][0] == 'finished' and rows[-1][2] == 0, name
                assert [r[3] for r in rows[:-1]] == list(map(str, range(8))), name
                if parent in ('root', 'component'):
                    assert all(r[0] == 0 and r[5] for r in rows[1:-1]), name
                    assert rows[7][2] == 'edit 6'
                    if child == 'component':
                        assert rows[-1][1] == ['dispose 1']
                if parent in ('host', 'fragment', 'array'):
                    assert rows[1][0] == 1 and rows[1][2] == '', name
                    assert rows[2][0] == 1 and rows[2][2] == 'edit 1', name
                if parent == 'mixed' and child != 'fragment':
                    assert [r[0] for r in rows[:5]] == [0, 1, 1, 1, 2], name
        elif script == 'keyed-focus':
            for name, rows in expected.items():
                assert [row[-1] for row in rows] == ['abc', 'cba', 'bac', 'ba'], name
                assert all(row[:3] == [True, True, True] for row in rows[:3]), (name, rows)
                assert rows[3][0] == ('/outside/' in name), (name, rows)
                if '/input/' in name or '/textarea/' in name or '/nested/' in name:
                    assert all(row[3:5] == [2, 9] for row in rows[:3]), (name, rows)
        elif script == 'mixin-contract':
            assert expected['render 1'][:3] == ['copy', '2', 'button2']
        else:
            assert expected['input checked'][4][-1] is True
        for key, trace in expected.items():
            if trace != actual[key]:
                failures.append(key)
                print(key, trace, 'actual', actual[key])
        print(script, count, 'browser traces')
    assert not failures, failures


if __name__ == '__main__':
    run_browsers(compare)
