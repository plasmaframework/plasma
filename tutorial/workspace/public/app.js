import { address, asset, events, networked, pathOf } from './transport.js'
import { createDraft, createDraftJournal } from './drafts.js'
import { key, bytes, clone, nameOf, page, pageUrl, pageId, coverUrl, library, templates } from './model.js'
import { $, $$, small, el, svg, btn, action, item, separator, menu, closeMenu, ask, toast,
  request, bindWorkspace, guard, avatar, toolbarHints, mod, pageIcon, pageLink, dateTime } from './ui.js'
import { mergePage } from './merge.js'
import { drawTable, drawProperties } from './tables.js'
import { makeEditor } from './editor.js'
import * as tools from './dialogs.js'

const endpoint = id => '/api/pages/' + id
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const treeFields = ['parent', 'rank', 'kind', 'icon', 'trashed']
function indexChanges(before, after) {
  const affected = new Set()
  const renamed = new Set()
  let navigation = false
  for (const page of after.items) {
    const prior = before.find(page.id)
    if (prior?.revision === page.revision && before.visible(page.id) === after.visible(page.id)) continue
    if (!prior || treeFields.some(key => page[key] !== prior[key])) navigation = true
    else if (prior.title !== page.title) renamed.add(page.id)
    affected.add(page.id)
    // A row can leave one linked collection and enter another.
    if (prior?.parent) affected.add(prior.parent)
    if (page.parent) affected.add(page.parent)
  }
  for (const page of before.items) if (!after.find(page.id)) {
    navigation = true
    affected.add(page.id)
    if (page.parent) affected.add(page.parent)
  }
  return { affected, navigation, renamed }
}

function rowLabels(page, expanded) {
  const title = nameOf(page)
  return { title, more: 'Options for ' + title, add: 'Add page inside ' + title,
    toggle: (expanded ? 'Collapse ' : 'Expand ') + title }
}

// The server can include the visible page as inert JSON. Always reconcile
// with the independently loaded index before mounting the editor. A stale or
// incomplete snapshot falls back to the normal page read.
function initialPage(space, index, id) {
  const node = document.getElementById('folio-revision')
  if (!node) return
  node.remove()
  if (!(node instanceof HTMLTemplateElement) || node.dataset.space !== space ||
      node.dataset.page !== id || !index.visible(id)) return
  const revision = Number(node.dataset.revision)
  if (!Number.isSafeInteger(revision) || revision !== index.find(id).revision) return
  try {
    const state = JSON.parse(node.content.textContent)
    if (typeof state?.title === 'string' && state.trashed === false && Array.isArray(state.blocks))
      return { revision, state }
  } catch { /* Fetch the document after a truncated response. */ }
}

// Only the native app supplies a replay cursor. Studio uses its existing
// IndexedDB snapshot through the same transport abstraction.
async function readIndex({ previous, after, watch, signal } = {}) {
  let cursor, discussion
  const path = after ? '/api/changes?' + new URLSearchParams({ after, watch }) : '/api/pages'
  const { space, pages, total } = await request(path, {
    signal,
    onHeaders: headers => {
      cursor = headers.get('X-Folio-Cursor')
      discussion = headers.has('X-Folio-Discussion')
    },
  })
  if (!space || !Array.isArray(pages) ||
    (total !== undefined && (!Number.isSafeInteger(total) || total < 0)))
    throw new Error('Could not read the workspace index.')
  // Missing or expired cursors return a fresh, complete snapshot.
  if (!after || total === undefined) return { space, index: library(pages), cursor, discussion: !!after }
  if (!pages.length) return { space, index: previous, cursor, discussion }
  const byId = new Map(previous.items.map(page => [page.id, page]))
  for (const page of pages) {
    const before = byId.get(page.id)
    if (!before || before.revision < page.revision) byId.set(page.id, page)
  }
  // One import notice can stand for a whole batch. Never apply a partial
  // tree, and never advance the replay cursor until the catch-up succeeds.
  if (total && total !== byId.size) return { ...await readIndex({ signal }), discussion: true }
  const items = [...byId.values()]
  if (items.length !== previous.items.length)
    items.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return { space, index: library(items), cursor, discussion }
}

const defaults = {
  name: 'Guest', spaceName: 'Tide Studio', theme: 'light', collapsed: false,
  stars: ['brief', 'cove'], open: [], views: {}, recents: [],
}
const shell = $('#shell')
const sidebar = $('#sidebar')
const topbar = $('#topbar')
const sheet = $('#page')
const scroll = $('#scroll')
const notice = $('#save-alert')

class Workspace {
  tools = tools
  member = document.body.dataset.folioPrivate ? document.body.dataset : null
  index = library([])
  databases = new Map()
  prefs = { ...defaults }
  id = ''
  state = null
  revision = 0
  session = null
  editor = null
  online = true
  background = new AbortController()
  target = 0
  constructor() {
    this.bind()
  }

