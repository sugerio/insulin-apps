#!/usr/bin/env node
// Local fixtures for the gateway's enterprise single sign-on (DESIGN.md §7) on the local stack (npm run dev), for
// people trying it, the docs' screenshots and the e2e run: locally DNS can't verify a domain and no real identity
// provider may be used, yet an identity provider needs a verified domain.
//
//   node scripts/dev-sso.mjs verify-domain --org <organization id> --domain <domain> [--state <dir>] [--config <path>]
//   node scripts/dev-sso.mjs idp [--port 8799] --gateway https://insulinapps.localhost:<port>
//
// verify-domain marks a domain an organization's owner claimed on its Single sign-on page as verified, in the local D1
// only, with `wrangler d1 execute DB --local` on the dev stack's state (.dev/state) and gateway config
// (.dev/gateway.wrangler.json), both written by npm run dev, as dev.mjs writes the limit catalogs. It takes only a
// UUID organization id and a domain that is example.com, example.org, example.net or under one, or ends in .test, so
// no real domain can be marked; the unique index still refuses a domain another local organization verified.
//
// idp is a stand-in SAML identity provider at https://idp.localhost:<port>, on 127.0.0.1 only, with a self-signed
// certificate and a signing key made at start (test/helpers/saml-idp.mjs) and kept only in memory. It prints the
// entity ID, sign-in URL and certificate to paste into the gateway's Add page. On GET /sso?SAMLRequest=… it asks whom
// to sign in as (an address at .test or example.*) and auto-posts a signed response to the ACS the request names,
// answering its id, but only to an ACS on the --gateway origin whose path is /sso/saml/<provider id>/acs: for any other
// it signs nothing and answers 400. "Sign in as someone at another domain" and "Send an unsigned response" give the
// abuse cases.
//
// Why neither can reach production: this file isn't in src/, so it's never deployed and no gateway code knows it or
// its key; verify-domain always passes --local (never --remote) and refuses a real domain; the stand-in listens on
// loopback only and refuses a --gateway other than https://insulinapps.localhost:<port>, so it posts only to the local
// gateway. The gateway gets no new path, flag or relaxed check (identity provider URLs stay https).
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:https'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { inflateRawSync } from 'node:zlib'
import { encode, makeIdentityProviderKey, samlResponse, signResponse } from '../test/helpers/saml-idp.mjs'
import { gatewayDir } from './app-config.mjs'
import { DEV_STATE, wrangler } from './dev.mjs'

/** The gateway's wrangler config that `npm run dev` writes (writeDevConfigs in app-config.mjs). */
export const DEV_GATEWAY_CONFIG = join(gatewayDir, '.dev', 'gateway.wrangler.json')
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_TELEMETRY_DISABLED: '1' }

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ACS_PATH = new RegExp(`^/sso/saml/${UUID_V4.source.slice(1, -1)}/acs$`)
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const LOCAL_PART = /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/
const EXAMPLE_DOMAINS = ['example.com', 'example.org', 'example.net']
const OTHER_DOMAIN = 'other-domain.test'
const GATEWAY_HOST = 'insulinapps.localhost'
const HTTP_POST = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST'
const REQUEST_ID = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/
const PENDING_FOR_MS = 10 * 60_000
const MAX_PENDING = 1000
const MAX_FORM_BYTES = 16_384

/** An organization id as the gateway makes them (crypto.randomUUID: a lower-case v4 UUID). */
export const allowedOrg = (org) => typeof org === 'string' && UUID_V4.test(org)

/**
 * A domain no one can own: example.com, example.org, example.net or a subdomain of one (RFC 2606), or one ending in
 * .test. Lower case only, valid hostname labels; anything else (upper case included) is refused, not rewritten.
 */
export function allowedDomain(domain) {
  if (typeof domain !== 'string' || domain.length > 253) return false
  const labels = domain.split('.')
  if (!labels.every((label) => LABEL.test(label))) return false
  if (EXAMPLE_DOMAINS.some((reserved) => domain === reserved || domain.endsWith(`.${reserved}`))) return true
  return labels.length >= 2 && labels.at(-1) === 'test'
}

