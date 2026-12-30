import type {Dispatched, Handle, MixinFactory, RemixNode, MixinDescriptor} from '#ui-component'
import type {onTabsChange as subscribe, TabsChangeEvent} from './controls.js'
export * from './controls.js'

export type TabsActivationDirection = 'first' | 'last' | 'next' | 'previous'
export interface TabsRegisteredTab {
  disabled: boolean
  getTabNode(): HTMLButtonElement | null
  name: string
}
export interface TabsContextValue {
  readonly activeTab: string | null
  readonly disabled: boolean
  activateTab(name: string): void
  activateTabInDirection(name: string, direction: TabsActivationDirection): void
  getPanelId(name: string): string
  getTabId(name: string): string
  isActiveTab(name: string): boolean
  registerRoot(node: HTMLElement): void
  registerTab(tab: TabsRegisteredTab): void
  unregisterRoot(node: HTMLElement): void
}
export interface TabsContextProps {
  activeTab?: string
  children?: RemixNode
  defaultActiveTab?: string
  disabled?: boolean
  onActiveTabChange?: (activeTab: string) => void
}
export interface TabOptions {disabled?: boolean; name: string}
export interface TabPanelOptions {name: string}
export function Context(handle: Handle<TabsContextProps,TabsContextValue>): () => RemixNode
export const list: MixinFactory<HTMLElement>
export const panel: MixinFactory<HTMLElement, [options: TabPanelOptions]>
export const root: MixinFactory<HTMLElement>
export const tab: MixinFactory<HTMLButtonElement, [options: TabOptions]>
type Handler<N extends HTMLElement> = (event: Dispatched<TabsChangeEvent,N>, signal: AbortSignal) => void | Promise<void>
export const onTabsChange: typeof subscribe & (<N extends HTMLElement>(
  handler: Handler<N>,
  capture?: boolean
) => MixinDescriptor<N, ['rmx:tabs-change', Handler<N>, boolean?]>)
