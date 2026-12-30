import {readdir, realpath, stat} from 'node:fs/promises'
import {isAbsolute, join, relative, resolve, sep} from 'node:path'
import {html} from './html-template.js'
import {detectMimeType} from './mime.js'
import {openLazyFile} from './package-fs.js'
import {createFileResponse} from './response-file.js'
import {createHtmlResponse} from './response-html.js'

function inside(root, candidate) {
  const path = relative(root, candidate)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

async function lookup(root, canonical, path) {
  if (!inside(root, path)) return
  try {
    const real = await realpath(path)
    if (inside(canonical, real)) return {path, real, info:await stat(real)}
  } catch {
    // A missing, inaccessible or cyclic link is a miss.
  }
}

function size(bytes) {
  if (bytes < 1024) return bytes + ' B'
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  const power = Math.min(4, Math.floor(Math.log2(bytes) / 10))
  return (bytes / 1024 ** power).toFixed(1) + ' ' + units[power]
}

function localLink(path) {
  // Keep repeated leading separators on this origin. A filename on Unix
  // can include backslashes which a URL parser would turn into slashes.
  const href = path.replaceAll('\\', '%5C')
  return href.startsWith('//') ? '/.' + href : href
}

const folder = html`<path d="M2 4h5l1 2h6v7H2z"/>`
const document = html`<path d="M3 2h6l4 4v8H3zM9 2v4h4"/>`

function row(href, name, icon, bytes, type) {
  return html`<tr class="file-row">
    <td class="name-cell"><a href="${localLink(href)}"><svg class="icon" aria-hidden="true"
      fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 16 16">${icon}</svg> ${name}</a></td>
    <td class="size-cell">${bytes}</td><td class="type-cell">${type}</td>
  </tr>`
}

async function listing(root, directory, pathname) {
  let entries
  try { entries = await readdir(directory, {withFileTypes:true}) }
  catch { return new Response('Error reading directory', {status:500}) }
  const order = new Intl.Collator(undefined, {numeric:true})
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || order.compare(a.name, b.name))
  const rows = []
  if (pathname && pathname !== '/') {
    const parent = pathname.replace(/\/$/, '').split('/').slice(0, -1).join('/') || '/'
    rows.push(row(parent, '..', folder, '', ''))
  }
  const prefix = pathname.endsWith('/') ? pathname : pathname + '/'
  for (const entry of entries) {
    const name = entry.name
    if (entry.isDirectory()) {
      rows.push(row(prefix + name, name, folder, '', 'Folder'))
    } else {
      const file = await lookup(root, root, join(directory, name))
      // Broken links and destinations outside the public tree reveal no metadata.
      const type = file ? detectMimeType(name) || 'application/octet-stream' : ''
      rows.push(row(prefix + name, name, document, size(file?.info.size ?? 0), type))
    }
  }
  return createHtmlResponse(html`<html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Index of ${pathname}</title>
    <style>
      *{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#718096 transparent}
      body{margin:0;padding:2rem 1rem;font:14px system-ui,sans-serif;color:#162c50}
      .container{max-width:1200px;margin:auto}h1{margin:0 0 1rem;font-size:1.25rem}
      table{width:100%;border-collapse:collapse;border:1px solid #dbe3ed}
      th{padding:.5rem 1rem;font-size:.8125rem;text-align:left}
      td{border-top:1px solid #e8edf4}.file-row{position:relative}
      thead,.file-row:hover{background:#f4f8fc}
      .name-cell{padding:0;width:50%}.name-cell a{display:block;text-decoration:none;color:#185caf}
      .name-cell a::after{content:"";position:absolute;inset:0}
      .name-cell a:focus-visible{outline:2px solid #e07b29}.file-row:hover a{text-decoration:underline}
      .name-cell a,.type-cell,.size-cell{padding:.375rem 1rem}
      .size-cell,.type-cell{width:25%;color:#4b5f75}.size-cell{font-variant-numeric:tabular-nums}
      .type-cell{white-space:nowrap}.icon{display:inline-block;width:14px;height:14px;vertical-align:text-top;margin-right:.5rem}
      @media(max-width:768px){body{padding:1rem .5rem}thead,.type-cell{display:none}
        .name-cell a,.size-cell{padding:.375rem .75rem}.name-cell{width:60%}.size-cell{width:40%;text-align:right}}
      @media(max-width:480px){body{font-size:13px}h1{font-size:1rem}
        .name-cell a,.size-cell{padding:.375rem .5rem}.icon{width:12px;height:12px}}
    </style></head><body><div class="container"><h1>Index of ${pathname}</h1>
    <table><thead><tr><th class="name">Name</th><th class="size">Size</th><th class="type">Type</th></tr></thead>
    <tbody>${rows}</tbody></table></div></body></html>`)
}

export function staticFiles(root, options = {}) {
  const directory = resolve(root)
  const {acceptRanges, filter, index = true, listFiles, ...responseOptions} = options
  const indexes = index === true ? ['index.html', 'index.htm'] : index || []
  const show = Object.hasOwn(options, 'listFiles') && listFiles === true
  return async (context, next) => {
    if (context.method !== 'GET' && context.method !== 'HEAD') return next()
    const pathname = context.url.pathname
    const name = pathname.replace(/^\/+/, '')
    // Keep percent escapes literal. The URL parser has already normalised
    // dot segments. Reject raw components supplied by non-URL contexts.
    if (name.includes('\\') || name.includes('\0') || /(?:^|\/)\.{1,2}(?:\/|$)/.test(name) ||
        (sep === '\\' && name.includes(':')) || (filter && !filter(name))) return next()
    let canonical
    try { canonical = await realpath(directory) }
    catch { return next() }
    const path = join(directory, name)
    let target = await lookup(directory, canonical, path)
    if (target?.info.isDirectory()) {
      const dir = target.real
      for (const candidate of indexes) {
        target = await lookup(directory, canonical, join(path, candidate))
        if (target?.info.isFile()) break
      }
      if (!target?.info.isFile() && show) return listing(canonical, dir, pathname)
    }
    if (!target?.info.isFile()) return next()
    let file
    try {
      file = openLazyFile(target.real, {
        name:relative(directory, target.path), type:detectMimeType(target.path) ?? ''
      })
    } catch { return next() }
    const ranges = typeof acceptRanges === 'function' ? acceptRanges(file) : acceptRanges
    return createFileResponse(file, context.request, {...responseOptions, acceptRanges:ranges})
  }
}
