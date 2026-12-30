import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {test} from 'node:test'
import {createSession} from '../src/session.js'
import {createRedisSessionStorage as redis} from '../src/session-storage-redis.js'
import {createMemcacheSessionStorage as memcache} from '../src/session-storage-memcache.js'
import {createRedisSessionStorage as originalRedis} from 'remix/session-storage/redis'
import {createMemcacheSessionStorage as originalMemcache} from 'remix/session-storage/memcache'

async function lifecycle(make,options,atomic) {
  const records = new Map(), ops = []
  const client = {
    get(key) { assert.equal(this,client);ops.push(['get',key]);return records.get(key) ?? null },
    async set(key,value) { assert.equal(this,client);ops.push(['set',key,value]);records.set(key,value) },
    del(key) { assert.equal(this,client);ops.push(['del',key]);records.delete(key) },
    expire(key,ttl) { assert.equal(this,client);ops.push(['expire',key,ttl]) }
  }
  if (atomic) client.setEx = function(key,ttl,value) {
    assert.equal(this,client)
    ops.push(['setEx',key,ttl,value])
    records.set(key,value)
  }
  const store = make(client,options)
  assert.notEqual((await store.read('unknown')).id,'unknown')
  const initial = createSession('雪')
  initial.flash('notice','once')
  assert.equal(await store.save(initial),'雪')
  const first = await store.read('雪')
  assert.equal(first.get('notice'),'once')
  await store.save(first)
  const next = await store.read('雪')
  assert.equal(await store.save(next),null)
  next.destroy()
  assert.equal(await store.save(next),'')
  return ops
}

test('Redis dispatch, receivers, prefix and second rounding agree for atomic and split expiry',async()=>{
  for (const keyPrefix of [undefined,'','app:']) for (const ttl of [null,-3,0,1.9,35.7]) {
    for (const atomic of [false,true]) {
      const options = {ttl,keyPrefix}
      assert.deepEqual(await lifecycle(redis,options,atomic),await lifecycle(originalRedis,options,atomic))
    }
  }
})

test('Redis save errors surface and mutation cannot silently discard configured expiry',async()=>{
  for (const make of [redis,originalRedis]) {
    const saves = []
    const client = {set:(key,value)=>saves.push([key,value])}
    assert.throws(()=>make(client,{ttl:2}),/setEx/)
    client.expire = ()=>{throw Error('no expiry')}
    const storage = make(client,{ttl:2})
    const state = createSession('test')
    state.set('x',1)
    await assert.rejects(storage.save(state),/no expiry/)
    assert.equal(saves.length,1)
    delete client.expire
    await assert.rejects(storage.save(state),/setEx/)
    assert.equal(saves.length,1)
  }
  for (const ttl of [NaN,Infinity,-Infinity]) assert.throws(()=>redis({},{ttl}),/TTL/)
})

test('Memcache rejects bad endpoints, expiry and non-ASCII keys before a connection',()=>{
  for (const make of [memcache,originalMemcache]) {
    for (const server of ['','127.0.0.1:0','a@host','host/name','host:65536','host?q=1']) {
      assert.throws(()=>make(server),/Memcache/)
    }
    for (const ttlSeconds of [-1,0.1,Infinity,NaN]) assert.throws(()=>make('host',{ttlSeconds}),/ttlSeconds/)
    for (const keyPrefix of ['a b','📀','x'.repeat(187),'x\nget y']) assert.throws(()=>make('host',{keyPrefix}),/keyPrefix/)
    assert.doesNotThrow(()=>make('[::1]:11211',{keyPrefix:'a'.repeat(186)}))
  }
})

async function fixture(t,respond) {
  const listener = createServer(socket=>{
    socket.on('error',()=>{})
    let request = ''
    socket.setEncoding('utf8')
    socket.on('data',data=>{
      request += data
      if (request.endsWith('\r\n')) respond(request,socket)
    })
  })
  listener.listen(0,'127.0.0.1')
  await once(listener,'listening')
  t.after(()=>listener.close())
  return '127.0.0.1:'+listener.address().port
}

test('Memcache handles a fragmented status, multibyte values and a split trailer without premature completion',async t=>{
  const payload = JSON.stringify([{text:'🌏\r\nEND\r\n'.repeat(2048)},{}])
  const server = await fixture(t,(request,socket)=>{
    const key = request.trim().split(' ')[1]
    const bytes = Buffer.from('VALUE '+key+' 0 '+Buffer.byteLength(payload)+'\r\n'+payload+'\r\nEND\r\n')
    let start = 0
    function part() {
      const width = start < 96 ? 1 : 987
      socket.write(bytes.subarray(start,start+width))
      start += width
      if (start < bytes.length) setImmediate(part)
      else socket.end()
    }
    part()
  })
  for (const make of [originalMemcache,memcache]) {
    const state = await make(server).read('test')
    assert.equal(state.id,'test')
    assert.equal(state.get('text'),JSON.parse(payload)[0].text)
  }
})

test('Memcache rejects malformed keys, framing, truncated values and ill-formed JSON',async t=>{
  for (const response of ['VALUE wrong 0 1\r\nx\r\nEND\r\n','VALUE $ 0 7\r\nshort',
    'VALUE $ 0 2\r\n[]\r\nBAD\r\n','VALUE $ 0 1\r\n[\r\nEND\r\n','END\r\nextra','ERROR\r\n']) {
    const server = await fixture(t,(request,socket)=>socket.end(response.replace('$',request.trim().split(' ')[1])))
    for (const make of [originalMemcache,memcache]) await assert.rejects(make(server).read('private'))
  }
  for (const response of ['x'.repeat(1025),'VALUE $ 0 1099511627776\r\n']) {
    const server = await fixture(t,(request,socket)=>socket.write(response.replace('$',request.trim().split(' ')[1])))
    await assert.rejects(memcache(server).read('private'),/Invalid Memcache response/)
  }
})
