// Use the same client entries for the locked server and its browser runtime.
function entries({ clientEntry, on }, h, events) {
  function editor(handle) {
    let count = 0
    if (events) {
      events.push('mount')
      handle.signal.addEventListener('abort', () => events.push('dispose'))
    }
    return () => h('div', { children: [
      h('input', { defaultValue: 'initial' }),
      h('button', { mix: on('click', () => { count++; handle.update() }),
        children: handle.props.label + ':' + count }),
    ] })
  }
  return {
    Editor: clientEntry('/editor.js#Editor', function Editor(handle) { return editor(handle) }),
    Other: clientEntry('/editor.js#Other', function Other(handle) { return editor(handle) }),
  }
}

if (typeof document === 'undefined') {
  const api = await import('remix/component')
  const { jsx } = await import('remix/component/jsx-runtime')
  const { renderToStream } = await import('remix/component/server')
  const { Editor, Other } = entries(api, jsx)
  const pages = {}
  for (const label of ['A', 'B', 'C']) {
    const node = jsx(label === 'C' ? Other : Editor, { label })
    pages['/' + label] = await new Response(renderToStream(node)).text()
  }
  console.log(JSON.stringify(pages))
}

export async function reference(pages) {
  const api = await import('/reference/index.js')
  const { jsx } = await import('/reference/jsx-runtime.js')
  const events = []
  const components = entries(api, jsx, events)
  document.body.innerHTML = pages['/A']
  const input = document.querySelector('input')
  input.value = 'early draft'
  input.focus()
  input.setSelectionRange(1, 5)
  const app = api.run({
    loadModule(url, name) {
      if (url !== '/editor.js') throw Error('Unexpected component')
      return components[name]
    },
    resolveFrame(src) {
      const body = pages[new URL(src, location.href).pathname].split('<!-- rmx:flush fragment -->')[0]
      return '<!doctype html><html><head></head><body>' + body + '</body></html><!-- rmx:flush document -->'
    },
  })
  try {
    await app.ready()
    const snapshot = () => {
      const field = document.querySelector('input')
      return [field === input, field.value, document.activeElement === field,
        field.selectionStart, field.selectionEnd, document.querySelector('button').textContent, [...events]]
    }
    const rows = [snapshot()]
    document.querySelector('button').click()
    app.flush()
    for (const path of ['/B', '/C']) {
      await api.navigate(path, { resetFocus: false })
      app.flush()
      rows.push(snapshot())
    }
    return rows
  } finally {
    app.dispose()
  }
}
