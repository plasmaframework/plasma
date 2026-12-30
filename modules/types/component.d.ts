import type {ElementProps, ElementType, Props, RemixElement, RemixNode, Renderable} from './jsx-runtime.js'
export {Fragment, type ElementProps, type ElementType, type Props, type RemixElement, type RemixNode, type Renderable} from './jsx-runtime.js'

type Awaitable<T> = T | Promise<T>
type Render = () => RemixNode
type Component<P, C> = (handle: Handle<P, C>) => Render
type ComponentType = ((...args: never[]) => unknown) & {readonly name?: string}
type NoContext = Record<string, never>
type Provided<T> = T extends Component<any, infer C> ? C :
  T extends (handle: Handle<any, infer C>, ...args: any[]) => unknown ? C : never
type EventName<M> = Extract<keyof M, string>
type Listeners<M> = {[K in keyof M]: (event: M[K]) => void}
export class TypedEventTarget<M> extends EventTarget {
  addEventListener<K extends EventName<M>>(type: K, listener: Listeners<M>[K], options?: AddEventListenerOptions): void
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void
  removeEventListener<K extends EventName<M>>(type: K, listener: Listeners<M>[K], options?: EventListenerOptions): void
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions): void
}
export type Task = (signal: AbortSignal) => void
export interface Context<C> {
  set(value: C): void
  get<T>(provider: T): Provided<T>
  get(key: ElementType | symbol): unknown
}
export interface Handle<P = Record<string, never>, C = NoContext> {
  id: string
  props: P
  context: Context<C>
  readonly signal: AbortSignal
  frame: FrameHandle
  frames: {readonly top: FrameHandle; get(name: string): FrameHandle | undefined}
  update(): Promise<AbortSignal>
  queueTask(task: Task): void
}
export type SerializablePrimitive = string | number | boolean | undefined | null
export type SerializableArray = SerializableValue[]
export interface SerializableObject {[key: string]: SerializableValue}
export type SerializableValue = SerializablePrimitive | SerializableObject | SerializableArray | RemixNode
type Executable = ((...args: never[]) => unknown) | (abstract new (...args: never[]) => object)
type Transport<T> = T extends SerializableValue ? T :
  T extends Executable ? never : T extends object ? keyof T extends never ? never : SerializableProps<T> : never
export type SerializableProps<P extends object = SerializableObject> =
  P extends SerializableObject ? P : {[K in keyof P]: Transport<P[K]>}
export type EntryComponent<P extends object = {}, C = NoContext> =
  [P] extends [SerializableProps<P>] ? Component<P,C> & {$entry: true; $entryId: string} : never
export function clientEntry<P extends object = {}, C = NoContext>(id: string,
  setup: Component<P,C> & ([P] extends [SerializableProps<P>] ? unknown : never)): EntryComponent<P,C>
