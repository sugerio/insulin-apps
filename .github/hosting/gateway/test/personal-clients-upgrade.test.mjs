// Upgrading to API access for personal apps (migration 0016, DESIGN.md §2.6, §5.3.2, §9), from a database the release
// before (6a63bf6a, G2) migrated to 0015 and used: every existing row stays as it was, the previous release's statements
// keep working on the new schema while this one deploys (and after a revert), a credential change or an operator's
// Disable drops a person's API client secrets and tokens (alongside 0010's and 0015's triggers), the constraints refuse
// what the contract rules out, and no published migration changed. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { startGateway } from './helpers/harness.mjs'
import { gatewayDir } from './helpers/bundle.mjs'
import { setUserStatus } from '../src/super/db.ts'
import {
  findAccessToken, insertServiceAccount, issueServiceToken, revokePreviousSecret, rotateServiceAccount,
} from '../src/db/oauth.ts'
import { changePassword, deleteAccount } from '../src/db/users.ts'
import { findPersonalAccessToken, issuePersonalTokens, prunePersonalStatements } from '../src/db/personal.ts'

const NOW = Date.now()
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const hash = (text) => createHash('sha256').update(text).digest('hex')
const OPERATOR = { id: 'operator-1', email: 'operator@example.test', name: 'Opal Operator' }

// The previous release's cleanup (6a63bf6a src/db/oauth.ts pruneOAuthStatements), the one statement list this release
// extends. The other statements below are called from src/db: this release doesn't change them (the diff shows it), so
// they are the previous release's own.
const PREVIOUS_PRUNE = [
  'DELETE FROM oauth_requests WHERE id_hash IN (SELECT id_hash FROM oauth_requests WHERE expires_at <= ?1 LIMIT ?2)',
  'DELETE FROM oauth_codes WHERE code_hash IN (SELECT code_hash FROM oauth_codes WHERE expires_at <= ?1 LIMIT ?2)',
  'DELETE FROM oauth_tokens WHERE token_hash IN (SELECT token_hash FROM oauth_tokens WHERE expires_at <= ?1 LIMIT ?2)',
  'DELETE FROM oauth_grants WHERE id IN (SELECT id FROM oauth_grants WHERE expires_at <= ?1 LIMIT ?2)',
  `DELETE FROM oauth_clients WHERE id IN (SELECT c.id FROM oauth_clients c WHERE c.created_at <= ?1
         AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM oauth_requests r WHERE r.client_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM personal_grants p WHERE p.client_id = c.id) LIMIT ?2)`,
]

// The published migrations as main had them at 6a63bf6a: SHA-256 of each file. Migrations only roll forward.
const PUBLISHED = {
  '0001_init.sql': 'eb274da66bd2b81527264b412b670ca4c43672d68baf4f0257bed2a7e226b6ea',
  '0002_credential_version.sql': '91fffd1ed8b8636afa8ae6d06d5efe0af5ddf8013a44b0b48438fa69e80943b5',
  '0003_roles.sql': '3aae49f28cc7129d2898696b2e2b828343fb4bc407a244da724f48e04e21255c',
  '0004_oauth.sql': 'cc9888a27d8dcffca41042204743eaf9305f98956ec85ac9d2059610d38e2a55',
  '0005_mfa.sql': 'b374a35e4f6befd4aa217a3aba84c9fbcdbbd7a42ae5f9cb6fb7ddad51a2d111',
  '0006_sso.sql': 'b567d730db03dfe56d9a9a82952f23333b1da63993620121f1b86f8ddddbe632',
  '0007_org_limits.sql': '3f45af1c424c196e833d4cae049af6b96c0ea3bab5c03ffa2f2d30c3db750d7b',
  '0008_api_clients.sql': '0a247221753b83cfd2777078a99e0493959f62460e85cad1ae38c54935375bdb',
  '0009_owner_domains.sql': '5eb0049fd1fc51064640335a5eea39d24aedc77feacdac88b139a58b69cfdd9e',
  '0010_oauth_client_revocation.sql': '1e24318beae485c5b80b921c314a021f24cf3f654464208f1997b45e3a745c79',
  '0011_operator_console.sql': '00c5bf9f87ae2d126c7550a499cc4e519f22cede0a3839c115c4162cc1420ad9',
  '0012_limits_and_members.sql': '0bb24de1fa77a8ebbf064a859e3c988d03ce54ecf75e16dbd01456bfdfa4dc2b',
  '0013_sso_providers.sql': '2a9148d1be76db7a43dd05ca716456ad10b1cd2f4ec1f08029dbe3dccf3ad3be',
  '0014_email_key.sql': 'd7ca53431f88b57e01527410e9794b9686771e2fff6e2887f3a2494e48027f8c',
  '0015_personal_agents.sql': '69a554f764fe814cb36f8412c188140ac86622b3e28a3012023c852f245c1920',
}

