// A private headless shell connected by pipes. No inherited user profile or listening socket.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const [shell, profile, origin] = process.argv.slice(2)
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const browser = spawn(shell, [
  '--headless', '--no-first-run', '--disable-background-networking', '--disable-sync',
  '--disable-component-update', '--remote-debugging-pipe', '--user-data-dir=' + profile,
], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] })
const stopped = once(browser, 'exit')
const guard = setTimeout(() => { browser.kill(); throw Error('Timed out') }, 30000)
let serial = 0, sessionId, data = ''
const pending = new Map()
const frozen = Promise.withResolvers(), loaded = Promise.withResolvers()
browser.stdio[4].setEncoding('utf8')
browser.stdio[4].on('data', chunk => {
  data += chunk
  while (data.includes('\0')) {
    const item = JSON.parse(data.slice(0, data.indexOf('\0')))
    data = data.slice(data.indexOf('\0') + 1)
    if (item.method === 'Page.loadEventFired') loaded.resolve()
    if (item.method === 'Runtime.consoleAPICalled' && item.params.args[0]?.value === 'harbour-frozen') frozen.resolve()
    if (item.id) {
      const { resolve, reject } = pending.get(item.id)
      pending.delete(item.id)
      if (item.error) reject(Error(JSON.stringify(item.error)))
      else resolve(item.result)
    }
  }
})
function send(method, params) {
  return new Promise((resolve,reject) => {
    pending.set(++serial, {resolve,reject})
    browser.stdio[3].write(JSON.stringify({method, params, id:serial, sessionId}) + '\0')
  })
}
async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true})
  assert(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails))
  return reply.result.value
}
try {
  const { product } = await send('Browser.getVersion')
  const { targetId } = await send('Target.createTarget', { url:'about:blank' })
  sessionId = (await send('Target.attachToTarget', {targetId, flatten:true})).sessionId
  await send('Page.enable')
  await send('Runtime.enable')
  const init = `(() => {
    const s = window.historyCase = {events:[], polls:[], peak:0, active:0}
    for (const event of ['visibilitychange', 'freeze', 'resume']) {
      document.addEventListener(event, e => {
        s.events.push([event, document.hidden, e.isTrusted])
        if (event === 'freeze' && e.isTrusted && document.hidden) console.debug('harbour-frozen')
      })
    }
    const fetch = window.fetch
    window.fetch = async function(input, init) {
      if (input !== '/__plasma/state') return fetch.apply(this, arguments)
      s.peak = Math.max(s.peak, ++s.active)
      try {
        const reply = await fetch.apply(this, arguments)
        s.polls.push([reply.status, !!init.headers['If-None-Match']])
        return reply
      } finally { s.active-- }
    }
  })()`
  await send('Page.addScriptToEvaluateOnNewDocument', {source:init})
  await send('Page.navigate', {url:origin})
  await loaded.promise
  await evaluate(`new Promise(resolve => {
    function ready() {
      if (!window.mounts || !window.peers || !historyCase.polls.length) return requestAnimationFrame(ready)
      window.beforeFreeze = document.querySelector('#draft')
      beforeFreeze.value = 'survives suspension'
      beforeFreeze.focus()
      beforeFreeze.setSelectionRange(2, 6, 'backward')
      window.disposals = 0
      resolve()
    }
    ready()
  })`)
  await send('Page.setWebLifecycleState',{state:'frozen'})
  await frozen.promise
  // Python uses the same timestamp-preserving save as the ordinary hot update suite.
  const edited = once(process.stdin, 'data')
  process.stdout.write('frozen\n')
  const [response] = await edited
  process.stdin.pause()
  assert.equal(response.toString(), 'saved\n')
  await send('Page.setWebLifecycleState',{state:'active'})
  await send('Page.bringToFront')
  if (await evaluate('document.hidden')) await send('Emulation.setFocusEmulationEnabled', {enabled:true})
  const live = await evaluate(`new Promise(resolve => {
    function ready() {
      if (document.querySelector('label[for=draft]').textContent !== 'other Manly') return requestAnimationFrame(ready)
      resolve([beforeFreeze === document.querySelector('#draft'), beforeFreeze.value, beforeFreeze.selectionStart,
        beforeFreeze.selectionEnd, beforeFreeze.selectionDirection, window.mounts, window.disposals, window.peers])
    }
    ready()
  })`)
  console.log('Draft, selection and mounts', live)
  assert.deepEqual(live, [true, 'survives suspension', 2, 6, 'backward', 2, 1, 1])
  assert.equal(await evaluate('document.hidden'), false)
  const s = await evaluate('historyCase')
  console.log(product, JSON.stringify(s))
  assert.deepEqual(s.events, [['visibilitychange',true,true],['freeze',true,true],['resume',true,true],['visibilitychange',false,true]])
  assert.equal(s.peak, 1)
  assert.deepEqual(s.polls[0], [304,true])
  assert(s.polls.some(([status,conditional]) => status === 200 && conditional))
} finally {
  sessionId = undefined
  await send('Browser.close')
  await stopped
  clearTimeout(guard)
}
