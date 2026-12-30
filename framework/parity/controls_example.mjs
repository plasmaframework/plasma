import {createElement as h, createRoot} from 'plasma/component'
import * as tabs from 'plasma-ui/tabs'
import {toggle, onToggleChange} from 'plasma-ui/toggle'

const root = createRoot(document.querySelector('main'))
root.render(h(tabs.Context, {defaultActiveTab: 'Alerts'},
  h('section', {mix: tabs.root()},
    h('nav', {mix: tabs.list(), 'aria-label': 'Settings'},
      h('button', {mix: tabs.tab({name: 'Alerts'})}, 'Alerts'),
      h('button', {mix: tabs.tab({name: 'Account'})}, 'Account')),
    h('article', {mix: tabs.panel({name: 'Alerts'})},
      h('button', {mix: [toggle({}), onToggleChange(e => console.log(e.checked))]},
        'Receive updates')),
    h('article', {mix: tabs.panel({name: 'Account'})}, 'Account details'))))
