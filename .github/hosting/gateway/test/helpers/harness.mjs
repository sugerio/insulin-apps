// Runs the bundled gateway in Miniflare with real D1 migrations, a stub app Worker that echoes what it receives, the
// capture mail transport (test mode) or a stub Email Service binding (production mode), and Turnstile and Google
// answered by Miniflare's outbound fetch hook. All data is synthetic.
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, bundlePath, gatewayDir } from './bundle.mjs'

export const PASSWORD = 'correct horse battery staple'
/** The docs' static assets (the DOCS_ASSETS binding), as deployed. */
export const DOCS_ASSETS_DIR = join(gatewayDir, '..', 'docs', 'assets')
/** The id format: random (version 4) UUIDs for users, organizations and invitations. */
export const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
export const UUID_RE = new RegExp(`^${UUID}$`)
/** What a browser sends for a top-level navigation (send it with `client.raw`: fetch() would change Sec-Fetch-Mode). */
export const NAVIGATE = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', Accept: 'text/html,application/xhtml+xml' }

/** A Turnstile token the stubbed siteverify accepts for `action` (each form's widget carries its own action). */
export const turnstile = (action) => `turnstile-ok:${action}`
export const TOKENS = { signup: turnstile('signup'), login: turnstile('login'), resend: turnstile('resend'), forgot: turnstile('forgot') }

/** The stubbed siteverify: a token from `turnstile(action)` succeeds, for the apex (where the forms are) and that action. */
export function siteverify(params, harness) {
  const match = /^turnstile-ok:([a-z]+)$/.exec(params.get('response') ?? '')
  return match ? { success: true, hostname: harness.domain, action: match[1] } : { success: false, 'error-codes': ['invalid-input-response'] }
}
export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com'
export const GOOGLE_CLIENT_SECRET = 'test-google-client-secret'
export const TURNSTILE_SECRET = 'test-turnstile-secret'
/** GATEWAY_SECRET_KEY in tests: 32 synthetic bytes, base64. */
export const SECRET_KEY = Buffer.alloc(32, 0x5a).toString('base64')
export const APPS = [
  { name: 'captable', title: 'Cap Table', summary: 'Equity management for startups.', binding: 'APP_CAPTABLE', source: 'https://github.com/example/insulin-apps/tree/main/captable' },
  { name: 'ledger', title: 'Ledger', summary: 'An app that is not deployed in these tests.', binding: 'APP_LEDGER' },
]

let counter = 0
/** A fresh documentation-range address per client, so rate limits only bite where a test means them to. */
export function uniqueIp() {
  counter += 1
  return `2001:db8::${counter.toString(16)}`
}
export function uniqueEmail(prefix = 'person') {
  counter += 1
  return `${prefix}.${counter}@example.test`
}

export function splitStatements(sql) {
  return sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n')
    .split(/;\s*(?:\n|$)/).map((statement) => statement.trim()).filter(Boolean)
}

/**
 * Applies the gateway's migrations in order. With `upgrade`, as a database a release upgrades: those before
 * `upgrade.before` (a migration's file name) first, then `upgrade.seed(db)` writes what that database held, then the rest.
 */
export async function applyMigrations(db, upgrade = null) {
  const dir = join(gatewayDir, 'migrations')
  const files = (await readdir(dir)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort()
  if (upgrade && !files.includes(upgrade.before)) throw new Error(`No migration ${upgrade.before}`)
  for (const file of files) {
    if (upgrade && file === upgrade.before) await upgrade.seed(db)
    for (const statement of splitStatements(await readFile(join(dir, file), 'utf8'))) await db.prepare(statement).run()
  }
}

/** Enough of RFC 6265, with Chromium's rule that *.localhost counts as secure, to follow a browser's cookies. */
export class CookieJar {
  cookies = []

  store(url, lines) {
    for (const line of lines) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim())
      const at = pair.indexOf('=')
      if (at < 1) continue
      const cookie = { name: pair.slice(0, at), value: pair.slice(at + 1), domain: url.hostname, hostOnly: true, path: '/', secure: false, maxAge: null }
      let rejected = false
      for (const attribute of attributes) {
        const [key, ...rest] = attribute.split('=')
        const value = rest.join('=')
        switch (key.toLowerCase()) {
          case 'domain': {
            const domain = value.replace(/^\./, '').toLowerCase()
            if (url.hostname === domain || url.hostname.endsWith(`.${domain}`)) Object.assign(cookie, { domain, hostOnly: false })
            else rejected = true
            break
          }
          case 'path': cookie.path = value || '/'; break
          case 'secure': cookie.secure = true; break
          case 'max-age': cookie.maxAge = Number(value); break
        }
      }
      if (cookie.secure && !secureContext(url)) rejected = true
      if (cookie.name.startsWith('__Host-') && (!cookie.secure || !cookie.hostOnly || cookie.path !== '/')) rejected = true
      if (rejected) continue
      this.cookies = this.cookies.filter((c) => !(c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path))
      if (cookie.maxAge === null || cookie.maxAge > 0) this.cookies.push(cookie)
    }
  }

  header(url) {
    return this.cookies
      .filter((c) => (c.hostOnly ? url.hostname === c.domain : url.hostname === c.domain || url.hostname.endsWith(`.${c.domain}`)))
      .filter((c) => url.pathname.startsWith(c.path))
      .filter((c) => !c.secure || secureContext(url))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ')
  }

  get(name) {
    return this.cookies.find((c) => c.name === name)
  }
}

