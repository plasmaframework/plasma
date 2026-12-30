import type {Handle,MixinFactory,RemixNode,TypedEventTarget} from '#ui-component'

export interface ToastAddOptions<Data = unknown> {
  id?: string
  title?: RemixNode
  description?: RemixNode
  announcement?: string
  data?: Data
  timeout?: number
}
export interface ToastItem<Data = unknown> extends Readonly<ToastAddOptions<Data>> {
  readonly id: string
  readonly revision: number
}
export interface ToastManager<Data = unknown> extends TypedEventTarget<{change: Event}> {
  readonly items: readonly ToastItem<Data>[]
  add(options: ToastAddOptions<Data>): string
  close(id: string): void
  closeAll(): void
}
export interface ToastContextProps<Data = unknown> {
  manager: ToastManager<Data>
  limit?: number
  children: (items: readonly ToastItem<Data>[]) => RemixNode
}
export interface ToastRootOptions {label: string}
export interface ToastItemContextProps {value: string; children?: RemixNode}
export interface ToastItemOptions {countdown?: boolean}

type Part = 'title' | 'description'
interface ItemState {
  readonly id: string
  readonly titleId: string | undefined
  readonly descriptionId: string | undefined
  registerPart(part: Part, node: HTMLElement, signal: AbortSignal): void
  updatePart(part: Part, node: HTMLElement): void
}
export function createToastManager<Data = unknown>(): ToastManager<Data>
export function Context<Data = unknown>(handle: Handle<ToastContextProps<Data>>): () => RemixNode
export function ItemContext(handle: Handle<ToastItemContextProps,ItemState>): () => RemixNode
export const root: MixinFactory<HTMLElement,[options: ToastRootOptions]>
export const item: MixinFactory<HTMLElement,[options?: ToastItemOptions]>
export const title: MixinFactory<HTMLElement>
export const description: MixinFactory<HTMLElement>
export const close: MixinFactory<HTMLButtonElement>

interface Parts {
  host: HTMLElement
  heading: HTMLDivElement
  description: HTMLDivElement
  close: HTMLButtonElement
}
interface RegionOptions<Data> extends ToastItemOptions {
  label?: string
  limit?: number
  render?(item: ToastItem<Data>, parts: Parts): void
}
/** Bind a server-rendered region directly without a component runtime. */
export function mountToasts<Data>(region: HTMLElement, manager: ToastManager<Data>, options?: RegionOptions<Data>): {
  limit(value?: number): void
  destroy(): void
}
