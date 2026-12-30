import type {ElementProps, ElementType, Props, RemixNode} from './jsx-runtime.js'
import type {EntryComponent, FrameHandle, Handle} from './component.js'

export interface ImportMapData {
  imports?: Record<string, string | null>
  scopes?: Record<string, Record<string, string | null>>
  integrity?: Record<string, string>
}
export type ImportMapProps = Omit<Props<'script'>, 'children' | 'innerHTML' | 'integrity' | 'src' | 'type' | `data-${string}`> & {
  value: ImportMapData
}
export interface ResolveFrameContext {
  currentFrameSrc: string
  topFrameSrc: string
  nonce?: string
}
interface Entry {
  href: string
  exportName: string
  preloads?: readonly string[]
  importMap?: ImportMapData
}
type FrameOutput = string | ReadableStream<Uint8Array>
export interface ServerRenderOptions {
  /** Offline conversion of reviewed application templates only. */
  trustedMarkup?: 'remix-3.5.0'
  nonce?: string
  src?: string
  onError?: (error: unknown) => void
  onWarning?: (warning: string) => void
}
// Hosts can augment their string options without changing stream options.
export interface RenderToStringOptions extends ServerRenderOptions {}
export interface RenderToStreamOptions extends ServerRenderOptions {
  /**
   * Trusted, finite producers only. Migration mode reads tails eagerly,
   * even without consumer demand, and waits for outstanding work on abort.
   * Applications must supply only byte chunks, bound source size and
   * bound the number of chunks. Continuous reads can starve timers.
   * Raw tails pass through without validation.
   */
  compatibility?: 'remix-3.5.0'
  maxFrameBytes?: number
  frameSrc?: string | URL
  topFrameSrc?: string | URL
  signal?: AbortSignal
  resolveFrame?: (src: string, target?: string, context?: ResolveFrameContext) => FrameOutput | Promise<FrameOutput>
  resolveClientEntry?: (id: string, component: EntryComponent) => Entry | Promise<Entry>
}

type Key = string | number | bigint
interface UpdateQueue {
  enqueue(node: object, parent: ParentNode): void
}
interface VNode {
  type: ElementType
  props: ElementProps
  key?: Key
  _parent?: VNode
  _handle?: {
    frame: FrameHandle
    render(props: ElementProps): [RemixNode, Array<() => void>]
    remove(): Array<() => void>
    setScheduleUpdate(queue: UpdateQueue, node: object, parent: ParentNode): void
    getContextValue(): Record<string, never> | undefined
    isRemoved(): boolean
  }
}
export function createVNode(type: ElementType, props: ElementProps, key?: Key): VNode
export function ImportMap(handle: Handle<ImportMapProps>): () => RemixNode
export function renderToStream(node: RemixNode, options?: RenderToStreamOptions): ReadableStream<Uint8Array>
export function renderToString(node: RemixNode, options?: RenderToStringOptions): Promise<string>
// Keep the server's backing records out of the public .d.ts namespace.
export {}
