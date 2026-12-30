export type BrowserHmrChannelOptions = {
  pathname?: string
  publicUrl?: string
} & ({ mode?: 'server', host?: string, port?: number } | { mode: 'fetch' })

export interface BunHmrWatchOptions {
  /** Literal file names or immediate directories, relative to cwd or absolute. */
  ignore?: readonly string[]
  /** Plasma extension. Exclude paths by relative or absolute glob pattern. */
  ignoreGlobs?: readonly string[]
  poll?: boolean
  pollInterval?: number
}

export interface RunOptions {
  browserHmrChannel?: BrowserHmrChannelOptions | 'fetch' | 'server' | boolean
  watch?: BunHmrWatchOptions
  bunArgs?: readonly string[]
  entryArgs?: readonly string[]
  transforms?: readonly string[]
  cwd?: string
  env?: Record<string, string | undefined>
}

type Output = {code: string, map?: string | null} | void
export type HmrTransform = (source: string, context: {readonly moduleUrl: string}) => Output | Promise<Output>

type Route = (request: Request) => Response | null
export interface BunHmrRunner {
  readonly generation: number
  close(): Promise<void>
  ready(): Promise<void>
  fetch?: Route
}

export function run(entry: string, options: RunOptions & {
  browserHmrChannel: 'fetch' | (BrowserHmrChannelOptions & {mode:'fetch'})
}): BunHmrRunner & {fetch: Route}
export function run(entry: string, options?: RunOptions): BunHmrRunner

type Attempt = {generation: number, request: Request} &
  ({error: unknown, response?: never} | {response: Response, error?: never})
export interface HmrReadyFetchOptions {
  shouldRetry?: (attempt: Attempt) => boolean | Promise<boolean>
}
export function createHmrReadyFetch(
  runner: BunHmrRunner,
  handler: (request: Request) => Response | Promise<Response>,
  options?: HmrReadyFetchOptions
): (request: Request) => Promise<Response>

export {}
