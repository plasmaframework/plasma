import {createElement as h, createRoot} from 'plasma/component'
import {Context, list, option} from 'plasma-ui/listbox'

function Destinations(handle) {
  let value = null
  let activeValue = null
  const cities = ['Sydney', 'Adelaide', 'Darwin']
  return () => h(Context, {
    value, activeValue,
    onHighlight(next) { activeValue = next; handle.update() },
    onSelect(next) { value = next; handle.update() }
  },
    h('div', {mix: list(), 'aria-label': 'Destination', tabIndex: 0},
      cities.map(city => h('div', {
        key: city, mix: option({value: city, label: city})
      }, city))),
    h('output', {}, value ?? 'Choose a city'))
}

const root = createRoot(document.querySelector('main'))
root.render(h(Destinations, {}))
