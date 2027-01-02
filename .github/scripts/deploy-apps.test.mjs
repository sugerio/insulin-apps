import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  GATEWAY_PRIVATE_SECRETS,
  PRIVATE_SETTINGS,
  appSecretValues,
  appToken,
  assertNoSiteEnvSecret,
  buildAppConfig,
  buildGatewayConfig,
  deployApps,
  emailAddress,
  gatewayPrivateSecrets,
  gatewayUrls,
  parseArguments,
  ensureBucket,
  privateSettingSources,
  privateSettingWarnings,
  productionVariable,
  readSettings,
  redactedValues,
  registryCredential,
  registryDigest,
  removeAppPublicAccess,
  sanitizeAppBaseConfig,
  siteAppEntry,
  siteAppVariable,
  verifyBuildOutput,
} from './deploy-apps.mjs'
import { engineImageTag } from './engine.mjs'
import { listApps } from './list-apps.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const fixtures = join(here, 'fixtures', 'apps')
const engineFixture = join(here, 'fixtures', 'engine')
const temporary = []

after(async () => Promise.all(temporary.map((directory) => rm(directory, { recursive: true, force: true }))))

async function tempDirectory(prefix) {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  temporary.push(directory)
  return directory
}

async function fixtureRepository() {
  const root = await tempDirectory('deploy-apps-repo-')
  for (const name of ['alpha-app', 'beta']) {
    await cp(join(fixtures, name), join(root, name), { recursive: true })
    const output = join(root, name, '.output')
    await mkdir(join(output, 'server'), { recursive: true })
    await mkdir(join(output, 'public'), { recursive: true })
    await writeFile(join(output, 'server', 'index.mjs'), 'export default {}\n')
    await writeFile(
      join(output, 'server', 'wrangler.json'),
      JSON.stringify({
        compatibility_date: '2026-09-25',
        compatibility_flags: ['nodejs_compat'],
        rules: [{ type: 'ESModule', globs: ['**/*.mjs'], fallthrough: true }],
        no_bundle: true,
        assets: { binding: 'ASSETS', html_handling: 'none', directory: '/untrusted' },
        build: { command: 'untrusted command' },
        unsafe: { bindings: [] },
        vars: { GENERATED: 'kept' },
        routes: ['must-be-removed.example'],
      }),
    )
  }
  return root
}

function settings(overrides = {}) {
  return {
    CLOUDFLARE_API_TOKEN: 'dummy-api-token-value',
    CLOUDFLARE_ACCOUNT_ID: 'dummy-account',
    SITE_DOMAIN: 'apps.example.com',
    GOOGLE_CLIENT_ID: 'dummy-google-client',
    GOOGLE_CLIENT_SECRET: 'dummy-google-secret-value',
    TURNSTILE_SITE_KEY: 'dummy-turnstile-site',
    TURNSTILE_SECRET_KEY: 'dummy-turnstile-secret-value',
    EMAIL_FROM: 'Example Sender <sender@example.com>',
    ...overrides,
  }
}

// The private settings (SUG-11892), synthetic: example.com addresses, a made-up PEM and an all-zero account.
const ACCOUNT = '0'.repeat(32)
const CERTIFICATE = [
  '-----BEGIN CERTIFICATE-----',
  'MIIBmadeUpCertificateLineOneForTheDeployTestsOnlyAAAAAAAAAAAAAAA',
  'QWNtZSBSb2JvdGljcyBtYWRlLXVwIGNlcnRpZmljYXRlIGxpbmUgdHdvKy8vPT0=',
  'ZmFrZSBlbmQ=',
  '-----END CERTIFICATE-----',
].join('\n')
const PRIVATE = {
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  ORG_REQUEST_EMAIL: 'requests@example.com',
  SUPER_SAML_IDP_ENTITY_ID: 'https://idp.example.com/acme-console-entity',
  SUPER_SAML_IDP_SSO_URL: 'https://idp.example.com/acme-console-sso',
  SUPER_SAML_IDP_CERT: CERTIFICATE,
  SUPER_GOOGLE_GROUP: 'Acme Robotics Operators',
  SUPER_ADMIN_EMAILS: 'first.admin@example.com, second.admin@example.com',
}

/** Every part of these values that no log or file may show: each value, each line of the PEM, each admin's address. */
function privateParts(values = PRIVATE) {
  return [...new Set(Object.entries(values).flatMap(([name, value]) => [
    value,
    ...value.split(/\r?\n|\r/).map((line) => line.trim()),
    ...(name === 'SUPER_ADMIN_EMAILS' ? value.split(/[\s,]+/) : []),
  ]).filter(Boolean))]
}

function assertNoPrivatePart(text, where, values = PRIVATE) {
  privateParts(values).forEach((part, index) => assert.ok(!text.includes(part), `${where} shows private part ${index}`))
}

/** Every file a deploy wrote under a directory, with its text. */
function writtenFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name)).map((path) => ({ path, text: readFileSync(path, 'utf8') }))
}

/** What a function writes to stdout and stderr while it runs, and its result or error. */
async function printedBy(run) {
  const printed = []
  const [stdout, stderr] = [process.stdout.write, process.stderr.write]
  process.stdout.write = (chunk) => { printed.push(String(chunk)); return true }
  process.stderr.write = (chunk) => { printed.push(String(chunk)); return true }
  try {
    return { result: await run(), printed: printed.join('') }
  } catch (error) {
    return { error, printed: printed.join('') }
  } finally {
    process.stdout.write = stdout
    process.stderr.write = stderr
  }
}

function cloudflareMock({ domains = [], routes = [], subdomain = { enabled: false, previews_enabled: false }, fail } = {}) {
  const state = {
    domains: structuredClone(domains),
    routes: structuredClone(routes),
    subdomain: structuredClone(subdomain),
    requests: [],
  }
  return {
    state,
    fetch: async (input, init = {}) => {
      const url = new URL(input)
      const method = init.method ?? 'GET'
      state.requests.push({ url, method, headers: new Headers(init.headers), body: init.body })
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer dummy-api-token-value')
      assert.ok(!input.includes('dummy-api-token-value'))
      if (fail?.(url, method)) return response({ success: false, errors: [{ code: 1000, message: 'fixture failure' }], result: null }, 403)

      if (method === 'GET' && url.pathname === '/client/v4/zones') {
        return response({ success: true, errors: [], result: [{ id: 'zone-id', name: 'apps.example.com' }], result_info: { total_pages: 1 } })
      }
      if (method === 'GET' && url.pathname === '/client/v4/accounts/dummy-account/workers/domains') {
        return response({ success: true, errors: [], result: structuredClone(state.domains), result_info: { total_pages: 1 } })
      }
      const domainDelete = url.pathname.match(/^\/client\/v4\/accounts\/dummy-account\/workers\/domains\/([^/]+)$/)
      if (method === 'DELETE' && domainDelete) {
        state.domains = state.domains.filter(({ id }) => id !== decodeURIComponent(domainDelete[1]))
        return response({ success: true, errors: [], result: null })
      }
      if (method === 'GET' && url.pathname === '/client/v4/zones/zone-id/workers/routes') {
        return response({ success: true, errors: [], result: structuredClone(state.routes), result_info: { total_pages: 1 } })
      }
      const routeDelete = url.pathname.match(/^\/client\/v4\/zones\/zone-id\/workers\/routes\/([^/]+)$/)
      if (method === 'DELETE' && routeDelete) {
        state.routes = state.routes.filter(({ id }) => id !== decodeURIComponent(routeDelete[1]))
        return response({ success: true, errors: [], result: null })
      }
      if (/^\/client\/v4\/accounts\/dummy-account\/workers\/scripts\/insulin-apps-[a-z-]+\/subdomain$/.test(url.pathname)) {
        if (method === 'GET') return response({ success: true, errors: [], result: structuredClone(state.subdomain) })
        if (method === 'POST') {
          state.subdomain = JSON.parse(init.body)
          return response({ success: true, errors: [], result: structuredClone(state.subdomain) })
        }
      }
      assert.fail(`Unexpected Cloudflare request: ${method} ${url}`)
    },
  }
}

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function removePublicAccess(mock) {
  return removeAppPublicAccess({
    fetchImpl: mock.fetch,
    apiToken: 'dummy-api-token-value',
    accountId: 'dummy-account',
    siteDomain: 'apps.example.com',
    worker: 'insulin-apps-alpha-app',
  })
}

