import { WeightedHeaderValue, type WeightedHeaderValueInit } from './header-weighted.js'

export type AcceptInit = WeightedHeaderValueInit

/** Media ranges ordered by decreasing quality. */
export declare class Accept extends WeightedHeaderValue {
  constructor(init?: string | AcceptInit)
  get mediaTypes(): string[]
  static from(value: string | AcceptInit | null): Accept
}

export {}
