import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const template = (name) =>
  readFileSync(resolve(process.cwd(), '../../shared', name + '.html'), 'utf8')
const shell = template('shell'),
  place = template('place')
const fill = (html, values) => html.replace(/@@(\w+)@@/g, (_, key) => values[key])
const escape = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const round = Math.round
const calendar = new Intl.DateTimeFormat('en-AU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})
function condition(code, day) {
  if (code === 0) return day ? ['sun', 'Sunny'] : ['moon', 'Clear']
  if (code <= 2) return [day ? 'part' : 'night', code === 1 ? 'Mostly clear' : 'Partly cloudy']
  if (code === 3) return ['cloud', 'Overcast']
  if (code <= 48) return ['cloud', 'Fog']
  if (code <= 57) return ['rain', 'Drizzle']
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['snow', 'Snow']
  if (code >= 95) return ['storm', 'Thunderstorms']
  return ['rain', code >= 80 ? 'Showers' : 'Rain']
}
function icon([key, label]) {
  return `<svg class="weather" role="img" aria-label="${label}"><use href="#${key}"/></svg>`
}
function clock(iso, minutes = false) {
  const h = Number(iso.slice(11, 13))
  return `${h % 12 || 12}${minutes ? iso.slice(13, 16) : ''} ${h < 12 ? 'am' : 'pm'}`
}
const minutes = (iso) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16))
function weekday(iso) {
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][
    new Date(iso.slice(0, 10) + 'T12:00Z').getUTCDay()
  ]
}
function renderPlace({ id, forecast, source }, city) {
  const { current: c, hourly: h, daily: d } = forecast
  const now = h.time.findIndex((t) => t.slice(0, 13) === c.time.slice(0, 13))
  if (now < 0 || now + 24 >= h.time.length) throw Error('Missing forecast hours')
  const current = condition(c.weather_code, c.is_day)
  const date = new Date(c.time.slice(0, 10) + 'T12:00Z')
  const stamp = calendar.format(date)
  const hours = []
  let best = -1,
    score = Infinity
  for (let i = now; i < now + 24; i++) {
    const temp = h.temperature_2m[i],
      rain = h.precipitation_probability[i]
    const value = rain + 0.6 * h.wind_speed_10m[i] + 2 * Math.abs(temp - 22)
    if (i > now && h.is_day[i] && value < score) {
      best = i
      score = value
    }
    const symbol = i === now ? current : condition(h.weather_code[i], h.is_day[i])
    hours.push(
      `<div class="hour"><span>${i === now ? 'Now' : clock(h.time[i])}</span>${icon(symbol)}<b>${round(i === now ? c.temperature_2m : temp)}°</b><small>${rain}%</small></div>`,
    )
  }
  const min = Math.min(...d.temperature_2m_min),
    max = Math.max(...d.temperature_2m_max)
  const width = Math.max(1, max - min)
  const days = d.time
    .map((date, i) => {
      const low = d.temperature_2m_min[i],
        high = d.temperature_2m_max[i]
      return `<div class="day"><b>${i === 0 ? 'Today' : weekday(date)}</b>${icon(condition(d.weather_code[i], true))}<small>${d.precipitation_probability_max[i]}%</small><span>${round(low)}°</span><i style="--x:${round(((low - min) / width) * 100)}%;--w:${round(((high - low) / width) * 100)}%"></i><b>${round(high)}°</b></div>`
    })
    .join('')
  const rise = minutes(d.sunrise[0]),
    set = minutes(d.sunset[0]),
    fraction = (minutes(c.time) - rise) / (set - rise)
  return fill(place, {
    id,
    name: escape(city.name),
    stamp: stamp + ' · ' + clock(c.time, true),
    temp: round(c.temperature_2m),
    icon: icon(current),
    condition: current[1],
    high: round(d.temperature_2m_max[0]),
    low: round(d.temperature_2m_min[0]),
    feels: round(c.apparent_temperature),
    humidity: c.relative_humidity_2m,
    wind: round(c.wind_speed_10m),
    hours: hours.join(''),
    days,
    slot:
      best < 0
        ? 'No daylight'
        : `${best >= 24 ? 'Tomorrow' : 'Today'} · ${clock(h.time[best])} – ${clock(h.time[best + 1])}`,
    tip:
      best < 0
        ? 'Check again later.'
        : `${round(h.temperature_2m[best])}° · ${h.precipitation_probability[best]}% chance of rain · ${round(h.wind_speed_10m[best])} km/h wind`,
    rise: clock(d.sunrise[0], true),
    set: clock(d.sunset[0], true),
    orb:
      fraction >= 0 && fraction <= 1
        ? `<i style="left:${round(100 * fraction)}%;top:${round(90 - 327 * fraction * (1 - fraction))}%"></i>`
        : '',
    source:
      (source === 'live'
        ? 'Open-Meteo forecast'
        : source === 'snapshot'
          ? 'Saved forecast'
          : 'Live data unavailable · saved forecast') +
      ' · ' +
      escape(c.time.replace('T', ' ')),
  })
}
export function renderPage({ cities, places, from, to, day, history: h, record: r, error }) {
  const multi = places.length > 1
  const ids = places.map((p) => p.id).join(',')
  const stats = [
    ['Days', h.count],
    ['Lowest', h.low + '°'],
    ['Highest', h.high + '°'],
    ['Average high', h.avgHigh + '°'],
    ['Rain', h.rain + ' mm'],
    ['Days ≥ 1 mm', h.wet],
  ]
  return fill(shell, {
    ids,
    single: '/?places=' + places[0].id,
    current: multi ? 'false' : 'page',
    comparing: multi ? 'page' : 'false',
    warning: error ? `<p role="alert">${escape(error)}</p>` : '',
    mode: multi ? 'multi' : 'single',
    cards: places
      .map((p) =>
        renderPlace(
          p,
          cities.find((c) => c.id === p.id),
        ),
      )
      .join(''),
    from,
    to,
    day,
    count: h.count,
    summary: stats.map(([label, value]) => `<div>${label}<b>${value}</b></div>`).join(''),
    version: r.version,
    body: escape(r.body),
    disabled: r.version ? '' : 'disabled',
    reading: `${r.low}° – ${r.high}° · ${r.rain} mm rain`,
    cities: cities
      .map(
        (c) =>
          `<div class="choice" data-city="${c.id}"><label><input type="checkbox" value="${c.id}"><span>${escape(c.name)}<small>${escape(c.region)}</small></span></label><a href="/?places=${c.id}">${escape(c.name)}<small>${escape(c.region)}</small></a><button class="round star" data-save="${c.id}" aria-label="Save ${escape(c.name)}" aria-pressed="false"><svg class="icon"><use href="#heart"/></svg></button></div>`,
      )
      .join(''),
  })
}
