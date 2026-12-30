import {createElement as h, createRoot, on} from 'plasma/component'
import * as popup from 'plasma-ui/popover'

function Help(handle) {
  let open = false
  function show(next) {
    open = next
    void handle.update()
  }
  return () => h(popup.Context, {},
    h('button', {
      type: 'button', 'aria-expanded': open,
      mix: [popup.anchor({placement: 'bottom-start', offset: 6}),
        popup.focusOnHide(), on('click', () => show(!open))]
    }, 'Help'),
    h(popup.Portal, {}, h(popup.SurfaceContext, {},
      h('section', {mix: popup.surface({open, closeOnAnchorClick: false,
        onHide: () => show(false)})},
        h('button', {type: 'button', mix: [popup.focusOnShow(),
          on('click', () => show(false))]}, 'Dismiss')))))
}
const root = createRoot(document.querySelector('main'))
root.render(h(Help, {}))
