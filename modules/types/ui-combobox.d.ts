export * from './choice-controllers.js'
export type {Selection, State, Listener, Controller}

import type {Dispatched,Handle,MixinDescriptor,MixinFactory,RemixNode} from '#ui-component'

interface Selection {
  readonly label: string | null
  readonly value: string | null
  readonly optionId: string | null
}
export class ComboboxChangeEvent extends Event implements Selection {
  readonly label: string | null
  readonly value: string | null
  readonly optionId: string | null
  constructor(selection: Selection)
}
declare global {
  interface HTMLElementEventMap {'rmx:combobox-change': ComboboxChangeEvent}
}
export type ComboboxOpenStrategy = 'selected' | 'selected-or-none' | 'first' | 'last'
export interface ComboboxHandle {
  readonly activeOptionId: string | null
  readonly id: string
  readonly inputText: string
  readonly isOpen: boolean
  readonly label: string | null
  readonly value: string | null
  close(): void
  open(strategy?: ComboboxOpenStrategy): Promise<void>
}
export interface ComboboxContextProps {
  children?: RemixNode
  defaultValue?: string | null
  disabled?: boolean
  name?: string
  ref?(ref: ComboboxHandle): void
}
export interface ComboboxOptionOptions {
  value: string
  label: string
  disabled?: boolean
  searchValue?: string | string[]
}
export interface ComboboxPopoverContextProps {children?: RemixNode}
export interface ComboboxPortalProps {
  children?: RemixNode
  container?: HTMLElement | null
}
interface State {
  readonly inputNode: HTMLInputElement | undefined
  readonly activeId: string | undefined
  readonly disabled: boolean
  readonly filterText: string
  readonly inputText: string
  readonly isOpen: boolean
  readonly listId: string
  readonly name: string | undefined
  readonly showReason: 'nav' | 'hint'
  readonly surfaceVisible: boolean
  readonly value: string | null
  clearInputSelection(): void
  handleBlur(): void
  handleEscape(): void
  navigateNext(): void
  navigatePrevious(): void
  selectActive(): void
  close(): void
  open(strategy?: ComboboxOpenStrategy): Promise<void>
  openFromArrow(direction: 'first' | 'last'): Promise<void>
  openFromInputActivation(): Promise<void>
  setInputText(text: string): Promise<void>
  registerInput(node: HTMLInputElement): void
  unregisterInput(node: HTMLInputElement): void
  registerSurface(node: HTMLElement): void
  unregisterSurface(node: HTMLElement): void
  syncPopoverMinWidth(): void
}
export function Context(handle: Handle<ComboboxContextProps,State>): () => RemixNode
export function PopoverContext(handle: Handle<ComboboxPopoverContextProps,{owner: State}>): () => RemixNode
export function Portal(handle: Handle<ComboboxPortalProps>): () => RemixNode
export const hiddenInput: MixinFactory<HTMLInputElement>
export const input: MixinFactory<HTMLInputElement>
export const list: MixinFactory<HTMLElement>
export const option: MixinFactory<HTMLElement,[options: ComboboxOptionOptions]>
export const popover: MixinFactory<HTMLElement> & typeof import('./ui-popover.js').popover

type Listener<N extends HTMLElement> =
  (event: Dispatched<ComboboxChangeEvent,N>, signal: AbortSignal) => void | Promise<void>
export function onComboboxChange<N extends HTMLElement>(listener: Listener<N>, capture?: boolean):
  MixinDescriptor<N,['rmx:combobox-change',Listener<N>,boolean?]>
export function onComboboxChange<N extends HTMLElement>(
  node:N, listener: Listener<N> | EventListenerObject, options?: boolean | AddEventListenerOptions
): () => void
type Controller = ComboboxHandle & {destroy():void}
export function combobox(root: HTMLElement, options?: {
  container?: HTMLElement
  ref?(value: Controller): void
}): Controller
