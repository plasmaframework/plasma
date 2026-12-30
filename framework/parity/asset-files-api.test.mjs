import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import * as pin from 'remix/assets'
import * as config from './node_modules/@remix-run/assets/dist/lib/files/config.js'
import * as local from '../src/asset-files.js'

async function fixture(t) {
  const dir = await fs.mkdtempDisposable(join(tmpdir(), 'plasma-asset-files-'))
  t.after(() => dir.remove())
  return fs.realpath(dir.path)
}

const file = (value = 'sky') => new File([value], '雨\n.txt', {type:'text/plain', lastModified:123})
async function value(item) {
  return item && [item.name, item.type, item.lastModified, [...new Uint8Array(await item.arrayBuffer())]]
}
async function failed(action) {
  try { await action() }
  catch (error) { return [error.name, error.code, error.message, error.cause?.message] }
  assert.fail('Expected an error')
}
async function stored(dir, suffix) {
  const names = await fs.readdir(dir, {recursive:true})
  return names.filter(name => name.endsWith(suffix)).map(name => join(dir, name))
}

test('factories validate all budgets synchronously and retain transform identity', () => {
  const transform = Object.freeze({param:'optional',transform:bytes => bytes})
  for (const api of [pin, local]) {
    assert.equal(api.createFsFileCache.length, 0)
    assert.equal(api.defineFileTransform.length, 1)
    assert.equal(api.defineFileTransform(transform), transform)
    for (const key of ['maxEntries', 'maxTotalSize', 'maxFileSize']) {
      for (const value of [0, -1, 1.5, NaN, Infinity, 2 ** 53, '2']) {
        assert.throws(() => api.createFsFileCache({[key]:value}), {
          name:'TypeError', message:key + ' must be a positive safe integer'
        })
      }
    }
  }
})

test('persistent entries exchange opaque Unicode and binary files in both directions', async t => {
  const directory = join(await fixture(t), 'cache')
  const key = '../folder/\0☕'
  const first = local.createFsFileCache({directory})
  await assert.rejects(fs.stat(directory), {code:'ENOENT'})
  const binary = file(Uint8Array.of(0, 1, 128, 255))
  assert.equal(await first.put(key, binary), undefined)
  const next = pin.createFsFileCache({directory})
  assert.deepEqual(await value(await next.get(key)), await value(binary))
  await next.put('', file(''))
  assert.deepEqual(await value(await local.createFsFileCache({directory}).get('')), await value(file('')))
})

test('LRU, restart, exact envelope budgets and refused replacements agree', async t => {
  const root = await fixture(t)
  async function capture(api, directory) {
    const open = options => api.createFsFileCache({directory, ...options})
    let cache = open({maxEntries:2})
    const result = []
    async function probe() {
      for (const key of ['a','b','c']) result.push(await (await cache.get(key))?.text())
    }
    await cache.put('a', file('red'))
    const {size} = await fs.stat((await stored(directory,'.dat'))[0])
    await cache.put('b', file('ink'))
    await cache.get('a')
    await cache.put('c', file('tea'))
    await probe()
    cache = open({maxTotalSize:2 * size, maxFileSize:size})
    await cache.put('a', file('over'))
    await probe()
    await cache.put('b', file('hay'))
    await probe()
    // Rebuild from write timestamps independently of the filesystem clock.
    const sidecars = await stored(directory, '.meta.json')
    for (const path of sidecars) {
      const meta = JSON.parse(await fs.readFile(path))
      meta.lastModified = (await fs.readFile(path.slice(0, -10) + '.dat', 'utf8')).endsWith('tea') ? 1 : 2
      await fs.writeFile(path, JSON.stringify(meta))
    }
    await cache.get('c')
    cache = open({maxEntries:1})
    await probe()
    cache = open({maxFileSize:size - 1})
    await probe()
    return result
  }
  const expected = await capture(pin, join(root,'reference'))
  assert.deepEqual(expected.filter(Boolean), ['red','tea','red','tea','hay','tea','hay'])
  assert.deepEqual(await capture(local, join(root,'local')), expected)
})

