export * from './choice-controllers.js'

import type {Dispatched,Handle,MixinDescriptor,MixinFactory,RemixNode} from '#ui-component'
import type {ListboxRef} from './ui-listbox.js'
import type {PopoverContext as AnchorContext} from './ui-popover.js'
export {option} from './ui-listbox.js'

interface Selection {
  readonly optionId: string | null
  readonly label: string | null
  readonly value: string | null
}
export class SelectChangeEvent extends Event implements Selection {
  constructor(selection: Selection)
  readonly optionId: string | null
  readonly label: string | null
  readonly value: string | null
}
declare global {
  interface HTMLElementEventMap {'rmx:select-change': SelectChangeEvent}
}

export interface SelectContextProps {
  defaultLabel: string
  defaultValue?: string | null
  disabled?: boolean
  name?: string
  children?: RemixNode
}
export interface SelectPopoverContextProps {children?: RemixNode}
export interface SelectPortalProps {children?: RemixNode; container?: HTMLElement | null}
interface State {
  readonly value: string | null
  readonly activeId: string | undefined
  readonly selectedId: string | undefined
  readonly displayedLabel: string
  readonly disabled: boolean
  readonly name: string | undefined
  readonly isOpen: boolean
  readonly isExpanded: boolean
  readonly listId: string
  readonly restoreFocusOnHide: boolean
  readonly triggerNode: HTMLButtonElement | undefined
  open(): void
  close(): void
  closeForTab(): void
  selectTypeaheadMatch(text: string): void
  syncPopoverMinWidth(): void
  registerPopoverContext(context: AnchorContext): void
  unregisterPopoverContext(context: AnchorContext): void
  registerSurface(node: HTMLElement): void
  unregisterSurface(node: HTMLElement): void
  registerTrigger(node: HTMLButtonElement): void
  unregisterTrigger(node: HTMLButtonElement): void
}

export function Context(handle: Handle<SelectContextProps,State>): () => RemixNode
export function PopoverContext(handle: Handle<SelectPopoverContextProps,{owner:State}>): () => RemixNode
export function Portal(handle: Handle<SelectPortalProps>): () => RemixNode
export const hiddenInput: MixinFactory<HTMLInputElement>
export const list: MixinFactory<HTMLElement>
export const trigger: MixinFactory<HTMLButtonElement>
export const popover: MixinFactory<HTMLElement> & typeof import('./ui-popover.js').popover

type Handler<N extends HTMLElement> = (event: Dispatched<SelectChangeEvent,N>,signal: AbortSignal) => void | Promise<void>
export function onSelectChange<N extends HTMLElement>(handler: Handler<N>,capture?: boolean):
  MixinDescriptor<N,['rmx:select-change',Handler<N>,boolean?]>
export function onSelectChange<N extends HTMLElement>(node: N,handler: Handler<N>,options?: AddEventListenerOptions): () => void
export function select(root: HTMLElement,options?: {container?: HTMLElement}): {
  readonly value: string | null
  readonly expanded: boolean
  readonly options: ListboxRef
  open(): void
  close(restore?: boolean): void
  update(settings: {disabled?: boolean}): void
  destroy(): void
}
