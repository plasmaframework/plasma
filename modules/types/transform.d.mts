/** Stable identity and import prefix used by the development compiler. */
export interface BrowserComponentsHmrTransformOptions {
  moduleUrl: string
  importSource: string
  sourceMap?: boolean
}
export interface ServerComponentsHmrTransformOptions extends BrowserComponentsHmrTransformOptions {}

export interface ComponentsHmrTransformResult {
  code: string
  componentNames: string[]
  map: string | null
  transformed: boolean
}
export function transformComponentsForBrowser(
  source: string, options: BrowserComponentsHmrTransformOptions
): ComponentsHmrTransformResult
export function transformComponentsForServer(
  source: string, options: ServerComponentsHmrTransformOptions
): ComponentsHmrTransformResult

export {}