/** An address at an allowed domain, lower case, whose local part needs no escaping in XML or HTML. */
export function allowedAddress(email) {
  if (typeof email !== 'string' || email.length > 254) return false
  const at = email.lastIndexOf('@')
  if (at < 1) return false
  const local = email.slice(0, at)
  return local.length <= 64 && LOCAL_PART.test(local) && allowedDomain(email.slice(at + 1))
}

/**
 * The origin of the local gateway, `https://insulinapps.localhost:<port>`, from --gateway; throws for anything else
 * (another host or scheme, no port, credentials, a path, query or fragment), saying why.
 */
export function parseGateway(href) {
  if (typeof href !== 'string' || !href) throw new Error('Give --gateway https://insulinapps.localhost:<port>, the local stack\'s address.')
  let url
  try {
    url = new URL(href)
  } catch {
    throw new Error(`Refusing --gateway ${JSON.stringify(href)}: it isn't a URL; give https://insulinapps.localhost:<port>.`)
  }
  const problem = url.protocol !== 'https:' ? 'it must be https (run the local stack with https for SAML)'
    : url.hostname !== GATEWAY_HOST ? `its host must be exactly ${GATEWAY_HOST}`
    : !url.port ? `it must name the local stack's port, as https://${GATEWAY_HOST}:8787`
    : url.username || url.password ? 'it must carry no user name or password'
    : url.pathname !== '/' ? 'it must have no path'
    : url.search || url.hash || /[?#]/.test(href) ? 'it must have no query or fragment'
    : url.origin !== `https://${GATEWAY_HOST}:${url.port}` || (href !== url.origin && href !== `${url.origin}/`) ? `write it as https://${GATEWAY_HOST}:${url.port}`
    : null
  if (problem) throw new Error(`Refusing --gateway ${JSON.stringify(href)}: ${problem}.`)
  return url.origin
}

/**
 * Why the stand-in won't answer an AuthnRequest whose AssertionConsumerServiceURL is `acsUrl`, or null when it is
 * exactly `<gateway origin>/sso/saml/<provider id>/acs`.
 */
export function acsProblem(acsUrl, gatewayOrigin) {
  let origin
  try {
    origin = parseGateway(gatewayOrigin)
  } catch (error) {
    return error.message
  }
  if (typeof acsUrl !== 'string' || !acsUrl) return 'the request names no AssertionConsumerServiceURL'
  let url
  try {
    url = new URL(acsUrl)
  } catch {
    return 'its AssertionConsumerServiceURL isn\'t a URL'
  }
  if (url.username || url.password) return 'its AssertionConsumerServiceURL carries a user name or password'
  if (url.origin !== origin) return `its AssertionConsumerServiceURL is on ${url.origin}, not the local gateway ${origin}`
  if (url.search || url.hash || !ACS_PATH.test(url.pathname)) return 'its AssertionConsumerServiceURL\'s path isn\'t /sso/saml/<provider id>/acs'
  if (url.href !== acsUrl) return `its AssertionConsumerServiceURL isn't written as ${url.href}`
  return null
}

export const acsAllowed = (acsUrl, gatewayOrigin) => acsProblem(acsUrl, gatewayOrigin) === null

// verify-domain

function checkClaim(org, domain) {
  if (org === undefined) throw new Error('Give --org <organization id>.')
  if (domain === undefined) throw new Error('Give --domain <domain>.')
  if (!allowedOrg(org)) throw new Error(`Refusing --org ${JSON.stringify(org)}: an organization id is a lower-case v4 UUID, as the gateway makes them.`)
  if (!allowedDomain(domain)) {
    throw new Error(`Refusing --domain ${JSON.stringify(domain)}: only example.com, example.org, example.net, a domain under one, or a domain ending in .test (lower case) can be marked verified locally.`)
  }
}

const quote = (value) => `'${value.replaceAll('\'', '\'\'')}'`

/** wrangler's argv for one statement on the local D1, always --local; the paths absolute, so neither reads as a flag. */
function localD1(sql, { state = DEV_STATE, config = DEV_GATEWAY_CONFIG } = {}) {
  if (typeof state !== 'string' || !state) throw new Error('Give --state <dir>, the local stack\'s state directory.')
  if (typeof config !== 'string' || !config) throw new Error('Give --config <path>, the dev stack\'s gateway config.')
  return [wrangler, 'd1', 'execute', 'DB', '--local', '--persist-to', resolve(state), '--config', resolve(config), '--json', '--command', sql]
}

/**
 * The command that marks `domain`, claimed by `org`, verified at `now` in the local D1 (the argv, wrangler first).
 * Throws for an id or domain it doesn't accept, before anything runs.
 */
export function verifyDomainCommand({ org, domain, state, config, now = Date.now() } = {}) {
  checkClaim(org, domain)
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error('now must be a time in milliseconds')
  // Both values match strict patterns above (no quote can be in them); quoted anyway.
  return localD1(`UPDATE sso_domains SET verified_at = ${now} WHERE org_id = ${quote(org)} AND domain = ${quote(domain)} AND verified_at IS NULL`, { state, config })
}

/** The command that reads the claim's verified_at back (JSON). */
export function verifiedAtCommand({ org, domain, state, config } = {}) {
  checkClaim(org, domain)
  return localD1(`SELECT verified_at FROM sso_domains WHERE org_id = ${quote(org)} AND domain = ${quote(domain)}`, { state, config })
}

function runWrangler([command, ...args]) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { cwd: gatewayDir, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => accept({ code, stdout, stderr }))
  })
}

