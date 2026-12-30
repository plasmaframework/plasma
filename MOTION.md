# Floating panels and motion

## Anchor a panel

Serve `req.anchor_script()` on a route such as `/anchor.js`. Use `plasma.anchor_source()` for a static asset. The module runs directly in the browser.

```js
import {anchor} from '/anchor.js'

const panel = document.querySelector('#details')
const button = document.querySelector('#open')
const stop = anchor(panel, button, {
  placement: 'bottom-start',
  offset: 6,
  preferStablePlacement: true
})
panel.addEventListener('close', stop, {once: true})
```

Call `stop()` on dismissal or before removing the panel. It cancels observation and leaves the last position in place. Start a new subscription to change options. The anchor can also be a viewport point with `x`, `y` and optional `width` and `height`. Moving that point or the target moves the panel.

All four sides support centred, `-start` and `-end` alignment. The panel can flip, shift or shrink to fit. Read `panel.dataset.anchorPlacement` to draw an arrow on the correct edge. `inset` moves the panel inside the edge. `relativeTo` selects a descendant to align, including an item inside a scrolling list. `offset`, `offsetX` and `offsetY` accept a number of pixels or a callback receiving the panel. Use elements from the same document.

The [anchor comparison](tests/anchor.py) checks placement, scrolled and transformed ancestors, hidden panels, invalid arguments, resize, polling and disposal in three browser engines.

## Animate a component

Serve the [browser module directory](BROWSER.md#serve-a-module-directory) and use a stable key for each item. Pass `false` to turn off a mixin. A keyed item that returns during its exit resumes from its visible state. The list example animates changes in order and keeps the button's local state.

```js
import {createElement as h, createRoot, on} from '/modules/component.js'
import {animateEntrance, animateExit, animateLayout, prefersReducedMotion, spring}
  from '/modules/ui-animation.js'

function List(handle) {
  let order = ['Sydney', 'Hobart', 'Darwin']
  return () => {
    const timing = prefersReducedMotion() ? false : {...spring('snappy')}
    const fade = timing && {...timing, opacity: 0, initial: false}
    return h('section', {},
      h('button', {type: 'button', mix: on('click', () => {
        order = order.slice().reverse()
        handle.update()
      })}, 'Reverse'),
      h('ul', {}, ...order.map(city => h('li', {
        key: city, mix: [animateEntrance(fade), animateExit(fade), animateLayout(timing)]
      }, city))))
  }
}
const root = createRoot(document.querySelector('main'))
root.render(h(List, {}))
root.flush()
```

Keep ordinary hover and focus effects in CSS. Use `@media (prefers-reduced-motion: reduce)` to disable transitions before the page loads its scripts. `prefersReducedMotion()` reads the current browser preference when called. Re-evaluate it before starting a gesture.

- `animateEntrance` and `animateExit` accept shared timing, style properties and per-property `transition` overrides. Exit can take a function of the current node. `initial: false` skips the first keyed insertion.
- `animateLayout` captures an element before and after the render. Use `size: false` for movement alone. Finish or cancel an imperative animation before handing off the same property.
- `spring('bouncy', {velocity: 2})` accepts velocity in progress per second. Use `String(spring())` for a CSS timing value, `spring.transition(['opacity', 'transform'], 'smooth')` for a full declaration, or spread the iterator into `element.animate` timing options.
- `tween({from: 0, to: 100, duration: 300, curve: easings.easeOut})` yields the initial value on `next()`. Supply animation timestamps to later `next(timestamp)` calls and use the final value on the call that sets `done`.

[The guide replay](tests/animation.py) compiles the 14 TypeScript and TSX blocks in the pinned animation guide and exercises all six sections. The package omits the demo's `drag-release.ts` dependency. Both pages use the same pointer-up adapter with a known release velocity. A separate snippet runs with caller-supplied speed and distance. The test covers the animation response to these inputs. It does not measure pointer velocity.