test('preflight skips without a token and lists every missing setting otherwise', () => {
  assert.deepEqual(readSettings({}), { skip: true })
  assert.throws(
    () => readSettings({ CLOUDFLARE_API_TOKEN: 'set', GOOGLE_CLIENT_ID: 'set' }),
    /CLOUDFLARE_ACCOUNT_ID, TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY, EMAIL_FROM, GOOGLE_CLIENT_SECRET/,
  )
  assert.doesNotThrow(() => readSettings(settings({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' })))
  assert.doesNotThrow(() =>
    readSettings({ CLOUDFLARE_API_TOKEN: 'set', CLOUDFLARE_ACCOUNT_ID: 'set' }, { gateway: false }),
  )
  assert.throws(
    () => readSettings({ CLOUDFLARE_API_TOKEN: 'set' }, { gateway: false }),
    /CLOUDFLARE_ACCOUNT_ID/,
  )
})

test('the optional contact goes to the gateway as a var and the organization-request address as a secret, both trimmed', () => {
  const read = readSettings(settings({ SUPPORT_EMAIL: ' help@example.com ', ORG_REQUEST_EMAIL: ' requests@example.com ' }))
  assert.equal(read.supportEmail, 'help@example.com')
  assert.equal(read.orgRequestEmail, 'requests@example.com')
  const config = buildGatewayConfig({ root: '/repository', apps: [], settings: read, databaseId: null })
  assert.equal(config.vars.SUPPORT_EMAIL, 'help@example.com')
  assert.equal('ORG_REQUEST_EMAIL' in config.vars, false, 'a private setting (SUG-11892)')
  assert.deepEqual(gatewayPrivateSecrets(read), { ORG_REQUEST_EMAIL: 'requests@example.com' })
  assert.equal(readSettings(settings()).orgRequestEmail, '', 'unset: the page at the limit points to the contact instead')
  assert.equal('orgRequestEmail' in readSettings(settings(), { gateway: false }), false, 'app deploys never get it')
})

test("the operator console's settings go to the gateway as Worker secrets: its SAML app, group, admins, Cloudflare token and account", async () => {
  const console = {
    SUPER_SAML_IDP_ENTITY_ID: ' https://idp.example.com/workspace ',
    SUPER_SAML_IDP_SSO_URL: 'https://idp.example.com/sso',
    SUPER_SAML_IDP_CERT: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
    SUPER_GOOGLE_GROUP: 'operators@example.com',
    SUPER_ADMIN_EMAILS: 'admin@example.com',
  }
  const read = readSettings(settings(console))
  const config = buildGatewayConfig({ root: '/repository', apps: [], settings: read, databaseId: null })
  for (const name of [...Object.keys(console), 'SUPER_CLOUDFLARE_ACCOUNT_ID']) assert.equal(name in config.vars, false, `${name} is no var`)
  assert.deepEqual(gatewayPrivateSecrets(read), {
    SUPER_SAML_IDP_ENTITY_ID: 'https://idp.example.com/workspace',
    SUPER_SAML_IDP_SSO_URL: 'https://idp.example.com/sso',
    SUPER_SAML_IDP_CERT: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----',
    SUPER_GOOGLE_GROUP: 'operators@example.com',
    SUPER_ADMIN_EMAILS: 'admin@example.com',
  }, 'no token, no account to read')
  assert.deepEqual(gatewayPrivateSecrets(readSettings(settings())), {}, 'unset: the console is off')
  assert.equal('superGoogleGroup' in readSettings(settings(console), { gateway: false }), false, 'app deploys never get them')

  const token = 'dummy-super-cloudflare-token'
  const withToken = readSettings(settings({ ...console, SUPER_CLOUDFLARE_API_TOKEN: token }))
  assert.equal(gatewayPrivateSecrets(withToken).SUPER_CLOUDFLARE_ACCOUNT_ID, 'dummy-account', 'the account the platform deploys to')
  assert.ok(!JSON.stringify(buildGatewayConfig({ root: '/repository', apps: [], settings: withToken, databaseId: null })).includes(token), 'the token is never a var')
  const root = await fixtureRepository()
  const out = await tempDirectory('deploy-gateway-super-')
  await deployApps({ root, out, environment: settings({ ...console, SUPER_CLOUDFLARE_API_TOKEN: token }), dryRun: true, gatewayOnly: true })
  const planText = await readFile(join(out, 'plan.json'), 'utf8')
  assert.ok(!planText.includes(token), 'the plan never holds it')
  const deploy = JSON.parse(planText).commands.find(({ args }) => args[0] === 'deploy')
  assert.deepEqual(deploy.secretNames, [
    'GOOGLE_CLIENT_SECRET', 'SUPER_ADMIN_EMAILS', 'SUPER_CLOUDFLARE_ACCOUNT_ID', 'SUPER_CLOUDFLARE_API_TOKEN', 'SUPER_GOOGLE_GROUP',
    'SUPER_SAML_IDP_CERT', 'SUPER_SAML_IDP_ENTITY_ID', 'SUPER_SAML_IDP_SSO_URL', 'TURNSTILE_SECRET_KEY',
  ], 'they travel with the deploy as secrets')
})

test('SUG-11892: the private settings reach the gateway only as Worker secrets, and no plan or file of a dry run holds any part of them', async () => {
  assert.deepEqual(PRIVATE_SETTINGS, Object.keys(PRIVATE))
  assert.deepEqual(GATEWAY_PRIVATE_SECRETS, [...Object.keys(PRIVATE).filter((name) => name !== 'CLOUDFLARE_ACCOUNT_ID'), 'SUPER_CLOUDFLARE_ACCOUNT_ID'])
  const environment = settings({ ...PRIVATE, SUPPORT_EMAIL: 'help@example.com', SUPER_CLOUDFLARE_API_TOKEN: 'dummy-super-cloudflare-token' })
  const read = readSettings(environment)
  const { SUPER_SAML_IDP_CERT, ...single } = PRIVATE
  assert.deepEqual(gatewayPrivateSecrets(read), {
    ...Object.fromEntries(Object.entries(single).filter(([name]) => name !== 'CLOUDFLARE_ACCOUNT_ID')),
    SUPER_SAML_IDP_CERT: CERTIFICATE,
    SUPER_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  })
  const config = buildGatewayConfig({ root: '/repository', apps: [], settings: read, databaseId: null })
  assert.deepEqual(Object.keys(config.vars), ['SITE_DOMAIN', 'GOOGLE_CLIENT_ID', 'TURNSTILE_SITE_KEY', 'EMAIL_FROM', 'SUPPORT_EMAIL'], 'the public ones stay vars')
  assertNoPrivatePart(JSON.stringify(config), 'the gateway config')

  const root = await fixtureRepository()
  const out = await tempDirectory('deploy-apps-private-')
  const { error, printed } = await printedBy(() => deployApps({ root, out, environment, dryRun: true, skipBuild: true, spawn: () => assert.fail('spawned') }))
  assert.equal(error, undefined, error?.stack)
  const files = writtenFiles(out)
  assert.deepEqual(files.map(({ path }) => basename(path)).sort(), ['alpha-app.wrangler.json', 'beta.wrangler.json', 'gateway.wrangler.json', 'plan.json'])
  for (const { path, text } of files) assertNoPrivatePart(text, basename(path))
  assertNoPrivatePart(printed, 'the output')
  const plan = JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8'))
  const gatewayDeploy = plan.commands.find(({ args }) => args[0] === 'deploy' && args[2].endsWith('gateway.wrangler.json'))
  assert.deepEqual(gatewayDeploy.secretNames, [...GATEWAY_PRIVATE_SECRETS, 'GOOGLE_CLIENT_SECRET', 'SUPER_CLOUDFLARE_API_TOKEN', 'TURNSTILE_SECRET_KEY'].sort())
  assert.ok(!plan.commands.some(({ args }) => args[0] === 'secret' && args[1] === 'delete'), 'every one is set: nothing to delete')
})

test('SUG-11892: the gateway deploy deletes the Worker secrets of the private settings it no longer has, then uploads those it has, so unset still means off', async () => {
  const root = await fixtureRepository()
  await gatewayFiles(root)
  const deploy = async (environment, { existing = [], failDelete = [], refuseBeforeDeploy = false, failList = false, calls = [], fetchImpl = () => assert.fail('called Cloudflare') } = {}) => {
    let secrets
    const spawn = (command, args, options) => {
      calls.push(args.join(' '))
      if (args[1] === 'build:docs') return { status: 0, stdout: '', stderr: '' }
      for (const name of [...PRIVATE_SETTINGS.filter((name) => name !== 'CLOUDFLARE_ACCOUNT_ID'), 'SUPER_CLOUDFLARE_ACCOUNT_ID']) {
        assert.ok(!(name in options.env), `${name} reached wrangler ${args[0]}`)
      }
      if (args[0] === 'd1' && args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ name: 'insulin-apps-gateway', uuid: 'fixture-gateway-db' }]), stderr: '' }
      if (args[0] === 'deploy') secrets = JSON.parse(readFileSync(args[args.indexOf('--secrets-file') + 1], 'utf8'))
      // The list before the deploy fails as asked; the one after it, for SITE_ENV, answers.
      const before = !calls.some((call) => call.startsWith('deploy '))
      if (args[0] === 'secret' && args[1] === 'list' && before && failList === 'garbled') return { status: 0, stdout: 'not a list\n', stderr: '' }
      if (args[0] === 'secret' && args[1] === 'list' && (before ? failList && failList !== 'after' : failList === 'after')) return { status: 1, stdout: '', stderr: 'fixture failure\n' }
      if (args[0] === 'secret' && args[1] === 'list') return { status: 0, stdout: JSON.stringify(existing.map((name) => ({ name, type: 'secret_text' }))), stderr: '' }
      if (args[0] === 'secret' && args[1] === 'delete' && (failDelete.includes(args[2]) || (before && refuseBeforeDeploy))) return { status: 1, stdout: '', stderr: 'fixture failure\n' }
      return { status: 0, stdout: '', stderr: '' }
    }
    const result = await deployApps({ root, environment, gatewayOnly: true, spawn, fetchImpl })
    temporary.push(result.outputDirectory)
    const config = JSON.parse(readFileSync(join(result.outputDirectory, 'gateway.wrangler.json'), 'utf8'))
    return { calls, secrets, config, deletes: calls.filter((call) => call.startsWith('secret delete ')).map((call) => call.split(' ')[2]) }
  }

  // Every one set: each goes in the deploy's secrets file, the PEM whole, none is a var, and nothing is deleted.
  const all = await deploy(settings({ ...PRIVATE, SUPER_CLOUDFLARE_API_TOKEN: 'dummy-super-cloudflare-token' }), { existing: ['TURNSTILE_SECRET_KEY', 'SUPER_ADMIN_EMAILS'] })
  assert.deepEqual(Object.keys(all.secrets).sort(), [...GATEWAY_PRIVATE_SECRETS, 'GOOGLE_CLIENT_SECRET', 'SUPER_CLOUDFLARE_API_TOKEN', 'TURNSTILE_SECRET_KEY'].sort())
  assert.equal(all.secrets.SUPER_SAML_IDP_CERT, CERTIFICATE)
  assert.equal(all.secrets.SUPER_ADMIN_EMAILS, PRIVATE.SUPER_ADMIN_EMAILS)
  assert.equal(all.secrets.SUPER_CLOUDFLARE_ACCOUNT_ID, ACCOUNT)
  for (const name of GATEWAY_PRIVATE_SECRETS) assert.equal(name in all.config.vars, false, `${name} is no var`)
  assert.deepEqual(all.deletes, [])

  // The console turned off, the request address and the console's token removed: what the Worker still holds of them
  // is deleted before the new version goes out, which would inherit it (wrangler never deletes a secret a deploy leaves
  // out), and nothing else.
  const off = await deploy(settings({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), {
    existing: ['GOOGLE_CLIENT_SECRET', 'TURNSTILE_SECRET_KEY', 'SUPER_SAML_IDP_CERT', 'SUPER_ADMIN_EMAILS', 'ORG_REQUEST_EMAIL', 'SUPER_CLOUDFLARE_ACCOUNT_ID', 'SUPER_CLOUDFLARE_API_TOKEN'],
  })
  assert.deepEqual(Object.keys(off.secrets).sort(), ['GOOGLE_CLIENT_SECRET', 'TURNSTILE_SECRET_KEY'])
  assert.deepEqual(off.deletes, ['ORG_REQUEST_EMAIL', 'SUPER_SAML_IDP_CERT', 'SUPER_ADMIN_EMAILS', 'SUPER_CLOUDFLARE_ACCOUNT_ID'])
  const at = (prefix) => off.calls.findIndex((call) => call.startsWith(prefix))
  const lastDelete = off.calls.findLastIndex((call) => call.startsWith('secret delete '))
  assert.ok(at('secret list ') < at('secret delete ') && lastDelete < at('deploy '), 'listed and deleted before the deploy')
  assert.ok(off.calls.findLastIndex((call) => call.startsWith('secret list ')) > at('deploy '), 'and listed again after it, for SITE_ENV')
  assert.ok(off.calls.filter((call) => call.startsWith('secret delete ')).every((call) => /^secret delete \w+ --config \S+\/gateway\.wrangler\.json$/.test(call)))

  // A delete refused before the deploy is tried again after it (Cloudflare refuses every secret edit while the latest
  // version isn't the deployed one, after a `wrangler rollback`); one that fails then too fails the job once every other
  // delete was tried, naming what the gateway still holds and how to delete it. A list that fails stops the deploy,
  // naming what it may still hold, unless Cloudflare says the Worker doesn't exist yet (a first deploy). SITE_ENV is still
  // refused, after the deploy as before.
  const afterRollback = []
  await deploy(settings(), { existing: ['ORG_REQUEST_EMAIL', 'SUPER_ADMIN_EMAILS'], refuseBeforeDeploy: true, calls: afterRollback })
  assert.deepEqual(afterRollback.filter((call) => /^(deploy|secret delete) /.test(call)).map((call) => call.split(' ')[call.startsWith('deploy') ? 0 : 2]), ['ORG_REQUEST_EMAIL', 'SUPER_ADMIN_EMAILS', 'deploy', 'ORG_REQUEST_EMAIL', 'SUPER_ADMIN_EMAILS'])
  // Tried again straight after the deploy, before the list for SITE_ENV, whose failure then names what stays on too.
  const listFailsAfter = []
  await assert.rejects(
    () => deploy(settings(), { existing: ['ORG_REQUEST_EMAIL', 'SUPER_ADMIN_EMAILS'], refuseBeforeDeploy: true, failDelete: ['SUPER_ADMIN_EMAILS'], failList: 'after', calls: listFailsAfter }),
    /^Error: wrangler secret list failed with exit code 1; Could not delete from the gateway what is no longer set: SUPER_ADMIN_EMAILS\. Each stays in force/,
  )
  const order = listFailsAfter.filter((call) => /^(deploy|secret (delete|list)) /.test(call)).map((call) => call.split(' ').slice(0, call.startsWith('deploy') ? 1 : 3).join(' '))
  assert.deepEqual(order.slice(order.indexOf('deploy')), ['deploy', 'secret delete ORG_REQUEST_EMAIL', 'secret delete SUPER_ADMIN_EMAILS', 'secret list --config'])
  const tried = []
  await assert.rejects(
    () => deploy(settings(), { existing: ['ORG_REQUEST_EMAIL', 'SUPER_GOOGLE_GROUP', 'SUPER_ADMIN_EMAILS'], failDelete: ['ORG_REQUEST_EMAIL', 'SUPER_GOOGLE_GROUP'], calls: tried }),
    /^Error: Could not delete from the gateway what is no longer set: ORG_REQUEST_EMAIL, SUPER_GOOGLE_GROUP\. Each stays in force \(.+\) until it is deleted: run Deploy by hand again with the same release, or delete it with `wrangler secret delete <name> --name insulin-apps-gateway` \(\.github\/hosting\/README\.md, "Private settings"\)\.$/,
  )
  assert.deepEqual(tried.filter((call) => /^(deploy|secret delete) /.test(call)).map((call) => call.split(' ')[call.startsWith('deploy') ? 0 : 2]), ['ORG_REQUEST_EMAIL', 'SUPER_GOOGLE_GROUP', 'SUPER_ADMIN_EMAILS', 'deploy', 'ORG_REQUEST_EMAIL', 'SUPER_GOOGLE_GROUP'], 'a failed delete stops no other (the admins go before the deploy) and is tried again after it')
  // Cloudflare asked whether the gateway exists, at its deployments, only when the list fails.
  const asked = []
  const exists = async (url) => { asked.push(url); return response({ success: true, errors: [], result: { deployments: [] } }) }
  const absent = async (url) => { asked.push(url); return response({ success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }], result: null }, 404) }
  const deployments = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/insulin-apps-gateway/deployments`
  const listedFirst = []
  await deploy(settings({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), { failList: true, fetchImpl: absent, calls: listedFirst })
  assert.deepEqual(asked.splice(0), [deployments])
  assert.ok(listedFirst.some((call) => call.startsWith('deploy ')) && !listedFirst.some((call) => call.startsWith('secret delete ')), 'a first deploy: nothing to inherit, nothing to delete')
  const listedFailed = []
  await assert.rejects(
    () => deploy(settings({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT, ORG_REQUEST_EMAIL: 'requests@example.com' }), { failList: true, fetchImpl: exists, calls: listedFailed }),
    /^Error: wrangler secret list failed with exit code 1; so the gateway may still hold what is no longer set: SUPER_SAML_IDP_ENTITY_ID, .+, SUPER_CLOUDFLARE_ACCOUNT_ID, and the gateway isn't deployed\. Each stays in force/,
  )
  assert.ok(!listedFailed.some((call) => call.startsWith('deploy ')), 'a list that fails on a Worker that exists stops the deploy')
  assert.deepEqual(asked.splice(0), [deployments])
  // Cloudflare's answer, other than a 404, is no proof the Worker is absent: the deploy stops.
  const forbidden = async (url) => { asked.push(url); return response({ success: false, errors: [{ code: 10000, message: 'Authentication error' }], result: null }, 403) }
  const listedForbidden = []
  await assert.rejects(() => deploy(settings({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), { failList: true, fetchImpl: forbidden, calls: listedForbidden }), /^Error: wrangler secret list failed with exit code 1; so the gateway may still hold/)
  assert.ok(!listedForbidden.some((call) => call.startsWith('deploy ')))
  assert.deepEqual(asked.splice(0), [deployments])
  await assert.rejects(
    () => deploy(settings({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT, ORG_REQUEST_EMAIL: 'requests@example.com' }), { failList: 'garbled', fetchImpl: exists }),
    /^Error: Wrangler returned invalid JSON from secret list; so the gateway may still hold what is no longer set: SUPER_SAML_IDP_ENTITY_ID, .+, and the gateway isn't deployed\. Each stays in force/,
  )
  assert.deepEqual(asked.splice(0), [deployments])
  await assert.rejects(() => deploy(settings(), { existing: ['SITE_ENV', 'SUPER_GOOGLE_GROUP'] }), /Remote gateway secret SITE_ENV is forbidden/)

  // A dry run plans each delete, on the condition that the Worker holds it.
  const out = await tempDirectory('deploy-gateway-unset-')
  await deployApps({ root, out, environment: settings({ ORG_REQUEST_EMAIL: 'requests@example.com' }), dryRun: true, gatewayOnly: true })
  const planned = JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8')).commands.filter(({ args }) => args[0] === 'secret' && args[1] === 'delete')
  assert.deepEqual(planned.map(({ args, condition }) => [args[2], condition]), GATEWAY_PRIVATE_SECRETS.filter((name) => name !== 'ORG_REQUEST_EMAIL').map((name) => [name, `the gateway holds the secret ${name}`]))
})

test('SUG-11892: the deploy warns about each private setting still a variable, by name only', () => {
  const warnings = (environment) => privateSettingWarnings(privateSettingSources(environment))
  const moved = /^SUPER_ADMIN_EMAILS is set as a secret and as a variable of the production environment; the deploy uses the secret\. Delete the variable/
  // deploy-release.yml no longer falls back to a variable: it refuses to deploy while one is (SUG-12274).
  const alone = /^SUPER_GOOGLE_GROUP is a variable of the production environment, which a job's log shows, and deploy-release\.yml refuses to deploy while it is\. Create a secret of the same name with its value, then delete the variable/
  const differs = /^SUPER_SAML_IDP_SSO_URL has a variable of the production environment with another value than its secret, so this job's log showed the variable's value: GitHub masks only a secret's\. The deploy uses the secret\. Delete the variable now/

  // Only the environment's JSON says how each is set. The gateway's step no longer lists them by name (SUG-12274): it
  // gets each from its secret alone, after its job's guard.
  assert.deepEqual(warnings({ ...PRIVATE, PRIVATE_SECRETS: 'CLOUDFLARE_ACCOUNT_ID', PRIVATE_VARIABLES: 'SUPER_GOOGLE_GROUP SUPER_ADMIN_EMAILS' }), [], 'lists of names are not read')
  assert.deepEqual(warnings({ ...PRIVATE }), [], 'no JSON (the gateway\'s step, or a deploy outside deploy-release.yml): nothing to say')

  // An app's step: the environment's JSON, which also tells a variable whose value isn't its secret's.
  const app = warnings({
    APP_SECRETS_JSON: JSON.stringify({ CLOUDFLARE_ACCOUNT_ID: ACCOUNT, SUPER_ADMIN_EMAILS: PRIVATE.SUPER_ADMIN_EMAILS, SUPER_SAML_IDP_SSO_URL: PRIVATE.SUPER_SAML_IDP_SSO_URL, ESIGN_OTP_KEY: 'k' }),
    APP_VARS_JSON: JSON.stringify({ SUPER_ADMIN_EMAILS: PRIVATE.SUPER_ADMIN_EMAILS, SUPER_GOOGLE_GROUP: PRIVATE.SUPER_GOOGLE_GROUP, SUPER_SAML_IDP_SSO_URL: 'https://idp.example.com/an-older-sso', CLOUDFLARE_ACCOUNT_ID: '', SITE_DOMAIN: 'apps.example.com' }),
  })
  assert.equal(app.length, 3)
  assert.match(app[0], differs)
  assert.match(app[1], alone)
  assert.match(app[2], moved)
  for (const warning of app) {
    assertNoPrivatePart(warning, 'a warning')
    assert.ok(!warning.includes('an-older-sso'), "a warning shows no variable's value")
    assert.match(warning, /\(\.github\/hosting\/README\.md, "Private settings"\)\.$/)
  }
  assert.throws(() => privateSettingSources({ APP_SECRETS_JSON: '{"SUPER_ADMIN_EMAILS":', APP_VARS_JSON: '{}' }), /^Error: APP_SECRETS_JSON is not valid JSON$/)
})

test('SUG-12274: deploy-release.yml takes each private setting from its secret alone, and reads a variable of its name only in the guards, by name', () => {
  const workflow = readFileSync(join(here, '..', 'workflows', 'deploy-release.yml'), 'utf8')
  const steps = workflow.split(/\n(?=\s+- (?:name|uses):)/)
  const step = (name) => steps.find((text) => new RegExp(`^\\s+- name: ${name}\\n`).test(text)) ?? assert.fail(`no step ${name}`)
  const env = (text, name) => text.match(new RegExp(`^\\s+${name}: (.+)$`, 'm'))?.[1]

  const gateway = step('Deploy gateway')
  for (const name of PRIVATE_SETTINGS) assert.equal(env(gateway, name), `\${{ secrets.${name} }}`, `the gateway's ${name}`)
  for (const list of ['PRIVATE_SECRETS', 'PRIVATE_VARIABLES']) assert.equal(env(gateway, list), undefined, `the gateway's step needs no ${list}: no private setting reaches it as a variable`)
  const app = step('Deploy app')
  assert.equal(env(app, 'CLOUDFLARE_ACCOUNT_ID'), '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}', "an app's account")
  for (const name of PRIVATE_SETTINGS.filter((name) => name !== 'CLOUDFLARE_ACCOUNT_ID')) assert.equal(env(app, name), undefined, `an app's step gets no ${name}`)
  // A variable of a private name is read only by the two guards, as `vars.X && 'X'`, which is its name or nothing, and
  // never as `secrets.X || vars.X`: GitHub prints a variable in the log, and masks only a secret. (Each app's step
  // still gets the whole environment, toJSON(vars) and toJSON(secrets), after its job's guard.)
  assert.ok(!/\b(?:vars|secrets)\[/.test(workflow), 'no setting read by an index')
  for (const name of PRIVATE_SETTINGS) {
    const uses = [...workflow.matchAll(new RegExp(`\\b(?:vars|secrets)\\.${name}\\b[^}]*\\}\\}`, 'g'))].map(([text]) => text)
    assert.deepEqual(uses.filter((text) => text.startsWith('vars.')), Array(2).fill(`vars.${name} && '${name}' }}`), `${name}: the two guards only`)
    assert.deepEqual(uses.filter((text) => text.startsWith('secrets.')), Array(name === 'CLOUDFLARE_ACCOUNT_ID' ? 2 : 1).fill(`secrets.${name} }}`), `${name}: the gateway's step (and an app's for the account), from its secret alone`)
  }
})

test('SUG-11892: the gateway job refuses a release whose deploy predates the private settings, before that release\'s script gets any of them', async () => {
  const workflow = readFileSync(join(here, '..', 'workflows', 'deploy-release.yml'), 'utf8')
  const gatewayJob = workflow.slice(workflow.indexOf('\n  gateway:\n'))
  const steps = gatewayJob.split(/\n(?=\s+- (?:name|uses):)/)
  const index = (name) => steps.findIndex((text) => new RegExp(`^\\s+- name: ${name}\\n`).test(text))
  const guard = steps[index('Refuse a gateway release from before its private settings')] ?? assert.fail('no guard step')
  assert.ok(index('Refuse a gateway release from before its private settings') < index('Deploy gateway'), 'before the deploy')
  for (const name of [...PRIVATE_SETTINGS, 'APP_SECRETS_JSON', 'APP_VARS_JSON']) assert.ok(!guard.includes(name), `the guard gets no ${name}`)
  const [, indent, body] = guard.match(/\n(\s+)run: \|\n((?:\1\s+.*\n?)+)/) ?? assert.fail('no run block')
  const script = body.split('\n').map((line) => line.slice(indent.length + 2)).join('\n')
  // Run as the job runs it, in a checkout of the release: refused when its deploy script binds them as vars, as one from
  // before this change does, and let through with this one.
  const run = async (deployScript) => {
    const checkout = await tempDirectory('deploy-gateway-guard-')
    await mkdir(join(checkout, '.github', 'scripts'), { recursive: true })
    await writeFile(join(checkout, '.github', 'scripts', 'deploy-apps.mjs'), deployScript)
    return spawnSync('bash', ['-e', '-c', script], { cwd: checkout, env: { PATH: process.env.PATH, VERSION: 'v0.1.2' }, encoding: 'utf8' })
  }
  const before = await run("const SECRET_SETTINGS = ['CLOUDFLARE_API_TOKEN']\nvars: { SUPER_ADMIN_EMAILS: settings.superAdminEmails }\n")
  assert.equal(before.status, 1)
  assert.match(before.stdout, /^::error::v0\.1\.2 .+Roll the gateway forward, or deploy the apps alone \(untick the gateway\)/m)
  const now = await run(readFileSync(join(here, 'deploy-apps.mjs'), 'utf8'))
  assert.equal(now.status, 0, now.stdout + now.stderr)
})

// SUG-12274: the step that stops each production job while any private setting is a variable, before any step that
// could read one.
const PRIVATE_VARIABLES_GUARD = 'Refuse private settings kept as variables'

/** deploy-release.yml's own settings, and each job's settings and steps, without the comments. */
function deployReleaseJobs() {
  const workflow = readFileSync(join(here, '..', 'workflows', 'deploy-release.yml'), 'utf8').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n')
  const start = workflow.indexOf('\njobs:\n')
  const jobs = workflow.slice(start + '\njobs:\n'.length).split(/\n(?=  [\w-]+:\n)/).map((text) => {
    const [head, ...steps] = text.split(/\n(?=\s+- (?:name|uses):)/)
    return [head.match(/^  ([\w-]+):\n/)?.[1] ?? assert.fail(`no job in ${head.slice(0, 20)}`), { head, steps }]
  })
  return { settings: workflow.slice(0, start), jobs: Object.fromEntries(jobs) }
}

/** The script of a step's `run: |` block, as the runner gets it. */
function runScript(step) {
  const [, indent, body] = step.match(/\n(\s+)run: \|\n((?:\1\s+.*\n?)+)/) ?? assert.fail('no run block')
  return body.split('\n').map((line) => line.slice(indent.length + 2)).join('\n')
}

test('SUG-12274: each production job refuses a private setting kept as a variable first, before any setting, step or release code can read one', () => {
  const { settings, jobs } = deployReleaseJobs()
  // What could hold a private setting's value: its name, the environment's JSON, or the whole vars context
  // (toJSON(vars), vars[...]); a public variable read by its name can't.
  const reads = (text) => PRIVATE_SETTINGS.some((name) => new RegExp(`\\b${name}\\b`).test(text)) || text.includes('APP_VARS_JSON') ||
    [...text.matchAll(/\bvars\b(\.\w+)?/g)].some(([, name]) => !name)
  // A step's whole condition, a folded one too.
  const condition = (step) => step.match(/^(\s+)if: (.*(?:\n\1\s+.*)*)/m)?.[2] ?? ''
  assert.ok(!reads(settings), "the workflow's own settings read none")
  // A job without the environment would still see a variable of the repository or the organization.
  for (const [name, { head, steps }] of Object.entries(jobs).filter(([name]) => !['deploy', 'gateway'].includes(name))) {
    assert.ok(!reads(head) && !steps.some(reads), `${name} reads none`)
  }

  const expected = PRIVATE_SETTINGS.map((name) => `\${{ vars.${name} && '${name}' }}`)
  for (const name of ['deploy', 'gateway']) {
    const { head, steps } = jobs[name]
    const index = (step) => steps.findIndex((text) => new RegExp(`^\\s+- (?:name: ${step}|uses: ${step}@)`).test(text))
    assert.match(head, /\n    environment: production\n/, `${name} runs in the environment`)
    assert.ok(!reads(head), `${name}'s own settings read none`)
    assert.equal(index('Refuse a re-run that reuses an earlier check'), 0, name)
    assert.ok(!reads(steps[0]), `${name}'s refusal of a re-run reads none`)
    assert.equal(index(PRIVATE_VARIABLES_GUARD), 1, `${name}'s guard comes next, before the release is checked out`)
    assert.ok(index('actions/checkout') > 1, name)
    assert.ok(steps.slice(2).some(reads), `${name} has steps after the guard that read the environment`)

    // The guard: names only, in its env, and a script that holds no expression; nothing makes it optional.
    const guard = steps[1]
    assert.deepEqual(guard.split('\n').filter((line) => /^\s+(?:- )?[\w-]+:/.test(line)).map((line) => line.match(/^\s+(?:- )?([\w-]+):/)[1]),
      ['name', 'env', 'PRIVATE_VARIABLES', 'run'], `${name}'s guard has no if, shell, continue-on-error or other env`)
    const [, indent, body] = guard.match(/\n(\s+)PRIVATE_VARIABLES: >-\n((?:\1\s+.+\n?)+)/) ?? assert.fail(`${name}: no PRIVATE_VARIABLES list`)
    assert.deepEqual(body.trim().split(/\n\s*/), expected, `${name}'s list, deeper than ${indent.length}`)
    assert.ok(!guard.includes('secrets'), `${name}'s guard gets no secret`)
    assert.ok(!runScript(guard).includes('${{'), `${name}'s guard script holds no expression`)

    // Once the guard fails, no later step runs: no condition names a status (`always()`, `!success()`), which is how a
    // step asks to run after a failure.
    for (const step of steps.slice(2)) assert.ok(!/\b(?:always|failure|cancelled|success)\s*\(/.test(condition(step)), `${name}: ${step.trim().split('\n')[0]}`)
  }
})

test('SUG-12274: the guard, run as each job runs it, passes when no private setting is a variable and refuses each one listed, by name only', () => {
  const { jobs } = deployReleaseJobs()
  const [deploy, gateway] = ['deploy', 'gateway'].map((name) => runScript(jobs[name].steps[1]))
  assert.equal(deploy, gateway, 'both jobs run the same guard')
  // With the private values in its env too, as though the job had them: the guard prints none of them.
  const run = (list) => spawnSync('bash', ['-e', '-c', deploy], { env: { PATH: process.env.PATH, ...PRIVATE, PRIVATE_VARIABLES: list }, encoding: 'utf8' })
  const error = (name) => `::error::${name} is still a variable, whose value this public log would show, so the deploy stops here. Make it a secret of the production environment, then delete the variable ${name} in the environment, the repository and the organization (.github/hosting/README.md, "Private settings"). Until then, never re-run a deploy with debug logging, which would log its value.`

  // No private setting a variable: each line of the folded list is empty, so the list is spaces, or nothing.
  for (const list of ['', ' '.repeat(PRIVATE_SETTINGS.length - 1)]) {
    const passed = run(list)
    assert.deepEqual([passed.status, passed.stdout, passed.stderr], [0, '', ''], JSON.stringify(list))
  }
  for (const names of [['SUPER_GOOGLE_GROUP'], ['ORG_REQUEST_EMAIL', 'SUPER_ADMIN_EMAILS'], PRIVATE_SETTINGS]) {
    const refused = run(` ${names.join('   ')} `)
    assert.equal(refused.status, 1, names.join())
    assert.equal(refused.stderr, '')
    assert.equal(refused.stdout, names.map((name) => `${error(name)}\n`).join(''))
    assertNoPrivatePart(refused.stdout, `the guard's output for ${names.join()}`)
  }
})

test('SUG-11892: no output of a deploy shows a private setting, a line of its PEM or an admin, and what the deploy reads back is parsed before it is hidden', async () => {
  const root = await fixtureRepository()
  await gatewayFiles(root)
  // An operator group named like the platform's Workers: hiding it in the output may not change what the deploy reads.
  const values = { ...PRIVATE, SUPER_GOOGLE_GROUP: 'insulin-apps' }
  const lines = CERTIFICATE.split('\n')
  const said = `account ${ACCOUNT}\n${lines[1]}\nadmins ${values.SUPER_ADMIN_EMAILS}\nsecond.admin@example.com\n`
  const spawn = (fail) => (command, args) => {
    if (args[0] === 'd1' && args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ name: 'insulin-apps-gateway', uuid: 'gateway-db' }]), stderr: '' }
    if (args[0] === 'd1' && args[1] === 'create') assert.fail(`created ${args[2]}, which exists`)
    if (args[0] === 'secret' && args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' }
    // Wrangler repeating what it was given: the runner hides every part, when it succeeds and when it fails.
    if (args[0] === 'deploy' || (fail && args[1] === 'migrations')) {
      return { status: fail && args[1] === 'migrations' ? 1 : 0, stdout: said, stderr: `${lines[2]}\r\n${values.SUPER_SAML_IDP_ENTITY_ID}\n${values.SUPER_GOOGLE_GROUP}-gateway\n` }
    }
    return { status: 0, stdout: '', stderr: '' }
  }
  const environment = settings({ ...values, SUPER_CLOUDFLARE_API_TOKEN: 'dummy-super-cloudflare-token' })
  const run = (fail) => printedBy(() => deployApps({ root, environment, gatewayOnly: true, spawn: spawn(fail), fetchImpl: () => assert.fail('called Cloudflare') }))

  const deployed = await run(false)
  assert.equal(deployed.error, undefined, deployed.error?.stack)
  temporary.push(deployed.result.outputDirectory)
  assertNoPrivatePart(deployed.printed, 'the output', values)
  assert.match(deployed.printed, /^account <redacted>$/m)
  assert.match(deployed.printed, /^<redacted>-gateway$/m, 'hidden in what is printed')
  assert.equal(JSON.parse(readFileSync(join(deployed.result.outputDirectory, 'gateway.wrangler.json'), 'utf8')).d1_databases[0].database_id, 'gateway-db', 'found in what was parsed')

  const failed = await run(true)
  assert.match(failed.error?.message ?? '', /wrangler d1 migrations failed with exit code 1/)
  assertNoPrivatePart(`${failed.printed}${failed.error.message}`, 'a failure', values)

  // What the runner hides, whole and in parts: the CRLF of a PEM pasted on Windows too.
  const pasted = { ...values, SUPER_SAML_IDP_CERT: CERTIFICATE.replaceAll('\n', '\r\n') }
  const hidden = redactedValues({ ...pasted, TURNSTILE_SECRET_KEY: 'dummy-turnstile-secret-value', SUPPORT_EMAIL: 'help@example.com' })
  for (const part of privateParts(pasted)) assert.ok(hidden.includes(part), 'a private part the runner hides')
  assert.ok(lines.every((line) => hidden.includes(line)), 'each line of the PEM, without its CR')
  assert.ok(hidden.includes('dummy-turnstile-secret-value'))
  assert.ok(!hidden.includes('help@example.com'), 'a public setting stays readable')
  assert.deepEqual(hidden, [...hidden].sort((left, right) => right.length - left.length), 'longest first, so a value goes whole before its parts')
  // An app's step: a private setting's copies in the environment's JSON too, its variable's other value included.
  const app = redactedValues({ APP_SECRETS_JSON: JSON.stringify({ SUPER_GOOGLE_GROUP: 'Acme Robotics Operators' }), APP_VARS_JSON: JSON.stringify({ SUPER_GOOGLE_GROUP: 'Acme Robotics Operators (old)', SITE_DOMAIN: 'apps.example.com' }) })
  assert.ok(app.includes('Acme Robotics Operators') && app.includes('Acme Robotics Operators (old)') && !app.includes('apps.example.com'))
})

