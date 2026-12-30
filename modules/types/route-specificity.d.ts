import type {Match} from './route-match.js'

export function compare(a: Match, b: Match): -1 | 0 | 1
export function ascending(a: Match, b: Match): number
export function descending(a: Match, b: Match): number
export function equal(a: Match, b: Match): boolean
export function greaterThan(a: Match, b: Match): boolean
export function lessThan(a: Match, b: Match): boolean

export {}
