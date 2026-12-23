// A local illustration of a Blood route with a typed JSON payload.
// No HTTP request is sent from this static preview.
const $ = (s) => document.querySelector(s)
const tabs = [...document.querySelectorAll('.inspector button')]
const guests = [
  'Maya Chen',
  'Jamie Clarke',
  'Leo Costa',
  'Noor Hassan',
  'Ari Patel',
  'Sofia Reyes',
].map((name, i) => ({
  name,
  id: i + 1,
  arrived: i === 1 || i === 4,
  revision: 0,
}))
let action = { ...guests[0], arrived: true },
  submitted = false
function select(i) {
  tabs.forEach((tab, j) => tab.setAttribute('aria-pressed', String(i === j)))
  const { name, id, arrived, revision } = action
  const code = $('#example')
  const payload = JSON.stringify({ guest: id, arrived, revision }, null, 2)
  if (i === 0)
    code.innerHTML = `<b>@derive</b>(std.Json)
<b>struct</b> <em>Attendance</em> {
    guest: <span>u32</span>,
    arrived: <span>bool</span>,
    revision: <span>u32</span>,
}

<b>let</b> router = <em>plasma.Router</em>.new()
router.add(<span>"POST"</span>, <span>"/attendance"</span>, <span>"save"</span>)`
  else if (i === 1)
    code.innerHTML = `<b>Attendance</b>
${payload}

<b>let</b> update = std.json.decode_bytes&lt;<em>Attendance</em>&gt;(
    req.body.view_of()
)?`
  else
    code.innerHTML = `<b>POST</b> /attendance
Content-Type: <span>application/json</span>

${payload}

<b>200 OK</b>
Content-Type: <span>application/json</span>
{"guest":<em>${id}</em>,"arrived":<em>${arrived}</em>,"revision":<em>${revision + 1}</em>}`
  code.parentElement.scrollTo(0, 0)
  $('#hint').textContent = submitted
    ? name +
      (arrived ? ' checked in.' : ' returned to the expected list.') +
      ' Local preview. No data leaves your browser.'
    : 'Check in a guest to see the HTTP exchange. This browser example uses local data.'
}
const views = ['blood', 'json', 'http']
function readView() {
  const view = new URLSearchParams(location.search).get('view')
  select(Math.max(0, views.indexOf(view)))
}
function navigate(index) {
  const url = new URL(location.href)
  url.searchParams.set('view', views[index])
  if (url.pathname === '/') url.hash = 'framework'
  if (url.href !== location.href) history.pushState(null, '', url)
  select(index)
}
tabs.forEach((t, i) => (t.onclick = () => navigate(i)))
window.addEventListener('popstate', readView)
function tally() {
  const total = guests.filter((g) => g.arrived).length
  $('progress').value = total
  $('#count').textContent = total + ' / 6 checked in'
}
for (const g of guests) {
  const row = document.createElement('li'),
    icon = document.createElement('i'),
    change = document.createElement('button')
  icon.textContent = g.name
    .split(' ')
    .map((s) => s[0])
    .join('')
  icon.setAttribute('aria-hidden', 'true')
  row.append(icon, g.name, change)
  $('#guests').append(row)
  function paint() {
    row.classList.toggle('in', g.arrived)
    change.textContent = g.arrived ? 'Undo' : 'Check in'
    change.setAttribute('aria-label', change.textContent + ' · ' + g.name)
  }
  change.onclick = () => {
    g.arrived = !g.arrived
    action = { ...g }
    g.revision++
    submitted = true
    paint()
    tally()
    navigate(2)
  }
  paint()
}
tally()
readView()