test("SUG-11892: a Cloudflare API error names no account, in the path or in what Cloudflare said", async () => {
  const said = `Could not route to /client/v4/accounts/${ACCOUNT}/r2/buckets/insulin-apps-alpha-engine-files, perhaps your object identifier is invalid?`
  const refused = async () => response({ success: false, errors: [{ code: 7003, message: said }], result: null }, 400)
  await assert.rejects(() => ensureBucket({ fetchImpl: refused, apiToken: 'dummy-api-token-value', accountId: ACCOUNT, name: 'insulin-apps-alpha-engine-files' }), (error) => {
    assert.equal(error.message, 'Cloudflare API rejected GET /accounts/<account>/r2/buckets/insulin-apps-alpha-engine-files: Could not route to /client/v4/accounts/<account>/r2/buckets/insulin-apps-alpha-engine-files, perhaps your object identifier is invalid?')
    return true
  })
  const unreachable = async (url) => { throw new Error(`connect failed: ${url}`) }
  await assert.rejects(() => productionVariable({ fetchImpl: unreachable, apiToken: 'dummy-api-token-value', accountId: ACCOUNT, worker: 'insulin-apps-alpha', name: 'SUGER_ENGINE_API' }), (error) => {
    assert.match(error.message, /^Cloudflare API request failed for GET \/accounts\/<account>\/workers\/scripts\/insulin-apps-alpha\/deployments: connect failed: https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/<account>\//)
    assert.ok(!error.message.includes(ACCOUNT))
    return true
  })
  const malformed = async (url) => new URL(url).pathname === '/client/v4/zones'
    ? response({ success: true, errors: [], result: [{ id: 'zone-id', name: 'apps.example.com' }], result_info: { total_pages: 1 } })
    : response({ success: true, errors: [], result: {} })
  await assert.rejects(
    () => removeAppPublicAccess({ fetchImpl: malformed, apiToken: 'dummy-api-token-value', accountId: ACCOUNT, siteDomain: 'apps.example.com', worker: 'insulin-apps-alpha' }),
    /^Error: Cloudflare API returned a non-list result for \/accounts\/<account>\/workers\/domains$/,
  )
})

test("SUG-11892: an app's deploy takes the account the workflow gives it, which reaches Wrangler, and no other private setting reaches any command", async () => {
  const root = await fixtureRepository()
  await gatewayFiles(root)
  const seen = []
  const spawn = (command, args, options) => {
    seen.push(options.env.CLOUDFLARE_ACCOUNT_ID)
    for (const name of PRIVATE_SETTINGS.filter((name) => name !== 'CLOUDFLARE_ACCOUNT_ID')) assert.ok(!(name in options.env), `${name} reached ${args[0]}`)
    if (args[0] === 'd1' && args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ name: 'insulin-apps-alpha-app', uuid: 'alpha-db' }]), stderr: '' }
    return { status: 0, stdout: '', stderr: '' }
  }
  // As deploy-release.yml gives it: the secret's value (here the test's account), with the environment's JSON beside it.
  const environment = {
    ...PRIVATE, CLOUDFLARE_API_TOKEN: 'dummy-api-token-value', CLOUDFLARE_ACCOUNT_ID: 'dummy-account', SITE_DOMAIN: 'apps.example.com',
    APP_SECRETS_JSON: JSON.stringify({ CLOUDFLARE_ACCOUNT_ID: 'dummy-account' }), APP_VARS_JSON: '{}',
  }
  const { result, error, printed } = await printedBy(() => deployApps({ root, environment, skipBuild: true, only: 'alpha-app', spawn, fetchImpl: cloudflareMock().fetch }))
  assert.equal(error, undefined, error?.stack)
  temporary.push(result.outputDirectory)
  assert.ok(seen.length > 0 && seen.every((account) => account === 'dummy-account'))
  assert.doesNotMatch(printed, /::warning::/, 'a secret alone: nothing to warn about')
  assert.ok(!printed.includes('dummy-account'))
})

test('SUG-11892: a dry run of this repository through the command line shows no part of a private setting in its output, plan, files or errors', async () => {
  const script = join(here, 'deploy-apps.mjs')
  const out = await tempDirectory('deploy-apps-cli-')
  const credentialKeys = Object.fromEntries((await listApps()).filter(({ credentialKey }) => credentialKey).map(({ credentialKey }) => [credentialKey, `v1:${Buffer.alloc(32, 3).toString('base64')}`]))
  const environment = {
    PATH: process.env.PATH,
    ...settings({ ...PRIVATE, SUPER_CLOUDFLARE_API_TOKEN: 'dummy-super-cloudflare-token' }),
    // Every private setting set both ways, as during the move: the deploy uses the secret and warns, naming each.
    APP_SECRETS_JSON: JSON.stringify({ ...credentialKeys, ...PRIVATE }),
    APP_VARS_JSON: JSON.stringify(PRIVATE),
  }
  const run = (args) => spawnSync(process.execPath, [script, ...args], { env: environment, encoding: 'utf8' })
  const dry = run(['--dry-run', '--out', out])
  assert.equal(dry.status, 0, dry.stderr)
  assertNoPrivatePart(`${dry.stdout}${dry.stderr}`, 'the output')
  const files = writtenFiles(out)
  assert.ok(files.some(({ path }) => path.endsWith('plan.json')) && files.some(({ path }) => path.endsWith('gateway.wrangler.json')))
  for (const { path, text } of files) assertNoPrivatePart(text, basename(path))
  for (const name of PRIVATE_SETTINGS) assert.match(dry.stdout, new RegExp(`^::warning::${name} is set as a secret and as a variable of the production environment; the deploy uses the secret\\.`, 'm'))
  // An engine's image is planned without the account it goes to.
  const engine = files.find(({ path }) => path.endsWith('-engine.wrangler.json'))
  if (engine) assert.match(JSON.stringify(JSON.parse(engine.text).containers), /"registry\.cloudflare\.com\/<account>\/insulin-apps-[a-z-]+-engine:inputs-[0-9a-f]+"/)

  // An error that names a value shows it hidden, whatever the value.
  for (const value of [ACCOUNT, PRIVATE.SUPER_GOOGLE_GROUP, 'second.admin@example.com']) {
    const failed = run(['--dry-run', '--out', join(out, 'failed'), '--only', value])
    assert.equal(failed.status, 1)
    assert.equal(failed.stderr, 'deploy-apps: Unknown app for --only: <redacted>\n')
  }
})

test("every gateway variable for this repository's apps fits Cloudflare's 5 KB a variable", async () => {
  const config = buildGatewayConfig({ root: '/repository', apps: await listApps(), settings: readSettings(settings()), databaseId: null })
  for (const [name, value] of Object.entries(config.vars)) {
    const bytes = Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value))
    // Cloudflare says 5 KB; 5,000 bytes is the stricter reading.
    assert.ok(bytes <= 5000, `${name} is ${bytes} bytes`)
  }
})

