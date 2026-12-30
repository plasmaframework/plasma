export * from './choice-controllers.js'
export type {ItemType, Navigation, Animation, State, Updates, Registration, MenuContextValue, Mixin, Listener}

import type {Handle, Dispatched, RemixNode, MixinDescriptor, MixinFactory, ElementProps} from '#ui-component'
import type {AnchorOptions} from './ui-anchor.js'

type ItemType = 'item'|'checkbox'|'radio'
type Navigation = 'next'|'previous'|'first'|'last'
type Animation = 'fade'|'none'
type State = 'idle'|'dismissing'|'selecting'
type Updates = Promise<AbortSignal>[]
export interface MenuSelectItem {
  checked?: boolean
  id: string
  label: string
  name: string
  type: ItemType
  value: string|null
}
export class MenuSelectEvent extends Event {
  readonly item: MenuSelectItem
  constructor(item: MenuSelectItem)
}
declare global { interface HTMLElementEventMap {'rmx:menu-select': MenuSelectEvent} }
export interface MenuProviderProps {
  children?: RemixNode
  label?: string
}
export interface MenuTriggerOptions extends AnchorOptions {}
export interface MenuContextTriggerOptions extends AnchorOptions {}
export interface SubmenuTriggerOptions {
  disabled?: boolean
  label?: string
  searchValue?: string|string[]
  value?: string
}
export interface MenuItemOptions extends SubmenuTriggerOptions {
  checked?: boolean
  name: string
  type?: 'radio'|'checkbox'
}
export interface MenuPopoverContextProps {children?: RemixNode}
export interface MenuPortalProps extends MenuPopoverContextProps {container?: HTMLElement|null}
interface Registration extends Omit<MenuItemOptions, 'name'|'type'|'label'> {
  name?: string
  type: ItemType
  id: string
  submenu?: MenuContextValue
  readonly hidden: boolean
  readonly label: string
  readonly node: HTMLElement
}
interface MenuContextValue {
  readonly activeId: string|undefined
  readonly closeAnimation: Animation
  readonly flashingChecked: boolean|undefined
  readonly flashingId: string|undefined
  readonly isOpen: boolean
  readonly isRoot: boolean
  readonly label: string|undefined
  readonly listId: string
  readonly parent: MenuContextValue|undefined
  readonly root: MenuContextValue
  readonly state: State
  readonly surfaceNode: HTMLElement|undefined
  readonly triggerNode: HTMLElement|undefined
  readonly triggerId: string|undefined
  activateActive: () => Promise<void>
  activateItem: (id: string) => Promise<void>
  allowsPointer: (event: PointerEvent) => boolean
  closeAll: (options?: {focusRoot?: boolean}) => Promise<void>
  closeBranch: (options?: {focusTrigger?: boolean}) => Promise<void>
  closeSync: (updates: Updates, options?: {animation?: Animation}) => void
  consumePointerLeaveClearSuppression: () => boolean
  finishDismissalSync: (updates: Updates) => void
  getOpenChild: () => MenuContextValue|undefined
  hasOpenChild: () => boolean
  highlight: (id: string|null, options?: {focus?: boolean}) => void
  highlightSearchMatch: (text: string) => void
  navigate: (strategy: Navigation) => void
  openActiveSubmenu: () => Promise<void>
  open: (options?: {focus?: boolean, strategy?: 'first'|'last'|'list'|'none'}) => Promise<void>
  registerChild: (child: MenuContextValue) => void
  registerItem: (item: Registration) => void
  registerList: (node: HTMLElement) => void
  registerSurface: (node: HTMLElement) => void
  registerTrigger: (node: HTMLElement, id: string) => void
  suppressNextPointerLeaveClear: () => void
  startHoverAim: (source: HTMLElement|null, target: HTMLElement|null, event: PointerEvent) => boolean
  unregisterList: (node: HTMLElement) => void
  unregisterSurface: (node: HTMLElement) => void
  unregisterTrigger: (node: HTMLElement) => void
}

export function Context(handle: Handle<MenuProviderProps, MenuContextValue>): () => RemixNode
export function PopoverContext(handle: Handle<MenuPopoverContextProps, {owner: MenuContextValue}>): () => RemixNode
export function Portal(handle: Handle<MenuPortalProps>): () => RemixNode
type Mixin<A extends unknown[]> = MixinFactory<HTMLElement,A,ElementProps>
export const trigger: Mixin<[options?: MenuTriggerOptions]>
export const contextTrigger: Mixin<[options?: MenuContextTriggerOptions]>
export const popover: typeof import('./ui-popover.js').popover & Mixin<[]>
export const list: Mixin<[]>
export const item: Mixin<[options: MenuItemOptions]>
export const submenuTrigger: Mixin<[options: SubmenuTriggerOptions]>
type Listener<N extends HTMLElement> = (event: Dispatched<MenuSelectEvent,N>, signal: AbortSignal) => void|Promise<void>
export function onMenuSelect<N extends HTMLElement>(node: N, listener: Listener<N>|EventListenerObject,
  options?: AddEventListenerOptions | boolean): () => void
export function onMenuSelect<N extends HTMLElement>(handler: Listener<N>, capture?: boolean):
  MixinDescriptor<N,['rmx:menu-select', Listener<N>, boolean?]>

/** Attach a standalone controller to menu markup emitted by the Rust host. */
export function menu(root: HTMLElement, options?: {
  context?: boolean
  container?: HTMLElement
  position?: AnchorOptions
  label?: string
}): {destroy(): void}
