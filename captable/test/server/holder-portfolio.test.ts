import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { addDocument, getJson, holderIdentity, ledgerHarness, type Identity, type LedgerHarness } from '../support/ledger-helpers.ts'
import { linkAdmin } from '../support/read-helpers.ts'

// An admin who holds equity sees their own holdings ("My portfolio") under the holders' rules, and /api/me names the
// records Cap Table refuses them as their own. A holder whose company turned the holder view off is told so. A holder's
// first visit is recorded once, with the privacy notice shown then.

const ADMIN_HOLDER: Identity = consoleHeaders({ userId: 'admin-holder-user', role: 'ADMIN', email: 'Admin.Holder@example.test', name: 'Admin Holder' })

function visit(l: LedgerHarness, identity: Identity, orgId = l.orgId) {
  return l.api('POST', `/api/portal/orgs/${orgId}/visits`, identity)
}

async function visitRow(l: LedgerHarness, email: string) {
  return l.db.prepare('SELECT user_id, email, first_visit_at, privacy_notice_document_id FROM portal_visits WHERE org_id = ? AND email = ?')
    .bind(l.orgId, email).first<{ user_id: string; email: string; first_visit_at: number; privacy_notice_document_id: string | null }>()
}

/** A published company resource, designated as the company's privacy notice. */
async function designatePrivacyNotice(l: LedgerHarness): Promise<string> {
  const id = await addDocument(l.db, l.orgId, 'OTHER')
  await l.db.prepare('UPDATE documents SET holder_visible = 1, holder_published_at = ?, holder_published_by = uploaded_by, version = version + 1 WHERE id = ?')
    .bind(l.clock.time, id).run()
  await l.db.prepare(`UPDATE orgs SET settings = json_set(settings, '$.portal', json_object(
      'howToExerciseText', NULL, 'noticeFormDocumentId', NULL, 'privacyNoticeDocumentId', ?)), version = version + 1 WHERE id = ?`).bind(id, l.orgId).run()
  return id
}

describe('an admin who holds equity', () => {
  it('sees their own holdings beside the workspace, under the same rules as other holders', async () => {
    const l = await ledgerHarness({ emails: { S04: 'admin.holder@example.test', S22: 'admin.holder@example.test' } })
    await linkAdmin(l.db, l.orgId, 'admin.holder@example.test', l.id('S13'))
    const me = await getJson<api.MeResponse>(l, ADMIN_HOLDER, '/api/me')
    expect(me.access).toBe('admin_rw')
    expect(me.portal.matches.map((match) => match.stakeholderId).sort()).toEqual([l.id('S04'), l.id('S22')].sort())
    // What Cap Table refuses them: their addresses' records and their admin link's, matched or not.
    expect(me.ownStakeholderIds).toEqual([l.id('S04'), l.id('S13'), l.id('S22')].sort())
    expect((await getJson<api.PortalOverview>(l, ADMIN_HOLDER, '/api/portal/overview')).holdings.map((holding) => holding.stakeholderId).sort())
      .toEqual([l.id('S04'), l.id('S22')].sort())

    // The holder window closes a former holding for an admin as for anyone.
    await l.db.prepare(`UPDATE orgs SET settings = json_set(settings, '$.access.holderWindow', json('true')), version = version + 1 WHERE id = ?`).bind(l.orgId).run()
    const windowed = await getJson<api.MeResponse>(l, ADMIN_HOLDER, '/api/me')
    expect(windowed.portal.matches.map((match) => match.stakeholderId)).toEqual([l.id('S04')])
    expect(windowed.ownStakeholderIds).toEqual(me.ownStakeholderIds)
  })

  it('is not matched without "See own holdings", and a holder has no own records listed', async () => {
    const l = await ledgerHarness({ emails: { S04: 'admin.holder@example.test', S05: 's05.home@example.test' } })
    const narrowed = { ...ADMIN_HOLDER, 'x-suger-app-permissions': 'captable.manage captable.view' }
    expect((await getJson<api.MeResponse>(l, narrowed, '/api/me')).portal.matches).toEqual([])
    const holder = await getJson<api.MeResponse>(l, holderIdentity('s05.home@example.test'), '/api/me')
    expect(holder.portal.matches.map((match) => match.stakeholderId)).toEqual([l.id('S05')])
    expect(holder.ownStakeholderIds).toEqual([])
  })
})

describe('the holder view switch, as a holder meets it', () => {
  it('tells /api/me the holder view is off', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    const holder = holderIdentity('s04.home@example.test')
    expect((await getJson<api.MeResponse>(l, holder, '/api/me')).portal.holderViewOff).toBe(false)
    const { version } = await getJson<{ version: number }>(l, l.sa, '')
    expect((await l.api('POST', l.path('/kill-switches'), l.rw, { version, holderViewOff: true })).status).toBe(200)
    expect(await getJson<api.MeResponse>(l, holder, '/api/me')).toMatchObject({ access: 'none', portal: { matches: [], holderViewOff: true } })
    // Someone who doesn't hold equity learns no more than that.
    expect((await getJson<api.MeResponse>(l, holderIdentity('nobody@example.test'), '/api/me')).portal).toEqual({ matches: [], holderViewOff: true })
  })
})

describe("a holder's first visit", () => {
  it('is recorded once, and shows the privacy notice the company has then', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test', S05: 's05.home@example.test' } })
    // Before the company designates a notice: recorded, with none shown.
    const first = await visit(l, holderIdentity('S04.Home@example.test'))
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ firstVisit: true, privacyNotice: null })
    expect(await visitRow(l, 's04.home@example.test')).toMatchObject({ first_visit_at: l.clock.time, privacy_notice_document_id: null })

    const notice = await designatePrivacyNotice(l)
    expect(await (await visit(l, holderIdentity('S04.Home@example.test'))).json()).toEqual({ firstVisit: false, privacyNotice: null })
    l.clock.time += 60_000
    const holder = holderIdentity('s05.home@example.test')
    expect(await (await visit(l, holder)).json()).toMatchObject({ firstVisit: true, privacyNotice: { id: notice, scope: 'company' } })
    expect(await visitRow(l, 's05.home@example.test')).toMatchObject({ first_visit_at: l.clock.time, privacy_notice_document_id: notice })
    expect(await (await visit(l, holder)).json()).toEqual({ firstVisit: false, privacyNotice: null })
  })

  it('is refused to anyone not matched there, and outside a browser; a freeze doesn\'t stop it', async () => {
    const l = await ledgerHarness({ emails: { S04: 's04.home@example.test' } })
    expect((await visit(l, holderIdentity('nobody@example.test'))).status).toBe(404)
    expect((await visit(l, holderIdentity('s04.home@example.test'), crypto.randomUUID())).status).toBe(404)
    expect((await visit(l, holderIdentity('s04.home@example.test', { via: 'mcp' }))).status).toBe(403)
    expect(await visitRow(l, 's04.home@example.test')).toBeNull()

    const { version } = await getJson<{ version: number }>(l, l.sa, '')
    expect((await l.api('POST', l.path('/kill-switches'), l.sa, { version, incidentReadOnly: true })).status).toBe(200)
    expect(await (await visit(l, holderIdentity('s04.home@example.test'))).json()).toMatchObject({ firstVisit: true })
  })
})
