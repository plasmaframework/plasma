"""Compare component controls, server markup, real activation and listener ownership."""
from component_pages import assert_exports, components, example, lifecycle
from differential import compare
from ui_pages import run

NAMES = ('button', 'accordion', 'tabs', 'toggle')
EXTRAS = ('ui-controls.mjs', 'button-activation.mjs')


def paint(page):
    page.evaluate("""() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())))""")


def pointer(page, coords, mode, *, during_press):
    page.mouse.move(*coords)
    if during_press:
        # The fixture registered its listener first. Disable within the same
        # trusted event, before the browser performs its default focus action.
        page.evaluate("""() => {
            window.pressed = null
            document.addEventListener('mousedown', () => {
                window.pressed = change('disabled')
            }, {once: true})
        }""")
    page.mouse.down()
    if during_press:
        page.evaluate("""async () => {
            if (!window.pressed) throw Error('Missing mousedown')
            await window.pressed
        }""")
    else:
        if mode == 'disabled':
            paint(page)
        page.evaluate('mode => change(mode)', mode)
    page.mouse.up()


def activation(page):
    result = {}
    keys = ['keep', 'disabled', 'reenable', 'cancel', 'blur', 'dispose']
    cases = [('Enter', keys), ('Space', keys), ('pointer', ['keep', 'disabled', 'dispose']),
             ('press', ['disabled'])]
    for control, tags in [('button', ('button', 'span', 'a')), ('toggle', ('input', 'button', 'span'))]:
        for tag in tags:
            for kind, modes in cases:
                for mode in modes:
                    coords = page.evaluate('spec => prepare(spec)', [control, tag])
                    # Give both pages a painted, focused control before removing
                    # tabindex. Firefox can otherwise coalesce focus and removal.
                    if mode in ('disabled', 'reenable'):
                        paint(page)
                    if kind in ('press', 'pointer'):
                        pointer(page, coords, mode, during_press=kind == 'press')
                    else:
                        page.keyboard.down(kind)
                        if mode in ('disabled', 'reenable'):
                            paint(page)
                        page.evaluate('mode => change(mode)', mode)
                        page.keyboard.up(kind)
                    result['/'.join([control, tag, kind, mode])] = page.evaluate('() => finish()')
    return result


def observe(browser, origin, pinned):
    with components(browser, origin, pinned, NAMES, 'blood-control-components.mjs', EXTRAS,
                    ('controls.js', 'ui-control.js', 'ui-events.js')) as page:
        page.route('**/received*', lambda req: req.fulfill(status=204))
        lifecycle(page, pinned)
        names = page.evaluate('probe.names')
        events = page.evaluate('probe.events()')
        views = page.evaluate('probe.markup()')
        trace = page.evaluate('probe.exercise()')
        records = page.evaluate('probe.actions()')
        actions = activation(page)
        if not pinned:
            messages = []
            page.on('console', lambda msg: messages.append(msg.text))
            example(page, 'controls_example.mjs')
            switch = page.get_by_role('switch')
            switch.click()
            page.locator('[role=switch][aria-checked=true]').wait_for()
            assert 'true' in messages
            page.get_by_role('tab', name='Account').click()
            page.get_by_text('Account details').wait_for()
            assert not switch.is_visible()
        return names, events, views, trace, records, actions


def check(browser, origin, engine):
    expected = observe(browser, origin, True)
    names, events, views, trace, records, actions = expected
    assert 'Sydney-20-26-20north-tab' in views[0] and sum(x.startswith('TypeError:') for x in views) == 3
    assert len(trace) > 150 and len(events) == 12 and len(records) == 556 and len(actions) == 96
    assert [r for r in actions['button/span/Space/keep'] if r[0] == 'click'] == [['click', False, False, 0]]
    assert not [r for r in actions['button/span/Space/reenable'] if r[0] == 'click']
    assert any(r[0] == 'toggle' and r[1] for r in actions['toggle/input/Space/keep'])
    for kind in ('press', 'pointer'):
        disabled = actions[f'toggle/span/{kind}/disabled']
        assert [row[0] for row in disabled[:4]] == ['pointerdown', 'mousedown', 'change', 'focused']
        assert not any(row[0] == 'toggle' for row in disabled)
    contexts = [row for row in trace if row[0] == 'context']
    assert len(contexts) == 4 and contexts[2][11] == 'elsewhere' and contexts[3][11] == 'city'
    assert trace[-1][2] is True and any(row[0] == 'escaped' and row[1] for row in trace)
    actual = observe(browser, origin, False)
    assert_exports(names, actual[0])
    for left, right in zip(expected[1:], actual[1:], strict=True):
        if isinstance(left, dict):
            assert left.keys() == right.keys()
            compare(list(left), list(left.values()), [right[k] for k in left])
        else:
            compare(range(len(left)), left, right)
    print(engine, len(views), 'markup results,', len(trace), 'interaction steps, 12 listeners, '
          '556 patch cases and 96 input sequences matched')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-button.js')
