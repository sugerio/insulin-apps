import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { limitsProblems } from '../hosting/gateway/scripts/limits-catalog.mjs'
import { AGENT_ACCESS_CASES, NOT_PERSONAL, refusal } from './fixtures/agent-access.mjs'
import { NAVIGATION_ICONS, NAVIGATION_SETTINGS_LIMIT, gatewayNavigation, listApps, navigationPathProblem, navigationSectionProblem, publicPathProblem, readAgentAccess, readClientSettings, readEngine, readLimits, readNavigation, readPersonal, readStorage, scheduledProblem, validateAppName } from './list-apps.mjs'

const temporary = []
after(async () => Promise.all(temporary.map((directory) => rm(directory, { recursive: true, force: true }))))

async function repository(apps) {
  const root = await mkdtemp(join(tmpdir(), 'list-apps-'))
  temporary.push(root)
  for (const [name, manifest] of Object.entries(apps)) {
    await mkdir(join(root, name, 'src'), { recursive: true })
    await writeFile(join(root, name, 'package.json'), JSON.stringify(manifest))
    await writeFile(join(root, name, 'src', 'api.ts'), 'export default {}\n')
  }
  return root
}

test('discovers top-level apps in stable order with their public metadata', async () => {
  const root = await repository({
    zebra: { description: 'Last app' },
    'alpha-app': { displayName: 'Alpha App', description: 'First app' },
  })
  await mkdir(join(root, 'not-an-app'))

  assert.deepEqual(await listApps(root), [
    { name: 'alpha-app', title: 'Alpha App', summary: 'First app', permissions: [], publicPaths: [], scheduled: null, clientSettings: null, navigation: [], secrets: [], credentialKey: null, mailSender: null, engine: null, engineApi: null, limits: [], personal: false, agentAccess: false },
    { name: 'zebra', title: 'zebra', summary: 'Last app', permissions: [], publicPaths: [], scheduled: null, clientSettings: null, navigation: [], secrets: [], credentialKey: null, mailSender: null, engine: null, engineApi: null, limits: [], personal: false, agentAccess: false },
  ])
})

test('reads whether an app is personal, which leaves out what only an organization has', async () => {
  const root = await repository({ diary: { insulin: { personal: true, scheduled: '/api/tick' } }, team: { insulin: { personal: false } } })
  const [diary, team] = await listApps(root)
  assert.equal(diary.personal, true)
  assert.equal(team.personal, false)
  assert.equal(readPersonal('diary', undefined), false)
  assert.throws(() => readPersonal('diary', 'yes'), /insulin\.personal must be true or false/)
  assert.throws(() => readPersonal('diary', 1), /insulin\.personal must be true or false/)
  const permission = { key: 'diary.read', label: 'Read', description: '', role: 'VIEWER' }
  assert.throws(() => readPersonal('diary', true, { permissions: [permission] }), /declares no insulin\.permissions/)
  assert.throws(() => readPersonal('diary', true, { clientSettings: { path: '/clients', description: null } }), /declares no insulin\.clientSettings \(a personal app's API clients are the person's own and have no app settings page\)/)
  assert.throws(() => readPersonal('diary', true, { limits: [{ key: 'a', label: 'A', unit: 'count', default: 1 }] }), /declares no insulin\.limits/)
  const refused = await repository({ diary: { insulin: { personal: true, permissions: [permission] } } })
  await assert.rejects(listApps(refused), /declares no insulin\.permissions/)
})

test('T-CFG-1: reads whether a personal app lets the person connect their own AI agents, refusing what could mean two things', async () => {
  for (const { case: name, insulin, agentAccess, refused } of AGENT_ACCESS_CASES) {
    const personal = insulin.personal === true
    const root = await repository({ diary: { insulin } })
    if (refused) {
      assert.throws(() => readAgentAccess('diary', insulin.agentAccess, { personal }), refusal('diary', refused), name)
      await assert.rejects(listApps(root), refusal('diary', refused), name)
    } else {
      assert.equal(readAgentAccess('diary', insulin.agentAccess, { personal }), agentAccess, name)
      const [diary] = await listApps(root)
      assert.equal(diary.personal, personal, name)
      assert.equal(diary.agentAccess, agentAccess, name)
    }
  }
  // Without { personal }, the app is an organization's: true is refused.
  assert.throws(() => readAgentAccess('team', true), refusal('team', NOT_PERSONAL))
  assert.equal(readAgentAccess('team', undefined), false)
})

test("reads an app's permission catalog for custom roles, and refuses a malformed one", async () => {
  const permissions = [
    { key: 'records.manage', label: 'Record changes', description: 'Change records.', role: 'EDITOR' },
    { key: 'own.view', label: 'See own', role: 'VIEWER' },
  ]
  const root = await repository({ catalogued: { insulin: { permissions } } })
  assert.deepEqual((await listApps(root))[0].permissions, [permissions[0], { ...permissions[1], description: '' }])
  for (const [bad, message] of [
    [{ key: 'Bad Key', label: 'x', role: 'EDITOR' }, /key must match/],
    [{ key: 'a', label: 'x', role: 'OWNER' }, /role must be ADMIN, EDITOR or VIEWER/],
    [{ key: 'a', label: '', role: 'VIEWER' }, /label must be/],
    ['a', /must be an object/],
  ]) {
    const broken = await repository({ broken: { insulin: { permissions: [bad] } } })
    await assert.rejects(() => listApps(broken), message)
  }
  const twice = await repository({ twice: { insulin: { permissions: [permissions[1], permissions[1]] } } })
  await assert.rejects(() => listApps(twice), /listed twice/)
})

