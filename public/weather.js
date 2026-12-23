const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => [...document.querySelectorAll(selector)]
const picker = $('#picker'),
  filter = $('#filter'),
  compare = $('#compare'),
  choices = $$('.choice')
const selected = $('#cirrus').dataset.places.split(',')
const known = new Set(choices.map((el) => el.dataset.city))
const storageKey = 'cirrus.favourites.v1'
let favourites = new Set(),
  mode = 'search',
  toastTimer
function toast(message) {
  clearTimeout(toastTimer)
  $('#toast').textContent = message
  toastTimer = setTimeout(() => ($('#toast').textContent = ''), 2500)
}
function readSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
    if (Array.isArray(saved)) favourites = new Set(saved.filter((id) => known.has(id)))
  } catch {
    /* In private mode the in-memory selection still works. */
  }
}
function stars() {
  for (const button of $$('[data-save]')) {
    const saved = favourites.has(button.dataset.save)
    button.setAttribute('aria-pressed', String(saved))
    button.title = saved ? 'Remove from favourites' : 'Save to favourites'
  }
  $('[data-open="saved"]').classList.toggle('active', favourites.size > 0)
}
function update() {
  const query = filter.value.trim().toLowerCase()
  let visible = 0
  for (const row of choices) {
    const saved = favourites.has(row.dataset.city)
    row.hidden =
      (mode === 'saved' && !saved) ||
      !row.querySelector('a').textContent.toLowerCase().includes(query)
    row.querySelector('label').hidden = mode === 'search'
    row.querySelector('a').hidden = mode !== 'search'
    if (!row.hidden) visible++
  }
  const count = checked().length
  compare.hidden = mode === 'search'
  compare.disabled = count < 2 || count > 4
  compare.textContent = count ? 'Compare selected (' + count + ')' : 'Compare selected'
  $('#instructions').textContent = !visible
    ? mode === 'saved' && !favourites.size
      ? 'Use the heart next to a city to save it on this device.'
      : 'No matching cities.'
    : mode === 'search'
      ? 'Choose a city or save it with the heart.'
      : mode === 'saved'
        ? 'Tap a city to open it or tick two to four to compare.'
        : 'Choose two to four cities. Your favourites appear first.'
  if (mode === 'saved') for (const row of choices) row.querySelector('a').hidden = false
}
const checked = () =>
  choices.filter((el) => el.querySelector('input').checked).map((el) => el.dataset.city)
function openPicker(next) {
  mode = next
  $('#pick-title').textContent = {
    search: 'Search cities',
    saved: 'Favourites',
    compare: 'Compare cities',
  }[mode]
  filter.value = ''
  const order = [...choices].sort(
    (a, b) => Number(favourites.has(b.dataset.city)) - Number(favourites.has(a.dataset.city)),
  )
  for (const row of order) {
    const id = row.dataset.city
    row.querySelector('input').checked =
      mode !== 'search' && selected.includes(id) && (mode !== 'saved' || favourites.has(id))
    $('#cities').append(row)
  }
  picker.dataset.mode = mode
  update()
  picker.showModal()
  $('#cities').scrollTop = 0
  if (mode === 'search') filter.focus()
  else $('#close').focus({ preventScroll: true })
}
for (const button of $$('[data-open]')) button.onclick = () => openPicker(button.dataset.open)
for (const button of $$('[data-save]'))
  button.onclick = () => {
    const id = button.dataset.save
    const saved = favourites.has(id)
    if (saved) favourites.delete(id)
    else favourites.add(id)
    stars()
    let message = saved ? 'Removed from favourites' : 'Saved to favourites'
    try {
      localStorage.setItem(storageKey, JSON.stringify([...favourites]))
    } catch {
      message = 'Browser storage unavailable. Changes last until reload.'
    }
    if (picker.open) {
      if (mode === 'saved' && saved) {
        button.closest('.choice').querySelector('input').checked = false
        filter.focus()
      }
      update()
      if (message.startsWith('Browser')) $('#instructions').textContent = message
    } else toast(message)
  }