test('a changed body, missing data, invalid sidecar or interrupted write cannot produce a hit', async t => {
  const root = await fixture(t)
  for (const [name, api] of [['pin',pin],['local',local]]) {
    const directory = join(root, name)
    const open = () => api.createFsFileCache({directory})
    let cache = open()
    for (const mode of ['tamper', 'missing', 'metadata', 'pending']) {
      await cache.put('key', file())
      const [body] = await stored(directory,'.dat')
      if (mode === 'tamper') {
        const data = await fs.readFile(body)
        data[data.length - 1] ^= 1
        await fs.writeFile(body, data)
      } else if (mode === 'missing') {
        await fs.unlink(body)
      } else {
        if (mode === 'metadata') await fs.writeFile((await stored(directory,'.meta.json'))[0], '{')
        else await fs.writeFile(join(directory,'pending'),'')
        cache = open()
      }
      assert.equal(await cache.get('key'), null, mode)
      assert.deepEqual(await stored(directory,'.dat'), [])
    }
    await cache.put('key', file())
    const [old] = await stored(directory,'.dat')
    await fs.rm(resolve(old, '..'), {recursive:true})
    await fs.writeFile(resolve(old, '..'), 'block shard creation')
    await assert.rejects(cache.put('key', file('retry')))
    assert.equal(await cache.get('key'), null)
    await cache.put('key', file('recovered'))
    assert.equal(await (await cache.get('key')).text(), 'recovered')
  }
})

test('a producer may read its previous value and fail before any cache mutation', async t => {
  const root = await fixture(t)
  for (const [name, api] of [['pin',pin],['local',local]]) {
    const cache = api.createFsFileCache({directory:join(root,name)})
    await cache.put('k', file())
    await assert.rejects(cache.put('k', {size:1,name:'late',type:'',lastModified:1,async arrayBuffer() {
      assert.equal(await (await cache.get('k')).text(), 'sky')
      throw Error('producer failed')
    }}), /producer failed/)
    assert.equal(await (await cache.get('k')).text(), 'sky')
  }
})

test('native path and key guards prevent aliasing and linked cache writes', async t => {
  const root = await fixture(t)
  const unsafe = pin.createFsFileCache({directory:join(root,'pin')})
  await unsafe.put('\ufffd', file())
  assert.equal(await (await unsafe.get('\ud800')).text(), 'sky')
  const directory = join(root,'local')
  const cache = local.createFsFileCache({directory})
  await assert.rejects(cache.put('\ud800', file()), /Unicode cache key/)
  await assert.rejects(cache.get('\ud800'), /Unicode cache key/)
  await fs.mkdir(directory)
  await fs.mkdir(join(root,'separate'))
  await fs.symlink(join(root,'separate'), join(directory,'files'), 'junction')
  await assert.rejects(cache.put('a', file()), /cache files directory/)
  assert.deepEqual(await fs.readdir(join(root,'separate')), [])
  await fs.unlink(join(directory,'files'))
  await fs.writeFile(join(root,'sentinel'), 'preserved')
  await fs.link(join(root,'sentinel'), join(directory,'pending'))
  await assert.rejects(cache.put('a', file()), /cache marker/)
  assert.equal(await fs.readFile(join(root,'sentinel'),'utf8'), 'preserved')
})

