import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { esignFrameOrigin, esignReadiness, type EsignEnv } from '../../src/app/server/lib/esign/connection.ts'
import { EsignError } from '../../src/app/server/lib/esign/client.ts'
import { keyRingOf, open } from '../../src/app/server/lib/seal.ts'
import { appRequestWithDatabase, CONSOLE_ORGANIZATION_ID, consoleHeaders } from '../support/server-harness.ts'
import { ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'
import { CLIENT_ID, CLIENT_SECRET, ESIGN_ORIGIN, FakeEsign, TEST_SEAL_KEY } from '../support/fake-esign.ts'

// Company › E-signature (routes/esign-connection.ts, lib/esign/connection.ts): an app admin connects the company to
// Esign with an OAuth client of the company's own organization. The secret and the token are sealed, never returned or
// logged; a client is tested before it is saved; a refusal by the platform stops the connection and alerts the admins.

const EDITOR = consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example' })
const ADMIN_MCP = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })

const SAVE = { version: 0, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, enabled: true, confirmation: 'CONFIRM' }

function call(l: LedgerHarness, env: EsignEnv, method: string, path: string, identity = l.sa, body?: unknown) {
  return appRequestWithDatabase(l.db, l.path(path), {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, identity, env)
}

async function connection(l: LedgerHarness, env: EsignEnv) {
  const response = await call(l, env, 'GET', '/esign/connection')
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as api.EsignConnection
}

async function row(l: LedgerHarness) {
  return l.db.prepare('SELECT * FROM esign_connections WHERE org_id = ?').bind(l.orgId).first<Record<string, unknown>>()
}

async function audits(l: LedgerHarness) {
  const { results } = await l.db.prepare(
    "SELECT action, result, details FROM audit_events WHERE org_id = ? AND action LIKE 'esign.%' ORDER BY org_seq",
  ).bind(l.orgId).all<{ action: string; result: string; details: string }>()
  return results.map((entry): Record<string, unknown> => ({ ...JSON.parse(entry.details) as Record<string, unknown>, action: entry.action, result: entry.result }))
}

async function notices(l: LedgerHarness, type: string) {
  const { results } = await l.db.prepare('SELECT to_email, params FROM notifications WHERE org_id = ? AND type = ? ORDER BY to_email, created_at')
    .bind(l.orgId, type).all<{ to_email: string; params: string }>()
  return results.map((notice) => ({ to: notice.to_email, ...JSON.parse(notice.params) as Record<string, unknown> }))
}

async function violation(response: Response) {
  const body = await response.json() as { error: { code: string; violations?: { code: string }[] } }
  return [response.status, body.error.code, body.error.violations?.map((item) => item.code) ?? []]
}

describe('the e-signature connection', () => {
  it('saves a client an app admin enters, tested with Esign first, sealed and never shown, and tells the app admins', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    expect(await connection(l, esign.env())).toEqual({
      status: 'not_set_up', origin: ESIGN_ORIGIN, clientId: null, secret: null, enabled: false, stopped: null, lastTest: null,
      updatedAt: null, updatedBy: null, version: 0,
    })

    const saved = await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)
    const text = await saved.clone().text()
    expect(saved.status, text).toBe(200)
    expect(text).not.toContain(CLIENT_SECRET)
    expect(text).not.toContain('token-1')
    expect(await saved.json()).toMatchObject({
      status: 'connected', clientId: CLIENT_ID, enabled: true, version: 1, secret: { setAt: l.clock.time },
      lastTest: { ok: true, current: true, error: null, role: 'EDITOR', permissions: ['esign.view', 'esign.manage'], signingEnabled: true },
    })
    // One token, for Esign's origin, with the client's own credentials; then Esign's /api/me with it.
    expect(esign.tokenRequests.map((request) => [request.clientId, request.body.get('grant_type'), request.body.get('resource')]))
      .toEqual([[CLIENT_ID, 'client_credentials', ESIGN_ORIGIN]])
    expect(esign.calls).toEqual([{ method: 'GET', path: '/api/me', token: 'token-1' }])

    // Sealed at rest: the secret and the token only open with the key, for this company and their own use.
    const stored = await row(l)
    expect(JSON.stringify(stored)).not.toContain(CLIENT_SECRET)
    expect(JSON.stringify(stored)).not.toContain('token-1')
    const ring = await keyRingOf(TEST_SEAL_KEY)
    const sealed = (prefix: 'secret' | 'token') => ({
      ciphertext: stored![`${prefix}_ciphertext`] as string, keyVersion: stored![`${prefix}_key_version`] as number, keyFingerprint: stored![`${prefix}_key_fingerprint`] as string,
    })
    expect(await open(ring, 'esign-client', l.orgId, sealed('secret'))).toBe(CLIENT_SECRET)
    expect(await open(ring, 'esign-token', l.orgId, sealed('token'))).toBe('token-1')
    await expect(open(ring, 'esign-token', l.orgId, sealed('secret'))).rejects.toThrow()
    expect(stored).toMatchObject({ esign_organization_id: 'console-org-1', token_expires_at: l.clock.time + 55 * 60_000 })

    expect(await audits(l)).toEqual([
      { action: 'esign.connection_saved', result: 'success', changes: ['clientId', 'clientSecret', 'enabled'], version: 1, summary: 'E-signature connection saved' },
    ])
    const told = await notices(l, 'ops.esign_changed')
    expect(told.length).toBeGreaterThan(0)
    for (const notice of told) expect(notice).toMatchObject({ organization: 'Acme Robotics', changedBy: 'Owner Example', changes: ['clientId', 'clientSecret', 'enabled'] })
    expect(JSON.stringify(told)).not.toContain(CLIENT_SECRET)

    // Turning it off isn't tested; saving nothing new changes nothing.
    const off = await call(l, esign.env(), 'PUT', '/esign/connection', l.rw, { version: 1, clientId: CLIENT_ID, enabled: false, confirmation: 'CONFIRM' })
    expect(await off.json()).toMatchObject({ status: 'disabled', enabled: false, version: 2, lastTest: { ok: true, current: false } })
    const again = await call(l, esign.env(), 'PUT', '/esign/connection', l.rw, { version: 2, clientId: CLIENT_ID, enabled: false, confirmation: 'CONFIRM' })
    expect(await again.json()).toMatchObject({ version: 2 })
    expect(esign.tokenRequests).toHaveLength(1)
    expect((await audits(l)).map((entry) => [entry.action, entry.changes])).toEqual([
      ['esign.connection_saved', ['clientId', 'clientSecret', 'enabled']],
      ['esign.connection_saved', ['disabled']],
    ])
  })

  it('never saves a client of another organization, one the platform refuses, or one that can\'t send, and says why', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    esign.clients.set('sa_other', { secret: 'cs_other', organizationId: 'console-org-2', role: 'EDITOR', permissions: ['esign.view', 'esign.manage'] })
    esign.clients.set('sa_viewer', { secret: 'cs_viewer', organizationId: 'console-org-1', role: 'VIEWER', permissions: ['esign.view'] })
    const save = (body: Record<string, unknown>, env = esign.env()) => call(l, env, 'PUT', '/esign/connection', l.sa, { ...SAVE, ...body })

    expect(await violation(await save({ clientId: 'sa_other', clientSecret: 'cs_other' }))).toEqual([422, 'invariant_violation', ['ESIGN_OTHER_ORGANIZATION']])
    expect(await violation(await save({ clientSecret: 'cs_wrong' }))).toEqual([422, 'invariant_violation', ['ESIGN_CLIENT_REFUSED']])
    expect(await violation(await save({ clientId: 'sa_viewer', clientSecret: 'cs_viewer' }))).toEqual([422, 'invariant_violation', ['ESIGN_PERMISSION_MISSING']])
    esign.tokenAnswer = { status: 429, error: 'slow_down' }
    expect(await violation(await save({}))).toEqual([422, 'invariant_violation', ['ESIGN_UNREACHABLE']])
    esign.tokenAnswer = { status: 503, error: 'unavailable' }
    expect(await violation(await save({}))).toEqual([422, 'invariant_violation', ['ESIGN_UNREACHABLE']])
    esign.tokenAnswer = null
    expect(await violation(await save({}, esign.env({ SUGER_MAIL_URL: undefined })))).toEqual([422, 'invariant_violation', ['ESIGN_UNAVAILABLE']])
    expect(await violation(await save({}, esign.env({ CAPTABLE_SEAL_KEY: undefined })))).toEqual([422, 'invariant_violation', ['ESIGN_SEAL_KEY_MISSING']])
    const missing = await save({ clientSecret: undefined })
    expect(missing.status).toBe(400)
    expect(await row(l)).toBeNull()
    expect(await audits(l)).toEqual([])
    expect(await notices(l, 'ops.esign_changed')).toEqual([])
  })

  it('is an app admin\'s, saved and tested in a browser only, with the version read', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    expect((await call(l, esign.env(), 'GET', '/esign/connection', EDITOR)).status).toBe(403)
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', EDITOR, SAVE)).status).toBe(403)
    expect((await call(l, esign.env(), 'POST', '/esign/connection/test', EDITOR)).status).toBe(403)
    expect((await call(l, esign.env(), 'GET', '/esign/connection', ADMIN_MCP)).status).toBe(200)
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', ADMIN_MCP, SAVE)).status).toBe(403)
    expect((await call(l, esign.env(), 'POST', '/esign/connection/test', ADMIN_MCP)).status).toBe(403)
    expect(esign.tokenRequests).toEqual([])
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)).status).toBe(200)
    const stale = await call(l, esign.env(), 'PUT', '/esign/connection', l.rw, { ...SAVE, enabled: false })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ error: { code: 'conflict', reason: 'stale_version' } })
  })

  it('is replaced and tested while the company is frozen for an incident, such as a leaked secret', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)).status).toBe(200)
    const org = await (await l.api('GET', l.path(''), l.sa)).json() as api.Org
    const frozen = await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version, incidentReadOnly: true }, { 'Idempotency-Key': 'freeze-for-a-leaked-secret' })
    expect(frozen.status, await frozen.clone().text()).toBe(200)
    const saved = await connection(l, esign.env())
    const replaced = await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { ...SAVE, version: saved.version })
    expect(replaced.status, await replaced.clone().text()).toBe(200)
    expect((await call(l, esign.env(), 'POST', '/esign/connection/test', l.sa)).status).toBe(200)
  })

  it('keeps one token until 5 minutes before it ends, replaces one Esign refuses, and stops when the platform refuses the client', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)).status).toBe(200)
    const ready = async () => {
      const readiness = await esignReadiness(l.db, esign.env(), l.orgId, () => l.clock.time)
      if (readiness.state !== 'ready') throw new Error(readiness.state)
      return readiness.client
    }
    await (await ready()).me()
    await (await ready()).me()
    expect(esign.tokenRequests).toHaveLength(1)
    expect(esign.calls.map((entry) => entry.token)).toEqual(['token-1', 'token-1', 'token-1'])

    esign.revoked.add('token-1')
    await (await ready()).me()
    expect(esign.calls.slice(-2).map((entry) => entry.token)).toEqual(['token-1', 'token-2'])
    l.clock.time += 55 * 60_000
    await (await ready()).me()
    expect(esign.calls.at(-1)!.token).toBe('token-3')
    expect(esign.tokenRequests).toHaveLength(3)

    // The client's secret rotated in Esign: the platform refuses it, and the connection stops, once.
    esign.clients.get(CLIENT_ID)!.secret = 'cs_rotated'
    l.clock.time += 55 * 60_000
    await expect((await ready()).me()).rejects.toMatchObject({ code: 'client_refused' } satisfies Partial<EsignError>)
    expect((await esignReadiness(l.db, esign.env(), l.orgId, () => l.clock.time)).state).toBe('stopped')
    expect(await connection(l, esign.env())).toMatchObject({ status: 'stopped', stopped: { at: l.clock.time, reason: 'invalid_client' } })
    expect(await row(l)).toMatchObject({ token_ciphertext: null, token_expires_at: null })
    const alerts = await notices(l, 'ops.system_alert')
    expect(alerts.length).toBeGreaterThan(0)
    for (const alert of alerts) expect(alert).toMatchObject({ kind: 'esign_stopped', organization: 'Acme Robotics' })

    // A test with the client still refused leaves it stopped; once Esign takes it again, a test restarts it.
    const failed = await call(l, esign.env(), 'POST', '/esign/connection/test', l.rw)
    expect(await failed.json()).toMatchObject({ status: 'stopped', lastTest: { ok: false, error: 'client_refused', current: true } })
    esign.clients.get(CLIENT_ID)!.secret = CLIENT_SECRET
    const passed = await call(l, esign.env(), 'POST', '/esign/connection/test', l.rw)
    expect(await passed.json()).toMatchObject({ status: 'connected', stopped: null, lastTest: { ok: true } })
    expect((await audits(l)).map((entry) => [entry.action, entry.result, entry.restarted ?? null])).toEqual([
      ['esign.connection_saved', 'success', null],
      ['esign.connection_stopped', 'error', null],
      ['esign.connection_tested', 'error', false],
      ['esign.connection_tested', 'success', true],
    ])
    expect((await notices(l, 'ops.system_alert')).length).toBe(alerts.length)

    // Stopped again, an app admin enters the rotated secret: the save tests it and restarts the connection.
    esign.clients.get(CLIENT_ID)!.secret = 'cs_rotated'
    esign.revoked.add('token-4')
    await expect((await ready()).me()).rejects.toMatchObject({ code: 'client_refused' })
    expect(await connection(l, esign.env())).toMatchObject({ status: 'stopped', version: 1 })
    const resaved = await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { ...SAVE, version: 1, clientSecret: 'cs_rotated' })
    expect(await resaved.json()).toMatchObject({ status: 'connected', stopped: null, version: 2, lastTest: { ok: true, current: true } })
  })

  it('never keeps a token, or a stop, from a connection an app admin changed meanwhile', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)).status).toBe(200)
    // A request that read the connection before the change below, and asks Esign after it.
    const before = await esignReadiness(l.db, esign.env(), l.orgId, () => l.clock.time)
    if (before.state !== 'ready') throw new Error(before.state)
    l.clock.time += 56 * 60_000
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { version: 1, clientId: CLIENT_ID, enabled: false, confirmation: 'CONFIRM' })).status).toBe(200)
    const saved = await row(l)
    await before.client.me()
    expect(esign.tokenRequests).toHaveLength(2)
    expect(await row(l)).toEqual(saved)

    esign.clients.get(CLIENT_ID)!.secret = 'cs_rotated'
    l.clock.time += 56 * 60_000
    await expect(before.client.me()).rejects.toMatchObject({ code: 'client_refused' })
    expect(await row(l)).toEqual(saved)
    expect(await notices(l, 'ops.system_alert')).toEqual([])
  })

  it('lets the company\'s pages frame Esign only while its connection is on', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    const frame = (env: EsignEnv = esign.env(), organization = CONSOLE_ORGANIZATION_ID) => esignFrameOrigin(l.db, env, organization)
    expect(await frame()).toBeNull()
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)).status).toBe(200)
    expect(await frame()).toBe(ESIGN_ORIGIN)
    expect(await frame(esign.env(), 'console-org-other')).toBeNull()
    expect(await frame(esign.env({ SUGER_MAIL_URL: undefined }))).toBeNull()

    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { version: 1, clientId: CLIENT_ID, enabled: false, confirmation: 'CONFIRM' })).status).toBe(200)
    expect(await frame()).toBeNull()
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { version: 2, clientId: CLIENT_ID, enabled: true, confirmation: 'CONFIRM' })).status).toBe(200)
    expect(await frame()).toBe(ESIGN_ORIGIN)

    // Stopped by the platform's refusal: nothing is framed until it runs again.
    esign.clients.get(CLIENT_ID)!.secret = 'cs_rotated'
    l.clock.time += 56 * 60_000
    const ready = await esignReadiness(l.db, esign.env(), l.orgId, () => l.clock.time)
    if (ready.state !== 'ready') throw new Error(ready.state)
    await expect(ready.client.me()).rejects.toMatchObject({ code: 'client_refused' })
    expect(await frame()).toBeNull()
  })

  it('reads a secret its key no longer opens as unreadable, alerts once a day, and asks for the secret again', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    expect((await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE)).status).toBe(200)
    // A new key that reuses the old version: caught by its fingerprint, never read as garbage.
    const changed = esign.env({ CAPTABLE_SEAL_KEY: `v1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))}` })
    expect(await connection(l, changed)).toMatchObject({ status: 'secret_unreadable', clientId: CLIENT_ID })
    expect((await esignReadiness(l.db, changed, l.orgId, () => l.clock.time)).state).toBe('secret_unreadable')
    l.clock.time += 60 * 60_000
    expect((await esignReadiness(l.db, changed, l.orgId, () => l.clock.time)).state).toBe('secret_unreadable')
    const alerts = await notices(l, 'ops.system_alert')
    expect(alerts.length).toBeGreaterThan(0)
    expect(new Set(alerts.map((alert) => alert.to)).size).toBe(alerts.length)
    for (const alert of alerts) expect(alert).toMatchObject({ kind: 'sealed_value_unreadable' })
    const kept = await call(l, changed, 'PUT', '/esign/connection', l.sa, { version: 1, clientId: CLIENT_ID, enabled: false, confirmation: 'CONFIRM' })
    expect(kept.status).toBe(400)
    expect(await kept.json()).toMatchObject({ error: { code: 'validation_failed', issues: [{ path: 'clientSecret' }] } })
    // A ring that adds a newer version still opens what the older one sealed.
    const rotated = esign.env({ CAPTABLE_SEAL_KEY: `${TEST_SEAL_KEY},v2:${btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))}` })
    expect(await connection(l, rotated)).toMatchObject({ status: 'connected' })
  })
})
