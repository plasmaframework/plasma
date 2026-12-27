const $ = (selector) => document.querySelector(selector)
if ($('#guests')) import('./desk.js')

function copy(button, label, code) {
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      label.textContent = 'Copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      label.textContent = 'Selected'
    }
    if ($('#status')) $('#status').textContent = label.textContent
    setTimeout(() => (label.textContent = 'Copy'), 1800)
  }
}

if ($('#copy')) copy($('#copy'), $('#copy span'), $('#commands'))

if ($('.reader')) {
  const menu = $('.reader details')
  // Each tutorial app serves one long page. Keep the return link above the fold on phones.
  const app = $('#open[href="/"]:not([data-cirrus]), #open[href="/studio/"], #open[href="/tide/folio/"]')
  if (app && location.protocol === 'file:') {
    app.hidden = true
    for (const link of document.querySelectorAll('a[href^="/#flight/"]')) link.replaceWith(link.textContent)
  }
  else if (app) {
    const sidebar = app.parentElement
    const phone = matchMedia('(max-width: 720px)')
    function placeLink() {
      if (phone.matches) $('header nav').before(app)
      else sidebar.append(app)
    }
    phone.addEventListener('change', placeLink)
    placeLink()
  }
  document.addEventListener('click', (event) => {
    if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false
      menu.querySelector('summary').focus()
    }
  })
  menu.addEventListener('focusout', (event) => {
    // WebKit focuses the main landmark between pointerdown and click on a link.
    // Only tabbing out should dismiss the list before the next click.
    if (event.relatedTarget?.tabIndex >= 0 && !menu.contains(event.relatedTarget)) menu.open = false
  })
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries)
      target.tabIndex = target.scrollWidth > target.clientWidth ? 0 : -1
  })
  for (const code of document.querySelectorAll('article pre > code')) {
    const row = document.createElement('span')
    row.className = 'tabs'
    const language = code.className.replace(/^language-/, '')
    row.textContent = language === 'sh' ? 'Terminal' : language
    const button = document.createElement('button')
    button.textContent = 'Copy'
    copy(button, button, code)
    row.append(button)
    code.before(row)
    resize.observe(code)
  }

  // Full guides highlight the current section. On a chapter, the URL owns the selection.
  const headings = [...document.querySelectorAll('article h2')]
  if (headings.length) {
    const links = [...document.querySelectorAll('.reader nav a')]
    let active = -1
    function update() {
      const index = headings.findLastIndex((heading) => heading.getBoundingClientRect().top <= 145)
      const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 5
      const next = end ? headings.length - 1 : index
      if (active === next) return
      links[active]?.removeAttribute('aria-current')
      links[next]?.setAttribute('aria-current', 'location')
      active = next
    }
    window.addEventListener('scroll', update, { passive: true })
    update()
  }
}
