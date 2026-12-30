export * from './choice-controllers.js'
export type {State, Listener, Subscription, ControllerOptions}

import type {Dispatched,Handle,MixinDescriptor,MixinFactory,RemixNode} from '#ui-component'
import type {AnchorOptions} from './ui-anchor.js'

export type AutocompleteAutoHighlight = boolean | 'always'
export type AutocompleteOpenStrategy = 'none' | 'first' | 'last'
export type AutocompleteHighlightChangeReason = 'keyboard' | 'pointer' | 'auto' | 'none'
export type AutocompleteValueChangeReason = 'input' | 'option-select' | 'clear'
export type AutocompleteOpenChangeReason = 'input' | 'input-click' | 'arrow-key' | 'enter-key' |
  'escape-key' | 'option-select' | 'outside-click' | 'focus-out' | 'clear' | 'empty' |
  'disabled' | 'programmatic'
export type AutocompletePopoverOptions = AnchorOptions

export class AutocompleteQueryChangeEvent extends Event {
  readonly query: string
  readonly signal: AbortSignal
  constructor(details: {query:string,signal:AbortSignal})
}
export class AutocompleteValueChangeEvent extends Event {
  readonly value: string
  readonly reason: AutocompleteValueChangeReason
  constructor(details: {value:string,reason:AutocompleteValueChangeReason})
}
declare global {
  interface HTMLElementEventMap {
    'rmx:autocomplete-query-change': AutocompleteQueryChangeEvent
    'rmx:autocomplete-value-change': AutocompleteValueChangeEvent
  }
}
export interface AutocompleteHandle {
  readonly highlightedOptionId: string | null
  readonly isOpen: boolean
  readonly listId: string
  readonly value: string
  open: (strategy?: AutocompleteOpenStrategy) => Promise<void>
  close: () => void
}
export interface AutocompleteContextProps {
  announcement?: string
  autoHighlight?: AutocompleteAutoHighlight
  children?: RemixNode
  defaultOpen?: boolean
  defaultValue?: string
  disabled?: boolean
  inlinePreview?: boolean
  loopHighlight?: boolean
  onHighlightChange?: (value: string | null, reason: AutocompleteHighlightChangeReason) => void
  onOpenChange?: (open: boolean, reason: AutocompleteOpenChangeReason) => void
  onQueryChange?: (query: string, signal: AbortSignal) => void | Promise<void>
  onValueChange?: (value: string, reason: AutocompleteValueChangeReason) => void
  open?: boolean
  openOnInputClick?: boolean
  ref?: (handle: AutocompleteHandle) => void
  value?: string
}
export interface AutocompleteOptionOptions {disabled?: boolean, value: string}
export interface AutocompletePopoverContextProps {children?: RemixNode}
export interface AutocompletePortalProps {children?: RemixNode, container?: HTMLElement | null}

interface State {
  readonly activeId: string | undefined
  readonly anchorOptions: AnchorOptions
  readonly canOpen: boolean
  readonly disabled: boolean
  readonly hasOptions: boolean
  readonly inlinePreview: boolean
  readonly inputNode: HTMLInputElement | undefined
  readonly isOpen: boolean
  readonly listId: string
  readonly readOnly: boolean
  readonly value: string
  cancelPending(): void
  clearValue(): void
  close(reason?: AutocompleteOpenChangeReason): void
  handleBlur(): void
  handleCompositionEnd(): void
  handleCompositionStart(): void
  handleEscape(): void
  handleInput(text: string): void
  handleInputClick(): void
  isControlNode(node: Node): boolean
  navigate(direction: 'next' | 'previous'): void
  open(strategy?: AutocompleteOpenStrategy, reason?: AutocompleteOpenChangeReason): Promise<void>
  registerControl(node: HTMLElement): void
  registerInput(node: HTMLInputElement, signal: AbortSignal): void
  registerList(node: HTMLElement): void
  registerSurface(node: HTMLElement): void
  selectActive(): boolean
  setAnchorOptions(options: AnchorOptions | undefined): void
  setInputState(state: {disabled: boolean, readOnly: boolean}): void
  syncPopoverWidth(): void
  unregisterControl(node: HTMLElement): void
  unregisterInput(node: HTMLInputElement): void
  unregisterList(node: HTMLElement): void
  unregisterSurface(node: HTMLElement): void
}
export function Context(handle: Handle<AutocompleteContextProps,State>): () => RemixNode
export function PopoverContext(handle: Handle<AutocompletePopoverContextProps,{owner: State}>): () => RemixNode
export function Portal(handle: Handle<AutocompletePortalProps>): () => RemixNode
export const clear: MixinFactory<HTMLButtonElement>
export const input: MixinFactory<HTMLInputElement>
export const list: MixinFactory<HTMLElement>
export const option: MixinFactory<HTMLElement,[options: AutocompleteOptionOptions]>
export const popover: MixinFactory<HTMLElement,[options?: AutocompletePopoverOptions]> &
  typeof import('./ui-popover.js').popover

type Listener<E extends Event,N extends HTMLElement> =
  (event: Dispatched<E,N>,signal: AbortSignal) => void | Promise<void>
type Subscription<E extends Event,K extends string> = {
  <N extends HTMLElement>(handler: Listener<E,N>,capture?: boolean): MixinDescriptor<N,[K,Listener<E,N>,boolean?]>
  <N extends HTMLElement>(node: N,handler: Listener<E,N> | EventListenerObject,
    options?: boolean | AddEventListenerOptions): () => void
}
export const onAutocompleteQueryChange: Subscription<AutocompleteQueryChangeEvent,'rmx:autocomplete-query-change'>
export const onAutocompleteValueChange: Subscription<AutocompleteValueChangeEvent,'rmx:autocomplete-value-change'>
type ControllerOptions = Omit<AutocompleteContextProps,'children'> & {
  container?: HTMLElement
  position?: AnchorOptions
}
export function autocomplete(root: HTMLElement, options?: ControllerOptions): AutocompleteHandle & {
  update(options: ControllerOptions): void
  destroy(): void
}
