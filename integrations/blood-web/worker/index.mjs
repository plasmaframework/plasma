import { createWorker } from '../js/blood-worker.js';
import handler from './handler.wasm';

const worker = createWorker(handler);

export default {
  async fetch(request, env, ctx) {
    // Blood Web buffers non-read bodies. This endpoint never needs to read them.
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
      });
    }

    const response = await worker.fetch(request, { ASSETS: env.ASSETS }, ctx);
    if (response.status >= 400) response.headers.set('Cache-Control', 'no-store');
    return request.method === 'HEAD' ? new Response(null, response) : response;
  },
};
