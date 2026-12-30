// Exercise the documented moduleImporter integration with the packaged
// compiler, real browser event stream and newly mapped dependencies.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {cpSync, mkdirSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {chromium, firefox, webkit} from 'playwright'
import {here, local, pinned, requireAt} from './ui-fixture.mjs'

const stops = ['quay','closed','manly']

function prepare(rootDir, pkg) {
  const put = (path, code) => {
    const file = join(rootDir, path)
    mkdirSync(dirname(file), {recursive:true})
    writeFileSync(file, code)
  }
  const importer = pkg + '/multiple-import-maps-polyfill'
  const allowPackages = pkg === 'plasma' ? [pkg] :
      [pkg,'@remix-run/multiple-import-maps-polyfill','es-module-lexer']
  // A package exposed to the browser must be inside its application's mount.
  // Keep the compiler and its optional development peers outside that mount.
  if (pkg === 'remix') for (const name of allowPackages) {
    cpSync(join(here,'node_modules',name), join(rootDir,'node_modules',name),
           {recursive:true, dereference:true})
  }
  put('node_modules/timetable/package.json', JSON.stringify({
    name:'timetable', type:'module', exports:{'./*':'./*.js'},
  }))
  for (const stop of stops) {
    put('node_modules/timetable/'+stop+'.js', `export const name = '${stop}'`)
  }
  put('app/main.ts', `
    import {detectMultipleImportMapSupport} from '${importer}'
    import {label} from './line.ts'
    window.results = [label]
    detectMultipleImportMapSupport().then(value => window.supported = value)
    if (import.meta.hot) {
      import.meta.hot.accept('./line.ts', next => window.results.push(next.label))
      import.meta.hot.on('server:update', () => window.results.push('server'))
    }
  `)
  const write = source => put('app/line.ts', source)
  const {createAssetServer} = requireAt(rootDir)(pkg+'/assets')
  return {createAssetServer, write, allowPackages:[...allowPackages,'timetable'], importer}
}

