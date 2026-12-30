"""Exercise picker context, hydration, asynchronous work and native input."""
from component_pages import assert_exports, components, example, install_scenarios
from differential import compare
from ui_pages import run

NAMES = ('listbox', 'select', 'combobox', 'autocomplete')
MODULES = ('ui-control.js', 'ui-events.js', 'anchor.js', 'choices.js', 'choice-controllers.js', 'ui-focus.js',
           'ui-popover.js', 'ui-suggestions.js')


def select(page, portal):
    page.evaluate('portal=>probe.mount(portal)', portal)
    rows = []
    trigger = page.get_by_role('button')

    def record(label):
        rows.append([label, *page.evaluate('probe.read()')])

    def keys(*items):
        for item in items:
            page.keyboard.press(item)
            record(item)

    record('initial')
    trigger.focus()
    keys('b', 'Escape', 'h', 'ArrowDown', 'ArrowDown', 'End', 'Enter')
    trigger.click()
    record('click')
    keys('Home', 'Escape')
    trigger.focus()
    keys('ArrowUp', 'Tab')
    trigger.focus()
    keys('ArrowDown', 'Shift+Tab')
    page.evaluate('model.change({disabled:true})')
    record('disabled')
    trigger.dispatch_event('click')
    record('disabled click')
    page.evaluate('model.change({disabled:false,extra:true,move:true})')
    record('restored')
    trigger.click()
    record('reopen')
    page.locator('[role=option]').filter(has_text='Melbourne').dispatch_event('click')
    record('disabled option')
    page.locator('[role=option]').filter(has_text='Perth').click()
    record('select Perth')
    trigger.click()
    record('open before dispose')
    rows.extend(['transition', *step] for step in page.evaluate('probe.closing()'))
    trigger.click()
    record('dispose while open')
    rows.append(['dispose', *page.evaluate('probe.finish()')])
    return rows


def examples(page):
    example(page, 'listbox_example.mjs')
    page.get_by_role('listbox').focus()
    for key, city in [('ArrowDown', 'Sydney'), ('d', 'Darwin'), ('ArrowDown', 'Sydney')]:
        page.keyboard.press(key)
        item = page.get_by_role('option', name=city)
        item.and_(page.locator('[data-highlighted=true]')).wait_for()
        page.keyboard.press('Enter')
        item.and_(page.locator('[aria-selected=true]')).wait_for()
        assert page.locator('output').text_content() == city
    example(page, 'select_example.mjs')
    page.get_by_role('button', name='Choose a city').click()
    page.get_by_role('listbox').wait_for()
    page.keyboard.press('End')
    page.keyboard.press('Enter')
    page.get_by_role('button', name='Perth').wait_for()
    page.evaluate("""document.forms[0].addEventListener('submit',event=>{
      event.preventDefault()
      globalThis.submitted=Array.from(new FormData(event.target,event.submitter))
    })""")
    page.get_by_role('button', name='Save').click()
    assert page.evaluate('submitted') == [['city', 'Perth']]
    example(page, 'combobox_example.mjs')
    field = page.get_by_role('combobox', name='City')
    field.fill('King')
    field.press('ArrowDown')
    field.press('Enter')
    assert field.input_value() == 'Sydney'
    assert page.locator('[name=city]').input_value() == 'SYD'
    example(page, 'autocomplete_example.mjs')
    field = page.get_by_role('combobox', name='Fruit')
    field.fill('pe')
    page.get_by_role('status').filter(has_text='2 results').wait_for()
    field.press('ArrowDown')
    assert field.input_value() == 'Pear'
    field.press('Escape')
    assert field.input_value() == 'pe'
    field.press('ArrowUp')
    field.press('Enter')
    assert field.input_value() == 'Peach'
    page.get_by_role('button', name='Clear').click()
    assert field.input_value() == ''


def observe(browser, origin, pinned):
    with components(browser, origin, pinned, NAMES, 'blood-picker-components.mjs', (), MODULES) as page:
        install_scenarios(page, {
            'listbox': ('ui-listbox.test.mjs', 'scenario'),
            'select': ('ui-select.test.mjs', 'scenario'),
            'combobox': ('ui-combobox.test.mjs', 'combobox'),
            'autocomplete': ('ui-autocomplete.test.mjs', 'autocomplete'),
            'hydration': ('ui-suggestion-hydration.test.mjs', 'scenario'),
        })
        result = {}
        for name in NAMES:
            result[name + ' markup'] = page.evaluate('name=>probe.markup(name)', name)
        result['listbox'] = page.evaluate("probe.interact('listbox')")
        for name in ('combobox', 'autocomplete'):
            result[name] = []
            for portal in (False, True):
                result[name].extend(page.evaluate('([name,portal])=>probe.interact(name,portal)', [name, portal]))
            result[name + ' hydrate'] = page.evaluate('name=>probe.hydrate(name)', name)
        for portal in (False, True):
            result['select ' + str(portal)] = select(page, portal)
        if not pinned:
            examples(page)
        return page.evaluate('probe.names'), result


def check(browser, origin, engine):
    names, expected = observe(browser, origin, True)
    assert len(expected['listbox']) > 90 and expected['listbox'][-1] == ['dispose', 0, True]
    assert any(row[0] == 'match' and row[1] == 'sky' and row[3] == 'Blue' for row in expected['listbox'])
    assert len(expected['combobox markup']) == 12 and len(expected['autocomplete markup']) == 13
    for name in ('combobox', 'autocomplete'):
        assert sum(r[0] == 'disposed' for r in expected[name]) == 2
        assert sum(r[0] == 'bound' for r in expected[name + ' hydrate']) == 8
        assert sum(r[0] == 'disposed' and r[1] == 0 for r in expected[name + ' hydrate']) == 8
    assert any(r[0] == 'query' and r[2] == 'EventReentry' for r in expected['autocomplete'])
    assert any(r[0] == 'change' and r[1] == 'PEN' and r[-1] == 'PEN' for r in expected['combobox'])
    for portal in (False, True):
        rows = expected['select ' + str(portal)]
        assert rows[1][1] == 'brs' and rows[3][1] == 'syd'
        assert next(r[1] for r in rows if r[0] == 'select Perth') == 'per'
        assert [r[3:5] for r in rows if r[0] == 'transition'] == [[False, True], [False, True], [False, False]]
        assert rows[-1][1] == 0 and rows[-1][-1] == 0
    exports, actual = observe(browser, origin, False)
    assert_exports(names, exports)
    total = 0
    for key, left in expected.items():
        total += compare([(key, i) for i in range(len(left))], left, actual[key])
    print(engine, total, 'picker observations matched with four working examples')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-select.js')