test('normalisation and both directions of tuple encoding validate modes, extensions and limits', async () => {
  const plain = local.defineFileTransform({transform:bytes => bytes})
  const input = {extensions:[' .TXT ','.txt'], transforms:{
    plain, add:{...plain,param:true}, opt:{...plain,param:'optional',extensions:['.PNG',' .png ']}
  }, globalTransforms:[plain.transform, {name:'final',...plain}], maxRequestTransforms:3}
  const resolved = local.normalizeFilesOptions(input)
  assert.deepEqual(resolved, config.normalizeFilesOptions(input))
  for (const invalid of [undefined, {extensions:[]}, input]) {
    assert.deepEqual(local.normalizeFilesOptions(invalid), config.normalizeFilesOptions(invalid))
  }
  for (const bad of [{extensions:'bad'}, {extensions:['.ts']}, {extensions:['png']}, {extensions:[3]},
    {transforms:[]}, {transforms:{'!':plain}}, {transforms:{x:{}}}, {transforms:{x:{...plain,param:false}}},
    {globalTransforms:{}}, {globalTransforms:[42]}, {globalTransforms:[{name:5}]},
    {globalTransforms:[{...plain,extensions:[]}]}, {globalTransforms:[{...plain,extensions:42}]},
    {maxRequestTransforms:0}, {cache:null}, {cacheKey:1}, {cacheKey:''}]) {
    const check = api => failed(() => api.normalizeFilesOptions({...input,...bad}))
    assert.deepEqual(await check(local), await check(config))
  }
  const rules = resolved.transforms
  const valid = [['plain'], ['add',''], ['opt','📁:2']]
  const query = local.serializeAssetTransformInvocations(valid,rules,3)
  assert.deepEqual(query, config.serializeAssetTransformInvocations(valid,rules,3))
  assert.deepEqual(local.parseAssetTransformInvocations(query,rules), config.parseAssetTransformInvocations(query,rules))
  for (const item of [null, [], ['a','b','c'], '', 'bad?', 'missing', 'add', ['plain',1], ['plain','bad']]) {
    const check = api => failed(() => api.serializeAssetTransformInvocations([item],rules))
    assert.deepEqual(await check(local), await check(config))
  }
  for (const bad of [['plain:'], ['add'], ['!'], ['missing'], ['opt','opt','opt','opt']]) {
    const check = api => failed(() => api.parseAssetTransformInvocations(bad,rules,3))
    assert.deepEqual(await check(local), await check(config))
  }
})

test('individual bridge callbacks agree with public fingerprinted execution and failures', async t => {
  const rootDir = await fixture(t)
  await fs.mkdir(join(rootDir,'app'))
  const path = join(rootDir, 'app', 'card.txt')
  await fs.writeFile(path, 'sky')
  const events = []
  const files = {extensions:['.txt'], transforms:{
    add:{param:true, async transform(bytes, ctx) {
      events.push([bytes.constructor.name, ctx])
      return {content:new TextDecoder().decode(bytes) + ctx.param,extension:' .JSON '}
    }},
    wrong:{extensions:['.png'],transform:assert.fail},
    missing:{transform:() => null}, bad:{transform:() => ({content:'x',extension:4})},
    invalid:{transform:() => ({content:'x',extension:'a/b'})}, empty:{transform:() => ({})},
    broken:{async transform(){ throw Error('callback fault') }}
  }, globalTransforms:[
    {extensions:['.txt'],transform:assert.fail},
    (bytes, ctx) => { events.push([bytes.constructor.name, ctx]); return null },
    {name:'quote', extensions:['.json'],transform:bytes => Buffer.from(JSON.stringify(new TextDecoder().decode(bytes)))}
  ]}
  const server = pin.createAssetServer({rootDir,allowFiles:['app/card.txt'],basePath:'/assets',watch:false,fingerprint:true,files})
  t.after(() => server.close())
  const href = await server.getHref(path, {transform:[['add','!']]})
  const trace = events.splice(0)
  const options = local.normalizeFilesOptions(files)
  const initial = {path,bytes:new TextEncoder().encode('sky'),extension:'.txt'}
  const first = await local.applyFileTransform(options, 'add', {...initial,param:'!'})
  const next = {path,bytes:first.body,extension:first.extension}
  assert.equal(await local.applyFileTransform(options, 0, next), null)
  assert.equal(await local.applyFileTransform(options, 1, next), null)
  const last = await local.applyFileTransform(options, 2, next)
  assert.deepEqual(events, trace)
  const response = await server.fetch(new Request('https://example.test' + href))
  assert.equal(response.status, 200)
  assert.equal(new TextDecoder().decode(last.body), await response.text())
  for (const name of ['wrong','missing','bad','invalid','empty','broken']) {
    assert.deepEqual(await failed(() => local.applyFileTransform(options, name, initial)),
      await failed(() => server.getHref(path,{transform:[name]})))
  }
})

