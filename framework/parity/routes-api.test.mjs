import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as reference from 'remix/routes'
import * as referenceRouter from 'remix/router'
import {RoutePattern as ReferencePattern} from 'remix/route-pattern'
import * as local from '../src/package-routes.js'
import * as localRouter from '../src/package-router.js'
import {RoutePattern, ParseError} from '../src/route-pattern.js'
import {CreateHrefError} from '../src/route-href.js'

const aliases = {
  get:'createGetRoute', head:'createHeadRoute', post:'createPostRoute', put:'createPutRoute',
  patch:'createPatchRoute', del:'createDeleteRoute', options:'createOptionsRoute',
  form:'createFormRoutes', resource:'createResourceRoutes', resources:'createResourcesRoutes',
  route:'createRoutes'
}

function outcome(run) {
  try {
    return {value:run()}
  } catch (error) {
    return {name:error.name, message:error.message, properties:JSON.parse(JSON.stringify(error))}
  }
}

const params = {account:'acme', id:42, album:'a/b.c', part:'文', path:'a/b c'}
const hrefOptions = {baseURL:'https://acme.example.test/home/', searchParams:{flag:true, tag:['a','b']}}

function snapshot(api, Pattern, item) {
  if (item instanceof api.Route) {
    assert.ok(item.pattern instanceof Pattern)
    return {
      keys:Object.keys(item), method:item.method, source:String(item.pattern), parts:item.pattern.toJSON(),
      plain:outcome(() => item.href()), linked:outcome(() => item.href(params, hrefOptions))
    }
  }
  return Object.keys(item).map(name => [name, snapshot(api, Pattern, item[name])])
}

function compare(build) {
  const run = (api, Pattern) => {
    const result = outcome(() => build(api, Pattern))
    if ('value' in result) result.value = snapshot(api, Pattern, result.value)
    return result
  }
  const expected = run(reference, ReferencePattern)
  assert.deepEqual(run(local, RoutePattern), expected)
  return expected
}

test('runtime names, aliases, methods and pattern identities match the pinned public modules', () => {
  assert.deepEqual(Object.keys(local), Object.keys(reference))
  assert.equal(local.RequestMethods, localRouter.RequestMethods)
  assert.equal(reference.RequestMethods, referenceRouter.RequestMethods)
  for (const key of ['RequestMethods','RequestBodyMethods']) assert.deepEqual(local[key], reference[key])
  for (const key of Object.keys(reference)) {
    if (typeof reference[key] !== 'function') continue
    assert.equal(local[key].length, reference[key].length, key)
    assert.equal(local[key].name, reference[key].name, key)
  }
  for (const [key, name] of Object.entries(aliases)) {
    assert.equal(local[key], local[name])
    assert.equal(reference[key], reference[name])
  }
  assert.equal(local.Route.prototype.href.length, reference.Route.prototype.href.length)
  for (const method of reference.RequestMethods) {
    const key = method === 'DELETE' ? 'del' : method.toLowerCase()
    const parsed = RoutePattern.parse('/albums/:album')
    const leaf = local[key](parsed)
    assert.equal(leaf.pattern, parsed)
    assert.equal(leaf.method, method)
    compare((api, Pattern) => api[key](Pattern.parse('/albums/:album')))
    compare(api => api[key]('/albums/:album'))
  }
  for (const method of ['ANY','PROPFIND','post',null,undefined,0]) {
    compare(api => new api.Route(method, '/files/*path?flag'))
  }
})

test('nested maps join origin, optional and search constraints without adding name segments', () => {
  const result = compare((api, Pattern) => {
    const base = Pattern.parse('https://:account.example.test/library(/)?tag=a&lang=en')
    const item = api.get('/item/:album?tag=c')
    const records = api.route(base, {
      index:'/', item, parsed:Pattern.parse('(/:part)/new'), bare:{pattern:'/all'},
      custom:{method:'COPY',pattern:Pattern.parse('/copy/:id')},
      missing:{method:null,pattern:'/fallback'}, nested:{
        downloads:api.route('/files', {archive:api.head('/*path')}),
        external:'http://images.example.test:8080/thumb/:id',
        albums:api.resources('/albums', {only:['show','update'], param:'album'})
      }
    })
    assert.notEqual(records.item, item)
    assert.notEqual(records.item.pattern, item.pattern)
    assert.equal(item.pattern.source, '/item/:album?tag=c')
    return records
  })
  assert.ok(result.value)
  compare((api, Pattern) => api.route({
    first:Pattern.parse('/foo'), again:{method:'',pattern:'/'}, named:{constructor:'/',toString:'/text'},
    empty:null, absent:undefined, numeric:0, array:['/first', api.put('/second')]
  }))
  for (const value of [null, undefined, '/empty', {}, false]) compare(api => api.route(value))
})

test('forms and resource actions preserve ordering, aliases, filtering and duplicate names', () => {
  for (const key of ['resource','resources']) {
    for (const options of [
      undefined, null, {only:[]}, {exclude:[]}, {param:'album'},
      {only:['edit','index','new','edit','unknown'], names:{index:'all',edit:'change'}},
      {exclude:['show','update','destroy'],names:{create:'submit',new:'compose'}},
      {names:{show:'edit',edit:'edit',destroy:'edit'}},
      {names:{show:'',new:'new page',update:0,create:'constructor'}},
      {param:'part/id',only:['edit','update']}, {only:'show'}, {param:'',only:['new']}
    ]) {
      const output = compare((api, Pattern) => api[key](Pattern.parse('/a/?tag=a'), options))
      assert.ok(output.value)
    }
    compare(api => api[key]('/'))
  }
  for (const options of [
    undefined, {formMethod:'DELETE'}, {names:{index:'show',action:'submit'},formMethod:'PATCH'},
    {names:{index:'same',action:'same'}}, {formMethod:'custom'}, {formMethod:null}
  ]) compare(api => api.form('/users/:id/', options))
})

