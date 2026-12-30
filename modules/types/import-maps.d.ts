type Namespace = Record<string, unknown>

export function detectMultipleImportMapSupport(): Promise<boolean>
export function importModule(specifier: string, parentUrl?: string): Promise<Namespace>
export function importShim(specifier: string, parentUrl?: string): Promise<Namespace>
/** A separate preload registry can warm a linked URL without altering the live namespace. */
export function preloadShim(specifiers: string | readonly string[], parentUrl?: string,
  options?: { compatibility?: 'remix-3.5.0' }): Promise<void>

export {}