/** What wrangler said went wrong: the `--json` error's text, else its output without colours. */
function wranglerError({ stdout, stderr }) {
  const output = `${stdout}\n${stderr}`
  const text = /"text":\s*("(?:[^"\\]|\\.)*")/.exec(output)
  if (text) return JSON.parse(text[1])
  return output.replace(/\u001b\[[0-9;]*m/g, '').trim() || 'no output'
}

/**
 * Marks the claim verified in the local D1 and reports what happened: verified now, verified before (nothing
 * changed), not claimed by that organization, or refused because another local organization verified the domain.
 */
export async function verifyDomain({ org, domain, state = DEV_STATE, config = DEV_GATEWAY_CONFIG, log = console.log } = {}) {
  const now = Date.now()
  const update = verifyDomainCommand({ org, domain, state, config, now })
  if (!existsSync(resolve(config))) {
    throw new Error(`No gateway config at ${resolve(config)}: npm run dev writes it (writeDevConfigs in scripts/app-config.mjs) when the local stack starts. Start the stack once, or pass --config.`)
  }
  if (!existsSync(resolve(state))) {
    throw new Error(`No local state at ${resolve(state)}: start the local stack (npm run dev), make the organization and claim ${domain} on its Single sign-on page first, or pass --state.`)
  }
  const updated = await runWrangler(update)
  if (updated.code !== 0) {
    const message = wranglerError(updated)
    if (/UNIQUE constraint failed/i.test(message)) {
      throw new Error(`Another local organization already verified ${domain}; the unique index on verified domains refused it (${message}). Nothing changed.`)
    }
    throw new Error(`wrangler d1 execute failed: ${message}`)
  }
  const read = await runWrangler(verifiedAtCommand({ org, domain, state, config }))
  if (read.code !== 0) throw new Error(`Reading the claim back failed: ${wranglerError(read)}`)
  let results
  try {
    results = JSON.parse(read.stdout.slice(read.stdout.indexOf('[')))[0]?.results ?? []
  } catch {
    throw new Error(`Reading the claim back gave no JSON: ${wranglerError(read)}`)
  }
  if (!results.length) {
    throw new Error(`Organization ${org} hasn't claimed ${domain} in the local stack: claim it on the organization's Single sign-on page first (Domains), then run this again. Nothing changed.`)
  }
  const verifiedAt = results[0].verified_at
  if (verifiedAt === now) {
    log(`Verified ${domain} for organization ${org} in the local D1 (${resolve(state)}).`)
    return { changed: true, verifiedAt }
  }
  if (verifiedAt == null) throw new Error(`${domain} is still unverified for organization ${org}; nothing changed.`)
  log(`${domain} was already verified for organization ${org} (at ${new Date(verifiedAt).toISOString()}); nothing changed.`)
  return { changed: false, verifiedAt }
}