  async start() {
    const { index, space, cursor } = await readIndex()
    this.space = space
    bindWorkspace(space, () => this.workspaceChanged())
    this.index = index
    this.cursor = cursor
    if (this.member) {
      // Unsaved text and reading preferences must not outlive this login.
      this.journal = { entries: () => [], remember() {}, forget() {} }
      this.prefs = { ...defaults, name: this.member.name, spaceName: this.member.workspace }
    } else {
      this.storageKey = 'folio:settings:' + space
      this.journal = createDraftJournal({ namespace: space, onError: () => this.noStorage() })
      try {
        const stored = JSON.parse(localStorage.getItem(this.storageKey) || '{}')
        this.prefs = { ...defaults, ...stored }
      } catch { this.noStorage() }
    }
    this.preferences({})
    // go() renders both the selected page and its tree, including empty workspaces.
    const id = pageId(pathOf(location)) || index.home?.id || ''
    await this.go(id, { replace: true, initial: initialPage(space, index, id) })
    this.connect()
    const entries = this.recoverable()
    if (entries.length) toast('Local edits found on this device', '', action('Review', () => tools.recovery(this)))
  }

  recoverable() {
    return this.journal.entries().filter(e => e.writer !== this.journal.writer &&
      (e.id !== this.id || !equal(e.state, this.state)))
  }
  noStorage() {
    if (this.warned) return
    this.warned = true
    toast('Local storage is unavailable. Wait for changes to save before leaving.', 'error')
  }
  preferences(patch) {
    this.prefs = { ...this.prefs, ...patch }
    if (this.member) this.prefs.name = this.member.name
    else {
      try { localStorage.setItem(this.storageKey, JSON.stringify(this.prefs)) }
      catch { this.noStorage() }
    }
    this.applyTheme()
    shell.classList.toggle('collapsed', this.prefs.collapsed)
    this.syncSidebar()
  }
  applyTheme() {
    document.documentElement.dataset.theme = this.prefs.theme === 'system' ?
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : this.prefs.theme
  }
  async signOut() {
    if (!this.member) return
    if (!await this.flush() && !window.confirm('Discard unsaved changes and sign out?')) return
    const form = el('form', { action: '/logout', method: 'post' },
      el('input', { type: 'hidden', name: '_csrf', value: this.member.csrf }))
    document.body.append(form)
    this.endSession()
    form.submit()
  }
  endSession() {
    this.switched = true
    clearTimeout(this.timer)
    this.events?.close()
    this.session?.draft.dispose()
    this.session = null
  }
  async profile(changes) {
    if (!await this.flush()) return false
    this.preferences(changes)
    if (this.session) {
      this.session.draft.dispose()
      this.startDraft({ revision: this.revision, state: this.state })
    }
    this.renderNav()
    return true
  }
  pin(id) {
    const stars = this.prefs.stars
    this.preferences({ stars: stars.includes(id) ? stars.filter(k => k !== id) : [...stars, id] })
    this.renderNav()
  }
  load(id, revision, signal) {
    return request(endpoint(id) + (revision ? '/history/' + revision : ''), { signal })
  }
  async database(id) {
    if (id === this.id) return this.state
    const meta = this.index.find(id)
    if (!meta || meta.kind !== 'database') return null
    const cached = this.databases.get(id)
    if (cached?.revision === meta.revision) return cached.promise
    const promise = this.load(id).then(value => value.state)
    this.databases.set(id, { promise, revision: meta.revision })
    try { return await promise }
    catch (error) {
      if (this.databases.get(id)?.promise === promise) this.databases.delete(id)
      throw error
    }
  }

  async create(state, { open = true, focusTitle = false } = {}) {
    if (this.index.items.length >= 750) throw new Error('This workspace has reached its 750-page limit.')
    const id = key()
    const body = { revision: 0, state: { ...state, rank: this.index.rank(state.parent) } }
    await request(endpoint(id), { name: this.prefs.name, body })
    if (state.parent && !this.prefs.open.includes(state.parent)) {
      this.preferences({ open: [...this.prefs.open, state.parent] })
    }
    await this.refresh()
    if (open) await this.go(id, { focusTitle })
    return id
  }
  async batch(pages) {
    if (!pages.length || pages.length > 201 || this.index.items.length + pages.length > 750)
      throw new Error('Create up to 201 pages at a time, with up to 750 in the workspace.')
    const body = { revision: 0, state: { pages } }
    if (bytes(JSON.stringify(body)) > 2097152) throw new Error('Choose fewer pages. This batch exceeds 2 MiB.')
    const result = await request('/api/import', { name: this.prefs.name, body })
    await this.refresh()
    await this.go(result.id)
    return result.id
  }
  add(parent = '', kind = 'page', open = true) {
    const fresh = kind === 'database' ? templates[1].make() : page()
    return this.create({ ...fresh, parent }, { open, focusTitle: true })
  }
  async mutate(id, fn, expected) {
    if (id === this.id && this.session) {
      if (expected !== undefined && expected !== this.revision)
        throw new Error('This page has changed. Check the latest version first.')
      const before = this.state
      const next = clone(before)
      fn(next)
      const changes = Object.fromEntries(Object.entries(next).filter(([name, value]) => !equal(before[name], value)))
      this.update(changes, true)
      if (!await this.flush()) throw new Error('Resolve the unsaved changes before continuing.')
      await this.refresh()
      return { state: next, revision: this.index.find(id)?.revision }
    }
    const snapshot = await this.load(id)
    if (expected !== undefined && expected !== snapshot.revision) {
      await this.refresh()
      throw new Error('This page has changed. Review the new value and try again.')
    }
    fn(snapshot.state)
    try { return await request(endpoint(id), { body: snapshot, name: this.prefs.name }) }
    finally { await this.refresh() }
  }

