import type {Dispatched, MixinFactory, MixinDescriptor} from '#ui-component'
import type {toggle as attach, onToggleChange as subscribe, ToggleChangeEvent} from './controls.js'
export * from './controls.js'

export interface ToggleOptions {
  checked?: boolean
  defaultChecked?: boolean
  disabled?: boolean
  form?: string
  inputRef?: (input: HTMLInputElement, signal: AbortSignal) => void
  name?: string
  onCheckedChange?: (checked: boolean) => void
  readOnly?: boolean
  required?: boolean
  tabIndex?: number
  value?: string
}
/** Pass {} explicitly for an uncontrolled switch. */
export const toggle: typeof attach & MixinFactory<HTMLElement, [options?: ToggleOptions]>
type Handler<N extends HTMLElement> = (event: Dispatched<ToggleChangeEvent,N>, signal: AbortSignal) => void | Promise<void>
export const onToggleChange: typeof subscribe & (<N extends HTMLElement>(
  handler: Handler<N>,
  capture?: boolean
) => MixinDescriptor<N, ['rmx:toggle-change', Handler<N>, boolean?]>)
