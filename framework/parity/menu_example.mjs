import {createRoot, createElement as h} from 'plasma/component'
import * as menu from 'plasma-ui/menu'

function action(name) {
  return h('div', {mix: menu.item({name})}, name)
}
function panel(...items) {
  const select = menu.onMenuSelect(event => {
    document.querySelector('output').textContent = event.item.label
  })
  return h(menu.Portal, {},
    h(menu.PopoverContext, {},
      h('section', {mix: menu.popover()},
        h('div', {mix: [menu.list(), select]}, ...items))))
}
const root = createRoot(document.querySelector('main'))
root.render(h('div', {},
  h(menu.Context, {label: 'Files'},
    h('button', {type: 'button', mix: menu.trigger()}, 'Files'),
    panel(action('Open'),
      h(menu.Context, {label: 'Export'},
        h('div', {mix: menu.submenuTrigger({})}, 'Export'),
        panel(action('CSV'), action('JSON'))))),
  h('output', {})))
