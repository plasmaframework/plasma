type Message = string | Error
type Validator = (error: unknown) => boolean
type Asynchronous = Promise<unknown> | (() => Promise<unknown>)

export class AssertionError extends Error {
  constructor(options: {actual?: unknown; expected?: unknown; operator: string; message?: unknown; generatedMessage?: boolean})
  actual: unknown
  expected: unknown
  operator: string
  generatedMessage: boolean
  code: string
}
export function ok(value: unknown, message?: Message): asserts value
export {ok as assert}
export function fail(message?: Message): never
export function equal<T>(actual: unknown, expected: T, message?: Message): asserts actual is T
export function notEqual<_T>(actual: unknown, expected: unknown, message?: Message): void
export function deepEqual<T>(actual: unknown, expected: T, message?: Message): asserts actual is T
export function partialDeepEqual(actual: unknown, expected: unknown, message?: Message): void
export function notDeepEqual<_T>(actual: unknown, expected: unknown, message?: Message): void
export function match(value: string, pattern: RegExp, message?: Message): void
export function doesNotMatch(value: string, pattern: RegExp, message?: Message): void
// Give inline validators a contextual type. Other matcher shapes, including
// interfaces without an index signature, are checked at runtime.
export function throws(fn: () => unknown, expected: Validator, message?: Message): void
export function throws(fn: () => unknown, expected?: unknown, message?: Message): void
export function doesNotThrow(fn: () => unknown, expected: Validator, message?: Message): void
export function doesNotThrow(fn: () => unknown, expected?: unknown, message?: Message): void
export function rejects(fn: Asynchronous, expected: Validator, message?: Message): Promise<void>
export function rejects(fn: Asynchronous, expected?: unknown, message?: Message): Promise<void>
export function doesNotReject(fn: Asynchronous, expected: Validator, message?: Message): Promise<void>
export function doesNotReject(fn: Asynchronous, expected?: unknown, message?: Message): Promise<void>

interface Matchers<T> {
  toBe(value: unknown): T
  toEqual(value: unknown): T
  toBeNull(): T
  toBeDefined(): T
  toBeUndefined(): T
  toBeTruthy(): T
  toBeInstanceOf(type: Function): T
  toBeGreaterThan(value: number): T
  toBeGreaterThanOrEqual(value: number): T
  toBeLessThan(value: number): T
  toBeLessThanOrEqual(value: number): T
  toBeCloseTo(value: number, digits?: number): T
  toContain(value: unknown): T
  toMatch(value: RegExp | string): T
  toHaveLength(length: number): T
  toHaveProperty(name: string, value?: unknown): T
  toMatchObject(shape: object): T
  toThrow(expected: Validator): T
  toThrow(expected?: unknown): T
}
interface Direct extends Matchers<void> {
  toHaveBeenCalled(): void
  toHaveBeenCalledTimes(count: number): void
  toHaveBeenCalledWith(...args: unknown[]): void
  toHaveBeenNthCalledWith(n: number, ...args: unknown[]): void
}
export interface Expectation extends Direct {
  not: Direct
  resolves: Matchers<Promise<void>>
  rejects: Matchers<Promise<void>>
}
export interface Expect {
  (actual: unknown): Expectation
  objectContaining<T extends object>(shape: T): {expected: T}
}
export const expect: Expect
declare const assertions: typeof ok & Omit<typeof import('./assert.js'), 'default' | 'expect'>
export default assertions

export {}
