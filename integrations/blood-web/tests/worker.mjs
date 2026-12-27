// Run with Node 24 against the prepared workspace and the actual Folio export.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const workspace = resolve(process.argv[2] ?? '.');
const dist = join(workspace, 'dist');
const file = (name) => pathToFileURL(join(workspace, 'worker', name)).href;

// Workers imports .wasm as a compiled module. Give just this import the same
// semantics under Node, leaving the entry point and Blood Web host intact.
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url !== file('handler.wasm')) return nextLoad(url, context);
    return {
      format: 'module',
      shortCircuit: true,
      source: `import { readFileSync } from 'node:fs';
        const mod = new WebAssembly.Module(readFileSync(new URL(import.meta.url)));
        if (WebAssembly.Module.imports(mod).length) throw Error('unexpected Worker imports');
        export default mod;`,
    };
  },
});
const { default: worker } = await import(file('index.mjs'));
hooks.deregister();

const manifest = JSON.parse(readFileSync(join(dist, 'build-manifest.json'), 'utf8'));
const pages = new Map(manifest.pages.map(({ route, file }) => [route, file]));
assert.deepEqual([...pages.keys()], ['/', '/folio/']);
const assets = Object.values(manifest.assets);
assert(assets.includes(manifest.runtime) && assets.includes(manifest.assets['components.wasm']));
assert(WebAssembly.validate(readFileSync(join(dist, manifest.assets['components.wasm'].slice(1)))));
const files = new Map([...pages, ...[...assets, '/robots.txt', '/sitemap.xml'].map(path => [path, path.slice(1)])]);
const calls = [];
const ASSETS = {
  fetch(request) {
    const path = new URL(request.url).pathname;
    calls.push(path);
    if (path === '/folio') return Response.redirect('https://plasma.test/folio/', 307);
    if (!files.has(path)) return new Response(null, { status: 404 });
    if (request.headers.get('If-None-Match') === '"same"') return new Response(null, { status: 304 });
    const headers = new Headers({ ETag: '"same"' });
    if (path.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm');
    if (assets.includes(path)) headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    const bytes = readFileSync(join(dist, files.get(path)));
    return new Response(request.method === 'HEAD' ? null : bytes, { headers });
  },
};
const request = (path, init) => new Request('https://plasma.test' + path, init);

async function check(get) {
  await Promise.all([...files].map(async ([path, relative]) => {
    const res = await get(path + '?v=preview');
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(res.headers.get('Content-Security-Policy'), /'wasm-unsafe-eval'/);
    assert.match(res.headers.get('Cache-Control'), assets.includes(path) ? /immutable/ : /must-revalidate/);
    if (path.endsWith('.wasm')) assert.equal(res.headers.get('Content-Type'), 'application/wasm');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(join(dist, relative)), path);
  }));

  const head = await get('/folio/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert(head.headers.has('ETag'));
  assert.equal(head.body, null);
  assert.equal((await get('/folio/', { headers: { 'If-None-Match': head.headers.get('ETag') } })).status, 304);
  const redirect = await get('/folio');
  assert.equal(redirect.status, 307);
  assert.equal(new URL(redirect.headers.get('Location'), 'https://plasma.test').pathname, '/folio/');
  assert.equal((await get('/assets/missing.0123456789ab.js')).status, 404);

  // No rejected request may hit the binding, even when the named file exists.
  calls.length = 0;
  for (const path of [
    '/api/pages', '/read/notes', '/login', '/history', '/folio/private', '/_headers',
    '/build-manifest.json', '/worker/handler.wasm', '/assets/notes.sqlite',
    '/assets/%2f.0123456789ab.js', '/assets/file.0123456789ab.js/map', '/assets/unhashed.js',
  ]) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  }
  const hidden = await get('/api/pages', { method: 'HEAD' });
  assert.equal(hidden.status, 404);
  assert.equal(hidden.body, null);
  assert.equal((await get('/folio/', { method: 'POST' })).status, 405);
}

await check((path, init) => worker.fetch(request(path, init), { ASSETS }));
assert.equal((await worker.fetch(request('/'), {})).status, 404);
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
  const req = request('/folio/', { method, body: 'unread' });
  req.clone = () => assert.fail('unexpected upload read');
  const res = await worker.fetch(req, { ASSETS });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('Allow'), 'GET, HEAD');
  assert.equal(req.bodyUsed, false);
}
assert.deepEqual(calls, []);
console.log('Worker passed for ' + files.size + ' static files, HEAD, 304, redirect, missing and refused requests');

if (process.argv.includes('--preview')) {
  // Vite's Cloudflare plugin serves the packaged build in workerd on loopback.
  const workerDir = join(workspace, 'worker');
  const require = createRequire(file('package.json'));
  const { preview } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await preview({ root: workerDir, preview: { host: '127.0.0.1', port: 0 } });
  try {
    const base = server.resolvedUrls.local[0];
    await check((path, init) => fetch(new URL(path, base), { redirect: 'manual', ...init }));
    console.log('Cloudflare preview passed the same HTTP checks');
  } finally {
    await server.close();
  }
}
