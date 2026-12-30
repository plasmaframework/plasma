import type {RoutePattern} from './route-pattern.js'
import type {RouteParams} from './route-scanner.js'

export type MatchParams<S extends string> = RouteParams<S> extends infer Fields ?
  Fields extends object ? { [K in Exclude<keyof Fields, '*'>]: Fields[K] } : never : never
export type MatchParamMeta = {
  type: ':' | '*'
  name: string
  value: string
  begin: number
  end: number
}
export type Match<S extends string = string, Data = unknown> = {
  url: URL
  pattern: RoutePattern<S>
  data: Data
  params: MatchParams<S>
  paramsMeta: {hostname: readonly MatchParamMeta[], pathname: readonly MatchParamMeta[]}
}
export interface MatchOptions { baseURL?: string | URL }
export interface MatcherOptions { ignoreCase?: boolean, limits?: Partial<MatcherLimits> }
export interface MatcherLimits {
  maxPatternSize: number
  maxMatcherSize: number
  maxMatchWork: number
}
export interface MatcherResourceErrorDetails {
  limit: keyof MatcherLimits
  actual: number
  maximum: number
}
export class MatcherResourceError extends Error {
  constructor(details: MatcherResourceErrorDetails)
  details: MatcherResourceErrorDetails
}

export type Matcher<S extends string = string> = {
  match(url: string | URL, options?: MatchOptions): Match<S, undefined> | null
}
export type MultiMatcher<Data = unknown> = {
  readonly ignoreCase: boolean
  add(pattern: RoutePattern | string, data: Data): void
  match(url: string | URL, options?: MatchOptions): Match<string, Data> | null
  matchAll(url: string | URL, options?: MatchOptions): Match<string, Data>[]
}
export function createMatcher<S extends string>(
  pattern: S | RoutePattern<S>, options?: MatcherOptions
): Matcher<S>
export function createMultiMatcher<Data = unknown>(options?: MatcherOptions): MultiMatcher<Data>

export {}