function secureContext(url) {
  return url.protocol === 'https:' || url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
}

/**
 * Miniflare's outbound fetch hook: answers Turnstile's siteverify and Google's token endpoint, records every call. A
 * test answers other outside services with `on(prefix, handler)`: the longest matching prefix wins.
 */
export class Outbound {
  requests = []
  turnstile = siteverify
  google = () => new Response('no Google response configured', { status: 500 })
  handlers = new Map()

  /** Answers requests whose URL starts with `prefix` with `handler(request, url, params, body)` (a Response, or JSON). */
  on(prefix, handler) {
    this.handlers.set(prefix, handler)
    return () => this.handlers.delete(prefix)
  }

  constructor(harness) {
    this.harness = harness
  }

  async handle(request) {
    const url = new URL(request.url)
    const body = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text()
    const params = new URLSearchParams(body)
    this.requests.push({ url: url.href, method: request.method, params, body, headers: Object.fromEntries(request.headers) })
    if (url.href === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      const answer = await this.turnstile(params, this.harness)
      return answer instanceof Response ? answer : Response.json(answer)
    }
    if (url.href === 'https://oauth2.googleapis.com/token') {
      const answer = await this.google(params, this.harness)
      return answer instanceof Response ? answer : Response.json(answer)
    }
    const prefix = [...this.handlers.keys()].filter((candidate) => url.href.startsWith(candidate)).sort((a, b) => b.length - a.length)[0]
    if (prefix) {
      const answer = await this.handlers.get(prefix)(request, url, params, body)
      return answer instanceof Response ? answer : Response.json(answer)
    }
    return new Response(`unexpected outbound request to ${url.host}`, { status: 599 })
  }

  to(prefix) {
    return this.requests.filter((request) => request.url.startsWith(prefix))
  }
}

/** A browser-like client: one IP, one cookie jar, no automatic redirects. */
export class Client {
  constructor(harness, { ip = uniqueIp() } = {}) {
    this.harness = harness
    this.ip = ip
    this.jar = new CookieJar()
  }

  async request(href, { method = 'GET', headers = {}, body } = {}) {
    const url = new URL(href)
    const cookie = this.jar.header(url)
    const response = await this.harness.mf.dispatchFetch(url.href, {
      method,
      headers: { 'CF-Connecting-IP': this.ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body,
      redirect: 'manual',
    })
    const cookies = response.headers.getSetCookie()
    this.jar.store(url, cookies)
    const text = await response.text()
    return { status: response.status, headers: response.headers, text, cookies, location: response.headers.get('location') }
  }

  get(href, options = {}) {
    return this.request(href, options)
  }

  /**
   * A request with exactly these headers, straight to Miniflare's socket with the target as the Host header, the way a
   * browser reaches `wrangler dev`. fetch() would replace Sec-Fetch-Mode with `cors`, so browser navigations
   * (`Sec-Fetch-Mode: navigate`) and clients without fetch metadata can only be imitated like this. http:// only.
   */
  async raw(href, { method = 'GET', headers = {} } = {}) {
    const url = new URL(href)
    const server = await this.harness.mf.ready
    const cookie = this.jar.header(url)
    return new Promise((accept, reject) => {
      const outgoing = httpRequest({
        host: server.hostname,
        port: server.port,
        method,
        path: `${url.pathname}${url.search}`,
        headers: { Host: url.host, 'CF-Connecting-IP': this.ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
      }, (response) => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => { text += chunk })
        response.on('end', () => accept({ status: response.statusCode, location: response.headers.location ?? null, headers: response.headers, text }))
      })
      outgoing.on('error', reject)
      outgoing.end()
    })
  }

