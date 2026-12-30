/** Build an empty Fetch response. A caller-supplied Location header takes precedence. */
export declare function createRedirectResponse(location: string | URL, init?: number | ResponseInit): Response
export {createRedirectResponse as redirect}

export {}
