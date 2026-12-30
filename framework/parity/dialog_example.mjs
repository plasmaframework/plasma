import {createElement as h, createRoot} from 'plasma/component'
import * as dialog from 'plasma-ui/dialog'

const root = createRoot(document.querySelector('main'))
root.render(h(dialog.Context, {},
  h('button', {mix: dialog.trigger()}, 'Edit name'),
  h(dialog.Portal, {},
    h('div', {mix: dialog.backdrop()}),
    h(dialog.SurfaceContext, {},
      h('section', {mix: dialog.surface()},
        h('h2', {mix: dialog.title()}, 'Edit name'),
        h('p', {mix: dialog.description()}, 'Enter a display name.'),
        h('input', {'aria-label': 'Name', mix: dialog.focusOnShow()}),
        h('button', {mix: dialog.close()}, 'Close')
      )
    )
  )
))