// idp

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[char])
const unescapeXml = (value) => value.replace(/&(lt|gt|quot|apos|amp);/g, (_, entity) => ({ lt: '<', gt: '>', quot: '"', apos: '\'', amp: '&' })[entity])

/** The id and ACS of an HTTP-Redirect AuthnRequest (base64 of deflate-raw XML), or `{ problem }` saying why not. */
export function readAuthnRequest(samlRequest) {
  if (typeof samlRequest !== 'string' || !samlRequest) return { problem: 'there is no SAMLRequest' }
  if (samlRequest.length > 32_768) return { problem: 'the SAMLRequest is too long' }
  let xml
  try {
    xml = inflateRawSync(Buffer.from(samlRequest, 'base64'), { maxOutputLength: 65_536 }).toString('utf8')
  } catch {
    return { problem: 'the SAMLRequest isn\'t base64 of a deflated AuthnRequest (the HTTP-Redirect binding)' }
  }
  const root = /<(?:[A-Za-z_][\w.-]*:)?AuthnRequest\b([^>]*)>/.exec(xml)
  if (!root) return { problem: 'the SAMLRequest isn\'t an AuthnRequest' }
  const attribute = (name) => {
    const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(root[1])
    return match ? unescapeXml(match[1] ?? match[2]) : null
  }
  const id = attribute('ID')
  const binding = attribute('ProtocolBinding')
  if (!id || !REQUEST_ID.test(id)) return { problem: 'the AuthnRequest\'s ID is missing or isn\'t an XML id' }
  if (binding && binding !== HTTP_POST) return { problem: `the AuthnRequest asks for the ${binding} binding; this stand-in answers with HTTP-POST only` }
  return { id, acs: attribute('AssertionConsumerServiceURL') }
}

