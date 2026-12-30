import { WeightedHeaderValue, type WeightedHeaderValueInit } from './header-weighted.js'

export type AcceptEncodingInit = WeightedHeaderValueInit

/** Content codings ordered by decreasing quality. */
export declare class AcceptEncoding extends WeightedHeaderValue {
  constructor(init?: string | AcceptEncodingInit)
  get encodings(): string[]
  /** Identity is accepted by default unless identity or the wildcard refuses it. */
  accepts(encoding: string): boolean
  static from(value: string | AcceptEncodingInit | null): AcceptEncoding
}

export {}
