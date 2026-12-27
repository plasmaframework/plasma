import { element as h, entry } from './views.js'

function book(item, read, mark) {
  return h('li', {key:item.id, 'data-book':item.id},
    h('label', {},
      h('input', {type:'checkbox', name:'read-'+item.id, value:item.id,
        checked:read.has(item.id), on:{change:mark}}),
      h('span', {}, item.title)),
    h('input', {name:item.id, 'aria-label':'Note for '+item.title, defaultValue:item.note}))
}

export const Shelf = entry(({root, props, state, queueTask, update}) => {
  // Notes are uncontrolled. The browser keeps drafts and selections while
  // the list moves. Initialise checkboxes from the live document as well.
  const read = new Set([...root.querySelectorAll('input:checked')].map(node => node.value))
  state.reversed ??= props.reverse
  function mark(event) {
    const {checked, value} = event.currentTarget
    if (checked) read.add(value)
    else read.delete(value)
    update()
  }
  function reverse(event) {
    event.preventDefault()
    state.reversed = !state.reversed
    update()
  }
  function clear() {
    read.clear()
    update()
  }
  return () => {
    queueTask(() => { root.querySelector('article').dataset.ready = 'yes' })
    const books = state.reversed ? [...props.books].reverse() : props.books
    return h('article', {},
      h('h1', {}, props.title),
      h('form', {method:'get'},
        h('button', {type:'submit', name:'order', value:state.reversed?'first':'last', on:{click:reverse}},
          state.reversed?'Oldest first':'Newest first'),
        h('output', {'aria-live':'polite'},read.size+' of '+books.length+' read'),
        h('ol', {},books.map(item => book(item, read, mark))),
        h('button', {type:'button', disabled:!read.size, on:{click:clear}},'Clear marks')))
  }
})
