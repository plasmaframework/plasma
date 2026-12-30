type Setup = (...args: unknown[]) => unknown

/** Protocol used by the server component compiler and its generated wrappers. */
export const __componentHmrServerRuntime__: {
  getComponentModuleInvalidationMessage: (next: object, previous: object, components: readonly string[]) => string | null
  registerComponentForHmr: (url: string, name: string, implementation: Setup, wrapper: Function) => void
  commitComponentModuleForHmr: (batch: readonly Function[]) => void
  getCurrentComponentForHmr: (url: string, name: string, wrapper?: Function) => Setup
}

export {}