const STYLE = 'body{font-family:system-ui,sans-serif;margin:0;background:#f6f6f7;color:#111}main{max-width:32rem;margin:3rem auto;padding:2rem;background:#fff;border:1px solid #ddd;border-radius:8px}'
  + 'h1{font-size:1.4rem;margin-top:0}label{display:block;font-weight:600;margin-top:1rem}input[type=email]{width:100%;box-sizing:border-box;padding:.5rem;font-size:1rem;margin:.25rem 0}'
  + 'button{display:block;width:100%;margin-top:.6rem;padding:.6rem;font-size:1rem;cursor:pointer}.note,.hint{color:#555;font-size:.9rem}.error{color:#a00;font-weight:600}'
  + 'code,pre{font-size:.8rem;word-break:break-all;white-space:pre-wrap}'

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`
}

function signInForm({ token, acs, email = '', error = '' }) {
  return page('Sign in as', '<h1>Sign in as</h1>'
    + `<p class="note">Insulin Apps local IdP: a stand-in identity provider for the local stack only. Its answer goes to <code>${escapeHtml(acs)}</code>.</p>`
    + (error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : '')
    + '<form method="post" action="/sso">'
    + `<input type="hidden" name="token" value="${escapeHtml(token)}">`
    + '<label for="email">Address</label>'
    + `<input id="email" name="email" type="email" required autocomplete="off" placeholder="anna@acme.test" value="${escapeHtml(email)}">`
    + `<p class="hint">At a domain ending in .test, or example.com, example.org, example.net or under one. "Sign in as someone at another domain" answers for the same name at ${OTHER_DOMAIN}.</p>`
    + '<button type="submit" name="action" value="sign-in">Sign in</button>'
    + '<button type="submit" name="action" value="other-domain">Sign in as someone at another domain</button>'
    + '<button type="submit" name="action" value="unsigned">Send an unsigned response</button>'
    + '</form>')
}

function autoPost(acs, response) {
  return page('Signing you in', `<form method="post" action="${escapeHtml(acs)}">`
    + `<input type="hidden" name="SAMLResponse" value="${escapeHtml(response)}">`
    + '<p>Returning you to Insulin Apps.</p><button type="submit">Continue</button></form>'
    + '<script>document.forms[0].submit()</script>')
}

function send(response, status, html) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(html)
}

async function readForm(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_FORM_BYTES) return null
    chunks.push(chunk)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Starts the stand-in identity provider on 127.0.0.1:`port` (0 for any free port) for the local gateway at `gateway`.
 * Resolves with its entity ID, sign-in URL, signing certificate and `close()`.
 */
export async function startIdp({ port = 8799, gateway, log = console.log } = {}) {
  const gatewayOrigin = parseGateway(gateway)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`Refusing --port ${JSON.stringify(port)}: give a port number.`)
  const tls = makeIdentityProviderKey('idp.localhost')
  const signing = makeIdentityProviderKey('Insulin Apps local IdP')
  const pending = new Map()
  let idp = null

  const refuse = (response, problem) => {
    log(`Refused a sign-in request, signing nothing: ${problem}.`)
    send(response, 400, page('Request refused', '<h1>This request was refused</h1>'
      + `<p>${escapeHtml(problem)}.</p><p class="note">Nothing was signed. This stand-in answers only <code>${escapeHtml(gatewayOrigin)}/sso/saml/&lt;provider id&gt;/acs</code>.</p>`))
  }

  async function handle(request, response) {
    if (!idp) return send(response, 503, page('Starting', '<p>Starting.</p>'))
    // Only the names it's reached by on loopback, so a page elsewhere can't rebind a name of its own to it.
    if (request.headers.host !== idp.host && request.headers.host !== `127.0.0.1:${idp.port}`) {
      return send(response, 421, page('Wrong address', `<p>Open this stand-in at <code>${escapeHtml(idp.origin)}</code>.</p>`))
    }
    const url = new URL(request.url, idp.origin)
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/saml')) {
      return send(response, 200, page('Insulin Apps local IdP', '<h1>Insulin Apps local IdP</h1>'
        + '<p class="note">A stand-in SAML identity provider for the local stack only, with a key made when it started.</p>'
        + `<p>Entity ID: <code>${escapeHtml(idp.entityId)}</code></p><p>Sign-in URL: <code>${escapeHtml(idp.ssoUrl)}</code></p>`
        + `<p>Certificate:</p><pre>${escapeHtml(signing.certificate)}</pre>`))
    }
    if (url.pathname !== '/sso') return send(response, 404, page('Not found', '<p>Not found.</p>'))
    const now = Date.now()
    for (const [token, entry] of pending) if (entry.expires <= now) pending.delete(token)

    if (request.method === 'GET') {
      const authn = readAuthnRequest(url.searchParams.get('SAMLRequest'))
      const problem = authn.problem ?? acsProblem(authn.acs, gatewayOrigin)
      if (problem) return refuse(response, problem)
      while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value)
      const token = randomBytes(32).toString('base64url')
      pending.set(token, { id: authn.id, acs: authn.acs, expires: now + PENDING_FOR_MS })
      return send(response, 200, signInForm({ token, acs: authn.acs }))
    }

    if (request.method === 'POST') {
      const form = await readForm(request)
      if (!form) return send(response, 413, page('Too large', '<p>The form is too large.</p>'))
      const token = form.get('token') ?? ''
      const entry = pending.get(token)
      if (!entry) {
        return send(response, 400, page('Start again', '<h1>Start again</h1><p>This sign-in request is unknown, expired or already answered. Start again from the gateway\'s sign-in page.</p>'))
      }
      // A typed address is trimmed and lower-cased before the check, which itself takes lower case only.
      const email = (form.get('email') ?? '').trim().toLowerCase()
      const action = form.get('action')
      if (!['sign-in', 'other-domain', 'unsigned'].includes(action)) {
        return send(response, 400, signInForm({ token, acs: entry.acs, email, error: 'Choose one of the three buttons.' }))
      }
      if (!allowedAddress(email)) {
        return send(response, 400, signInForm({ token, acs: entry.acs, email, error: 'Type an address at a domain ending in .test, or at example.com, example.org, example.net or under one.' }))
      }
      pending.delete(token)
      // Checked when the request came; checked again before anything is signed.
      const problem = acsProblem(entry.acs, gatewayOrigin)
      if (problem) return refuse(response, problem)
      const name = email.slice(0, email.lastIndexOf('@'))
      const asserted = action === 'other-domain' ? `${name}@${OTHER_DOMAIN}` : email
      const xml = samlResponse({
        issuer: idp.entityId,
        email: asserted,
        displayName: name,
        acs: entry.acs,
        entityId: entry.acs.slice(0, -'/acs'.length),
        requestId: entry.id,
      })
      const body = action === 'unsigned' ? xml : signResponse(xml, signing)
      log(`${action === 'unsigned' ? 'Sent an unsigned' : 'Signed a'} response for ${asserted} to ${entry.acs} (in response to ${entry.id}).`)
      return send(response, 200, autoPost(entry.acs, encode(body)))
    }
    return send(response, 405, page('Not allowed', '<p>Only GET and POST.</p>'))
  }

  const server = createServer({ key: tls.privateKey, cert: tls.certificate }, (request, response) => {
    handle(request, response).catch((error) => {
      log(`Failed: ${error.message}`)
      if (response.headersSent) response.destroy()
      else send(response, 500, page('Failed', '<p>The stand-in failed; see its terminal.</p>'))
    })
  })
  await new Promise((accept, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      accept()
    })
  })
  const bound = server.address().port
  const origin = `https://idp.localhost:${bound}`
  idp = { port: bound, host: `idp.localhost:${bound}`, origin, entityId: `${origin}/saml`, ssoUrl: `${origin}/sso` }
  return {
    port: bound,
    origin,
    gateway: gatewayOrigin,
    entityId: idp.entityId,
    ssoUrl: idp.ssoUrl,
    certificate: signing.certificate,
    close: () => new Promise((accept) => {
      server.close(() => accept())
      server.closeAllConnections()
    }),
  }
}