const ids = { ada: randomUUID(), bo: randomUUID(), org: randomUUID(), account: randomUUID(), grant: randomUUID(), personal: randomUUID() }
const SEEDED = { client: 'mcp_seededUpgrade000000000', session: hash('session-ada'), current: 'ia_sk_current', previous: 'ia_sk_previous' }
const TABLES = ['users', 'orgs', 'memberships', 'sessions', 'service_accounts', 'oauth_clients', 'oauth_grants', 'oauth_tokens', 'personal_grants', 'personal_grant_tokens']
let before0016

async function dump(db) {
  const tables = {}
  for (const table of TABLES) tables[table] = (await db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results
  return tables
}

/** What a database of the release before 0016 held, in 0015's schema. */
async function seed(db) {
  const run = (sql, ...params) => db.prepare(sql).bind(...params).run()
  for (const [id, email, name] of [[ids.ada, 'ada.clients@example.test', 'Ada Example'], [ids.bo, 'bo.clients@example.test', 'Bo Example']]) {
    await run(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
      VALUES (?1, ?2, ?2, ?3, 'v1$synthetic-hash', ?4, ?4, ?4)`, id, email, name, NOW - DAY)
  }
  await run('INSERT INTO orgs (id, name, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)', ids.org, 'Clients Upgrade Org', ids.ada, NOW - DAY)
  await run("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'OWNER', ?3, ?3)", ids.org, ids.ada, NOW - DAY)
  await run('INSERT INTO sessions (id_hash, user_id, credential_version, created_at, last_seen_at, expires_at, authenticated_at) VALUES (?1, ?2, 0, ?3, ?3, ?4, ?3)',
    SEEDED.session, ids.ada, NOW - 60_000, NOW + DAY)
  // A service account with a current and a previous secret, and a token of each.
  await run(`INSERT INTO service_accounts (id, org_id, app, name, role, client_id, secret_hash, previous_secret_hash, previous_secret_expires_at, secret_rotated_at, created_by, created_at, updated_at)
    VALUES (?1, ?2, 'captable', 'Seeded Program', 'VIEWER', 'ia_sa_seededUpgrade0000000', ?3, ?4, ?5, ?6, ?7, ?6, ?6)`,
  ids.account, ids.org, hash(SEEDED.current), hash(SEEDED.previous), NOW + DAY, NOW - HOUR, ids.ada)
  for (const [token, secret] of [['seeded-current', SEEDED.current], ['seeded-previous', SEEDED.previous]]) {
    await run(`INSERT INTO oauth_tokens (token_hash, kind, grant_id, service_account_id, client_secret_hash, created_at, expires_at)
      VALUES (?1, 'access', NULL, ?2, ?3, ?4, ?5)`, hash(token), ids.account, hash(secret), NOW, NOW + HOUR)
  }
  // An MCP client with an organization's grant and a person's own grant (G2), with tokens.
  await run('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)', SEEDED.client, 'Seeded Agent', '["http://127.0.0.1:33418/callback"]', NOW - DAY)
  await run('INSERT INTO oauth_grants (id, client_id, user_id, org_id, app, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, \'captable\', ?5, ?6)',
    ids.grant, SEEDED.client, ids.ada, ids.org, NOW, NOW + 30 * DAY)
  await run("INSERT INTO oauth_tokens (token_hash, kind, grant_id, service_account_id, created_at, expires_at) VALUES (?1, 'access', ?2, NULL, ?3, ?4)", hash('seeded-grant-access'), ids.grant, NOW, NOW + HOUR)
  await run(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'journal', 'VIEWER', 0, ?4, ?5)`, ids.personal, SEEDED.client, ids.bo, NOW, NOW + 30 * DAY)
  await run("INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?1, ?2, 'access', ?3, ?4)", hash('seeded-personal-access'), ids.personal, NOW, NOW + HOUR)
  before0016 = await dump(db)
}

let h
before(async () => { h = await startGateway({ upgrade: { before: '0016_personal_clients.sql', seed } }) })
after(async () => { await h?.close() })

const count = async (query, ...params) => (await h.sql(query, ...params))[0].n

async function newUser() {
  const id = randomUUID()
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
    VALUES (?1, ?2, ?2, 'Pia Example', 'v1$synthetic-hash', ?3, ?3, ?3)`, id, `${id}@example.test`, NOW)
  return id
}

/** A person's API client for `app`, with a current and a previous secret and a token of each. */
async function clientRows(userId, app = 'journal') {
  const id = randomUUID()
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', userId)
  await h.sql(`INSERT INTO personal_clients (id, user_id, app, name, access, client_id, secret_hash, previous_secret_hash, previous_secret_expires_at, credential_version, created_at, rotated_at)
    VALUES (?1, ?2, ?3, 'Upgrade Program', 'VIEWER', ?4, ?5, ?6, ?7, ?8, ?9, ?9)`, id, userId, app, `ia_psa_${id.replaceAll('-', '').slice(0, 22)}`, hash(`${id}-current`), hash(`${id}-previous`), NOW + DAY, version, NOW)
  for (const secret of ['current', 'previous']) {
    await h.sql("INSERT INTO personal_client_tokens (token_hash, personal_client_id, kind, client_secret_hash, created_at, expires_at) VALUES (?1, ?2, 'access', ?3, ?4, ?5)",
      hash(`${id}-token-${secret}`), id, hash(`${id}-${secret}`), NOW, NOW + HOUR)
  }
  return id
}

async function clientState(id) {
  const [row] = await h.sql('SELECT secret_hash, previous_secret_hash, previous_secret_expires_at, needs_secret FROM personal_clients WHERE id = ?1', id)
  return { ...row, tokens: await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', id) }
}

const DROPPED = { secret_hash: null, previous_secret_hash: null, previous_secret_expires_at: null, needs_secret: 1, tokens: 0 }

test('T-MIG3-1: after 0016, every seeded row is as it was', async () => {
  assert.deepEqual(await dump(h.db), before0016)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients'), 0)
})

test("T-MIG3-2: the previous release's statements run against the new schema and do what they did", async () => {
  const db = h.db
  const person = await newUser()
  const other = await newUser()
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'ADMIN', ?3, ?3)", ids.org, person, NOW)
  // Service accounts: create, a token, rotate, revoke the previous secret, find a token.
  const account = randomUUID()
  assert.equal(await insertServiceAccount(db, { id: account, orgId: ids.org, app: 'captable', name: 'Window Program', grant: { role: 'VIEWER', customRoleId: null }, clientId: 'ia_sa_windowProgram0000000', secretHash: hash('window-1'), actorId: person, now: NOW }), true)
  assert.equal(await issueServiceToken(db, { hash: hash('window-token-1'), serviceAccountId: account, secretHash: hash('window-1'), now: NOW, expiresAt: NOW + HOUR }), true)
  assert.equal(await rotateServiceAccount(db, { id: account, orgId: ids.org, app: 'captable', secretHash: hash('window-2'), previousExpiresAt: NOW + DAY, actorId: person, now: NOW }), true)
  assert.equal(await issueServiceToken(db, { hash: hash('window-token-2'), serviceAccountId: account, secretHash: hash('window-1'), now: NOW, expiresAt: NOW + HOUR }), true, 'the previous secret within its 24 hours')
  assert.equal(await revokePreviousSecret(db, { id: account, orgId: ids.org, app: 'captable', actorId: person, now: NOW }), true)
  assert.equal(await findAccessToken(db, hash('window-token-1'), NOW), null, 'the previous secret\'s tokens went')
  assert.ok(await findAccessToken(db, hash('seeded-current'), NOW), 'the seeded token still resolves')
  // G2's personal statements.
  const grant = randomUUID()
  await h.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'journal', 'EDITOR', 0, ?4, ?5)`, grant, SEEDED.client, other, NOW, NOW + 30 * DAY)
  assert.ok(await issuePersonalTokens(db, { accessHash: hash('window-personal-access'), refreshHash: hash('window-personal-refresh'), grantId: grant, now: NOW, accessExpiresAt: NOW + HOUR }))
  assert.ok(await findPersonalAccessToken(db, hash('window-personal-access'), NOW, 'journal'))
  // A password change, with a person's API client (made by this release) dropped by the new trigger in the same update.
  const client = await clientRows(person)
  const [session] = await h.sql('INSERT INTO sessions (id_hash, user_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, 0, ?3, ?3, ?4) RETURNING id_hash', hash(`${person}-session`), person, NOW, NOW + DAY)
  assert.equal(await changePassword(db, { userId: person, passwordHash: 'v1$another-synthetic-hash', verifiedVersion: 0, sessionHash: session.id_hash, now: NOW }), true)
  assert.deepEqual(await clientState(client), DROPPED)
  // The cleanup as the previous release runs it, and this release's.
  await h.db.batch([...PREVIOUS_PRUNE.map((sql) => db.prepare(sql).bind(NOW + 2 * HOUR, 200)), ...prunePersonalStatements(db, NOW + 2 * HOUR, 200)])
  // The operator's Disable, and deleting an account.
  assert.equal(await setUserStatus(db, { userId: other, status: 'disabled', reason: 'Synthetic check', operator: OPERATOR, label: 'other', now: NOW }), true)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE user_id = ?1', other), 0)
  const leaver = await newUser()
  await clientRows(leaver)
  assert.equal(await deleteAccount(db, leaver), true)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1', leaver), 0)
})

