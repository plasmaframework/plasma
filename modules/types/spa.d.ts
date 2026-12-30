import type {AppRuntime,RemixNode} from './component.js'
import type {Middleware,RequestContext} from './package-router.js'

export interface Render {
  (node: RemixNode, init?: ResponseInit): Response
}
export const Renderer: typeof import('./render-middleware.js').Renderer
export interface RenderContext {
  url: URL
  get(key: typeof Renderer): Render | undefined
  set(key: typeof Renderer, render: Render, options: {property: 'render'}): void
}
export interface RenderTransform {
  (node: RemixNode, context: RequestContext): RemixNode
}
export interface Router {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
}
export interface RunOptions {
  fallback?: RemixNode
}
export interface Runtime extends AppRuntime {}
type RenderMiddleware = Middleware<{key:typeof Renderer,value:Render,property:'render'}>
export function render(transform?: RenderTransform): RenderMiddleware &
  (<T>(context: RenderContext, next: () => T) => T)
export function run(router: Router, options?: RunOptions): Runtime

export {}