test('the deploy measures each SITE_APP_<APP> variable in UTF-8 bytes and refuses one over 5 KB before it builds or deploys anything', async () => {
  const root = await fixtureRepository()
  const manifest = JSON.parse(await readFile(join(root, 'alpha-app', 'package.json'), 'utf8'))
  const write = (navigation, insulin = {}) => writeFile(join(root, 'alpha-app', 'package.json'), JSON.stringify({ ...manifest, insulin: { ...insulin, navigation } }))
  const config = async () => buildGatewayConfig({ root: '/repository', apps: await listApps(root), settings: readSettings(settings()), databaseId: null })

  // A personal app's own level 1 and its settings items, as Taxi's would be: they reach the gateway, marked.
  await write([
    { key: 'returns', label: 'Returns', icon: 'file-text', path: '/returns' },
    { key: 'sharing', label: 'Sharing', icon: 'send', path: '/sharing', section: 'settings' },
  ], { personal: true })
  assert.deepEqual((await config()).vars.SITE_APP_ALPHA_APP.navigation, [
    { key: 'returns', label: 'Returns', icon: 'file-text', path: '/returns' },
    { key: 'sharing', label: 'Sharing', icon: 'send', path: '/sharing', section: 'settings' },
  ])

  // The worst case list-apps.mjs accepts: 12 items with the longest key, label and path, the 8 ordinary ones in groups
  // of the longest name, and 4 settings items. Over 5,000 bytes, so the deploy refuses it, naming the variable.
  const longest = (i, extra) => ({
    key: `${String(i).padStart(2, '0')}${'k'.repeat(38)}`, label: 'L'.repeat(40), icon: 'layout-dashboard',
    path: `/${String(i).padStart(2, '0')}${'p'.repeat(197)}`, role: 'EDITOR', maxRole: 'EDITOR', ...extra,
  })
  const worst = Array.from({ length: 12 }, (_, i) => longest(i, i < 4 ? { section: 'settings' } : { group: 'G'.repeat(40) }))
  await write(worst)
  const bytes = Buffer.byteLength(JSON.stringify(siteAppEntry((await listApps(root))[0], { source: 'https://github.com/sugerio/insulin-apps/tree/main/alpha-app' })), 'utf8')
  assert.ok(bytes > 5000, `the worst case is ${bytes} bytes`)
  await assert.rejects(config, new RegExp(`App "alpha-app": its gateway variable SITE_APP_ALPHA_APP is ${bytes} bytes, over Cloudflare's 5 KB a variable \\(5,000 bytes\\)`))
  const out = await tempDirectory('deploy-apps-too-large-')
  await assert.rejects(
    () => deployApps({ root, out, environment: settings(), dryRun: true, skipBuild: true, spawn: () => assert.fail('spawned') }),
    /SITE_APP_ALPHA_APP is \d+ bytes, over Cloudflare's 5 KB/,
  )
  assert.equal(existsSync(join(out, 'plan.json')), false, 'refused before a plan: nothing built, migrated or deployed')
  // A deploy of that app alone refuses it too: in a release the apps go live before the gateway reads their variables.
  await assert.rejects(
    () => deployApps({ root, out, environment: settings(), dryRun: true, skipBuild: true, only: 'alpha-app', spawn: () => assert.fail('spawned') }),
    /SITE_APP_ALPHA_APP is \d+ bytes/,
  )

  // Eleven of those items fit, with their four settings items.
  await write(worst.slice(0, 11))
  const fits = JSON.stringify((await config()).vars.SITE_APP_ALPHA_APP)
  assert.ok(Buffer.byteLength(fits, 'utf8') <= 5000, `${Buffer.byteLength(fits, 'utf8')} bytes`)
  assert.equal(JSON.parse(fits).navigation.filter((item) => item.section === 'settings').length, 4)

  // Bytes, not characters: the same eleven with labels of 40 two-byte letters don't.
  const accented = worst.slice(0, 11).map((item) => ({ ...item, label: 'é'.repeat(40) }))
  await write(accented)
  const characters = JSON.stringify(siteAppEntry((await listApps(root))[0], { source: 'https://github.com/sugerio/insulin-apps/tree/main/alpha-app' })).length
  assert.ok(characters <= 5000, `${characters} characters`)
  await assert.rejects(config, /SITE_APP_ALPHA_APP is \d+ bytes, over Cloudflare's 5 KB/)

  // A personal app that lets people connect their own AI agents: the same worst case, 19 bytes longer, still refused.
  await write(worst, { personal: true })
  const personalBytes = Buffer.byteLength(JSON.stringify(siteAppEntry((await listApps(root))[0], { source: 'https://github.com/sugerio/insulin-apps/tree/main/alpha-app' })), 'utf8')
  await write(worst, { personal: true, agentAccess: true })
  await assert.rejects(config, new RegExp(`App "alpha-app": its gateway variable SITE_APP_ALPHA_APP is ${personalBytes + 19} bytes, over Cloudflare's 5 KB a variable`))
})

test("T-CFG-2: of this repository's apps only Taxi may set agentAccess, and only its gateway variable carries it, right after personal", async () => {
  const apps = await listApps()
  assert.deepEqual(['captable', 'esign', 'knowledge', 'taxi'].filter((name) => !apps.some((app) => app.name === name)), [], "this repository's apps")
  // Taxi opts in, in the same change as its enforcement (DESIGN.md §2.6), and may turn it off again on its own, as its
  // rollback's first release does (taxi/AGENTS.md). Another app that opts in fails here, so its enforcement is reviewed
  // with its flag.
  for (const app of apps.filter(({ name }) => name !== 'taxi')) assert.equal(app.agentAccess, false, `${app.name} reads agentAccess off`)
  const taxi = apps.find(({ name }) => name === 'taxi')
  const vars = (list) => buildGatewayConfig({ root: '/repository', apps: list, settings: readSettings(settings()), databaseId: null }).vars
  const config = vars(apps)
  const variables = Object.entries(config).filter(([name]) => name.startsWith('SITE_APP_'))
  assert.deepEqual(variables.map(([name]) => name).sort(), apps.map(({ name }) => siteAppVariable(name)).sort())
  for (const [name, value] of variables.filter(([name]) => !taxi.agentAccess || name !== siteAppVariable('taxi'))) {
    assert.equal('agentAccess' in value, false, name)
    assert.doesNotMatch(JSON.stringify(value), /agentAccess/, name)
  }
  if (taxi.agentAccess) {
    // Taxi's variable is the one it has without the flag, 19 bytes longer: ,"agentAccess":true right after personal (T-CFG-3).
    assert.equal(taxi.personal, true, 'Taxi is personal, as agentAccess needs')
    const on = JSON.stringify(config[siteAppVariable('taxi')])
    const off = JSON.stringify(vars(apps.map((app) => (app === taxi ? { ...app, agentAccess: false } : app)))[siteAppVariable('taxi')])
    assert.doesNotMatch(off, /agentAccess/)
    assert.equal(on, off.replace('"personal":true', '"personal":true,"agentAccess":true'), 'right after personal, nothing else changed')
    assert.equal(Buffer.byteLength(on, 'utf8') - Buffer.byteLength(off, 'utf8'), 19)
  }
})

test("T-CFG-3: an opted-in personal app's gateway variable carries agentAccess right after personal, 19 bytes longer, under 5 KB", async () => {
  const root = await fixtureRepository()
  const manifest = JSON.parse(await readFile(join(root, 'alpha-app', 'package.json'), 'utf8'))
  const item = (key, label, icon, path, extra = {}) => ({ key, label, icon, path, ...extra })
  // A personal app of realistic size, about 2.2 KB as a variable as Captable's is (Taxi's is under 1 KB): eight
  // items of its own in two groups and four settings items.
  const insulin = {
    personal: true,
    scheduled: '/api/scheduled',
    publicPaths: ['/api/shared-links/', '/api/calendar-feeds/'],
    mailSender: 'alpha-app',
    secrets: ['ALPHA_APP_EXAMPLE_API_KEY'],
    navigation: [
      item('budget-overview', 'Overview', 'layout-dashboard', '/budget/overview', { group: 'Household budget' }),
      item('budget-accounts', 'Bank and card accounts', 'landmark', '/budget/accounts?view=balances', { group: 'Household budget' }),
      item('budget-transactions', 'Transactions to review', 'receipt', '/budget/transactions?status=review', { group: 'Household budget' }),
      item('budget-months', 'Monthly budgets', 'wallet', '/budget/months?period=current', { group: 'Household budget' }),
      item('planning-goals', 'Savings goals', 'trending-up', '/planning/goals', { group: 'Planning ahead' }),
      item('planning-bills', 'Upcoming bills', 'calendar', '/planning/bills?range=next-60-days', { group: 'Planning ahead' }),
      item('planning-reports', 'Spending reports', 'chart-pie', '/planning/reports/spending-by-category', { group: 'Planning ahead' }),
      item('planning-documents', 'Statements and receipts', 'files', '/planning/documents?sort=newest', { group: 'Planning ahead' }),
      item('sharing', 'Sharing with others', 'send', '/sharing', { section: 'settings' }),
      item('categories', 'Categories and rules', 'list', '/preferences/categories', { section: 'settings' }),
      item('imports', 'Statement imports', 'upload', '/preferences/imports', { section: 'settings' }),
      item('reminders', 'Reminders by e-mail', 'bell', '/preferences/reminders', { section: 'settings' }),
    ],
  }
  const description = 'Plan a household budget on your own: import bank and card statements, sort each transaction into categories with rules you set, follow monthly budgets and savings goals, and see upcoming bills before they are due, with reports you can share by e-mail. Your budget is yours alone: a spouse or an accountant sees only what you share with them.'
  const variable = async (extra) => {
    await writeFile(join(root, 'alpha-app', 'package.json'), JSON.stringify({ ...manifest, description, insulin: { ...insulin, ...extra } }))
    return JSON.stringify(buildGatewayConfig({ root: '/repository', apps: await listApps(root), settings: readSettings(settings()), databaseId: null }).vars.SITE_APP_ALPHA_APP)
  }
  const off = await variable({})
  const on = await variable({ agentAccess: true })
  const bytes = Buffer.byteLength(on, 'utf8')
  assert.ok(bytes >= 2100 && bytes <= 2400, `representative, about 2.2 KB: ${bytes} bytes`)
  assert.ok(bytes < 5000, `accepted, under 5 KB: ${bytes} bytes`)
  assert.equal(bytes - Buffer.byteLength(off, 'utf8'), 19, 'exactly the 19 bytes of ,"agentAccess":true')
  assert.equal(on, off.replace('"personal":true', '"personal":true,"agentAccess":true'), 'right after personal, nothing else changed')
  assert.equal(JSON.parse(on).agentAccess, true)
  // false, like absent, is what the gateway assumes without it: the variable is byte for byte the one without.
  assert.equal(await variable({ agentAccess: false }), off)
})

test('extracts and validates the sender address', () => {
  assert.equal(emailAddress('sender@example.com'), 'sender@example.com')
  assert.equal(emailAddress('Example Sender <sender@example.com>'), 'sender@example.com')
  assert.throws(() => emailAddress('not-an-address'), /EMAIL_FROM/)
})

test('generated app config accepts only validated deployment-safe fields', () => {
  const result = sanitizeAppBaseConfig({
    compatibility_date: '2026-09-25',
    compatibility_flags: ['nodejs_compat'],
    rules: [{ type: 'Text', globs: ['**/*.txt'], extra: 'ignored' }],
    no_bundle: false,
    assets: {
      binding: 'ASSETS',
      html_handling: 'none',
      not_found_handling: 'none',
      run_worker_first: false,
      directory: '/untrusted',
    },
    name: 'untrusted',
    main: 'untrusted.mjs',
    build: { command: 'untrusted command' },
    unsafe: { bindings: [] },
    vars: { SECRET: 'untrusted' },
    routes: ['untrusted.example'],
    alias: { module: './untrusted.mjs' },
    define: { VALUE: 'untrusted' },
    tsconfig: './untrusted.json',
  })
  assert.deepEqual(result.config, {
    compatibility_date: '2026-09-25',
    compatibility_flags: ['nodejs_compat'],
    rules: [{ type: 'Text', globs: ['**/*.txt'] }],
    no_bundle: false,
    assets: {
      binding: 'ASSETS',
      html_handling: 'none',
      not_found_handling: 'none',
      run_worker_first: false,
    },
  })
  assert.deepEqual(result.ignoredKeys, [
    'alias',
    'assets.directory',
    'build',
    'define',
    'main',
    'name',
    'routes',
    'rules[].extra',
    'tsconfig',
    'unsafe',
    'vars',
  ])
  assert.throws(() => sanitizeAppBaseConfig({ compatibility_date: '2026-02-30' }), /compatibility_date/)
  assert.throws(() => sanitizeAppBaseConfig({ compatibility_flags: ['nodejs_compat', 'untrusted_flag'] }), /untrusted_flag/)
  assert.throws(() => sanitizeAppBaseConfig({ rules: [{ type: 'Text', globs: [false] }] }), /rules\[0\]/)
  assert.throws(() => sanitizeAppBaseConfig({ assets: { run_worker_first: ['**'] } }), /run_worker_first/)
})

test('build output verification rejects links outside the artifact', async () => {
  const root = await fixtureRepository()
  verifyBuildOutput(join(root, 'alpha-app'))
  await symlink('/tmp/outside-build-target', join(root, 'alpha-app', '.output', 'public', 'unsafe-link'))
  assert.throws(() => verifyBuildOutput(join(root, 'alpha-app')), /not a regular file or directory/)
  await assert.rejects(
    () => deployApps({
      root,
      out: join(root, 'plan'),
      environment: {
        CLOUDFLARE_API_TOKEN: 'dummy-api-token-value',
        CLOUDFLARE_ACCOUNT_ID: 'dummy-account',
      },
      dryRun: true,
      skipBuild: true,
      only: 'alpha-app',
    }),
    /not a regular file or directory/,
  )

  const hardLinkRoot = await fixtureRepository()
  const outside = join(hardLinkRoot, 'outside.txt')
  await writeFile(outside, 'outside\n')
  await link(outside, join(hardLinkRoot, 'alpha-app', '.output', 'public', 'unsafe-hard-link'))
  assert.throws(() => verifyBuildOutput(join(hardLinkRoot, 'alpha-app')), /hard link outside/)
})

test('public access cleanup accepts an app Worker with nothing public', async () => {
  const mock = cloudflareMock()
  await removePublicAccess(mock)
  assert.equal(mock.state.requests.filter(({ method }) => method === 'DELETE').length, 0)
  assert.equal(mock.state.requests.filter(({ method }) => method === 'POST').length, 0)
})

test('public access cleanup deletes a stale custom domain and verifies it is gone', async () => {
  const mock = cloudflareMock({ domains: [{ id: 'domain-id', hostname: 'stale.apps.example.com' }] })
  await removePublicAccess(mock)
  assert.deepEqual(mock.state.domains, [])
  assert.equal(mock.state.requests.filter(({ method }) => method === 'DELETE').length, 1)
})

test('public access cleanup deletes only the app Worker stale zone routes', async () => {
  const mock = cloudflareMock({
    routes: [
      { id: 'app-route', pattern: 'stale.apps.example.com/*', script: 'insulin-apps-alpha-app' },
      { id: 'other-route', pattern: 'other.apps.example.com/*', script: 'another-worker' },
    ],
  })
  await removePublicAccess(mock)
  assert.deepEqual(mock.state.routes, [
    { id: 'other-route', pattern: 'other.apps.example.com/*', script: 'another-worker' },
  ])
})

test('public access cleanup disables workers.dev and preview URLs then re-checks', async () => {
  const mock = cloudflareMock({ subdomain: { enabled: true, previews_enabled: true } })
  await removePublicAccess(mock)
  assert.deepEqual(mock.state.subdomain, { enabled: false, previews_enabled: false })
  const post = mock.state.requests.find(({ method }) => method === 'POST')
  assert.deepEqual(JSON.parse(post.body), { enabled: false, previews_enabled: false })
})

test('public access cleanup fails closed on a Cloudflare API error', async () => {
  const mock = cloudflareMock({ fail: (url, method) => method === 'GET' && url.pathname.endsWith('/workers/domains') })
  await assert.rejects(() => removePublicAccess(mock), /Cloudflare API rejected GET.*fixture failure/)
})

test('gateway secret verification rejects retained SITE_ENV and invalid output', () => {
  assert.doesNotThrow(() => assertNoSiteEnvSecret('[{"name":"TURNSTILE_SECRET_KEY","type":"secret_text"}]'))
  assert.throws(() => assertNoSiteEnvSecret('[{"name":"SITE_ENV","type":"secret_text"}]'), /wrangler secret delete SITE_ENV/)
  assert.throws(() => assertNoSiteEnvSecret('not json'), /invalid JSON/)
})

test('dry-run writes private app configs, the complete gateway config, and a redacted plan without spawning', async () => {
  const root = await fixtureRepository()
  const out = await tempDirectory('deploy-apps-out-')
  const summary = join(out, 'summary.md')
  const environment = settings({ GITHUB_STEP_SUMMARY: summary })
  await deployApps({
    root,
    out,
    environment,
    dryRun: true,
    skipBuild: true,
    spawn: () => assert.fail('dry-run spawned a process'),
  })

  const alpha = JSON.parse(await readFile(join(out, 'apps', 'alpha-app.wrangler.json'), 'utf8'))
  assert.equal(alpha.name, 'insulin-apps-alpha-app')
  assert.equal(alpha.main, resolve(root, 'alpha-app', '.output', 'server', 'index.mjs'))
  assert.ok(isAbsolute(alpha.assets.directory))
  assert.deepEqual(alpha.assets, {
    binding: 'ASSETS',
    html_handling: 'none',
    directory: resolve(root, 'alpha-app', '.output', 'public'),
  })
  assert.deepEqual(alpha.compatibility_flags, ['nodejs_compat'])
  assert.deepEqual(alpha.rules, [{ type: 'ESModule', globs: ['**/*.mjs'], fallthrough: true }])
  assert.equal(alpha.no_bundle, true)
  assert.deepEqual(alpha.vars, { SUGER_ACCESS_MODE: 'console', SUGER_TRUST_ORG_ROLE: 'true' }, 'the gateway sets x-suger-org-role (DESIGN.md §2.4)')
  assert.equal(alpha.workers_dev, false)
  assert.equal(alpha.preview_urls, false)
  for (const key of ['build', 'unsafe', 'routes']) assert.ok(!(key in alpha), `${key} leaked from the generated config`)
  assert.ok(!('routes' in alpha) && !('route' in alpha))
  assert.deepEqual(alpha.d1_databases, [
    {
      binding: 'DB',
      database_name: 'insulin-apps-alpha-app',
      migrations_dir: resolve(root, 'alpha-app', 'src', 'app', 'db', 'migrations'),
    },
  ])

  const gateway = JSON.parse(await readFile(join(out, 'gateway.wrangler.json'), 'utf8'))
  assert.equal(gateway.name, 'insulin-apps-gateway')
  assert.equal(gateway.compatibility_date, '2026-10-13')
  assert.deepEqual(gateway.compatibility_flags, ['nodejs_compat'], "SAML's XML signature library needs Node's crypto")
  assert.deepEqual(
    gateway.observability,
    { enabled: true, redact_query_string: true, logs: { enabled: true, invocation_logs: false } },
    "Workers Logs keeps the gateway's own lines, without invocation logs or query strings",
  )
  assert.equal(gateway.workers_dev, false)
  assert.equal(gateway.preview_urls, false)
  assert.deepEqual(gateway.routes, [
    { pattern: 'apps.example.com', custom_domain: true },
    { pattern: 'www.apps.example.com', custom_domain: true },
    { pattern: 'auth.apps.example.com', custom_domain: true },
    { pattern: 'alpha-app.apps.example.com', custom_domain: true },
    { pattern: 'beta.apps.example.com', custom_domain: true },
  ])
  assert.deepEqual(gateway.services, [
    { binding: 'APP_ALPHA_APP', service: 'insulin-apps-alpha-app' },
    { binding: 'APP_BETA', service: 'insulin-apps-beta' },
  ])
  assert.deepEqual(gateway.send_email, [{ name: 'EMAIL', allowed_sender_addresses: ['sender@example.com'] }])
  assert.deepEqual(gateway.triggers, { crons: ['*/5 * * * *', '17 3 * * *'] }, "the apps' five-minute tick and the daily cleanup")
  assert.deepEqual(gateway.ratelimits, [
    { name: 'RL_AUTH', namespace_id: '730101', simple: { limit: 20, period: 60 } },
    { name: 'RL_APP', namespace_id: '730102', simple: { limit: 600, period: 60 } },
    { name: 'RL_PUBLIC', namespace_id: '730103', simple: { limit: 60, period: 60 } },
  ])
  assert.equal(gateway.vars.SITE_APP_ALPHA_APP.source, 'https://github.com/sugerio/insulin-apps/tree/main/alpha-app')
  assert.equal('SITE_APPS' in gateway.vars, false, 'one variable per app, never one list of all of them (5 KB a variable)')
  assert.ok(!('SITE_ENV' in gateway.vars))
  assert.equal(gateway.vars.SUPPORT_EMAIL, '', 'optional settings left unset stay empty')
  assert.equal('ORG_REQUEST_EMAIL' in gateway.vars, false, 'a private setting is never a var, set or not')
  assert.deepEqual(gateway.assets, {
    directory: resolve(root, '.github', 'hosting', 'docs', 'assets'),
    binding: 'DOCS_ASSETS',
    run_worker_first: true,
  }, "the docs' images, behind the gateway: every request reaches the Worker first")

  const planText = await readFile(join(out, 'plan.json'), 'utf8')
  for (const secret of [environment.CLOUDFLARE_API_TOKEN, environment.GOOGLE_CLIENT_SECRET, environment.TURNSTILE_SECRET_KEY]) {
    assert.ok(!planText.includes(secret))
  }
  const plan = JSON.parse(planText)
  assert.equal(plan.gateway, true)
  const deploys = plan.commands.filter(({ args }) => args[0] === 'deploy')
  assert.equal(deploys.length, 3)
  assert.match(deploys[0].args[2], /alpha-app\.wrangler\.json$/)
  assert.match(deploys[1].args[2], /beta\.wrangler\.json$/)
  assert.match(deploys[2].args[2], /gateway\.wrangler\.json$/)
  const gatewayDeploy = plan.commands.find(({ args }) => args[0] === 'deploy' && args.includes('--secrets-file'))
  assert.deepEqual(gatewayDeploy.args.slice(3), ['--secrets-file', '<redacted-secret-file>'])
  assert.equal(gatewayDeploy.input, '<redacted>')
  assert.ok(plan.commands.some(({ args }) => args[0] === 'secret' && args[1] === 'list'))
  assert.equal(plan.commands.filter(({ command }) => command === 'cloudflare-api').length, 2)

  const summaryText = await readFile(summary, 'utf8')
  assert.match(summaryText, /https:\/\/alpha-app\.apps\.example\.com/)
  assert.match(summaryText, /^- https:\/\/apps\.example\.com$/m, 'sign-in, accounts and settings live on the apex')
  assert.doesNotMatch(summaryText, /auth\.apps\.example\.com/)
})

test('--only deploys one app and does not plan or validate a gateway deploy', async () => {
  const root = await fixtureRepository()
  const out = await tempDirectory('deploy-apps-only-')
  const appSettings = {
    CLOUDFLARE_API_TOKEN: 'dummy-api-token-value',
    CLOUDFLARE_ACCOUNT_ID: 'dummy-account',
  }
  await deployApps({ root, out, environment: appSettings, dryRun: true, skipBuild: true, only: 'beta' })

  const plan = JSON.parse(await readFile(join(out, 'plan.json'), 'utf8'))
  assert.deepEqual(plan.apps, ['beta'])
  assert.equal(plan.gateway, false)
  assert.equal(plan.commands.filter(({ args }) => args[0] === 'deploy').length, 1)
  assert.equal(existsSync(join(out, 'gateway.wrangler.json')), false)
  await assert.rejects(
    () => deployApps({ root, out: join(out, 'unknown'), environment: appSettings, dryRun: true, only: 'missing' }),
    /Unknown app for --only/,
  )
})

test('--gateway-only deploys the gateway with every discovered app binding and no app output', async () => {
  const root = await fixtureRepository()
  const out = await tempDirectory('deploy-gateway-only-')
  await deployApps({ root, out, environment: settings(), dryRun: true, gatewayOnly: true })

  const plan = JSON.parse(await readFile(join(out, 'plan.json'), 'utf8'))
  assert.deepEqual(plan.apps, [])
  assert.equal(plan.gateway, true)
  assert.equal(plan.commands.filter(({ args }) => args[0] === 'deploy').length, 1)
  assert.equal(existsSync(join(out, 'apps')), false)
  const gateway = JSON.parse(await readFile(join(out, 'gateway.wrangler.json'), 'utf8'))
  assert.deepEqual(gateway.services, [
    { binding: 'APP_ALPHA_APP', service: 'insulin-apps-alpha-app' },
    { binding: 'APP_BETA', service: 'insulin-apps-beta' },
  ])
})

test("the gateway's deploy builds its docs module first, without any deploy setting; a page that doesn't build stops it", async () => {
  const root = await fixtureRepository()
  const gatewayDirectory = join(root, '.github', 'hosting', 'gateway')
  const buildDocs = { command: 'npm', args: ['run', 'build:docs'], cwd: gatewayDirectory }
  for (const options of [{ gatewayOnly: true }, {}, { skipBuild: true }]) {
    const out = await tempDirectory('deploy-gateway-docs-')
    await deployApps({ root, out, environment: settings(), dryRun: true, ...options })
    const { commands } = JSON.parse(await readFile(join(out, 'plan.json'), 'utf8'))
    assert.deepEqual(commands[0], buildDocs, `${JSON.stringify(options)}: the docs before anything is built, migrated or deployed`)
    assert.equal(commands.filter(({ args }) => args[1] === 'build:docs').length, 1)
  }
  const appOnly = await tempDirectory('deploy-app-docs-')
  await deployApps({ root, out: appOnly, environment: settings(), dryRun: true, skipBuild: true, only: 'beta' })
  const { commands } = JSON.parse(await readFile(join(appOnly, 'plan.json'), 'utf8'))
  assert.ok(!commands.some(({ args }) => args[1] === 'build:docs'), "an app's deploy doesn't build the gateway's docs")

  // Run for real: the build sees none of the deploy's settings, and its failure stops the deploy there.
  await gatewayFiles(root)
  const environment = settings({ ...PRIVATE, GATEWAY_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'), APP_SECRETS_JSON: '{}', APP_VARS_JSON: '{}', SUPER_CLOUDFLARE_API_TOKEN: 'dummy-super-token' })
  const calls = []
  await assert.rejects(
    () => deployApps({
      root, environment, gatewayOnly: true, fetchImpl: () => assert.fail('called Cloudflare'),
      spawn: (command, args, options) => {
        calls.push([command, ...args])
        assert.equal(options.cwd, gatewayDirectory)
        for (const name of ['CLOUDFLARE_API_TOKEN', 'GOOGLE_CLIENT_SECRET', 'TURNSTILE_SECRET_KEY', 'GATEWAY_SECRET_KEY', 'SUPER_CLOUDFLARE_API_TOKEN', ...PRIVATE_SETTINGS, 'APP_SECRETS_JSON', 'APP_VARS_JSON']) {
          assert.ok(!(name in options.env), `${name} reached the docs build`)
        }
        assert.notEqual(options.env.NODE_ENV, 'production', 'the docs build as the tests build them')
        return { status: 1, stdout: '', stderr: 'build:docs: a page failed\n' }
      },
    }),
    /npm run build:docs failed with exit code 1/,
  )
  assert.deepEqual(calls, [['npm', 'run', 'build:docs']], 'nothing migrated or deployed')
})

test('a release deploy tags every Worker version with the release and its commit, and takes nothing else', async () => {
  const root = await fixtureRepository()
  const out = await tempDirectory('deploy-apps-release-')
  const commit = 'a1b2c3d4e5'.repeat(4)
  await deployApps({ root, out, environment: settings({ RELEASE_VERSION: 'v0.1.7', RELEASE_COMMIT: commit }), dryRun: true, skipBuild: true })
  const deploys = JSON.parse(await readFile(join(out, 'plan.json'), 'utf8')).commands.filter(({ args }) => args[0] === 'deploy')
  assert.equal(deploys.length, 3)
  for (const { args } of deploys) {
    assert.deepEqual(args.slice(args.indexOf('--tag')), ['--tag', 'v0.1.7', '--message', 'insulin-apps v0.1.7 (a1b2c3d4e5a1)'])
  }

  const plain = await tempDirectory('deploy-apps-plain-')
  await deployApps({ root, out: plain, environment: settings(), dryRun: true, skipBuild: true })
  const untagged = JSON.parse(await readFile(join(plain, 'plan.json'), 'utf8')).commands.filter(({ args }) => args[0] === 'deploy')
  assert.ok(untagged.every(({ args }) => !args.includes('--tag') && !args.includes('--message')), 'outside a release, no tag')

  for (const [name, value, message] of [
    ['RELEASE_VERSION', 'main', /RELEASE_VERSION must be a release/],
    ['RELEASE_VERSION', 'v1.2', /RELEASE_VERSION must be a release/],
    ['RELEASE_COMMIT', '', /RELEASE_COMMIT must be/],
    ['RELEASE_COMMIT', 'abc1234', /RELEASE_COMMIT must be/],
  ]) {
    const environment = settings({ RELEASE_VERSION: 'v0.1.7', RELEASE_COMMIT: commit, [name]: value })
    await assert.rejects(() => deployApps({ root, environment, dryRun: true, skipBuild: true, spawn: () => assert.fail('spawned') }), message)
  }
})

test('a mocked deployment creates missing databases and removes its mode-600 secret file', async () => {
  const root = await fixtureRepository()
  const gateway = join(root, '.github', 'hosting', 'gateway')
  await mkdir(join(gateway, 'node_modules', '.bin'), { recursive: true })
  await mkdir(join(gateway, 'src'), { recursive: true })
  await mkdir(join(gateway, 'migrations'), { recursive: true })
  await writeFile(join(gateway, 'node_modules', '.bin', 'wrangler'), '')
  await writeFile(join(gateway, 'src', 'index.ts'), 'export default {}\n')
  await writeFile(join(gateway, 'migrations', '0001_init.sql'), 'CREATE TABLE fixture (id TEXT PRIMARY KEY);\n')

  const databases = new Map()
  const commands = []
  let secretFile
  const spawn = (command, args, options) => {
    commands.push(args)
    // The docs module, built before anything else and without the deploy's settings.
    if (args[1] === 'build:docs') {
      assert.equal(commands.length, 1)
      assert.ok(!('CLOUDFLARE_API_TOKEN' in options.env))
      return { status: 0, stdout: '', stderr: '' }
    }
    assert.equal(options.env.CLOUDFLARE_API_TOKEN, 'dummy-api-token-value')
    assert.equal(options.env.CLOUDFLARE_ACCOUNT_ID, 'dummy-account')
    assert.ok(!('GOOGLE_CLIENT_SECRET' in options.env))
    assert.ok(!('TURNSTILE_SECRET_KEY' in options.env))

    if (args[0] === 'd1' && args[1] === 'list') {
      return {
        status: 0,
        stdout: JSON.stringify([...databases].map(([name, uuid]) => ({ name, uuid }))),
        stderr: '',
      }
    }
    if (args[0] === 'd1' && args[1] === 'create') {
      databases.set(args[2], `fixture-${args[2]}-db`)
      return { status: 0, stdout: `Created ${args[2]}\n`, stderr: '' }
    }
    if (args[0] === 'deploy' && args.includes('--secrets-file')) {
      secretFile = args[args.indexOf('--secrets-file') + 1]
      assert.equal(statSync(secretFile).mode & 0o777, 0o600)
      assert.deepEqual(JSON.parse(readFileSync(secretFile, 'utf8')), {
        GOOGLE_CLIENT_SECRET: 'dummy-google-secret-value',
        TURNSTILE_SECRET_KEY: 'dummy-turnstile-secret-value',
      })
    }
    if (args[0] === 'secret' && args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' }
    return { status: 0, stdout: '', stderr: '' }
  }

  const api = cloudflareMock()
  const result = await deployApps({ root, environment: settings(), skipBuild: true, spawn, fetchImpl: api.fetch })
  temporary.push(result.outputDirectory)
  assert.equal(databases.size, 3)
  assert.equal(commands.filter((args) => args[0] === 'deploy').length, 3)
  assert.ok(secretFile)
  assert.equal(existsSync(secretFile), false)

  const gatewayConfig = JSON.parse(readFileSync(join(result.outputDirectory, 'gateway.wrangler.json'), 'utf8'))
  assert.equal(gatewayConfig.d1_databases[0].database_id, 'fixture-insulin-apps-gateway-db')
})

test('with GATEWAY_SECRET_KEY, the gateway gets it and each app its own integration token, both as deploy secrets', async () => {
  const key = Buffer.alloc(32, 7).toString('base64')
  const root = await fixtureRepository()
  const gateway = join(root, '.github', 'hosting', 'gateway')
  await mkdir(join(gateway, 'node_modules', '.bin'), { recursive: true })
  await mkdir(join(gateway, 'src'), { recursive: true })
  await mkdir(join(gateway, 'migrations'), { recursive: true })
  await writeFile(join(gateway, 'node_modules', '.bin', 'wrangler'), '')
  await writeFile(join(gateway, 'src', 'index.ts'), 'export default {}\n')
  await writeFile(join(gateway, 'migrations', '0001_init.sql'), 'CREATE TABLE fixture (id TEXT PRIMARY KEY);\n')
  const secretFiles = []
  const databases = new Map()
  const spawn = (command, args, options) => {
    assert.ok(!('GATEWAY_SECRET_KEY' in options.env), 'the key never reaches a command\'s environment')
    if (args[0] === 'd1' && args[1] === 'list') {
      return { status: 0, stdout: JSON.stringify([...databases].map(([name, uuid]) => ({ name, uuid }))), stderr: '' }
    }
    if (args[0] === 'd1' && args[1] === 'create') {
      databases.set(args[2], `fixture-${args[2]}-db`)
      return { status: 0, stdout: '', stderr: '' }
    }
    if (args[0] === 'deploy') {
      assert.ok(args.includes('--secrets-file'), `${args[2]}: deployed with its secrets`)
      const file = args[args.indexOf('--secrets-file') + 1]
      secretFiles.push({ config: basename(args[2]), values: JSON.parse(readFileSync(file, 'utf8')) })
    }
    if (args[0] === 'secret' && args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' }
    return { status: 0, stdout: '', stderr: '' }
  }
  const result = await deployApps({ root, environment: settings({ GATEWAY_SECRET_KEY: key }), skipBuild: true, spawn, fetchImpl: cloudflareMock().fetch })
  temporary.push(result.outputDirectory)
  assert.deepEqual(secretFiles.map(({ config }) => config), ['alpha-app.wrangler.json', 'beta.wrangler.json', 'gateway.wrangler.json'])
  assert.deepEqual(secretFiles[0].values, { SUGER_APP_TOKEN: appToken(key, 'alpha-app') })
  assert.deepEqual(secretFiles[1].values, { SUGER_APP_TOKEN: appToken(key, 'beta') })
  assert.notEqual(secretFiles[0].values.SUGER_APP_TOKEN, secretFiles[1].values.SUGER_APP_TOKEN)
  assert.equal(secretFiles[2].values.GATEWAY_SECRET_KEY, key)
  const alpha = JSON.parse(readFileSync(join(result.outputDirectory, 'apps', 'alpha-app.wrangler.json'), 'utf8'))
  assert.equal(alpha.vars.SUGER_INTEGRATIONS_URL, 'https://apps.example.com/__insulin/integrations')

  const out = await tempDirectory('deploy-apps-key-plan-')
  await deployApps({ root, out, environment: settings({ GATEWAY_SECRET_KEY: key }), dryRun: true, skipBuild: true, spawn: () => assert.fail('spawned') })
  const planText = await readFile(join(out, 'plan.json'), 'utf8')
  for (const secret of [key, appToken(key, 'alpha-app'), appToken(key, 'beta')]) assert.ok(!planText.includes(secret), 'the plan redacts the key and tokens')
  assert.throws(() => readSettings(settings({ GATEWAY_SECRET_KEY: Buffer.alloc(16).toString('base64') })), /GATEWAY_SECRET_KEY/)
})

test("an app's declared secrets come from the environment's secrets, then its variables, and nothing else does", async () => {
  const key = Buffer.alloc(32, 7).toString('base64')
  const root = await fixtureRepository()
  const manifest = JSON.parse(await readFile(join(root, 'alpha-app', 'package.json'), 'utf8'))
  const navigation = [{ key: 'envelopes', label: 'Envelopes', icon: 'inbox', path: '/envelopes', children: [{ key: 'drafts', label: 'Drafts', icon: 'file-pen', path: '/envelopes?status=draft' }] }]
  manifest.insulin = { publicPaths: ['/sign', '/api/public/'], scheduled: '/api/scheduled', navigation, secrets: ['ALPHA_APP_KMS_KEY', 'ALPHA_APP_REGION', 'ALPHA_APP_MISSING'] }
  await writeFile(join(root, 'alpha-app', 'package.json'), JSON.stringify(manifest))
  const gateway = join(root, '.github', 'hosting', 'gateway')
  await mkdir(join(gateway, 'node_modules', '.bin'), { recursive: true })
  await mkdir(join(gateway, 'src'), { recursive: true })
  await mkdir(join(gateway, 'migrations'), { recursive: true })
  await writeFile(join(gateway, 'node_modules', '.bin', 'wrangler'), '')
  await writeFile(join(gateway, 'src', 'index.ts'), 'export default {}\n')
  await writeFile(join(gateway, 'migrations', '0001_init.sql'), 'CREATE TABLE fixture (id TEXT PRIMARY KEY);\n')
  const environment = settings({
    GATEWAY_SECRET_KEY: key,
    APP_SECRETS_JSON: JSON.stringify({ ALPHA_APP_KMS_KEY: 'kms-secret-value-1234', CLOUDFLARE_API_TOKEN: 'dummy-api-token-value', BETA_TOKEN: 'not-declared-anywhere' }),
    APP_VARS_JSON: JSON.stringify({ ALPHA_APP_REGION: 'region-value-5678', ALPHA_APP_KMS_KEY: 'loses-to-the-secret' }),
  })
  const secretFiles = new Map()
  const databases = new Map()
  const spawn = (command, args, options) => {
    for (const name of ['APP_SECRETS_JSON', 'APP_VARS_JSON']) assert.ok(!(name in options.env), `${name} never reaches a command`)
    if (args[0] === 'd1' && args[1] === 'list') {
      return { status: 0, stdout: JSON.stringify([...databases].map(([name, uuid]) => ({ name, uuid }))), stderr: '' }
    }
    if (args[0] === 'd1' && args[1] === 'create') {
      databases.set(args[2], `fixture-${args[2]}-db`)
      return { status: 0, stdout: '', stderr: '' }
    }
    if (args[0] === 'deploy') secretFiles.set(basename(args[2]), JSON.parse(readFileSync(args[args.indexOf('--secrets-file') + 1], 'utf8')))
    if (args[0] === 'secret' && args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' }
    return { status: 0, stdout: '', stderr: '' }
  }
  const result = await deployApps({ root, environment, skipBuild: true, spawn, fetchImpl: cloudflareMock().fetch })
  temporary.push(result.outputDirectory)
  assert.deepEqual(secretFiles.get('alpha-app.wrangler.json'), {
    ALPHA_APP_KMS_KEY: 'kms-secret-value-1234',
    ALPHA_APP_REGION: 'region-value-5678',
    SUGER_APP_TOKEN: appToken(key, 'alpha-app'),
  }, 'declared names only, a secret before a variable, a missing one skipped')
  assert.deepEqual(secretFiles.get('beta.wrangler.json'), { SUGER_APP_TOKEN: appToken(key, 'beta') }, 'another app gets none of them')
  const alpha = JSON.parse(readFileSync(join(result.outputDirectory, 'apps', 'alpha-app.wrangler.json'), 'utf8'))
  assert.equal(alpha.vars.SUGER_MAIL_URL, 'https://apps.example.com/__insulin/mail')
  assert.equal(alpha.vars.SUGER_METRICS_URL, 'https://apps.example.com/__insulin/metrics', 'where the app reports its usage every hour')
  assert.equal(alpha.vars.SUGER_MEMBERS_URL, 'https://apps.example.com/__insulin/members', 'where the app looks up members for a sharing dialog (DESIGN.md §8.9)')
  assert.equal(alpha.vars.SUGER_TRUST_ORG_ROLE, 'true', 'the gateway sends x-suger-org-role, so the app may honour it')
  assert.deepEqual(alpha.services, [{ binding: 'SUGER_GATEWAY', service: 'insulin-apps-gateway' }], 'the app calls the gateway over a service binding, not its public URL')
  const gatewayConfig = JSON.parse(readFileSync(join(result.outputDirectory, 'gateway.wrangler.json'), 'utf8'))
  const site = gatewayConfig.vars.SITE_APP_ALPHA_APP
  assert.deepEqual(site.publicPaths, ['/sign', '/api/public/'])
  assert.equal(site.scheduled, '/api/scheduled', 'the path the gateway ticks')
  assert.equal('scheduled' in gatewayConfig.vars.SITE_APP_BETA, false, 'an app without one has none (its variable leaves it out)')
  assert.equal('binding' in site, false, 'the gateway works the binding out from the name')
  assert.deepEqual(site.navigation, [{
    key: 'envelopes', label: 'Envelopes', icon: 'inbox', path: '/envelopes',
  }], "the gateway renders the app's level 1 on its settings pages (DESIGN.md §3.2), never its level 2, and fills in the defaults")
  assert.equal('navigation' in gatewayConfig.vars.SITE_APP_BETA, false, 'an app without a manifest has none')
  assert.equal('secrets' in site, false, "the gateway never learns an app's secret names")

  const out = await tempDirectory('deploy-apps-app-secrets-plan-')
  await deployApps({ root, out, environment, dryRun: true, skipBuild: true, only: 'alpha-app', spawn: () => assert.fail('spawned') })
  const planText = await readFile(join(out, 'plan.json'), 'utf8')
  for (const secret of ['kms-secret-value-1234', 'region-value-5678']) assert.ok(!planText.includes(secret), 'the plan never holds a value')
  const deploy = JSON.parse(planText).commands.find(({ args }) => args[0] === 'deploy')
  assert.deepEqual(deploy.secretNames, ['ALPHA_APP_KMS_KEY', 'ALPHA_APP_REGION', 'SUGER_APP_TOKEN'], 'it lists their names')

  const withoutKey = new Map()
  const plain = await deployApps({
    root, environment: { ...environment, GATEWAY_SECRET_KEY: '' }, skipBuild: true, only: 'alpha-app', fetchImpl: cloudflareMock().fetch,
    spawn: (command, args) => {
      if (args[0] === 'deploy') withoutKey.set(basename(args[2]), JSON.parse(readFileSync(args[args.indexOf('--secrets-file') + 1], 'utf8')))
      if (args[0] === 'd1' && args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ name: 'insulin-apps-alpha-app', uuid: 'fixture-db' }]), stderr: '' }
      return { status: 0, stdout: '', stderr: '' }
    },
  })
  temporary.push(plain.outputDirectory)
  assert.deepEqual(Object.keys(withoutKey.get('alpha-app.wrangler.json')).sort(), ['ALPHA_APP_KMS_KEY', 'ALPHA_APP_REGION'], 'secrets need no gateway key')
  const plainAlpha = JSON.parse(readFileSync(join(plain.outputDirectory, 'apps', 'alpha-app.wrangler.json'), 'utf8'))
  assert.equal(plainAlpha.services, undefined, 'without the gateway key there is no relay or proxy to bind')
  assert.equal(plainAlpha.vars.SUGER_METRICS_URL, undefined, 'nor anywhere to report usage')
  assert.equal(plainAlpha.vars.SUGER_MEMBERS_URL, undefined, 'nor anywhere to look up members')
  await assert.rejects(
    () => deployApps({ root, environment: { ...environment, APP_SECRETS_JSON: '{"ALPHA_APP_KMS_KEY": "kms-secret-value-1234"' }, dryRun: true, skipBuild: true, only: 'alpha-app' }),
    (error) => /APP_SECRETS_JSON is not valid JSON/.test(error.message) && !error.message.includes('kms-secret-value-1234'),
  )
})

/** Sets an app's `insulin` manifest in a fixture repository. */
async function setManifest(root, app, insulin) {
  const manifest = JSON.parse(await readFile(join(root, app, 'package.json'), 'utf8'))
  manifest.insulin = insulin
  await writeFile(join(root, app, 'package.json'), JSON.stringify(manifest))
}

/** The gateway's files a deploy that isn't a dry run looks for, in a fixture repository. */
async function gatewayFiles(root) {
  const gateway = join(root, '.github', 'hosting', 'gateway')
  await mkdir(join(gateway, 'node_modules', '.bin'), { recursive: true })
  await mkdir(join(gateway, 'src'), { recursive: true })
  await mkdir(join(gateway, 'migrations'), { recursive: true })
  await writeFile(join(gateway, 'node_modules', '.bin', 'wrangler'), '')
  await writeFile(join(gateway, 'src', 'index.ts'), 'export default {}\n')
  await writeFile(join(gateway, 'migrations', '0001_init.sql'), 'CREATE TABLE fixture (id TEXT PRIMARY KEY);\n')
}

test("an app's mail sender goes to the gateway, and the EMAIL binding allows it beside EMAIL_FROM's address", async () => {
  const root = await fixtureRepository()
  await setManifest(root, 'alpha-app', { mailSender: 'captable' })
  const out = await tempDirectory('deploy-apps-mail-sender-')
  await deployApps({ root, out, environment: settings(), dryRun: true, skipBuild: true, spawn: () => assert.fail('spawned') })
  const gateway = JSON.parse(await readFile(join(out, 'gateway.wrangler.json'), 'utf8'))
  assert.deepEqual(gateway.send_email, [{ name: 'EMAIL', allowed_sender_addresses: ['sender@example.com', 'captable@example.com'] }])
  assert.equal(gateway.vars.SITE_APP_ALPHA_APP.mailSender, 'captable', 'the gateway sends the app\'s mail from it')
  assert.equal('mailSender' in gateway.vars.SITE_APP_BETA, false, 'an app without one sends from EMAIL_FROM')

  // Refused before anything is built, migrated or deployed, naming the reason.
  const refuse = async (environment, message) => {
    const commands = []
    await assert.rejects(
      () => deployApps({ root, environment, skipBuild: true, spawn: (command, args) => commands.push(args), fetchImpl: () => assert.fail('called Cloudflare') }),
      message,
    )
    assert.deepEqual(commands, [], 'nothing ran')
  }
  await setManifest(root, 'alpha-app', { mailSender: 'sender' })
  await refuse(settings(), /App "alpha-app": insulin\.mailSender "sender" is the local part of EMAIL_FROM, the gateway's own address/)
  await refuse(settings({ EMAIL_FROM: 'Example Sender <Sender@example.com>' }), /is the local part of EMAIL_FROM/)
  for (const bad of ['CapTable', 'c'.repeat(65)]) {
    await setManifest(root, 'alpha-app', { mailSender: bad })
    await refuse(settings(), /App "alpha-app": insulin\.mailSender must be 1 to 64 lowercase letters, digits or hyphens/)
  }
  await setManifest(root, 'alpha-app', { mailSender: 'notices' })
  await setManifest(root, 'beta', { mailSender: 'notices' })
  await refuse(settings(), /App "beta": insulin\.mailSender "notices" is already app "alpha-app"'s/)
})

test("an app's credential key comes from the environment's secrets only; a variable of its name, or no secret, fails the deploy before anything runs", async () => {
  const key = Buffer.alloc(32, 9).toString('base64')
  const ring = `v1:${Buffer.alloc(32, 3).toString('base64')}`
  const root = await fixtureRepository()
  await gatewayFiles(root)
  await setManifest(root, 'alpha-app', { secrets: ['ALPHA_APP_REGION'], credentialKey: 'ALPHA_APP_SEAL_KEY' })
  const environment = (secrets, vars = {}) => settings({ GATEWAY_SECRET_KEY: key, APP_SECRETS_JSON: JSON.stringify(secrets), APP_VARS_JSON: JSON.stringify({ ALPHA_APP_REGION: 'region-value-5678', ...vars }) })

  // As a secret: it reaches the app's Worker as one, never the gateway's entry, and never a log.
  const secretFiles = new Map()
  const printed = []
  const write = process.stdout.write
  process.stdout.write = (chunk, ...rest) => { printed.push(String(chunk)); return true }
  let result
  try {
    result = await deployApps({
      root, environment: environment({ ALPHA_APP_SEAL_KEY: ring }), skipBuild: true, only: 'alpha-app', fetchImpl: cloudflareMock().fetch,
      spawn: (command, args) => {
        if (args[0] === 'deploy') secretFiles.set(basename(args[2]), JSON.parse(readFileSync(args[args.indexOf('--secrets-file') + 1], 'utf8')))
        if (args[0] === 'd1' && args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ name: 'insulin-apps-alpha-app', uuid: 'fixture-db' }]), stderr: '' }
        // A command that prints the value: the runner hides it.
        if (args[0] === 'd1' && args[1] === 'migrations') return { status: 0, stdout: `applied with ${ring}\n`, stderr: '' }
        return { status: 0, stdout: '', stderr: '' }
      },
    })
  } finally {
    process.stdout.write = write
  }
  temporary.push(result.outputDirectory)
  assert.deepEqual(secretFiles.get('alpha-app.wrangler.json'), {
    ALPHA_APP_REGION: 'region-value-5678', ALPHA_APP_SEAL_KEY: ring, SUGER_APP_TOKEN: appToken(key, 'alpha-app'),
  })
  assert.ok(!printed.join('').includes(ring), 'the value joins the values the runner hides')
  assert.match(printed.join(''), /applied with <redacted>/)
  const planText = JSON.stringify(result.commands)
  assert.ok(!planText.includes(ring), 'the plan never holds it')
  const alpha = JSON.parse(readFileSync(join(result.outputDirectory, 'apps', 'alpha-app.wrangler.json'), 'utf8'))
  assert.ok(!JSON.stringify(alpha).includes(ring), 'never a variable of the Worker')

  const out = await tempDirectory('deploy-apps-credential-key-')
  await deployApps({ root, out, environment: environment({ ALPHA_APP_SEAL_KEY: ring }), dryRun: true, skipBuild: true, spawn: () => assert.fail('spawned') })
  const gateway = JSON.parse(await readFile(join(out, 'gateway.wrangler.json'), 'utf8'))
  assert.equal('credentialKey' in gateway.vars.SITE_APP_ALPHA_APP, false, 'the gateway never learns its name')
  assert.ok(!JSON.stringify(gateway).includes('ALPHA_APP_SEAL_KEY'))

  const refuse = async (env, message) => {
    const commands = []
    await assert.rejects(
      () => deployApps({ root, environment: env, skipBuild: true, only: 'alpha-app', spawn: (command, args) => commands.push(args), fetchImpl: () => assert.fail('called Cloudflare') }),
      (error) => message.test(error.message) && !error.message.includes(ring) && !error.message.includes('variable-value-4321'),
    )
    assert.deepEqual(commands, [], 'nothing was built, migrated or deployed')
  }
  const asVariable = /alpha-app's credential key ALPHA_APP_SEAL_KEY \(insulin\.credentialKey\) is also a variable of the environment.*delete the variable ALPHA_APP_SEAL_KEY/
  await refuse(environment({}, { ALPHA_APP_SEAL_KEY: 'variable-value-4321' }), asVariable)
  await refuse(environment({ ALPHA_APP_SEAL_KEY: ring }, { ALPHA_APP_SEAL_KEY: 'variable-value-4321' }), asVariable)
  await refuse(environment({ ALPHA_APP_SEAL_KEY: ring }, { ALPHA_APP_SEAL_KEY: '' }), asVariable)
  await refuse(environment({}), /alpha-app's credential key ALPHA_APP_SEAL_KEY \(insulin\.credentialKey\) is not set as a secret of the environment/)
  await refuse(environment({ ALPHA_APP_SEAL_KEY: '' }), /is not set as a secret of the environment/)
})

test("Cap Table keeps its Esign client sealed under CAPTABLE_SEAL_KEY, which reaches its Worker as a secret and is needed to deploy it", async () => {
  const captable = (await listApps()).find(({ name }) => name === 'captable')
  assert.equal(captable.credentialKey, 'CAPTABLE_SEAL_KEY')
  const ring = `v1:${Buffer.alloc(32, 3).toString('base64')}`
  assert.deepEqual(appSecretValues(captable, { APP_SECRETS_JSON: JSON.stringify({ CAPTABLE_SEAL_KEY: ring }) }), { values: { CAPTABLE_SEAL_KEY: ring }, missing: [] })
  assert.throws(() => appSecretValues(captable, {}), /captable's credential key CAPTABLE_SEAL_KEY \(insulin\.credentialKey\) is not set as a secret of the environment/)
  assert.throws(() => appSecretValues(captable, { APP_SECRETS_JSON: JSON.stringify({ CAPTABLE_SEAL_KEY: ring }), APP_VARS_JSON: JSON.stringify({ CAPTABLE_SEAL_KEY: ring }) }), /is also a variable of the environment/)
})

test('the app token is a stable HMAC of the app name under the key, as the gateway derives it', () => {
  const key = Buffer.alloc(32, 0x5a).toString('base64')
  assert.equal(appToken(key, 'captable'), appToken(key, 'captable'))
  assert.match(appToken(key, 'captable'), /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(appToken(key, 'captable'), appToken(Buffer.alloc(32, 1).toString('base64'), 'captable'))
})

test('--build-only builds every app without any deploy setting reaching the build', async () => {
  const root = await fixtureRepository()
  const commands = []
  const spawn = (command, args, options) => {
    commands.push([command, ...args])
    for (const name of ['CLOUDFLARE_API_TOKEN', 'GOOGLE_CLIENT_SECRET', 'TURNSTILE_SECRET_KEY', ...PRIVATE_SETTINGS, 'APP_SECRETS_JSON', 'APP_VARS_JSON']) {
      assert.ok(!(name in options.env), `${name} reached the build`)
    }
    assert.equal(options.env.NITRO_PRESET, 'cloudflare_module')
    return { status: 0, stdout: '', stderr: '' }
  }

  const result = await deployApps({ root, environment: settings({ ...PRIVATE, APP_SECRETS_JSON: '{"ALPHA_APP_X":"secret"}', APP_VARS_JSON: '{}' }), buildOnly: true, spawn })
  assert.deepEqual(result.built, ['alpha-app', 'beta'])
  assert.deepEqual(commands, [
    ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
    ['npm', 'run', 'build'],
    ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
    ['npm', 'run', 'build'],
  ])
  const unconfigured = await deployApps({ root, environment: {}, buildOnly: true, spawn: () => ({ status: 0 }) })
  assert.deepEqual(unconfigured.built, ['alpha-app', 'beta'])
  const selected = await deployApps({ root, environment: {}, buildOnly: true, only: 'beta', spawn })
  assert.deepEqual(selected.built, ['beta'])
})

test('argument parsing keeps mutating output restricted to dry-run', () => {
  assert.deepEqual(parseArguments(['--dry-run', '--skip-build', '--out', 'build', '--only=beta']), {
    dryRun: true,
    skipBuild: true,
    out: 'build',
    only: 'beta',
  })
  assert.throws(() => parseArguments(['--out', 'build']), /only available with --dry-run/)
  assert.deepEqual(parseArguments(['--build-only']), { buildOnly: true })
  assert.deepEqual(parseArguments(['--gateway-only', '--skip-build']), { gatewayOnly: true, skipBuild: true })
  assert.throws(() => parseArguments(['--build-only', '--skip-build']), /cannot be combined/)
  assert.throws(() => parseArguments(['--gateway-only', '--only', 'beta']), /cannot be combined/)
  assert.throws(() => parseArguments(['--gateway-only', '--build-only']), /cannot be combined/)
  assert.throws(() => parseArguments(['--unknown']), /usage:/)
  assert.deepEqual(parseArguments(['--build-engine', '--only', 'alpha', '--engine-image', 'image.tar']), { buildEngine: true, only: 'alpha', engineImage: 'image.tar' })
  assert.deepEqual(parseArguments(['--skip-build', '--only=alpha', '--engine-image=image.tar']), { skipBuild: true, only: 'alpha', engineImage: 'image.tar' })
  assert.throws(() => parseArguments(['--build-engine', '--build-only']), /--build-engine builds engines alone/)
  assert.throws(() => parseArguments(['--engine-image', 'image.tar']), /--engine-image needs --only/)
  assert.throws(() => parseArguments(['--gateway-only', '--engine-image', 'image.tar']), /--engine-image needs --only/)
})

// --- Engines (DESIGN.md §8.7), app platform variables and limit catalogs (§8.8) ------------------------------------

const DIGEST = `sha256:${'d'.repeat(64)}`
const PUSHED_DIGEST = `sha256:${'e'.repeat(64)}`

/**
 * The fixture repository plus `alpha`, an app with the synthetic engine (fixtures/engine) built: its app output, its
 * engine's bundle, and the gateway's tooling the deploy expects.
 */
async function engineRepository({ engineApi = 1, limits = [{ key: 'documents', label: 'Documents', unit: 'count', default: 500 }] } = {}) {
  const root = await fixtureRepository()
  const alpha = join(root, 'alpha')
  await cp(join(root, 'alpha-app'), alpha, { recursive: true })
  const manifest = JSON.parse(await readFile(join(alpha, 'package.json'), 'utf8'))
  manifest.insulin = { engine: 'engine/', engineApi, limits }
  await writeFile(join(alpha, 'package.json'), JSON.stringify(manifest))
  await cp(engineFixture, join(alpha, 'engine'), { recursive: true })
  await mkdir(join(alpha, 'engine', '.output', 'worker'), { recursive: true })
  await writeFile(join(alpha, 'engine', '.output', 'worker', 'index.js'), 'export default {}\n')
  const gateway = join(root, '.github', 'hosting', 'gateway')
  await mkdir(join(gateway, 'node_modules', '.bin'), { recursive: true })
  await mkdir(join(gateway, 'src'), { recursive: true })
  await mkdir(join(gateway, 'migrations'), { recursive: true })
  await writeFile(join(gateway, 'node_modules', '.bin', 'wrangler'), '')
  await writeFile(join(gateway, 'src', 'index.ts'), 'export default {}\n')
  await writeFile(join(gateway, 'migrations', '0001_init.sql'), 'CREATE TABLE fixture (id TEXT PRIMARY KEY);\n')
  return root
}

/** A stand-in for the gateway's module that turns a limit catalog into SQL (gateway scripts/limits-catalog.mjs). */
async function limitCatalogModule(root) {
  const scripts = join(root, '.github', 'hosting', 'gateway', 'scripts')
  await mkdir(scripts, { recursive: true })
  await writeFile(join(scripts, 'limits-catalog.mjs'), [
    'export function limitsCatalogSql(apps) {',
    "  return apps.map(({ name, limits }) => `-- catalog of ${name}: ${limits.map(({ key, default: value }) => `${key}=${value}`).join(', ') || 'none'}\\n`).join('')",
    '}',
    '',
  ].join('\n'))
}

/**
 * Cloudflare as the engine's deploy sees it: Workers with the variables their production version holds, R2 buckets,
 * the registry credential, the registry itself (with its token step) and public access, as cloudflareMock has it.
 */
function engineCloudflareMock({ workers = {}, buckets = [], registry = {}, domains = [] } = {}) {
  const state = { workers: structuredClone(workers), buckets: new Set(buckets), registry: new Map(Object.entries(registry)), domains: structuredClone(domains), requests: [] }
  const account = '/client/v4/accounts/dummy-account'
  return {
    state,
    fetch: async (input, init = {}) => {
      const url = new URL(input)
      const method = init.method ?? 'GET'
      const headers = new Headers(init.headers)
      state.requests.push({ url, method, headers, body: init.body })
      if (url.hostname === 'registry.cloudflare.com') {
        if (url.pathname === '/token') {
          assert.equal(headers.get('Authorization'), `Basic ${Buffer.from('v1:dummy-registry-password').toString('base64')}`)
          return Response.json({ token: 'dummy-registry-token' })
        }
        const manifest = url.pathname.match(/^\/v2\/dummy-account\/insulin-apps-alpha-engine\/manifests\/([^/]+)$/)
        assert.ok(manifest, `Unexpected registry request: ${url}`)
        if (headers.get('Authorization') !== 'Bearer dummy-registry-token') {
          return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="https://registry.cloudflare.com/token",service="registry.cloudflare.com",scope="repository:dummy-account/insulin-apps-alpha-engine:pull"' } })
        }
        const digest = state.registry.get(decodeURIComponent(manifest[1]))
        return digest ? new Response(null, { status: 200, headers: { 'Docker-Content-Digest': digest } }) : new Response(null, { status: 404 })
      }
      assert.equal(headers.get('Authorization'), 'Bearer dummy-api-token-value')
      if (method === 'GET' && url.pathname === '/client/v4/zones') {
        return response({ success: true, errors: [], result: [{ id: 'zone-id', name: 'apps.example.com' }], result_info: { total_pages: 1 } })
      }
      if (method === 'GET' && url.pathname === `${account}/workers/domains`) {
        const service = url.searchParams.get('service')
        return response({ success: true, errors: [], result: state.domains.filter((domain) => domain.service === service), result_info: { total_pages: 1 } })
      }
      if (method === 'DELETE' && url.pathname.startsWith(`${account}/workers/domains/`)) {
        // A domain marked `stuck` stays, as when a removal didn't take.
        state.domains = state.domains.filter(({ id, stuck }) => stuck || id !== decodeURIComponent(url.pathname.split('/').pop()))
        return response({ success: true, errors: [], result: null })
      }
      if (method === 'GET' && url.pathname === '/client/v4/zones/zone-id/workers/routes') return response({ success: true, errors: [], result: [], result_info: { total_pages: 1 } })
      if (/\/workers\/scripts\/insulin-apps-[a-z-]+\/subdomain$/.test(url.pathname)) {
        return response({ success: true, errors: [], result: { enabled: false, previews_enabled: false } })
      }
      const script = url.pathname.match(/\/workers\/scripts\/([^/]+)\/(deployments|versions\/([^/]+))$/)
      if (method === 'GET' && script) {
        // A Worker's variables: one version at 100%, or a list of { percentage, vars } sharing its latest deployment.
        const entry = state.workers[decodeURIComponent(script[1])]
        if (!entry) return response({ success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }], result: null }, 404)
        const versions = Array.isArray(entry) ? entry : [{ percentage: 100, vars: entry }]
        if (script[2] === 'deployments') {
          return response({ success: true, errors: [], result: { deployments: [
            { id: 'older', created_on: '2026-10-01T00:00:00Z', versions: [{ version_id: `${script[1]}-retired`, percentage: 100 }] },
            { id: 'latest', created_on: '2026-11-01T00:00:00Z', versions: versions.map(({ percentage }, index) => ({ version_id: `${script[1]}-version-${index}`, percentage })) },
          ] } })
        }
        const { vars } = versions[Number(script[3].split('-').pop())]
        return response({ success: true, errors: [], result: { id: script[3], resources: { bindings: Object.entries(vars).map(([name, text]) => ({ type: 'plain_text', name, text })) } } })
      }
      const bucket = url.pathname.match(/^\/client\/v4\/accounts\/dummy-account\/r2\/buckets(?:\/([^/]+))?$/)
      if (bucket && method === 'GET') {
        return state.buckets.has(decodeURIComponent(bucket[1])) ? response({ success: true, errors: [], result: { name: bucket[1] } }) : response({ success: false, errors: [{ code: 10006, message: 'The specified bucket does not exist.' }], result: null }, 404)
      }
      if (bucket && method === 'POST' && !bucket[1]) {
        state.buckets.add(JSON.parse(init.body).name)
        return response({ success: true, errors: [], result: {} })
      }
      if (method === 'POST' && url.pathname === `${account}/containers/registries/registry.cloudflare.com/credentials`) {
        assert.deepEqual(JSON.parse(init.body), { expiration_minutes: 240, permissions: ['push', 'pull'] }, 'a credential that outlasts a long upload')
        return response({ success: true, errors: [], result: { account_id: 'dummy-account', registry_host: 'registry.cloudflare.com', username: 'v1', password: 'dummy-registry-password' } })
      }
      assert.fail(`Unexpected Cloudflare request: ${method} ${url}`)
    },
  }
}

/**
 * Wrangler, npm and Docker for a deploy: databases, deploys that put their config's variables in production (so the
 * mock reads back what the deploy recorded) and a docker push that lands in the registry. Every call is kept.
 */
function engineSpawn(api, { databases = new Map(), onDeploy, catalogTable = true } = {}) {
  const calls = []
  const spawn = (command, args, options) => {
    calls.push({ command: basename(command), args, env: options.env })
    if (basename(command) === 'docker') {
      if (args[0] === 'push') api.state.registry.set(args[1].split(':').pop(), PUSHED_DIGEST)
      return { status: 0, stdout: '', stderr: '' }
    }
    if (args[0] === 'd1' && args[1] === 'list') {
      return { status: 0, stdout: JSON.stringify([...databases].map(([name, uuid]) => ({ name, uuid }))), stderr: '' }
    }
    if (args[0] === 'd1' && args[1] === 'create') {
      databases.set(args[2], `fixture-${args[2]}-db`)
      return { status: 0, stdout: '', stderr: '' }
    }
    if (args[0] === 'd1' && args[1] === 'execute' && args.includes('--json')) {
      return { status: 0, stdout: JSON.stringify([{ results: catalogTable ? [{ name: 'app_limit_catalog' }] : [], success: true }]), stderr: '' }
    }
    if (args[0] === 'deploy') {
      const config = JSON.parse(readFileSync(args[2], 'utf8'))
      onDeploy?.(config)
      api.state.workers[config.name] = Object.fromEntries(Object.entries(config.vars ?? {}).filter(([name]) => name.startsWith('SUGER_ENGINE')))
    }
    if (args[0] === 'secret' && args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' }
    return { status: 0, stdout: '', stderr: '' }
  }
  return { spawn, calls }
}

const deploys = (calls) => calls.filter(({ args }) => args[0] === 'deploy').map(({ args }) => basename(args[2]))

test("an app's platform variables and bindings: the gateway's URLs, the support address, the organization role and its engine", () => {
  const plain = { name: 'beta', engine: null, engineApi: null }
  const withEngine = { name: 'knowledge', engine: 'engine', engineApi: 3 }
  const config = (app, options) => buildAppConfig({ appDirectory: '/repository/app', app, databaseId: 'db', ...options })
  assert.deepEqual(config(plain).vars, { SUGER_ACCESS_MODE: 'console', SUGER_TRUST_ORG_ROLE: 'true' })
  assert.equal(config(plain).services, undefined, 'no gateway key, no engine: no binding')
  // PLT-04: the engine is bound as SUGER_ENGINE, with or without the gateway's key.
  assert.deepEqual(config(withEngine).services, [{ binding: 'SUGER_ENGINE', service: 'insulin-apps-knowledge-engine' }])
  assert.equal(config(withEngine).vars.SUGER_ENGINE_API, '3', 'the engine API it calls, for the next deploy to read back')
  const urls = gatewayUrls('https://apps.example.com')
  const full = config(withEngine, { gatewayVars: urls, supportEmail: 'help@example.com' })
  assert.deepEqual(full.vars, {
    SUGER_ACCESS_MODE: 'console',
    SUGER_INTEGRATIONS_URL: 'https://apps.example.com/__insulin/integrations',
    SUGER_MAIL_URL: 'https://apps.example.com/__insulin/mail',
    SUGER_METRICS_URL: 'https://apps.example.com/__insulin/metrics',
    SUGER_LIMITS_URL: 'https://apps.example.com/__insulin/limits',
    SUGER_MEMBERS_URL: 'https://apps.example.com/__insulin/members',
    SUGER_MEMBER_STATUS_URL: 'https://apps.example.com/__insulin/members/status',
    SUGER_MEMBER_EVENTS_URL: 'https://apps.example.com/__insulin/member-events',
    SUGER_SUPPORT_EMAIL: 'help@example.com',
    SUGER_TRUST_ORG_ROLE: 'true',
    SUGER_ENGINE_API: '3',
  })
  assert.deepEqual(full.services, [
    { binding: 'SUGER_GATEWAY', service: 'insulin-apps-gateway' },
    { binding: 'SUGER_ENGINE', service: 'insulin-apps-knowledge-engine' },
  ])
  assert.equal(readSettings({ CLOUDFLARE_API_TOKEN: 'set', CLOUDFLARE_ACCOUNT_ID: 'set', SUPPORT_EMAIL: ' help@example.com ' }, { gateway: false }).supportEmail, 'help@example.com', 'app deploys read the support address')
})

test("an app's engine, API version and limit catalog stay out of its gateway variable", async () => {
  const root = await engineRepository()
  const gateway = buildGatewayConfig({ root, apps: await listApps(root), settings: readSettings(settings()), databaseId: null })
  const alpha = gateway.vars.SITE_APP_ALPHA
  for (const field of ['engine', 'engineApi', 'limits', 'secrets']) assert.equal(field in alpha, false, field)
  assert.deepEqual(gateway.services.map(({ service }) => service), ['insulin-apps-alpha', 'insulin-apps-alpha-app', 'insulin-apps-beta'], 'the gateway never binds an engine')
})

test('PLT-04: a dry run deploys the engine before its app, with its buckets, its image by tag and no address of its own', async () => {
  const root = await engineRepository()
  const out = await tempDirectory('deploy-apps-engine-plan-')
  await deployApps({ root, out, environment: settings({ GATEWAY_SECRET_KEY: Buffer.alloc(32, 7).toString('base64') }), dryRun: true, skipBuild: true, only: 'alpha', spawn: () => assert.fail('spawned') })
  const plan = JSON.parse(await readFile(join(out, 'plan.json'), 'utf8'))
  const steps = plan.commands.map(({ command, args }) => `${basename(command)} ${args.slice(0, 2).join(' ')}`)
  const at = (step) => steps.indexOf(step)
  assert.ok(at('cloudflare-api check-engine-api-in-production insulin-apps-alpha') < at('cloudflare-api ensure-r2-bucket insulin-apps-alpha-engine-files'), 'the versions first')
  assert.ok(at('cloudflare-api ensure-r2-bucket insulin-apps-alpha-engine-backups') > 0)
  const engineDeploy = plan.commands.findIndex(({ args }) => args[0] === 'deploy' && args[2].endsWith('alpha-engine.wrangler.json'))
  const appDeploy = plan.commands.findIndex(({ args }) => args[0] === 'deploy' && args[2].endsWith('/alpha.wrangler.json'))
  assert.ok(engineDeploy > 0 && engineDeploy < appDeploy, 'the engine deploys before its app')
  assert.deepEqual(plan.commands[engineDeploy + 1].args, ['remove-and-verify-public-access', 'insulin-apps-alpha-engine'], "the engine's public access is removed right after its deploy")
  assert.ok(at('cloudflare-api check-engine-in-production insulin-apps-alpha-engine') < appDeploy, "the app goes out only once the engine in production serves it")
  assert.deepEqual(plan.commands.filter(({ command }) => command === 'docker'), [], 'no image archive: nothing to push')
  assert.ok(plan.commands.some(({ command, condition }) => command === 'fail' && /the registry lacks insulin-apps-alpha-engine:inputs-/.test(condition)))

  const engine = JSON.parse(await readFile(join(out, 'apps', 'alpha-engine.wrangler.json'), 'utf8'))
  assert.equal(engine.name, 'insulin-apps-alpha-engine')
  assert.equal(engine.main, join(root, 'alpha', 'engine', '.output', 'worker', 'index.js'))
  assert.equal(engine.no_bundle, true)
  assert.deepEqual([engine.workers_dev, engine.preview_urls], [false, false])
  assert.deepEqual(engine.r2_buckets, [
    { binding: 'FILES', bucket_name: 'insulin-apps-alpha-engine-files' },
    { binding: 'BACKUPS', bucket_name: 'insulin-apps-alpha-engine-backups' },
  ])
  // A dry run names the account by a placeholder: the account id is a private setting (SUG-11892). A deploy writes it.
  assert.equal(engine.containers[0].image, `registry.cloudflare.com/<account>/insulin-apps-alpha-engine:${engineImageTag(join(root, 'alpha', 'engine'))}`)
  assert.equal(engine.vars.SUGER_ENGINE_SERVES, '1-2')
  for (const key of ['routes', 'route', 'account_id', 'services']) assert.equal(key in engine, false, key)
  const app = JSON.parse(await readFile(join(out, 'apps', 'alpha.wrangler.json'), 'utf8'))
  assert.deepEqual(app.services, [{ binding: 'SUGER_GATEWAY', service: 'insulin-apps-gateway' }, { binding: 'SUGER_ENGINE', service: 'insulin-apps-alpha-engine' }])
  assert.equal(app.vars.SUGER_LIMITS_URL, 'https://apps.example.com/__insulin/limits')
})

test('PLT-04: an unchanged engine keeps its digest: the registry has the tag, so nothing is pushed and the deploy pins that digest', async () => {
  const root = await engineRepository()
  const tag = engineImageTag(join(root, 'alpha', 'engine'))
  const api = engineCloudflareMock({ workers: { 'insulin-apps-alpha': { SUGER_ENGINE_API: '1' } }, buckets: ['insulin-apps-alpha-engine-files'], registry: { [tag]: DIGEST } })
  const { spawn, calls } = engineSpawn(api)
  const result = await deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn, fetchImpl: api.fetch })
  temporary.push(result.outputDirectory)
  assert.deepEqual(deploys(calls), ['alpha-engine.wrangler.json', 'alpha.wrangler.json'])
  assert.equal(calls.filter(({ command }) => command === 'docker').length, 0, 'nothing pushed')
  const engine = JSON.parse(readFileSync(join(result.outputDirectory, 'apps', 'alpha-engine.wrangler.json'), 'utf8'))
  assert.equal(engine.containers[0].image, `registry.cloudflare.com/dummy-account/insulin-apps-alpha-engine@${DIGEST}`)
  assert.deepEqual([...api.state.buckets].sort(), ['insulin-apps-alpha-engine-backups', 'insulin-apps-alpha-engine-files'], 'the missing bucket was created')
  assert.ok(api.state.requests.some(({ method, url }) => method === 'POST' && url.pathname.endsWith('/r2/buckets')))
  assert.deepEqual(api.state.workers['insulin-apps-alpha-engine'], { SUGER_ENGINE_SERVES: '1-2' }, 'the deploy recorded what the engine serves')
  assert.deepEqual(api.state.workers['insulin-apps-alpha'], { SUGER_ENGINE_API: '1' })
  assert.ok(api.state.requests.some(({ url }) => url.pathname.endsWith('/workers/scripts/insulin-apps-alpha-engine/subdomain')), "the engine's public access was checked")
})

test("a changed image is pushed from the release's own build, with a credential of its own, then deployed by the digest it resolves to", async () => {
  const root = await engineRepository()
  const archive = join(await tempDirectory('deploy-apps-image-'), 'alpha-engine-image.tar')
  await writeFile(archive, 'a docker archive')
  const tag = engineImageTag(join(root, 'alpha', 'engine'))
  const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'] })
  let dockerConfig
  const { spawn, calls } = engineSpawn(api)
  const watched = (command, args, options) => {
    if (basename(command) === 'docker') {
      dockerConfig = options.env.DOCKER_CONFIG
      const auth = JSON.parse(readFileSync(join(dockerConfig, 'config.json'), 'utf8')).auths['registry.cloudflare.com'].auth
      assert.equal(Buffer.from(auth, 'base64').toString(), 'v1:dummy-registry-password')
      assert.equal(statSync(join(dockerConfig, 'config.json')).mode & 0o777, 0o600)
      assert.ok(!('CLOUDFLARE_API_TOKEN' in options.env), 'Docker never sees the API token')
    }
    return spawn(command, args, options)
  }
  const result = await deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', engineImage: archive, spawn: watched, fetchImpl: api.fetch })
  temporary.push(result.outputDirectory)
  assert.deepEqual(calls.filter(({ command }) => command === 'docker').map(({ args }) => args.join(' ')), [
    `load --input ${archive}`,
    `image inspect --format {{.Id}} insulin-apps-alpha-engine:${tag}`,
    `tag insulin-apps-alpha-engine:${tag} registry.cloudflare.com/dummy-account/insulin-apps-alpha-engine:${tag}`,
    `push registry.cloudflare.com/dummy-account/insulin-apps-alpha-engine:${tag}`,
  ])
  assert.equal(existsSync(dockerConfig), false, 'the credential is removed after the push')
  const engine = JSON.parse(readFileSync(join(result.outputDirectory, 'apps', 'alpha-engine.wrangler.json'), 'utf8'))
  assert.equal(engine.containers[0].image, `registry.cloudflare.com/dummy-account/insulin-apps-alpha-engine@${PUSHED_DIGEST}`)
  assert.deepEqual(deploys(calls), ['alpha-engine.wrangler.json', 'alpha.wrangler.json'])
  const tokenRequest = api.state.requests.find(({ url }) => url.pathname === '/token')
  assert.equal(tokenRequest.url.searchParams.get('scope'), 'repository:dummy-account/insulin-apps-alpha-engine:pull')
})

test('when the registry lacks the tag and this release built no image, the deploy stops before any Worker and asks for a deploy by hand', async () => {
  const root = await engineRepository()
  const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'] })
  const { spawn, calls } = engineSpawn(api)
  await assert.rejects(
    () => deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn, fetchImpl: api.fetch }),
    /The registry has no insulin-apps-alpha-engine:inputs-[0-9a-f]+, and this release built no image for it.*Run Actions → Deploy by hand/,
  )
  assert.deepEqual(deploys(calls), [])
})

