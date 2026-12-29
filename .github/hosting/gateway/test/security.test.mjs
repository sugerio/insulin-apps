// Origin and content-type checks, security headers, return_to, rate limits, Turnstile, e-mail caps, logs, the
// development mail page, the www and https redirects, failing closed without configuration, and no address in the logs of
// matching by the address key (DESIGN.md §5.1).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PASSWORD, TOKENS, assertLimitersWorked, freshLimitWindow, siteverify, startGateway, uniqueEmail, uniqueIp } from './helpers/harness.mjs'
import { hashPassword } from '../src/crypto.ts'
import { emailKey } from '../src/owner-domain.ts'

const PAGE_CSP = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

let h
let production
let limited
before(async () => {
  ;[h, production, limited] = await Promise.all([
    startGateway(),
    startGateway({ mode: 'production' }),
    startGateway({ authLimit: 3 }),
  ])
})
after(async () => { await Promise.all([h?.close(), production?.close(), limited?.close()]) })

test('auth POSTs need this host\'s own Origin: foreign, missing, null and cross-site requests get 403', async () => {
  const { email } = await h.user()
  const login = h.url('auth', '/login')
  const fields = { email, password: PASSWORD, 'cf-turnstile-response': TOKENS.login }
  for (const [origin, headers, why] of [
    ['http://evil.example', {}, 'foreign origin'],
    [null, {}, 'no Origin'],
    ['null', {}, 'opaque origin'],
    [h.url('captable').replace(/\/$/, ''), {}, 'another host of the site'],
    [h.url('old-auth').replace(/\/$/, ''), {}, 'the old sign-in host'],
    [h.url('auth').replace(/\/$/, ''), { 'Sec-Fetch-Site': 'cross-site' }, 'browser says cross-site'],
  ]) {
    const response = await h.client().post(login, fields, { origin, headers })
    assert.equal(response.status, 403, why)
    assert.equal(response.cookies.length, 0, why)
  }
  const { client, id } = await h.user()
  assert.equal((await client.post(h.url('auth', '/orgs/new'), { name: 'Forged' }, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await client.post(h.url('auth', '/logout'), {}, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await h.sql('SELECT COUNT(*) AS n FROM orgs WHERE created_by = ?1', id))[0].n, 0)
  assert.equal((await h.client().post(login, fields, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 303)
})

test('auth POSTs take small url-encoded forms only', async () => {
  const login = h.url('auth', '/login')
  assert.equal((await h.client().post(login, {}, { contentType: 'application/json', body: '{"email":"a@example.test"}' })).status, 415)
  assert.equal((await h.client().post(login, {}, { contentType: 'multipart/form-data; boundary=x', body: '--x--' })).status, 415)
  assert.equal((await h.client().post(login, {}, { contentType: null, body: 'email=a' })).status, 415)
  assert.equal((await h.client().post(login, { email: 'x'.repeat(17 * 1024) })).status, 413)
})

test('a refused POST leaves the connection usable: the request after it is answered', async () => {
  // Refused before its body was read, a POST used to close the connection under the next request about one time in
  // ten ("fetch failed"); the gateway now drains what a handler leaves unread.
  const login = h.url('auth', '/login')
  for (const [refusal, status] of [
    [(client) => client.post(login, {}, { origin: 'http://evil.example', body: 'x'.repeat(2) }), 403],
    [(client) => client.post(login, {}, { origin: 'http://evil.example', body: 'x'.repeat(70_000) }), 403],
    [(client) => client.post(login, { email: 'x'.repeat(17 * 1024) }), 413],
  ]) {
    for (let round = 0; round < 30; round++) {
      const client = h.client()
      assert.equal((await refusal(client)).status, status)
      assert.equal((await client.get(h.url('apex', '/'))).status, 200, `round ${round} after a ${status}`)
    }
  }
})

test('pages carry the strict CSP and the other security headers; only the apex pages may be indexed', async () => {
  const client = production.client()
  for (const path of ['/login', '/signup', '/forgot-password']) {
    const page = await client.get(production.url('auth', path))
    assert.equal(page.headers.get('content-security-policy'), PAGE_CSP)
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin')
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(page.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains')
    assert.equal(page.headers.get('cache-control'), 'no-store')
    assert.equal(page.headers.get('x-robots-tag'), 'noindex')
    assert.equal(page.headers.get('x-frame-options'), 'DENY')
    assert.doesNotMatch(page.text, /<script>|<style|style="| on[a-z]+="/, `${path}: no inline scripts, styles or handlers`)
  }
  for (const path of ['/', '/privacy', '/terms']) {
    const page = await client.get(production.url('apex', path))
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('x-robots-tag'), null, `${path} is indexable`)
    assert.equal(page.headers.get('content-security-policy'), PAGE_CSP)
  }
  const me = await client.get(production.url('auth', '/__insulin/me'))
  assert.equal(me.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(me.headers.get('cache-control'), 'no-store')
  assert.match((await client.get(production.url('auth', '/signup'))).text, /<script src="https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js" async="" defer=""><\/script>/)
  assert.doesNotMatch((await client.get(production.url('apex', '/terms'))).text, /challenges\.cloudflare\.com/, 'Turnstile only where a form needs it')
})

test('return_to pointing anywhere but the site is ignored', async () => {
  const { email } = await h.user()
  const page = await h.client().get(h.url('auth', `/login?return_to=${encodeURIComponent('https://evil.example/phish')}`))
  assert.doesNotMatch(page.text, /evil\.example/)
  for (const bad of ['https://evil.example/', 'http://user:pw@captable.insulinapps.localhost/', 'https://captable.insulinapps.localhost/', '//evil.example', 'javascript:alert(1)']) {
    const signedIn = await h.signIn(h.client(), { email, returnTo: bad })
    assert.equal(signedIn.status, 303, bad)
    assert.equal(signedIn.location, h.url('auth', '/'), bad)
  }
  const good = await h.signIn(h.client(), { email, returnTo: h.url('captable', '/x') })
  assert.match(good.text, /url=http:\/\/captable\.insulinapps\.localhost\/x/)
  const apex = await h.signIn(h.client(), { email, returnTo: h.url('apex', '/settings/users') })
  assert.equal(apex.location, h.url('apex', '/settings/users'), 'the apex itself: a plain redirect')
})

test('signed out, Account → Security and each of its forms send the browser to sign in and change nothing', async () => {
  const client = h.client()
  const page = await client.get(h.url('auth', '/account/security'))
  assert.equal(page.status, 302)
  assert.match(page.location, /^http:\/\/insulinapps\.localhost\/login\?/)
  assert.doesNotMatch(page.text, /Two-step|<code/)
  for (const form of ['setup', 'cancel', 'enable', 'recovery-codes', 'disable']) {
    const posted = await client.post(h.url('auth', `/account/security/${form}`), { code: '123456', password: PASSWORD })
    assert.equal(posted.status, 303, form)
    assert.equal(posted.location, h.url('auth', '/login'), form)
    assert.equal(posted.text, '', form)
    assert.equal(posted.cookies.length, 0, `${form}: no session`)
  }
})

test('the old sign-in host redirects everything to the same address on the apex, keeping the method', async () => {
  const get = await h.client().get(h.url('old-auth', '/invitations/x?y=1'))
  assert.equal(get.status, 308)
  assert.equal(get.location, h.url('apex', '/invitations/x?y=1'))
  const post = await h.client().post(h.url('old-auth', '/login'), { email: 'a@example.test' })
  assert.equal(post.status, 308, 'a form from an old page is sent on, where the Origin check refuses it')
  assert.equal(post.location, h.url('apex', '/login'))
  assert.equal((await h.client().get(h.url('old-auth', '/__insulin/me'))).status, 308, 'even the reserved paths')
})

test('RL_AUTH: per IP and per email address', async () => {
  const ip = uniqueIp()
  const statuses = []
  await freshLimitWindow()
  for (let i = 0; i < 4; i += 1) statuses.push((await limited.signIn(limited.client({ ip }), { email: uniqueEmail('rl-ip'), password: 'wrong password!' })).status)
  assertLimitersWorked(limited)
  assert.deepEqual(statuses, [401, 401, 401, 429])
  const email = uniqueEmail('rl-email')
  const byEmail = []
  for (let i = 0; i < 4; i += 1) byEmail.push((await limited.signIn(limited.client(), { email, password: 'wrong password!' })).status)
  assertLimitersWorked(limited)
  assert.deepEqual(byEmail, [401, 401, 401, 429], 'a new IP each time, the same address')
  const page = await limited.signIn(limited.client({ ip }), { email: uniqueEmail('rl-page') })
  assert.match(page.text, /Too many attempts/)
  const googleIp = uniqueIp()
  const starts = []
  for (let i = 0; i < 4; i += 1) starts.push((await limited.client({ ip: googleIp }).get(limited.url('auth', '/auth/google/start'))).status)
  assertLimitersWorked(limited)
  assert.deepEqual(starts, [302, 302, 302, 429], 'Google start has its own per-IP counter')
})

test('RL_AUTH: every spelling of an address\'s domain counts as that one address, since each reaches its account (DESIGN.md §5.1)', async () => {
  const { email } = await limited.user()
  const [local, domain] = email.split('@')
  // Full-width, circled and mathematical letters: each spelling's key is the address.
  const spellings = [
    email,
    `${local}@${domain.replace('e', 'ｅ')}`,
    `${local}@${domain.replace('x', 'ⓧ')}`,
    `${local}@${domain.replace('t', 'ｔ')}`,
    `${local}@${domain.replace('a', '\u{1D41A}')}`,
  ]
  for (const spelling of spellings) assert.equal(emailKey(spelling), email, spelling)
  await freshLimitWindow()
  const statuses = []
  for (const spelling of spellings.slice(0, 4)) statuses.push((await limited.signIn(limited.client(), { email: spelling, password: 'wrong password!' })).status)
  assertLimitersWorked(limited)
  assert.deepEqual(statuses, [401, 401, 401, 429], 'a new IP and a new spelling each time, one account')
  const right = await limited.signIn(limited.client(), { email: spellings[4] })
  assert.equal(right.status, 429, 'even the right password, in a fifth spelling, waits')
  assert.equal(right.cookies.length, 0)
  // The other forms with a per-address limit, each its own count, in a new window: the sign-up that made the account
  // counted for this address too.
  await freshLimitWindow(60_000)
  for (const [path, token] of [['/signup', TOKENS.signup], ['/resend-verification', TOKENS.resend], ['/forgot-password', TOKENS.forgot]]) {
    const answers = []
    for (const spelling of spellings.slice(0, 4)) {
      const fields = { name: 'Test Person', email: spelling, password: PASSWORD, 'cf-turnstile-response': token }
      answers.push((await limited.client().post(limited.url('auth', path), fields)).status)
    }
    assertLimitersWorked(limited)
    assert.deepEqual(answers, [200, 200, 200, 429], path)
  }
  // Positive control: another address keeps its own count.
  const other = await limited.user()
  assert.equal((await limited.signIn(limited.client(), { email: other.email, password: 'wrong password!' })).status, 401)
})

test('Turnstile: outside SITE_ENV=test the token must be for the auth host', async () => {
  production.outbound.turnstile = () => ({ success: true, hostname: 'evil.example', action: 'signup' })
  const wrongHost = await production.signUp(production.client(), { email: uniqueEmail('host') })
  assert.equal(wrongHost.status, 400)
  production.outbound.turnstile = siteverify
  assert.equal((await production.signUp(production.client(), { email: uniqueEmail('host-ok') })).status, 200)
  h.outbound.turnstile = () => ({ success: true, hostname: 'example.com', action: 'signup' })
  assert.equal((await h.signUp(h.client(), { email: uniqueEmail('test-host') })).status, 200, 'test keys answer example.com')
  h.outbound.turnstile = siteverify
  production.outbound.turnstile = () => new Response('unavailable', { status: 503 })
  assert.equal((await production.signUp(production.client(), { email: uniqueEmail('down') })).status, 400, 'fails closed')
  production.outbound.turnstile = siteverify
})

test('Turnstile: siteverify\'s error code is logged whatever its status, and a wrong secret is a configuration error', async () => {
  const since = (from) => production.logs.slice(from)
  const textSince = (from) => since(from).map((entry) => entry.message).join('\n')
  try {
    // What siteverify answers when TURNSTILE_SECRET_KEY isn't the widget's secret: 400, with the code. Every form fails.
    let from = production.logs.length
    production.outbound.turnstile = () => Response.json({ success: false, 'error-codes': ['invalid-input-secret'], messages: [] }, { status: 400 })
    const page = await production.signUp(production.client(), { email: uniqueEmail('bad-secret') })
    assert.equal(page.status, 400)
    assert.match(page.text, /Please complete the security check/)
    const misconfigured = since(from).find((entry) => entry.message.includes('"event":"turnstile_misconfigured"'))
    assert.ok(misconfigured, textSince(from))
    assert.deepEqual(JSON.parse(misconfigured.message), { event: 'turnstile_misconfigured', status: 400, codes: 'invalid-input-secret' })
    assert.equal(misconfigured.level, 'error', 'a problem someone has to fix')
    assert.doesNotMatch(textSince(from), /turnstile_unavailable/, 'not an outage')

    from = production.logs.length
    production.outbound.turnstile = () => Response.json({ success: false, 'error-codes': ['missing-input-secret'] }, { status: 400 })
    assert.equal((await production.signIn(production.client(), { email: uniqueEmail('no-secret') })).status, 400)
    assert.match(textSince(from), /"event":"turnstile_misconfigured","status":400,"codes":"missing-input-secret"/)

    from = production.logs.length
    production.outbound.turnstile = () => Response.json({ success: false, 'error-codes': ['bad-request'] }, { status: 400 })
    assert.equal((await production.signUp(production.client(), { email: uniqueEmail('bad-request') })).status, 400)
    assert.match(textSince(from), /"event":"turnstile_unavailable","status":400,"codes":"bad-request"/, 'any other failure keeps its code')

    from = production.logs.length
    production.outbound.turnstile = () => new Response('unavailable', { status: 503 })
    assert.equal((await production.signUp(production.client(), { email: uniqueEmail('down-logged') })).status, 400)
    assert.match(textSince(from), /"event":"turnstile_unavailable","status":503\}/)

    from = production.logs.length
    production.outbound.turnstile = () => ({ success: false, 'error-codes': ['invalid-input-response', '<b>not a code</b>'] })
    assert.equal((await production.signUp(production.client(), { email: uniqueEmail('bad-token') })).status, 400)
    const rejected = since(from).find((entry) => entry.message.includes('"event":"turnstile_rejected"'))
    assert.deepEqual(JSON.parse(rejected.message), { event: 'turnstile_rejected', codes: 'invalid-input-response' }, 'only code-shaped values')
    assert.notEqual(rejected.level, 'error', "a visitor's bad token is no one's problem to fix")
  } finally {
    production.outbound.turnstile = siteverify
  }
  assert.equal((await production.signUp(production.client(), { email: uniqueEmail('secret-ok') })).status, 200)
})

test('Cloudflare\'s dummy Turnstile secret is answered locally only when SITE_ENV=test', async () => {
  const dummy = '1x0000000000000000000000000000000AA'
  const [local, deployed] = await Promise.all([
    startGateway({ vars: { TURNSTILE_SECRET_KEY: dummy } }),
    startGateway({ mode: 'production', vars: { TURNSTILE_SECRET_KEY: dummy } }),
  ])
  try {
    assert.equal((await local.signUp(local.client(), { email: uniqueEmail('dummy'), turnstile: 'XXXX.DUMMY.TOKEN.XXXX' })).status, 200)
    assert.equal((await local.signUp(local.client(), { email: uniqueEmail('dummy-bad'), turnstile: 'something else' })).status, 400)
    assert.equal(local.outbound.to('https://challenges.cloudflare.com').length, 0, 'no network call')
    await deployed.signUp(deployed.client(), { email: uniqueEmail('dummy-prod'), turnstile: 'XXXX.DUMMY.TOKEN.XXXX' })
    assert.equal(deployed.outbound.to('https://challenges.cloudflare.com').length, 1, 'production always asks siteverify')
  } finally {
    await Promise.all([local.close(), deployed.close()])
  }
})

test('at most 5 emails per recipient per hour, without changing the answer', async () => {
  const { email } = await h.user()
  const pages = []
  for (let i = 0; i < 7; i += 1) pages.push(await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.forgot }))
  for (const page of pages) assert.equal(page.text, pages[0].text)
  await h.waitForMail(email, 5)
  await new Promise((accept) => setTimeout(accept, 300))
  assert.equal((await h.mails(email)).length, 5, 'the confirmation plus four resets; the rest were capped')
  assert.match(h.logText(), /"event":"mail_capped"/)
})

test('logs carry event names and ids, never addresses, passwords, tokens or cookies', async () => {
  const email = uniqueEmail('log-check')
  const client = h.client()
  await h.signUp(client, { email, password: 'a password for logs' })
  const link = await h.link(email, '/verify-email')
  await h.confirm(client, email)
  await h.signIn(h.client(), { email, password: 'wrong password!!' })
  const text = h.logText()
  assert.match(text, /"event":"email_verified"/)
  assert.ok(!text.includes(email), 'no address')
  assert.ok(!text.includes('a password for logs'), 'no password')
  assert.ok(!text.includes(new URL(link).searchParams.get('token')), 'no token')
  assert.ok(!text.includes(client.jar.get('insulin_session').value), 'no session cookie')
  assert.doesNotMatch(text, /@example\.test/)
})

test('the captured-mail page exists only for SITE_ENV=test on *.localhost', async () => {
  const page = await h.client().get(h.url('auth', '/__insulin/dev/mail'))
  assert.equal(page.status, 200)
  assert.match(page.text, /Captured mail/)
  const json = await h.client().get(h.url('apex', '/__insulin/dev/mail?format=json'))
  assert.ok(Array.isArray(JSON.parse(json.text).mails))
  assert.equal((await production.client().get(production.url('auth', '/__insulin/dev/mail'))).status, 404)
})

test('www redirects to the apex with the same path and query, and never touches sessions or apps', async () => {
  const { client, id } = await h.user()
  const old = Date.now() - 2 * 60 * 60 * 1000
  await h.sql('UPDATE sessions SET last_seen_at = ?1 WHERE user_id = ?2', old, id)
  const local = await client.get(`http://www.${h.domain}:8787/companies/x?tab=1&q=a%20b`, { headers: { Cookie: client.jar.header(new URL(h.url('apex'))) } })
  assert.equal(local.status, 301)
  assert.equal(local.location, `http://${h.domain}:8787/companies/x?tab=1&q=a%20b`)
  assert.equal(local.cookies.length, 0)
  assert.equal((await h.sql('SELECT last_seen_at FROM sessions WHERE user_id = ?1', id))[0].last_seen_at, old, 'the session was not even read')
  const deployed = await production.client().get('https://www.example.test/terms?x=1')
  assert.equal(deployed.status, 301)
  assert.equal(deployed.location, 'https://example.test/terms?x=1')
  assert.equal(deployed.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains')
  assert.equal((await production.client().get('http://www.example.test/a')).location, 'https://example.test/a', 'one hop from http too')
  assert.equal((await production.client().request('https://www.example.test/__insulin/me', { method: 'POST' })).status, 301)
})

test('production answers only over https: plain http redirects (GET) or is refused', async () => {
  const get = await production.client().get('http://auth.example.test/login?x=1')
  assert.equal(get.status, 301)
  assert.equal(get.location, 'https://auth.example.test/login?x=1')
  const post = await production.client().post('http://auth.example.test/login', { email: 'a@example.test' })
  assert.equal(post.status, 400)
  assert.equal((await production.client().get('https://elsewhere.example/')).status, 404, 'a host outside the site')
})

test('without required configuration every host answers 503 and redirects nowhere; the stylesheet still loads', async () => {
  for (const options of [
    { vars: { TURNSTILE_SECRET_KEY: undefined } },
    { vars: { GOOGLE_CLIENT_SECRET: undefined } },
    { vars: { SITE_APP_CAPTABLE: '["not an object"]' } },
    { mode: 'production', omit: ['EMAIL'] },
    { omit: ['DB'] },
    { omit: ['RL_APP'] },
    { omit: ['RL_PUBLIC'] },
    { vars: { SITE_APP_CAPTABLE: JSON.stringify({ name: 'captable', scheduled: '/settings/tick' }) } },
  ]) {
    const broken = await startGateway(options)
    try {
      for (const site of ['apex', 'auth', 'captable']) {
        const response = await broken.client().get(broken.url(site, '/'))
        assert.equal(response.status, 503, `${JSON.stringify(options)} ${site}`)
        assert.equal(response.location, null)
        assert.match(response.text, /not configured yet/)
      }
      assert.equal((await broken.client().post(broken.url('auth', '/login'), { email: 'a@example.test' })).status, 503)
      const css = await broken.client().get(broken.url('auth', '/__insulin/gateway.css'))
      assert.equal(css.status, 200)
      assert.match(broken.logText(), /"event":"config_invalid"/)
    } finally {
      await broken.close()
    }
  }
})

test('review 7: SITE_ENV anywhere but a .localhost domain is a configuration error', async () => {
  for (const options of [
    { mode: 'test', vars: { SITE_DOMAIN: 'example.test' } },
    { mode: 'production', vars: { SITE_ENV: 'test' } },
    { mode: 'production', vars: { SITE_ENV: 'staging' } },
  ]) {
    const broken = await startGateway(options)
    try {
      for (const site of ['apex', 'auth', 'captable']) {
        const response = await broken.client().get(broken.url(site, '/'))
        assert.equal(response.status, 503, `${JSON.stringify(options)} ${site}`)
        assert.match(response.text, /not configured yet/)
      }
      assert.match(broken.logText(), /"problems":"[^"]*SITE_ENV/)
      assert.equal((await broken.client().get(broken.url('auth', '/__insulin/dev/mail'))).status, 503, 'no captured mail either')
    } finally {
      await broken.close()
    }
  }
})

test('review 9: each form\'s Turnstile widget carries its own action, and a token works only for that form', async () => {
  const pages = { '/signup': 'signup', '/login': 'login', '/resend-verification': 'resend', '/forgot-password': 'forgot' }
  for (const [path, action] of Object.entries(pages)) {
    const page = await h.client().get(h.url('auth', path))
    assert.match(page.text, new RegExp(`class="cf-turnstile"[^>]*data-action="${action}"`), path)
  }
  const pending = uniqueEmail('confirm-first')
  await h.signUp(h.client(), { email: pending })
  assert.match((await h.signIn(h.client(), { email: pending })).text, /data-action="resend"/, 'the resend form under "Confirm your email first"')

  const { email } = await h.user()
  assert.equal((await h.signUp(h.client(), { email: uniqueEmail('wrong-action'), turnstile: TOKENS.login })).status, 400, 'a login token on sign-up')
  assert.equal((await h.signIn(h.client(), { email, turnstile: TOKENS.signup })).status, 400, 'a sign-up token on sign-in')
  assert.equal((await h.client().post(h.url('auth', '/resend-verification'), { email, 'cf-turnstile-response': TOKENS.forgot })).status, 400)
  assert.equal((await h.client().post(h.url('auth', '/forgot-password'), { email, 'cf-turnstile-response': TOKENS.resend })).status, 400)
  assert.equal((await h.signIn(h.client(), { email })).status, 303, 'the right action passes')
  assert.match(h.logText(), /"event":"turnstile_wrong_action","expected":"signup"/)
})

test('review 12: every response gets HSTS over https and the common headers, assets and redirects included; http assets upgrade', async () => {
  const client = production.client()
  const responses = [
    await client.get(production.url('auth', '/__insulin/gateway.css')),
    await client.get(production.url('captable', '/__insulin/bar.js')),
    await client.get(production.url('auth', '/__insulin/nope')),
    await client.get('https://www.example.test/x'),
    await client.get(production.url('auth', '/orgs/new')),
  ]
  for (const response of responses) {
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains', `${response.status}`)
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin')
    assert.ok(response.headers.get('content-security-policy'))
  }
  const plain = await client.get('http://auth.example.test/__insulin/gateway.css')
  assert.equal(plain.status, 301)
  assert.equal(plain.location, 'https://auth.example.test/__insulin/gateway.css')
})

test('review 12 and 13: configuration errors and uncaught failures get the same headers; the log names the failure, not its message', async () => {
  const unconfigured = await startGateway({ mode: 'production', omit: ['RL_APP'] })
  try {
    const response = await unconfigured.client().get(unconfigured.url('auth', '/'))
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=63072000; includeSubDomains')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    assert.equal((await unconfigured.client().get('http://auth.example.test/__insulin/gateway.css')).status, 301, 'http upgrades before anything else')
  } finally {
    await unconfigured.close()
  }

  const failing = await startGateway({ mode: 'production' })
  try {
    // A broken database: any lookup of a session throws, and nothing catches it until index.ts.
    await failing.sql('DROP TABLE sessions')
    const response = await failing.client().get(failing.url('auth', '/'), { headers: { Cookie: `insulin_session=${'a'.repeat(43)}` } })
    assert.equal(response.status, 500)
    assert.match(response.text, /Something went wrong/)
    for (const [name, value] of [
      ['strict-transport-security', 'max-age=63072000; includeSubDomains'], ['x-content-type-options', 'nosniff'],
      ['referrer-policy', 'strict-origin'], ['cache-control', 'no-store'], ['x-frame-options', 'DENY'],
    ]) {
      assert.equal(response.headers.get(name), value, name)
    }
    const line = failing.logs.map((entry) => entry.message).find((message) => message.includes('"event":"unhandled_error"'))
    assert.ok(line, 'logged')
    assert.match(line, /"error":"Error"/)
    assert.match(line, /"kind":"D1_ERROR"/)
    assert.doesNotMatch(line, /no such table|sessions|message/, 'no exception message')
  } finally {
    await failing.close()
  }
})

test('review 13: housekeeping deletes expired sessions, spent links and old mail records, a bounded batch after each write', async () => {
  const { id } = await h.user()
  const now = Date.now()
  const old = now - 3 * 24 * 60 * 60 * 1000
  for (let i = 0; i < 250; i += 1) await h.sql("INSERT INTO mail_log (recipient_hash, kind, org_id, created_at) VALUES (?1, 'verify_email', NULL, ?2)", `old-${i}`, old)
  await h.sql("INSERT INTO mail_log (recipient_hash, kind, org_id, created_at) VALUES ('recent', 'verify_email', NULL, ?1)", now)
  for (let i = 0; i < 5; i += 1) {
    await h.sql('INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, NULL, 0, ?3, ?3, ?4)', `expired-session-${i}`, id, old, now - 1)
    await h.sql("INSERT INTO email_tokens (token_hash, user_id, purpose, email, created_at, expires_at) VALUES (?1, ?2, 'reset_password', 'gone@example.test', ?3, ?4)", `expired-token-${i}`, id, old, now - 1)
  }
  const oldRows = async () => (await h.sql('SELECT COUNT(*) AS n FROM mail_log WHERE created_at = ?1', old))[0].n
  const settle = async (predicate) => {
    for (let attempt = 0; attempt < 100 && !(await predicate()); attempt += 1) await new Promise((accept) => setTimeout(accept, 30))
  }
  await h.signIn(h.client(), { email: uniqueEmail('nobody-housekeeping'), password: 'not a real account' })
  await settle(async () => (await oldRows()) <= 50)
  assert.equal(await oldRows(), 50, 'at most 200 mail-log rows per run')
  assert.equal((await h.sql("SELECT COUNT(*) AS n FROM sessions WHERE id_hash LIKE 'expired-session-%'"))[0].n, 0)
  assert.equal((await h.sql("SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash LIKE 'expired-token-%'"))[0].n, 0)
  assert.equal((await h.sql("SELECT COUNT(*) AS n FROM mail_log WHERE recipient_hash = 'recent'"))[0].n, 1, 'recent records stay')
  await h.signIn(h.client(), { email: uniqueEmail('nobody-housekeeping'), password: 'not a real account' })
  await settle(async () => (await oldRows()) === 0)
  assert.equal(await oldRows(), 0, 'the next write finishes the backlog')
})

test('review 13: with a cron trigger, the scheduled handler runs the same cleanup in larger batches', async () => {
  const old = Date.now() - 3 * 24 * 60 * 60 * 1000
  for (let i = 0; i < 300; i += 1) await h.sql("INSERT INTO mail_log (recipient_hash, kind, org_id, created_at) VALUES (?1, 'invitation', NULL, ?2)", `scheduled-${i}`, old)
  const worker = await h.mf.getWorker('gateway')
  const result = await worker.scheduled({ cron: '17 3 * * *' })
  assert.equal(result.outcome, 'ok')
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ((await h.sql("SELECT COUNT(*) AS n FROM mail_log WHERE recipient_hash LIKE 'scheduled-%'"))[0].n === 0) break
    await new Promise((accept) => setTimeout(accept, 30))
  }
  assert.equal((await h.sql("SELECT COUNT(*) AS n FROM mail_log WHERE recipient_hash LIKE 'scheduled-%'"))[0].n, 0)
})

test("T24: a pair's refusals, two SCIM requests at once and the fill log ids and counts only: no address, in any spelling, in any line", async () => {
  const sleep = (ms) => new Promise((accept) => setTimeout(accept, ms))
  const lines = (event) => h.logs.map((entry) => { try { return JSON.parse(entry.message) } catch { return null } }).filter((line) => line?.event === event)
  const count = async (query, ...params) => (await h.sql(query, ...params))[0].n
  const domain = 'bücher-t24.test'
  const punycode = emailKey(`x@${domain}`).slice(2)
  const nfc = `ida.t24@${domain}`
  const nfd = `ida.t24@${domain.normalize('NFD')}`
  const ascii = `ida.t24@${punycode}`
  const fresh = `new.t24@${punycode}`
  const filled = lines('email_keys_filled').length

  // Two confirmed accounts in two spellings of one address, as releases before the key could leave them; the second
  // written by the previous release, without a key (on purpose), for the fill.
  const passwordHash = await hashPassword(PASSWORD)
  const at = Date.now() - 24 * 60 * 60 * 1000
  const pair = [{ id: randomUUID(), email: nfc, key: emailKey(nfc) }, { id: randomUUID(), email: nfd, key: null }]
  for (const p of pair) {
    await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
      VALUES (?1, ?2, ?3, 'Ida Example', ?4, ?5, ?5, ?5)`, p.id, p.email, p.key, passwordHash, at)
  }
  const ids = pair.map((p) => p.id).sort().join(' ')

  // An owner verifies the punycode domain and creates a SCIM token: requests that change something, each followed by
  // the fill, which keys the second account and so makes the pair.
  const owner = await h.user({ name: 'Olga Owner' })
  const orgId = await h.org(owner.client, 'Pair Org')
  await h.sql('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', orgId, punycode, 'synthetic-token', Date.now())
  const created = await owner.client.post(h.url('auth', `/orgs/${orgId}/sso/scim-tokens`), { name: 'Test IdP' })
  assert.equal(created.status, 201, created.text.slice(0, 300))
  const token = /<code[^>]*>([A-Za-z0-9_-]{43})<\/code>/.exec(created.text)[1]
  const keyOf = async (id) => (await h.sql('SELECT email_key FROM users WHERE id = ?1', id))[0].email_key
  for (let attempt = 0; attempt < 200 && (await keyOf(pair[1].id)) === null; attempt += 1) await sleep(25)
  assert.equal(await keyOf(pair[1].id), ascii, 'keyed by the fill: a pair')
  assert.ok(lines('email_keys_filled').slice(filled).some((line) => line.keyed > 0), 'the fill ran and logged')

  const scim = (userName) => h.client().request(h.url('apex', '/scim/v2/Users'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/scim+json' },
    body: JSON.stringify({ schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName, active: true }),
  })

  // The pair's refusals: SCIM and a password sign-in in the punycode spelling reach neither account.
  const refused = await scim(ascii)
  assert.equal(refused.status, 409, refused.text)
  assert.deepEqual([JSON.parse(refused.text).scimType, JSON.parse(refused.text).detail], ['uniqueness', 'Two accounts use this address in different forms; ask the operators.'])
  const signIn = await h.signIn(h.client(), { email: ascii })
  assert.equal(signIn.status, 401)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = ?1', ascii), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1', orgId), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id IN (?2, ?3)', orgId, pair[0].id, pair[1].id), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id IN (?1, ?2)', pair[0].id, pair[1].id), 0)
  // Positive control: each exact spelling signs in.
  for (const p of pair) assert.equal((await h.signIn(h.client(), { email: p.email })).status, 303)
  assert.equal(await count('SELECT COUNT(*) AS n FROM sessions WHERE user_id IN (?1, ?2)', pair[0].id, pair[1].id), 2)

  // Two SCIM requests for a new address at once: one account, created, joined and linked once.
  const answers = await Promise.all([scim(fresh), scim(fresh)])
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [201, 409])
  const accounts = await h.sql('SELECT id FROM users WHERE email = ?1', fresh)
  assert.equal(accounts.length, 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM scim_users WHERE org_id = ?1 AND user_id = ?2', orgId, accounts[0].id), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM memberships WHERE org_id = ?1 AND user_id = ?2', orgId, accounts[0].id), 1)

  // What this scenario logged names ids and counts.
  for (let attempt = 0; attempt < 200 && !(lines('scim_account_pair').length && lines('scim_user_provisioned').some((line) => line.user === accounts[0].id)); attempt += 1) await sleep(25)
  assert.deepEqual(lines('scim_account_pair').at(-1), { event: 'scim_account_pair', org: orgId, users: ids })
  assert.ok(lines('account_pair').some((line) => line.users === ids && Object.keys(line).length === 2), 'account_pair: the ids only')
  assert.deepEqual(lines('scim_user_provisioned').filter((line) => line.user === accounts[0].id), [{ event: 'scim_user_provisioned', org: orgId, user: accounts[0].id }])
  for (const line of lines('email_keys_filled')) assert.deepEqual(Object.keys(line).sort(), ['event', 'keyed', 'remaining'])

  // No address, in any spelling, in any line.
  const text = h.logText()
  for (const address of [nfc, nfd, ascii, fresh, owner.email]) {
    for (const form of new Set([address, address.toUpperCase(), address.normalize('NFC'), address.normalize('NFD'), JSON.stringify(address).slice(1, -1), encodeURIComponent(address)])) {
      assert.ok(!text.includes(form), 'an address in the logs')
    }
  }
  assert.doesNotMatch(text, /ida\.t24|new\.t24|cher-t24/i, 'nor its local part or its domain, in any spelling')
})
