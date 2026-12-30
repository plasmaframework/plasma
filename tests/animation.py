"""Compare live animation effects and all six sections of the pinned guide."""
from functools import cache

from browser_modules import CORE
from differential import compare, reference
from ui_pages import document, run

MODULES = tuple(s for s in CORE if s not in ('refresh.js', 'jsx-dev-runtime.js')) + (
    'ui-animation.js', 'motion.js', 'ui-control.js')
NAMES = 'card press notice presence list shuffle switch bounce count velocity drag ripple panel preference'.split()


@cache
def guide():
    spec = {
        'name': '07-animation.md',
        'sha256': 'a6d6fa37ce7b10f4fdfcbe8d1506dbbe18622f34c2972e4651ff937f3123461f',
        'count': 15,
        'blocks': {name: i for i, name in enumerate(NAMES, 1)},
        'extra': {'velocity': {'before': 'import {spring} from "@remix-run/ui/animation"; '
                                         'export function release(card, releaseSpeed, distanceToTarget) {',
                               'after': '}'}}}
    scripts = reference('blood-guide.mjs', spec)
    # The demo imports a separate drag-release.ts which is outside the guide.
    # Emit a known velocity so each implementation receives the same release.
    scripts['release'] = '''
import {createMixin, on} from "remix/component"
export const dragVelocityEvents=createMixin(()=>()=>on('pointerup',event=>{
  const release=new Event('guide-release',{bubbles:true})
  event.currentTarget.dispatchEvent(Object.assign(release,{velocityX:360,velocityY:-100}))
}))
dragVelocityEvents.release='guide-release'
'''
    return scripts


def observe(browser, origin, pinned):
    with document(browser, origin, 'animation', pinned, 'blood-animation.mjs', ['ui-motion.mjs'], modules=MODULES) as page:
        def deliver(route):
            name = route.request.url.rsplit('/guide-', 1)[1].removesuffix('.mjs')
            source = guide()[name].replace('./drag-release.ts', '/guide-release.mjs')
            if not pinned:
                for module, path in (('remix/component/jsx-runtime', 'jsx-runtime'), ('remix/component', 'component'),
                                     ('@remix-run/ui/animation', 'ui-animation')):
                    source = source.replace('"' + module + '"', '"/modules/' + path + '.js"')
            route.fulfill(content_type='text/javascript', body=source)

        page.route('**/guide-*.mjs', deliver)

        def invoke(name):
            return page.evaluate('''name => Promise.race([Promise.resolve(probe[name]()),
                new Promise((_, reject) => setTimeout(()=>reject(new Error('timeout '+name)),15000))])''', name)

        rows = {'timings': invoke('observations'), 'effects': invoke('choreographyRows'),
                'retention': invoke('recoveryRows')}
        if not pinned:
            states, recovery = invoke('direct')
            assert states == [True, False]
            assert set(recovery) == {'split', 'invalidOffset', 'invalidTiming', 'offsetOnly'}
            for name, calls in recovery.items():
                assert calls == rows['retention'][name], (name, calls)
        for mode in ('reduce', 'no-preference'):
            page.emulate_media(reduced_motion=mode)
            media = invoke('media')
            assert media[:2] == [mode == 'reduce'] * 2, media
            if mode == 'reduce':
                assert all(item[2] == 'none' for item in media[2:]), media
            rows[mode] = media
        rows['guide'] = invoke('guide')
        invoke('mountDrag')
        point = page.get_by_role('button', name='Draggable spring dot').bounding_box()
        page.mouse.move(point['x'] + 28, point['y'] + 28)
        page.mouse.down()
        page.mouse.move(point['x'] + 70, point['y'] + 52)
        page.wait_for_function("() => probe.dot()[0] !== '110px' && probe.dot()[4] === 'snappy'")
        held = invoke('dot')
        page.mouse.up()
        page.wait_for_function("() => probe.dot()[0] === '310px'")
        rows['drag'] = [held, invoke('dot')]
        assert invoke('cleanup') == 0
        return rows


def check(browser, origin, engine):
    expected = observe(browser, origin, True)
    assert len(expected['effects']) == 34 and expected['effects'][-1] == ['disposed', 0, 0]
    assert len(expected['retention']) == 9
    assert all(value[-1] == ['after', 0] for value in expected['retention'].values())
    assert len(expected['timings']) == 45 and expected['timings'][18:20] == ['TypeError', 'TypeError']
    assert len(expected['guide']) == 32 and expected['guide'][-1][1:3] == ['idle', True], expected['guide'][-3:]
    events = {event[0]: event for event in expected['effects']}
    assert events['reclaimed'][2] and events['reversed entrance'][3][0][0] == -1
    assert not events['rejected exit'][1] and events['same animation'][1]
    for event in ('invalidTiming', 'invalidOffset'):
        assert expected['retention'][event][-2] == ['failed', 'TypeError']
    examples = {event[0]: event for event in expected['guide']}
    assert examples['reclaim'][1] and not any(examples['detached'][1:])
    assert [index for _, index, _ in examples['layout'][1]] == [2, 1, 0]
    assert examples['count'][1][-1] == 12 and not examples['count'][2]
    assert examples['pointerdown'][1] == 'Pressed' and examples['pointerleave'][1] == 'Press me'
    assert expected['drag'][1][:2] == ['310px', '130px']
    observed = observe(browser, origin, False)
    assert observed.keys() == expected.keys()
    count = 0
    for name, values in expected.items():
        if isinstance(values, dict):
            count += compare(values, values.values(), [observed[name][key] for key in values])
        else:
            count += compare([(name, i) for i in range(len(values))], values, observed[name])
    print(engine, count, 'animation observations matched, including 14 compiled guide examples and both motion modes')


if __name__ == '__main__':
    run('browser', check, script_path='/modules/ui-animation.js')
