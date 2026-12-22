import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { esignReadiness, type EsignEnv } from '../../src/app/server/lib/esign/connection.ts'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import { alertRingProblem, resealValues, sealedValues } from '../../src/app/server/lib/sealed-values.ts'
import { keyRingOf, open } from '../../src/app/server/lib/seal.ts'
import { appRequestWithDatabase } from '../support/server-harness.ts'
import { ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'
import { CLIENT_ID, CLIENT_SECRET, FakeEsign, TEST_SEAL_KEY } from '../support/fake-esign.ts'

// The values Cap Table keeps sealed (lib/sealed-values.ts): re-sealed to a newer key version by housekeeping, counted per
// version on the System page, a ring that's missing or malformed alerted, and Needs attention while one won't open.

const keyOf = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)))
/** The test ring with a second, newer key: what the operator sets to rotate. */
const ROTATED = `${TEST_SEAL_KEY},v2:${keyOf(9)}`
const SAVE = { version: 0, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, enabled: true, confirmation: 'CONFIRM' }

function call(l: LedgerHarness, env: EsignEnv, method: string, path: string, identity = l.sa, body?: unknown) {
  return appRequestWithDatabase(l.db, l.path(path), {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, identity, env)
}

async function json<T>(response: Promise<Response>): Promise<T> {
  const answered = await response
  expect(answered.status, await answered.clone().text()).toBe(200)
  return await answered.json() as T
}

async function row(l: LedgerHarness) {
  return (await l.db.prepare('SELECT * FROM esign_connections WHERE org_id = ?').bind(l.orgId).first<Record<string, unknown>>())!
}

async function connected() {
  const l = await ledgerHarness()
  const esign = new FakeEsign()
  await json(call(l, esign.env(), 'PUT', '/esign/connection', l.sa, SAVE))
  return { l, esign }
}

async function attention(l: LedgerHarness, env: EsignEnv) {
  const dashboard = await json<api.DashboardResponse>(call(l, env, 'GET', '/dashboard', l.ro))
  return dashboard.needsAttention.filter((item) => item.kind === 'ESIGN_STOPPED' || item.kind === 'SEALED_VALUE_UNREADABLE')
}

describe('sealed values', () => {
  it('are re-sealed to the newer key once the operator adds one, and the older version then holds none', async () => {
    const { l, esign } = await connected()
    expect(await sealedValues(l.db, TEST_SEAL_KEY)).toEqual({ ring: 'ok', currentVersion: 1, byVersion: [{ version: 1, count: 2 }], unreadable: 0 })
    expect((await json<api.SystemStatus>(call(l, esign.env({ CAPTABLE_SEAL_KEY: ROTATED }), 'GET', '/system'))).sealedValues)
      .toEqual({ ring: 'ok', currentVersion: 2, byVersion: [{ version: 1, count: 2 }], unreadable: 0 })

    await runTick({ db: l.db, env: esign.env({ CAPTABLE_SEAL_KEY: ROTATED }), config: l.config, now: () => l.clock.time, budget: { left: () => true } })
    expect(await row(l)).toMatchObject({ secret_key_version: 2, token_ciphertext: null, token_key_version: null })
    expect(await sealedValues(l.db, ROTATED)).toEqual({ ring: 'ok', currentVersion: 2, byVersion: [{ version: 2, count: 1 }], unreadable: 0 })
    // The old key can go: the secret opens with the newer one alone, and Esign is reached again.
    const onlyNew = `v2:${keyOf(9)}`
    const ready = await esignReadiness(l.db, esign.env({ CAPTABLE_SEAL_KEY: onlyNew }), l.orgId, () => l.clock.time)
    expect(ready.state).toBe('ready')
    if (ready.state === 'ready') expect((await ready.client.me()).organizationId).toBeTruthy()
    expect(await resealValues(l.db, onlyNew)).toEqual({ resealed: 0, tokensDropped: 0 })
    expect(await attention(l, esign.env({ CAPTABLE_SEAL_KEY: onlyNew }))).toEqual([])
  })

  it('never re-seals a secret the ring can\'t open, and count it until an app admin enters it again', async () => {
    const { l, esign } = await connected()
    // A new key reusing v1: the saved secret's fingerprint no longer matches.
    const reused = `v1:${keyOf(8)},v2:${keyOf(9)}`
    const before = await row(l)
    expect(await resealValues(l.db, reused)).toEqual({ resealed: 0, tokensDropped: 1 })
    expect(await row(l)).toMatchObject({ secret_ciphertext: before.secret_ciphertext, secret_key_version: 1 })
    expect(await sealedValues(l.db, reused)).toEqual({ ring: 'ok', currentVersion: 2, byVersion: [{ version: 1, count: 1 }], unreadable: 1 })
    expect(await attention(l, esign.env({ CAPTABLE_SEAL_KEY: reused }))).toEqual([{ kind: 'SEALED_VALUE_UNREADABLE', count: 1, dueDate: null, href: '/company#esign' }])

    await json(call(l, esign.env({ CAPTABLE_SEAL_KEY: reused }), 'PUT', '/esign/connection', l.sa, { ...SAVE, version: 1 }))
    expect(await sealedValues(l.db, reused)).toEqual({ ring: 'ok', currentVersion: 2, byVersion: [{ version: 2, count: 2 }], unreadable: 0 })
    expect(await attention(l, esign.env({ CAPTABLE_SEAL_KEY: reused }))).toEqual([])
  })

  it('never overwrite a secret an app admin saved while housekeeping was re-sealing it', async () => {
    const { l, esign } = await connected()
    let raced = false
    // Between housekeeping's read and its write, an app admin saves a new secret.
    const racing = new Proxy(l.db, {
      get(target, property) {
        if (property !== 'prepare') {
          const value = Reflect.get(target, property) as unknown
          return typeof value === 'function' ? value.bind(target) : value
        }
        return (sql: string) => {
          const statement = target.prepare(sql)
          if (!sql.includes('WHERE org_id = ? AND secret_ciphertext = ? AND secret_key_version = ?')) return statement
          return {
            bind: (...values: unknown[]) => ({
              run: async () => {
                raced = true
                esign.clients.get(CLIENT_ID)!.secret = 'cs_saved_meanwhile'
                await json(call(l, esign.env({ CAPTABLE_SEAL_KEY: ROTATED }), 'PUT', '/esign/connection', l.sa, { ...SAVE, version: 1, clientSecret: 'cs_saved_meanwhile' }))
                return statement.bind(...values).run()
              },
            }),
          }
        }
      },
    })
    expect(await resealValues(racing, ROTATED)).toEqual({ resealed: 0, tokensDropped: 1 })
    expect(raced).toBe(true)
    const saved = await row(l)
    expect(saved).toMatchObject({ secret_key_version: 2, config_version: 2 })
    const ring = await keyRingOf(ROTATED)
    expect(await open(ring, 'esign-client', l.orgId, {
      ciphertext: saved.secret_ciphertext as string, keyVersion: 2, keyFingerprint: saved.secret_key_fingerprint as string,
    })).toBe('cs_saved_meanwhile')
  })

  it('say when the key ring is missing or malformed, once a company-local day, to the companies that keep one', async () => {
    const empty = await ledgerHarness()
    await alertRingProblem(empty.db, undefined, empty.clock.time)
    expect(await empty.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE type = 'ops.system_alert'").first('n')).toBe(0)

    const { l, esign } = await connected()
    const alerts = () => l.db.prepare("SELECT to_email, params FROM notifications WHERE type = 'ops.system_alert' ORDER BY created_at").all<{ to_email: string; params: string }>()
    await alertRingProblem(l.db, TEST_SEAL_KEY, l.clock.time)
    expect((await alerts()).results).toEqual([])
    for (const ring of [undefined, 'v1:not-a-key', `${TEST_SEAL_KEY},v1:${keyOf(9)}`]) await alertRingProblem(l.db, ring, l.clock.time)
    const first = (await alerts()).results
    expect(first.length).toBeGreaterThan(0)
    for (const alert of first) expect(JSON.parse(alert.params)).toMatchObject({ kind: 'seal_key_invalid', organization: 'Acme Robotics' })
    l.clock.time += 60 * 60_000
    await alertRingProblem(l.db, undefined, l.clock.time)
    expect((await alerts()).results).toHaveLength(first.length)
    l.clock.time += 86_400_000
    await alertRingProblem(l.db, undefined, l.clock.time)
    expect((await alerts()).results).toHaveLength(first.length * 2)

    expect((await json<api.SystemStatus>(call(l, esign.env({ CAPTABLE_SEAL_KEY: 'v1:not-a-key' }), 'GET', '/system'))).sealedValues)
      .toEqual({ ring: 'invalid', currentVersion: null, byVersion: [{ version: 1, count: 2 }], unreadable: 1 })
    expect((await json<api.SystemStatus>(call(l, esign.env({ CAPTABLE_SEAL_KEY: undefined }), 'GET', '/system'))).sealedValues.ring).toBe('missing')
    expect(await attention(l, esign.env({ CAPTABLE_SEAL_KEY: undefined }))).toEqual([{ kind: 'SEALED_VALUE_UNREADABLE', count: 1, dueDate: null, href: '/company#esign' }])
  })

  it('put a stopped connection in Needs attention while sending is on', async () => {
    const { l, esign } = await connected()
    expect(await attention(l, esign.env())).toEqual([])
    esign.clients.get(CLIENT_ID)!.secret = 'cs_rotated'
    l.clock.time += 56 * 60_000
    const ready = await esignReadiness(l.db, esign.env(), l.orgId, () => l.clock.time)
    if (ready.state !== 'ready') throw new Error(ready.state)
    await expect(ready.client.me()).rejects.toMatchObject({ code: 'client_refused' })
    expect(await attention(l, esign.env())).toEqual([{ kind: 'ESIGN_STOPPED', count: 1, dueDate: null, href: '/company#esign' }])
    // Turned off, it no longer needs anyone.
    await json(call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { version: 1, clientId: CLIENT_ID, enabled: false, confirmation: 'CONFIRM' }))
    expect(await attention(l, esign.env())).toEqual([])
  })
})
