import type {RoutePattern} from './route-pattern.js'
import type {Parts, RouteParams} from './route-scanner.js'

type Scalar = string | number | null | undefined
export type CreateHrefSearchParams = URLSearchParams | Record<string, Scalar | Scalar[]>
export interface CreateHrefOptions {
  baseURL?: URL | string
  searchParams?: CreateHrefSearchParams
}
type Values<C> = {
  [K in Exclude<keyof C,'*'> as undefined extends C[K] ? never : K]: string | number
} & {
  [K in Exclude<keyof C,'*'> as undefined extends C[K] ? K : never]?: Scalar
}
type Params<S extends string> = Parts<S> extends [infer Scheme,'',string,string,string]
  ? Scheme extends '' ? RouteParams<S> : never
  : RouteParams<S>
type Arguments<T> = {} extends T
  ? [params?: (T & Record<string, unknown>) | null | undefined, options?: CreateHrefOptions]
  : [params: T & Record<string, unknown>, options?: CreateHrefOptions]
export type CreateHrefArgs<S extends string> = Params<S> extends infer C ?
  [C] extends [never] ? never : C extends {'*': string} ? never : Arguments<Values<C>> : never
export function createHref<S extends string>(pattern: S | RoutePattern<S>, ...args: CreateHrefArgs<S>): string

export type CreateHrefErrorDetails =
  | {type: 'missing-hostname', pattern: RoutePattern}
  | {type: 'nameless-wildcard', pattern: RoutePattern}
  | {type: 'missing-params', pattern: RoutePattern, missingParams: string[], params: Record<string, unknown>}
  | {type: 'invalid-hostname-variable', value: string, char: string}
  | {type: 'invalid-hostname-wildcard', value: string, char: string}
  | {type: 'invalid-pathname-variable', pattern: RoutePattern, paramName: string, value: string}
  | {type: 'invalid-pathname-wildcard', value: string, segment: string}
export class CreateHrefError extends Error {
  constructor(details: CreateHrefErrorDetails)
  details: CreateHrefErrorDetails
  static message(details: CreateHrefErrorDetails): string
}

export {}
