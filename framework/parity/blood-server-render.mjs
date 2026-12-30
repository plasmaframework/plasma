// Render the same application-authored trees as the generated Blood consumer.
import { readFileSync } from 'node:fs'
import { clientEntry, css, Frame, Fragment, Portal, unsafeHTML } from 'remix/component'
import { jsx } from 'remix/component/jsx-runtime'
import { ImportMap, renderToStream, renderToString } from 'remix/component/server'

function Provider(handle) {
  handle.context.set(handle.props.value)
  return () => handle.props.children
}
const components = {
  Provider,
  Consumer(handle) { return () => handle.context.get(Provider) ?? 'missing' },
  Probe(handle) { return () => [handle.id, '|', handle.frame.src, '|', handle.frames.top.src] },
  Fail() { throw Error('setup failed') },
  Box(handle) { return () => jsx('section', { children: handle.props.children }) },
  Counter(handle) { return () => jsx('button', {
    mix: css({color: 'rgb(22, 44, 66)'}), children: handle.props.label + ' 0'
  }) }
}

async function render({tree, entries, nonce, stream}) {
  const byEntry = new Map()
  function build(node) {
    if (node == null || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(build)
    const {tag, name, entry, key, children, styles, html, srcdoc, slots} = node
    let type = { Frame, Fragment, Portal, ImportMap }[tag] ?? tag
    if (tag === 'Component') {
      type = components[name]
      if (!type) throw Error('Unknown component')
      if (entry) {
        if (!byEntry.has(entry)) byEntry.set(entry, clientEntry(entry, function Entry(handle) {
          return components[name](handle)
        }))
        type = byEntry.get(entry)
      }
    }
    const props = {...node.props}
    if (styles) props.mix = styles.map(style => css(style))
    if (html != null) props.innerHTML = unsafeHTML(html)
    if (srcdoc != null) props.srcdoc = unsafeHTML(srcdoc)
    if (slots) for (const [name, value] of Object.entries(slots)) props[name] = build(value)
    if (children?.length) props.children = children.length === 1 ? build(children[0]) : build(children)
    return jsx(type, props, key)
  }
  const options = {nonce: nonce ?? undefined, frameSrc: 'https://app.invalid/show?tab=1', onWarning() {}, onError() {}}
  if (entries) options.resolveClientEntry = async id => {
    const i = id.lastIndexOf('#')
    const source = id.slice(0,i)
    return { ...(entries[source] ?? { href: source }), exportName: id.slice(i+1) }
  }
  const node = build(tree)
  try {
    if (!stream) return await renderToString(node, options)
    return await new Response(renderToStream(node, options)).text()
  } catch { return null }
}

const results = []
for (const row of JSON.parse(readFileSync(0,'utf8'))) results.push(await render(row))
process.stdout.write(JSON.stringify(results))
