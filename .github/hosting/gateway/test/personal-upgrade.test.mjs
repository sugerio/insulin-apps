// Upgrading to Connect AI for personal apps (migration 0015, DESIGN.md §2.6, §5.1, §9), from a database the release
// before migrated to 0014 and used: every existing row stays as it was (sessions aren't fresh, pending single sign-ons
// are sign-ins), the previous release's statements keep working on the new schema while this one deploys, a credential
// change or an operator's Disable ends a person's personal agents, the constraints refuse what the contract rules out,
// and no published migration changed. All data is synthetic.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { startGateway } from './helpers/harness.mjs'
import { gatewayDir } from './helpers/bundle.mjs'
import { setUserStatus } from '../src/super/db.ts'

const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000
const hash = (text) => createHash('sha256').update(text).digest('hex')
const OPERATOR = { id: 'operator-1', email: 'operator@example.test', name: 'Opal Operator' }

// The statements as the previous release (6e4085cb) runs them, copied from its src/db/*.ts: they name their columns, so
// they must keep working on 0015's schema while the new release deploys (and after a revert).
const PREVIOUS = {
  insertSession: `INSERT INTO sessions (id_hash, user_id, active_org_id, credential_version, created_at, last_seen_at, expires_at)
       SELECT ?1, ?2, (SELECT m.org_id FROM memberships m WHERE m.org_id = ?3 AND m.user_id = ?2), ?4, ?5, ?5, ?6
       FROM users WHERE id = ?2 AND credential_version = ?4 AND status = 'active' AND email = ?7 AND NOT EXISTS (SELECT 1 FROM sso_domains rq_d JOIN orgs rq_o ON rq_o.id = rq_d.org_id AND rq_o.sso_required = 1
    WHERE rq_d.domain = ?8 AND rq_d.verified_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM sso_connections rq_c WHERE rq_c.org_id = rq_d.org_id AND rq_c.domain = rq_d.domain AND rq_c.enabled = 1))`,
  findSession: `SELECT s.id_hash, s.user_id, s.active_org_id, s.credential_version, s.created_at, s.last_seen_at, s.expires_at,
       u.email, u.name, u.email_verified_at, (u.password_hash IS NOT NULL) AS has_password,
       m.role AS active_role, CASE WHEN m.role IS NULL THEN NULL ELSE o.name END AS active_org_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id AND u.credential_version = s.credential_version AND u.status = 'active'
     LEFT JOIN orgs o ON o.id = s.active_org_id AND o.status = 'active'
     LEFT JOIN memberships m ON m.org_id = o.id AND m.user_id = s.user_id
     WHERE s.id_hash = ?1 AND s.expires_at > ?2`,
  touchSession: 'UPDATE sessions SET last_seen_at = ?2, expires_at = ?3 WHERE id_hash = ?1',
  setSessionOrg: 'UPDATE sessions SET active_org_id = ?2 WHERE id_hash = ?1',
  insertPendingSignIn: `INSERT INTO sso_requests (id_hash, connection_id, domain, provider_version, binding_hash, nonce, verifier, return_to, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  consumePendingSignIn: `DELETE FROM sso_requests
     WHERE id_hash = ?1 AND connection_id = ?2 AND binding_hash = ?3 AND expires_at > ?4
       AND EXISTS (SELECT 1 FROM sso_connections c
                   JOIN sso_domains d ON d.org_id = c.org_id AND d.domain = c.domain AND d.verified_at IS NOT NULL
                   JOIN orgs o ON o.id = c.org_id AND o.status = 'active'
                   WHERE c.id = ?2 AND c.enabled = 1 AND c.version = sso_requests.provider_version
                     AND (sso_requests.domain IS NULL OR sso_requests.domain = c.domain))
     RETURNING nonce, verifier, return_to, domain, provider_version`,
  insertChallenge: `INSERT INTO mfa_challenges (id_hash, user_id, credential_version, method, next, active_org_id, created_at, expires_at, sso_connection_id,
       sso_connection_version)
     SELECT ?1, ?2, ?3, ?4, ?5, (SELECT m.org_id FROM memberships m WHERE m.org_id = ?6 AND m.user_id = ?2), ?7, ?8, ?9, ?10
     FROM users WHERE id = ?2 AND credential_version = ?3 AND status = 'active' AND 1`,
  takeChallenge: 'DELETE FROM mfa_challenges WHERE id_hash = ?1',
  changePassword: [
    `UPDATE users SET password_hash = ?2, credential_version = credential_version + 1, updated_at = ?4
       WHERE id = ?1 AND credential_version = ?3`,
    `UPDATE sessions SET credential_version = credential_version + 1
       WHERE id_hash = ?2 AND user_id = ?1 AND credential_version = ?3
         AND (SELECT password_hash FROM users WHERE id = ?1) = ?4`,
    'DELETE FROM sessions WHERE user_id = ?1 AND id_hash <> ?2 AND (SELECT password_hash FROM users WHERE id = ?1) = ?3',
  ],
  insertGrant: `INSERT INTO oauth_grants (id, client_id, user_id, org_id, app, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
       WHERE EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id AND u.status = 'active'
         JOIN orgs o ON o.id = m.org_id AND o.status = 'active' WHERE m.org_id = ?4 AND m.user_id = ?3)`,
  insertCode: `INSERT INTO oauth_codes (code_hash, grant_id, redirect_uri, code_challenge, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM oauth_grants g WHERE g.id = ?2)`,
  issueToken: `INSERT INTO oauth_tokens (token_hash, kind, grant_id, service_account_id, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
  findAccessToken: `SELECT t.token_hash, t.grant_id, t.service_account_id,
       g.user_id, g.org_id AS grant_org_id, g.app AS grant_app, g.expires_at AS grant_expires_at,
       g.last_used_at AS grant_last_used_at, c.name AS client_name, u.email AS user_email, u.name AS user_name,
       s.org_id AS sa_org_id, s.app AS sa_app, s.name AS sa_name, s.role AS sa_role, s.custom_role_id AS sa_custom_role_id,
       cr.name AS sa_custom_role_name, cr.permissions AS sa_custom_permissions, s.last_used_at AS sa_last_used_at
     FROM oauth_tokens t
     LEFT JOIN oauth_grants g ON g.id = t.grant_id
     LEFT JOIN oauth_clients c ON c.id = g.client_id
     LEFT JOIN users u ON u.id = g.user_id
     LEFT JOIN service_accounts s ON s.id = t.service_account_id
     LEFT JOIN custom_roles cr ON cr.id = s.custom_role_id
     JOIN orgs o ON o.id = COALESCE(g.org_id, s.org_id) AND o.status = 'active'
     WHERE t.token_hash = ?1 AND t.kind = 'access' AND t.expires_at > ?2
       AND (t.grant_id IS NULL OR (g.revoked_at IS NULL AND u.status = 'active'))
       AND (t.service_account_id IS NULL OR s.revoked_at IS NULL)`,
  prune: [
    'DELETE FROM oauth_requests WHERE id_hash IN (SELECT id_hash FROM oauth_requests WHERE expires_at <= ?1 LIMIT ?2)',
    'DELETE FROM oauth_codes WHERE code_hash IN (SELECT code_hash FROM oauth_codes WHERE expires_at <= ?1 LIMIT ?2)',
    'DELETE FROM oauth_tokens WHERE token_hash IN (SELECT token_hash FROM oauth_tokens WHERE expires_at <= ?1 LIMIT ?2)',
    'DELETE FROM oauth_grants WHERE id IN (SELECT id FROM oauth_grants WHERE expires_at <= ?1 LIMIT ?2)',
    `DELETE FROM oauth_clients WHERE id IN (SELECT c.id FROM oauth_clients c WHERE c.created_at <= ?1
         AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM oauth_requests r WHERE r.client_id = c.id) LIMIT ?2)`,
  ],
  // The operator console's Disable (src/super/db.ts setUserStatus), without its audit row.
  disable: [
    "DELETE FROM sessions WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM users c WHERE c.id = ?1 AND c.status <> 'disabled')",
    "DELETE FROM oauth_grants WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM users c WHERE c.id = ?1 AND c.status <> 'disabled')",
    "DELETE FROM mfa_challenges WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM users c WHERE c.id = ?1 AND c.status <> 'disabled')",
    'UPDATE users SET status = ?2, status_reason = ?3, status_changed_at = ?4, updated_at = ?4 WHERE id = ?1 AND status <> ?2',
  ],
}

// The published migrations as main had them at 6e4085cb: SHA-256 of each file. Migrations only roll forward.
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
}

