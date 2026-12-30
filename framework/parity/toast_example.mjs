import {createElement as h, createRoot} from 'plasma/component'
import {jsx} from 'plasma/component/jsx-runtime'
import * as toast from 'plasma-ui/toast'

const manager = toast.createToastManager()
const app = createRoot(document.querySelector('main'))
app.render(jsx(toast.Context, {
  manager, limit: 3,
  children(items) {
    return h('section', {mix: toast.root({label: 'Updates'})},
      items.map(entry => h(toast.ItemContext, {key: entry.id, value: entry.id},
        h('article', {mix: toast.item({countdown: true})},
          h('h2', {mix: toast.title()}, entry.title),
          h('p', {mix: toast.description()}, entry.description),
          h('button', {mix: toast.close()}, 'Dismiss')))))
  }
}))
manager.add({id: 'profile', title: 'Saved', description: 'Profile updated', timeout: 8000})
