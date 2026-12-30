export * from './choice-controllers.js'
export type {Owner, Listener, Settings}

import type {Dispatched,Handle,MixinFactory,MixinDescriptor,RemixNode} from '#ui-component'

export type DialogChangeReason = 'trigger' | 'close' | 'escape-key' | 'outside-click' | 'focus-out' | 'programmatic'
export type DialogModal = boolean | 'trap-focus'
export type DialogFocusTarget = HTMLElement | boolean | null | (() => HTMLElement | boolean | null | undefined)
export type DialogRef = {
  readonly open: boolean
  show(trigger?: HTMLElement): void
  close(): void
}
export type DialogContextProps = {
  children?: RemixNode
  open?: boolean
  defaultOpen?: boolean
  modal?: DialogModal
  closeOnEscape?: boolean
  closeOnOutsideClick?: boolean
  onOpenChange?: (open: boolean, event: DialogChangeEvent) => void
  onOpenChangeComplete?: (open: boolean) => void
  ref?: (instance: DialogRef) => void
}
export type DialogSurfaceOptions = {
  initialFocus?: DialogFocusTarget
  finalFocus?: DialogFocusTarget
}
export interface DialogPortalProps {
  children?: RemixNode
  container?: HTMLElement | null
}
export interface DialogSurfaceContextProps {children?: RemixNode}
interface Owner {
  readonly open: boolean
  readonly modal: DialogModal
  readonly nested: boolean
  readonly openDescendantDepth: number
  readonly parentSurface: HTMLElement | null
  readonly closeOnEscape: boolean
  readonly closeOnOutsideClick: boolean
  readonly surfaceId: string
  readonly titleId: string
  readonly descriptionId: string
  surface: HTMLElement | null
  backdrop: HTMLElement | null
  trigger: HTMLElement | null
  triggers: Set<HTMLElement>
  openingEvent: Event | undefined
  closingReason: DialogChangeReason | undefined
  showFocusTarget: HTMLElement | null
  hideFocusTarget: HTMLElement | null
  isTrigger(node: Node): boolean
  request(open: boolean, reason: DialogChangeReason, source?: Event, trigger?: HTMLElement): boolean
  complete(open: boolean): void
  syncBackdrop(): void
  setOpenChildDepth(child: Owner, depth: number): void
  syncNesting(): void
  updateNestingStyles(): void
}

export function Context(handle: Handle<DialogContextProps, Owner>): () => RemixNode
export function Portal(handle: Handle<DialogPortalProps>): () => RemixNode
export function SurfaceContext(handle: Handle<DialogSurfaceContextProps>): () => RemixNode
export const trigger: MixinFactory<HTMLButtonElement>
export const close: MixinFactory<HTMLButtonElement>
export const title: MixinFactory<HTMLElement>
export const description: MixinFactory<HTMLElement>
export const focusOnShow: MixinFactory<HTMLElement>
export const focusOnHide: MixinFactory<HTMLElement>
export const backdrop: MixinFactory<HTMLElement>
export const surface: MixinFactory<HTMLElement, [options?: DialogSurfaceOptions]>

export class DialogChangeEvent extends Event {
  readonly open: boolean
  readonly reason: DialogChangeReason
  readonly sourceEvent: Event | undefined
  constructor(open: boolean, reason: DialogChangeReason, sourceEvent?: Event)
}
declare global {
  interface HTMLElementEventMap {
    'rmx:dialog-change': DialogChangeEvent
  }
}
type Listener<T extends HTMLElement> = (event: Dispatched<DialogChangeEvent,T>, signal: AbortSignal) => void | Promise<void>
export function onDialogChange<T extends HTMLElement>(
  node: T, handler: Listener<T> | EventListenerObject, options?: boolean | AddEventListenerOptions
): () => void
export function onDialogChange<T extends HTMLElement>(
  handler: Listener<T>, capture?: boolean
): MixinDescriptor<T, ['rmx:dialog-change', Listener<T>, boolean?]>

/** Standalone controls for an existing DOM surface. */
type Settings = Omit<DialogContextProps, 'children'> & DialogSurfaceOptions & {
  triggers?: HTMLElement[]
  backdrop?: HTMLElement
  parent?: HTMLElement
  container?: HTMLElement
  focusOnShow?: HTMLElement
  focusOnHide?: HTMLElement
}
export function dialog(surface: HTMLElement, options?: Settings): DialogRef & {
  update(patch?: Partial<Settings>): void
  destroy(): void
}
