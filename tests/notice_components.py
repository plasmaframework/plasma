"""Replay delayed hints, interaction signals, announcements and toast timers."""
from component_pages import assert_exports, components, example, install_scenarios, lifecycle
from differential import compare
from surface_components import SUPPORT
from ui_pages import run

NAMES = ('toast', 'tooltip')
MODULES = SUPPORT + ('ui-popover.js', 'notices.js')
OTHERS = ('ui-dialog.js', 'ui-menu.js', 'ui-select.js', 'ui-listbox.js', 'ui-combobox.js',
          'ui-autocomplete.js', 'ui-suggestions.js')
TIMERS = [('start', 0), ('pause', 24000), ('blur', 62000), ('leave', 62000), ('focus', 62000),
          ('before expiry', 35999), ('expired', 1), ('start', 0), ('replace', 30000),
          ('disable', 20000), ('enable', 24000), ('expired again', 1000), ('zero', 0), ('after zero', 1),
          ('start', 0), ('dispose', 0), ('after disposal', 61000)]


def hints(page):
    page.add_style_tag(content='body{margin:120px}button{width:80px;height:32px}'
                               '[role=tooltip]{width:126px;height:40px}span{width:10px;height:8px}')
    hydration = page.evaluate('probe.setup()')
    assert hydration == [True, True, True, 'open', True, 'true']
    page.clock.run_for(32)
    trace = []
    steps = page.evaluate('probe.steps')
    steps.insert(steps.index(['escape', {'repeat': True}]), ['escape', {'isComposing': True}])
    for step in steps:
        if isinstance(step, int):
            page.clock.run_for(step)
        elif isinstance(step, str):
            page.keyboard.press(step)
        else:
            page.evaluate('step=>demo.action(step)', step)
            if step[0] == 'css':
                page.clock.run_for(32)
        trace.append(page.evaluate('demo.snapshot()'))
    layers = page.evaluate('probe.inside()')
    failures = page.evaluate('probe.app.failures()')
    reasons = {e[3] for row in trace for e in row[1]}
    assert reasons == {'disabled', 'escape-key', 'group', 'outside-press', 'trigger-focus',
                       'trigger-hover', 'trigger-press'}
    assert any(r[:2] == ['owner', 'outside-click'] for r in layers)
    assert any(r[0] == 'hint' and r[2] == 'escape-key' for r in layers)
    hover = steps.index(119)
    assert trace[hover][7][0] and not trace[hover + 1][7][0]
    assert [r for r in failures if r[1] != 'state'] == [
        ['trigger', 'root', 'TypeError'], ['popup', 'root', 'TypeError'], ['arrow', 'window', 'TypeError']]
    return dict(trace=trace, layers=layers, failures=failures, hydration=hydration)


def toasts(page):
    install_scenarios(page, {'commands': ('ui-toast.test.mjs', 'commands')})
    target = page.evaluate('probe.target()')
    assert target[:3] == [True, True, True]
    assert target[3] == ['RangeError: Toast timeout must be finite and non-negative'] * 5
    commands = page.evaluate('probe.commands()')
    assert commands[3] == 'toast-2'
    keys = [page.evaluate('flags=>probe.escape(flags)', flags) for flags in
            [dict(cancel=True), dict(isComposing=True), dict(repeat=True), {}]]
    assert [row[:3] for row in keys] == [[True, 1, 1]] + [[True, 0, 0]] * 3, keys
    trace = []
    for shadow in (False, True):
        trace.extend(page.evaluate('shadow=>probe.create().interact(shadow)', shadow))
    page.evaluate('()=>{window.tick=probe.create().timed()}')
    for name, milliseconds in TIMERS:
        if milliseconds:
            page.clock.run_for(milliseconds)
        trace.append(page.evaluate('name=>tick(name)', name))
    entries = {r[0]: r for r in reversed(trace)}
    assert entries['presented'][3] == [] and entries['presented'][7][3] == 'absolute', entries['presented']
    assert entries['guard'][4][5] == 0 and entries['overflow'][5][2][2]
    assert len(entries['before expiry'][2]) == len(entries['after disposal'][2]) == 1
    assert all(entries[key][2] == [] for key in ('expired', 'expired again', 'after zero'))
    page.clock.resume()
    assert page.evaluate('probe.duplicate()') == 'Mount only one toast.root() per Context'
    return dict(trace=trace, commands=commands, target=target, keys=keys)


def usage(page, kind):
    if kind == 'toast':
        example(page, 'toast_example.mjs')
        item = page.get_by_role('dialog', name='Saved')
        page.keyboard.press('F6')
        item.wait_for()
        item.get_by_role('button', name='Dismiss').click()
        assert page.locator('article').count() == 0
    else:
        page.clock.resume()
        example(page, 'tooltip_example.mjs')
        trigger, popup = page.get_by_role('button', name='Copy'), page.get_by_role('tooltip')
        trigger.focus()
        popup.wait_for()
        assert trigger.get_attribute('aria-describedby') == popup.get_attribute('id')
        assert popup.text_content() == 'Copy the selected text'
        page.keyboard.press('Escape')
        popup.wait_for(state='hidden')


def observe(browser, origin, pinned, kind):
    modules = MODULES + (OTHERS if kind == 'tooltip' else ())
    with components(browser, origin, pinned, NAMES, 'blood-notice-components.mjs', ('ui-tooltip.mjs', 'ui-toast.mjs'),
                    modules, viewport=(640, 480)) as page:
        page.clock.install(time='2026-02-01T00:00:00Z')
        page.clock.pause_at('2026-02-01T00:00:10Z')
        page.evaluate("document.body.innerHTML=''")
        views = page.evaluate('kind=>probe.markup(kind)', kind)
        if kind == 'tooltip':
            result = hints(page)
            lifecycle(page, pinned)
            result['listeners'] = page.evaluate('probe.listeners()')
            assert len(result['listeners']) == 28
            assert 'data-state="open"' in views['open'][0] and not views['orphanArrow'][1]
        else:
            result = toasts(page)
            assert len(views) == 20 and 'aria-live="polite"' in views['0'][0]
            assert 'Server secret' not in views['0'][0] and 'inert aria-hidden="true"' in views['2'][0]
            assert sum('positive integer' in row[0] for row in views.values()) == 6
        result['markup'] = views
        if not pinned:
            usage(page, kind)
        return page.evaluate('probe.names'), result


def check(browser, origin, engine):
    for kind in NAMES:
        names, expected = observe(browser, origin, True, kind)
        exports, actual = observe(browser, origin, False, kind)
        assert_exports(names, exports)
        total = 0
        for key, values in expected.items():
            if isinstance(values, dict):
                assert values.keys() == actual[key].keys()
                total += compare(list(values), list(values.values()), [actual[key][k] for k in values])
            else:
                total += compare([(key, i) for i in range(len(values))], values, actual[key])
        print(engine, kind, total, 'observations matched, including markup and a working example')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-toast.js')