  startDraft(snapshot) {
    const session = { id: this.id, base: snapshot, merged: 0, status: 'saved' }
    this.session = session
    this.state = snapshot.state
    this.revision = snapshot.revision
    session.draft = createDraft({
      url: endpoint(this.id), snapshot, delay: 480,
      headers: {
        'X-Folio': '1', 'X-Folio-Space': this.space,
        ...(this.member ? { 'X-CSRF-Token': this.member.csrf } : { 'X-Folio-Name': encodeURIComponent(this.prefs.name) }),
      },
      onChange: value => this.changed(session, value),
    })
  }
  update(changes, external = false) {
    const session = this.session
    if (!session || !Object.keys(changes).length) return
    this.state = { ...this.state, ...changes }
    session.draft.edit(this.state)
    if (external || Object.keys(changes).some(key => key !== 'blocks')) this.patch(changes, external)
  }
  changed(session, view) {
    if (this.session !== session) return
    this.revision = view.revision
    session.status = view.status
    if (view.revision === view.baseRevision) session.base = { revision: view.revision, state: view.confirmed }
    if (view.dirty) this.journal.remember(session.id, view.baseRevision, view.state)
    else {
      this.journal.forget(session.id)
      const changes = Object.fromEntries(Object.entries(view.state).filter(([k, v]) => !equal(this.state[k], v)))
      this.state = view.state
      if (Object.keys(changes).length) this.patch(changes, true)
      if (this.index.find(session.id)?.revision !== view.revision) this.schedule()
    }
    if (view.status === 'conflict' && session.merged < view.revision && session.base.revision === view.baseRevision) {
      // Do not combine overlapping changes. Any successful merge is itself
      // an ordinary conditional save, so a later writer can still win.
      const merged = mergePage(session.base.state, view.state, view.confirmed)
      session.merged = view.revision
      if (merged) {
        queueMicrotask(guard(async () => {
          if (this.session !== session || session.status !== 'conflict' || this.revision !== view.revision ||
            !equal(this.state, view.state)) return
          this.update(merged, true)
          if (session.status === 'conflict' && await session.draft.keepMine())
            toast('Combined changes from both editors')
        }))
      }
    }
    this.status(view)
  }
  async flush() {
    const session = this.session
    if (!session || await session.draft.flush()) return true
    return session === this.session && session.status === 'saved'
  }
  status(view = this.session?.draft.view) {
    const control = $('#save-state')
    const status = view?.status || 'saved'
    if (control) {
      const label = !this.online ? 'Reconnecting' :
        ({ saved: 'Saved', pending: 'Saving…', saving: 'Saving…', conflict: 'Review changes', error: 'Unsaved' })[status]
      control.dataset.status = status
      control.title = label
      control.replaceChildren(svg(!this.online || status === 'error' ? 'cloud-off' :
        status === 'saved' ? 'cloud-check' : status === 'conflict' ? 'circle-alert' : 'cloud', 16),
      el('span', '', label))
    }
    notice.replaceChildren()
    notice.hidden = true
    if (status === 'conflict') {
      notice.hidden = false
      notice.append(svg('circle-alert'), el('span', '', 'Another edit overlaps yours.'),
        action('Review changes', () => tools.conflict(this), 'primary'))
    } else if (status === 'error') {
      notice.hidden = false
      notice.append(svg('cloud-off'), el('span', '', view.error || 'Couldn’t save.'),
        action('Retry', () => this.session.draft.retry(), 'primary'),
        action('Options', () => tools.conflict(this)))
    }
  }

