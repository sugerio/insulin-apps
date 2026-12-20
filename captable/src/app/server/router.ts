import { openAppD1, readAppEnv } from '#platform'
import { createApp } from './app.ts'
import { gatewayFetchOf } from './gateway-fetch.ts'
import { waitUntilOf } from './wait-until.ts'

const app = createApp()

export async function handleAppRequest(request: Request): Promise<Response> {
  const database = await openAppD1()
  const gatewayFetch = gatewayFetchOf(request)
  return app.fetch(request, {
    DB: database as D1Database,
    // The hourly usage report (lib/usage-metrics.ts): the deploy sets both when the platform takes reports, and the
    // report goes over the gateway's service binding when the deploy gave the app one (gateway-fetch.ts).
    SUGER_METRICS_URL: readAppEnv('SUGER_METRICS_URL'),
    SUGER_APP_TOKEN: readAppEnv('SUGER_APP_TOKEN'),
    // The mail relay (lib/notifications/relay.ts), over the same binding: the deploy sets its address beside the token.
    SUGER_MAIL_URL: readAppEnv('SUGER_MAIL_URL'),
    // The platform's member events and member status (lib/access/members.ts), on the tick, over the same binding.
    SUGER_MEMBER_EVENTS_URL: readAppEnv('SUGER_MEMBER_EVENTS_URL'),
    SUGER_MEMBER_STATUS_URL: readAppEnv('SUGER_MEMBER_STATUS_URL'),
    // The app's credential key (package.json `insulin.credentialKey`, lib/seal.ts): a platform secret, never a variable.
    CAPTABLE_SEAL_KEY: readAppEnv('CAPTABLE_SEAL_KEY'),
    // Esign and the platform's token endpoint (lib/esign/connection.ts) are reached over the same binding.
    ...(gatewayFetch ? { METRICS_FETCH: gatewayFetch, MAIL_FETCH: gatewayFetch, MEMBERS_FETCH: gatewayFetch, ESIGN_FETCH: gatewayFetch } : {}),
    // Nitro on Workers puts the invocation's waitUntil on the request.
    WAIT_UNTIL: waitUntilOf(request),
  })
}
