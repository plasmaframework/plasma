"""Compare menu trees, focus, delayed activation, transitions and ownership."""
from component_pages import assert_exports, components, example
from differential import compare
from surface_components import SUPPORT
from ui_pages import run


def observe(browser, origin, pinned, portal):
    with components(browser, origin, pinned, ('menu',), 'blood-menu-components.mjs', ('ui-menu.mjs',),
                    SUPPORT + ('ui-popover.js',)) as page:
        exports = page.evaluate('probe.names')
        page.clock.install(time='2026-02-01T00:00:00Z')
        page.clock.pause_at('2026-02-01T00:00:10Z')
        page.add_style_tag(content='body{margin:80px} button{width:88px;height:32px}'
                                   '[role^=menuitem]{width:118px;height:28px}')
        markup = page.evaluate('probe.markup()')
        hydration = page.evaluate('mode=>probe.setup(mode)', portal)
        page.clock.run_for(32)
        steps = page.evaluate('probe.steps')
        trace = [page.evaluate('demo.snapshot()')]
        for step in steps:
            if isinstance(step, int):
                page.clock.run_for(step)
            elif isinstance(step, str):
                page.keyboard.press(step)
            else:
                page.evaluate('step=>demo.run(step)', step)
            page.clock.run_for(32 if isinstance(step, list) and step[0] == 'menu' else 12)
            page.wait_for_function("()=>!document.activeElement?.closest('[data-popover]:not([data-open])')",
                                   polling=10, timeout=1500)
            trace.append(page.evaluate('demo.snapshot()'))
        failures = page.evaluate('probe.model.failures()')
        if not pinned and portal:
            page.clock.resume()
            example(page, 'menu_example.mjs')
            page.get_by_role('button', name='Files').focus()
            for keys, label in [(['ArrowUp', 'ArrowRight', 'Enter'], 'CSV'), (['ArrowDown', 'Enter'], 'Open')]:
                for key in keys:
                    page.keyboard.press(key)
                page.wait_for_function("""value=>document.querySelector('output').textContent===value&&
                    document.activeElement===document.querySelector('button')&&!document.querySelector('[data-open]')""",
                                       arg=label)
        return exports, markup, hydration, steps, trace, failures


def check(browser, origin, engine):
    for portal in (True, False):
        names, markup, hydration, steps, trace, failures = observe(browser, origin, True, portal)
        assert 'data-menu-submenu="true"' in markup['inline'][0] and 'Cloud' not in markup['portalled'][0]
        assert 'matching menu.PopoverContext' in markup['wrong'][1][0]
        chosen = [item for row in trace for item in row[1] if item[0] == 'bubble']
        assert {'Cloud', 'Grid', 'Bookmark', 'Sort', 'Archive', 'Résumé'} <= {item[6] for item in chosen}
        assert all(row[1] and row[2] and not row[3] and row[4] for row in chosen)
        assert len(failures) >= 8 and hydration == [True, True, True, 'true'] * 2
        cancel = steps.index(['transition', 'cancel'])
        assert trace[cancel][4][3] == 'dismissing' and trace[cancel + 1][4][3] == 'idle'
        position = steps.index(['menu', 215, 164])
        assert trace[position + 1][6][14][-1] == ['bottom-start', '215px', '164px']
        exports, seen, hydrated, replay, events, errors = observe(browser, origin, False, portal)
        assert_exports(names, exports)
        assert seen.keys() == markup.keys() and steps == replay
        compare(list(markup), list(markup.values()), [seen[k] for k in markup])
        compare(['hydration', 'failures'], [hydration, failures], [hydrated, errors])
        compare(['initial', *steps], trace, events)
        print(engine, 'portal' if portal else 'inline', len(markup), 'menu views,', len(trace),
              'steps and', len(failures), 'failures matched')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-menu.js')
