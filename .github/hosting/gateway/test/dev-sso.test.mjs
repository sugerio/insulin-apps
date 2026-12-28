// scripts/dev-sso.mjs, the local single sign-on fixtures: what they accept and refuse, without wrangler or Miniflare.
// The stand-in identity provider runs on a free loopback port and its answers go through the gateway's own SAML
// validator (src/sso/saml.ts). All data is synthetic.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:https'
import { isAbsolute } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import {
  DEV_GATEWAY_CONFIG, acsAllowed, acsProblem, allowedAddress, allowedDomain, allowedOrg, parseGateway, readAuthnRequest,
  startIdp, verifiedAtCommand, verifyDomainCommand,
} from '../scripts/dev-sso.mjs'
import { DEV_STATE } from '../scripts/dev.mjs'
import { SamlError, authnRequest, newRequestId, parseCertificates, validateResponse } from '../src/sso/saml.ts'

const ORG = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b'
const PROVIDER = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const GATEWAY = 'https://insulinapps.localhost:8787'
const ACS = `${GATEWAY}/sso/saml/${PROVIDER}/acs`

test('domains: example.com, .org, .net and under them, or ending in .test; lower case only', () => {
  for (const domain of ['example.com', 'example.org', 'example.net', 'sub.example.org', 'a.b.example.net', 'acme.test', 'sso.acme.test', 'xn--bcher-kva.test', 'example.com.evil.test']) {
    assert.equal(allowedDomain(domain), true, domain)
  }
  for (const domain of [
    'gmail.com', 'evil-example.com', 'example.co', 'example.com.evil.com', 'insulinapps.com', 'insulinapps.localhost', 'test', '.test',
    'acme.test.', 'acme..test', '-acme.test', 'acme-.test', 'ac_me.test', 'Example.com', 'ACME.TEST', 'acme.testing', 'acme.test.com',
    'example.com ', ' example.com', 'example.com\n', `${'a'.repeat(64)}.test`, '', undefined, null, 42,
  ]) {
    assert.equal(allowedDomain(domain), false, String(domain))
  }
  assert.equal(allowedDomain(`${'a'.repeat(63)}.test`), true)
})

test('addresses: a plain lower-case local part at an allowed domain', () => {
  for (const email of ['anna@acme.test', 'anna.lee+sso@example.com', 'a_b-c@sub.example.net']) assert.equal(allowedAddress(email), true, email)
  for (const email of [
    'anna@acme.invalid', 'anna@acme.example', 'anna@insulinapps.localhost', 'Anna@acme.test', 'anna@ACME.test', '@acme.test', 'anna@', 'anna', 'an"na@acme.test',
    'an<na@acme.test', 'an&na@acme.test', 'a b@acme.test', '.anna@acme.test', 'anna.@acme.test', 'an..na@acme.test', 'anna@acme.test@acme.test',
    `${'a'.repeat(65)}@acme.test`, undefined,
  ]) {
    assert.equal(allowedAddress(email), false, String(email))
  }
})

test('organization ids: a lower-case v4 UUID only', () => {
  assert.equal(allowedOrg(ORG), true)
  for (const org of [ORG.toUpperCase(), '3f2b8c1e-5d4a-1e6f-9a7b-1c2d3e4f5a6b', '3f2b8c1e-5d4a-4e6f-7a7b-1c2d3e4f5a6b', `${ORG}x`, ORG.slice(1), '1', `${ORG}' OR '1'='1`, '', undefined]) {
    assert.equal(allowedOrg(org), false, String(org))
  }
})