  // A cached document may be restored while an earlier read is still
  // settling. Keep writes independent of these read cancellations.
  readSignal() {
    return AbortSignal.any([this.background.signal, AbortSignal.timeout(20000)])
  }
  // Events only wake the reader. Replaying from the last applied cursor
  // covers missed notifications, reconnects and the first connection race.
  schedule(delay = 110) {
    if (this.timer || !this.events) return
    const { signal } = this.background
    this.timer = setTimeout(() => this.refresh().catch(() => {
      if (!signal.aborted) this.connection(false)
    }), delay)
  }
  refresh() {
    if (this.switched) return Promise.reject(new Error('Reload to switch workspaces.'))
    const { signal } = this.background
    if (signal.aborted) return Promise.reject(signal.reason)
    clearTimeout(this.timer)
    this.timer = null
    this.repeat = true
    if (!this.syncing) this.syncing = (async () => {
      try {
        while (this.repeat) {
          this.repeat = false
          const previous = this.index
          const watch = this.id
          const { index, cursor, space, discussion } = await readIndex({
            previous, after: this.cursor, watch, signal: this.readSignal(),
          })
          signal.throwIfAborted()
          if (this.switched) return
          if (space !== this.space) {
            this.workspaceChanged()
            throw new Error('The workspace has changed. Reload to switch databases.')
          }
          if (this.id !== watch) {
            this.repeat = true
            continue
          }
          const session = this.session
          const meta = index.find(this.id)
          let data
          if (session && meta && meta.revision > this.revision) {
            data = await this.load(this.id, null, this.readSignal())
            signal.throwIfAborted()
            if (this.switched) return
            if (session !== this.session) {
              this.repeat = true
              continue
            }
            if (!data.state || !Number.isSafeInteger(data.revision) || data.revision < meta.revision)
              throw new Error('Could not load the latest page.')
          }
          // Keep the old cursor and index together if either read failed.
          this.index = index
          this.cursor = cursor
          if (data) session.draft.receive(data)
          if (discussion) { this.commentCount(); this.panelRefresh?.() }
          let destination
          if (session?.status === 'saved' && !index.visible(this.id)) destination = index.home?.id || ''
          else if (!session && index.visible(this.id)) destination = this.id
          else if (!session && !this.id && index.home) destination = index.home.id
          if (destination !== undefined && !this.navigating) {
            await this.go(destination, { replace: true })
            signal.throwIfAborted()
            continue
          }
          // A remote removal of the current page must not supersede the
          // user's in-flight navigation. Check again once it settles.
          if (destination !== undefined) this.reconcile = true
          if (previous !== index) {
            const { affected, navigation, renamed } = indexChanges(previous, index)
            if (navigation || renamed.size) this.renderNav({ linksOnly: true, renamed: navigation ? null : renamed })
            if (this.state && affected.size) {
              this.refreshTables(affected)
              this.backlinks()
            }
          }
        }
        if (this.retryMs && this.events && (this.events.readyState ?? 1) === 1) this.connection(true)
        this.retryMs = 0
      } catch (error) {
        signal.throwIfAborted()
        if (networked && this.events && !this.switched && ![401, 403].includes(error.status)) {
          this.retryMs = Math.min((this.retryMs || 250) * 2, 10000)
          this.schedule(this.retryMs)
        }
        throw error
      } finally {
        // A restored page may already have started a fresh read.
        if (!signal.aborted) this.syncing = null
      }
    })()
    return this.syncing
  }
  refreshTables(affected) {
    this.editor?.refresh(affected)
    const table = $('#main-table')
    if (table && (!affected || affected.has(this.id))) guard(drawTable)(this, table, this.id)
    const host = $('#properties')
    if (host && (!affected || affected.has(this.id) || affected.has(this.state?.parent)))
      guard(drawProperties)(this, host)
  }
  connection(online) {
    if (this.online === online) return
    this.online = online
    this.status()
    if (online && this.session?.status === 'error') this.session.draft.retry()
  }
  disconnect() {
    clearTimeout(this.timer)
    this.timer = null
    this.events?.close()
    this.events = null
  }
  connect() {
    if (this.switched || this.departure || this.background.signal.aborted) return
    this.disconnect()
    const stream = events()
    this.events = stream
    stream.onopen = () => {
      if (this.events !== stream) return
      this.connection(true)
      this.schedule()
      if (!this.cursor) this.panelRefresh?.()
    }
    stream.onerror = () => { if (this.events === stream) this.connection(false) }
    stream.addEventListener('changed', () => this.schedule())
    stream.addEventListener('reset', () => this.schedule())
    stream.addEventListener('discussion', event => {
      if (JSON.parse(event.data).id !== this.id) return
      if (this.cursor) this.schedule()
      else { this.commentCount(); this.panelRefresh?.() }
    })
  }

