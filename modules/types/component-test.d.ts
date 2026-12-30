import type {createRoot, RemixNode, VirtualRoot, VirtualRootOptions} from './component.js'
export interface RenderOptions extends VirtualRootOptions {container?: HTMLElement}
export interface RenderResult {
  readonly container: HTMLElement
  readonly root: VirtualRoot
  $(selector: string): HTMLElement | null
  $$(selector: string): NodeListOf<HTMLElement>
  act(fn: () => unknown): Promise<void>
  cleanup(): void
}
export function render(node: RemixNode, options?: Parameters<typeof createRoot>[1] & Pick<RenderOptions,'container'>): RenderResult

export {}
