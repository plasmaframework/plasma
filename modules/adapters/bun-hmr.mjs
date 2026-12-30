// Bun's plugin API and process launcher are different from Node's hooks.
// Keep the event stream, lifecycle, watch queue and fetch retry policy shared.
import { spawn } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHmrReadyFetch as readyFetch, run as supervise } from './node-hmr.mjs'

// Share the retry policy while preserving the Bun entry's function identity.
export function createHmrReadyFetch(runner, fetch, options = {}) {
  return readyFetch(runner, fetch, options)
}

function worker(entry, cwd, options, endpoint) {
  const boot = fileURLToPath(new URL('./bun-boot.mjs', import.meta.url))
  const config = JSON.stringify({entry, endpoint, transforms: options.transforms})
  return spawn(process.execPath, [
    ...options.bunArgs, '--conditions=bun-hmr', '--no-install',
    boot, config, ...options.entryArgs
  ], {
    cwd, stdio: ['inherit','inherit','inherit','ipc'],
    env: {...options.env, REMIX_BUN_HMR:'1', PLASMA_HMR_CHILD:'1'}
  })
}

export function run(entry, options = {}) {
  if (!process.versions.bun) throw Error('bun-hmr must be run with Bun')
  // Validate the exact argument list used for the initial child and restarts.
  const bunArgs = [...(options.bunArgs ?? [])]
  if (bunArgs.some(arg => arg === '--hot' || arg === '--watch')) {
    throw Error('bun-hmr manages reloads. Remove --hot and --watch from bunArgs.')
  }
  const {poll,pollInterval,ignore,ignoreGlobs} = options.watch ?? {}
  const watch = {
    poll: poll ?? ['darwin','win32'].includes(process.platform),
    pollInterval, ignore, ignoreGlobs
  }
  const cwd = realpathSync(options.cwd ?? process.cwd())
  return supervise(entry, {
    watch, cwd, bunArgs,
    browserHmrChannel:options.browserHmrChannel,
    entryArgs:[...(options.entryArgs ?? [])],
    env:options.env ?? process.env,
    transforms:Array.from(options.transforms ?? [], spec => {
      if (spec.startsWith('file:')) return spec
      return isAbsolute(spec) || /^\.\.?(?:[/\\]|$)/.test(spec)
        ? pathToFileURL(resolve(cwd,spec)).href : spec
    })
  }, worker)
}