test("versions: a deploy refuses an engine that doesn't serve the app version in production, before deploying either Worker, rollbacks included", async () => {
  // The app in production calls engine API 1; this release's engine serves only 2 (the app moved to 2 in the same release).
  const root = await engineRepository({ engineApi: 2 })
  await writeFile(join(root, 'alpha', 'engine', 'package.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(engineFixture, 'package.json'), 'utf8')), insulin: { serves: [2, 2] } }))
  const api = engineCloudflareMock({ workers: { 'insulin-apps-alpha': { SUGER_ENGINE_API: '1' } } })
  const { spawn, calls } = engineSpawn(api)
  await assert.rejects(
    () => deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn, fetchImpl: api.fetch }),
    /The new alpha engine serves engine API 2-2, but the alpha version in production calls 1\. Deploy an engine that serves both first/,
  )
  assert.deepEqual(deploys(calls), [], 'neither Worker deployed')
  assert.deepEqual(calls.filter(({ args }) => args[0] === 'd1'), [], 'and no migration applied')

  // A rollback: an older release whose engine serves 1 only, while production's app (a newer one) calls 2.
  const older = await engineRepository({ engineApi: 1 })
  await writeFile(join(older, 'alpha', 'engine', 'package.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(engineFixture, 'package.json'), 'utf8')), insulin: { serves: [1, 1] } }))
  const newer = engineCloudflareMock({ workers: { 'insulin-apps-alpha': { SUGER_ENGINE_API: '2' }, 'insulin-apps-alpha-engine': { SUGER_ENGINE_SERVES: '1-2' } } })
  const rollback = engineSpawn(newer)
  await assert.rejects(() => deployApps({ root: older, environment: settings(), skipBuild: true, only: 'alpha', spawn: rollback.spawn, fetchImpl: newer.fetch }), /serves engine API 1-1, but the alpha version in production calls 2/)
  assert.deepEqual(deploys(rollback.calls), [])

  // The pair after the engine's deploy: if the engine in production then doesn't serve the app (here its deploy didn't
  // take), the app isn't deployed.
  const stale = await engineRepository({ engineApi: 2 })
  const tag = engineImageTag(join(stale, 'alpha', 'engine'))
  const held = engineCloudflareMock({ workers: { 'insulin-apps-alpha-engine': { SUGER_ENGINE_SERVES: '1-1' } }, buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'], registry: { [tag]: DIGEST } })
  const keep = engineSpawn(held, { onDeploy: (config) => { if (config.name === 'insulin-apps-alpha-engine') config.vars = { SUGER_ENGINE_SERVES: '1-1' } } })
  await assert.rejects(() => deployApps({ root: stale, environment: settings(), skipBuild: true, only: 'alpha', spawn: keep.spawn, fetchImpl: held.fetch }),
    /The alpha engine in production serves engine API 1-1, but this alpha calls 2, so it isn't deployed/)
  assert.deepEqual(deploys(keep.calls), ['alpha-engine.wrangler.json'], 'the engine went, the app did not')
  assert.deepEqual(keep.calls.filter(({ args }) => args[0] === 'd1' && args.includes('insulin-apps-alpha')), [], "nor its database or migrations: a refused app changes nothing")

  // A first deploy: nothing in production yet, and the app version before its engine (no variable) calls none.
  const first = await engineRepository()
  const fresh = engineCloudflareMock({ workers: { 'insulin-apps-alpha': {} }, buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'], registry: { [engineImageTag(join(first, 'alpha', 'engine'))]: DIGEST } })
  const ok = engineSpawn(fresh)
  const result = await deployApps({ root: first, environment: settings(), skipBuild: true, only: 'alpha', spawn: ok.spawn, fetchImpl: fresh.fetch })
  temporary.push(result.outputDirectory)
  assert.deepEqual(deploys(ok.calls), ['alpha-engine.wrangler.json', 'alpha.wrangler.json'])
})

test("an engine that keeps any public access fails the release, and the app isn't deployed", async () => {
  const root = await engineRepository()
  const tag = engineImageTag(join(root, 'alpha', 'engine'))
  const api = engineCloudflareMock({
    buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'], registry: { [tag]: DIGEST },
    domains: [{ id: 'engine-domain', hostname: 'engine.apps.example.com', service: 'insulin-apps-alpha-engine', stuck: true }],
  })
  const { spawn, calls } = engineSpawn(api)
  await assert.rejects(() => deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn, fetchImpl: api.fetch }), /Worker insulin-apps-alpha-engine still has public access after cleanup/)
  assert.deepEqual(deploys(calls), ['alpha-engine.wrangler.json'])
})

test("the deploy checks the engine's config again and needs its bundle: it never trusts the repository's", async () => {
  const root = await engineRepository()
  const engine = join(root, 'alpha', 'engine')
  await writeFile(join(engine, 'wrangler.jsonc'), readFileSync(join(engineFixture, 'wrangler.jsonc'), 'utf8').replace('"workers_dev": false', '"routes": ["engine.example.com/*"],\n  "workers_dev": false'))
  await assert.rejects(() => deployApps({ root, environment: settings(), dryRun: true, skipBuild: true, only: 'alpha' }), /alpha's engine: wrangler\.jsonc: routes is not allowed/)
  const unbuilt = await engineRepository()
  await rm(join(unbuilt, 'alpha', 'engine', '.output'), { recursive: true })
  await assert.rejects(() => deployApps({ root: unbuilt, environment: settings(), skipBuild: true, only: 'alpha', spawn: engineSpawn(engineCloudflareMock()).spawn, fetchImpl: engineCloudflareMock().fetch }), /Missing alpha's engine build output/)
  const linked = await engineRepository()
  await symlink('/etc/hosts', join(linked, 'alpha', 'engine', '.output', 'worker', 'linked.js'))
  await assert.rejects(() => deployApps({ root: linked, environment: settings(), dryRun: true, skipBuild: true, only: 'alpha' }), /not a regular file or directory/)
  await assert.rejects(() => deployApps({ root, environment: settings(), dryRun: true, skipBuild: true, only: 'beta', engineImage: '/x.tar' }), /--engine-image needs --only and an app with an engine/)
})

test("limit catalogs: the gateway step writes those of the apps it deployed after the gateway's migrations; a deploy of apps alone once the tables exist", async () => {
  const root = await engineRepository()
  await limitCatalogModule(root)
  const key = Buffer.alloc(32, 7).toString('base64')
  const tag = engineImageTag(join(root, 'alpha', 'engine'))
  const run = async (options, mockOptions = {}, spawnOptions = {}) => {
    const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'], registry: { [tag]: DIGEST }, ...mockOptions })
    const { spawn, calls } = engineSpawn(api, spawnOptions)
    const sql = []
    const watched = (command, args, options) => {
      if (args[0] === 'd1' && args[1] === 'execute' && !args.includes('--json')) {
        // D1's query path: an import (--file) leaves the database unavailable while it runs, and imports can overlap.
        assert.ok(!args.includes('--file'), 'the catalog is written through a query, never an import')
        assert.ok(args.includes('--remote'))
        sql.push(args[args.indexOf('--command') + 1])
      }
      return spawn(command, args, options)
    }
    const result = await deployApps({ root, skipBuild: true, spawn: watched, fetchImpl: api.fetch, ...options })
    temporary.push(result.outputDirectory)
    return { calls, sql, steps: calls.map(({ args }) => args.slice(0, 2).join(' ')) }
  }

  // A full deploy: every app, then the gateway, which writes their catalogs after its migrations.
  const full = await run({ environment: settings({ GATEWAY_SECRET_KEY: key }) })
  assert.deepEqual(full.sql, ['-- catalog of alpha: documents=500\n-- catalog of alpha-app: none\n-- catalog of beta: none\n'])
  const migrate = full.calls.findIndex(({ args }) => args[0] === 'd1' && args[1] === 'migrations' && args[3] === 'insulin-apps-gateway')
  const write = full.calls.findIndex(({ args }) => args[1] === 'execute' && args.includes('--command') && !args.includes('--json'))
  assert.ok(migrate >= 0 && migrate < write, "after the gateway's migrations")
  assert.equal(full.calls[write].args[2], 'insulin-apps-gateway')

  // The gateway's own job: the apps its run deployed, from DEPLOYED_APPS, and nothing without it.
  assert.deepEqual((await run({ gatewayOnly: true, environment: settings({ DEPLOYED_APPS: '["alpha"]' }) })).sql, ['-- catalog of alpha: documents=500\n'])
  assert.deepEqual((await run({ gatewayOnly: true, environment: settings() })).sql, [], 'a held-back app keeps the catalog of the version it runs')
  await assert.rejects(() => run({ gatewayOnly: true, environment: settings({ DEPLOYED_APPS: '["delta"]' }) }), /DEPLOYED_APPS names unknown apps: delta/)

  // A deploy of the app alone, after its deploy: when the gateway's tables exist, and not before.
  const databases = new Map([['insulin-apps-gateway', 'fixture-gateway-db']])
  const alone = await run({ only: 'alpha', environment: settings() }, {}, { databases })
  assert.deepEqual(alone.sql, ['-- catalog of alpha: documents=500\n'])
  assert.ok(alone.steps.lastIndexOf('deploy --config') < alone.steps.indexOf('d1 execute'), "after the app's deploy")
  assert.deepEqual((await run({ only: 'alpha', environment: settings() }, {}, { databases, catalogTable: false })).sql, [], 'no tables yet: the gateway step writes it')
  assert.deepEqual((await run({ only: 'alpha', environment: settings() }, {}, { databases: new Map() })).sql, [], 'no gateway database yet')
  assert.deepEqual((await run({ only: 'beta', environment: settings() }, {}, { databases })).sql, ['-- catalog of beta: none\n'], 'an app without limits writes an empty catalog, so one that dropped its limits keeps none')

  // The gateway's own module (in another repository: a module is imported once a path): each app's whole catalog
  // replaced, an app without limits emptied.
  const realRoot = await engineRepository()
  await mkdir(join(realRoot, '.github', 'hosting', 'gateway', 'scripts'), { recursive: true })
  await cp(join(here, '..', 'hosting', 'gateway', 'scripts', 'limits-catalog.mjs'), join(realRoot, '.github', 'hosting', 'gateway', 'scripts', 'limits-catalog.mjs'))
  const [real] = (await run({ root: realRoot, environment: settings({ GATEWAY_SECRET_KEY: key }) })).sql
  assert.match(real, /DELETE FROM app_limit_catalog WHERE app = 'alpha' AND key NOT IN \('documents'\);/)
  assert.match(real, /INSERT INTO app_limit_catalog \(app, key, label, unit, default_value, position, updated_at\) VALUES \('alpha', 'documents', 'Documents', 'count', 500, 0, \d+\)/)
  assert.match(real, /DELETE FROM app_limit_catalog WHERE app = 'beta';/)

  // An older gateway without the module: the catalogs wait.
  await rm(join(root, '.github', 'hosting', 'gateway', 'scripts', 'limits-catalog.mjs'))
  assert.deepEqual((await run({ environment: settings({ GATEWAY_SECRET_KEY: key }) })).sql, [])
})

test('--build-only builds an engine where its app is built: its exact lockfile without scripts, then its Worker bundled by its own Wrangler', async () => {
  const root = await engineRepository()
  const engine = join(root, 'alpha', 'engine')
  const calls = []
  let bundleConfig
  const spawn = (command, args, options) => {
    calls.push([command, ...args, `@${options.cwd}`])
    for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'GATEWAY_SECRET_KEY', 'APP_SECRETS_JSON']) assert.ok(!(name in options.env), `${name} reached the build`)
    if (options.cwd === engine) assert.equal(options.env.NODE_ENV, undefined, "the engine's install keeps its development dependencies")
    if (args[0] === 'deploy') bundleConfig = JSON.parse(readFileSync(args[args.indexOf('--config') + 1], 'utf8'))
    return { status: 0, stdout: '', stderr: '' }
  }
  await deployApps({ root, environment: settings({ GATEWAY_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'), APP_SECRETS_JSON: '{}' }), buildOnly: true, only: 'alpha', spawn })
  assert.deepEqual(calls.map((call) => call.join(' ')), [
    `npm ci --ignore-scripts --no-audit --no-fund @${join(root, 'alpha')}`,
    `npm run build @${join(root, 'alpha')}`,
    `npm ci --ignore-scripts --no-audit --no-fund @${engine}`,
    `${join(engine, 'node_modules', '.bin', 'wrangler')} deploy --dry-run --outdir ${join(engine, '.output', 'worker')} --config ${calls[3][6]} @${engine}`,
  ])
  assert.deepEqual(bundleConfig, { name: 'insulin-apps-alpha-engine', main: join(engine, 'src', 'index.ts'), compatibility_date: '2026-10-13', compatibility_flags: ['nodejs_compat'] }, 'bundled without its bindings, containers or anything that deploys')
  assert.equal(existsSync(join(engine, '.output')), false, 'an earlier bundle is removed first')

  // --build-engine: the engine alone, with its own build script when it has one.
  const manifest = JSON.parse(readFileSync(join(engine, 'package.json'), 'utf8'))
  await writeFile(join(engine, 'package.json'), JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, build: 'node build.mjs' } }))
  calls.length = 0
  await deployApps({ root, environment: {}, buildEngine: true, only: 'alpha', spawn })
  assert.deepEqual(calls.map(([command, ...args]) => `${basename(command)} ${args.slice(0, 2).join(' ')}`), ['npm ci --ignore-scripts', 'npm run build', 'wrangler deploy --dry-run'])
})

test("PLT-04: the release's build job builds the image from exactly the files its tag covers, for linux/amd64, and saves it for the deploy", async () => {
  const root = await engineRepository()
  const engine = join(root, 'alpha', 'engine')
  const archive = join(await tempDirectory('deploy-apps-built-image-'), 'image.tar')
  const docker = []
  const spawn = (command, args, options) => {
    if (command === 'docker' && args[0] === 'build') {
      const context = args.at(-1)
      const files = []
      const walk = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          if (entry.isDirectory()) walk(join(directory, entry.name))
          else files.push(join(directory, entry.name).slice(context.length + 1))
        }
      }
      walk(context)
      docker.push({ args, files: files.sort() })
      assert.ok(!('CLOUDFLARE_API_TOKEN' in options.env))
    } else if (command === 'docker') docker.push({ args })
    return { status: 0, stdout: '', stderr: '' }
  }
  const result = await deployApps({ root, environment: settings(), buildEngine: true, only: 'alpha', engineImage: archive, spawn })
  const tag = engineImageTag(engine)
  assert.equal(result.image.tag, tag)
  assert.deepEqual(docker[0].args.slice(0, 7), ['build', '--platform', 'linux/amd64', '--file', join(engine, 'container', 'Dockerfile'), '--tag', `insulin-apps-alpha-engine:${tag}`])
  assert.deepEqual(docker[0].files, ['requirements.lock', 'server/main.py'], 'the context holds what the Dockerfile copies, not notes.txt or the Worker')
  assert.deepEqual(docker[1].args, ['save', '--output', archive, `insulin-apps-alpha-engine:${tag}`])
  await assert.rejects(() => deployApps({ root, environment: {}, buildEngine: true, only: 'beta', engineImage: archive, spawn }), /--engine-image needs --only and an app with an engine/)
})

test("reads what production runs: a Worker's variable in each live version of its latest deployment, or nothing for a Worker that doesn't exist", async () => {
  const api = engineCloudflareMock({
    workers: {
      'insulin-apps-alpha': { SUGER_ENGINE_API: '2' },
      'insulin-apps-beta': {},
      // A gradual deployment: two versions share the traffic, and one that no longer gets any is left out.
      'insulin-apps-gamma': [{ percentage: 60, vars: { SUGER_ENGINE_API: '1' } }, { percentage: 40, vars: {} }, { percentage: 0, vars: { SUGER_ENGINE_API: '9' } }],
    },
  })
  const read = (worker) => productionVariable({ fetchImpl: api.fetch, apiToken: 'dummy-api-token-value', accountId: 'dummy-account', worker, name: 'SUGER_ENGINE_API' })
  assert.deepEqual(await read('insulin-apps-alpha'), ['2'])
  assert.deepEqual(await read('insulin-apps-beta'), [null])
  assert.deepEqual(await read('insulin-apps-gamma'), ['1', null], 'every live version of the latest deployment, in order')
  assert.equal(await read('insulin-apps-missing'), null)
})

test('versions: every live version in production counts, not the first alone: a second one the pair can\'t serve stops the deploy before any migration', async () => {
  // Before the engine: the app runs two versions, one calling engine API 1 and one calling 2; the new engine serves
  // only 1, so the second would break.
  const root = await engineRepository({ engineApi: 1 })
  await writeFile(join(root, 'alpha', 'engine', 'package.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(engineFixture, 'package.json'), 'utf8')), insulin: { serves: [1, 1] } }))
  const split = engineCloudflareMock({
    workers: { 'insulin-apps-alpha': [{ percentage: 50, vars: { SUGER_ENGINE_API: '1' } }, { percentage: 50, vars: { SUGER_ENGINE_API: '2' } }] },
    buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'],
  })
  const before = engineSpawn(split)
  await assert.rejects(() => deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn: before.spawn, fetchImpl: split.fetch }),
    /The new alpha engine serves engine API 1-1, but the alpha version in production calls 2/)
  assert.deepEqual(before.calls.filter(({ args }) => args[0] === 'deploy' || args[0] === 'd1'), [], 'neither Worker deployed, no database touched')

  // Before the app: once the engine is out, two engine versions share the traffic, one serving 1-2 and one only 1;
  // the app calls 2, so it isn't deployed, and its migrations aren't applied.
  const app = await engineRepository({ engineApi: 2 })
  const tag = engineImageTag(join(app, 'alpha', 'engine'))
  const engines = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'], registry: { [tag]: DIGEST } })
  const { spawn, calls } = engineSpawn(engines)
  const sharing = (command, args, options) => {
    const result = spawn(command, args, options)
    if (args[0] === 'deploy' && basename(args[2]) === 'alpha-engine.wrangler.json') {
      engines.state.workers['insulin-apps-alpha-engine'] = [{ percentage: 90, vars: { SUGER_ENGINE_SERVES: '1-2' } }, { percentage: 10, vars: { SUGER_ENGINE_SERVES: '1-1' } }]
    }
    return result
  }
  await assert.rejects(() => deployApps({ root: app, environment: settings(), skipBuild: true, only: 'alpha', spawn: sharing, fetchImpl: engines.fetch }),
    /The alpha engine in production serves engine API 1-1, but this alpha calls 2, so it isn't deployed/)
  assert.deepEqual(deploys(calls), ['alpha-engine.wrangler.json'], 'the engine went, the app did not')
  assert.deepEqual(calls.filter(({ args }) => args[0] === 'd1' && args.includes('insulin-apps-alpha')), [], "nor the app's database or migrations")
})

test('the registry: a tag resolves to its digest through the token step, a missing one is null, and credentials go only to Cloudflare', async () => {
  const api = engineCloudflareMock({ registry: { 'inputs-a': DIGEST } })
  const lookup = (tag, fetchImpl = api.fetch) => registryDigest({ fetchImpl, credential: { username: 'v1', password: 'dummy-registry-password' }, accountId: 'dummy-account', repository: 'insulin-apps-alpha-engine', tag })
  assert.equal(await lookup('inputs-a'), DIGEST)
  assert.equal(await lookup('inputs-b'), null)
  const elsewhere = async (input) => {
    if (new URL(input).hostname !== 'registry.cloudflare.com') assert.fail('the credential left Cloudflare')
    return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="https://tokens.example.com/token",service="x"' } })
  }
  await assert.rejects(() => lookup('inputs-a', elsewhere), /a token from somewhere other than Cloudflare/)
  const noDigest = async () => new Response(null, { status: 200 })
  await assert.rejects(() => lookup('inputs-a', noDigest), /gave no digest/)
})

test("an engine's bucket is created only when missing and must exist after; a registry credential must come back", async () => {
  const cloudflare = (api) => ({ fetchImpl: api.fetch, apiToken: 'dummy-api-token-value', accountId: 'dummy-account' })
  const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files'] })
  assert.equal(await ensureBucket({ ...cloudflare(api), name: 'insulin-apps-alpha-engine-files' }), false, 'already there')
  assert.equal(await ensureBucket({ ...cloudflare(api), name: 'insulin-apps-alpha-engine-backups' }), true, 'created')
  assert.ok(api.state.buckets.has('insulin-apps-alpha-engine-backups'))
  // A creation Cloudflare accepts but that doesn't show: the deploy stops.
  const forgetful = async (input, init = {}) => (init.method === 'POST' ? response({ success: true, errors: [], result: {} }) : response({ success: false, errors: [], result: null }, 404))
  await assert.rejects(() => ensureBucket({ fetchImpl: forgetful, apiToken: 'dummy-api-token-value', accountId: 'dummy-account', name: 'insulin-apps-alpha-engine-files' }), /missing after its creation/)
  const credential = await registryCredential(cloudflare(engineCloudflareMock()))
  assert.deepEqual(credential, { username: 'v1', password: 'dummy-registry-password' })
  const empty = async () => response({ success: true, errors: [], result: {} })
  await assert.rejects(() => registryCredential({ fetchImpl: empty, apiToken: 'dummy-api-token-value', accountId: 'dummy-account' }), /no registry credential/)
})

test('an engine without a container has no image: nothing to build or push, and the deployed config has no containers', async () => {
  const root = await engineRepository()
  const engine = join(root, 'alpha', 'engine')
  const text = readFileSync(join(engine, 'wrangler.jsonc'), 'utf8')
  await writeFile(join(engine, 'wrangler.jsonc'), text.replace(/"containers": \[[\s\S]*?\],\n/, ''))
  const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'] })
  const { spawn, calls } = engineSpawn(api)
  const result = await deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn, fetchImpl: api.fetch })
  temporary.push(result.outputDirectory)
  assert.equal(api.state.requests.some(({ url }) => url.pathname.includes('/containers/registries/')), false, 'no registry credential asked for')
  assert.equal('containers' in JSON.parse(readFileSync(join(result.outputDirectory, 'apps', 'alpha-engine.wrangler.json'), 'utf8')), false)
  assert.deepEqual(deploys(calls), ['alpha-engine.wrangler.json', 'alpha.wrangler.json'])
  await assert.rejects(() => deployApps({ root, environment: {}, buildEngine: true, only: 'alpha', engineImage: join(root, 'image.tar'), spawn: () => ({ status: 0, stdout: '', stderr: '' }) }), /has no container image to build/)
})

test("every Wrangler command for an engine names its config: inside the app, Wrangler would follow the app's generated .wrangler/deploy/config.json", async () => {
  const root = await engineRepository()
  // What `npm run build` leaves in the app: a redirect to Nitro's config, which Wrangler follows when given no --config.
  await mkdir(join(root, 'alpha', '.wrangler', 'deploy'), { recursive: true })
  await writeFile(join(root, 'alpha', '.wrangler', 'deploy', 'config.json'), '{"configPath":"../../.output/server/wrangler.json"}')
  const engine = join(root, 'alpha', 'engine')
  const wranglerCalls = []
  const watch = (spawn) => (command, args, options) => {
    if (basename(command) === 'wrangler') wranglerCalls.push({ command, args, cwd: options.cwd })
    return spawn(command, args, options)
  }
  const named = ({ args }) => {
    const at = args.indexOf('--config')
    return at > 0 && isAbsolute(args[at + 1]) && !args[at + 1].includes(`${join('alpha', '.wrangler')}`)
  }

  // The build: the engine bundled by its own Wrangler, from inside the engine directory.
  await deployApps({ root, environment: {}, buildEngine: true, only: 'alpha', spawn: watch(() => ({ status: 0, stdout: '', stderr: '' })) })
  assert.equal(wranglerCalls.length, 1)
  assert.equal(wranglerCalls[0].cwd, engine)
  assert.ok(named(wranglerCalls[0]), wranglerCalls[0].args.join(' '))

  // The deploy: the engine's Worker, and everything else the app's job runs.
  await mkdir(join(engine, '.output', 'worker'), { recursive: true })
  await writeFile(join(engine, '.output', 'worker', 'index.js'), 'export default {}\n')
  wranglerCalls.length = 0
  const tag = engineImageTag(engine)
  const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'], registry: { [tag]: DIGEST } })
  const result = await deployApps({ root, environment: settings(), skipBuild: true, only: 'alpha', spawn: watch(engineSpawn(api).spawn), fetchImpl: api.fetch })
  temporary.push(result.outputDirectory)
  const engineDeploy = wranglerCalls.find(({ args }) => args[0] === 'deploy' && args.includes(join(result.outputDirectory, 'apps', 'alpha-engine.wrangler.json')))
  assert.ok(engineDeploy, 'the engine was deployed from the config the deploy wrote')
  for (const call of wranglerCalls) {
    // Listing and creating databases read no Worker config, and run from the repository's root, outside every app.
    if (call.args[0] === 'd1' && ['list', 'create'].includes(call.args[1])) assert.equal(call.cwd, root, call.args.join(' '))
    else assert.ok(named(call), call.args.join(' '))
  }
})

test("a deploy of the app alone writes its catalog right after its Worker, before the public-access check, which may then fail", async () => {
  const root = await engineRepository()
  await limitCatalogModule(root)
  const events = []
  const api = engineCloudflareMock({ domains: [{ id: 'beta-domain', hostname: 'beta.apps.example.com', service: 'insulin-apps-beta', stuck: true }] })
  const fetchImpl = async (input, init) => {
    if (new URL(input).pathname.endsWith('/workers/domains')) events.push('public access')
    return api.fetch(input, init)
  }
  const { spawn } = engineSpawn(api, { databases: new Map([['insulin-apps-gateway', 'fixture-gateway-db'], ['insulin-apps-beta', 'fixture-beta-db']]) })
  const watched = (command, args, options) => {
    if (args[0] === 'deploy') events.push('deploy')
    if (args[1] === 'execute' && !args.includes('--json')) events.push(`catalog: ${args[args.indexOf('--command') + 1].trim()}`)
    return spawn(command, args, options)
  }
  await assert.rejects(() => deployApps({ root, environment: settings(), skipBuild: true, only: 'beta', spawn: watched, fetchImpl }), /Worker insulin-apps-beta still has public access/)
  assert.deepEqual(events.slice(0, 3), ['deploy', 'catalog: -- catalog of beta: none', 'public access'], 'the version that now runs has its catalog')
})

test("the app's public access is removed whatever happens to its catalog, and both failures are reported", async () => {
  const root = await engineRepository()
  await limitCatalogModule(root)
  const databases = new Map([['insulin-apps-gateway', 'fixture-gateway-db'], ['insulin-apps-beta', 'fixture-beta-db']])
  const attempt = async (domains) => {
    const api = engineCloudflareMock({ domains })
    const { spawn } = engineSpawn(api, { databases })
    // The catalog's write fails, as when D1 refuses it.
    const failing = (command, args, options) => (args[1] === 'execute' && !args.includes('--json') ? { status: 1, stdout: '', stderr: 'D1 refused the query' } : spawn(command, args, options))
    const outcome = await deployApps({ root, environment: settings(), skipBuild: true, only: 'beta', spawn: failing, fetchImpl: api.fetch }).then(() => null, (error) => error)
    return { outcome, checked: api.state.requests.some(({ url }) => url.pathname.endsWith('/workers/scripts/insulin-apps-beta/subdomain')) }
  }
  const quiet = await attempt([])
  assert.ok(quiet.checked, "the Worker's public access was checked after the catalog failed")
  assert.match(quiet.outcome?.message ?? '', /wrangler d1 execute failed/, 'and the catalog failure fails the deploy')
  const exposed = await attempt([{ id: 'beta-domain', hostname: 'beta.apps.example.com', service: 'insulin-apps-beta', stuck: true }])
  assert.match(exposed.outcome?.message ?? '', /Worker insulin-apps-beta still has public access after cleanup/)
  assert.match(exposed.outcome.message, /wrangler d1 execute failed/, 'naming the catalog failure too')
})

test("a catalog the gateway's module refuses stops the deploy before any Worker or migration", async () => {
  const root = await engineRepository()
  const scripts = join(root, '.github', 'hosting', 'gateway', 'scripts')
  await mkdir(scripts, { recursive: true })
  await writeFile(join(scripts, 'limits-catalog.mjs'), [
    'export function limitsCatalogSql(apps) {',
    "  if (apps.some(({ name }) => name === 'alpha')) throw new Error('Malformed limit catalog:\\nalpha: insulin.limits[0].label must be 1 to 80 characters on one line')",
    "  return ''",
    '}',
    '',
  ].join('\n'))
  for (const options of [{ only: 'alpha', environment: settings() }, { environment: settings({ GATEWAY_SECRET_KEY: Buffer.alloc(32, 7).toString('base64') }) }, { gatewayOnly: true, environment: settings({ DEPLOYED_APPS: '["alpha"]' }) }]) {
    const api = engineCloudflareMock({ buckets: ['insulin-apps-alpha-engine-files', 'insulin-apps-alpha-engine-backups'] })
    const { spawn, calls } = engineSpawn(api, { databases: new Map([['insulin-apps-gateway', 'fixture-gateway-db']]) })
    await assert.rejects(() => deployApps({ root, skipBuild: true, spawn, fetchImpl: api.fetch, ...options }), /Malformed limit catalog/, JSON.stringify(options).slice(0, 60))
    assert.deepEqual(calls.filter(({ args }) => args[0] === 'deploy' || args[1] === 'migrations'), [], 'nothing deployed or migrated')
  }
})

test("a personal app's gateway entry says so; any other app's leaves `personal` out", () => {
  const base = { name: 'diary', title: 'Diary', summary: '', permissions: [], publicPaths: [], scheduled: '/api/tick', clientSettings: null, navigation: [], secrets: [], engine: null, engineApi: null, limits: [] }
  assert.deepEqual(siteAppEntry({ ...base, personal: true }), { name: 'diary', title: 'Diary', summary: '', scheduled: '/api/tick', personal: true })
  assert.equal('personal' in siteAppEntry({ ...base, personal: false }), false, 'false is what the gateway assumes without it')
  // T-CFG-3: agentAccess the same way, only when true, and always right after personal.
  assert.equal(JSON.stringify(siteAppEntry({ ...base, agentAccess: true, personal: true }, { source: 'https://example.com/diary' })), '{"name":"diary","title":"Diary","summary":"","scheduled":"/api/tick","personal":true,"agentAccess":true,"source":"https://example.com/diary"}')
  assert.equal('agentAccess' in siteAppEntry({ ...base, personal: true, agentAccess: false }), false, 'false is what the gateway assumes without it')
  assert.equal('agentAccess' in siteAppEntry({ ...base, personal: true, agentAccess: 'yes' }), false, 'only true reaches the gateway')
})
