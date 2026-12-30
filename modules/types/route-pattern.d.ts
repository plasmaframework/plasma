type Segment =
  | { readonly type: 'text', readonly text: string }
  | { readonly type: 'separator' | '(' | ')' }
  | { readonly type: ':' | '*', readonly name: string }
interface Part {
  readonly type: 'hostname' | 'pathname'
  readonly tokens: readonly Segment[]
  readonly optionals: ReadonlyMap<number, number>
}
interface Parts {
  readonly protocol: 'https' | 'http' | 'http(s)' | null
  readonly port: string | null
  readonly hostname: Part | null
  readonly pathname: Part
  readonly search: ReadonlyMap<string, ReadonlySet<string>>
}

export interface RoutePatternCapture {
  readonly part: Part['type']
  readonly type: ':' | '*'
  readonly name: string
  readonly optional: boolean
}
export interface RoutePatternJSON {
  protocol: string
  hostname: string
  port: string
  pathname: string
  search: string
}

// Keep the original spelling for type inference even when the runtime
// normalises a leading slash or re-encodes the query.
declare const original: unique symbol
export class RoutePattern<S extends string = string> {
  constructor(parts: Parts)
  static parse<const P extends string>(source: P): RoutePattern<P>
  readonly [original]: S
  readonly _parts: Parts
  get source(): string
  toString(): string
  toJSON(): RoutePatternJSON
}
export function getRoutePatternCaptures(pattern: RoutePattern): readonly RoutePatternCapture[]

type Issue = 'unmatched (' | 'unmatched )' | 'empty optional' | 'dangling escape'
  | 'missing variable name' | 'missing hostname' | 'invalid protocol'
  | 'adjacent wildcards' | 'ambiguous optional captures' | 'invalid param delimiter'
export class ParseError extends Error {
  constructor(type: Issue, source: string, index: number)
  source: string
  index: number
  type: Issue
}

export {}
