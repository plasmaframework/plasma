import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'plasma-static',
    compatibilityDate: '2026-12-17',
    entrypoint: './index.mjs',
    env: { ASSETS: bindings.assets() },
    assets: { runWorkerFirst: true, notFoundHandling: 'none' },
    observability: { enabled: true, traces: { enabled: true } },
  },
});
