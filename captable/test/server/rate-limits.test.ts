import { afterEach, describe, expect, it } from 'vitest'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import { DocumentStore } from '../../src/app/server/lib/documents/store.ts'
import { sha256Hex } from '../../src/app/server/lib/crypto.ts'
import { ledgerHarness } from '../support/ledger-helpers.ts'
import { ACME_NOW, addDocument, errorOf, holderIdentity, readHarness, SEED_USER_ID, type ReadHarness } from '../support/read-helpers.ts'

let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

// ACME_NOW is on the hour: 20:00:00 UTC, so the minute and the hour both reset in a known number of seconds.
const SECONDS_TO_MINUTE = 60
const SECONDS_TO_HOUR = 3600

async function storedDocument(holderId?: string) {
  const id = await addDocument(harness!.db, harness!.orgId, 'GRANT_AGREEMENT', { holderVisible: holderId !== undefined })
  await new DocumentStore(harness!.db).put(harness!.orgId, id, new Uint8Array(2048).fill(3))
  if (holderId) {
    await harness!.db.prepare(
      `INSERT INTO document_links (id, org_id, document_id, role, stakeholder_id, created_by, created_at) VALUES (?, ?, ?, 'AGREEMENT', ?, ?, ?)`,
    ).bind(crypto.randomUUID(), harness!.orgId, id, holderId, SEED_USER_ID, ACME_NOW - 1000).run()
  }
  return id
}

async function audits(action: string) {
  return harness!.db.prepare('SELECT COUNT(*) AS n FROM audit_events WHERE action = ?').bind(action).first<number>('n')
}

async function refusal(response: Response) {
  const body = await response.json() as { error?: { message?: string } }
  return { status: response.status, retryAfter: response.headers.get('Retry-After'), message: body.error?.message, ...errorOf(body) }
}

describe('download limits', () => {
  it('lets each person download 60 times a minute, and audits only what it delivers', async () => {
    harness = await readHarness()
    const id = await storedDocument()
    const download = (identity: Record<string, string>) => harness!.api('GET', harness!.path(`/documents/${id}/download`), identity)
    for (let index = 0; index < 60; index += 1) expect((await download(harness.owner)).status).toBe(200)
    // A HEAD reads no bytes and counts nothing.
    expect((await harness.api('HEAD', harness.path(`/documents/${id}/download`), harness.owner)).status).toBe(200)
    expect(await refusal(await download(harness.owner))).toMatchObject({
      status: 429, code: 'rate_limited', retryAfter: String(SECONDS_TO_MINUTE),
    })
    expect(await audits('document.download')).toBe(60)
    // Another person has their own count.
    expect((await download(harness.admin)).status).toBe(200)
    // The counter keeps a hash of the person, never their id.
    const keys = (await harness.db.prepare('SELECT DISTINCT key_hash FROM rate_counters').all<{ key_hash: string }>()).results.map((row) => row.key_hash)
    expect(keys.sort()).toEqual([await sha256Hex('admin-user'), await sha256Hex('owner-user')].sort())
  })

  it('counts a View-only download as an export too', async () => {
    harness = await readHarness()
    const id = await storedDocument()
    for (let index = 0; index < 10; index += 1) {
      expect((await harness.api('GET', harness.path(`/documents/${id}/download`), harness.reader)).status).toBe(200)
    }
    const refused = await refusal(await harness.api('GET', harness.path(`/documents/${id}/download`), harness.reader))
    expect(refused).toMatchObject({ status: 429, code: 'rate_limited', retryAfter: String(SECONDS_TO_MINUTE) })
    expect(refused.message).toMatch(/exports/)
    // A report export is refused for the same window.
    expect((await harness.api('GET', harness.path('/reports/stakeholders?format=csv'), harness.reader)).status).toBe(429)
  })

  it('counts a holder\'s downloads', async () => {
    harness = await readHarness({ emails: { S04: 'first@example.test' } })
    const id = await storedDocument(harness.id('S04'))
    const holder = holderIdentity('first@example.test')
    expect((await harness.api('GET', `/api/portal/documents/${id}/download`, holder)).status).toBe(200)
    expect(await harness.db.prepare("SELECT scope, count FROM rate_counters").all()).toMatchObject({ results: [{ scope: 'download', count: 1 }] })
  })
})

describe('export limits', () => {
  it('allows 10 report exports a minute and 100 an hour', async () => {
    harness = await readHarness()
    const exportReport = () => harness!.api('GET', harness!.path('/reports/stakeholders?format=csv'), harness!.owner)
    for (let index = 0; index < 10; index += 1) expect((await exportReport()).status).toBe(200)
    expect(await refusal(await exportReport())).toMatchObject({ status: 429, code: 'rate_limited', retryAfter: String(SECONDS_TO_MINUTE) })
    expect(await audits('export.stakeholders')).toBe(10)

    // The hour's window: full, it asks for the rest of the hour.
    const keyHash = await sha256Hex('owner-user')
    await harness.db.prepare("UPDATE rate_counters SET count = 100 WHERE scope = 'export' AND key_hash = ? AND bucket LIKE 'h:%'").bind(keyHash).run()
    await harness.db.prepare("DELETE FROM rate_counters WHERE scope = 'export' AND bucket LIKE 'm:%'").run()
    expect(await refusal(await exportReport())).toMatchObject({ status: 429, retryAfter: String(SECONDS_TO_HOUR) })
    expect(await audits('export.stakeholders')).toBe(10)
  })
})

describe('housekeeping', () => {
  it('deletes counter windows over two days old', async () => {
    const l = await ledgerHarness()
    const keyHash = 'ab'.repeat(32)
    await l.db.batch([
      l.db.prepare("INSERT INTO rate_counters (scope, key_hash, bucket, count, updated_at) VALUES ('download', ?, 'm:1', 3, ?)").bind(keyHash, l.clock.time - 3 * 86_400_000),
      l.db.prepare("INSERT INTO rate_counters (scope, key_hash, bucket, count, updated_at) VALUES ('export', ?, 'h:2', 1, ?)").bind(keyHash, l.clock.time - 86_400_000),
    ])
    await runTick({ db: l.db, env: {} as never, config: l.config, now: () => l.clock.time, budget: { left: () => true } })
    expect((await l.db.prepare('SELECT bucket FROM rate_counters').all<{ bucket: string }>()).results).toEqual([{ bucket: 'h:2' }])
  })
})
