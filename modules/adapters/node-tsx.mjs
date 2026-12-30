// Explicit process-wide opt-in for application-owned Node development tools.
import {registerHooks} from 'node:module'
import {load} from './load-module.mjs'
process.setSourceMapsEnabled(true)
registerHooks({load})