test('verify-domain always runs wrangler on the local D1, and runs nothing for an id or domain it refuses', () => {
  const now = 1_767_000_000_000
  const argv = verifyDomainCommand({ org: ORG, domain: 'acme.test', now })
  assert.match(argv[0], /wrangler(\.cmd)?$/)
  assert.deepEqual(argv.slice(1, 5), ['d1', 'execute', 'DB', '--local'])
  assert.equal(argv[argv.indexOf('--persist-to') + 1], DEV_STATE)
  assert.equal(argv[argv.indexOf('--config') + 1], DEV_GATEWAY_CONFIG)
  assert.equal(argv.at(-2), '--command')
  assert.equal(argv.at(-1), `UPDATE sso_domains SET verified_at = ${now} WHERE org_id = '${ORG}' AND domain = 'acme.test' AND verified_at IS NULL`)

  const commands = [
    argv,
    verifyDomainCommand({ org: ORG, domain: 'sso.example.com', state: '/tmp/screenshots-state', config: 'gateway.json' }),
    verifiedAtCommand({ org: ORG, domain: 'example.org' }),
    // A path that reads like a flag stays a path.
    verifyDomainCommand({ org: ORG, domain: 'acme.test', state: '--remote', config: '--remote' }),
  ]
  for (const command of commands) {
    assert.ok(command.includes('--local'), command.join(' '))
    assert.ok(!command.includes('--remote'), command.join(' '))
    assert.ok(isAbsolute(command[command.indexOf('--persist-to') + 1]))
    assert.ok(isAbsolute(command[command.indexOf('--config') + 1]))
  }
  assert.equal(commands[1][commands[1].indexOf('--persist-to') + 1], '/tmp/screenshots-state')
  assert.match(commands[2].at(-1), /^SELECT verified_at FROM sso_domains WHERE org_id = '[0-9a-f-]{36}' AND domain = 'example\.org'$/)
  assert.ok(commands[2].includes('--json'))

  for (const [org, domain] of [
    [ORG, 'gmail.com'], [ORG, 'insulinapps.com'], [ORG, 'evil-example.com'], [ORG, 'Example.com'], [ORG, 'acme.test\'; DROP TABLE sso_domains; --'],
    ['not-a-uuid', 'acme.test'], [`${ORG}'--`, 'acme.test'], [undefined, 'acme.test'], [ORG, undefined],
  ]) {
    assert.throws(() => verifyDomainCommand({ org, domain }), /Refusing|Give/, `${org} ${domain}`)
    assert.throws(() => verifiedAtCommand({ org, domain }), /Refusing|Give/, `${org} ${domain}`)
  }
})

test('--gateway: exactly https://insulinapps.localhost:<port>', () => {
  assert.equal(parseGateway(GATEWAY), GATEWAY)
  assert.equal(parseGateway(`${GATEWAY}/`), GATEWAY)
  assert.equal(parseGateway('https://insulinapps.localhost:9443'), 'https://insulinapps.localhost:9443')
  for (const href of [
    'https://insulinapps.com', 'https://insulinapps.com:8787', 'https://www.insulinapps.com', 'https://insulinapps.localhost.example.com:8787',
    'https://insulinapps.localhost.example.com', 'https://evil.insulinapps.localhost:8787', 'https://idp.localhost:8787', 'http://insulinapps.localhost:8787',
    'https://insulinapps.localhost', 'https://insulinapps.localhost:443', 'https://user:pass@insulinapps.localhost:8787', 'https://user@insulinapps.localhost:8787',
    `${GATEWAY}/sso`, `${GATEWAY}/?a=1`, `${GATEWAY}?`, `${GATEWAY}#x`, `${GATEWAY}/#`, 'HTTPS://INSULINAPPS.LOCALHOST:8787', ' https://insulinapps.localhost:8787',
    'https://insulinapps.localhost:8787\n', 'https://127.0.0.1:8787', 'insulinapps.localhost:8787', 'not a url', '', undefined,
  ]) {
    assert.throws(() => parseGateway(href), /Refusing --gateway|Give --gateway/, String(href))
  }
})

