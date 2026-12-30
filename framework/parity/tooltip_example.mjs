import {createElement as h, createRoot} from 'plasma/component'
import * as hint from 'plasma-ui/tooltip'

function action(id, label, detail) {
  return h(hint.Context, {},
    h('button', {type: 'button', 'aria-describedby': id, mix: hint.trigger()}, label),
    h('div', {id, role: 'tooltip', mix: hint.popup({placement: 'bottom', offset: 8})},
      detail, h('span', {className: 'pointer', mix: hint.arrow({padding: 6})})))
}
const root = createRoot(document.querySelector('main'))
root.render(h(hint.GroupContext, {delay: 300, closeDelay: 80, timeout: 400},
  action('copy-tip', 'Copy', 'Copy the selected text'),
  action('paste-tip', 'Paste', 'Insert the copied text')))
