type Server = typeof import('./hot-server.js').__componentHmrServerRuntime__
type Callback = (...args: unknown[]) => unknown
type Handle = { signal: AbortSignal }
type State = Record<string, unknown>
interface Refresh {
  reconcileRoots(): void
  setComponentStalenessCheck(check: (component: Function) => boolean): void
}

/** Protocol used by transformed browser modules to preserve live instances. */
export const __componentHmrBrowserRuntime__: {
  getComponentModuleInvalidationMessage: Server['getComponentModuleInvalidationMessage']
  commitComponentModuleForHmr: Server['commitComponentModuleForHmr']
  getCurrentComponentForHmr: Server['getCurrentComponentForHmr']
  registerComponentForHmr: (refresh: Refresh, url: string, name: string, implementation: Callback,
    hash: string, wrapper: Function) => void
  getComponentHandleForHmr: (handle: unknown, url: string, name: string) => Handle
  getComponentHmrState: (handle: Handle) => State
  retainComponentHmrBinding: (state: State, name: string, get: () => unknown, set?: (value: unknown) => void) => void
  setupComponentForHmr: (handle: Handle, state: State, url: string, name: string, hash: string,
    setup: (state: State) => void, wrapper: Function) => boolean
  clearComponentHmrState: (handle: Handle) => void
  registerComponentInstanceForHmr: (handle: Handle, cleanup?: () => void) => void
  registerComponentRenderForHmr: (refresh: Refresh, url: string, name: string, handle: Handle,
    render: Callback, wrapper: Function) => void
  callComponentRenderForHmr: (handle: Handle, ...args: unknown[]) => unknown
  updateComponentModuleForHmr: (refresh: Refresh, url: string, mod: object) => void
}

export {}