window.addEventListener('storage', (e) => {
  if (e.key === storageKey || e.key === null) {
    readSaved()
    stars()
    if (picker.open)
      for (const row of choices) {
        if (mode === 'saved' && !favourites.has(row.dataset.city))
          row.querySelector('input').checked = false
      }
    if (picker.open) update()
  }
})
readSaved()
stars()
filter.oninput = update
filter.onkeydown = (e) => {
  if (e.key === 'Enter' && mode === 'search') $('.choice:not([hidden]) a')?.click()
}
$('#cities').onchange = (e) => {
  if (checked().length > 4) {
    e.target.checked = false
    $('#instructions').textContent = 'Four cities selected. Untick one before adding another.'
  } else update()
}
$('#close').onclick = () => picker.close()
picker.onclick = (e) => {
  if (e.target !== picker) return
  const box = picker.getBoundingClientRect()
  if (
    e.clientX < box.left ||
    e.clientX > box.right ||
    e.clientY < box.top ||
    e.clientY > box.bottom
  )
    picker.close()
}
compare.onclick = () => {
  const ids = checked().sort((a, b) => Number(b === selected[0]) - Number(a === selected[0]))
  if (ids.length >= 2 && ids.length <= 4) location.assign('/?places=' + ids.join(','))
}

for (const section of $$('.hourly')) {
  const list = section.querySelector('.hours')
  const [prev, next] = section.querySelectorAll('button')
  const limits = () => {
    prev.disabled = list.scrollLeft < 2
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 2
  }
  for (const btn of [prev, next])
    btn.onclick = (e) =>
      list.scrollBy({
        left: Number(btn.dataset.dir) * list.clientWidth,
        behavior:
          !e.detail || matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'instant'
            : 'smooth',
      })
  list.addEventListener('scroll', limits, { passive: true })
  new ResizeObserver(limits).observe(list)
  limits()
}
$('#share').onclick = async () => {
  const url = location.origin + '/?places=' + selected.join(',')
  try {
    await navigator.clipboard.writeText(url)
    toast('Forecast link copied')
  } catch {
    window.prompt('Copy this forecast link', url)
  }
}
// Lesson five — Sydney history
const range = $('#range')
function validateRange() {
  range.elements.to.setCustomValidity(
    range.elements.from.value > range.elements.to.value
      ? 'Choose an end date on or after the start.'
      : '',
  )
}
range.oninput = validateRange
// Lesson six — weather journal
const form = $('#note'),
  body = $('#body'),
  day = $('#day'),
  remove = $('#remove'),
  message = $('#message')
let busy = false
function renderRecord(record) {
  form.dataset.version = record.version
  form.dataset.day = day.value = record.day
  body.setCustomValidity('')
  body.value = body.defaultValue = record.body
  $('#reading').textContent = `${record.low}° – ${record.high}° · ${record.rain} mm rain`
  range.elements.day.value = record.day
  const url = new URL(location.href)
  url.searchParams.set('day', record.day)
  history.replaceState(history.state, '', url)
}
async function noteRequest(method) {
  if (busy) return
  if (!day.value || !day.reportValidity()) {
    day.value = form.dataset.day
    return
  }
  if (
    method === 'GET' &&
    body.value !== body.defaultValue &&
    !window.confirm('Discard the unsaved note?')
  ) {
    day.value = form.dataset.day
    return
  }
  busy = true
  const reading = method === 'GET'
  message.textContent = reading ? 'Loading…' : 'Saving…'
  const controls = [...form.elements, day, ...range.elements].filter(
    (el) => el.tagName !== 'OUTPUT',
  )
  controls.forEach((el) => (el.disabled = true))
  const payload = { day: form.dataset.day, version: Number(form.dataset.version), body: body.value }
  try {
    const response = await fetch('/api/notes' + (reading ? '?day=' + day.value : ''), {
      method,
      signal: AbortSignal.timeout(10000),
      ...(reading
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    })
    if (response.status === 409) {
      const reload = document.createElement('button')
      reload.type = 'button'
      reload.textContent = 'Reload note'
      reload.onclick = () => noteRequest('GET')
      message.replaceChildren('Changed elsewhere. ', reload)
      return
    }
    if (!response.ok) throw Error('Note request failed')
    renderRecord(await response.json())
    message.textContent = reading ? '' : method === 'POST' ? 'Note saved' : 'Note deleted'
  } catch {
    day.value = form.dataset.day
    message.textContent = 'Couldn’t update the record. Please try again.'
  } finally {
    busy = false
    controls.forEach((el) => (el.disabled = false))
    remove.disabled = Number(form.dataset.version) === 0
  }
}
day.onchange = () => noteRequest('GET')
body.oninput = () => body.setCustomValidity('')
form.onsubmit = (e) => {
  e.preventDefault()
  if (!body.value.trim()) {
    body.setCustomValidity('Enter a note first.')
    body.reportValidity()
  } else noteRequest('POST')
}
remove.onclick = () => {
  if (window.confirm('Delete this shared note?')) noteRequest('DELETE')
}
document.documentElement.dataset.ready = 'true'
performance.mark('cirrus-ready')
