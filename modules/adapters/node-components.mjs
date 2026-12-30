// Opt in before importing application modules. Use Plasma's runtime for
// file-backed components so the server has no Remix package dependency.
import {registerHooks} from 'node:module'
import {serverHooks} from './hmr-loaders.mjs'
registerHooks(serverHooks({importSource:'plasma',runtime:new URL('./hot-server.js',import.meta.url).href}))