test("T-MIG3-3: a credential change drops every one of the person's client secrets in every app and deletes their tokens; other people's stay; 0010's and 0015's triggers still do theirs", async () => {
  const person = await newUser()
  const journal = await clientRows(person)
  const notebook = await clientRows(person, 'notebook')
  const bystander = await newUser()
  const untouched = await clientRows(bystander)
  const grant = randomUUID()
  await h.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'journal', 'VIEWER', 0, ?4, ?5)`, grant, SEEDED.client, person, NOW, NOW + 30 * DAY)
  await h.sql('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?1', person)
  assert.deepEqual(await clientState(journal), DROPPED)
  assert.deepEqual(await clientState(notebook), DROPPED)
  assert.equal((await clientState(untouched)).tokens, 2)
  assert.equal((await clientState(untouched)).needs_secret, 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', grant), 0, "0015's trigger ended the agent in the same update")
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1', person), 2, 'the clients keep their ids and names')
  // An update that leaves the version alone changes nothing.
  const kept = await clientRows(person, 'journal')
  await h.sql("UPDATE users SET name = 'Renamed Example' WHERE id = ?1", person)
  assert.equal((await clientState(kept)).tokens, 2)
})

test('T-MIG3-4, T-SUP-1: Disable drops them, also from the previous release; suspending, reinstating and disabling again change nothing', async () => {
  const disabled = await newUser()
  const client = await clientRows(disabled)
  assert.equal(await setUserStatus(h.db, { userId: disabled, status: 'disabled', reason: 'Synthetic check', operator: OPERATOR, label: 'disabled', now: Date.now() }), true)
  assert.deepEqual(await clientState(client), DROPPED)
  assert.equal(await setUserStatus(h.db, { userId: disabled, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: 'disabled', now: Date.now() }), true)
  assert.deepEqual(await clientState(client), DROPPED, 'reinstated: still needs a new secret')

  // The previous release's Disable (its setUserStatus statement), in the deploy window: the trigger drops them the same.
  const windowed = await newUser()
  const windowClient = await clientRows(windowed)
  await h.sql("UPDATE users SET status = 'disabled', status_reason = 'Synthetic check', status_changed_at = ?2, updated_at = ?2 WHERE id = ?1 AND status <> 'disabled'", windowed, NOW)
  assert.deepEqual(await clientState(windowClient), DROPPED)

  const suspended = await newUser()
  const kept = await clientRows(suspended)
  const before = await clientState(kept)
  assert.equal(await setUserStatus(h.db, { userId: suspended, status: 'suspended', reason: 'Synthetic check', operator: OPERATOR, label: 'suspended', now: Date.now() }), true)
  assert.deepEqual(await clientState(kept), before, 'a suspension keeps them (refused while it lasts)')
  assert.equal(await setUserStatus(h.db, { userId: suspended, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: 'suspended', now: Date.now() }), true)
  assert.deepEqual(await clientState(kept), before)
  // Disabling an account already disabled fires nothing: a client made meanwhile (as a test database can) stays.
  const already = await newUser()
  await h.sql("UPDATE users SET status = 'disabled' WHERE id = ?1", already)
  const again = await clientRows(already)
  await h.sql("UPDATE users SET status = 'disabled', status_reason = 'Again' WHERE id = ?1", already)
  assert.equal((await clientState(again)).needs_secret, 0)
  assert.equal((await clientState(again)).tokens, 2)
})

test('T-MIG3-5: the constraints refuse an ADMIN client, a token kind but access, needs_secret at odds with the secret, a previous secret without its expiry or a current secret', async () => {
  const person = await newUser()
  const insert = (fields) => {
    const row = { id: randomUUID(), user_id: person, app: 'journal', name: 'Bad Program', access: 'VIEWER', client_id: `ia_psa_${randomUUID().replaceAll('-', '').slice(0, 22)}`, secret_hash: 'h', previous_secret_hash: null, previous_secret_expires_at: null, needs_secret: 0, credential_version: 0, created_at: NOW, ...fields }
    const columns = Object.keys(row)
    return h.sql(`INSERT INTO personal_clients (${columns.join(', ')}) VALUES (${columns.map((_, i) => `?${i + 1}`).join(', ')})`, ...Object.values(row))
  }
  await insert({})
  for (const [fields, label] of [
    [{ access: 'ADMIN' }, 'ADMIN'],
    [{ needs_secret: 1 }, 'needs a secret with one'],
    [{ secret_hash: null }, 'no secret, not marked'],
    [{ previous_secret_hash: 'p' }, 'a previous secret without its expiry'],
    [{ previous_secret_expires_at: NOW }, 'an expiry without a previous secret'],
    [{ secret_hash: null, needs_secret: 1, previous_secret_hash: 'p', previous_secret_expires_at: NOW }, 'a previous secret without a current one'],
  ]) await assert.rejects(insert(fields), /CHECK constraint failed/, label)
  const client = await clientRows(person)
  await assert.rejects(h.sql("INSERT INTO personal_client_tokens (token_hash, personal_client_id, kind, client_secret_hash, created_at, expires_at) VALUES ('x', ?1, 'refresh', 'h', 0, 1)", client), /CHECK constraint failed/)
})

test('T-MIG3-6: deleting the person deletes their clients and tokens; deleting a client deletes its tokens', async () => {
  const person = await newUser()
  const one = await clientRows(person)
  const two = await clientRows(person)
  await h.sql('DELETE FROM personal_clients WHERE id = ?1', one)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', one), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', two), 2)
  await h.sql('DELETE FROM users WHERE id = ?1', person)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_clients WHERE user_id = ?1', person), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_client_tokens WHERE personal_client_id = ?1', two), 0)
})

test('T-MIG3-7: the migration is new; no published migration changed', async () => {
  const dir = join(gatewayDir, 'migrations')
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()
  for (const [file, digest] of Object.entries(PUBLISHED)) {
    assert.equal(createHash('sha256').update(await readFile(join(dir, file))).digest('hex'), digest, `${file} is as published`)
  }
  assert.deepEqual(files.filter((name) => !(name in PUBLISHED)), ['0016_personal_clients.sql'])
})
