"""Compare popovers, dialogs and focus boundaries, including portals and slots."""
from component_pages import assert_exports, components, example, install_scenarios
from differential import compare
from ui_pages import run

NAMES = ('dialog', 'popover')
SUPPORT = ('ui-control.js', 'ui-events.js', 'anchor.js', 'choices.js', 'choice-controllers.js', 'ui-focus.js')
SPEC = dict(dialog=('ui-dialog.test.mjs', 'fixture'), popover=('ui-popover.test.mjs', 'exercise'),
            editor=('ui-popover.test.mjs', 'editingHosts'), slots=('ui-popover.test.mjs', 'slottedFields'))


def navigation(page, kind, modal):
    page.evaluate('([kind,mode])=>probe.keyboard(kind,mode)', [kind, modal])
    keys = ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Escape'] if kind == 'dialog' else [
        'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']
    for key in keys:
        page.keyboard.press(key)
        page.evaluate('async key=>{await api.settle();demo.snap(key)}', key)
    if kind == 'dialog':
        return page.evaluate('demo.dispose()')
    return page.evaluate('async()=>{await demo.dispose();return demo.log}')


def dialog(page):
    page.evaluate("probe.setup('dialog')")
    result = {'markup': page.evaluate("probe.markup('dialog')")}
    for portal, modal in [(False, True), (True, True), (True, 'trap-focus'), (True, False)]:
        result[f'session {portal} {modal}'] = page.evaluate(
            '([portal,modal])=>api.session(portal,modal).run()', [portal, modal])
    for modal in [True, False, 'trap-focus']:
        result[f'recovery {modal}'] = page.evaluate('mode=>api.recovery(mode)', modal)
    result['hydration'] = page.evaluate("probe.hydrate('dialog')")
    result['animations'] = page.evaluate('api.session(true,true).animations()')
    result['nested'] = page.evaluate('api.nested()')
    result['initial'] = page.evaluate('api.nested(true)')
    for modal in [True, False]:
        result[f'keyboard {modal}'] = navigation(page, 'dialog', modal)
    page.evaluate('async()=>{window.group=api.mixed(popup);await group.run()}')
    for key in ['Tab', 'Shift+Tab', 'Escape']:
        page.keyboard.press(key)
        page.evaluate('async key=>{await api.settle();group.snap(key)}', key)
    result['mixed'] = page.evaluate('group.finish()')
    result['failures'] = page.evaluate('api.errors()')
    return result


def popover(page):
    page.evaluate("probe.setup('popover')")
    return dict(markup=page.evaluate("probe.markup('popover')"),
                inline=page.evaluate('api.session(false).run()'), portal=page.evaluate('api.session(true).run()'),
                nested=page.evaluate('api.nested()'), hydration=page.evaluate("probe.hydrate('popover')"),
                navigation=navigation(page, 'popover', None), failures=page.evaluate('api.failures()'))


def editing(page):
    page.evaluate("probe.setup('editor')")
    trace = []

    def move(start, key):
        page.evaluate('async id=>{document.getElementById(id).focus();await api.settle()}', start)
        page.keyboard.press(key)
        trace.append(page.evaluate('async()=>{await api.settle();return document.activeElement.id}'))

    page.evaluate('api.mount(false)')
    move('before', 'Tab')
    move('after', 'Shift+Tab')
    page.evaluate("""() => {
      document.getElementById('rich').tabIndex=-1
      document.getElementById('plain').contentEditable='false'
    }""")
    move('before', 'Tab')
    move('after', 'Shift+Tab')
    trace.append(page.evaluate('api.mount(true)'))
    move('rich', 'Shift+Tab')
    move('plain', 'Tab')
    trace.append(page.evaluate("api.mount(true,'details')"))
    trace.append(page.evaluate("api.mount(true,'delivery')"))
    move('last', 'Tab')
    trace.append(page.evaluate("api.mount(true,'empty')"))
    page.evaluate('api.dispose()')
    return trace


def slots(page):
    page.evaluate("probe.setup('slots')")
    rows = []

    def press(key, start=None):
        if start:
            page.locator('#' + start).focus()
        page.keyboard.press(key)
        rows.append(page.evaluate('api.read()'))

    page.locator('#before').focus()
    rows.append(page.evaluate('api.read()'))
    press('Tab')
    press('Shift+Tab', 'after')
    rows.append(page.evaluate("()=>{document.getElementById('before').focus();api.field.remove();return api.read()}"))
    press('Tab')
    page.evaluate("()=>{api.field.slot='end'; api.field.tabIndex=2; api.fields.append(api.field)}")
    press('Shift+Tab', 'after')
    press('Tab', 'before')
    press('Escape')
    rows.append(page.evaluate('api.modal()'))
    press('Shift+Tab')
    press('Tab')
    page.evaluate('api.dispose()')
    return rows


def usage(page, kind):
    example(page, kind + '_example.mjs')
    is_dialog = kind == 'dialog'
    opener = page.get_by_role('button', name='Edit name' if is_dialog else 'Help')
    close = page.get_by_role('button', name='Close' if is_dialog else 'Dismiss')
    first = page.get_by_role('textbox', name='Name') if is_dialog else close
    opener.click()
    first.wait_for()
    assert first.evaluate('node=>node===document.activeElement')
    page.keyboard.press('Escape')
    first.wait_for(state='hidden')
    assert opener.evaluate('node=>node===document.activeElement')
    opener.click()
    close.click()
    first.wait_for(state='hidden')


def observe(browser, origin, pinned, case):
    with components(browser, origin, pinned, NAMES, 'blood-surface-components.mjs', (), SUPPORT,
                    viewport=(700, 550) if case is dialog else (640, 480)) as page:
        install_scenarios(page, SPEC)
        result = case(page)
        if not pinned:
            usage(page, case.__name__)
        if case is popover:
            result['editing'] = editing(page)
            result['slots'] = slots(page)
        return page.evaluate('probe.names'), result


def check(browser, origin, engine):
    for case in [popover, dialog]:
        names, expected = observe(browser, origin, True, case)
        assert all(expected['failures'].values())
        if case is popover:
            assert 'data-state="open"' in expected['markup']['open'][0]
            assert 'Content' not in expected['markup']['portal'][0]
            assert any(r[:2] == ['hide', 'escape-key'] for r in expected['inline'])
            assert any(r[:2] == ['opened', 'first'] for r in expected['portal'])
            assert any(r[:2] == ['Tab', 'last'] for r in expected['navigation'])
            assert expected['editing'] == ['rich', 'plain', 'middle', 'middle', 'rich', 'plain', 'rich',
                                           'summary', 'express', 'express', 'standard']
            assert [r[0] for r in expected['slots']] == ['before', 'postcode', 'city', 'before', 'city', 'postcode',
                                                        'city', 'before', 'city', 'postcode', 'city']
        else:
            reasons = {r[2] for rows in expected.values() if isinstance(rows, list) for r in rows
                       if r and r[0] == 'request'}
            assert {'trigger', 'close', 'programmatic', 'outside-click', 'escape-key', 'focus-out'} <= reasons
        exports, actual = observe(browser, origin, False, case)
        assert_exports(names, exports)
        total = 0
        for key, values in expected.items():
            if isinstance(values, dict):
                assert values.keys() == actual[key].keys()
                total += compare(list(values), list(values.values()), [actual[key][k] for k in values])
            else:
                total += compare([(key, i) for i in range(len(values))], values, actual[key])
        print(engine, case.__name__, total, 'observations matched including keyboard, nesting and recovery')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-dialog.js')
