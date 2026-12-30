import {createElement as h, createRoot} from 'plasma/component'
import * as city from 'plasma-ui/combobox'

const choices = [
  {label: 'Sydney', value: 'SYD', searchValue: ['Sydney', 'Kingsford']},
  {label: 'Perth', value: 'PER'}
]
const popup = h(city.PopoverContext, {},
  h('section', {mix: city.popover()},
    h('ul', {mix: city.list()},
      choices.map(option => h('li', {key: option.value, mix: city.option(option)}, option.label)))))
createRoot(document.querySelector('main')).render(
  h(city.Context, {name: 'city'},
    h('form', {},
      h('label', {}, 'City', h('input', {mix: city.input()})),
      h('input', {mix: city.hiddenInput()}),
      h(city.Portal, {}, popup))))
