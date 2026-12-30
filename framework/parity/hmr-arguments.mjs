// Run under both Node and Bun. The initial child and its replacement
// report their actual argv, preload and (for Bun) transform result.
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

const bun = !!process.versions.bun
const engine = bun ? 'bun' : 'node'
const pin = await import('remix/' + engine + '-hmr')
const local = await import('../src/' + engine + '-hmr.mjs')
const start = bun ? (api,entry,options) => api.run(entry,options) : (await import('./hmr-reference.mjs')).start

async function ready(runner) {
  let timer
  try {
    await Promise.race([runner.ready(),new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error('HMR child did not report ready')),7500)
    })])
  } finally { clearTimeout(timer) }
}

async function trace(api) {
  const cwd = mkdtempSync(join(import.meta.dirname,'.hmr-args-'))
  const write = (name,source) => writeFileSync(join(cwd,name),source)
  const runtime = api === pin ? 'remix/' + engine + '-hmr/runtime' :
    new URL('../src/' + engine + '-hmr-runtime.mjs',import.meta.url).href
  const entry = revision => write('entry.mjs',[
    'import {appendFileSync} from "node:fs"',
    'import {emitServerReady} from ' + JSON.stringify(runtime),
    'const record = [' + JSON.stringify(revision) + ',process.argv.slice(2),globalThis.preload,"TOKEN",process.env.HMR_TEST_REV]',
    'appendFileSync("events",JSON.stringify(record)+"\\n")',
    'emitServerReady()',
    'setInterval(()=>{},10000)'
  ].join('\n'))
  const preload = phase => (bun ? '--preload=' : '--import=') + './' + phase + '.mjs'
  const entryArgs = ['start','two words']
  const flags = [preload('start')]
  const transforms = ['./paint start.mjs']
  const env = {...process.env,HMR_TEST_REV:'first'}
  const options = {cwd, entryArgs, env, [engine+'Args']:flags, ...(bun && {transforms}),
    browserHmrChannel:false, watch:{poll:true,pollInterval:25,ignore:['events']}}
  function mutate(phase) {
    entryArgs.splice(0,entryArgs.length,phase)
    flags[0] = preload(phase)
    transforms[0] = './paint ' + phase + '.mjs'
  }
  let runner
  try {
    write('package.json','{"type":"module"}')
    for (const phase of ['start','immediate','later']) {
      write(phase + '.mjs','globalThis.preload=' + JSON.stringify(phase))
      if (bun) write('paint ' + phase + '.mjs',
        'export default source => source.includes("TOKEN") ? {code:source.replace("TOKEN",' + JSON.stringify(phase) + ')} : undefined')
    }
    entry('first')
    runner = start(api,'./entry.mjs',options)
    mutate('immediate')
    await ready(runner)
    const first = runner.generation
    mutate('later')
    // The pin retains the original environment object, unlike its arrays.
    env.HMR_TEST_REV = 'second'
    options.env = {...env,HMR_TEST_REV:'replacement'}
    entry('replacement')
    const deadline = performance.now() + 7500
    while (runner.generation === first) {
      if (performance.now() > deadline) throw Error('Missing HMR restart')
      await delay(20)
    }
    await ready(runner)
    return readFileSync(join(cwd,'events'),'utf8').trim().split('\n').map(line => JSON.parse(line))
  } finally {
    try { await runner?.close() }
    finally { rmSync(cwd,{recursive:true,force:true}) }
  }
}

// Reject invalid inputs synchronously, before starting a supervisor.
for (const api of [pin,local]) {
  for (const name of ['entryArgs',engine + 'Args']) {
    assert.throws(() => api.run('./unused.mjs',{[name]:1,browserHmrChannel:false}),TypeError)
  }
  if (bun) {
    for (const flag of ['--watch','--hot']) {
      assert.throws(() => api.run('./unused.mjs',{bunArgs:[flag]}),/Remove --hot and --watch/)
    }
  }
}
if (bun) {
  // A custom iterator can return different values from Array.prototype.some.
  // Plasma checks what the child would get, even for this nonstandard input.
  const flags = []
  flags[Symbol.iterator] = function*(){ yield '--hot' }
  assert.throws(() => local.run('./unused.mjs',{
    bunArgs:flags, get cwd(){ throw Error('unvalidated flags') }
  }),/Remove --hot and --watch/)
}

const expected = await trace(pin)
const launch = [['start','two words'],'start',bun ? 'start' : 'TOKEN']
assert.deepEqual(expected,[['first',...launch,'first'],['replacement',...launch,'second']])
assert.deepEqual(await trace(local),expected)
console.log(engine,process.versions[engine],'launch arguments preserved across a supervised restart')
