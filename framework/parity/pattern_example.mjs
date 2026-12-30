import {RoutePattern, getRoutePatternCaptures} from 'plasma/route-pattern'
import {joinPatterns} from 'plasma/route-pattern/join'
import {createHref} from 'plasma/route-pattern/href'
import {createMultiMatcher} from 'plasma/route-pattern/match'
import {descending} from 'plasma/route-pattern/specificity'

const album = RoutePattern.parse('/albums/:id')
const track = joinPatterns(album, 'tracks(/:number)')
const routes = createMultiMatcher()
routes.add('/albums/*path', 'album')
routes.add(track, 'track')

export function lookup(id, number) {
  const href = createHref(track, {id, number})
  const matches = routes.matchAll(href, {baseURL: 'https://music.example'})
  const best = matches.toSorted(descending)[0]
  return {href, page: best?.data, params: best?.params}
}

export const fields = getRoutePatternCaptures(track)
