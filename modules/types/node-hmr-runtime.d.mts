type Data = null | boolean | number | string | Data[] | {[name: string]: Data}
type Change = {event: 'add' | 'change' | 'unlink', filePath: string}
type Event = {files?: string[]} & ({type: 'reload'} | {type: 'update', data: Record<string, Data>})
export interface BrowserHmrChannel {
  readonly url: string
  updateWatchedFiles(delta: {add: readonly string[], remove: readonly string[]}): void
  onFileEvents(handle: (events: readonly Change[]) => Promise<readonly Event[]>): () => void
  close(): void
}
export function emitServerReady(): void
export function createBrowserHmrChannel(): Promise<BrowserHmrChannel>

export {}
