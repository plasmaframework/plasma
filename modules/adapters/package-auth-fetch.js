// Keep the same limits as the Rust provider client. Never follow a redirect
// carrying a client secret, authorisation code or bearer token.
const bodyLimit = 4 * 1024 * 1024

export function field(object,key) {
  return object != null && Object.hasOwn(object,key) ? object[key] : undefined
}

export function present(value) {
  return typeof value === 'string' && value.length !== 0
}

async function readProviderBody(body) {
  if (!body) return {}
  const decoder = new TextDecoder('utf-8',{fatal:true})
  let size = 0, text = ''
  function decode(bytes,stream) {
    try {
      return decoder.decode(bytes,{stream})
    } catch {
      throw new Error('OAuth provider returned invalid UTF-8.')
    }
  }
  for await (const bytes of body) {
    size += bytes.byteLength
    if (size > bodyLimit) throw new Error('Provider response exceeds 4 MiB')
    text += decode(bytes,true)
  }
  text += decode(undefined,false)
  // Match Node Fetch's BOM handling without replacing corrupt identity bytes.
  if (text.startsWith('\uFEFF')) text = text.slice(1)
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    // Engine syntax errors can quote credentials from the response.
    throw new SyntaxError('Invalid OAuth provider JSON.')
  }
}

export function providerURL(input) {
  let url
  try {
    url = new URL(input)
  } catch {
    // Engines may attach the full input (including userinfo) to a URL error.
    throw new TypeError('Invalid OAuth request URL.')
  }
  if (url.username || url.password) throw new TypeError('OAuth request URL must not contain credentials.')
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new TypeError('OAuth request URL must use HTTP or HTTPS.')
  }
  return url
}

export async function fetchJSON(input,fallback,headers,body) {
  const url = providerURL(input)
  if (headers?.Authorization && /[^\t\x20-\x7e\x80-\xff]/.test(headers.Authorization)) {
    throw new TypeError('Invalid OAuth request header.')
  }
  const response = await fetch(url,{
    method:body ? 'POST' : 'GET',headers,body,redirect:'manual',signal:AbortSignal.timeout(15_000)
  })
  const data = await readProviderBody(response.body)
  const description = field(data,'error_description')
  const error = field(data,'error')
  if (!response.ok || typeof description === 'string' || typeof error === 'string') {
    throw new Error([description,error,field(data,'message')].find(present) ?? fallback)
  }
  return data
}

export async function exchange(endpoint,client,basic,grant,previous) {
  const body = new URLSearchParams(grant)
  const headers = {Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'}
  if (basic) {
    headers.Authorization = 'Basic ' + btoa(client.clientId + ':' + client.clientSecret)
  } else {
    body.set('client_id',client.clientId)
    body.set('client_secret',client.clientSecret)
  }
  const fallback = previous ? 'OAuth refresh token exchange failed.' : 'OAuth token exchange failed.'
  const data = await fetchJSON(endpoint,fallback,headers,body)
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Expected OAuth provider to return a JSON object.')
  }
  const accessToken = field(data,'access_token')
  if (!present(accessToken)) throw new Error('OAuth token response did not include an access token.')

  // Refresh responses may omit all but the replacement access token. Keep
  // application-specific fields and never mutate the incoming token bundle.
  function optional(wire,key) {
    const value = field(data,wire)
    return typeof value === 'string' ? value : field(previous,key)
  }
  let expiresAt = field(previous,'expiresAt')
  const seconds = field(data,'expires_in')
  if (typeof seconds === 'number') {
    expiresAt = new Date(Date.now() + seconds * 1000)
    if (!Number.isFinite(expiresAt.getTime())) {
      throw new Error('OAuth token expiry is outside the JavaScript Date range.')
    }
  }
  const scope = field(data,'scope')
  return {
    ...previous,accessToken,
    refreshToken:optional('refresh_token','refreshToken'),
    tokenType:optional('token_type','tokenType'),
    expiresAt,
    scope:present(scope) ? scope.split(/[,\s]+/).filter(Boolean) : field(previous,'scope'),
    idToken:optional('id_token','idToken')
  }
}
