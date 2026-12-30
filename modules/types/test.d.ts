import type { Browser, Page, BrowserContextOptions as PageOptions } from 'playwright'
import type { PlaywrightTestConfig } from 'playwright/test'

export type RemixTestPool = 'forks' | 'threads'
type List<T> = T | T[]
type Metric = 'statements' | 'functions' | 'branches' | 'lines'
export interface RemixTestConfig {
  type?: List<string>
  pool?: RemixTestPool
  concurrency?: number | string
  setup?: string
  project?: List<string>
  playwrightConfig?: string | PlaywrightTestConfig
  quiet?: boolean
  watch?: boolean
  only?: List<string | RegExp>
  reporter?: string
  glob?: Partial<Record<'test' | 'browser' | 'e2e' | 'exclude', List<string>>>
  browser?: {open?: boolean; echo?: boolean}
  coverage?: boolean | (Partial<Record<Metric, number | string>> & {
    enabled?: boolean | 'inherit'; dir?: string; include?: List<string>; exclude?: List<string>
  })
}

type Implementation = (...args: any[]) => any
type Spy<F extends Implementation, Replacement extends Implementation = F> = F & {
  mock: {
    calls: {arguments: Parameters<F>; result?: ReturnType<F>; error?: unknown}[]
    callCount(): number
    resetCalls(): void
    mockImplementation(fn: Replacement): void
    mockImplementationOnce(fn: Replacement, onCall?: number): void
    restore(): void
  }
}
export interface MockPropertyAccess<V = unknown> {
  type: 'get' | 'set'
  value: V
  stack: Error
}
export interface MockPropertyContext<V = unknown> {
  readonly accesses: MockPropertyAccess<V>[]
  accessCount(): number
  mockImplementation(value: V): void
  mockImplementationOnce(value: V, onAccess?: number): void
  resetAccesses(): void
  restore(): void
}
export type MockProperty<T extends object, K extends keyof T> =
  Omit<T, 'mock'> & {mock: MockPropertyContext<T[K]>}
export interface MockMethodOptions {getter?: boolean; setter?: boolean}
// The initial replacement may implement just one overload. Later changes
// through the mock context must satisfy the original method signature.
type Callable<T> = Extract<T, (...args: never[]) => unknown>
type MethodSpy<T> = Spy<Implementation, [Callable<T>] extends [never] ? Implementation : Callable<T>>
type InitialMethod<T> = T extends (...args: infer A) => unknown ? (...args: A) => unknown : never
type OrdinaryMethod = {getter?: false; setter?: false}
export interface MockTracker {
  fn<F extends Implementation>(fn: F): Spy<F>
  fn<F extends Implementation>(fn?: F): Spy<F>
  method<T extends object, K extends keyof T>(target: T, key: K, fn: (() => T[K]) | undefined, options: {getter: true; setter?: false}): Spy<() => T[K]>
  method<T extends object, K extends keyof T>(target: T, key: K, fn: ((value: T[K]) => unknown) | undefined, options: {setter: true; getter?: false}): Spy<(value: T[K]) => void>
  method<T extends object, K extends keyof T>(target: T, key: K, fn?: InitialMethod<T[K]>, options?: OrdinaryMethod): MethodSpy<T[K]>
  method<T extends object, K extends keyof T>(target: T, key: K, fn?: (...args: never[]) => unknown, options?: OrdinaryMethod): MethodSpy<T[K]>
  getter<T extends object, K extends keyof T>(target: T, key: K, fn?: () => T[K]): Spy<() => T[K]>
  setter<T extends object, K extends keyof T>(target: T, key: K, fn?: (value: T[K]) => void): Spy<(value: T[K]) => void>
  property<T extends object, K extends keyof T>(target: T, key: K, value?: T[K]): MockProperty<T, K>
}
export const mock: MockTracker
export interface FakeTimersOptions {now?: number | Date}
export interface FakeTimers {
  advance(milliseconds: number): void
  advanceAsync(milliseconds: number): Promise<void>
  restore(): void
}
type Hook = () => void | Promise<void>
interface Limits {timeout?: number; signal?: AbortSignal}
interface Selection {only?: boolean; skip?: string | boolean; todo?: string | boolean}
export interface TestMeta extends Limits, Selection {}
export interface TestContext {
  signal: AbortSignal
  mock: MockTracker
  useFakeTimers(options?: FakeTimersOptions): FakeTimers
  waitFor<T>(condition: () => T | PromiseLike<T>, options?: {interval?: number; timeout?: number}): Promise<Awaited<T>>
  after(cleanup: () => void): void
  serve(server: {baseUrl: string; close(): Promise<void>}): Promise<Page>
}
export type TestFn = (t: TestContext) => void | Promise<void>
interface Register<F, M> {
  (name: string, fn: F): void
  (name: string, meta: M, fn: F): void
  only(name: string, fn: F): void
  todo(name: string, reason?: string): void
  skip(name: string, fn: F): void
  skip(name: string, reason: string, fn: F): void
}
interface RegisterTest extends Register<TestFn, TestMeta> {
  skip(name: string): void
  skip(name: string, fn: TestFn): void
  skip(name: string, reason: string): void
  skip(name: string, reason: string, fn: TestFn): void
}
interface Report {
  passed: number
  failed: number
  skipped: number
  todo: number
  tests: {name: string; suiteName: string; status: 'passed' | 'failed' | 'skipped' | 'todo'; duration: number; reason?: string; error?: {message: string; stack?: string}}[]
}
export const it: RegisterTest
export const describe: Register<() => void, Selection>
export function before(fn: Hook, options?: Limits): void
export {it as test, describe as suite, before as beforeAll}
export const after: typeof before, afterAll: typeof before, beforeEach: typeof before, afterEach: typeof before
export function runTests(options?: {onHistoryQuotaExceeded?: (name: string) => Promise<void>;signal?: AbortSignal; only?: RegExp[]; browser?: Browser; coverage?: boolean; playwrightPageOptions?: PageOptions; open?: boolean; echo?: boolean}): Promise<Report>
export function createSuiteRegistry(): Omit<typeof import('./test.js'), 'createSuiteRegistry' | 'mock'>

export {}
