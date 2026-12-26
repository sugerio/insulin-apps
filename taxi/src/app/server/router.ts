import { openAppD1, readAppEnv } from '#platform'
import { createApp } from './app.ts'
import { gatewayFetchOf } from './gateway-fetch.ts'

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
    // The e-mail that tells someone a profile is shared with them goes through the platform's mail relay
    // (lib/sharing.ts), over the same binding.
    SUGER_MAIL_URL: readAppEnv('SUGER_MAIL_URL'),
    // A local or test stack's switch that opens a compiled year production keeps closed (lib/test-years.ts): it counts
    // only in the dev server or behind a local gateway, never on the production deploy.
    TAXI_TEST_OPEN_YEARS: readAppEnv('TAXI_TEST_OPEN_YEARS'),
    ...(gatewayFetch ? { METRICS_FETCH: gatewayFetch, MAIL_FETCH: gatewayFetch } : {}),
  })
}
