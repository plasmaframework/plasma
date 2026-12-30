import { WeightedHeaderValue, type WeightedHeaderValueInit } from './header-weighted.js'

export type AcceptLanguageInit = WeightedHeaderValueInit

/** Language ranges ordered by decreasing quality. */
export declare class AcceptLanguage extends WeightedHeaderValue {
  constructor(init?: string | AcceptLanguageInit)
  get languages(): string[]
  static from(value: string | AcceptLanguageInit | null): AcceptLanguage
}

export {}