test('the ACS: on the --gateway origin, at /sso/saml/<provider id>/acs, and nowhere else', () => {
  assert.equal(acsAllowed(ACS, GATEWAY), true)
  assert.equal(acsProblem(ACS, GATEWAY), null)
  for (const acs of [
    `https://insulinapps.com/sso/saml/${PROVIDER}/acs`,
    `https://insulinapps.com:8787/sso/saml/${PROVIDER}/acs`,
    `https://insulinapps.localhost.example.com:8787/sso/saml/${PROVIDER}/acs`,
    `https://insulinapps.localhost.example.com/sso/saml/${PROVIDER}/acs`,
    `https://evil.insulinapps.localhost:8787/sso/saml/${PROVIDER}/acs`,
    `https://insulinapps.localhost:8788/sso/saml/${PROVIDER}/acs`,
    `http://insulinapps.localhost:8787/sso/saml/${PROVIDER}/acs`,
    `https://user:pass@insulinapps.localhost:8787/sso/saml/${PROVIDER}/acs`,
    `${GATEWAY}/sso/saml/${PROVIDER}`,
    `${GATEWAY}/sso/saml/${PROVIDER}/acs/`,
    `${GATEWAY}/sso/saml/${PROVIDER}/acs?next=/`,
    `${GATEWAY}/sso/saml/${PROVIDER}/acs#x`,
    `${GATEWAY}/sso/oidc/${PROVIDER}/callback`,
    `${GATEWAY}/sso/saml/not-a-uuid/acs`,
    `${GATEWAY}/sso/saml/${PROVIDER.toUpperCase()}/acs`,
    `${GATEWAY}/other/../sso/saml/${PROVIDER}/acs`,
    `${GATEWAY}/sso/saml/${PROVIDER}/acs/../acs`,
    `javascript:alert(1)//${GATEWAY}/sso/saml/${PROVIDER}/acs`,
    '', undefined,
  ]) {
    assert.equal(acsAllowed(acs, GATEWAY), false, String(acs))
    assert.equal(typeof acsProblem(acs, GATEWAY), 'string')
  }
  // Nor when the gateway given is itself not the local one.
  assert.equal(acsAllowed(`https://insulinapps.com/sso/saml/${PROVIDER}/acs`, 'https://insulinapps.com'), false)
  assert.equal(acsAllowed(`http://insulinapps.localhost:8787/sso/saml/${PROVIDER}/acs`, 'http://insulinapps.localhost:8787'), false)
})

const redirectParameter = (xml) => deflateRawSync(Buffer.from(xml, 'utf8')).toString('base64')
const requestFor = (acsUrl, id = newRequestId()) => ({
  id,
  parameter: redirectParameter(authnRequest({ entityId: acsUrl.replace(/\/acs$/, ''), acsUrl }, id, 'https://idp.localhost:8799/sso', Date.now())),
})

test('the gateway\'s own AuthnRequest reads back as its id and ACS', () => {
  const { id, parameter } = requestFor(ACS)
  assert.deepEqual(readAuthnRequest(parameter), { id, acs: ACS })
  assert.match(readAuthnRequest('not deflated').problem, /deflated/)
  assert.match(readAuthnRequest(redirectParameter('<samlp:Response ID="_x"/>')).problem, /AuthnRequest/)
  assert.match(readAuthnRequest(redirectParameter('<samlp:AuthnRequest ID="1&lt;x" AssertionConsumerServiceURL="x"/>')).problem, /ID/)
  assert.match(readAuthnRequest(redirectParameter(`<samlp:AuthnRequest ID="_x" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Artifact" AssertionConsumerServiceURL="${ACS}"/>`)).problem, /HTTP-POST only/)
  assert.match(readAuthnRequest(undefined).problem, /no SAMLRequest/)
})

function fetchIdp(idp, path, { method = 'GET', body, host = `idp.localhost:${idp.port}` } = {}) {
  return new Promise((accept, reject) => {
    const headers = { Host: host }
    if (body) Object.assign(headers, { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) })
    // The stand-in's certificate is self-signed, made at start: nothing to trust it by.
    const outgoing = request({ host: '127.0.0.1', port: idp.port, path, method, headers, rejectUnauthorized: false, agent: false }, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { text += chunk })
      response.on('end', () => accept({ status: response.statusCode, text }))
    })
    outgoing.on('error', reject)
    outgoing.end(body)
  })
}

const tokenIn = (html) => /name="token" value="([^"]+)"/.exec(html)?.[1]
const unescapeHtml = (text) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'' })[entity])
const samlResponseIn = (html) => {
  const match = /name="SAMLResponse" value="([^"]+)"/.exec(html)
  return match ? unescapeHtml(match[1]) : null
}

