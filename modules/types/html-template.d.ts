declare const brand: unique symbol

/** A rendered fragment. String(fragment) produces ordinary, untrusted text. */
export type SafeHtml = String & {readonly [brand]: true}
export declare function isSafeHtml(value: unknown): value is SafeHtml

type Content = string | number | boolean | null | undefined | SafeHtml | Content[]

export interface HtmlTemplateTag {
  /** Escape text in HTML content and quoted attributes. URL, script and CSS contexts need separate validation. */
  (parts: TemplateStringsArray, ...values: Content[]): SafeHtml
  /** Insert trusted markup without escaping it. */
  raw(parts: TemplateStringsArray, ...values: Content[]): SafeHtml
}

export declare const html: HtmlTemplateTag
export {}