  /** A form POST from the page's own origin, unless `origin` says otherwise (null leaves it out). */
  post(href, fields = {}, { origin = new URL(href).origin, headers = {}, contentType = 'application/x-www-form-urlencoded', body } = {}) {
    return this.request(href, {
      method: 'POST',
      headers: { ...(contentType ? { 'Content-Type': contentType } : {}), ...(origin ? { Origin: origin } : {}), ...headers },
      body: body ?? new URLSearchParams(fields).toString(),
    })
  }
}

/**
 * Adds `count` confirmed accounts to `orgId` as Viewers, straight in the database (two statements whatever the count),
 * for tests at the member limit. Their addresses are `member.<n>.<orgId>@example.test`.
 */
export async function fillMembers(harness, orgId, count) {
  const now = Date.now()
  const numbers = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)'
  await harness.sql(
    `INSERT INTO users (id, email, email_key, name, email_verified_at, created_at, updated_at) ${numbers}
     SELECT 'fill-' || ?1 || '-' || i, 'member.' || i || '.' || ?1 || '@example.test', 'member.' || i || '.' || ?1 || '@example.test', 'Bulk Member', ?3, ?3, ?3 FROM n`,
    orgId, count, now,
  )
  await harness.sql(
    `INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) ${numbers}
     SELECT ?1, 'fill-' || ?1 || '-' || i, 'VIEWER', ?3, ?3 FROM n`,
    orgId, count, now,
  )
}

/** The rate limit bindings' period (RL_AUTH, RL_APP and RL_PUBLIC), in seconds. */
const LIMIT_PERIOD = 60

/**
 * Waits, if less than `needs` milliseconds (under a minute) of the rate limiters' current window are left, for the next
 * one to start. Miniflare's limiter counts in windows aligned to the wall clock, every key starting again at each
 * minute, so a test that counts requests up to a small limit gets 200 for the 429 it expects when a minute ends in
 * between. Call it after the test's setup, right before the counted requests: `needs` covers them and the assertions
 * after them.
 */
export async function freshLimitWindow(needs = 15_000) {
  const left = LIMIT_PERIOD * 1000 - (Date.now() % (LIMIT_PERIOD * 1000))
  if (left < needs) await new Promise((resolve) => setTimeout(resolve, left + 100))
}

/**
 * Fails if a rate limiter errored (rate_limit_failed in `harness`'s log). RL_APP and RL_PUBLIC then let the request
 * through, as a window starting again would; RL_AUTH refuses it, as a limit reached would. Call it before asserting
 * the 429, so that a limiter error fails as itself.
 */
export function assertLimitersWorked(harness) {
  assert.doesNotMatch(harness.logText(), /"event":"rate_limit_failed"/, 'a rate limiter errored')
}

export async function startGateway(options = {}) {
  const harness = new Harness(options)
  await harness.start()
  return harness
}

export class Harness {
  logs = []

  /**
   * `stubBindings` names more service bindings (`APP_<NAME>`) that reach the stub app, besides APP_CAPTABLE: apps that
   * are deployed in a test. `publicLimit` is RL_PUBLIC's allowance (requests to public paths that change something).
   * `upgrade` (`{ before, seed }`) starts from a database an earlier release migrated and used (applyMigrations).
   */
  constructor({ mode = 'test', vars = {}, omit = [], authLimit = 1000, appLimit = 1000, publicLimit = 1000, apps = APPS, stubBindings = [], scheme, upgrade = null } = {}) {
    this.mode = mode
    this.domain = vars.SITE_DOMAIN ?? (mode === 'test' ? 'insulinapps.localhost' : 'example.test')
    this.scheme = scheme ?? (this.domain.endsWith('.localhost') ? 'http:' : 'https:')
    this.omit = new Set(omit)
    this.outbound = new Outbound(this)
    const base = {
      SITE_DOMAIN: this.domain,
      // One variable per app, as the deploy writes them.
      ...Object.fromEntries(apps.map((app) => [`SITE_APP_${app.name.toUpperCase().replaceAll('-', '_')}`, JSON.stringify(app)])),
      GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET,
      TURNSTILE_SITE_KEY: 'test-site-key',
      TURNSTILE_SECRET_KEY: TURNSTILE_SECRET,
      EMAIL_FROM: 'Insulin Apps <no-reply@example.test>',
      GATEWAY_SECRET_KEY: SECRET_KEY,
      ...(mode === 'test' ? { SITE_ENV: 'test' } : {}),
    }
    this.vars = Object.fromEntries(Object.entries({ ...base, ...vars }).filter(([, value]) => value !== undefined))
    this.limits = { authLimit, appLimit, publicLimit }
    this.stubBindings = stubBindings
    // A database migrated from an earlier release, then upgraded (applyMigrations).
    this.upgrade = upgrade
  }