test('declaration getters run in order and errors preserve the original reason', () => {
  function trace(api) {
    const reads = []
    const defs = {
      get first() {
        reads.push('first')
        return {
          get pattern() { reads.push('pattern'); return '/first' },
          get method() { reads.push('method'); return 'PATCH' }
        }
      },
      get second() { reads.push('second'); return '/second' }
    }
    api.route(defs)
    const keys = ['index','new','show','create','edit','update','destroy']
    const labels = Object.fromEntries(keys.map(key => [key, key]))
    api.resources('/users', {
      get only() { reads.push('only'); return ['new'] },
      get exclude() { reads.push('exclude') },
      get param() { reads.push('param'); return 'id' },
      names:new Proxy(labels, {get(target, k) { reads.push(k); return target[k] }})
    })
    return reads
  }
  assert.deepEqual(trace(local), trace(reference))
  const changed = compare(api => {
    let reads = 0
    return api.resource('/settings', {get only() { return ++reads <= 2 ? ['show'] : null }})
  })
  assert.equal(changed.name, 'TypeError')
  const failure = new Error('descriptor')
  for (const api of [local, reference]) {
    assert.throws(() => api.route({get broken(){throw failure}}), error => error === failure)
    const cycle = {}
    cycle.child = cycle
    assert.throws(() => api.route(cycle), RangeError)
  }
})

test('invalid inputs, conflicting options and href failures retain public diagnostics', () => {
  for (const generate of [
    api => api.route('bad(',{}), api => api.get('/:'),
    api => api.route({nested:{bad:'ftp://invalid.example/path'}}),
    api => api.route({bad:{pattern:null}}), api => api.route({bad:{pattern:5}}),
    api => api.resource('/x',{only:[],exclude:[]}),
    api => api.resources('bad(',{only:['new'],exclude:['edit']}),
    api => api.resources('/x',{param:''}), api => api.resource('/x',{only:{}}),
    api => api.resources('/x',{exclude:{}}), api => api.form('/broken()')
  ]) assert.ok(compare(generate).name)
  assert.throws(() => local.get('/:'), ParseError)
  for (const [path, values, options] of [
    ['/:missing',{}], ['/*',{}], ['/:id',{id:'..'}], ['/*path',{path:'x/../y'}],
    ['https://:account.example.test/',{account:'bad.name'}], ['/x',{}, {baseURL:'invalid'}],
    [undefined], [null], [123]
  ]) {
    const call = api => outcome(() => api.get(path).href(values, options))
    assert.ok(call(reference).name)
    assert.deepEqual(call(local), call(reference))
  }
  const entry = local.get('/:id')
  assert.throws(() => entry.href(), error => error instanceof CreateHrefError && error.details.pattern === entry.pattern)
})

test('own route keys prevent inherited methods, prototype assignment and stale getters', () => {
  const defs = Object.create({inherited:'/private'})
  defs.visible = '/home'
  assert.deepEqual(Object.keys(reference.route(defs)), ['visible','inherited'])
  assert.deepEqual(Object.keys(local.route(defs)), ['visible'])
  const inherited = Object.assign(Object.create({method:'DELETE'}), {pattern:'/restricted'})
  assert.equal(reference.route({inherited}).inherited.method, 'DELETE')
  assert.throws(() => local.route({inherited}), /own properties/)
  const named = {['__proto__']:'/safe'}
  assert.ok(Object.getPrototypeOf(reference.route(named)) instanceof reference.Route)
  for (const result of [
    local.route(named), local.resources('/docs',{only:['show'],names:{show:'__proto__'}}),
    local.form('/login',{names:{action:'__proto__'}})
  ]) {
    assert.equal(Object.getPrototypeOf(result), Object.prototype)
    assert.equal(Object.hasOwn(result, '__proto__'), true)
    assert.ok(result.__proto__ instanceof local.Route)
  }
  const live = Object.create({late:'/hidden'})
  Object.defineProperty(live,'early',{enumerable:true,get(){delete this.late; return '/first'}})
  live.late = '/second'
  assert.deepEqual(Object.keys(local.route(live)), ['early'])
})

test('mounted resource and form maps dispatch through their matching Fetch router', async () => {
  async function exercise(api, host) {
    const routes = api.route('/teams/:account', {
      albums:api.resources('/albums',{only:['show','update'],param:'album'}),
      login:api.form('/login'), ping:api.head('/health')
    })
    const router = host.createRouter()
    function reply(name) {
      return ctx => new Response(JSON.stringify([name, ctx.method, ctx.params]), {headers:{'x-action':name}})
    }
    router.map(routes.albums,{actions:{show:reply('show'),update:reply('update')}})
    router.map(routes.login,{actions:{index:reply('index'),action:reply('action')}})
    router.map(routes.ping,reply('ping'))
    const results = []
    for (const [leaf,method] of [
      [routes.albums.show,'GET'], [routes.albums.show,'HEAD'], [routes.albums.update,'PUT'],
      [routes.albums.update,'POST'], [routes.login.index,'GET'], [routes.login.action,'POST'],
      [routes.ping,'HEAD']
    ]) {
      const target = new URL(leaf.href(params),'https://app.test')
      const response = await router.fetch(target,{method})
      results.push([target.href, response.status, response.headers.get('allow'),
        response.headers.get('x-action'), await response.text()])
    }
    return results
  }
  const expected = await exercise(reference, referenceRouter)
  assert.deepEqual(expected.map(item => item[1]), [200,200,200,405,200,200,200])
  assert.deepEqual(await exercise(local, localRouter), expected)
})