  workspaceChanged() {
    if (this.switched) return
    this.switched = true
    this.target++
    this.disconnect()
    this.session?.draft.dispose()
    const warning = el('dialog', { class: 'modal compact', 'aria-label': 'Workspace changed' },
      el('div', 'modal-top', el('h2', '', 'Workspace changed')),
      el('div', 'modal-body', el('p', 'muted', 'The server now has a different workspace. Editing has stopped to protect your changes.'),
        el('div', 'buttons', action('Reload workspace', () => location.reload(), 'primary'))))
    warning.oncancel = event => event.preventDefault()
    document.body.append(warning)
    warning.showModal()
  }
  async go(id, options) {
    if (this.switched) return false
    // Returning to the visible page also supersedes any outstanding load.
    const ticket = ++this.target
    this.navigating = true
    try { return await this.navigate(id, ticket, options) }
    finally {
      if (ticket === this.target) {
        this.navigating = false
        if (this.reconcile) { this.reconcile = false; this.schedule() }
      }
    }
  }
  async navigate(id, ticket, { focusTitle = false, replace = false, pop = false, initial } = {}) {
    const path = id ? pageUrl(id) : '/'
    const commitPath = () => {
      if (!pop && (pathOf(location) !== path || replace))
        history[replace ? 'replaceState' : 'pushState'](null, '', address(path))
    }
    if (small()) this.toggleSidebar(false)
    closeMenu()
    if (id === this.id && this.session) {
      commitPath()
      if (focusTitle) this.focusTitle()
      else scroll.scrollTop = 0
      return true
    }
    const refused = () => {
      if (ticket !== this.target) return false
      if (pop) history.replaceState(null, '', address(this.id ? pageUrl(this.id) : '/'))
      toast('Save or resolve your changes before leaving this page.', 'error')
      return false
    }
    let snapshot
    try {
      if (!await this.flush()) return refused()
      if (ticket !== this.target) return false
      if (this.events && id && !this.index.find(id)) await this.refresh()
      if (ticket !== this.target) return false
      if (id && this.index.visible(id)) {
        snapshot = initial ?? await this.load(id)
        if (ticket !== this.target) return false
        // An index update may have overtaken the document while navigating.
        if (this.index.find(id)?.revision > snapshot.revision) snapshot = await this.load(id)
        if (ticket !== this.target) return false
        if (!this.index.visible(id)) snapshot = null
      }
      // The user could still have typed in the old page while loading this one.
      if (this.session && this.session.status !== 'saved' && !await this.flush()) return refused()
    } catch (error) {
      if (ticket !== this.target) return false
      if (pop) history.replaceState(null, '', address(this.id ? pageUrl(this.id) : '/'))
      throw error
    }
    if (ticket !== this.target) return false
    this.closePanel()
    this.editor?.destroy()
    this.editor = null
    this.session?.draft.dispose()
    this.session = null
    this.id = id
    this.state = null
    this.revision = 0
    this.discussion = 0
    commitPath()
    if (snapshot) {
      this.startDraft(snapshot)
      const parents = this.index.ancestors(id)
      this.preferences({
        open: [...new Set([...this.prefs.open, ...parents.map(p => p.id)])],
        recents: [id, ...this.prefs.recents.filter(v => v !== id)].slice(0, 12),
      })
      this.renderPage()
      this.commentCount()
      this.backlinks()
      if (this.index.find(id)?.revision !== snapshot.revision || !this.index.visible(id)) this.schedule()
    } else {
      const hidden = this.index.find(id)
      const gone = id && !hidden
      sheet.replaceChildren(el('div', 'empty-space', svg(hidden ? 'trash' : gone ? 'search-x' : 'notebook-pen', 36),
        el('h1', '', hidden ? 'This page is in the trash' : gone ? 'Page not found' : 'Start your workspace'),
        el('p', 'muted', hidden ? 'Restore the page or its parent to open it.' :
          gone ? 'Check the link or choose a page from the sidebar.' : 'Create a blank page or choose a template.'),
        el('div', 'buttons', hidden && action('View trash', () => tools.trash(this)),
          this.index.home ? action('Open home', () => this.go(this.index.home.id), 'primary') :
            [action('Templates', () => tools.chooseTemplate(this)),
              action('New page', () => this.add(), 'primary')])))
    }
    this.renderNav()
    this.status()
    scroll.scrollTop = 0
    if (focusTitle) this.focusTitle()
    return true
  }
  focusTitle() {
    const title = $('.page-title')
    title?.focus()
    title?.select()
  }
  closePanel() {
    this.panelRefresh = null
    const panel = $('#panel')
    panel.hidden = true
    panel.replaceChildren()
    this.measureTitle()
  }
  async backlinks() {
    const id = this.id
    const host = $('#backlinks')
    if (!host) return
    const reading = this.backlinkRead = Symbol()
    try {
      const signal = this.readSignal()
      const ids = await request(endpoint(id) + '/backlinks', { signal })
      if (signal.aborted || reading !== this.backlinkRead || id !== this.id || !host.isConnected) return
      const pages = ids.filter(k => this.index.visible(k)).map(k => this.index.find(k))
      host.replaceChildren()
      if (pages.length) host.append(el('details', '',
        el('summary', '', svg('link-2', 15), pages.length + (pages.length === 1 ? ' backlink' : ' backlinks')),
        pages.map(p => pageLink(p, 'linked-page'))))
    } catch { /* A link outage must not block editing. Refresh on reconnect. */ }
  }
  async commentCount() {
    const id = this.id
    if (!this.state) return
    const reading = this.commentRead = Symbol()
    try {
      const signal = this.readSignal()
      const { comments } = await request(endpoint(id) + '/comments', { signal })
      if (signal.aborted || reading !== this.commentRead || this.id !== id) return
      this.discussion = comments.filter(c => !c.parent && !c.resolved).length
      const badge = $('.discussion-count')
      if (badge) badge.textContent = this.discussion || ''
    } catch { /* The panel itself renders connection errors. */ }
  }

