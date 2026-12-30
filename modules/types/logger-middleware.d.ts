import type { Middleware } from './package-router.js'

export interface LoggerFunction {
  (message: string): void
}
export declare const Logger: { defaultValue?: LoggerFunction }
export interface LoggerOptions {
  /** Defaults to [%date] %method %path %status %contentLength. */
  format?: string
  /** Receives a single formatted message. Defaults to console.log. */
  log?: LoggerFunction
  colors?: boolean
}

/** Install the request logger and log the downstream response. */
export declare function logger(options?: LoggerOptions): Middleware<{
  key: typeof Logger
  value: LoggerFunction
  property: 'logger'
}>

export {}
