import type { EsignEnv } from '../../src/app/server/lib/esign/connection.ts'
import { CONSOLE_ORGANIZATION_ID } from './server-harness.ts'

// A stand-in for the platform's token endpoint and Esign's API (esign/docs/public/api.md), as Cap Table reaches them over
// the gateway: OAuth clients of an Insulin organization get tokens for Esign's origin, and `GET /api/me` says who a
// token's client is. It records every request and never reaches insulinapps.com. Synthetic data only.

export const PLATFORM_ORIGIN = 'https://apps.example.test'
export const ESIGN_ORIGIN = 'https://esign.apps.example.test'
export const TOKEN_URL = `${PLATFORM_ORIGIN}/oauth/token`
/** A test ring for Cap Table's credential key: one version, a fixed synthetic key. */
export const TEST_SEAL_KEY = `v1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))}`

export const CLIENT_ID = 'sa_captable_example'
export const CLIENT_SECRET = 'cs_synthetic_secret_0123456789'

interface FakeClient { secret: string; organizationId: string; role: string; permissions: string[] }

export class FakeEsign {
  readonly clients = new Map<string, FakeClient>([
    [CLIENT_ID, { secret: CLIENT_SECRET, organizationId: CONSOLE_ORGANIZATION_ID, role: 'EDITOR', permissions: ['esign.view', 'esign.manage'] }],
  ])
  readonly tokenRequests: { clientId: string | null; body: URLSearchParams }[] = []
  readonly calls: { method: string; path: string; token: string | null }[] = []
  /** What the token endpoint answers instead of a token: a refusal, a rate limit, or an outage. */
  tokenAnswer: { status: number; error: string } | null = null
  /** Tokens Esign no longer accepts (expired or revoked early). */
  readonly revoked = new Set<string>()
  signingEnabled = true
  private readonly tokens = new Map<string, string>()
  private counter = 0

  readonly fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (request.url === TOKEN_URL) {
      const body = new URLSearchParams(await request.text())
      const basic = /^Basic (.+)$/.exec(request.headers.get('Authorization') ?? '')
      const [id, secret] = basic ? atob(basic[1]!).split(':').map((part) => decodeURIComponent(part.replace(/\+/g, ' '))) : [null, null]
      this.tokenRequests.push({ clientId: id ?? null, body })
      if (this.tokenAnswer) return Response.json({ error: this.tokenAnswer.error }, { status: this.tokenAnswer.status })
      const client = id ? this.clients.get(id) : undefined
      if (!client || client.secret !== secret) return Response.json({ error: 'invalid_client' }, { status: 401 })
      if (body.get('grant_type') !== 'client_credentials' || body.get('resource') !== ESIGN_ORIGIN) return Response.json({ error: 'invalid_target' }, { status: 400 })
      const token = `token-${++this.counter}`
      this.tokens.set(token, id!)
      return Response.json({ access_token: token, token_type: 'Bearer', expires_in: 3600 })
    }
    const token = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null
    this.calls.push({ method: request.method, path: url.pathname, token })
    if (url.origin !== ESIGN_ORIGIN) return Response.json({ error: 'not_found' }, { status: 404 })
    const clientId = token && !this.revoked.has(token) ? this.tokens.get(token) : undefined
    const client = clientId ? this.clients.get(clientId) : undefined
    if (!client) return Response.json({ error: 'unauthorized' }, { status: 401 })
    if (request.method === 'GET' && url.pathname === '/api/me') {
      return Response.json({
        organizationId: client.organizationId, user: { id: clientId, email: null, name: 'Cap Table' }, role: client.role, orgRole: null,
        permissions: client.permissions, accessVia: 'api', preview: false, signingEnabled: this.signingEnabled,
      })
    }
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  /** What Cap Table needs to reach this fake: the gateway's mail address (its origin is the platform's) and the fetch. */
  env(overrides: Partial<EsignEnv> = {}): EsignEnv {
    return { SUGER_MAIL_URL: `${PLATFORM_ORIGIN}/__insulin/mail`, ESIGN_FETCH: this.fetch, CAPTABLE_SEAL_KEY: TEST_SEAL_KEY, ...overrides }
  }
}
