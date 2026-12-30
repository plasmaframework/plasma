import {createRoot, createElement as h} from 'plasma/component'
import * as city from 'plasma-ui/select'

function Label(handle) {
  const selection = handle.context.get(city.Context)
  return () => selection.displayedLabel
}
const root = createRoot(document.querySelector('main'))
root.render(h('form', {},
  h(city.Context, {name: 'city', defaultLabel: 'Choose a city'},
    h('button', {type: 'button', mix: city.trigger()}, h(Label, {})),
    h('input', {mix: city.hiddenInput()}),
    h(city.Portal, {},
      h(city.PopoverContext, {},
        h('section', {mix: city.popover()},
          h('div', {mix: city.list(), 'aria-label': 'City'},
            ['Sydney', 'Darwin', 'Perth'].map(label =>
              h('div', {key: label, mix: city.option({label, value: label})}, label))))))),
  h('button', {type: 'submit'}, 'Save')))
