import { describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import { appRequestWithDatabase } from '../support/server-harness.ts'
import { memberPlatform } from '../support/member-platform.ts'
import type { MembersEnv } from '../../src/app/server/lib/access/members.ts'
import {
  ADMIN, ADMIN_USER_ID, addEmail, count, ledgerHarness, OWNER, OWNER_USER_ID, READER, type Identity, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// Files through AI apps (routes/transfers.ts): a person asks, through Connect AI, for a one-time link, and the AI app's
// own HTTP tool sends or fetches the file at /api/transfers/<id>, a public path with no identity, with the token in
// X-Transfer-Token. The link works once, within 15 minutes, while member status shows the person as a member; its call
// goes through the app again as that person, so the route's own rules hold when it is used.

const PDF = new TextEncoder().encode('%PDF-1.4\nsynthetic transfer document\n%%EOF')
const GATEWAY = { 'x-suger-app-id': 'captable-app' }
const viaAi = (identity: Identity): Identity => ({ ...identity, 'x-suger-access-via': 'mcp' })

async function digest(bytes: Uint8Array): Promise<string> {
  const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', source))].map((value) => value.toString(16).padStart(2, '0')).join('')
}

/** A document uploaded in the browser, as the owner. */
async function uploaded(l: LedgerHarness, bytes = PDF): Promise<string> {
  const response = await appRequestWithDatabase(l.db, l.path('/documents'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf', 'X-Filename': 'Board%20consent.pdf', 'X-Document-Kind': 'OTHER', 'X-Content-SHA256': await digest(bytes) },
    body: bytes,
  }, OWNER)
  expect(response.status, await response.clone().text()).toBe(201)
  return (await response.json() as { id: string }).id
}

async function issue(l: LedgerHarness, identity: Identity, body: unknown): Promise<Response> {
  return l.api('POST', l.path('/transfers'), identity, body)
}

async function issued(l: LedgerHarness, identity: Identity, body: unknown): Promise<api.Transfer> {
  const response = await issue(l, identity, body)
  expect(response.status, await response.clone().text()).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  return api.transferSchema.parse(await response.json())
}

async function uploadSpec(l: LedgerHarness, bytes = PDF, extra: Record<string, unknown> = {}) {
  return { direction: 'upload', path: l.path('/documents'), filename: 'Signed consent.pdf', contentType: 'application/pdf', byteSize: bytes.byteLength, sha256: await digest(bytes), kind: 'OTHER', ...extra }
}

/** The AI app's HTTP tool: no identity, only the link's token (the gateway adds the app's id on a public path). */
function use(l: LedgerHarness, link: api.Transfer, env: MembersEnv, init: RequestInit & { token?: string } = {}): Promise<Response> {
  const { token = link.token, ...rest } = init
  return appRequestWithDatabase(l.db, new URL(link.url).pathname, {
    method: link.method,
    ...rest,
    headers: { [api.TRANSFER_TOKEN_HEADER]: token, ...(rest.headers as Record<string, string> | undefined) },
  }, GATEWAY, env)
}

async function transferRow(l: LedgerHarness, id: string) {
  return l.db.prepare('SELECT user_id, direction, permissions, token_hash, used_at, outcome FROM file_transfers WHERE id = ?').bind(id)
    .first<{ user_id: string; direction: string; permissions: string; token_hash: string | null; used_at: number | null; outcome: string | null }>()
}

async function audits(l: LedgerHarness, action: string) {
  const { results } = await l.db.prepare('SELECT actor_user_id, target_id, result, reason, details FROM audit_events WHERE org_id = ? AND action = ? ORDER BY id')
    .bind(l.orgId, action).all<{ actor_user_id: string; target_id: string; result: string; reason: string | null; details: string }>()
  return results.map((row) => ({ ...row, details: JSON.parse(row.details) as Record<string, unknown> }))
}

function staff() {
  const platform = memberPlatform()
  platform.staffStay()
  return platform
}

describe('one-time file links for AI apps', () => {
  it('lets an AI app fetch a document once, as the person who asked, audited and counted like any download', async () => {
    const l = await ledgerHarness()
    const documentId = await uploaded(l)
    const link = await issued(l, viaAi(l.sa), { direction: 'download', path: l.path(`/documents/${documentId}/download`) })
    expect(link).toMatchObject({ method: 'GET', url: `http://app.test/api/transfers/${link.id}`, headers: { 'X-Transfer-Token': link.token } })
    expect(link.expiresAt).toBe(l.clock.time + 15 * 60_000)
    const row = await transferRow(l, link.id)
    // Only the token's SHA-256 is kept.
    expect(row).toMatchObject({ user_id: OWNER_USER_ID, direction: 'download', used_at: null, outcome: null })
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row!.token_hash).not.toBe(link.token)
    expect(await audits(l, 'transfer.issued')).toEqual([expect.objectContaining({ actor_user_id: OWNER_USER_ID, target_id: link.id, details: { direction: 'download', route: 'downloadDocument' } })])

    const platform = staff()
    const fetched = await use(l, link, platform.env)
    expect(fetched.status, await fetched.clone().text()).toBe(200)
    expect(fetched.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(PDF)
    expect(platform.statusCalls).toEqual([{ org: expect.any(String), ids: [OWNER_USER_ID] }])
    expect(await transferRow(l, link.id)).toMatchObject({ token_hash: null, used_at: l.clock.time, outcome: 'completed' })
    expect(await audits(l, 'transfer.used')).toEqual([expect.objectContaining({ actor_user_id: OWNER_USER_ID, target_id: link.id, result: 'success', details: { direction: 'download', status: 200, documentId } })])
    // The route audited the download itself, as the owner, and counted it.
    expect(await audits(l, 'document.download')).toEqual([expect.objectContaining({ actor_user_id: OWNER_USER_ID, target_id: documentId })])
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM rate_counters WHERE scope = 'download'")).toBe(1)

    // Once only, with one answer for every link that doesn't work.
    const again = await use(l, link, platform.env)
    expect(again.status).toBe(401)
    expect(await again.json()).toMatchObject({ error: { code: 'unauthenticated' } })
  })

  it('lets an AI app send a document once, staged and finalized like any upload, with the person as its uploader', async () => {
    const l = await ledgerHarness()
    const platform = staff()
    const link = await issued(l, viaAi(l.rw), await uploadSpec(l))
    expect(link.method).toBe('PUT')
    expect(link.curl).toContain('-T <file>')

    // A wrong method or length doesn't spend the link.
    const wrongMethod = await use(l, link, platform.env, { method: 'GET' })
    expect(wrongMethod.status).toBe(400)
    expect(wrongMethod.headers.get('Allow')).toBe('PUT')
    const short = PDF.slice(0, 10)
    const wrongLength = await use(l, link, platform.env, { body: short, headers: { 'Content-Length': String(short.byteLength) } })
    expect(wrongLength.status).toBe(400)
    expect(await transferRow(l, link.id)).toMatchObject({ used_at: null })

    const sent = await use(l, link, platform.env, { body: PDF, headers: { 'Content-Length': String(PDF.byteLength) } })
    expect(sent.status, await sent.clone().text()).toBe(201)
    expect(sent.headers.get('Cache-Control')).toBe('no-store')
    const document = await sent.json() as { id: string; filename: string; kind: string }
    expect(document).toMatchObject({ filename: 'Signed consent.pdf', kind: 'OTHER' })
    expect(await l.db.prepare('SELECT uploaded_by, sha256, byte_size FROM documents WHERE id = ?').bind(document.id).first())
      .toEqual({ uploaded_by: ADMIN_USER_ID, sha256: await digest(PDF), byte_size: PDF.byteLength })
    expect(await audits(l, 'document.upload')).toEqual([expect.objectContaining({ actor_user_id: ADMIN_USER_ID, target_id: document.id })])
    expect(await audits(l, 'transfer.used')).toEqual([expect.objectContaining({ actor_user_id: ADMIN_USER_ID, details: { direction: 'upload', status: 201, documentId: document.id } })])
    expect(await transferRow(l, link.id)).toMatchObject({ outcome: 'completed' })
  })

  it('refuses bytes that don\'t match the SHA-256 the link was asked for, and the link is spent', async () => {
    const l = await ledgerHarness()
    const platform = staff()
    const link = await issued(l, viaAi(l.rw), await uploadSpec(l))
    const other = new TextEncoder().encode('%PDF-1.4\nsynthetic transfer documenT\n%%EOF')
    const sent = await use(l, link, platform.env, { body: other, headers: { 'Content-Length': String(other.byteLength) } })
    expect(sent.status).toBe(422)
    expect(await sent.json()).toMatchObject({ error: { code: 'digest_mismatch' } })
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM documents WHERE uploaded_by = ?', ADMIN_USER_ID)).toBe(0)
    expect(await transferRow(l, link.id)).toMatchObject({ token_hash: null, outcome: 'refused' })
    expect(await audits(l, 'transfer.refused')).toEqual([expect.objectContaining({ result: 'denied', reason: 'digest_mismatch', details: { direction: 'upload', status: 422 } })])
  })

  it('gives links only to AI apps, for routes that answer with or take a file in this company', async () => {
    const l = await ledgerHarness()
    const documentId = await uploaded(l)
    const download = { direction: 'download', path: l.path(`/documents/${documentId}/download`) }
    // A person in the browser and an API client reach the routes themselves.
    for (const identity of [l.sa, { ...l.sa, 'x-suger-access-via': 'api' }]) {
      const refused = await issue(l, identity, download)
      expect(refused.status).toBe(403)
    }
    for (const path of [l.path('/stakeholders'), '/api/orgs/00000000-0000-4000-8000-000000000999/documents/x/download', l.path(`/documents/${documentId}`)]) {
      const refused = await issue(l, viaAi(l.sa), { direction: 'download', path })
      expect(refused.status, path).toBe(400)
    }
    const wrongDirection = await issue(l, viaAi(l.sa), { ...(await uploadSpec(l)), path: download.path })
    expect(wrongDirection.status).toBe(400)
    // A document the caller can't see is the route's 404, before any link exists.
    const missing = await issue(l, viaAi(l.sa), { direction: 'download', path: l.path('/documents/00000000-0000-4000-8000-000000000998/download') })
    expect(missing.status).toBe(404)
    // A report's query is the route's.
    const badQuery = await issue(l, viaAi(l.sa), { direction: 'download', path: l.path('/reports/cap-table'), query: { format: 'pdf' } })
    expect(badQuery.status).toBe(400)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM file_transfers')).toBe(0)
  })

  it('checks an upload as the upload route would before the link exists: write access and the self-dealing rule', async () => {
    const l = await ledgerHarness()
    const readOnly = await issue(l, viaAi(READER), await uploadSpec(l))
    expect(readOnly.status).toBe(403)
    await addEmail(l.db, l.orgId, l.id('S04'), 'admin@example.test')
    const own = await issue(l, viaAi(ADMIN), await uploadSpec(l, PDF, { link: { type: 'stakeholder', id: l.id('S04'), role: 'ATTACHMENT' } }))
    expect(own.status).toBe(403)
    expect(await own.json()).toMatchObject({ error: { code: 'self_dealing' } })
    const importOnly = await issue(l, viaAi(ADMIN), await uploadSpec(l, PDF, { kind: 'IMPORT_ARCHIVE' }))
    expect(importOnly.status).toBe(403)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM file_transfers')).toBe(0)
  })

  it('works only while member status shows the person as a member, and never with more than they had', async () => {
    const l = await ledgerHarness()
    const documentId = await uploaded(l)
    const body = { direction: 'download', path: l.path(`/documents/${documentId}/download`) }

    // Without member endpoints, or when the platform fails, the link is refused and stays usable.
    const unconfigured = await issued(l, viaAi(l.sa), body)
    const refused = await use(l, unconfigured, {})
    expect(refused.status).toBe(503)
    const failing = memberPlatform()
    const down = await use(l, unconfigured, { ...failing.env, MEMBERS_FETCH: (async () => new Response('{}', { status: 502 })) as unknown as typeof fetch })
    expect(down.status).toBe(503)
    expect(await transferRow(l, unconfigured.id)).toMatchObject({ used_at: null })
    expect(await audits(l, 'transfer.refused')).toEqual([
      expect.objectContaining({ result: 'error', reason: 'member_status_unavailable' }),
      expect.objectContaining({ result: 'error', reason: 'member_status_unavailable' }),
    ])

    // A person who left is refused.
    const left = memberPlatform()
    const gone = await use(l, unconfigured, left.env)
    expect(gone.status).toBe(403)
    expect(await transferRow(l, unconfigured.id)).toMatchObject({ used_at: null })

    // A person whose role fell to holder access since gets the route's answer for that role, and the link is spent.
    const demoted = memberPlatform()
    demoted.member(OWNER_USER_ID, 'VIEWER', 'MEMBER')
    const narrowed = await use(l, unconfigured, demoted.env)
    expect(narrowed.status).toBe(404)
    expect(await transferRow(l, unconfigured.id)).toMatchObject({ outcome: 'refused' })

    // A View-only person's link keeps their permissions, whatever role member status reports.
    const reader = await issue(l, viaAi(READER), body)
    expect(reader.status).toBe(201)
    const readerLink = api.transferSchema.parse(await reader.json())
    expect((await transferRow(l, readerLink.id))!.permissions).toBe('captable.view')
    // Member status says EDITOR, a role that could record changes; the link still acts View-only, so the download
    // counts as an export too.
    const fetched = await use(l, readerLink, staff().env)
    expect(fetched.status, await fetched.clone().text()).toBe(200)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM rate_counters WHERE scope = 'export'")).toBeGreaterThan(0)
  })

  it('works only for an active account in an active organization, with no more than member status lists now', async () => {
    const l = await ledgerHarness()
    const link = await issued(l, viaAi(l.rw), await uploadSpec(l))
    const send = { body: PDF, headers: { 'Content-Length': String(PDF.byteLength) } }
    const documents = await count(l.db, 'SELECT COUNT(*) AS n FROM documents')

    // Member status still counts a suspended account or organization as a member, as the gateway enforces suspension
    // on the requests it signs in; a link used later is refused, and stays usable.
    const suspended = staff()
    suspended.member(ADMIN_USER_ID, 'ADMIN', 'ADMIN', { standing: 'suspended' })
    expect((await use(l, link, suspended.env, send)).status).toBe(403)
    const paused = staff()
    paused.state.orgStanding = 'suspended'
    expect((await use(l, link, paused.env, send)).status).toBe(403)
    expect(await transferRow(l, link.id)).toMatchObject({ used_at: null })
    expect(await audits(l, 'transfer.refused')).toEqual([
      expect.objectContaining({ result: 'denied', reason: 'not_a_member' }),
      expect.objectContaining({ result: 'denied', reason: 'not_a_member' }),
    ])

    // Narrowed to viewing since the link was issued: the upload goes through as View-only, and the route refuses it.
    const narrowed = staff()
    narrowed.member(ADMIN_USER_ID, 'EDITOR', 'MEMBER', { permissions: ['captable.view'] })
    const refused = await use(l, link, narrowed.env, send)
    expect(refused.status, await refused.clone().text()).toBe(403)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM documents')).toBe(documents)
    expect(await transferRow(l, link.id)).toMatchObject({ outcome: 'refused' })
  })

  it('refuses a wrong token or an expired link with the same answer, without spending it', async () => {
    const l = await ledgerHarness()
    const platform = staff()
    const documentId = await uploaded(l)
    const link = await issued(l, viaAi(l.sa), { direction: 'download', path: l.path(`/documents/${documentId}/download`) })
    const wrong = await use(l, link, platform.env, { token: 'b'.repeat(64) })
    expect(wrong.status).toBe(401)
    const invalid = await wrong.json()
    const none = await use(l, link, platform.env, { token: '' })
    expect(none.status).toBe(401)
    expect(await transferRow(l, link.id)).toMatchObject({ used_at: null })
    l.clock.time += 15 * 60_000
    const late = await use(l, link, platform.env)
    expect(late.status).toBe(401)
    expect(await late.json()).toEqual(invalid)
    expect(platform.statusCalls).toEqual([])
  })

  it('takes the token only from X-Transfer-Token, never from Authorization', async () => {
    const l = await ledgerHarness()
    const platform = staff()
    const documentId = await uploaded(l)
    const link = await issued(l, viaAi(l.sa), { direction: 'download', path: l.path(`/documents/${documentId}/download`) })
    for (const authorization of [`Bearer ${link.token}`, link.token]) {
      const refused = await use(l, link, platform.env, { token: '', headers: { Authorization: authorization } })
      expect(refused.status, authorization).toBe(401)
    }
    expect(await transferRow(l, link.id)).toMatchObject({ used_at: null })
    expect(platform.statusCalls).toEqual([])
  })

  it('lets only one of two calls at once use a link', async () => {
    const l = await ledgerHarness()
    const platform = staff()
    const documentId = await uploaded(l)
    const link = await issued(l, viaAi(l.sa), { direction: 'download', path: l.path(`/documents/${documentId}/download`) })
    const answers = await Promise.all([use(l, link, platform.env), use(l, link, platform.env)])
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 401])
    expect(await audits(l, 'document.download')).toHaveLength(1)
    expect(await audits(l, 'transfer.used')).toHaveLength(1)
  })

  it('keeps a restricted folder\'s documents to app admins, when the link is asked for and when it is used', async () => {
    const l = await ledgerHarness()
    const folder = crypto.randomUUID()
    await l.db.prepare(
      "INSERT INTO document_collections (id, org_id, kind, name, source, created_at, updated_at, restricted_to_admins) VALUES (?, ?, 'FOLDER', 'Migration', 'pulley', 1, 1, 1)",
    ).bind(folder, l.orgId).run()
    const response = await appRequestWithDatabase(l.db, l.path('/documents'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf', 'X-Filename': 'Board%20minutes.pdf', 'X-Document-Kind': 'OTHER', 'X-Content-SHA256': await digest(PDF), 'X-Collection-Id': folder },
      body: PDF,
    }, OWNER)
    expect(response.status, await response.clone().text()).toBe(201)
    const documentId = (await response.json() as { id: string }).id
    const body = { direction: 'download', path: l.path(`/documents/${documentId}/download`) }

    // An Editor can't see the folder, so no link exists.
    const editor = viaAi({ ...OWNER, 'x-suger-user-id': '10000000-0000-4000-8000-00000000e001', 'x-suger-app-role': 'EDITOR', 'x-suger-user-email': 'editor@example.test' })
    const refused = await issue(l, editor, body)
    expect(refused.status).toBe(404)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM file_transfers')).toBe(0)

    // An app admin gets one, and loses the document if member status says they are an Editor when it is used.
    const link = await issued(l, viaAi(l.rw), body)
    const demoted = memberPlatform()
    demoted.member(ADMIN_USER_ID, 'EDITOR', 'MEMBER')
    const narrowed = await use(l, link, demoted.env)
    expect(narrowed.status).toBe(404)
    expect(await transferRow(l, link.id)).toMatchObject({ outcome: 'refused' })
    expect(await audits(l, 'document.download')).toEqual([])
  })

  it('refuses an upload while the company is frozen, and still lets a download through', async () => {
    const l = await ledgerHarness()
    const platform = staff()
    const documentId = await uploaded(l)
    const upload = await issued(l, viaAi(l.rw), await uploadSpec(l))
    const download = await issued(l, viaAi(l.sa), { direction: 'download', path: l.path(`/documents/${documentId}/download`) })
    const org = await l.api('GET', l.path(''), l.sa)
    const frozen = await l.api('POST', l.path('/kill-switches'), l.sa, { version: (await org.json() as { version: number }).version, incidentReadOnly: true })
    expect(frozen.status, await frozen.clone().text()).toBe(200)
    const sent = await use(l, upload, platform.env, { body: PDF, headers: { 'Content-Length': String(PDF.byteLength) } })
    expect(sent.status).toBe(403)
    expect(await sent.json()).toMatchObject({ error: { reason: 'org_read_only' } })
    expect((await use(l, download, platform.env)).status).toBe(200)
  })

  it('is deleted by housekeeping a day after it expired', async () => {
    const l = await ledgerHarness()
    const documentId = await uploaded(l)
    const link = await issued(l, viaAi(l.sa), { direction: 'download', path: l.path(`/documents/${documentId}/download`) })
    const tick = () => runTick({ db: l.db, env: {}, config: l.config, now: () => l.clock.time, budget: { left: () => true } })
    l.clock.time = link.expiresAt + 86_400_000
    await tick()
    expect(await transferRow(l, link.id)).not.toBeNull()
    l.clock.time += 1
    await tick()
    expect(await transferRow(l, link.id)).toBeNull()
  })
})
