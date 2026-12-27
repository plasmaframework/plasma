import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

// The local preview needs no geolocation lookup or request metadata cache.
process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false';

export default defineConfig({
  publicDir: '../dist',
  plugins: [cloudflare({ inspectorPort: false })],
});
