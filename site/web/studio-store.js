// A private, disposable copy of the studio in this browser. The real app uses
// Blood, SQLite and server events. No page, file or comment is sent to a host.
import { validPage } from './merge.js'

const stores = ['workspace', 'pages', 'versions', 'comments', 'images']
const freshKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)),
  n => n.toString(16).padStart(2, '0')).join('')
const bad = (message, status = 422) => { throw Object.assign(new Error(message), { status }) }
const missing = () => bad('This item is no longer available.', 404)
const recent = ({ revision, updated, author }) => ({ revision, updated, author })

function result(task) {
  return new Promise((resolve, reject) => {
    task.onsuccess = () => resolve(task.result)
    task.onerror = () => reject(task.error)
  })
}

function openDatabase() {
  const task = indexedDB.open('plasma-folio-studio', 1)
  task.onupgradeneeded = () => {
    for (const name of stores) task.result.createObjectStore(name)
  }
  return result(task)
}

// Run reads and writes on the same transaction. Keep the workspace ID as a
// generation fence so a tab left open across a reset cannot write old data.
async function transaction(db, mode, run) {
  const tx = db.transaction(stores, mode)
  const finished = new Promise((resolve, reject) => {
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error || new Error('Storage was interrupted.'))
  })
  const tables = Object.fromEntries(stores.map(name => [name, tx.objectStore(name)]))
  try {
    const value = await run(tables)
    await finished
    return value
  } catch (error) {
    try { tx.abort() } catch { /* already rolled back */ }
    await finished.catch(() => {})
    throw error
  }
}

async function initialise(tables, seed) {
  const info = { space: 'studio-' + freshKey(), bytes: 0, images: [] }
  tables.workspace.put(info, 'settings')
  for (const { id, state } of seed) await write(tables, id, { state, revision: 0 }, 'Tide Studio')
  return info
}

function summary({ id, state, revision, author, updated }) {
  const { title, icon, kind, rank, parent, trashed, values } = state
  return { id, revision, author, updated, title, icon, kind, rank, parent, trashed, values }
}

function snapshot({ state, revision }) {
  return { state, revision }
}

async function write(tables, id, { state, revision }, author) {
  const { pages, versions } = tables
  const current = await result(pages.get(id))
  if (!current && revision !== 0) missing()
  if (current && current.revision !== revision) {
    throw Object.assign(new Error('This page changed in another tab.'), { status: 409, latest: snapshot(current) })
  }
  if (!current && await result(pages.count()) >= 750) bad('This demo holds up to 750 pages.')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof state.trashed !== 'boolean' ||
      !validPage({ ...state, trashed: false }) || new Blob([JSON.stringify(state)]).size > 1048576)
    bad('Check the page contents, block count and 1 MiB size limit.')
  const seen = new Set([id])
  let parent = state.parent
  while (parent) {
    if (seen.has(parent)) bad('A page cannot contain itself.')
    seen.add(parent)
    const next = await result(pages.get(parent))
    if (!next) bad('Choose an existing parent page.')
    parent = next.state.parent
  }
  const page = { id, state, revision: revision + 1, author, updated: Date.now() }
  // Store each revision once, keeping only its small label in the history list.
  page.history = [recent(page), ...(current?.history || [])].slice(0, 30)
  if (current) versions.put(snapshot(current), [id, revision])
  if (page.revision > 30) versions.delete([id, page.revision - 30])
  pages.put(page, id)
  return snapshot(page)
}

function matches(page, query) {
  const content = page.state.blocks.map(block => block.runs.map(run => run.text).join('')).join(' ')
  const at = content.toLocaleLowerCase().indexOf(query)
  return at < 0 ? [] : [{ id: page.id, snippet: content.slice(Math.max(0, at - 45), at + query.length + 75) }]
}

async function discuss(store, id, target, change, author) {
  const comments = await result(store.get(id)) || []
  if (!change) return { comments }
  const { revision, state } = change
  if (target) {
    const root = comments.find(c => c.id === target && !c.parent)
    if (!root) missing()
    if (root.revision !== revision) bad('This thread has changed. Try again.', 409)
    root.resolved = state.resolved
    root.revision++
  } else {
    if (state.parent && !comments.some(c => c.id === state.parent && !c.parent && !c.resolved))
      bad('That discussion has closed.')
    const { body, quote, block, parent } = state
    if (!body.trim() || new Blob([body]).size > 4096) bad('Choose a comment up to 4 KiB.')
    comments.push({ id: freshKey(), revision: 1, created: Date.now(), author, body, quote, block, parent, resolved: false })
  }
  store.put(comments, id)
  return { comments }
}

