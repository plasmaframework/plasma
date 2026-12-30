/** Standard Schema V1 issues preserve named and indexed path segments. */
export type Issue = {
  readonly message: string
  readonly path?: readonly (PropertyKey | {readonly key: PropertyKey})[] | undefined
}
type Failure = {readonly issues: readonly Issue[]}
export type ValidationResult<O> = {readonly value: O, readonly issues?: undefined} | Failure
export type ValidationOptions = {readonly libraryOptions?: Record<string, unknown> | undefined}
export type ErrorMapContext = {
  code: string
  defaultMessage: string
  path?: Issue['path']
  values?: Record<string, unknown>
  input: unknown
  locale?: string
}
export type ErrorMap = (context: ErrorMapContext) => string | undefined
export type ParseOptions = ValidationOptions & {abortEarly?: boolean, errorMap?: ErrorMap, locale?: string}
type Context = {path: NonNullable<Issue['path']>, options?: ParseOptions}

// Structural compatibility permits external Standard Schema validators
// without requiring a dependency in an installed application.
type Identity<I, O> = {
  readonly version: 1
  readonly vendor: string
  readonly types?: {readonly input: I, readonly output: O} | undefined
}
type Standard<I, O> = {
  readonly '~standard': Identity<I, O> & {
    readonly validate: (value: unknown, options?: ValidationOptions) => ValidationResult<O> | Promise<ValidationResult<O>>
  }
}
export type InferInput<S> = S extends Standard<infer I, any> ? I : never
export type InferOutput<S> = S extends Standard<any, infer O> ? O : never
export type Check<O> = {
  check: (value: O) => boolean
  code?: string
  message?: string
  values?: Record<string, unknown>
}
export interface Schema<I, O = I> {
  '~standard': Identity<I, O> & {
    validate: (value: unknown, options?: ValidationOptions) => ValidationResult<O>
  }
  '~run': (value: unknown, context: Context) => ValidationResult<O>
  pipe: (...checks: Check<O>[]) => Schema<I, O>
  refine: (predicate: (value: O) => boolean, message?: string) => Schema<I, O>
  transform: <T>(transformer: (value: O) => T) => Schema<I, T>
}
export declare function createSchema<I, O>(validator: (value: unknown, context: Context) => ValidationResult<O>): Schema<I, O>
export declare function createIssue(message: string, path: Issue['path']): Issue
export declare function fail(message: string, path: Issue['path'], options?: {
  code?: string, values?: Record<string, unknown>, input?: unknown, parseOptions?: ParseOptions
}): Failure

export declare function any(): Schema<any, unknown>
export declare function bigint(): Schema<unknown, bigint>
export declare function boolean(): Schema<unknown, boolean>
export declare function null_(): Schema<unknown, null>
export declare function number(): Schema<unknown, number>
export declare function string(): Schema<unknown, string>
export declare function symbol(): Schema<unknown, symbol>
export declare function undefined_(): Schema<unknown, undefined>
export declare function enum_<const T extends readonly [unknown, ...unknown[]]>(values: T): Schema<unknown, T[number]>
export declare function literal<const T>(value: T): Schema<unknown, T>
export declare function instanceof_<C extends abstract new (...args: any[]) => any>(constructor: C): Schema<unknown, InstanceType<C>>
export declare function defaulted<I, O>(schema: Schema<I, O>, fallback: O | (() => O)): Schema<I | undefined, O>
export declare function nullable<I, O>(schema: Schema<I, O>): Schema<I | null, O | null>
export declare function optional<I, O>(schema: Schema<I, O>): Schema<I | undefined, O | undefined>

type AnySchema = Schema<any, any>
type Shape = Record<string, AnySchema>
type ObjectSchema<S extends Shape> = Schema<unknown, {[K in keyof S]: InferOutput<S[K]>}> & {
  readonly '~shape': S | undefined
}
export declare function array<I, O>(element: Schema<I, O>): Schema<unknown, O[]>
export declare function tuple<T extends AnySchema[]>(items: T): Schema<unknown, {[N in keyof T]: InferOutput<T[N]>}>
export declare function set<I, O>(element: Schema<I, O>): Schema<unknown, Set<O>>
export declare function map<K, L, V, W>(keys: Schema<K, L>, values: Schema<V, W>): Schema<unknown, Map<L, W>>
export declare function record<K, L extends PropertyKey, V, W>(keys: Schema<K, L>, values: Schema<V, W>): Schema<unknown, Record<L, W>>
/** Known fields use normal property lookup. Extra own enumerable keys are stripped by default. */
export declare function object<S extends Shape>(shape: S, options?: {unknownKeys?: 'strip' | 'error' | 'passthrough'}): ObjectSchema<S>
export declare function variant<K extends PropertyKey, T extends Record<PropertyKey, AnySchema>>(discriminator: K, variants: T): Schema<unknown, InferOutput<T[keyof T]>>
export declare function union<T extends AnySchema[]>(schemas: T): Schema<unknown, InferOutput<T[number]>>

export declare class ValidationError extends Error {
  issues: readonly Issue[]
  constructor(issues: readonly Issue[], message?: string)
}
/** Synchronous only. An asynchronous validator raises a TypeError. */
type SynchronousCompatibility = ParseOptions & {compatibility: 'remix-3.5.0'}
/** Legacy synchronous inspection can return undefined for a promise. */
export declare function parse<I, O>(schema: Standard<I, O>, value: unknown, options: SynchronousCompatibility): O | undefined
export declare function parse<I, O>(schema: Standard<I, O>, value: unknown, options?: ParseOptions): O
export declare function parseSafe<I, O>(schema: Standard<I, O>, value: unknown, options: SynchronousCompatibility):
  {success: true, value: O | undefined} | {success: false, issues: readonly Issue[]}
/** Validation failures return issues. Callback exceptions and asynchronous validators throw. */
export declare function parseSafe<I, O>(schema: Standard<I, O>, value: unknown, options?: ParseOptions):
  {success: true, value: O} | {success: false, issues: readonly Issue[]}
export {}