  /** The old sign-in host, which only redirects to the apex now. */
  get authHost() { return `auth.${this.domain}` }

  /** A URL on a site: 'apex', 'auth' (sign-in and organizations, which live on the apex: an alias), 'old-auth' or an app. */
  url(site, path = '/') {
    const host = site === 'apex' || site === 'auth' ? this.domain : site === 'old-auth' ? this.authHost : `${site}.${this.domain}`
    return `${this.scheme}//${host}${path}`
  }

  async start() {
    const bundle = await bundlePath()
    const ratelimits = {}
    if (!this.omit.has('RL_AUTH')) ratelimits.RL_AUTH = { namespace_id: '1001', simple: { limit: this.limits.authLimit, period: LIMIT_PERIOD } }
    if (!this.omit.has('RL_APP')) ratelimits.RL_APP = { namespace_id: '1002', simple: { limit: this.limits.appLimit, period: LIMIT_PERIOD } }
    if (!this.omit.has('RL_PUBLIC')) ratelimits.RL_PUBLIC = { namespace_id: '1003', simple: { limit: this.limits.publicLimit, period: LIMIT_PERIOD } }
    const serviceBindings = { APP_CAPTABLE: 'stub-app', ...Object.fromEntries(this.stubBindings.map((binding) => [binding, 'stub-app'])) }
    if (this.mode === 'production' && !this.omit.has('EMAIL')) serviceBindings.EMAIL = { name: 'mail-stub', entrypoint: 'Mailer' }
    this.mf = new Miniflare(convertV4MiniflareOptions({
      log: new Log(LogLevel.WARN),
      logRequests: false,
      handleStructuredLogs: (entry) => this.logs.push(entry),
      workers: [
        {
          name: 'gateway',
          modules: true,
          // Module names are paths relative to modulesRoot, and workerd refuses names that climb out of it with '..'.
          modulesRoot: dirname(bundle),
          scriptPath: bundle,
          compatibilityDate: COMPATIBILITY_DATE,
          compatibilityFlags: COMPATIBILITY_FLAGS,
          bindings: this.vars,
          ...(this.omit.has('DB') ? {} : { d1Databases: { DB: 'gateway' } }),
          ratelimits,
          serviceBindings,
          outboundService: (request) => this.outbound.handle(request),
          stripCfConnectingIp: false,
          // As production (deploy-apps.mjs): the docs' images behind the gateway, which sees every request first. This is
          // the router configuration wrangler derives from `run_worker_first: true` (invoke_user_worker_ahead_of_assets).
          ...(this.omit.has('DOCS_ASSETS') ? {} : {
            assets: { directory: DOCS_ASSETS_DIR, binding: 'DOCS_ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } },
          }),
        },
        { name: 'stub-app', modules: true, modulesRoot: join(gatewayDir, 'dev'), scriptPath: join(gatewayDir, 'dev', 'stub-app.mjs'), compatibilityDate: COMPATIBILITY_DATE },
        { name: 'mail-stub', modules: true, modulesRoot: join(gatewayDir, 'test', 'helpers'), scriptPath: join(gatewayDir, 'test', 'helpers', 'mail-stub.mjs'), compatibilityDate: COMPATIBILITY_DATE },
      ],
    }))
    await this.mf.ready
    if (!this.omit.has('DB')) {
      this.db = await this.mf.getD1Database('DB')
      await applyMigrations(this.db, this.upgrade)
      // Every test person's address is at example.test (uniqueEmail), and each owner domain may have only two
      // organizations (DESIGN.md §3.1): the harness gives example.test room, as an operator would. The limit's own
      // tests use other domains.
      await this.db.prepare("INSERT INTO org_domain_allowances (owner_domain, max_orgs, note, created_at) VALUES ('example.test', 1000, 'test harness', 0)").run()
    }
  }

  async close() {
    await this.mf?.dispose()
  }

  /** What the stub app received as the gateway's tick (x-suger-access-via: schedule), oldest first. */
  async ticks() {
    const stub = await this.mf.getWorker('stub-app')
    return (await stub.fetch('http://stub-app/__stub/ticks')).json()
  }

  client(options) {
    return new Client(this, options)
  }

  async sql(query, ...params) {
    const { results } = await this.db.prepare(query).bind(...params).all()
    return results
  }

  /** Mail sent to an address, oldest first: the capture table in test mode, the stub binding in production mode. */
  async mails(to) {
    if (this.mode === 'test') {
      const rows = await this.sql('SELECT recipient, subject, body_text, body_html FROM mail_capture WHERE recipient = ?1 ORDER BY id', to)
      return rows.map((row) => ({ to: row.recipient, subject: row.subject, text: row.body_text, html: row.body_html }))
    }
    return (await this.sentMail()).filter((mail) => mail.to === to)
  }

  async sentMail() {
    const stub = await this.mf.getWorker('mail-stub')
    return (await stub.fetch('http://mail-stub/sent')).json()
  }

  async failMail(code) {
    const stub = await this.mf.getWorker('mail-stub')
    await stub.fetch(`http://mail-stub/fail?code=${encodeURIComponent(code ?? '')}`)
  }

  /** Waits for the count-th e-mail to an address (some are sent after the response, with waitUntil). */
  async waitForMail(to, count = 1) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const mails = await this.mails(to)
      if (mails.length >= count) return mails
      await new Promise((accept) => setTimeout(accept, 30))
    }
    assert.fail(`expected ${count} email(s) to ${to}`)
  }

  /** The link to `path` in the newest e-mail to `to` that has one. */
  async link(to, path, count = 1) {
    const mails = await this.waitForMail(to, count)
    for (const mail of [...mails].reverse()) {
      const found = (mail.text.match(/https?:\/\/\S+/g) ?? []).find((href) => new URL(href).pathname.startsWith(path))
      if (found) return found
    }
    assert.fail(`no ${path} link in mail to ${to}`)
  }

  signUp(client, { name = 'Test Person', email, password = PASSWORD, returnTo, turnstile = TOKENS.signup } = {}) {
    const fields = { name, email, password, 'cf-turnstile-response': turnstile }
    if (returnTo) fields.return_to = returnTo
    return client.post(this.url('auth', '/signup'), fields)
  }

  signIn(client, { email, password = PASSWORD, returnTo, turnstile = TOKENS.login } = {}) {
    const fields = { email, password, 'cf-turnstile-response': turnstile }
    if (returnTo) fields.return_to = returnTo
    return client.post(this.url('auth', '/login'), fields)
  }

  /** Opens the newest confirmation link the address received and confirms it. */
  async confirm(client, email, count = 1) {
    const link = await this.link(email, '/verify-email', count)
    const token = new URL(link).searchParams.get('token')
    return client.post(this.url('auth', '/verify-email'), { token })
  }

  /** A signed-in, confirmed user with their own client. */
  async user({ name = 'Test Person', email = uniqueEmail(), ip } = {}) {
    const client = this.client({ ip })
    const signup = await this.signUp(client, { name, email })
    assert.equal(signup.status, 200, signup.text)
    const confirmed = await this.confirm(client, email)
    assert.ok([200, 303].includes(confirmed.status), `confirm: ${confirmed.status}`)
    const [row] = await this.sql('SELECT id FROM users WHERE email = ?1', email)
    return { client, email, name, id: row.id }
  }

  /** Creates an organization as `client`; returns its id. */
  async org(client, name = 'Example Org') {
    const response = await client.post(this.url('auth', '/orgs/new'), { name })
    assert.equal(response.status, 303, response.text)
    return new RegExp(`[?&]org=(${UUID})`).exec(response.location)[1]
  }

  /** Invites `email` to `orgId` as `role` and accepts as `invitee` (a user from `user()` with that address). */
  async join(owner, orgId, invitee, role) {
    const invited = await owner.client.post(this.url('auth', `/orgs/${orgId}/invitations`), { email: invitee.email, role })
    assert.equal(invited.status, 303, invited.text)
    const link = await this.link(invitee.email, '/invitations/')
    const accepted = await invitee.client.post(`${link}/accept`, {})
    assert.ok([200, 303].includes(accepted.status), `accept: ${accepted.status} ${accepted.text.slice(0, 300)}`)
  }

  logText() {
    return this.logs.map((entry) => entry.message).join('\n')
  }
}
