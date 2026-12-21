import { afterEach, describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { frozenManifest, verifyManifest } from '../../src/app/server/lib/documents/freeze.ts'
import { DocumentStore } from '../../src/app/server/lib/documents/store.ts'
import { getImportLinks, getLinks } from '../../src/app/server/lib/documents/model.ts'
import type { DocumentImportLinkRow, DocumentLinkRow, DocumentRow } from '../../src/app/server/lib/documents/types.ts'
import {
  addDocument, commit, errorOf, getJson, holderIdentity, holderName, readHarness, SEED_USER_ID, type ReadHarness,
} from '../support/read-helpers.ts'

let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

const BATCH = '99999999-9999-4999-8999-999999999999'
const noTargets = {
  security_id: null, stakeholder_id: null, stock_plan_id: null, stock_class_id: null, valuation_id: null,
  exercise_request_id: null, transaction_id: null,
}

function row(overrides: Partial<DocumentRow>): DocumentRow {
  return {
    id: '11111111-1111-4111-8111-111111111111', org_id: '22222222-2222-4222-8222-222222222222', filename: 'Board consent.pdf',
    content_type: 'application/pdf', byte_size: 1234, sha256: 'ab'.repeat(32), kind: 'BOARD_CONSENT', source: 'upload',
    holder_visible: 0, holder_published_at: null, holder_published_by: null, collection_id: null, version_label: 'Signed',
    supersedes_document_id: null, description: 'Consent of the board', source_created_at: null, uploaded_by: 'user-1',
    created_at: 1_790_000_000_000, updated_at: 0, archived_at: null, version: 1, pulley_id: null, frozen_at: 1_790_000_500_000,
    frozen_manifest_sha256: null, import_batch_id: null, ...overrides,
  }
}

async function link(documentId: string, target: { column: string; id: string }, createdAt: number, role = 'AGREEMENT') {
  const id = crypto.randomUUID()
  await harness!.db.prepare(
    `INSERT INTO document_links (id, org_id, document_id, role, ${target.column}, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, harness!.orgId, documentId, role, target.id, SEED_USER_ID, createdAt).run()
  return id
}

async function importLink(documentId: string, createdAt: number, role = 'EVIDENCE') {
  const id = crypto.randomUUID()
  await harness!.db.prepare(
    `INSERT INTO document_import_links (id, org_id, document_id, role, import_batch_id, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, harness!.orgId, documentId, role, BATCH, SEED_USER_ID, createdAt).run()
  return id
}

async function documentOf(id: string, identity = harness!.owner) {
  return getJson<api.DocumentDetail>(harness!, identity, `/documents/${id}`)
}

async function failure(response: Response) {
  return { status: response.status, ...errorOf(await response.json()) }
}

describe('the frozen manifest', () => {
  // Hashes computed by the earlier Cap Table's frozenManifest on these same fixtures: a document frozen there must
  // check out here.
  it('gives the earlier app\'s manifest for the same inputs, with and without import provenance', async () => {
    const links: DocumentLinkRow[] = [
      { ...noTargets, id: '33333333-3333-4333-8333-333333333332', role: 'CONSENT', security_id: '44444444-4444-4444-8444-444444444444', created_by: 'user-1', created_at: 1_790_000_100_000, revoked_at: null, revoke_reason: null },
      { ...noTargets, id: '33333333-3333-4333-8333-333333333331', role: 'EVIDENCE', stakeholder_id: '55555555-5555-4555-8555-555555555555', created_by: null, created_at: 1_790_000_200_000, revoked_at: null, revoke_reason: null },
      { ...noTargets, id: '33333333-3333-4333-8333-333333333333', role: 'ATTACHMENT', stock_plan_id: '66666666-6666-4666-8666-666666666666', created_by: 'user-1', created_at: 1_790_000_300_000, revoked_at: 1_790_000_400_000, revoke_reason: 'Wrong plan' },
      { ...noTargets, id: '33333333-3333-4333-8333-333333333330', role: 'NOTICE', valuation_id: '77777777-7777-4777-8777-777777777777', created_by: 'user-1', created_at: 1_790_000_600_000, revoked_at: null, revoke_reason: null },
    ]
    expect(await frozenManifest(row({}), links)).toBe('31f624363efbcefc50996a9b2951144f5ed585599fbbcaa0179761c124382c65')

    const imported = row({
      id: '88888888-8888-4888-8888-888888888888', filename: 'Grant agreement (migrated).pdf', kind: 'GRANT_AGREEMENT', source: 'pulley',
      version_label: null, description: null, source_created_at: 1_700_000_000_000, uploaded_by: null, created_at: 1_780_000_000_000,
      pulley_id: 'pulley-doc-17', import_batch_id: BATCH, frozen_at: 1_780_000_000_000,
    })
    const securityLink: DocumentLinkRow = { ...noTargets, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', role: 'AGREEMENT', security_id: '44444444-4444-4444-8444-444444444444', created_by: 'user-2', created_at: 1_780_000_000_000, revoked_at: null, revoke_reason: null }
    const importLinks: DocumentImportLinkRow[] = [
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', role: 'EVIDENCE', import_batch_id: BATCH, created_by: 'user-2', created_at: 1_780_000_000_000, revoked_at: null, revoke_reason: null },
      { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', role: 'REPORT', import_batch_id: BATCH, created_by: 'user-2', created_at: 1_779_000_000_000, revoked_at: 1_779_500_000_000, revoke_reason: 'Superseded' },
    ]
    const manifest = await frozenManifest(imported, [securityLink], importLinks)
    expect(manifest).toBe('be959183de0babd62b964bc6086bf44be827072b5b1bc992b0e48e05a0054561')
    expect(await verifyManifest({ ...imported, frozen_manifest_sha256: manifest }, [securityLink], importLinks)).toBe(true)
    // The import links count: without them, or with another batch, it is another manifest.
    expect(await frozenManifest(imported, [securityLink])).not.toBe(manifest)
    expect(await frozenManifest({ ...imported, import_batch_id: 'another-batch' }, [securityLink], importLinks)).not.toBe(manifest)
  })
})

describe('freezing a document', () => {
  it('makes the details and the live links final; later links come after it and are revoked once', async () => {
    harness = await readHarness()
    const id = await addDocument(harness.db, harness.orgId, 'BOARD_CONSENT')
    const captured = await link(id, { column: 'security_id', id: harness.id('OPT-1') }, Date.now() - 1000)
    const before = await documentOf(id)

    const frozen = await harness.api('POST', harness.path(`/documents/${id}/freeze`), harness.owner, { version: before.version })
    expect(frozen.status).toBe(200)
    const body = api.documentSchema.parse(await frozen.json())
    expect(body).toMatchObject({ frozenAt: Date.now(), version: before.version + 1 })
    expect(body.links).toMatchObject([{ id: captured, capturedAtFreeze: true }])
    const stored = await harness.db.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first<DocumentRow>()
    expect(stored!.frozen_manifest_sha256).toBe(body.frozenManifestSha256)
    expect(await verifyManifest(stored!, await getLinks(harness.db, harness.orgId, id), await getImportLinks(harness.db, harness.orgId, id))).toBe(true)
    expect(await harness.db.prepare("SELECT details FROM audit_events WHERE action = 'document.freeze' AND target_id = ?").bind(id).first<string>('details'))
      .toContain(body.frozenManifestSha256!)

    // Freezing again answers it as it is.
    const again = await harness.api('POST', harness.path(`/documents/${id}/freeze`), harness.owner, { version: body.version })
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ frozenAt: body.frozenAt, version: body.version })

    // Details are final; the folder and archiving aren't.
    const rename = await harness.api('PATCH', harness.path(`/documents/${id}`), harness.owner, { version: body.version, filename: 'Renamed.pdf' })
    expect(await failure(rename)).toMatchObject({ status: 422, violations: [{ code: 'DOCUMENT_FROZEN' }] })
    const archive = await harness.api('PATCH', harness.path(`/documents/${id}`), harness.owner, { version: body.version, archived: true })
    expect(archive.status).toBe(200)

    // A link captured at the freeze is permanent.
    const revokeCaptured = await harness.api('POST', harness.path(`/documents/${id}/links/${captured}/revoke`), harness.owner, { reason: 'Wrong grant' })
    expect(await failure(revokeCaptured)).toMatchObject({ status: 422, violations: [{ code: 'LINK_PERMANENT' }] })

    // A later link comes after the freeze, even with a clock behind it, and is revoked once, with a reason.
    const added = await harness.api('POST', harness.path(`/documents/${id}/links`), harness.owner, {
      role: 'ATTACHMENT', target: { type: 'stock_plan', id: harness.id('plan:P1') },
    })
    expect(added.status).toBe(200)
    const later = api.documentSchema.parse(await added.json()).links.find((item) => item.targetType === 'stock_plan')!
    expect(later.createdAt).toBeGreaterThan(body.frozenAt!)
    expect(later.capturedAtFreeze).toBe(false)
    const revoked = await harness.api('POST', harness.path(`/documents/${id}/links/${later.id}/revoke`), harness.owner, { reason: 'Linked by mistake' })
    expect(revoked.status).toBe(200)
    const twice = await harness.api('POST', harness.path(`/documents/${id}/links/${later.id}/revoke`), harness.owner, { reason: 'Again' })
    expect(await failure(twice)).toMatchObject({ status: 422, violations: [{ code: 'LINK_PERMANENT' }] })
    // The manifest still checks out: only what the freeze captured is in it.
    const after = await harness.db.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first<DocumentRow>()
    expect(await verifyManifest(after!, await getLinks(harness.db, harness.orgId, id))).toBe(true)
  })

  it('refuses a stale version, and a document someone can\'t open', async () => {
    harness = await readHarness()
    const id = await addDocument(harness.db, harness.orgId, 'OTHER')
    const stale = await harness.api('POST', harness.path(`/documents/${id}/freeze`), harness.owner, { version: 7 })
    expect(await failure(stale)).toMatchObject({ status: 409, reason: 'stale_version' })
    const reader = await harness.api('POST', harness.path(`/documents/${id}/freeze`), harness.reader, { version: 1 })
    expect(reader.status).toBe(403)
    const archive = await addDocument(harness.db, harness.orgId, 'IMPORT_ARCHIVE')
    const editor = await harness.api('POST', harness.path(`/documents/${archive}/freeze`), harness.editor, { version: 1 })
    expect(editor.status).toBe(404)
  })

  it('freezes a document a command relies on, in the command\'s own batch', async () => {
    harness = await readHarness()
    const id = await addDocument(harness.db, harness.orgId, 'OTHER')
    const earlier = await link(id, { column: 'stakeholder_id', id: harness.id('S05') }, Date.now() - 5000, 'EVIDENCE')
    const result = await commit(harness, harness.owner, 'record-leave-of-absence', {
      stakeholderId: harness.id('S05'), startDate: '2026-10-01', endDate: null, returnGuaranteed: true, documentIds: [id],
    })
    const document = await documentOf(id)
    expect(document.frozenAt).not.toBeNull()
    expect(document.links.map((item) => [item.id === earlier ? 'earlier' : item.targetType, item.capturedAtFreeze]).sort()).toEqual([
      ['earlier', true], ['transaction', true],
    ])
    expect(document.links.find((item) => item.targetType === 'transaction')!.targetId).toBe(result.transactions[0]!.id)
    const stored = await harness.db.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first<DocumentRow>()
    expect(await verifyManifest(stored!, await getLinks(harness.db, harness.orgId, id))).toBe(true)

    // A second command adds its link after the freeze, which leaves the manifest as it was.
    const manifest = stored!.frozen_manifest_sha256
    await commit(harness, harness.owner, 'record-leave-of-absence', {
      stakeholderId: harness.id('S04'), startDate: '2026-10-02', endDate: null, returnGuaranteed: true, documentIds: [id],
    })
    const again = await documentOf(id)
    expect(again.frozenManifestSha256).toBe(manifest)
    expect(again.links.filter((item) => !item.capturedAtFreeze)).toHaveLength(1)
  })

  it('keeps the freeze in the database itself', async () => {
    harness = await readHarness()
    const db = harness.db
    const id = await addDocument(db, harness.orgId, 'OTHER')
    const captured = await link(id, { column: 'security_id', id: harness.id('OPT-1') }, 1_000)
    const importId = await importLink(id, 1_000)
    await expect(db.prepare("UPDATE documents SET frozen_at = 2000, version = version + 1 WHERE id = ?").bind(id).run())
      .rejects.toThrow(/time and manifest together/)
    await db.prepare("UPDATE documents SET frozen_at = 2000, frozen_manifest_sha256 = ?, version = version + 1 WHERE id = ?").bind('cd'.repeat(32), id).run()
    for (const sql of [
      "UPDATE documents SET filename = 'Other.pdf', version = version + 1 WHERE id = ?",
      "UPDATE documents SET frozen_at = 3000, version = version + 1 WHERE id = ?",
      "UPDATE documents SET frozen_at = NULL, frozen_manifest_sha256 = NULL, version = version + 1 WHERE id = ?",
    ]) await expect(db.prepare(sql).bind(id).run(), sql).rejects.toThrow(/final|together/)
    await expect(db.prepare("UPDATE documents SET import_batch_id = 'other', version = version + 1 WHERE id = ?").bind(id).run())
      .rejects.toThrow(/immutable/)
    await expect(db.prepare("UPDATE document_links SET revoked_at = 3000, revoked_by = ?, revoke_reason = 'x' WHERE id = ?").bind(SEED_USER_ID, captured).run())
      .rejects.toThrow(/permanent/)
    await expect(db.prepare("UPDATE document_import_links SET revoked_at = 3000, revoked_by = ?, revoke_reason = 'x' WHERE id = ?").bind(SEED_USER_ID, importId).run())
      .rejects.toThrow(/permanent/)
    await expect(link(id, { column: 'security_id', id: harness.id('OPT-2') }, 2_000)).rejects.toThrow(/after the freeze/)
    await expect(importLink(id, 2_000)).rejects.toThrow(/after the freeze/)
    const later = await importLink(id, 2_001, 'REPORT')
    await expect(db.prepare("UPDATE document_import_links SET import_batch_id = 'other' WHERE id = ?").bind(later).run()).rejects.toThrow(/immutable/)
    await expect(db.prepare('DELETE FROM document_import_links WHERE id = ?').bind(later).run()).rejects.toThrow(/never deleted/)
    await db.prepare("UPDATE document_import_links SET revoked_at = 3000, revoked_by = ?, revoke_reason = 'Superseded' WHERE id = ?").bind(SEED_USER_ID, later).run()
    await expect(db.prepare("UPDATE document_import_links SET revoke_reason = 'Again' WHERE id = ?").bind(later).run()).rejects.toThrow(/revoked link/)

    const folder = crypto.randomUUID()
    await db.prepare(
      "INSERT INTO document_collections (id, org_id, kind, name, source, created_at, updated_at, restricted_to_admins) VALUES (?, ?, 'FOLDER', 'Migration', 'pulley', 1, 1, 1)",
    ).bind(folder, harness.orgId).run()
    await expect(db.prepare('UPDATE document_collections SET restricted_to_admins = 0, version = version + 1 WHERE id = ?').bind(folder).run())
      .rejects.toThrow(/never change/)
    await expect(db.prepare(
      "INSERT INTO document_collections (id, org_id, kind, name, source, created_at, updated_at, restricted_to_admins) VALUES (?, ?, 'FOLDER', 'Bad', 'app', 1, 1, 2)",
    ).bind(crypto.randomUUID(), harness.orgId).run()).rejects.toThrow(/malformed/)
  })

  it('leaves the links of a frozen document where they are when their holder is merged', async () => {
    harness = await readHarness()
    const frozen = await addDocument(harness.db, harness.orgId, 'OTHER')
    const open = await addDocument(harness.db, harness.orgId, 'OTHER')
    const frozenLink = await link(frozen, { column: 'stakeholder_id', id: harness.id('S05') }, Date.now() - 5000)
    const openLink = await link(open, { column: 'stakeholder_id', id: harness.id('S05') }, Date.now() - 5000)
    const response = await harness.api('POST', harness.path(`/documents/${frozen}/freeze`), harness.owner, { version: 1 })
    expect(response.status).toBe(200)
    const merged = await commit(harness, harness.owner, 'merge-stakeholders', {
      mergedStakeholderId: harness.id('S05'), survivingStakeholderId: harness.id('S04'), reason: 'Duplicate record',
      confirmation: holderName('S05'),
    })
    const holderOf = (id: string) => harness!.db.prepare('SELECT stakeholder_id FROM document_links WHERE id = ?').bind(id).first<string>('stakeholder_id')
    expect(await holderOf(frozenLink)).toBe(harness.id('S05'))
    expect(await holderOf(openLink)).toBe(harness.id('S04'))
    const stored = await harness.db.prepare('SELECT * FROM documents WHERE id = ?').bind(frozen).first<DocumentRow>()
    expect(await verifyManifest(stored!, await getLinks(harness.db, harness.orgId, frozen))).toBe(true)

    // Once the moved link is frozen in its new place, the merge can no longer be undone.
    expect((await harness.api('POST', harness.path(`/documents/${open}/freeze`), harness.owner, { version: 1 })).status).toBe(200)
    const preview = await getJson<api.ReversalPreview>(harness, harness.owner, `/commands/${merged.commandId}/reversal-preview`)
    expect(preview.blocked).toBe(true)
    expect(preview.violations).toContainEqual(expect.objectContaining({ code: 'STAKEHOLDER_UNMERGE_BLOCKED', message: expect.stringContaining('frozen') }))
  })
})

describe('documents only app admins open', () => {
  async function adminsOnlyDocuments() {
    const evidence = await addDocument(harness!.db, harness!.orgId, 'GRANT_AGREEMENT', { holderVisible: true })
    await link(evidence, { column: 'stakeholder_id', id: harness!.id('S04') }, Date.now() - 5000)
    const evidenceLink = await importLink(evidence, Date.now() - 4000)
    const archive = await addDocument(harness!.db, harness!.orgId, 'IMPORT_ARCHIVE')
    const folder = crypto.randomUUID()
    await harness!.db.prepare(
      "INSERT INTO document_collections (id, org_id, kind, name, source, created_at, updated_at, restricted_to_admins) VALUES (?, ?, 'FOLDER', 'Migration', 'pulley', 1, 1, 1)",
    ).bind(folder, harness!.orgId).run()
    const filed = await addDocument(harness!.db, harness!.orgId, 'OTHER', { holderVisible: true })
    await harness!.db.prepare('UPDATE documents SET collection_id = ?, version = version + 1 WHERE id = ?').bind(folder, filed).run()
    await link(filed, { column: 'stakeholder_id', id: harness!.id('S04') }, Date.now() - 5000)
    const plain = await addDocument(harness!.db, harness!.orgId, 'OTHER')
    // The holder's own document, beside them: it downloads, so a refusal of the others is theirs alone.
    const mine = await addDocument(harness!.db, harness!.orgId, 'GRANT_AGREEMENT', { holderVisible: true })
    await link(mine, { column: 'stakeholder_id', id: harness!.id('S04') }, Date.now() - 5000)
    // 2048 bytes, the size addDocument records.
    for (const id of [evidence, filed, mine]) await new DocumentStore(harness!.db).put(harness!.orgId, id, new Uint8Array(2048).fill(7))
    return { evidence, evidenceLink, archive, folder, filed, plain, mine }
  }

  it('hides import evidence, an import\'s own kinds and a restricted folder from everyone else', async () => {
    harness = await readHarness({ emails: { S04: 'first@example.test' } })
    const docs = await adminsOnlyDocuments()
    const listed = async (identity: Record<string, string>) =>
      (await getJson<api.DocumentPage>(harness!, identity, '/documents?limit=200')).items.map((item) => item.id)
    for (const identity of [harness.editor, harness.reader]) {
      const ids = await listed(identity)
      expect(ids).toContain(docs.plain)
      for (const id of [docs.evidence, docs.archive, docs.filed]) {
        expect(ids).not.toContain(id)
        expect((await harness.api('GET', harness.path(`/documents/${id}`), identity)).status).toBe(404)
        expect((await harness.api('GET', harness.path(`/documents/${id}/download`), identity)).status).toBe(404)
      }
      const folders = await getJson<{ items: api.DocumentCollection[] }>(harness, identity, '/collections')
      expect(folders.items.map((item) => item.id)).not.toContain(docs.folder)
      expect((await harness.api('GET', harness.path(`/documents?collectionId=${docs.folder}`), identity)).status).toBe(200)
    }
    const editorWrite = await harness.api('POST', harness.path(`/documents/${docs.evidence}/links/${docs.evidenceLink}/revoke`), harness.editor, { reason: 'x' })
    expect(editorWrite.status).toBe(404)
    const intoFolder = await harness.api('PATCH', harness.path(`/documents/${docs.plain}`), harness.editor, { version: 1, collectionId: docs.folder })
    expect(intoFolder.status).toBe(404)

    // An app admin opens all of them, marked as such.
    const ids = await listed(harness.owner)
    for (const id of [docs.evidence, docs.archive, docs.filed]) {
      expect(ids).toContain(id)
      expect((await documentOf(id)).adminsOnly).toBe(true)
    }
    expect((await documentOf(docs.plain)).adminsOnly).toBe(false)
    expect((await documentOf(docs.evidence)).importLinks).toMatchObject([{ id: docs.evidenceLink, importBatchId: BATCH, capturedAtFreeze: false }])
    const folders = await getJson<{ items: api.DocumentCollection[] }>(harness, harness.owner, '/collections')
    expect(folders.items.find((item) => item.id === docs.folder)).toMatchObject({ restrictedToAdmins: true })

    // Holders never see them, even when they are holder-visible and linked to them alone.
    const holder = holderIdentity('first@example.test')
    const portal = await getJson<api.PortalDocumentList>(harness, holder, `/api/portal/orgs/${harness.orgId}/documents`)
    expect(portal.map((item) => item.id)).toEqual([docs.mine])
    expect((await harness.api('GET', `/api/portal/documents/${docs.mine}/download`, holder)).status).toBe(200)
    for (const id of [docs.evidence, docs.filed]) {
      expect((await harness.api('GET', `/api/portal/documents/${id}/download`, holder)).status).toBe(404)
    }
  })

  it('lets an app admin revoke import evidence once, which opens the document to every admin', async () => {
    harness = await readHarness()
    const docs = await adminsOnlyDocuments()
    const revoked = await harness.api('POST', harness.path(`/documents/${docs.evidence}/links/${docs.evidenceLink}/revoke`), harness.owner, { reason: 'Not import evidence' })
    expect(revoked.status).toBe(200)
    expect(api.documentSchema.parse(await revoked.json())).toMatchObject({ adminsOnly: false, importLinks: [{ revokeReason: 'Not import evidence' }] })
    expect((await harness.api('GET', harness.path(`/documents/${docs.evidence}`), harness.editor)).status).toBe(200)
    const twice = await harness.api('POST', harness.path(`/documents/${docs.evidence}/links/${docs.evidenceLink}/revoke`), harness.owner, { reason: 'Again' })
    expect(await failure(twice)).toMatchObject({ status: 422, violations: [{ code: 'LINK_PERMANENT' }] })
  })
})
