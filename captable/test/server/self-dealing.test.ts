import { afterEach, describe, expect, it } from 'vitest'
import { appRequest } from '../support/server-harness.ts'
import { getJson, readHarness, type ReadHarness } from '../support/read-helpers.ts'

// The self-dealing rule (docs/public/roles-and-access.md): nobody records a change to a stakeholder record, or to a
// document about one, that carries their own e-mail address. S04 carries the owner's.
let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

const OWN = { emails: { S04: 'owner@example.test' } }
const PDF = new TextEncoder().encode('%PDF-1.4\nsynthetic document\n%%EOF')

async function digest(bytes: Uint8Array): Promise<string> {
  const source = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', source))].map((value) => value.toString(16).padStart(2, '0')).join('')
}

async function upload(h: ReadHarness, identity: Record<string, string>, headers: Record<string, string> = {}) {
  return appRequest(h.path('/documents'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf', 'X-Filename': 'synthetic.pdf', 'X-Document-Kind': 'OTHER', 'X-Content-SHA256': await digest(PDF), ...headers },
    body: PDF,
  }, identity)
}

const linkTo = (stakeholderId: string) => ({ 'X-Link-Target': 'stakeholder', 'X-Link-Id': stakeholderId, 'X-Link-Role': 'ATTACHMENT' })

async function code(response: Response): Promise<[number, string]> {
  const body = await response.json() as { error?: { code: string } }
  return [response.status, body.error?.code ?? 'ok']
}

async function deniedCount(h: ReadHarness): Promise<number> {
  return (await h.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'access.denied' AND reason = 'self_dealing'").first<{ n: number }>())!.n
}

describe('nobody changes their own stakeholder record', () => {
  it('refuses an edit of their own record, portal access included, and audits it; another admin may make it', async () => {
    harness = await readHarness(OWN)
    const own = await getJson<{ version: number }>(harness, harness.editor, `/stakeholders/${harness.id('S04')}`)
    expect(await code(await harness.api('PATCH', harness.path(`/stakeholders/${harness.id('S04')}`), harness.owner, { version: own.version, portalAccess: 'closed' })))
      .toEqual([403, 'self_dealing'])
    expect(await code(await harness.api('PATCH', harness.path(`/stakeholders/${harness.id('S04')}`), harness.owner, { version: own.version, comments: 'Mine' })))
      .toEqual([403, 'self_dealing'])
    expect(await deniedCount(harness)).toBe(2)
    expect((await harness.api('PATCH', harness.path(`/stakeholders/${harness.id('S04')}`), harness.editor, { version: own.version, comments: 'Checked' })).status).toBe(200)
  })

  it('refuses a new record, or a new address on another record, that carries their own e-mail address', async () => {
    harness = await readHarness()
    const holder = { kind: 'individual', displayName: 'Synthetic Holder', relationship: 'investor' }
    expect(await code(await harness.api('POST', harness.path('/stakeholders'), harness.owner, { ...holder, emails: [{ email: 'Owner@Example.test' }] })))
      .toEqual([403, 'self_dealing'])
    expect(await code(await harness.api('POST', harness.path(`/stakeholders/${harness.id('S05')}/emails`), harness.owner, { email: 'owner@example.test' })))
      .toEqual([403, 'self_dealing'])
    expect(await deniedCount(harness)).toBe(2)
    expect((await harness.api('POST', harness.path('/stakeholders'), harness.owner, { ...holder, emails: [{ email: 'someone.else@example.test' }] })).status).toBe(201)
  })
})

describe('nobody changes a document about their own holdings', () => {
  it('refuses an upload linked to their record, a link to it, and a change to a document linked to it', async () => {
    harness = await readHarness(OWN)
    expect(await code(await upload(harness, harness.owner, linkTo(harness.id('S04'))))).toEqual([403, 'self_dealing'])
    const unlinked = await (await upload(harness, harness.editor)).json() as { id: string; version: number }
    expect(await code(await harness.api('POST', harness.path(`/documents/${unlinked.id}/links`), harness.owner, {
      role: 'ATTACHMENT', target: { type: 'stakeholder', id: harness.id('S04') },
    }))).toEqual([403, 'self_dealing'])

    const linked = await upload(harness, harness.editor, linkTo(harness.id('S04')))
    expect(linked.status, await linked.clone().text()).toBe(201)
    const document = await linked.json() as { id: string; version: number }
    expect(await code(await harness.api('PATCH', harness.path(`/documents/${document.id}`), harness.owner, { version: document.version, description: 'Mine' })))
      .toEqual([403, 'self_dealing'])
    expect(await code(await harness.api('POST', harness.path(`/documents/${document.id}/holder-visibility`), harness.owner, { version: document.version, visible: false })))
      .toEqual([403, 'self_dealing'])
    expect(await deniedCount(harness)).toBe(4)
    expect((await harness.api('PATCH', harness.path(`/documents/${document.id}`), harness.editor, { version: document.version, description: 'Checked' })).status).toBe(200)
  })
})

describe('migration-only document kinds', () => {
  it('refuses uploading an import archive or reconciliation report, or setting a document to one', async () => {
    harness = await readHarness()
    for (const kind of ['IMPORT_ARCHIVE', 'RECONCILIATION_REPORT']) {
      expect(await code(await upload(harness, harness.owner, { 'X-Document-Kind': kind }))).toEqual([403, 'forbidden'])
    }
    const document = await (await upload(harness, harness.owner)).json() as { id: string; version: number }
    expect(await code(await harness.api('PATCH', harness.path(`/documents/${document.id}`), harness.owner, { version: document.version, kind: 'IMPORT_ARCHIVE' })))
      .toEqual([403, 'forbidden'])
    expect((await harness.db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE reason = 'migration_only_kind'").first<{ n: number }>())!.n).toBe(3)
  })
})

describe('the role is checked before a malformed id', () => {
  it('answers 403, not 404, to a caller the route refuses', async () => {
    harness = await readHarness()
    expect((await harness.api('POST', harness.path('/admin-links/not-a-uuid/remove'), harness.editor, { reason: 'Synthetic' })).status).toBe(403)
    expect((await harness.api('PATCH', harness.path('/stakeholders/not-a-uuid'), harness.reader, { version: 1, comments: 'x' })).status).toBe(403)
    expect((await harness.api('POST', harness.path('/admin-links/not-a-uuid/remove'), harness.admin, { reason: 'Synthetic' })).status).toBe(404)
  })
})