const USAGE = `Usage:
  node scripts/dev-sso.mjs verify-domain --org <organization id> --domain <domain> [--state <dir>] [--config <path>]
  node scripts/dev-sso.mjs idp [--port 8799] --gateway https://insulinapps.localhost:<port>`

function options(args, spec) {
  try {
    return parseArgs({ args, options: spec }).values
  } catch (error) {
    throw new Error(`${error.message}\n${USAGE}`)
  }
}

export async function main(argv) {
  const [command, ...args] = argv
  if (command === 'verify-domain') {
    const values = options(args, { org: { type: 'string' }, domain: { type: 'string' }, state: { type: 'string' }, config: { type: 'string' } })
    await verifyDomain(values)
    return
  }
  if (command === 'idp') {
    const values = options(args, { port: { type: 'string', default: '8799' }, gateway: { type: 'string' } })
    const port = /^\d{1,5}$/.test(values.port) ? Number(values.port) : values.port
    const idp = await startIdp({ port, gateway: values.gateway })
    console.log(`
  Insulin Apps local IdP, a stand-in SAML identity provider for the local stack only
  Listening on ${idp.origin} (127.0.0.1 only, a self-signed certificate); answers only ${idp.gateway}/sso/saml/<provider id>/acs
  Its key is made at start: after a restart, add the provider again with the new certificate.

  For the gateway's Add page (SAML):
  Entity ID     ${idp.entityId}
  Sign-in URL   ${idp.ssoUrl}
  Certificate

${idp.certificate}`)
    return
  }
  throw new Error(USAGE)
}

if (process.argv[1] && process.argv[1].endsWith('dev-sso.mjs')) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