const ids = {
  ada: randomUUID(), bo: randomUUID(), org: randomUUID(), connection: randomUUID(), grant: randomUUID(), revoked: randomUUID(),
}
const SEEDED = {
  sessions: ['session-ada', 'session-bo'].map(hash),
  ssoRequest: hash('saml-request-id'),
  challenge: hash('mfa-challenge'),
  clientWithGrant: 'mcp_seededWithGrant000000',
  clientWithout: 'mcp_seededWithoutGrant000',
}
const TABLES = ['users', 'orgs', 'memberships', 'sessions', 'sso_domains', 'sso_connections', 'sso_requests', 'mfa_challenges', 'oauth_clients', 'oauth_grants', 'oauth_codes', 'oauth_tokens']
let before0015

async function dump(db) {
  const tables = {}
  for (const table of TABLES) tables[table] = (await db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results
  return tables
}

/** What a database of the release before 0015 held, in 0014's schema. */
async function seed(db) {
  const run = (sql, ...params) => db.prepare(sql).bind(...params).run()
  for (const [id, email, name] of [[ids.ada, 'ada.upgrade@example.test', 'Ada Example'], [ids.bo, 'bo.upgrade@sso-upgrade.test', 'Bo Example']]) {
    await run(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
      VALUES (?1, ?2, ?2, ?3, 'v1$synthetic-hash', ?4, ?4, ?4)`, id, email, name, NOW - DAY)
  }
  await run('INSERT INTO orgs (id, name, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)', ids.org, 'Upgrade Org', ids.ada, NOW - DAY)
  for (const user of [ids.ada, ids.bo]) await run("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'EDITOR', ?3, ?3)", ids.org, user, NOW - DAY)
  await db.prepare(PREVIOUS.insertSession).bind(SEEDED.sessions[0], ids.ada, ids.org, 0, NOW - 60_000, NOW + DAY, 'ada.upgrade@example.test', 'example.test').run()
  await db.prepare(PREVIOUS.insertSession).bind(SEEDED.sessions[1], ids.bo, null, 0, NOW - 60_000, NOW + DAY, 'bo.upgrade@sso-upgrade.test', 'sso-upgrade.test').run()
  await run('INSERT INTO sso_domains (org_id, domain, token, created_at, verified_at) VALUES (?1, ?2, ?3, ?4, ?4)', ids.org, 'sso-upgrade.test', 'synthetic-token', NOW - DAY)
  await run(`INSERT INTO sso_connections (id, org_id, domain, name, protocol, enabled, default_role, saml_entity_id, saml_sso_url, saml_certificates, created_at, updated_at)
    VALUES (?1, ?2, 'sso-upgrade.test', 'Employees', 'saml', 1, 'VIEWER', 'https://idp.example.test/saml', 'https://idp.example.test/sso', '[]', ?3, ?3)`, ids.connection, ids.org, NOW - DAY)
  await db.prepare(PREVIOUS.insertPendingSignIn).bind(SEEDED.ssoRequest, ids.connection, 'sso-upgrade.test', 0, hash('binding'), null, null, '/account', NOW, NOW + 600_000).run()
  await db.prepare(PREVIOUS.insertChallenge).bind(SEEDED.challenge, ids.ada, 0, 'password', '/', ids.org, NOW, NOW + 600_000, null, 0).run()
  for (const client of [SEEDED.clientWithGrant, SEEDED.clientWithout]) {
    await run('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)', client, 'Seeded Agent', '["http://127.0.0.1:33418/callback"]', NOW - 2 * DAY)
  }
  await db.prepare(PREVIOUS.insertGrant).bind(ids.grant, SEEDED.clientWithGrant, ids.ada, ids.org, 'captable', NOW, NOW + 30 * DAY).run()
  await db.prepare(PREVIOUS.insertCode).bind(hash('seeded-code'), ids.grant, 'http://127.0.0.1:33418/callback', 'c'.repeat(43), NOW, NOW + 60_000).run()
  await db.prepare(PREVIOUS.issueToken).bind(hash('seeded-access'), 'access', ids.grant, null, NOW, NOW + 3_600_000).run()
  await db.prepare(PREVIOUS.issueToken).bind(hash('seeded-refresh'), 'refresh', ids.grant, null, NOW, NOW + 30 * DAY).run()
  // An organization's agent an owner revoked (0010): a credential change leaves its record.
  await db.prepare(PREVIOUS.insertGrant).bind(ids.revoked, SEEDED.clientWithGrant, ids.bo, ids.org, 'captable', NOW, NOW + 30 * DAY).run()
  await run('UPDATE oauth_grants SET revoked_at = ?2, revoked_by = ?3 WHERE id = ?1', ids.revoked, NOW, ids.ada)
  before0015 = await dump(db)
}

let h
before(async () => { h = await startGateway({ upgrade: { before: '0015_personal_agents.sql', seed } }) })
after(async () => { await h?.close() })

const count = async (query, ...params) => (await h.sql(query, ...params))[0].n

/** A person with a personal grant for `app`, its code, access and refresh tokens, and a pending confirmation. */
async function personalRows(userId, { app = 'diary', client = `mcp_${randomUUID().replaceAll('-', '').slice(0, 22)}`, sessionHash = hash(randomUUID()) } = {}) {
  const grant = randomUUID()
  await h.sql('INSERT OR IGNORE INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)', client, 'Personal Agent', '["http://127.0.0.1:33418/callback"]', NOW)
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', userId)
  await h.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, ?4, 'VIEWER', ?5, ?6, ?7)`, grant, client, userId, app, version, NOW, NOW + 30 * DAY)
  await h.sql('INSERT INTO personal_codes (code_hash, grant_id, redirect_uri, code_challenge, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
    hash(randomUUID()), grant, 'http://127.0.0.1:33418/callback', 'c'.repeat(43), NOW, NOW + 60_000)
  for (const kind of ['access', 'refresh']) {
    await h.sql('INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)', hash(randomUUID()), grant, kind, NOW, NOW + DAY)
  }
  await h.sql('INSERT OR IGNORE INTO sessions (id_hash, user_id, credential_version, created_at, last_seen_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?4, ?5)', sessionHash, userId, version, NOW, NOW + DAY)
  await h.sql(`INSERT INTO session_confirmations (session_hash, user_id, credential_version, method, request_hash, return_to, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'google', ?4, '/account', ?5, ?6)`, sessionHash, userId, version, hash(randomUUID()), NOW, NOW + 600_000)
  return { grant, client, sessionHash }
}

async function personalCounts(userId) {
  return {
    grants: await count('SELECT COUNT(*) AS n FROM personal_grants WHERE user_id = ?1', userId),
    codes: await count('SELECT COUNT(*) AS n FROM personal_codes c JOIN personal_grants g ON g.id = c.grant_id WHERE g.user_id = ?1', userId),
    orphanCodes: await count('SELECT COUNT(*) AS n FROM personal_codes WHERE grant_id NOT IN (SELECT id FROM personal_grants)'),
    tokens: await count('SELECT COUNT(*) AS n FROM personal_grant_tokens t JOIN personal_grants g ON g.id = t.grant_id WHERE g.user_id = ?1', userId),
    orphanTokens: await count('SELECT COUNT(*) AS n FROM personal_grant_tokens WHERE grant_id NOT IN (SELECT id FROM personal_grants)'),
    confirmations: await count('SELECT COUNT(*) AS n FROM session_confirmations WHERE user_id = ?1', userId),
  }
}

async function newUser(email = `${randomUUID()}@example.test`) {
  const id = randomUUID()
  await h.sql(`INSERT INTO users (id, email, email_key, name, password_hash, email_verified_at, created_at, updated_at)
    VALUES (?1, ?2, ?2, 'Pia Example', 'v1$synthetic-hash', ?3, ?3, ?3)`, id, email, NOW)
  return id
}

test('T-MIG-1: after 0015, every seeded row is as it was: sessions not fresh, pending single sign-ons sign-ins', async () => {
  const after0015 = await dump(h.db)
  for (const table of TABLES) {
    const rows = after0015[table].filter((row) => before0015[table].some((old) => JSON.stringify(Object.keys(old).map((k) => old[k])) === JSON.stringify(Object.keys(old).map((k) => row[k]))))
    assert.equal(rows.length, before0015[table].length, `${table}: every seeded row unchanged`)
  }
  assert.deepEqual(after0015.sessions.map((row) => row.authenticated_at), [null, null], 'no session made before 0015 is fresh')
  assert.deepEqual(after0015.sso_requests.map((row) => row.purpose), ['sign_in'], 'a pending single sign-on of the previous release is a sign-in')
  for (const table of ['personal_grants', 'personal_codes', 'personal_grant_tokens', 'session_confirmations']) {
    assert.equal(await count(`SELECT COUNT(*) AS n FROM ${table}`), 0, `${table} starts empty`)
  }
  // 0015's own: 0016 adds two of its own, for API clients (personal-clients-upgrade.test.mjs).
  const triggers = (await h.sql("SELECT name FROM sqlite_master WHERE type = 'trigger' AND (name LIKE '%personal_grants') ORDER BY name")).map((row) => row.name)
  assert.deepEqual(triggers, ['users_credential_change_ends_personal_grants', 'users_disabled_drops_personal_grants'], 'two triggers, nothing else')
})

test("T-MIG-2: the previous release's statements run against the new schema and do what they did", async () => {
  const db = h.db
  const ada = ids.ada
  // A session as the previous release makes it: authenticated_at is left NULL, so it isn't fresh.
  const made = hash('previous-session')
  // (A statement's `changes` also counts the rows its triggers write: each write is checked by reading it back.)
  await db.prepare(PREVIOUS.insertSession).bind(made, ada, ids.org, 0, NOW, NOW + DAY, 'ada.upgrade@example.test', 'example.test').run()
  const found = await db.prepare(PREVIOUS.findSession).bind(made, NOW).first()
  assert.equal(found.user_id, ada)
  assert.equal(found.active_org_id, ids.org)
  assert.equal((await h.sql('SELECT authenticated_at FROM sessions WHERE id_hash = ?1', made))[0].authenticated_at, null)
  await db.prepare(PREVIOUS.touchSession).bind(made, NOW + 1, NOW + DAY + 1).run()
  await db.prepare(PREVIOUS.setSessionOrg).bind(made, ids.org).run()
  assert.deepEqual(await h.sql('SELECT last_seen_at, expires_at, active_org_id FROM sessions WHERE id_hash = ?1', made),
    [{ last_seen_at: NOW + 1, expires_at: NOW + DAY + 1, active_org_id: ids.org }])
  // A single sign-on it starts is a sign-in, and it consumes it as before.
  await db.prepare(PREVIOUS.insertPendingSignIn).bind(hash('previous-request'), ids.connection, 'sso-upgrade.test', 0, hash('previous-binding'), null, null, null, NOW, NOW + 600_000).run()
  assert.equal((await h.sql('SELECT purpose FROM sso_requests WHERE id_hash = ?1', hash('previous-request')))[0].purpose, 'sign_in')
  const consumed = await db.prepare(PREVIOUS.consumePendingSignIn).bind(hash('previous-request'), ids.connection, hash('previous-binding'), NOW).first()
  assert.equal(consumed.provider_version, 0)
  // Its two-step challenges.
  await db.prepare(PREVIOUS.insertChallenge).bind(hash('previous-challenge'), ada, 0, 'password', '/', null, NOW, NOW + 600_000, null, 0).run()
  assert.equal(await count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE id_hash = ?1', hash('previous-challenge')), 1)
  await db.prepare(PREVIOUS.takeChallenge).bind(hash('previous-challenge')).run()
  assert.equal(await count('SELECT COUNT(*) AS n FROM mfa_challenges WHERE id_hash = ?1', hash('previous-challenge')), 0)
  // An organization's agent: its grant, code, tokens and the token's lookup.
  const grant = randomUUID()
  await db.prepare(PREVIOUS.insertGrant).bind(grant, SEEDED.clientWithGrant, ada, ids.org, 'captable', NOW, NOW + 30 * DAY).run()
  await db.prepare(PREVIOUS.insertCode).bind(hash('previous-code'), grant, 'http://127.0.0.1:33418/callback', 'c'.repeat(43), NOW, NOW + 60_000).run()
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_codes WHERE grant_id = ?1', grant), 1)
  await db.prepare(PREVIOUS.issueToken).bind(hash('previous-access'), 'access', grant, null, NOW, NOW + 3_600_000).run()
  const token = await db.prepare(PREVIOUS.findAccessToken).bind(hash('previous-access'), NOW).first()
  assert.equal(token.grant_id, grant)
  assert.equal(token.user_email, 'ada.upgrade@example.test')
  // Its cleanup, on a database with personal rows: it deletes an idle client that only a personal grant keeps (the
  // new cleanup doesn't), which is why the rollback runbook disconnects personal agents first.
  const clientOnlyPersonal = 'mcp_previousPersonalOnly0'
  await h.sql('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?1, ?2, ?3, ?4)', clientOnlyPersonal, 'Personal Agent', '[]', NOW - 2 * DAY)
  const rows = await personalRows(ada, { client: clientOnlyPersonal })
  for (const statement of PREVIOUS.prune) await db.prepare(statement).bind(NOW, 1000).run()
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_clients WHERE id = ?1', SEEDED.clientWithout), 0, 'an idle client is deleted, as before')
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_clients WHERE id = ?1', SEEDED.clientWithGrant), 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', rows.grant), 0, 'the grant goes with its client')
  // A password change as the previous release makes it: the trigger ends the person's personal agents.
  const personal = await personalRows(ada)
  const [{ credential_version: version }] = await h.sql('SELECT credential_version FROM users WHERE id = ?1', ada)
  const results = await db.batch([
    db.prepare(PREVIOUS.changePassword[0]).bind(ada, 'v1$new-synthetic-hash', version, NOW),
    db.prepare(PREVIOUS.changePassword[1]).bind(ada, made, version, 'v1$new-synthetic-hash'),
    db.prepare(PREVIOUS.changePassword[2]).bind(ada, made, 'v1$new-synthetic-hash'),
  ])
  assert.ok(results[0].meta.changes > 0)
  assert.equal((await h.sql('SELECT credential_version FROM users WHERE id = ?1', ada))[0].credential_version, version + 1)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', personal.grant), 0)
  assert.equal((await h.sql('SELECT authenticated_at FROM sessions WHERE id_hash = ?1', made))[0].authenticated_at, null, 'still not fresh')
})

test('T-MIG-3: a credential change deletes the person\'s personal grants (codes and tokens with them) and confirmations, and leaves revoked organization grants', async () => {
  const pia = await newUser()
  const other = await newUser()
  await personalRows(pia)
  await personalRows(pia, { app: 'journal' })
  await personalRows(other)
  await h.sql("INSERT INTO memberships (org_id, user_id, role, created_at, updated_at) VALUES (?1, ?2, 'EDITOR', ?3, ?3)", ids.org, pia, NOW)
  const revoked = randomUUID()
  await h.sql('INSERT INTO oauth_grants (id, client_id, user_id, org_id, app, created_at, expires_at, revoked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?6)',
    revoked, SEEDED.clientWithGrant, pia, ids.org, 'captable', NOW, NOW + DAY)
  assert.deepEqual(await personalCounts(pia), { grants: 2, codes: 2, orphanCodes: 0, tokens: 4, orphanTokens: 0, confirmations: 2 })
  await h.sql('UPDATE users SET credential_version = credential_version + 1 WHERE id = ?1', pia)
  assert.deepEqual(await personalCounts(pia), { grants: 0, codes: 0, orphanCodes: 0, tokens: 0, orphanTokens: 0, confirmations: 0 })
  assert.equal((await personalCounts(other)).grants, 1, 'another person\'s stay')
  assert.equal(await count('SELECT COUNT(*) AS n FROM oauth_grants WHERE id = ?1', revoked), 1, 'a revoked organization grant keeps its record (0010)')
  // Any other change to the account leaves them.
  await personalRows(pia)
  await h.sql("UPDATE users SET name = 'Pia Renamed', updated_at = ?2 WHERE id = ?1", pia, NOW)
  assert.equal((await personalCounts(pia)).grants, 1)
})

test('T-MIG-4: the constraints refuse an ADMIN agent, an unknown token kind, and a confirmation whose method and provider disagree', async () => {
  const pia = await newUser()
  const { grant, sessionHash } = await personalRows(pia)
  await assert.rejects(h.sql(`INSERT INTO personal_grants (id, client_id, user_id, app, access, credential_version, created_at, expires_at)
    VALUES (?1, ?2, ?3, 'diary', 'ADMIN', 0, ?4, ?5)`, randomUUID(), SEEDED.clientWithGrant, pia, NOW, NOW + DAY), /CHECK constraint failed/)
  await assert.rejects(h.sql("INSERT INTO personal_grant_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?1, ?2, 'code', ?3, ?4)",
    hash(randomUUID()), grant, NOW, NOW + DAY), /CHECK constraint failed/)
  await h.sql('DELETE FROM session_confirmations WHERE session_hash = ?1', sessionHash)
  const confirm = (method, connection, version = connection ? 0 : null) => h.sql(`INSERT INTO session_confirmations (session_hash, user_id, credential_version, method, connection_id, connection_version, request_hash, return_to, created_at, expires_at)
    VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, '/', ?7, ?8)`, sessionHash, pia, method, connection, version, hash(randomUUID()), NOW, NOW + DAY)
  await assert.rejects(confirm('sso', null), /CHECK constraint failed/)
  await assert.rejects(confirm('sso', ids.connection, null), /CHECK constraint failed/, 'single sign-on records the provider\'s version')
  await assert.rejects(confirm('google', ids.connection), /CHECK constraint failed/)
  await assert.rejects(confirm('google', null, 0), /CHECK constraint failed/)
  await assert.rejects(confirm('password', null), /CHECK constraint failed/)
  await assert.rejects(h.sql("INSERT INTO sso_requests (id_hash, connection_id, binding_hash, created_at, expires_at, purpose) VALUES (?1, ?2, 'b', ?3, ?4, 'login')",
    hash(randomUUID()), ids.connection, NOW, NOW + DAY), /CHECK constraint failed/)
  await confirm('sso', ids.connection)
  assert.equal(await count('SELECT COUNT(*) AS n FROM session_confirmations WHERE session_hash = ?1', sessionHash), 1)
})

test('T-MIG-5: a confirmation goes with its session, everything personal with its person, and a grant with its client', async () => {
  const pia = await newUser()
  const bySession = await personalRows(pia)
  await h.sql('DELETE FROM sessions WHERE id_hash = ?1', bySession.sessionHash)
  assert.equal(await count('SELECT COUNT(*) AS n FROM session_confirmations WHERE session_hash = ?1', bySession.sessionHash), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', bySession.grant), 1, 'the grant outlives the session')

  const byClient = await personalRows(pia)
  await h.sql('DELETE FROM oauth_clients WHERE id = ?1', byClient.client)
  assert.equal(await count('SELECT COUNT(*) AS n FROM personal_grants WHERE id = ?1', byClient.grant), 0)

  await personalRows(pia)
  await h.sql('DELETE FROM users WHERE id = ?1', pia)
  assert.deepEqual(await personalCounts(pia), { grants: 0, codes: 0, orphanCodes: 0, tokens: 0, orphanTokens: 0, confirmations: 0 })
})

test('T-MIG-6: the migration is new; no published migration changed', async () => {
  const dir = join(gatewayDir, 'migrations')
  const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()
  for (const [file, digest] of Object.entries(PUBLISHED)) {
    assert.equal(createHash('sha256').update(await readFile(join(dir, file))).digest('hex'), digest, `${file} is as published`)
  }
  // Later migrations are later releases', which their own upgrade tests check (0016: personal-clients-upgrade.test.mjs).
  assert.deepEqual(files.filter((name) => !(name in PUBLISHED) && name < '0016'), ['0015_personal_agents.sql'])
})

test("N2: an operator's Disable ends the person's personal agents (codes and tokens with them), also from the previous release; a suspension keeps them", async () => {
  const disabled = await newUser()
  await personalRows(disabled)
  await personalRows(disabled, { app: 'journal' })
  const bystander = await newUser()
  await personalRows(bystander)
  assert.equal(await setUserStatus(h.db, { userId: disabled, status: 'disabled', reason: 'Synthetic check', operator: OPERATOR, label: 'disabled', now: Date.now() }), true)
  assert.deepEqual(await personalCounts(disabled), { grants: 0, codes: 0, orphanCodes: 0, tokens: 0, orphanTokens: 0, confirmations: 0 })
  assert.equal((await personalCounts(bystander)).grants, 1)
  // Reinstated: nothing comes back.
  assert.equal(await setUserStatus(h.db, { userId: disabled, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: 'disabled', now: Date.now() }), true)
  assert.equal((await personalCounts(disabled)).grants, 0)

  // The previous release's Disable, in the deploy window: the trigger ends them all the same.
  const windowed = await newUser()
  await personalRows(windowed)
  await h.db.batch([
    ...PREVIOUS.disable.slice(0, 3).map((sql) => h.db.prepare(sql).bind(windowed)),
    h.db.prepare(PREVIOUS.disable[3]).bind(windowed, 'disabled', 'Synthetic check', NOW),
  ])
  assert.deepEqual(await personalCounts(windowed), { grants: 0, codes: 0, orphanCodes: 0, tokens: 0, orphanTokens: 0, confirmations: 0 })

  // A suspension keeps them (refused while it lasts: personal-agents.test.mjs), and so does reinstating it.
  const suspended = await newUser()
  await personalRows(suspended)
  assert.equal(await setUserStatus(h.db, { userId: suspended, status: 'suspended', reason: 'Synthetic check', operator: OPERATOR, label: 'suspended', now: Date.now() }), true)
  assert.equal((await personalCounts(suspended)).grants, 1)
  assert.equal(await setUserStatus(h.db, { userId: suspended, status: 'active', reason: 'Synthetic check', operator: OPERATOR, label: 'suspended', now: Date.now() }), true)
  assert.deepEqual(await personalCounts(suspended), { grants: 1, codes: 1, orphanCodes: 0, tokens: 2, orphanTokens: 0, confirmations: 1 })
})