test('strict callback, tuple, cache and synchronous loader roles match the locked declarations', () => {
  const files = new Map()
  for (const reference of [true,false]) {
    const path = resolve(import.meta.dirname, reference ? 'upstream.mts' : 'check.mts').replaceAll('\\','/')
    const api = reference ? 'remix/assets' : '../src/asset-files.js'
    const roles = reference ? './node_modules/@remix-run/assets/dist/lib/files/config.js' : api
    files.set(path, [
      'import {createFsFileCache,defineFileTransform,type FileCache,type FsFileCacheOptions,type ModuleLoader} from "' + api + '"',
      'import type {AssetServerFilesOptions,AssetTransformInvocation} from "' + roles + '"',
      'const opts:FsFileCacheOptions={directory:"cache",maxEntries:1,maxTotalSize:1000,maxFileSize:500}',
      'const cache:FileCache=createFsFileCache(opts)',
      'const custom:FileCache={get:k=>null, put:async(k,f)=>f}',
      'const a=defineFileTransform({transform(bytes,ctx){const p:undefined=ctx.param; return bytes}})',
      'const b=defineFileTransform<"s"|"m">({param:true,async transform(bytes,ctx){const p:string=ctx.param; return {content:p,extension:ctx.extension}}})',
      'const c=defineFileTransform<"x">({param:"optional",transform(bytes,ctx){const p:string|undefined=ctx.param; return p ?? ctx.filePath}})',
      'const transforms={a,b,c}',
      'const settings:AssetServerFilesOptions<typeof transforms>={extensions:[".txt"], cache, transforms,globalTransforms:[async()=>null]}',
      'type Step=AssetTransformInvocation<typeof transforms>',
      'const chain:Step[]=["a",["a"],["b","m"],"c",["c"],["c","x"]]',
      'const load:ModuleLoader=(url,ctx,next)=>ctx.moduleUrl?next(url,{conditions:ctx.conditions}):{format:"module",source:new Uint16Array(3),shortCircuit:true}',
      '// @ts-expect-error Required parameters cannot be omitted',
      'const absent:Step="b"',
      '// @ts-expect-error Only declared arguments may be used',
      'const invalid:Step=["b","l"]',
      '// @ts-expect-error A parameterless transform rejects values',
      'const extra:Step=["a","x"]',
      '// @ts-expect-error A request transform cannot skip itself',
      'defineFileTransform({transform(){return null}})',
      '// @ts-expect-error A loader is synchronous',
      'const asyncLoader:ModuleLoader=async()=>({format:"module"})',
      '// @ts-expect-error Cache entries need a filename and modification time',
      'cache.put("a",new Blob())'
    ].join('\n'))
  }
  const options = {noEmit:true,strict:true,types:['node'],typeRoots:[resolve(import.meta.dirname,'node_modules/@types')],
    module:ts.ModuleKind.NodeNext,target:ts.ScriptTarget.ESNext,lib:['lib.esnext.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts']}
  const host = ts.createCompilerHost(options)
  const {readFile,fileExists} = host
  host.readFile = path => files.get(path) ?? readFile(path)
  host.fileExists = path => files.has(path) || fileExists(path)
  const program = ts.createProgram([...files.keys()],options,host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d => ts.formatDiagnostic(d,host)),[])
})
