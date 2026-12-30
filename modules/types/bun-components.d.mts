/** Server component transform for the Bun development supervisor. */
export default function components(
  source: string, context: { readonly moduleUrl: string }
): { code: string, map: string | null } | undefined

export {}
