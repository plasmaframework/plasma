"""Check the development script's scheduling decisions separately from any timings."""

# The browser still runs the served script, loads module dependencies and fetches real validators.
# Hold only its recurring timer so this check need not assert wall-clock durations.
CLOCK = """() => {
  const state = window.plasmaSchedule = {
    timer: null, id: 0, active: 0, peak: 0, attempts: 0, bad: [],
    replies: [], held: null, hold: false, signal: null,
    pauseUpdate: false, hidden: false, accepting: null,
  }
  const originalSet = window.setTimeout, originalClear = window.clearTimeout
  window.setTimeout = function(fn, delay, ...args) {
    if (fn?.name !== 'poll') return originalSet.call(window, fn, delay, ...args)
    if (state.timer) state.bad.push('A second timer was left pending')
    state.timer = {fn, delay, id:--state.id}
    return state.timer.id
  }
  window.clearTimeout = function(id) {
    if (state.timer && state.timer.id === id) state.timer = null
    else originalClear.call(window, id)
  }
  state.tick = () => {
    const {fn} = state.timer
    state.timer = null
    void fn()
  }
  const fetch = window.fetch
  window.fetch = async function(input, init) {
    if (input !== '/__plasma/state') return fetch.apply(this, arguments)
    state.peak = Math.max(state.peak, ++state.active)
    state.attempts++
    if (state.accepting) state.bad.push('A poll overtook a component update')
    state.signal = init.signal
    try {
      const res = await fetch.apply(this, arguments)
      state.replies.push([res.status, !!init.headers['If-None-Match']])
      if (state.hold) {
        state.hold = false
        await new Promise(resolve => { state.held = () => { state.held = null; resolve() } })
      }
      return res
    } catch (error) {
      state.replies.push([-1, !!init.headers['If-None-Match']])
      throw error
    } finally { state.active-- }
  }
  // Model external lifecycle signals without hiding the Playwright process or changing the OS focus.
  Object.defineProperty(document, 'hidden', {configurable:true, get:() => state.hidden})
  state.visibility = hidden => {
    state.hidden = hidden
    document.dispatchEvent(new Event('visibilitychange'))
  }
  state.resume = () => {
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
  }
  addEventListener('plasma:hot', e => {
    if (state.pauseUpdate && e.detail.path === '/board.js') {
      state.pauseUpdate = false
      e.detail.accept(new Promise(resolve => {
        state.accepting = () => { state.accepting = null; resolve() }
      }))
    }
  })
}"""


def ready(page, expression):
    # Playwright's repeated wait_for_function evaluation can conflict with a
    # strict script policy. Submit one function and let it await real frames.
    page.evaluate("""() => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Development state did not settle')), 12000)
      function inspect() {
        if (""" + expression + """) {
          clearTimeout(timeout)
          resolve()
        } else requestAnimationFrame(inspect)
      }
      inspect()
    })""")


