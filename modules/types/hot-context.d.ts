// Shared declaration for supervised server and browser modules.
type ModuleValue = Readonly<Record<string, unknown>> & { readonly [Symbol.toStringTag]: 'Module' }
type Hook<T> = (value: T) => void | Promise<void>
type Changes = Record<string, unknown>

interface DevelopmentContext {
  readonly data: Changes
  accept(handler?: Hook<ModuleValue>): void
  accept(path: string, handler?: Hook<ModuleValue>): void
  accept(paths: readonly string[], handler?: Hook<(ModuleValue | undefined)[]>): void
  dispose(handler: Hook<Changes>): void
  invalidate(reason?: string): void
  on(name: string, handler: Hook<unknown>): void
}

declare global {
  interface ImportMeta {
    readonly hot?: DevelopmentContext
  }
}
export {}
