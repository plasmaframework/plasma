import type {Middleware,RequestContext,ContextKey} from './package-router.js'
import type {RemixNode} from './jsx-runtime.js'

export interface Renderer<Input=unknown,Init=ResponseInit>{
  (input:Input, init?:Init): Response | Promise<Response>
}
export type AnyRenderer=Renderer<never,never>
export const Renderer: ContextKey<AnyRenderer>
export type RenderFunction=(node:RemixNode, init?:ResponseInit)=>Response
export interface RenderOptions {
  /**
   * For trusted, finite frame producers only. Eagerly reads tails without
   * backpressure and waits for outstanding lookups and cleanup on abort.
   * Bound chunk counts and bytes at the source, provide only Uint8Array
   * chunks and guarantee cleanup settles. Live feeds can starve timers.
   */
  compatibility?: 'remix-3.5.0'
  assets?: {getScriptEntry(source:string):Promise<{
    href:string
    preloads:string[]
    importMap:{imports:Record<string,string>,scopes?:Record<string,Record<string,string>>}
  }>}
  onError?: (error:unknown)=>void
}
type Install<F extends AnyRenderer>=Middleware<{key:typeof Renderer,value:F,property:'render'}>
export function render(options?:RenderOptions):Install<RenderFunction>
export function renderWith<const F extends AnyRenderer>(factory:(context:RequestContext<any,any>)=>F):Install<F>

export {}
