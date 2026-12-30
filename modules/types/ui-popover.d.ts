export * from './choice-controllers.js'
export type {AnchorRef, HostMixin, ControllerOptions}

import type {Handle, RemixNode, MixinFactory, ElementProps} from '#ui-component'
import type {AnchorOptions, AnchorTarget} from './ui-anchor.js'

interface AnchorRef {
  source?: HTMLElement
  target: AnchorTarget
  options: AnchorOptions
}
export type PopoverContext = {
  hideFocusTarget: HTMLElement | null
  showFocusTarget: HTMLElement | null
  surface: HTMLElement | null
  anchor: AnchorRef | null
}
export type PopoverProps = {children?: RemixNode}
export interface PopoverPortalProps {
  children?: RemixNode
  container?: HTMLElement | null
}
export interface PopoverSurfaceContextProps {children?: RemixNode}
export type PopoverHideRequest = {
  reason: 'escape-key' | 'outside-click'
  target?: Node | null
}
export type PopoverSurfaceOptions = {
  open: boolean
  onHide: (request?: PopoverHideRequest) => void
  closeOnAnchorClick?: boolean
  ignoreOutsideClick?: (target: Node) => boolean
  restoreFocusOnHide?: boolean
  stopOutsideClickPropagation?: boolean
}
export function Context(handle: Handle<PopoverProps, PopoverContext>): () => RemixNode
export function Portal(handle: Handle<PopoverPortalProps>): () => RemixNode
export function SurfaceContext(handle: Handle<PopoverSurfaceContextProps, {owner: PopoverContext}>): () => RemixNode
type HostMixin<T extends unknown[]> = MixinFactory<HTMLElement, T, ElementProps>
export const anchor: typeof import('./ui-anchor.js').anchor & HostMixin<[options: AnchorOptions]>
export const surface: HostMixin<[options: PopoverSurfaceOptions]>
export const focusOnHide: HostMixin<[]>
export const focusOnShow: HostMixin<[]>

/** Direct DOM controller, also available without a component renderer. */
type ControllerOptions = Partial<PopoverSurfaceOptions> & {
  target: AnchorTarget
  source?: HTMLElement
  position?: AnchorOptions
  container?: HTMLElement
  focusOnHide?: HTMLElement
  focusOnShow?: HTMLElement
  closeOnEscape?: boolean
  closeOnOutsideClick?: boolean
  lockScroll?: boolean
}
export function popover(surface: HTMLElement, options: ControllerOptions): {
  readonly open: boolean
  show(): void
  hide(restore?: boolean): void
  leave(reverse?: boolean): void
  update(options: Partial<ControllerOptions>): void
  destroy(): void
}