def scheduling(origin, public, files, browser, save):
    for name, source in files.items():
        (public / name).write_text(source)
    page = browser.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)
    page.add_init_script('(' + CLOCK + ')()')
    page.goto(origin)
    ready(page, "window.mounts === 1 && window.peers === 1")
    page.evaluate("() => { window.disposals = window.peerDisposals = 0 }")

    def settled(delay):
        ready(page, '!!plasmaSchedule.timer')
        observed = page.evaluate("""() => {
          const s = plasmaSchedule
          return [s.timer.delay, s.active, s.peak, s.bad, s.attempts, s.replies.length]
        }""")
        assert observed[:4] == [delay, 0, 1, []] and observed[4] == observed[5], observed
        return observed[-1]

    def advance(delay):
        prior = page.evaluate('plasmaSchedule.attempts')
        page.evaluate('plasmaSchedule.tick()')
        assert settled(delay) == prior + 1

    leaf = public / 'leaf.js'
    assert settled(600) == 1
    for _ in range(20):
        advance(600)
    assert page.evaluate('plasmaSchedule.replies') == [[304, True]] * 20 + [[200, False]]
    # Delay a real response. Any number of switches must produce one follow-up poll.
    page.evaluate('() => { plasmaSchedule.hold = true; plasmaSchedule.tick() }')
    ready(page, '!!plasmaSchedule.held')
    save(leaf, files['leaf.js'].replace('first', 'other'))
    state = page.evaluate("""() => {
      const s = plasmaSchedule
      for (let i=0; i<6; i++) s.resume()
      s.pauseUpdate = true
      return [s.timer === null, s.active, s.attempts]
    }""")
    assert state == [True, 1, 22]
    page.evaluate('plasmaSchedule.held()')
    assert settled(0) == 22
    page.evaluate('plasmaSchedule.tick()')
    ready(page, '!!plasmaSchedule.accepting && window.mounts === 2')
    assert page.evaluate("""() => {
      const s = plasmaSchedule
      s.resume(); s.resume(); s.resume()
      return [s.timer === null, s.attempts, s.peak]
    }""") == [True, 23, 1]
    page.evaluate('plasmaSchedule.accepting()')
    assert settled(0) == 23
    assert page.evaluate("document.querySelector('label[for=draft]').textContent") == 'other Manly'

    def reconcile(value):
        # Replacement with identical bytes changes the file ID, but the content is unchanged.
        save(leaf, leaf.read_text(), replace=True)
        advance(600)
        assert page.evaluate('plasmaSchedule.replies.at(-1)') == [200, True]
        for _ in range(20):
            advance(600)
        assert page.evaluate('plasmaSchedule.replies.slice(-20)') == [[304, True]] * 20
        # Same-length, restored-mtime write immediately before the forced content check.
        save(leaf, files['leaf.js'].replace('first', value))
        advance(150)
        assert page.evaluate('plasmaSchedule.replies.at(-1)') == [200, False]
        label = page.evaluate("document.querySelector('label[for=draft]').textContent")
        assert label == value + ' Manly', label
        # A connection lost during a restart must leave the document usable and retry at idle.
        page.route('**/__plasma/state', lambda route: route.abort(), times=1)
        advance(600)
        advance(600)
        assert page.evaluate('plasmaSchedule.replies.slice(-2)') == [[-1, True], [304, True]]
        assert page.evaluate("document.querySelector('label[for=draft]').textContent") == label
        assert not errors, errors
        page.close()

    advance(150)
    # The immediate check took the first of the twelve places.
    for i in range(11):
        advance(150 if i < 10 else 600)
    assert page.evaluate('plasmaSchedule.attempts') == 35
    assert page.evaluate('plasmaSchedule.replies.slice(-12)') == [[304, True]] * 12
    # A visible return wins over an idle timer. Hiding cancels accelerated checks.
    page.evaluate('plasmaSchedule.resume()')
    assert settled(0) == 35
    save(leaf, files['leaf.js'], replace=True)
    advance(150)
    assert page.evaluate('plasmaSchedule.replies.at(-1)') == [200, True]
    page.evaluate('plasmaSchedule.visibility(true)')
    assert settled(600) == 36
    page.evaluate('plasmaSchedule.resume()')
    assert settled(600) == 36
    advance(600)
    page.evaluate('plasmaSchedule.visibility(false)')
    assert settled(0) == 37
    advance(600)
    # A missing non-imported asset removes the validator. Polling must stay at idle frequency.
    stylesheet = public / 'board.css'
    css = stylesheet.read_bytes()
    stylesheet.unlink()
    advance(600)
    advance(600)
    assert page.evaluate('plasmaSchedule.replies.slice(-2)') == [[200, True], [200, False]]
    stylesheet.write_bytes(css)
    advance(150)
    # Suspend a real response, change the file again, and return before the old check unwinds.
    # Its stale digest must never reach a module owner.
    save(leaf, files['leaf.js'].replace('first', 'stale'))
    page.evaluate('() => { plasmaSchedule.hold = true; plasmaSchedule.tick() }')
    ready(page, '!!plasmaSchedule.held')
    assert page.evaluate('plasmaSchedule.replies.at(-1)') == [200, True]
    save(leaf, files['leaf.js'], replace=True)
    before = page.evaluate("""() => {
      const s = plasmaSchedule
      s.resume()
      window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))
      const snapshot = [s.signal.aborted, s.timer === null, s.active]
      s.resume()
      window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))
      return [...snapshot, s.timer === null, s.attempts]
    }""")
    assert before == [True, True, 1, True, 42], before
    page.evaluate('plasmaSchedule.held()')
    assert settled(0) == 42
    advance(600)
    assert page.evaluate('[window.mounts, window.disposals, window.siblingLoads]') == [3, 2, 1]
    reconcile('other')
    print('Idle checks, reconciliation, coalescing, hidden and suspended pages and cancellation passed')
