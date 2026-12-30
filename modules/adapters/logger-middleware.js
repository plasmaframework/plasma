import { createContextKey } from './package-router.js'
import { createStyles } from './terminal.js'

export const Logger = createContextKey()

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
const pad = n => String(n).padStart(2, '0')
function timestamp(date) {
  const offset = date.getTimezoneOffset()
  const minutes = Math.abs(offset)
  const day = pad(date.getDate()) + '/' + months[date.getMonth()] + '/' + date.getFullYear()
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':')
  return day + ':' + time + (offset <= 0 ? ' +' : ' -') + pad(Math.floor(minutes / 60)) + pad(minutes % 60)
}

const methods = new Map([
  ['GET', 'green'], ['HEAD', 'green'], ['POST', 'cyan'], ['PUT', 'yellow'],
  ['PATCH', 'yellow'], ['DELETE', 'red'], ['OPTIONS', 'magenta']
])
function sizeColour(bytes) {
  if (!Number.isSafeInteger(bytes)) return
  if (bytes >= 1048576) return 'red'
  if (bytes >= 102400) return 'yellow'
  if (bytes >= 1024) return 'cyan'
}
function statusColour(status) {
  if (status >= 500) return 'red'
  if (status >= 400) return 'yellow'
  if (status >= 300) return 'cyan'
  if (status >= 200) return 'green'
}

export function logger(options = {}) {
  const { colors, format = '[%date] %method %path %status %contentLength', log = console.log } = options
  const styles = createStyles({ colors })
  const paint = (value, colour) => styles.enabled && colour ? styles[colour](value) : value
  return async (context, next) => {
    context.set(Logger, log, { property: 'logger' })
    const { request, url } = context
    const start = new Date()
    const response = await next()
    const duration = new Date().getTime() - start.getTime()
    const length = response.headers.get('Content-Length')
    // Resolve only requested fields. Unknown names cannot invoke inherited
    // methods or access properties on the request or the response.
    log(format.replace(/%(\w+)/g, (_, token) => {
      switch (token) {
        case 'date': return timestamp(start)
        case 'dateISO': return start.toISOString()
        case 'duration': return paint(String(duration), duration >= 1000 ? 'red' :
          duration >= 500 ? 'magenta' : duration >= 100 ? 'yellow' : 'green')
        case 'contentLength': return paint(length ?? '-', sizeColour(Number(length)))
        case 'contentType': return response.headers.get('Content-Type') ?? '-'
        case 'host': return url.host
        case 'hostname': return url.hostname
        case 'method': return paint(request.method, methods.get(request.method.toUpperCase()))
        case 'path': return url.pathname + url.search
        case 'pathname': return url.pathname
        case 'port': return url.port
        case 'protocol': return url.protocol
        case 'query':
        case 'search': return url.search
        case 'referer': return request.headers.get('Referer') ?? '-'
        case 'status': return paint(String(response.status), statusColour(response.status))
        case 'statusText': return response.statusText
        case 'url': return url.href
        case 'userAgent': return request.headers.get('User-Agent') ?? '-'
        default: return '-'
      }
    }))
    return response
  }
}
