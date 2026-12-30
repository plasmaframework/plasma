import {createContextKey, createRouter} from 'plasma/router'

const region = createContextKey('au')
export const router = createRouter({
  middleware: [async (ctx, next) => {
    ctx.set(region, ctx.headers.get('x-region') ?? ctx.get(region), {property: 'region'})
    const response = await next()
    response.headers.set('x-region', ctx.region)
    return response
  }]
})

router.mount('/albums/:album', group => {
  group.get('tracks/:track', ctx => Response.json({
    album: ctx.params.album,
    track: ctx.params.track,
    region: ctx.region
  }))
})
