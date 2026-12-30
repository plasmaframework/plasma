import type { RemixTestConfig } from './test.js'
import type { BrowserContextOptions } from 'playwright'

export type { RemixTestConfig, RemixTestPool } from './test.js'

export const remixTestPools: readonly ['forks', 'threads']
export const plasmaTestPools: typeof remixTestPools

/** Structured runs resolve globs and setup modules from cwd. */
export interface RunRemixTestOptions extends RemixTestConfig {
  cwd?: string
  coverage?: boolean | (Exclude<RemixTestConfig['coverage'], boolean | undefined> & {
    /** Reuse this options object for cumulative TypeScript server hits in
     * retained-lcov.info. Thresholds always apply to the current run. */
    retain?: boolean
  })
}
/** Run with explicit options and the standard TypeScript discovery defaults. */
export function runRemixTest(options?: RunRemixTestOptions): Promise<number>

/** Direct Plasma runs also support configuration files and literal files or directories. */
export interface RunPlasmaTestOptions extends RunRemixTestOptions {
  config?: string
  paths?: string[]
  json?: boolean
  signal?: AbortSignal
  workerShutdownTimeoutMs?: number
  playwrightPageOptions?: BrowserContextOptions
}
export function runPlasmaTest(options?: RunPlasmaTestOptions): Promise<number>

export {}
