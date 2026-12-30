import type {SafeHtml} from './html-template.js'

type DocumentBody = string | SafeHtml | Blob | BufferSource | ReadableStream<Uint8Array>
type DocumentInit = ResponseInit & {
  /** Drain immediately for trusted, finite byte streams. Omit to respect backpressure. */
  compatibility?: 'remix-3.5.0'
}

/** Add a document type where needed and default to UTF-8 HTML. */
export declare function createHtmlResponse(body: DocumentBody, init?: DocumentInit): Response
export {}