export async function openStudio(seed) {
  const db = await openDatabase()
  db.onversionchange = () => db.close()
  const settings = await transaction(db, 'readwrite', async tables =>
    await result(tables.workspace.get('settings')) || initialise(tables, seed))
  const space = settings.space
  const images = new Map()

  async function readImages(tables, info) {
    for (const id of info.images) {
      if (images.has(id)) continue
      const { bytes, type } = await result(tables.images.get(id))
      if (!images.has(id)) images.set(id, URL.createObjectURL(new Blob([bytes], { type })))
    }
  }

  function run(write, fn) {
    return transaction(db, write ? 'readwrite' : 'readonly', async tables => {
      const info = await result(tables.workspace.get('settings'))
      if (info?.space !== space) bad('This demo was reset in another tab. Reload to continue.', 410)
      return fn(tables, info)
    })
  }

  async function request(url, data, author) {
    const path = url.pathname
    // Store raw bytes. A transient File cannot be persisted by some WebKit
    // profiles. Read it before starting the transaction so it stays active.
    if (path === '/api/media') {
      const file = data?.get('file')
      if (!file?.size || !['image/png', 'image/webp', 'image/jpeg'].includes(file.type) || file.size > 4194304)
        bad('Choose a PNG, JPEG or WebP up to 4 MiB.')
      const bytes = await file.arrayBuffer()
      const id = freshKey()
      await run(true, async (tables, info) => {
        if (info.bytes + bytes.byteLength > 16777216 || info.images.length >= 100)
          bad('This browser demo holds up to 100 images totalling 16 MiB.')
        tables.images.add({ bytes, type: file.type }, id)
        info.images.push(id)
        info.bytes += bytes.byteLength
        tables.workspace.put(info, 'settings')
      })
      images.set(id, URL.createObjectURL(file))
      return { id }
    }
    return run(data !== undefined, async (tables, info) => {
      if (path === '/api/pages') {
        await readImages(tables, info)
        return { space, pages: (await result(tables.pages.getAll())).map(summary) }
      }
      if (path === '/api/search') {
        const query = url.searchParams.get('q').trim().toLocaleLowerCase()
        return (await result(tables.pages.getAll())).flatMap(page => matches(page, query)).slice(0, 50)
      }
      if (path === '/api/import' && data) {
        const entries = data.state.pages
        if (!entries.length || entries.length > 201) bad('Import between 1 and 201 pages.')
        for (const { id, state } of entries) await write(tables, id, { revision: 0, state }, author)
        return { id: entries[0].id }
      }
      const match = /^\/api\/pages\/([A-Za-z0-9_-]+)(?:\/(comments|history|backlinks)(?:\/([A-Za-z0-9_-]+))?)?$/.exec(path)
      if (!match) missing()
      const [, id, action, item] = match
      if (!action && data) return write(tables, id, data, author)
      const page = await result(tables.pages.get(id))
      if (!page) missing()
      if (action === 'comments') return discuss(tables.comments, id, item, data, author)
      if (action === 'backlinks') {
        return (await result(tables.pages.getAll())).filter(other =>
          other.id !== id && other.state.blocks.some(b => b.target === id ||
            b.runs.some(r => r.href === '/p/' + id))).map(p => p.id)
      }
      if (action === 'history') {
        if (!item) return page.history
        if (Number(item) !== page.revision) return await result(tables.versions.get([id, Number(item)])) || missing()
      }
      return snapshot(page)
    })
  }

  async function reset() {
    await run(true, async tables => {
      for (const name of stores) tables[name].clear()
      await initialise(tables, seed)
    })
    try {
      for (const key of Object.keys(localStorage)) {
        if (key === 'folio:settings:' + space || key.startsWith('plasma:draft:1:' + space + ':'))
          localStorage.removeItem(key)
      }
    } catch { /* the browser can deny access to preferences */ }
  }
  return { space, images, request, reset }
}
