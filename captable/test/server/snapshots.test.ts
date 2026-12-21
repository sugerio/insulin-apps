import { afterEach, describe, expect, it } from 'vitest'
import { api, engine } from '../../src/app/shared/index.ts'
import { verifyManifest } from '../../src/app/server/lib/documents/freeze.ts'
import type { DocumentRow } from '../../src/app/server/lib/documents/types.ts'
import { ACME_TODAY, commit, errorOf, getJson, readHarness, type ReadHarness } from '../support/read-helpers.ts'

let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

let keys = 0
async function take(body: Record<string, unknown>, identity = harness!.owner, key = `snapshot-key-${++keys}`) {
  return harness!.api('POST', harness!.path('/snapshots'), identity, body, { 'Idempotency-Key': key })
}

describe('snapshots', () => {
  it('keeps the JSON as a frozen statement document, which verifies itself', async () => {
    harness = await readHarness()
    const response = await take({ asOfDate: '2026-09-30', kind: 'MONTH_END', note: 'September close' })
    expect(response.status).toBe(201)
    const snapshot = api.snapshotSchema.parse(await response.json())
    expect(snapshot).toMatchObject({ kind: 'MONTH_END', asOfDate: '2026-09-30', note: 'September close', engineVersion: engine.ENGINE_VERSION })

    const document = await harness.db.prepare('SELECT * FROM documents WHERE id = ?').bind(snapshot.documentId).first<DocumentRow>()
    expect(document).toMatchObject({ kind: 'STATEMENT', content_type: 'text/plain', source: 'generated', holder_visible: 0, sha256: snapshot.sha256 })
    expect(document!.frozen_at).not.toBeNull()
    expect(await verifyManifest(document!, [])).toBe(true)

    const full = await harness.api('GET', harness.path(`/snapshots/${snapshot.id}/full`), harness.reader)
    expect(full.status).toBe(200)
    expect(full.headers.get('Content-Type')).toBe('application/json')
    const bytes = new Uint8Array(await full.arrayBuffer())
    expect(engine.sha256Hex(new TextDecoder().decode(bytes))).toBe(snapshot.sha256)
    const json = api.capTableSnapshotSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
    expect(json).toMatchObject({ snapshotId: snapshot.id, asOfDate: '2026-09-30', ledgerSeq: snapshot.ledgerSeq, ledgerHeadHash: snapshot.ledgerHeadHash })
    // The file verifies itself: its state hashes to its replay hash, the one the summary names.
    expect(engine.sha256Hex(engine.canonicalJson(json.state))).toBe(json.replayHash)
    expect(snapshot.summary).toMatchObject({ replayHash: json.replayHash })
    // No names: the JSON carries ids and numbers only.
    expect(new TextDecoder().decode(bytes)).not.toMatch(/Synthetic Holder/)

    // Listed, newest first, and audited.
    await take({ asOfDate: ACME_TODAY, kind: 'ADHOC' })
    const list = await getJson<api.SnapshotList>(harness, harness.reader, '/snapshots')
    expect(list.items.map((item) => item.kind)).toEqual(['ADHOC', 'MONTH_END'])
    expect((await getJson<api.Snapshot>(harness, harness.reader, `/snapshots/${snapshot.id}`)).sha256).toBe(snapshot.sha256)
    const actions = (await harness.db.prepare("SELECT action, result FROM audit_events WHERE target_type = 'snapshot' ORDER BY id").all()).results
    expect(actions).toEqual([
      { action: 'snapshot.created', result: 'success' }, { action: 'export.snapshot', result: 'success' }, { action: 'snapshot.created', result: 'success' },
    ])
  })

  it('names the ledger it was computed from, so later writes never change it', async () => {
    harness = await readHarness()
    const snapshot = api.snapshotSchema.parse(await (await take({ asOfDate: ACME_TODAY, kind: 'ADHOC' })).json())
    await commit(harness, harness.owner, 'record-leave-of-absence', {
      stakeholderId: harness.id('S05'), startDate: '2026-10-01', endDate: null, returnGuaranteed: true,
    })
    const again = await getJson<api.Snapshot>(harness, harness.owner, `/snapshots/${snapshot.id}`)
    expect(again).toEqual(snapshot)
    const later = api.snapshotSchema.parse(await (await take({ asOfDate: ACME_TODAY, kind: 'ADHOC' })).json())
    expect(later.ledgerSeq).toBe(snapshot.ledgerSeq + 1)
  })

  it('refuses a future date, View-only people and a reused key, and replays the same request', async () => {
    harness = await readHarness()
    const future = await take({ asOfDate: '2026-10-22', kind: 'ADHOC' })
    expect(future.status).toBe(422)
    expect(errorOf(await future.json()).violations).toEqual([expect.objectContaining({ code: 'SNAPSHOT_DATE_IN_FUTURE' })])
    expect((await take({ asOfDate: ACME_TODAY, kind: 'ADHOC' }, harness.reader)).status).toBe(403)
    expect((await take({ asOfDate: ACME_TODAY, kind: 'MIGRATION_BASELINE' })).status).toBe(400)

    const first = await take({ asOfDate: ACME_TODAY, kind: 'YEAR_END' }, harness.owner, 'same-key-123')
    const replay = await take({ asOfDate: ACME_TODAY, kind: 'YEAR_END' }, harness.owner, 'same-key-123')
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(await first.json())
    expect(await harness.db.prepare('SELECT COUNT(*) AS n FROM cap_table_snapshots').first<number>('n')).toBe(1)
    const reused = await take({ asOfDate: '2026-09-30', kind: 'YEAR_END' }, harness.owner, 'same-key-123')
    expect(errorOf(await reused.json()).reason).toBe('idempotency_key_reused')
  })

  it('serves the JSON only while its bytes match, and never changes a snapshot', async () => {
    harness = await readHarness()
    const snapshot = api.snapshotSchema.parse(await (await take({ asOfDate: ACME_TODAY, kind: 'EXPORT' })).json())
    await expect(harness.db.prepare("UPDATE cap_table_snapshots SET note = 'x' WHERE id = ?").bind(snapshot.id).run()).rejects.toThrow(/immutable/)
    await expect(harness.db.prepare('DELETE FROM cap_table_snapshots WHERE id = ?').bind(snapshot.id).run()).rejects.toThrow(/immutable/)
    await expect(harness.db.prepare(
      `INSERT INTO cap_table_snapshots (id, org_id, kind, as_of_date, ledger_seq, engine_version, summary, document_id, sha256, created_at)
       SELECT ?, org_id, 'ADHOC', as_of_date, ledger_seq, engine_version, summary, document_id, ?, created_at FROM cap_table_snapshots WHERE id = ?`,
    ).bind(crypto.randomUUID(), 'ab'.repeat(32), snapshot.id).run()).rejects.toThrow(/STATEMENT with its SHA-256/)

    // Damaged bytes: refused, with an error audited and nothing counted as delivered.
    await harness.db.prepare('DROP TRIGGER document_blobs_append_only_update').run()
    await harness.db.prepare('UPDATE document_blobs SET bytes = zeroblob(length(bytes)) WHERE document_id = ?').bind(snapshot.documentId).run()
    const damaged = await harness.api('GET', harness.path(`/snapshots/${snapshot.id}/full`), harness.owner)
    expect(damaged.status).toBe(500)
    expect(await harness.db.prepare("SELECT reason FROM audit_events WHERE action = 'export.snapshot'").first<string>('reason')).toBe('digest_mismatch')
    expect((await harness.api('GET', harness.path(`/snapshots/${crypto.randomUUID()}/full`), harness.owner)).status).toBe(404)
    expect((await harness.api('GET', harness.path('/snapshots/not-a-uuid'), harness.owner)).status).toBe(404)
  })

  it('counts the full JSON as an export', async () => {
    harness = await readHarness()
    const snapshot = api.snapshotSchema.parse(await (await take({ asOfDate: ACME_TODAY, kind: 'ADHOC' })).json())
    for (let index = 0; index < 10; index += 1) {
      expect((await harness.api('GET', harness.path(`/snapshots/${snapshot.id}/full`), harness.owner)).status).toBe(200)
    }
    const refused = await harness.api('GET', harness.path(`/snapshots/${snapshot.id}/full`), harness.owner)
    expect(refused.status).toBe(429)
    expect(await harness.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'export.snapshot'").first<number>('n')).toBe(10)
  })
})