test('the stand-in identity provider: on loopback, answering only the local gateway\'s ACS, signed as asked', async (t) => {
  await assert.rejects(startIdp({ port: 0, gateway: 'https://insulinapps.com' }), /Refusing --gateway/)
  await assert.rejects(startIdp({ port: 0, gateway: 'https://insulinapps.localhost.example.com:8787' }), /Refusing --gateway/)

  const logs = []
  const idp = await startIdp({ port: 0, gateway: GATEWAY, log: (line) => logs.push(line) })
  t.after(() => idp.close())
  assert.equal(idp.entityId, `https://idp.localhost:${idp.port}/saml`)
  assert.equal(idp.ssoUrl, `https://idp.localhost:${idp.port}/sso`)
  const certificates = parseCertificates(idp.certificate)
  assert.equal(certificates?.length, 1)
  const validate = (samlResponse, acsUrl = ACS) => validateResponse({
    samlResponse, idp: { entityId: idp.entityId, certificates }, sp: { entityId: acsUrl.replace(/\/acs$/, ''), acsUrl }, now: Date.now(),
  })

  // Refused, signing nothing and storing nothing: an ACS on production, on a look-alike host, or at another path.
  for (const acs of [
    `https://insulinapps.com/sso/saml/${PROVIDER}/acs`,
    `https://insulinapps.localhost.example.com:8787/sso/saml/${PROVIDER}/acs`,
    `${GATEWAY}/sso/saml/${PROVIDER}/acs/../../../../oauth/acs`,
    `${GATEWAY}/sso/saml/not-a-uuid/acs`,
  ]) {
    const refused = await fetchIdp(idp, `/sso?SAMLRequest=${encodeURIComponent(requestFor(acs).parameter)}`)
    assert.equal(refused.status, 400, acs)
    assert.match(refused.text, /This request was refused/)
    assert.equal(samlResponseIn(refused.text), null)
    assert.equal(tokenIn(refused.text), undefined)
  }
  assert.match(logs.join('\n'), /on https:\/\/insulinapps\.com, not the local gateway/)
  assert.equal((await fetchIdp(idp, '/sso')).status, 400)
  // Only by its own names: a page elsewhere can't reach it under another.
  assert.equal((await fetchIdp(idp, `/sso?SAMLRequest=${encodeURIComponent(requestFor(ACS).parameter)}`, { host: 'evil.example.com' })).status, 421)

  // The positive control: the local gateway's ACS gets the form, then a response the gateway's validator accepts.
  const signIn = async (action, email = 'anna@acme.test') => {
    const authn = requestFor(ACS)
    const form = await fetchIdp(idp, `/sso?SAMLRequest=${encodeURIComponent(authn.parameter)}`)
    assert.equal(form.status, 200)
    assert.match(form.text, /<h1>Sign in as<\/h1>/)
    for (const label of ['Sign in', 'Sign in as someone at another domain', 'Send an unsigned response']) assert.ok(form.text.includes(`>${label}</button>`), label)
    const token = tokenIn(form.text)
    assert.ok(token)
    const body = new URLSearchParams({ token, email, action }).toString()
    return { authn, token, answer: await fetchIdp(idp, '/sso', { method: 'POST', body }), body }
  }

  const signed = await signIn('sign-in', ' Anna@acme.test ')
  assert.equal(signed.answer.status, 200)
  assert.ok(signed.answer.text.includes(`<form method="post" action="${ACS}">`))
  const identity = validate(samlResponseIn(signed.answer.text))
  assert.equal(identity.email, 'anna@acme.test')
  assert.equal(identity.inResponseTo, signed.authn.id)
  // A token answers once.
  const again = await fetchIdp(idp, '/sso', { method: 'POST', body: signed.body })
  assert.equal(again.status, 400)
  assert.equal(samlResponseIn(again.text), null)

  const other = await signIn('other-domain')
  assert.equal(validate(samlResponseIn(other.answer.text)).email, 'anna@other-domain.test')

  const unsigned = await signIn('unsigned')
  assert.equal(unsigned.answer.status, 200)
  const unsignedXml = Buffer.from(samlResponseIn(unsigned.answer.text), 'base64').toString('utf8')
  assert.doesNotMatch(unsignedXml, /Signature/)
  assert.throws(() => validate(samlResponseIn(unsigned.answer.text)), SamlError)

  // An address it doesn't accept gets the form again, with the same token, and nothing signed.
  const refusedAddress = await signIn('sign-in', 'anna@acme.invalid')
  assert.equal(refusedAddress.answer.status, 400)
  assert.equal(samlResponseIn(refusedAddress.answer.text), null)
  assert.equal(tokenIn(refusedAddress.answer.text), refusedAddress.token)
  assert.ok(refusedAddress.answer.text.includes('value="anna@acme.invalid"'))

  // Whatever it echoes is escaped.
  const escaped = await signIn('sign-in', '"><script>alert(1)</script>@acme.test')
  assert.equal(escaped.answer.status, 400)
  assert.doesNotMatch(escaped.answer.text, /<script>alert/)
  assert.ok(escaped.answer.text.includes('&quot;&gt;&lt;script&gt;'))
})