  renderPage() {
    const title = el('textarea', { rows: 1, class: 'page-title', placeholder: 'Untitled', 'aria-label': 'Page title',
      spellcheck: 'true', autocapitalize: 'sentences' })
    title.value = this.state.title
    title.oninput = () => {
      const next = title.value.replace(/[\n\r]+/g, ' ')
      if (bytes(next) > 240) {
        title.value = this.state.title
        toast('Use up to 240 bytes for the page title.', 'error')
      } else {
        if (title.value !== next) title.value = next
        this.update({ title: next })
      }
      this.measureTitle()
    }
    title.onkeydown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Enter' || (event.key === 'ArrowDown' && title.selectionEnd === title.value.length)) {
        event.preventDefault()
        this.editor.focus()
      }
    }
    const banner = el('div', { id: 'banner' })
    const article = el('article', { id: 'article', 'aria-label': 'Current page' })
    const head = el('div', 'document-header', el('div', { id: 'identity' }), title)
    const editor = el('div', { id: 'editor' })
    const table = this.state.kind === 'database' && el('div', { id: 'main-table' })
    article.append(head, el('div', { id: 'properties' }))
    if (table) article.append(table)
    article.append(editor, el('div', { id: 'backlinks' }),
      el('button', { class: 'blank-line', type: 'button', 'aria-label': 'Continue writing',
        onclick: () => this.editor.append() }))
    sheet.replaceChildren(banner, article)
    this.identity()
    this.editor = makeEditor(this, editor, this.state.blocks)
    if (table) guard(drawTable)(this, table, this.id)
    guard(drawProperties)(this, $('#properties'))
    this.measureTitle()
    document.fonts.ready.then(() => this.measureTitle())
  }

  identity() {
    const state = this.state
    const banner = $('#banner')
    const hasCover = Boolean(state.cover)
    sheet.classList.toggle('with-cover', hasCover)
    sheet.classList.toggle('with-icon', !!state.icon)
    sheet.classList.toggle('wide', state.wide)
    sheet.dataset.font = state.font
    banner.replaceChildren()
    if (hasCover) {
      const cover = el('img', { src: coverUrl(state.cover), alt: '', draggable: 'false', fetchpriority: 'high',
        class: state.cover === 'coast' ? 'coast' : '' })
      banner.append(cover, btn('image', 'Change cover', e => tools.coverMenu(this, e.currentTarget), 'change-cover', 'Change cover'))
    }
    const extras = el('div', 'page-extras')
    const icon = btn('', 'Change icon', e => tools.iconMenu(this, e.currentTarget), 'page-emblem')
    if (state.icon) {
      if (state.icon === 'compass') icon.append(el('span', 'compass-face', el('span', 'compass-dial')))
      else icon.append(pageIcon(state, 53))
    } else extras.append(btn('smile', 'Add icon', e => tools.iconMenu(this, e.currentTarget), '', 'Add icon'))
    if (!hasCover) extras.append(btn('image', 'Add cover', e => tools.coverMenu(this, e.currentTarget), '', 'Add cover'))
    const identity = $('#identity')
    identity.replaceChildren()
    if (state.icon) identity.append(icon)
    if (extras.childElementCount) identity.append(extras)
  }

  patch(changes, external) {
    if (!this.session || !$('#article')) return
    if (external && changes.blocks) this.editor?.replace(changes.blocks)
    if (Object.hasOwn(changes, 'title')) {
      const title = $('.page-title')
      if (title.value !== this.state.title) title.value = this.state.title
      this.measureTitle()
      this.updateTitle()
    }
    if (['icon', 'cover', 'wide', 'font'].some(key => key in changes)) {
      this.identity()
      this.measureTitle()
      this.renderNav({ linksOnly: true })
    }
    if (['parent', 'fields', 'values'].some(key => key in changes)) this.refreshTables()
  }
  measureTitle() {
    const field = $('.page-title')
    if (!field) return
    field.style.height = '0'
    field.style.height = field.scrollHeight + 'px'
  }

  // A title edit cannot reorder the tree. Preserve all live links, buttons,
  // keyboard focus and scroll position, including the pinned copy of a row.
  renameRows(ids) {
    const label = (button, text) => {
      if (!button) return
      button.title = text
      button.setAttribute('aria-label', text)
    }
    for (const row of $$('.nav-row', sidebar)) {
      const id = row.dataset.id
      if (!ids.has(id)) continue
      const toggle = $('.tree-trigger', row)
      const page = id === this.id && this.state ? this.state : this.index.find(id)
      const names = rowLabels(page, toggle?.getAttribute('aria-expanded') === 'true')
      $('a', row).title = names.title
      $('.nav-name', row).textContent = names.title
      label(toggle, names.toggle)
      const [more, add] = $$('.nav-tools button', row)
      label(more, names.more)
      label(add, names.add)
    }
  }
  renderNav({ linksOnly = false, renamed } = {}) {
    const state = this.state
    if (renamed) this.renameRows(renamed)
    else this.tree()
    const crumbs = el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumbs' })
    for (const parent of this.index.ancestors(this.id)) {
      crumbs.append(pageLink(parent, 'crumb'), el('span', 'crumb-sep', '/'))
    }
    const home = this.index.home
    if (state) crumbs.append(el('span', 'page-link current-crumb',
      pageIcon(state, 17), el('span', { id: 'current-title', class: 'ellipsis' }, nameOf(state))))
    // A background refresh can land between pointerdown and click. Keep
    // the live buttons and the user's keyboard focus during index updates.
    if (linksOnly && state) {
      const previous = $('.crumbs', topbar)
      if (!previous.isEqualNode(crumbs)) previous.replaceWith(crumbs)
      return
    }
    const collapse = btn('panel-left-open', 'Open sidebar', () => this.toggleSidebar(true), 'open-nav')
    collapse.setAttribute('aria-controls', 'sidebar')
    const bar = el('div', 'page-actions')
    if (state) {
      const starred = this.prefs.stars.includes(this.id)
      const comments = btn('message-square', 'Comments', () => tools.comments(this), 'discussion')
      comments.append(el('span', 'discussion-count', this.discussion || ''))
      const favourite = btn('star', starred ? 'Remove from favourites' : 'Add to favourites',
        () => this.pin(this.id), 'favourite' + (starred ? ' starred' : ''))
      favourite.setAttribute('aria-pressed', String(starred))
      bar.append(el('span', { id: 'save-state', role: 'status', 'aria-live': 'polite' }),
        btn('share-2', 'Share', () => tools.share(this), 'share', 'Share'),
        comments, favourite, btn('ellipsis', 'Page options', e => tools.more(this, e.currentTarget, this.id)))
    } else if (home) bar.append(pageLink(home))
    this.clearHints?.()
    topbar.replaceChildren(collapse, crumbs, bar)
    this.clearHints = toolbarHints(bar)
    this.status()
    this.updateTitle()
    this.syncSidebar()
  }
  updateTitle() {
    document.title = (this.state ? nameOf(this.state) + ' · ' : '') + this.prefs.spaceName + ' · Folio'
    if (this.state) {
      const crumb = $('#current-title')
      if (crumb) crumb.textContent = nameOf(this.state)
      for (const label of $$('.nav-row.selected .nav-name', sidebar)) label.textContent = nameOf(this.state)
    }
  }
  tree() {
    const index = this.index
    const prefs = this.prefs
    const open = new Set(prefs.open)
    const previousTop = $('.nav-scroll', sidebar)?.scrollTop || 0
    const brand = el('button', { type: 'button', class: 'brand', 'aria-label': 'Workspace settings',
      onclick: () => tools.settings(this) }, el('img', { src: asset('folio.svg'), alt: '', width: 28, height: 28 }),
    el('span', 'ellipsis', prefs.spaceName), svg('chevrons-up-down', 15))
    const top = el('div', 'side-top', brand, btn('panel-left-close', 'Close sidebar', () => this.toggleSidebar(false)))
    const shortcuts = el('div', 'nav-group quick',
      item('search', 'Search', () => tools.search(this), mod + 'K'),
      item('clock-3', 'Recent', () => tools.search(this, true)),
      item('square-pen', 'New page', () => this.add(), mod + 'N'))
    const nav = el('nav', { class: 'nav-scroll', 'aria-label': 'Pages' })
    let dragging
    function clearDrop() {
      for (const node of $$('[data-drop]', nav)) delete node.dataset.drop
    }
    function destination(event) {
      const node = event.target.closest('.nav-row:not(.pinned)')
      const id = node?.dataset.id
      if (!dragging || !id || dragging === id || index.ancestors(id).some(p => p.id === dragging)) return
      const rect = node.getBoundingClientRect()
      const part = (event.clientY - rect.top) / rect.height
      const mode = part < .27 ? 'before' : part > .73 ? 'after' : 'inside'
      const parent = mode === 'inside' ? id : index.find(id).parent
      const siblings = index.children(parent).filter(p => p.id !== dragging)
      const at = mode === 'inside' ? siblings.length :
        siblings.findIndex(p => p.id === id) + (mode === 'after' ? 1 : 0)
      return { node, mode, parent, at }
    }
    nav.ondragstart = event => {
      dragging = event.target.closest('.nav-row:not(.pinned)')?.dataset.id
      if (!dragging) return
      event.dataTransfer.setData('application/x-folio-page', dragging)
      event.dataTransfer.effectAllowed = 'move'
    }
    nav.ondragover = event => {
      clearDrop()
      const dest = destination(event)
      if (!dest) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      dest.node.dataset.drop = dest.mode
    }
    nav.ondragleave = event => { if (!nav.contains(event.relatedTarget)) clearDrop() }
    nav.ondragend = () => { clearDrop(); dragging = null }
    nav.ondrop = guard(event => {
      event.preventDefault()
      clearDrop()
      const dest = destination(event)
      if (dest) return tools.placePage(this, dragging, dest.parent, dest.at)
    })
    const toggle = id => {
      if (open.has(id)) open.delete(id)
      else open.add(id)
      this.preferences({ open: [...open] })
      this.tree()
    }
    const row = (p, depth, star = false) => {
      const selected = p.id === this.id
      const names = rowLabels(selected && this.state ? this.state : p, open.has(p.id))
      const sub = !star && index.children(p.id)
      const outer = el('div', { class: 'nav-row' + (selected ? ' selected' : '') + (star ? ' pinned' : ''),
        'data-id': p.id })
      outer.style.setProperty('--level', Math.min(4, depth))
      const anchor = el('a', { href: pageUrl(p.id), title: names.title, draggable: star ? 'false' : 'true',
        'aria-current': selected ? 'page' : undefined },
        pageIcon(selected && this.state ? this.state : p, 17), el('span', 'nav-name ellipsis', names.title))
      if (sub?.length) {
        const control = btn(open.has(p.id) ? 'chevron-down' : 'chevron-right',
          names.toggle, () => toggle(p.id), 'tree-trigger')
        control.setAttribute('aria-expanded', String(open.has(p.id)))
        outer.append(control)
      } else if (!star) outer.append(el('span', 'tree-placeholder'))
      const actions = el('div', 'nav-tools',
        btn('ellipsis', names.more, event => tools.more(this, event.currentTarget, p.id)))
      if (!star) actions.append(btn('plus', names.add, () => this.add(p.id)))
      outer.append(anchor, actions)
      nav.append(outer)
      if (sub?.length && open.has(p.id)) for (const child of sub) row(child, depth + 1)
    }
    const stars = prefs.stars.filter(index.visible)
    if (stars.length) {
      nav.append(el('div', 'nav-label', 'Favourites'))
      for (const id of stars) row(index.find(id), 0, true)
    }
    nav.append(el('div', 'nav-label', 'Workspace', btn('plus', 'Add workspace page', () => this.add())))
    for (const page of index.children('')) row(page, 0)
    if (!index.pages.length) nav.append(item('plus', 'Create a page', () => this.add()))
    const foot = el('div', 'side-foot',
      item('layout-template', 'Templates', () => tools.chooseTemplate(this)),
      item('arrow-down-to-line', 'Import', () => tools.importData(this)),
      item('trash', 'Trash', () => tools.trash(this), index.trash.length || ''),
      item('settings', 'Settings', () => tools.settings(this)),
      this.member && item('lock', 'Sign out', () => this.signOut()))
    const profile = el('button', { type: 'button', class: 'profile', 'aria-label': 'Edit profile',
      onclick: () => tools.settings(this) }, avatar(prefs.name, 26), el('span', 'ellipsis', prefs.name), svg('chevron-up', 15))
    const sections = [top, shortcuts, nav, foot, profile]
    if (!sidebar.childElementCount) sidebar.append(...sections)
    else sections.forEach((section, i) => {
      const previous = sidebar.children[i]
      if (!previous.isEqualNode(section)) previous.replaceWith(section)
    })
    nav.scrollTop = previousTop
    this.updateTitle()
  }

  syncSidebar() {
    const mobile = small()
    const opened = mobile ? shell.classList.contains('drawer') : !this.prefs.collapsed
    sidebar.inert = !opened
    $('#workspace').inert = mobile && opened
    $('.open-nav')?.setAttribute('aria-expanded', String(opened))
  }
  toggleSidebar(show) {
    if (small()) {
      shell.classList.toggle('drawer', show)
      this.syncSidebar()
      if (show) $('.brand')?.focus({ preventScroll: true })
    } else this.preferences({ collapsed: !show })
    this.measureTitle()
  }
  bind() {
    if (this.member) window.addEventListener('folio:locked', () => this.endSession())
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.applyTheme())
    $('#scrim').onclick = () => this.toggleSidebar(false)
    document.addEventListener('click', guard(async event => {
      const link = event.target.closest('a[href]')
      if (!link || link.origin !== location.origin || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || event.defaultPrevented) return
      const id = pageId(pathOf(link))
      if (!id) return
      event.preventDefault()
      link.closest('dialog')?.close()
      await this.go(id)
    }))
    document.addEventListener('keydown', guard(event => {
      if (event.defaultPrevented || event.isComposing || $('dialog[open]')) return
      if (event.key === 'Escape') {
        if (shell.classList.contains('drawer')) this.toggleSidebar(false)
        else if (!$('#panel').hidden) this.closePanel()
        return
      }
      if (!event.metaKey && !event.ctrlKey) return
      const key = event.key.toLowerCase()
      if (key === 'k' || key === 'p') { event.preventDefault(); tools.search(this) }
      else if (key === 'n') { event.preventDefault(); return this.add() }
      else if (key === 's') { event.preventDefault(); return this.flush() }
      else if (key === '\\') {
        event.preventDefault()
        this.toggleSidebar(small() ? !shell.classList.contains('drawer') : this.prefs.collapsed)
      }
    }))
    window.addEventListener('resize', () => {
      if (!small()) shell.classList.remove('drawer')
      this.syncSidebar()
      this.measureTitle()
    })
    window.addEventListener('popstate', guard(() => {
      const path = pageId(pathOf(location)) || this.index.home?.id || ''
      return this.go(path, { pop: true })
    }))
    // A replacement document may take time to arrive. WebKit can refuse
    // new reads after beforeunload, well before pagehide. Pause just the
    // event stream and its scheduled reads. The editor still owns writes.
    const resume = () => {
      const attempt = this.departure
      if (!attempt) return
      // WebKit keeps timers running while it waits for the next document,
      // but it suspends rendering. Reconnect only if this page paints again.
      requestAnimationFrame(() => {
        if (this.departure !== attempt) return
        clearTimeout(attempt)
        this.departure = null
        if (this.space) this.connect()
      })
    }
    window.navigation?.addEventListener('navigateerror', resume)
    window.addEventListener('pointerdown', resume, true)
    window.addEventListener('keydown', resume, true)
    window.addEventListener('beforeunload', event => {
      this.disconnect()
      this.repeat = false
      clearTimeout(this.departure)
      // A dismissed prompt or a 204 can leave this document active without
      // a pageshow or navigateerror. Recover even in an untouched tab.
      this.departure = setTimeout(resume, 5000)
      if (this.session && this.session.status !== 'saved') {
        event.preventDefault()
        event.returnValue = true
      }
    })
    // Send a queued edit early. A previous save may have committed even
    // if its reply was lost. Hiding the page is no reason to retry it.
    const flushPending = () => {
      if (this.session?.status === 'pending') this.flush()
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushPending()
      else if (this.space) this.schedule()
    })
    window.addEventListener('online', () => { if (this.space) this.connect() })
    if (networked) window.addEventListener('offline', () => this.connection(false))
    window.addEventListener('pagehide', () => {
      clearTimeout(this.departure)
      this.departure = null
      this.disconnect()
      this.background.abort()
      this.syncing = null
      flushPending()
    })
    window.addEventListener('pageshow', event => {
      if (!event.persisted || this.switched) return
      this.background = new AbortController()
      if (!this.space) return
      this.connect()
      this.backlinks()
      this.commentCount()
    })
    window.addEventListener('plasma:error', event => {
      console.error(event.detail)
      toast('Couldn’t update this view. Check your latest save.', 'error')
    })
    new ResizeObserver(() => this.measureTitle()).observe(scroll)
  }
}

const workspace = new Workspace()
workspace.start().catch(error => {
  console.error(error)
  sheet.replaceChildren(el('div', 'empty-space', svg('cloud-off', 34),
    el('h1', '', 'Couldn’t open Folio'), el('p', 'muted', error.message),
    action('Try again', () => location.reload(), 'primary')))
})