// Spreading the trusted wrapper produces ordinary data without the brand.
declare class HTMLBrand {private readonly value: string}
export interface UnsafeHTML extends HTMLBrand {}
export function unsafeHTML(value: string): UnsafeHTML
export function readUnsafeHTML(value: unknown): string | undefined
export function createElement(type: ElementType, props?: ElementProps, ...children: unknown[]): RemixElement
export interface PortalProps {container?: HTMLElement; children?: RemixNode}
export function Portal(handle: Handle<PortalProps>): Render
export interface FrameProps {
  name?: string
  src: string
  loading?: 'eager' | 'lazy'
  fallback?: Renderable
  on?: Record<string,(event: Event, signal: AbortSignal) => Awaitable<void>>
}
export function Frame(handle: Handle<FrameProps, FrameHandle>): Render
export type FrameContent = string | ReadableStream<Uint8Array> | RemixNode
export interface FrameReloadOptions {src?: string; method?: string; body?: FormData; encType?: string}
type Trigger = HTMLFormElement | HTMLAnchorElement | HTMLAreaElement | SVGAElement
interface Submission {
  readonly method: string
  readonly encType: string | null
  readonly formData: FormData | null
  readonly submitter: HTMLElement | null
  readonly element: Trigger | null
}
export interface FrameReloadStartEvent extends Event, Submission {
  readonly src: string
  readonly finished: Promise<AbortSignal>
}
export type FrameHandleEventMap = {reloadStart: FrameReloadStartEvent; reloadComplete: Event}
export interface FrameHandle extends TypedEventTarget<FrameHandleEventMap> {
  src: string
  $runtime?: unknown
  reload(options?: FrameReloadOptions): Promise<AbortSignal>
  replace(content: FrameContent): Promise<void>
}
export interface FrameCommitContext {response: Response; signal: AbortSignal; to: string}
export type FrameCommit = (commit: () => Promise<void>, context: FrameCommitContext) => Awaitable<void>
export interface ResolveFrameOptions {
  navigationType?: NavigationType
  from?: NavigationHistoryEntry
  target?: string
  method?: string
  encType?: string
  formData?: FormData
  signal?: AbortSignal
}
export type ResolveFrame = (src: string, options?: ResolveFrameOptions) => Awaitable<FrameContent | Response>
export type LoadModule = (url: string, exportName: string) => Awaitable<Function>
export interface DefaultResolveFrameOverrides {
  fetch?(url: string, init: RequestInit): Promise<Response>
  commit?: FrameCommit
}
export function defaultResolveFrame(src: string, options?: ResolveFrameOptions, overrides?: DefaultResolveFrameOverrides): Promise<Response>
export type ComponentErrorEvent = ErrorEvent & {readonly error: unknown}
export type AppRuntimeEventMap = {error: ComponentErrorEvent}
export interface RunInit {
  /** Forward the selected component lifetime policy to hydrated roots. */
  compatibility?: 'remix-3.5.0'
  loadModule: LoadModule
  resolveFrame?: ResolveFrame
  processClientEntryPreloads?: (urls: string[]) => Awaitable<string[]>
  prefetch?: PrefetchFrame
}
export interface AppRuntime extends TypedEventTarget<AppRuntimeEventMap> {
  frames: Handle['frames']
  ready(): Promise<void>
  flush(): void
  dispose(): void
}
export function run(init: RunInit): AppRuntime
export const spaResponse: {
  create(node: RemixNode, init?: ResponseInit): Response
  finalize(response: Response, redirectedTo?: string): Response
}
type Job = () => void
type Phase = 'beforeUpdate' | 'commit'
// Only the reconciler creates mounted instances. An ordinary JSX element
// or server node has no live update function to enqueue.
declare const mounted: unique symbol
interface MountedComponent {
  readonly [mounted]: true
  type: ComponentType
  props: Record<string,unknown>
  key?: string | number | bigint
}
export interface Scheduler {
  enqueue(vnode: MountedComponent, domParent: ParentNode): void
  enqueueWork(tasks: Job[]): void
  enqueueCommitPhase(tasks: Job[]): void
  enqueueTasks(tasks: Job[]): void
  addEventListener(type: Phase, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void
  removeEventListener(type: Phase, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void
  dequeue(): void
}
export function createScheduler(doc?: Document, target?: EventTarget): Scheduler
type StyleSource = ParentNode | Iterable<Node>
interface StyleManager {
  insert(selector: string, css: string): void
  remove(selector: string): void
  has(selector: string): boolean
  getGeneration(): number
  reset(): void
  adoptServerStyles(source: StyleSource): Set<string>
  selectors(): IterableIterator<string>
  dispose(): void
}
export interface VirtualRootOptions {
  /** Match Remix 3.5.0 signal lifetimes and partial output on failed updates. */
  compatibility?: 'remix-3.5.0'
  frame?: FrameHandle
  frames?: Handle['frames']
  frameInit?: {src?: string; resolveFrame: ResolveFrame; loadModule?: LoadModule}
  getContext?: (component: ComponentType) => unknown
  scheduler?: Scheduler
  hydrationId?: string
  styleManager?: StyleManager
}
// Plasma also accepts existing lightweight style hooks at the call site.
type RootWithStyleHooks = Omit<VirtualRootOptions,'styleManager'> & {
  styleManager: Pick<StyleManager,'insert' | 'remove'> & {
    getGeneration?(): number
    adoptServerStyles?(source: StyleSource): void
  }
}
export type VirtualRootEventMap = {error: ComponentErrorEvent}
export interface VirtualRoot extends TypedEventTarget<VirtualRootEventMap> {
  render(node: RemixNode): void
  flush(): void
  reconcile(): void
  dispose(): void
}
export function createRoot(container: HTMLElement, options?: VirtualRootOptions | RootWithStyleHooks): VirtualRoot
export function createRangeRoot(range: [Node, Node], options?: VirtualRootOptions | RootWithStyleHooks): VirtualRoot
export function reconcileRoots(): void
export function setComponentStalenessCheck(check: ((type: Function) => boolean) | null): void

export type Dispatched<E extends Event, N extends EventTarget> = Omit<E, 'currentTarget'> & {currentTarget: N}
export interface LayoutAnimationConfig {duration?: number; easing?: string; size?: boolean}
export interface HostProps<N extends EventTarget> {
  key?: any
  children?: RemixNode
  mix?: MixInput<N>
  innerHTML?: UnsafeHTML
}
export const toMixin: unique symbol
export interface MixinOptions {ssr?: boolean}
type Placement<N> = Event & {node: N; parent: ParentNode; key?: string | number | bigint}
interface MixinEvents<N> {
  insert: Placement<N>
  reclaimed: Placement<N>
  beforeUpdate: Event & {node: N}
  commit: Event & {node: N}
  beforeRemove: Event & {persistNode(cleanup: (signal: AbortSignal) => Awaitable<void>): void}
  remove: Event
}
type HostPatch<N extends EventTarget, P extends ElementProps> =
  Omit<P, 'children' | 'outerHTML' | 'innerHTML' | 'srcDoc' | 'srcdoc' | 'mix'> &
  {mix?: MixInput<N, P>}
type HostElement<N extends EventTarget, P extends ElementProps> =
  ((host: Pick<Handle,'update'>, setup: unknown) => (props: HostPatch<N,P>) => RemixElement)
  & {__rmxMixinElementType: string}
export interface MixinHandle<out N extends EventTarget = Element, P extends ElementProps = ElementProps>
    extends TypedEventTarget<MixinEvents<N>> {
  id: string
  frame: FrameHandle
  signal: AbortSignal
  context: Pick<Context<NoContext>, 'get'>
  element: HostElement<N,P>
  update(): Promise<AbortSignal>
  queueTask(fn: (node: N, signal: AbortSignal) => void): void
}
type MixinResult<N extends EventTarget, P extends ElementProps> =
  void | RemixElement | HostElement<N,P> | MixInput<N,P>
type MixinRenderer<N extends EventTarget, A extends unknown[], P extends ElementProps> =
  (...args: [...A, P]) => MixinResult<N,P>
export type MixinType<N extends EventTarget = Element, A extends unknown[] = [], P extends ElementProps = ElementProps> =
  (handle: MixinHandle<N,P>, tag: string) => void | MixinRenderer<N,A,P>
export interface MixinDescriptor<in N extends EventTarget = Element, A extends unknown[] = [], P extends ElementProps = ElementProps> {
  type: <Bound extends N>(handle: MixinHandle<Bound,P>, tag: string) => void | MixinRenderer<Bound,A,P>
  args: A
  readonly __node?: (node: N) => void
}
// An element-specific factory also specialises its callback parameters.
// For example, a ref on an input receives HTMLInputElement rather than Element.
type Bind<T, Base, Host> = T extends (...args: infer A) => infer R
  ? (...args: BindArgs<A,Base,Host>) => Bind<R,Base,Host>
  : [T,Base] extends [Base,T] ? Host : T
type BindArgs<A extends unknown[], Base, Host> = {[I in keyof A]: Bind<A[I],Base,Host>}
export type MixinFactory<N extends EventTarget = Element, A extends unknown[] = [], P extends ElementProps = ElementProps> =
  <Bound extends N = N>(...args: BindArgs<A,N,Bound>) => MixinDescriptor<Bound,BindArgs<A,N,Bound>,P>
interface Applied<in N extends EventTarget, P extends ElementProps> {
  type: (handle: MixinHandle<N,P>, tag: string) => unknown
  args: readonly unknown[]
  readonly __node?: (node: N) => void
}
export type MixValue<N extends EventTarget = Element, P extends ElementProps = ElementProps> =
  Applied<N,P> | readonly Applied<N,P>[]
export interface Mixable<in N extends EventTarget = Element, P extends ElementProps = ElementProps> {
  [toMixin](): MixInput<N,P>
}
type Nested<T, Depth extends 0[] = [0,0,0,0,0]> =
  T | false | 0 | 0n | '' | null | undefined |
  (Depth extends [0,...infer Rest extends 0[]] ? readonly Nested<T,Rest>[] : never)
export type MixInput<N extends EventTarget = Element, P extends ElementProps = ElementProps> =
  Nested<Applied<N,P> | Mixable<N,P>>
export function createMixin<N extends EventTarget = Element, A extends unknown[] = [], P extends ElementProps = ElementProps>(
  setup: MixinType<N,A,P>, options?: MixinOptions): MixinFactory<N,A,P>
export type RefCallback<N extends EventTarget> = (node: N, signal: AbortSignal) => void
export const ref: MixinFactory<Element, [callback: RefCallback<Element>]>
type Events<N> = N extends HTMLElement ? HTMLElementEventMap : N extends SVGSVGElement ? SVGSVGElementEventMap
  : N extends SVGElement ? SVGElementEventMap : ElementEventMap
// Distribute before replacing currentTarget. Omit on the whole union would
// lose the fields needed to distinguish keyboard and pointer events.
type HostEvent<E,N extends Element> = E extends Event ? Dispatched<E,N> : never
type Handler<N extends Element, K extends keyof Events<N>> =
  (event: HostEvent<Events<N>[K],N>, signal: AbortSignal) => Awaitable<void>
export function on<N extends Element = Element, K extends EventName<Events<N>> = EventName<Events<N>>>(
  name: K, callback: Handler<N,K>, capture?: boolean): MixinDescriptor<N,[K, Handler<N,K>, boolean?]>
export const link: MixinFactory<HTMLElement,[href: string, options?: NavigationOptions]>
export function attrs<N extends EventTarget = Element, P extends ElementProps = ElementProps>(
  defaults: Partial<P>): MixinDescriptor<N,[Partial<ElementProps>]>
type CSSValue = string | number | null | undefined
type CSSFields = {
  [K in keyof CSSStyleDeclaration as CSSStyleDeclaration[K] extends Function ? never : K]?: CSSValue
}
// Nested selectors and at-rules accept another declaration block. A known
// property such as color still takes a scalar at every level.
interface Styles extends CSSFields {[name: string]: CSSValue | Styles}
export type CSSMixinDescriptor = MixinDescriptor<Element,[styles: Styles]>
export const css: MixinFactory<Element,[styles: Styles]>

type Reset = 'manual' | 'after-transition' | boolean | undefined
export interface UpdateUrlOptions {history?: 'push' | 'replace'; signal?: AbortSignal}
export interface NavigationOptions extends Pick<UpdateUrlOptions,'history'> {
  src?: string; target?: string; resetScroll?: Reset; resetFocus?: Reset
}
export interface NavigationEvent extends Event {
  readonly to: string
  readonly from: NavigationHistoryEntry
  readonly method: string
  readonly element: Trigger | null
  readonly submitter?: HTMLElement
  readonly encType?: string
  readonly formData?: FormData
  readonly frameSrc: string
  readonly frameTarget: string | undefined
  readonly navigationType: NavigationType
  readonly finished: Promise<AbortSignal>
}
declare global {
  interface GlobalEventHandlersEventMap {
    'rmx:navigation': NavigationEvent
  }
}
export function navigate(href: string, options?: NavigationOptions): Promise<void>
export function updateUrl(href: string, options?: UpdateUrlOptions): Promise<AbortSignal>
export interface PrefetchAnchorOptions {signal?: AbortSignal}
export interface PrefetchOptions extends PrefetchAnchorOptions {target?: string}
export interface PrefetchFrameOptions extends PrefetchOptions {element?: Element}
export type PrefetchFrame = (src: string, options?: PrefetchFrameOptions) => void
export interface PrefetchFrameReference {
  readonly src: string
  readonly target?: string
  readonly loading: 'lazy' | 'eager'
  readonly fallback: boolean
}
export interface PrefetchReferences {
  assets?: readonly Element[]
  frames?: readonly Pick<PrefetchFrameReference,'src' | 'target'>[]
}
export interface ProcessFrameContext extends Required<Omit<PrefetchFrameOptions,'element' | 'target'>> {
  src: string
  target: string | undefined
  readonly element: Element | undefined
  response: Response
  fragment: DocumentFragment
  assets: readonly Element[]
  frames: readonly PrefetchFrameReference[]
}
export interface DefaultPrefetchOverrides extends Pick<DefaultResolveFrameOverrides,'fetch'> {
  processFrame?(select: (refs?: PrefetchReferences) => Promise<void>, context: ProcessFrameContext): Awaitable<void>
}
export function prefetch(anchor: HTMLAnchorElement, options?: PrefetchAnchorOptions): void
export function prefetch(src: string, options?: PrefetchOptions): void
export function prefetch(src: string | HTMLAnchorElement, options?: PrefetchAnchorOptions): void
export function defaultPrefetch(src: string, options?: PrefetchFrameOptions, overrides?: DefaultPrefetchOverrides): Promise<void>

export {}
