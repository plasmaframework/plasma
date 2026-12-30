import {createRouter} from 'plasma/router'
import {auth, createBearerTokenAuthScheme, requireAuth} from 'plasma/middleware/auth'
import {formData} from 'plasma/middleware/form-data/future'

export function linerNotes(verifyToken) {
  const bearer = createBearerTokenAuthScheme({verify: verifyToken})
  const app = createRouter({middleware: [
    auth({schemes: [bearer]}),
    requireAuth(),
    formData({
      maxFiles: 1, maxFileSize: 8192, maxParts: 4, maxTotalSize: 16384,
      async uploadHandler(upload) {
        if (upload.fieldName !== 'notes') return null
        return await upload.text()
      }
    })
  ]})
  app.post('/notes', ctx => {
    const notes = ctx.formData.get('notes')
    if (typeof notes !== 'string') return new Response('Missing notes', {status: 400})
    return Response.json({author: ctx.auth.identity.name, notes})
  })
  return app
}
