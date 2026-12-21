// The pages' security headers: Nitro renders the same index.html for every path that isn't /api/** or a built asset, and
// this middleware (registered in nitro.config.ts) gives each page its headers. The policy itself is in page-policy.ts,
// which the tests import directly.
import { onResponse } from 'nitro/h3'
import { openAppD1, readAppEnv } from '#platform'
import { esignFrameOrigin } from './lib/esign/connection.ts'
import { pageHeaders } from './page-policy.ts'

export default onResponse(async (response, event) => {
  const headers = await pageHeaders(event.url.pathname, response.headers.get('content-type'), {
    viaGateway: event.req.headers.get('x-suger-access-via') !== null,
    // The local dev server's pages carry Vite's inline React Refresh preamble (page-policy.ts); a build is never dev.
    dev: import.meta.env.DEV,
    // The gateway names the signed-in organization on every request; without it (the local preview) nothing is framed.
    esignOrigin: async () => {
      const organization = event.req.headers.get('x-suger-organization-id')
      if (!organization) return null
      const db = await openAppD1()
      return esignFrameOrigin(db as D1Database, { SUGER_MAIL_URL: readAppEnv('SUGER_MAIL_URL') }, organization)
    },
  })
  if (!headers) return
  const out = new Headers(response.headers)
  for (const [name, value] of Object.entries(headers)) out.set(name, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: out })
})