async function visit(browser, rootDir, project, profile = false) {
  const {createAssetServer, write, allowPackages, importer} = project
  let dispatch
  const stream = Promise.withResolvers()
  const errors = [], updates = []
  let navigations = 0
  write("export const label: string = 'start'")
  const server = createAssetServer({
    rootDir, basePath:'/assets', allowFiles:['app'], allowPackages, watch:true,
    ...(profile ? {compatibility:'remix-3.5.0'} : {}),
    hmr:{
      moduleImporter:importer,
      channel:() => ({
        url:'/stream', close(){}, updateWatchedFiles(){},
        onFileEvents(handler){dispatch = handler; return () => {}},
      }),
    },
  })
  const page = await browser.newPage()
  const host = createServer()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8000)
  try {
    await page.addInitScript(() => {
      window.failures = []
      const previous = console.error
      console.error = (...args) => {
        window.failures.push(args.map(arg => arg instanceof Error ? arg.message : String(arg)))
        previous(...args)
      }
    })
    const entry = await server.getScriptEntry('app/main.ts')
    const map = JSON.stringify(entry.importMap).replaceAll('<','\\u003c')
    assert.ok(!map.includes('timetable/'), map)
    const html = `<!doctype html><script type="importmap" data-rmx-import-map>${map}</script>
      <script type="module" src="${entry.href}"></script>`
    host.on('request', async (req,res) => {
      try {
        if (req.url === '/') {
          navigations++
          res.writeHead(200, {'Content-Type':'text/html'})
          return res.end(navigations === 1 ? html : '<!doctype html><title>Restarted</title>')
        }
        if (req.url === '/stream') {
          res.writeHead(200, {'Content-Type':'text/event-stream'})
          res.write(': connected\n\n')
          stream.resolve(res)
          return
        }
        if (req.url === '/favicon.ico') return res.writeHead(204).end()
        const response = await server.fetch(new Request('http://127.0.0.1'+req.url))
        if (response?.status !== 200) errors.push([req.url,response?.status])
        if (!response) return res.writeHead(404).end()
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(new Uint8Array(await response.arrayBuffer()))
      } catch (error) {
        errors.push(error.message)
        res.destroy()
      }
    })
    host.listen(0,'127.0.0.1')
    await once(host,'listening')
    await page.goto('http://127.0.0.1:'+host.address().port)
    await page.waitForFunction(() => typeof window.supported === 'boolean')
    const connection = await Promise.race([stream.promise, new Promise((_,reject) =>
      setTimeout(() => reject(Error('The HMR client did not connect')), 6000).unref())])
    for (const stop of stops) {
      write(`import {name} from 'timetable/${stop}'
        if (name === 'closed' && !window.reopen) throw Error('Trip cancelled')
        export const label: string = name`)
      const events = await dispatch([{event:'change',filePath:join(rootDir,'app/line.ts')}])
      assert.equal(events.length,1)
      const [event] = events
      assert.equal(event.type,'update')
      const changes = event.data['remix/assets@1:/assets'].updates
      assert.equal(changes.length,1)
      const [change] = changes
      assert.ok(JSON.stringify(change.importMap)?.includes('timetable/'+stop), JSON.stringify(change))
      updates.push([change.path,change.acceptedPath])
      connection.write('data: '+JSON.stringify({type:'browser:update',data:event.data})+'\n\n')
      if (stop === 'closed') {
        await page.waitForFunction(() => window.failures.length === 1)
        assert.deepEqual(await page.evaluate(() => window.results), ['start','quay'])
        // A first retry still fails. Once the same entry can evaluate again,
        // deliver its update before notifying the server event listeners.
        const {timestamp} = event.data['remix/assets@1:/assets']
        for (const revision of [1,2]) {
          if (revision === 2) await page.evaluate(() => { window.reopen = true })
          const retry = {type:'server:update',timestamp:timestamp+revision}
          connection.write('data: '+JSON.stringify(retry)+'\n\n')
          await page.waitForFunction(n => window.results.filter(x => x === 'server').length === n, revision)
        }
      } else {
        await page.waitForFunction(key => window.results.at(-1) === key, stop)
      }
    }
    const data = await page.evaluate(() => ({
      supported:window.supported, results:window.results, failures:window.failures,
      installed:[...document.querySelectorAll('script[type="importmap"]')].slice(1)
        .map(tag => ['quay','closed','manly'].filter(stop => tag.textContent.includes('timetable/'+stop))),
    }))
    // Even a removed script can have permanently installed its names.
    // A conflict should cause a single reload, without committing other
    // mappings in the same update or calling the acceptance handler.
    await page.evaluate(() => {
      const tag = document.createElement('script')
      tag.type = 'importmap'
      tag.textContent = JSON.stringify({imports:{next:'/first.js'}})
      document.head.append(tag)
      tag.remove()
      addEventListener('pagehide', () => {
        sessionStorage.beforeReload = JSON.stringify([
          window.results.length,
          [...document.scripts].some(script => script.textContent.includes('other.js')),
        ])
      })
    })
    const conflict = {type:'browser:update',data:{'remix/assets@1:/assets':{
      timestamp:Date.now()+100, updates:[{
        type:'js', path:updates[0][0], acceptedPath:updates[0][1],
        importMap:{imports:{other:'/other.js',next:'/second.js'}},
      }],
    }}}
    connection.write('data: '+JSON.stringify(conflict)+'\n\n')
    await page.waitForFunction(() => document.title === 'Restarted' || window.results?.length > 6)
    const reload = await page.evaluate(() => JSON.parse(sessionStorage.beforeReload ?? 'null'))
    return {...data, navigations, updates, errors, reload}
  } catch (error) {
    console.error(browser.browserType().name(), importer, errors)
    throw error
  } finally {
    await page.close()
    host.closeAllConnections()
    host.close()
    await server.close()
  }
}

test('HMR retries failed imports and reloads once on a conflicting map', async () => {
  const control = prepare(pinned, 'remix')
  const candidate = prepare(local, 'plasma')
  for (const engine of [chromium,firefox,webkit]) {
    const browser = await engine.launch()
    try {
      const expected = await visit(browser,pinned,control)
      assert.deepEqual(expected, {
        results:['start','quay','server','closed','server','manly'], navigations:2, reload:[6,false], errors:[],
        failures:[['[remix] HMR update failed','Trip cancelled'],
                  ['[remix] HMR recovery update failed','Trip cancelled']],
        installed:[['quay'],['closed'],['manly']], supported:engine !== firefox,
        updates:Array(3).fill(['/assets/app/main.ts','/assets/app/line.ts']),
      })
      assert.deepEqual(await visit(browser,local,candidate,true), expected)
      // The normal client reports the error directly. Its update and
      // recovery behaviour is independent of the diagnostic format.
      assert.deepEqual(await visit(browser,local,candidate), {
        ...expected, failures:[['Trip cancelled'],['Trip cancelled']],
      })
    } finally { await browser.close() }
  }
})