test('accepts the full app-name boundary', () => {
  for (const name of ['a', 'ab', 'cap-table', `a${'0'.repeat(31)}`]) assert.doesNotThrow(() => validateAppName(name))
})

test('rejects malformed and reserved app directory names clearly', async () => {
  for (const name of ['A', '-app', 'app-', 'two_words', `a${'0'.repeat(32)}`]) {
    assert.throws(() => validateAppName(name), /Invalid app directory name/)
  }
  for (const name of ['auth', 'www', 'support']) assert.throws(() => validateAppName(name), /is reserved/)
  // insulin-apps-<app>-engine is an app's engine Worker: an app named knowledge-engine would collide with knowledge's.
  for (const name of ['knowledge-engine', 'a-engine']) assert.throws(() => validateAppName(name), /ends in -engine/)
  for (const name of ['engine', 'engines', 'engine-room', 'my-engines']) assert.doesNotThrow(() => validateAppName(name))

  const root = await repository({ auth: { displayName: 'Reserved' } })
  await assert.rejects(() => listApps(root), /App directory name "auth" is reserved/)
})

test('reports an invalid manifest instead of silently skipping the app', async () => {
  const root = await repository({ valid: {} })
  await writeFile(join(root, 'valid', 'package.json'), '{')
  await assert.rejects(() => listApps(root), /App "valid" has an invalid package.json/)
})

test('reads the paths an app opens to people without an account, and refuses any that reach the gateway or the whole API', async () => {
  const publicPaths = ['/sign', '/editor/', '/api/public/', '/assets/']
  const root = await repository({ signing: { insulin: { publicPaths } } })
  assert.deepEqual((await listApps(root))[0].publicPaths, publicPaths)
  for (const good of publicPaths) assert.equal(publicPathProblem(good), null, good)
  for (const bad of [
    '/', 'sign', '/api', '/api/', '/API/', '/api/__suger/x', '/__insulin/me', '/settings', '/settings/users', '/mcp', '/MCP/x',
    '/.well-known/', '/sign/../api', '/sign?x=1', '/sign#a', '/a//b', '/a\\b', '/a b', 42,
  ]) {
    assert.notEqual(publicPathProblem(bad), null, String(bad))
  }
  const broken = await repository({ broken: { insulin: { publicPaths: ['/api/'] } } })
  await assert.rejects(() => listApps(broken), /insulin\.publicPaths\[0\] must not cover every path or the whole API/)
  const many = await repository({ many: { insulin: { publicPaths: Array.from({ length: 11 }, (_, i) => `/p${i}`) } } })
  await assert.rejects(() => listApps(many), /at most 10/)
  const twice = await repository({ twice: { insulin: { publicPaths: ['/sign', '/sign'] } } })
  await assert.rejects(() => listApps(twice), /listed twice/)
})

