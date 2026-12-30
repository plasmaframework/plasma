export * from './choice-controllers.js'
export type {Handler, Group, Options}

import type {Handle, Dispatched, RemixNode, ElementProps, MixinFactory, MixinDescriptor} from '#ui-component'
import type {AnchorOptions} from './ui-anchor.js'

export type TooltipOpenChangeReason = 'trigger-hover' | 'trigger-focus' | 'trigger-press' | 'escape-key' |
  'outside-press' | 'disabled' | 'group'
export class TooltipOpenChangeEvent extends Event {
  readonly open: boolean
  readonly reason: TooltipOpenChangeReason
  constructor(open: boolean, reason: TooltipOpenChangeReason)
}
declare global {
  interface HTMLElementEventMap {
    'rmx:tooltip-open-change': TooltipOpenChangeEvent
  }
}
export interface TooltipGroupContextProps {
  children?: RemixNode
  delay?: number
  closeDelay?: number
  timeout?: number
}
export interface TooltipGroupMember {close(reason: TooltipOpenChangeReason): void}
export interface TooltipGroupContextValue {
  readonly warm: boolean
  readonly delay: number | undefined
  readonly closeDelay: number | undefined
  closed(member: TooltipGroupMember): void
  opened(member: TooltipGroupMember): void
}
export interface TooltipContextProps {
  children?: RemixNode
  open?: boolean
  defaultOpen?: boolean
  disabled?: boolean
  delay?: number
  closeDelay?: number
  onOpenChange?: (open: boolean, reason: TooltipOpenChangeReason) => void
}
export interface TooltipArrowRef {
  node: HTMLElement
  padding: number
}
export interface TooltipContextValue {
  readonly arrow: TooltipArrowRef | null
  readonly disabled: boolean
  readonly instant: boolean
  readonly open: boolean
  readonly popup: HTMLElement | null
  readonly trigger: HTMLElement | null
  dismiss(reason: TooltipOpenChangeReason): void
  hide(reason: TooltipOpenChangeReason): void
  show(reason: TooltipOpenChangeReason): void
  focusEnd(related: EventTarget | null): void
  focusStart(): void
  hoverEnd(event: PointerEvent): void
  hoverStart(): void
  popupHoverEnd(event: PointerEvent): void
  registerArrow(ref: TooltipArrowRef | null): void
  registerPopup(node: HTMLElement | null): void
  registerTrigger(node: HTMLElement | null): void
}
export type TooltipPopupOptions = AnchorOptions
export interface TooltipArrowOptions {padding?: number}
export function GroupContext(handle: Handle<TooltipGroupContextProps, TooltipGroupContextValue>): () => RemixNode
export function Context(handle: Handle<TooltipContextProps, TooltipContextValue>): () => RemixNode
export const trigger: MixinFactory<HTMLElement, [], ElementProps>
export const popup: MixinFactory<HTMLElement, [options?: TooltipPopupOptions], ElementProps>
export const arrow: MixinFactory<HTMLElement, [options?: TooltipArrowOptions], ElementProps>
type Handler<N extends HTMLElement> = (event: Dispatched<TooltipOpenChangeEvent, N>, signal: AbortSignal) => void | Promise<void>
export function onTooltipOpenChange<N extends HTMLElement>(node: N, listener: Handler<N> | EventListenerObject,
  options?: AddEventListenerOptions | boolean): () => void
export function onTooltipOpenChange<N extends HTMLElement>(handler: Handler<N>, capture?: boolean):
  MixinDescriptor<N, ['rmx:tooltip-open-change', Handler<N>, boolean?]>

/** Imperative DOM controls are available without a component renderer. */
interface Group {
  delay: number
  closeDelay: number
  readonly warm: boolean
  join(member: {replace(): void}): void
  leave(member: {replace(): void}): void
  destroy(): void
}
export function tooltipGroup(options?: Omit<TooltipGroupContextProps, 'children'>): Group
type Options = Omit<TooltipContextProps, 'children'> & {
  group?: Group
  position?: AnchorOptions
  arrow?: HTMLElement
  padding?: number
}
export function tooltip(trigger: HTMLElement, popup: HTMLElement, options?: Options): {
  readonly open: boolean
  readonly instant: boolean
  dismiss(reason: TooltipOpenChangeReason): void
  show(reason: TooltipOpenChangeReason): void
  hide(reason: TooltipOpenChangeReason): void
  update(options: Partial<Options>): void
  destroy(): void
}
