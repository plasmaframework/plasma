import type {Dispatched,Handle,MixinDescriptor,MixinFactory,RemixNode} from '#ui-component'

type Scalar = 'text' | 'password' | 'number' | 'checkbox'
type Kind = Scalar | 'fields' | 'file' | 'files'
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type ErrorMap = (context: {
  code: string
  defaultMessage: string
  input: unknown
  path?: readonly (PropertyKey | {readonly key:PropertyKey})[]
  values?: Record<string,unknown>
  locale?: string
}) => string | undefined
interface Check {
  readonly code?: string
  readonly values?: Record<string,unknown>
}
/** Synchronous field schema. Only the validation protocol and input checks are consumed. */
interface Schema<Output = unknown> {
  '~run'(value: unknown, context: {path: string[], options?: {errorMap?: ErrorMap}}):
    {value: Output, issues?: undefined} | {issues: readonly {message: string}[]}
  readonly metadata?: {
    readonly acceptsUndefined?: boolean
    readonly checks?: readonly Check[]
    readonly inputChecks?: readonly Check[]
  }
}
interface Entry {
  readonly kind: 'field' | 'fields' | 'file' | 'files'
  readonly formKind?: Scalar
  readonly name?: string
  readonly sensitive?: boolean
  readonly empty?: 'preserve' | 'undefined'
  readonly schema: Schema
  readonly errorMap?: ErrorMap
}
type Entries = Readonly<Record<string, Entry>>
interface Messages {
  fields: Readonly<Record<string, readonly string[]>>
  form?: readonly string[]
}
interface Submission {
  values: Readonly<Record<string, string | boolean | readonly string[]>>
  errors: Messages
}
interface Feedback {
  readonly errors: readonly string[]
  readonly touched: boolean
}
export interface FieldBinding<K extends string = Kind> extends Feedback {
  readonly kind: K
  readonly name: string
  readonly id: string
  readonly errorId: string
  setCustomErrors(messages: readonly string[]): void
}
export type FieldBindings<E extends Entries> = {
  readonly [K in keyof E]: FieldBinding<E[K] extends {formKind: infer S extends Scalar} ? S : E[K]['kind']>
}
export interface FormContextValue<E extends Entries> {
  fields: FieldBindings<E>
  errors: Messages
}
export interface FormContextProps<E extends Entries> {
  id?: string
  schema: {readonly entries: E}
  submission?: Submission
  children(value: FormContextValue<E>): RemixNode
}
interface Owner {
  getSubmission(): Submission | undefined
  changed(previous: Feedback, current: Feedback): void
}
export function Context<E extends Entries>(handle: Handle<FormContextProps<E>,Owner>): () => RemixNode
export const root: MixinFactory<HTMLFormElement>
export const control: MixinFactory<Control,[field: FieldBinding]>
export const label: MixinFactory<HTMLLabelElement,[field: FieldBinding<string>, value?: string | number]>
export const error: MixinFactory<Element,[field: FieldBinding<string>]>

export interface SchemaConstraints {
  required?: true
  minLength?: number
  maxLength?: number
  min?: number
  max?: number
  step?: number | 'any'
}
export interface GetConstraintsOptions {
  type: Scalar | 'button' | 'color' | 'date' | 'datetime-local' | 'email' | 'file' | 'hidden' |
    'image' | 'month' | 'radio' | 'range' | 'reset' | 'search' | 'select' | 'submit' | 'tel' |
    'textarea' | 'time' | 'url' | 'week'
  multiple?: boolean
}
export function getConstraints<Input,Output>(schema: Schema<Output>, options: GetConstraintsOptions): SchemaConstraints
export interface InputValidationState extends Feedback {
  readonly field: string
  readonly errorId: string
}
export class InputValidationEvent extends Event implements InputValidationState {
  readonly field: string
  readonly errorId: string
  readonly errors: readonly string[]
  readonly touched: boolean
  constructor(state: InputValidationState)
}
declare global {
  interface HTMLElementEventMap {
    'rmx:input-validation': InputValidationEvent
  }
}
type Handler<N extends HTMLElement> =
  (event: Dispatched<InputValidationEvent,N>, signal: AbortSignal) => void | Promise<void>
export function onInputValidation<N extends HTMLElement>(
  handler: Handler<N>, capture?: boolean
): MixinDescriptor<N,['rmx:input-validation',Handler<N>,boolean?]>
export function onInputValidation<N extends HTMLElement>(
  node: N, listener: Handler<N> | EventListenerObject, options?: AddEventListenerOptions | boolean
): () => void

/** Imperative feedback for server-rendered Plasma controls, independent of a component renderer. */
type Step = {transform(value: unknown,node: Control): unknown} |
  {refine(value: unknown,node: Control): boolean, message?: string}
interface Rule {
  optional?: boolean
  errorMap?: ErrorMap
  pipeline?: readonly Step[]
  validate?(value: unknown,node: Control): string | undefined
}
export function bind(form: HTMLFormElement, rules?: Record<string,Rule>, schema?: unknown): {
  readonly fields: Readonly<Record<string,FieldBinding>>
  readonly errors: Messages
  replaceSubmission(submission?: Submission, currentSchema?: unknown): void
  destroy(): void
}