test("reads the path an app's due work runs on, which must be under /api/ and never public or reserved", async () => {
  const root = await repository({ signing: { insulin: { publicPaths: ['/sign', '/api/public/'], scheduled: '/api/scheduled' } } })
  assert.equal((await listApps(root))[0].scheduled, '/api/scheduled')
  const publicPaths = ['/sign', '/api/public/', '/api/hooks']
  for (const good of ['/api/scheduled', '/api/jobs/due', '/api/hooksmith']) assert.equal(scheduledProblem(good, publicPaths), null, good)
  for (const bad of [
    '/api/', '/api', '/scheduled', 'api/scheduled', '/api/scheduled/', '/api/__suger/tick', '/API/__suger/tick', '/api/a/../b', '/api/a?b',
    '/api/a%2fb', '/api//a', '/api/public/tick', '/API/PUBLIC/tick', '/api/hooks', '/api/hooks/tick', '/sign', 42, null, ['/api/x'],
  ]) {
    assert.notEqual(scheduledProblem(bad, publicPaths), null, String(bad))
  }
  for (const [scheduled, message] of [
    ['/api/public/run', /insulin\.scheduled must not be one of the app's public paths or under one/],
    ['/settings/run', /insulin\.scheduled must be a path under \/api\//],
    ['/api/__suger/run', /insulin\.scheduled must not reach \/api\/__suger/],
    [['/api/a', '/api/b'], /insulin\.scheduled must be a path under \/api\//],
  ]) {
    const broken = await repository({ broken: { insulin: { publicPaths: ['/api/public/'], scheduled } } })
    await assert.rejects(() => listApps(broken), message, String(scheduled))
  }
})

test("reads the path of an app's own page of settings for each OAuth client: a signed-in page, never public or under /api/", async () => {
  const root = await repository({ signing: { insulin: { publicPaths: ['/api/public/', '/sign'], clientSettings: '/client-settings' } } })
  assert.deepEqual((await listApps(root))[0].clientSettings, { path: '/client-settings', description: null })
  assert.deepEqual(readClientSettings('signing', { path: '/client-settings', description: ' Who sees what it creates. ' }), { path: '/client-settings', description: 'Who sees what it creates.' })
  assert.equal(readClientSettings('signing', undefined), null)
  for (const [raw, message] of [
    [{ path: '/client-settings', description: '' }, /description must be 1 to 160 characters/],
    [{ path: '/client-settings', description: 'x'.repeat(161) }, /description must be 1 to 160 characters/],
    [{ path: '/client-settings', description: 'line\nbreak' }, /description must be 1 to 160 characters/],
    [{ path: '/client-settings', label: 'Settings' }, /unknown fields \(label\)/],
    [{ description: 'No path' }, /insulin\.clientSettings must be a path/],
  ]) assert.throws(() => readClientSettings('signing', raw), message, JSON.stringify(raw))
  for (const [clientSettings, message] of [
    ['/sign/clients', /insulin\.clientSettings must not be one of the app's public paths or under one/],
    ['/api/client-settings', /insulin\.clientSettings must be a page, not under \/api\//],
    ['/client-settings?tab=1', /insulin\.clientSettings must not hold a query or end with a slash/],
    ['/settings/clients', /insulin\.clientSettings must not be one of the gateway's paths/],
  ]) {
    const broken = await repository({ broken: { insulin: { publicPaths: ['/api/public/', '/sign'], clientSettings } } })
    await assert.rejects(() => listApps(broken), message, clientSettings)
  }
})

test("reads an app's secret names, which carry its own prefix", async () => {
  const root = await repository({ 'e-sign': { insulin: { secrets: ['E_SIGN_KMS_KEY_ARN', 'E_SIGN_OTP_KEY'] } } })
  assert.deepEqual((await listApps(root))[0].secrets, ['E_SIGN_KMS_KEY_ARN', 'E_SIGN_OTP_KEY'])
  for (const bad of ['KMS_KEY', 'e_sign_lower', 'E_SIGN_', 'OTHER_APP_KEY', 'E_SIGN_BAD-NAME']) {
    const broken = await repository({ 'e-sign': { insulin: { secrets: [bad] } } })
    await assert.rejects(() => listApps(broken), /insulin\.secrets\[0\] must match/, bad)
  }
})

test("never hands an app the platform's own settings, or a name in another app's namespace", async () => {
  for (const name of ['cloudflare', 'google', 'turnstile', 'github', 'site', 'suger', 'super']) {
    const reserved = await repository({ [name]: { insulin: { secrets: [`${name.toUpperCase()}_API_TOKEN`] } } })
    await assert.rejects(() => listApps(reserved), /is reserved/, name)
  }
  // An app named after a word in a platform setting can't claim that setting: ORG_REQUEST_EMAIL is the gateway's.
  const org = await repository({ org: { insulin: { secrets: ['ORG_REQUEST_EMAIL'] } } })
  await assert.rejects(() => listApps(org), /insulin\.secrets\[0\] names a setting of the platform itself/)
  // The operator console's settings are all SUPER_*: an app whose name starts with super- can't claim one either.
  const superAdmin = await repository({ 'super-admin': { insulin: { secrets: ['SUPER_ADMIN_API_TOKEN'] } } })
  await assert.rejects(() => listApps(superAdmin), /insulin\.secrets\[0\] names a setting of the platform itself/)
  const both = await repository({ esign: { insulin: { secrets: ['ESIGN_PRO_KEY'] } }, 'esign-pro': { insulin: { secrets: ['ESIGN_PRO_KEY'] } } })
  await assert.rejects(() => listApps(both), /ESIGN_PRO_KEY belongs to app "esign-pro"/)
  const percent = await repository({ app1: { insulin: { publicPaths: ['/%5f%5finsulin/'] } } })
  await assert.rejects(() => listApps(percent), /percent sign/)
})

test("reads an app's credential key: one secret name under the secrets' rules, never also one of its secrets", async () => {
  const root = await repository({ 'e-sign': { insulin: { secrets: ['E_SIGN_OTP_KEY'], credentialKey: 'E_SIGN_SEAL_KEY' } }, plain: {} })
  const [eSign, plain] = await listApps(root)
  assert.equal(eSign.credentialKey, 'E_SIGN_SEAL_KEY')
  assert.deepEqual(eSign.secrets, ['E_SIGN_OTP_KEY'])
  assert.equal(plain.credentialKey, null)
  for (const [bad, message] of [
    ['SEAL_KEY', /insulin\.credentialKey must match \^E_SIGN_/],
    ['e_sign_seal_key', /insulin\.credentialKey must match/],
    [['E_SIGN_SEAL_KEY'], /insulin\.credentialKey must match/],
    ['E_SIGN_OTP_KEY', /insulin\.credentialKey E_SIGN_OTP_KEY is also in insulin\.secrets/],
  ]) {
    const broken = await repository({ 'e-sign': { insulin: { secrets: ['E_SIGN_OTP_KEY'], credentialKey: bad } } })
    await assert.rejects(() => listApps(broken), message, String(bad))
  }
  const platform = await repository({ org: { insulin: { credentialKey: 'ORG_REQUEST_EMAIL' } } })
  await assert.rejects(() => listApps(platform), /insulin\.credentialKey names a setting of the platform itself/)
  const other = await repository({ esign: { insulin: { credentialKey: 'ESIGN_PRO_SEAL_KEY' } }, 'esign-pro': {} })
  await assert.rejects(() => listApps(other), /insulin\.credentialKey name ESIGN_PRO_SEAL_KEY belongs to app "esign-pro"/)
})

test("reads an app's mail sender: a local part of its own, 1 to 64 lowercase letters, digits or hyphens", async () => {
  const root = await repository({ captable: { insulin: { mailSender: 'captable' } }, plain: {} })
  const [captable, plain] = await listApps(root)
  assert.equal(captable.mailSender, 'captable')
  assert.equal(plain.mailSender, null)
  assert.equal((await listApps(await repository({ app1: { insulin: { mailSender: 'a'.repeat(64) } } })))[0].mailSender, 'a'.repeat(64))
  for (const bad of ['CapTable', 'a'.repeat(65), '', 'cap.table', 'cap_table', 'captable@example.test', 7]) {
    const broken = await repository({ captable: { insulin: { mailSender: bad } } })
    await assert.rejects(() => listApps(broken), /insulin\.mailSender must be 1 to 64 lowercase letters, digits or hyphens/, String(bad))
  }
  const both = await repository({ alpha: { insulin: { mailSender: 'notices' } }, beta: { insulin: { mailSender: 'notices' } } })
  await assert.rejects(() => listApps(both), /App "beta": insulin\.mailSender "notices" is already app "alpha"'s/)
})

test("reads an app's navigation manifest, filling in the defaults", async () => {
  const navigation = [
    {
      key: 'envelopes', label: ' Envelopes ', icon: 'inbox', path: '/envelopes', group: 'Signing',
      children: [{ key: 'drafts', label: 'Drafts', icon: 'file-pen', path: '/envelopes?status=draft' }],
    },
    { key: 'templates', label: 'Templates', icon: 'files', path: '/templates', role: 'EDITOR' },
    { key: 'home', label: 'Home', icon: 'home', path: '/' },
    { key: 'mine', label: 'My holdings', icon: 'chart-pie', path: '/mine', maxRole: 'VIEWER' },
  ]
  const root = await repository({ signing: { insulin: { navigation } } })
  assert.deepEqual((await listApps(root))[0].navigation, [
    {
      key: 'envelopes', label: 'Envelopes', icon: 'inbox', path: '/envelopes', group: 'Signing', role: 'VIEWER', maxRole: 'ADMIN', section: null,
      children: [{ key: 'drafts', label: 'Drafts', icon: 'file-pen', path: '/envelopes?status=draft', group: null, role: 'VIEWER', maxRole: 'ADMIN' }],
    },
    { key: 'templates', label: 'Templates', icon: 'files', path: '/templates', group: null, role: 'EDITOR', maxRole: 'ADMIN', section: null, children: [] },
    { key: 'home', label: 'Home', icon: 'home', path: '/', group: null, role: 'VIEWER', maxRole: 'ADMIN', section: null, children: [] },
    { key: 'mine', label: 'My holdings', icon: 'chart-pie', path: '/mine', group: null, role: 'VIEWER', maxRole: 'VIEWER', section: null, children: [] },
  ])
  for (const icon of ['layout-dashboard', 'home', 'table', 'layers', 'chart-pie', 'shield', 'heart', 'users', 'building', 'file-text', 'award',
    'inbox', 'files', 'file-pen', 'signature', 'send', 'clock', 'check-circle', 'archive', 'settings', 'book-open', 'plug', 'key', 'bot',
    'folder', 'list', 'calendar', 'bell', 'search']) {
    assert.ok(NAVIGATION_ICONS.includes(icon), icon)
  }
  assert.equal(new Set(NAVIGATION_ICONS).size, NAVIGATION_ICONS.length, 'each icon once')
  assert.ok(Object.isFrozen(NAVIGATION_ICONS))
})

test('refuses a malformed navigation manifest, naming the item and field that are wrong', async () => {
  const item = (extra = {}) => ({ key: 'a', label: 'A', icon: 'list', path: '/a', ...extra })
  for (const [raw, message] of [
    [{}, /insulin\.navigation must be an array of at most 12/],
    [Array.from({ length: 13 }, (_, i) => item({ key: `k${i}` })), /at most 12/],
    [['a'], /insulin\.navigation\[0\] must be an object/],
    [[item({ key: 'Bad Key' })], /\[0\]\.key must match/],
    [[item({ key: 'a_b' })], /\[0\]\.key must match/],
    [[item({ key: '' })], /\[0\]\.key must match/],
    [[item(), item()], /\[1\]\.key "a" is listed twice/],
    [[item({ maxRole: 'OWNER' })], /\[0\]\.maxRole must be VIEWER, EDITOR or ADMIN/],
    [[item({ role: 'EDITOR', maxRole: 'VIEWER' })], /\[0\]\.maxRole must not be below its role/],
    [[item({ children: [item()] })], /children\[0\]\.key "a" is listed twice/],
    [[item({ label: '' })], /\[0\]\.label must be 1-40 characters/],
    [[item({ label: '   ' })], /\[0\]\.label must be 1-40 characters/],
    [[item({ label: 'x'.repeat(41) })], /\[0\]\.label must be 1-40 characters/],
    [[item({ icon: 'rocket' })], /\[0\]\.icon must be one of/],
    [[item({ icon: 'House' })], /\[0\]\.icon must be one of/],
    [[item({ path: 'a' })], /\[0\]\.path must be a path on the app's host/],
    [[item({ path: '/settings/users' })], /\[0\]\.path must not be one of the gateway's paths \(\/settings\)/],
    [[item({ path: '/__insulin/me' })], /must not be one of the gateway's paths \(\/__insulin\)/],
    [[item({ group: '' })], /\[0\]\.group must be 1-40 characters/],
    [[item({ group: 7 })], /\[0\]\.group must be 1-40 characters/],
    [[item({ role: 'OWNER' })], /\[0\]\.role must be VIEWER, EDITOR or ADMIN/],
    [[item({ role: 'viewer' })], /\[0\]\.role must be VIEWER, EDITOR or ADMIN/],
    [[item({ children: {} })], /\[0\]\.children must be an array of at most 12/],
    [[item({ children: Array.from({ length: 13 }, (_, i) => item({ key: `c${i}` })) })], /\[0\]\.children must be an array of at most 12/],
    [[item({ children: [item({ key: 'b', children: [] })] })], /\[0\]\.children\[0\] must not have children: the navigation has two levels/],
    [[item({ children: [item({ key: 'b', path: '/mcp' })] })], /\[0\]\.children\[0\]\.path must not be one of the gateway's paths \(\/mcp\)/],
    [[item({ roles: 'EDITOR' })], /\[0\]\.roles is not a navigation field/],
  ]) {
    assert.throws(() => readNavigation('signing', raw), message, JSON.stringify(raw).slice(0, 80))
  }
  assert.deepEqual(readNavigation('signing', undefined), [])
  assert.deepEqual(readNavigation('signing', []), [])
  const full = Array.from({ length: 12 }, (_, i) => item({ key: `k${i}`, children: Array.from({ length: 12 }, (_, j) => item({ key: `k${i}-${j}` })) }))
  assert.equal(readNavigation('signing', full).length, 12, '12 items of 12 children each')
  const broken = await repository({ broken: { insulin: { navigation: [item({ path: '/.well-known/x' })] } } })
  await assert.rejects(() => listApps(broken), /App "broken": insulin\.navigation\[0\]\.path must not be one of the gateway's paths/)
})

test("a navigation path stays on the app's host and off the gateway's paths", () => {
  for (const good of ['/', '/envelopes', '/envelopes/', '/envelopes?status=draft', '/a/b-c_d.e', '/search?q=a%20b&x=/settings', '/settingsx', '/mcpx', '/api/stakeholders']) {
    assert.equal(navigationPathProblem(good), null, good)
  }
  for (const bad of [
    '', 'envelopes', '//evil.example', '/\\evil.example', 'https://evil.example/', '/a b', '/a\tb', '/a#b', '/a\u0000', `/${'a'.repeat(200)}`,
    '/a//b', '/a/../b', '/./a', '/%2e%2e/a', '/a%2fb', '/settings', '/settings/', '/Settings/users', '/settings/anything', '/__insulin',
    '/__INSULIN/bar.js', '/mcp', '/mcp/', '/.well-known/oauth-protected-resource', '/api/__suger/x', 42, null, ['/a'],
  ]) {
    assert.notEqual(navigationPathProblem(bad), null, String(bad))
  }
})

test("reads an app's own settings items (section \"settings\"), which Settings' level 2 lists first instead of level 1", async () => {
  const navigation = [
    { key: 'returns', label: 'Returns', icon: 'file-text', path: '/returns' },
    { key: 'sharing', label: 'Sharing', icon: 'send', path: '/sharing', section: 'settings' },
    { key: 'branding', label: 'Branding', icon: 'signature', path: '/branding?tab=logo', section: 'settings', role: 'ADMIN' },
  ]
  const root = await repository({ diary: { insulin: { personal: true, navigation } } })
  assert.deepEqual((await listApps(root))[0].navigation, [
    { key: 'returns', label: 'Returns', icon: 'file-text', path: '/returns', group: null, role: 'VIEWER', maxRole: 'ADMIN', section: null, children: [] },
    { key: 'sharing', label: 'Sharing', icon: 'send', path: '/sharing', group: null, role: 'VIEWER', maxRole: 'ADMIN', section: 'settings', children: [] },
    { key: 'branding', label: 'Branding', icon: 'signature', path: '/branding?tab=logo', group: null, role: 'ADMIN', maxRole: 'ADMIN', section: 'settings', children: [] },
  ])
  // The gateway gets them in its SITE_APP_<APP> variable with level 1, marked; an item without a section says nothing.
  assert.deepEqual(gatewayNavigation(readNavigation('diary', navigation)), [
    { key: 'returns', label: 'Returns', icon: 'file-text', path: '/returns' },
    { key: 'sharing', label: 'Sharing', icon: 'send', path: '/sharing', section: 'settings' },
    { key: 'branding', label: 'Branding', icon: 'signature', path: '/branding?tab=logo', role: 'ADMIN', section: 'settings' },
  ])
  assert.equal(NAVIGATION_SETTINGS_LIMIT, 4)
  const settings = (count) => Array.from({ length: count }, (_, i) => ({ key: `s${i}`, label: `S${i}`, icon: 'settings', path: `/s${i}`, section: 'settings' }))
  assert.equal(readNavigation('diary', [...settings(4), { key: 'a', label: 'A', icon: 'list', path: '/a' }]).length, 5, 'four, with other items')
})

test('refuses a malformed settings item with one reason, the same as the gateway gives', async () => {
  const item = (extra = {}) => ({ key: 'sharing', label: 'Sharing', icon: 'send', path: '/sharing', section: 'settings', ...extra })
  const settings = (count) => Array.from({ length: count }, (_, i) => item({ key: `s${i}`, path: `/s${i}` }))
  for (const [raw, message] of [
    [settings(5), /insulin\.navigation must have at most 4 settings items \(section "settings"\)/],
    [[item({ children: [{ key: 'b', label: 'B', icon: 'list', path: '/b' }] })], /insulin\.navigation\[0\] must not have children: a settings item is drawn in level 2/],
    [[item({ group: 'Taxi' })], /insulin\.navigation\[0\] must not have a group: a settings item is drawn in level 2/],
    [[item({ section: 'account' })], /insulin\.navigation\[0\] must have section "settings" or none/],
    [[item({ section: true })], /insulin\.navigation\[0\] must have section "settings" or none/],
    [[item({ section: 'Settings' })], /insulin\.navigation\[0\] must have section "settings" or none/],
    [[{ key: 'a', label: 'A', icon: 'list', path: '/a', children: [item()] }], /insulin\.navigation\[0\]\.children\[0\] must not have a section: only a level-1 item can be a settings item/],
    // Every path rule still holds, so a settings item never takes one of the gateway's /settings/* pages.
    [[item({ path: '/settings/sharing' })], /insulin\.navigation\[0\]\.path must not be one of the gateway's paths \(\/settings\)/],
    [[item({ path: '/settings' })], /insulin\.navigation\[0\]\.path must not be one of the gateway's paths \(\/settings\)/],
    [[item({ path: '/sharing#people' })], /insulin\.navigation\[0\]\.path must not hold a backslash, whitespace, a control character or a fragment/],
    [[item({ key: 'returns' }), item({ key: 'returns', path: '/b' })], /insulin\.navigation\[1\]\.key "returns" is listed twice/],
    // The fields first, then the section, as the gateway checks them: the first problem is the one named.
    [[item({ path: '/settings/x', children: [{ key: 'b', label: 'B', icon: 'list', path: '/b' }] })], /insulin\.navigation\[0\]\.path must not be one of the gateway's paths/],
    [[{ key: 'a', label: 'A', icon: 'list', path: '/a', children: [item({ path: '/mcp' })] }], /insulin\.navigation\[0\]\.children\[0\]\.path must not be one of the gateway's paths \(\/mcp\)/],
  ]) {
    assert.throws(() => readNavigation('diary', raw), message, JSON.stringify(raw).slice(0, 80))
  }
  const broken = await repository({ broken: { insulin: { navigation: settings(5) } } })
  await assert.rejects(() => listApps(broken), /App "broken": insulin\.navigation must have at most 4 settings items/)

  // The rule itself, which the gateway's config.ts repeats word for word (its unit tests compare the two).
  assert.equal(navigationSectionProblem(item(), 1), null)
  assert.equal(navigationSectionProblem({ key: 'a' }, 1), null, 'no section: an ordinary item')
  assert.equal(navigationSectionProblem(item({ children: [], group: null }), 1), null, "list-apps.mjs's own output: no children, no group")
  assert.equal(navigationSectionProblem(item({ children: [{ key: 'b' }] }), 1), 'must not have children: a settings item is drawn in level 2')
  assert.equal(navigationSectionProblem(item({ group: 'Taxi' }), 1), 'must not have a group: a settings item is drawn in level 2')
  assert.equal(navigationSectionProblem(item({ section: 'account' }), 1), 'must have section "settings" or none')
  assert.equal(navigationSectionProblem(item(), 2), 'must not have a section: only a level-1 item can be a settings item')
})

test("reads an app's engine: a directory inside the app and the engine API version it calls", async () => {
  const root = await repository({ knowledge: { insulin: { engine: 'engine/', engineApi: 1 } }, plain: {} })
  const [knowledge, plain] = await listApps(root)
  assert.deepEqual([knowledge.engine, knowledge.engineApi], ['engine', 1])
  assert.deepEqual([plain.engine, plain.engineApi], [null, null])
  assert.deepEqual(readEngine('knowledge', 'workers/engine', 3), { engine: 'workers/engine', engineApi: 3 })
  for (const [engine, engineApi, message] of [
    ['engine/', undefined, /insulin\.engineApi must be a positive integer/],
    ['engine/', 0, /engineApi must be a positive integer/],
    ['engine/', 1.5, /engineApi must be a positive integer/],
    ['engine/', '1', /engineApi must be a positive integer/],
    [undefined, 1, /insulin\.engineApi needs insulin\.engine/],
    ['', 1, /insulin\.engine must be a directory inside the app/],
    ['/engine', 1, /must be a directory inside the app/],
    ['../engine', 1, /must be a directory inside the app/],
    ['engine/../src', 1, /must be a directory inside the app/],
    ['./engine', 1, /must be a directory inside the app/],
    ['engine//x', 1, /must be a directory inside the app/],
    ['Engine', 1, /must be a directory inside the app/],
    ['eng ine', 1, /must be a directory inside the app/],
    ['engine\\x', 1, /must be a directory inside the app/],
    [['engine'], 1, /must be a directory inside the app/],
    ['src/engine', 1, /must not be in the app's src\//],
    ['public', 1, /must not be in the app's public\//],
    ['node_modules/engine', 1, /must not be in the app's node_modules\//],
  ]) {
    assert.throws(() => readEngine('knowledge', engine, engineApi), message, `${JSON.stringify(engine)} ${engineApi}`)
  }
  const broken = await repository({ broken: { insulin: { engine: '../elsewhere', engineApi: 1 } } })
  await assert.rejects(() => listApps(broken), /App "broken": insulin\.engine must be a directory inside the app/)
})

test("reads an app's limit catalog, which the deploy writes to the gateway's D1, and refuses a malformed one", async () => {
  const limits = [
    { key: 'collections', label: ' Collections ', unit: 'count', default: 20 },
    { key: 'storage_bytes', label: 'Storage', unit: 'bytes', default: 2147483648 },
    { key: 'awake_hours_month', label: 'Awake hours a month', unit: 'hours', default: 100 },
    { key: 'backup_days', label: 'Backups kept', unit: 'days', default: 0 },
  ]
  const root = await repository({ knowledge: { insulin: { limits } } })
  assert.deepEqual((await listApps(root))[0].limits, [{ ...limits[0], label: 'Collections' }, ...limits.slice(1)])
  const limit = (extra = {}) => ({ key: 'a', label: 'A', unit: 'count', default: 1, ...extra })
  for (const [raw, message] of [
    [{}, /insulin\.limits must be a list/],
    [Array.from({ length: 21 }, (_, i) => limit({ key: `k${i}` })), /insulin\.limits has 21 entries, at most 20/],
    [['a'], /insulin\.limits\[0\] must be an object/],
    [[limit({ key: 'Bad' })], /\[0\]\.key must match/],
    [[limit({ key: '1a' })], /\[0\]\.key must match/],
    [[limit({ key: 'a-b' })], /\[0\]\.key must match/],
    [[limit({ key: `a${'b'.repeat(40)}` })], /\[0\]\.key must match/],
    [[limit(), limit()], /\[1\]\.key a is listed twice/],
    [[limit({ label: '' })], /\[0\]\.label must be 1 to 80 characters on one line/],
    [[limit({ label: 'x'.repeat(81) })], /\[0\]\.label must be 1 to 80 characters on one line/],
    [[limit({ label: 'Two\nlines' })], /\[0\]\.label must be 1 to 80 characters on one line/],
    [[limit({ unit: 'minutes' })], /\[0\]\.unit must be one of count, bytes, hours, days/],
    [[limit({ unit: undefined })], /\[0\]\.unit must be one of/],
    [[limit({ default: -1 })], /\[0\]\.default must be a whole number from 0/],
    [[limit({ default: 1.5 })], /\[0\]\.default must be a whole number/],
    [[limit({ default: '5' })], /\[0\]\.default must be a whole number/],
    [[limit({ default: null })], /\[0\]\.default must be a whole number/],
    [[limit({ default: 10 ** 15 + 1 })], /\[0\]\.default must be a whole number/],
    [[limit({ description: 'more' })], /\[0\] has unknown fields: description/],
  ]) {
    assert.throws(() => readLimits('knowledge', raw), message, JSON.stringify(raw).slice(0, 80))
  }
  assert.deepEqual(readLimits('knowledge', undefined), [])
  assert.equal(readLimits('knowledge', Array.from({ length: 20 }, (_, i) => limit({ key: `k${i}` }))).length, 20)
  const broken = await repository({ broken: { insulin: { limits: [limit({ unit: 'weeks' })] } } })
  await assert.rejects(() => listApps(broken), /App "broken": insulin\.limits\[0\]\.unit must be one of/)
})

test("--engine names an app's engine directory for the workflows, reading only that app", () => {
  const run = (...args) => spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'list-apps.mjs'), ...args], { encoding: 'utf8' })
  assert.equal(run('--engine', 'captable').stdout, '\n', 'no engine: an empty line')
  assert.equal(run('--engine', 'knowledge').stdout, 'knowledge/engine\n')
  for (const [args, message] of [[['--engine', '../captable'], /Invalid app directory name/], [['--engine', 'missing'], /has no readable package\.json/], [['--engine'], /usage:/]]) {
    const result = run(...args)
    assert.equal(result.status, 1, args.join(' '))
    assert.match(result.stderr, message)
  }
})

test("one rule for a limit catalog: list-apps.mjs refuses exactly what the gateway's limits-catalog.mjs refuses, naming the same problems", () => {
  const limit = (extra = {}) => ({ key: 'a', label: 'A', unit: 'count', default: 1, ...extra })
  const cases = [
    [limit()], [limit({ label: 'Line\nbreak' })], [limit({ label: 'Tab\there' })], [limit({ label: 'Delete\u007f' })],
    [limit({ label: ` ${'x'.repeat(80)}` })], [limit({ label: 'x'.repeat(80) })], [limit({ label: 'x'.repeat(81) })], [limit({ label: '   ' })],
    [limit({ label: 7 })], [limit({ key: 'Bad' })], [limit({ key: `a${'b'.repeat(40)}` })], [limit({ unit: 'weeks' })], [limit({ default: -1 })],
    [limit({ default: 1.5 })], [limit({ default: 10 ** 15 })], [limit({ default: 10 ** 15 + 1 })], [limit({ description: 'more' })],
    [limit(), limit()], {}, 'a list', [null], [[]], Array.from({ length: 20 }, (_, i) => limit({ key: `k${i}` })),
    Array.from({ length: 21 }, (_, i) => limit({ key: `k${i}` })),
  ]
  for (const raw of cases) {
    const gateway = limitsProblems('knowledge', raw)
    let refused = null
    try {
      readLimits('knowledge', raw)
    } catch (error) {
      refused = error.message
    }
    assert.equal(Boolean(refused), gateway.length > 0, `${JSON.stringify(raw).slice(0, 60)}: ${refused ?? 'accepted'} / ${gateway.join('; ') || 'accepted'}`)
    for (const problem of gateway) assert.ok(refused.includes(problem.replace(/^knowledge: /, '')), `${refused} names ${problem}`)
  }
})

test("an app's storage allowance: the AppBuilder's 2,000 files and 10 MiB unless insulin.storage allows more, up to 3,000 and 40 MiB", () => {
  assert.deepEqual(readStorage('taxi', undefined), { maxFiles: 2000, maxMiB: 10 })
  assert.deepEqual(readStorage('taxi', { maxFiles: 3000, maxMiB: 40 }), { maxFiles: 3000, maxMiB: 40 })
  assert.deepEqual(readStorage('taxi', { maxFiles: 3000, maxMiB: 25 }), { maxFiles: 3000, maxMiB: 25 })
  assert.deepEqual(readStorage('taxi', { maxMiB: 12 }), { maxFiles: 2000, maxMiB: 12 })
  assert.deepEqual(readStorage('taxi', {}), { maxFiles: 2000, maxMiB: 10 })
  // The message's example is the ceiling itself, so the two can't drift apart.
  assert.throws(() => readStorage('taxi', null), { message: 'App "taxi": insulin.storage must be an object such as { "maxFiles": 3000, "maxMiB": 40 }' })
  for (const [raw, message] of [
    [null, /insulin\.storage must be an object/],
    [[], /insulin\.storage must be an object/],
    ['25 MiB', /insulin\.storage must be an object/],
    [{ maxMiB: 41 }, /insulin\.storage\.maxMiB must be a whole number from 10 to 40/],
    [{ maxMiB: 9 }, /insulin\.storage\.maxMiB must be a whole number from 10 to 40/],
    [{ maxMiB: 12.5 }, /insulin\.storage\.maxMiB must be a whole number/],
    [{ maxMiB: '25' }, /insulin\.storage\.maxMiB must be a whole number/],
    [{ maxFiles: 3001 }, /insulin\.storage\.maxFiles must be a whole number from 2000 to 3000/],
    [{ maxFiles: 1999 }, /insulin\.storage\.maxFiles must be a whole number from 2000 to 3000/],
    [{ maxFileBytes: 2097152 }, /insulin\.storage has unknown fields \(maxFileBytes\): maxFiles and maxMiB only/],
  ]) {
    assert.throws(() => readStorage('taxi', raw), message, JSON.stringify(raw))
  }
})

test('listApps refuses a malformed insulin.storage, as the app check does, so a release can\'t carry one', async () => {
  const broken = await repository({ broken: { insulin: { storage: { maxMiB: 41 } } } })
  await assert.rejects(() => listApps(broken), /App "broken": insulin\.storage\.maxMiB must be a whole number from 10 to 40/)
  const fine = await repository({ fine: { insulin: { storage: { maxFiles: 3000, maxMiB: 40 } } } })
  assert.deepEqual((await listApps(fine)).map((app) => app.name), ['fine'])
})
