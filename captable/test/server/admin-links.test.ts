import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import {
  addDocument, commit, count, errorOf, getJson, holderName, ledgerHarness, VS1_TEMPLATE_ID, type Identity, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// An admin link names an administrator by the address the platform sends (`x-suger-user-email`), so it takes that address
// as the platform holds it (api.platformEmailSchema): trimmed and lower-cased, an internationalized one included, and
// matched as stored, never converted to punycode or normalized. Holders' and contacts' addresses keep api.emailSchema.

const IDA_EMAIL = 'ida@bücher.test'
const IDA_PUNYCODE = 'ida@xn--bcher-kva.test'
const IDA_USER_ID = 'user-ida'

/** Ida, an app admin, signed in at `email`: the gateway sends her stored address, lower-cased and URI-encoded. */
function idaAt(email: string): Identity {
  return consoleHeaders({ userId: IDA_USER_ID, role: 'ADMIN', email: encodeURIComponent(email), name: 'Ida Example' })
}

async function createLink(l: LedgerHarness, identity: Identity, email: string, label: string): Promise<api.AdminStakeholderLink> {
  const response = await l.api('POST', l.path('/admin-links'), identity, { email, stakeholderId: l.id(label), source: 'admin' })
  expect(response.status, await response.clone().text()).toBe(201)
  return await response.json() as api.AdminStakeholderLink
}

async function grantBody(l: LedgerHarness, label: string) {
  return {
    stockPlanId: l.id('plan:P1'),
    stakeholderId: l.id(label),
    quantity: '20000',
    board: { approvalDate: '2026-10-20', consentDocumentId: await addDocument(l.db, l.orgId, 'BOARD_CONSENT') },
    optionType: 'ISO',
    isoAttestations: { employeeAtGrant: true, tenPercentHolder: false },
    vesting: { terms: { templateId: VS1_TEMPLATE_ID }, vestingStartDate: '2026-10-20', earlyExercisable: false, accelerationTerms: { kind: 'NONE' }, matchesSignedAgreement: true },
    exercisePrice: '0.95',
    valuationId: l.id('V5'),
    expirationDate: '2036-10-20',
    exemption: { federal: 'RULE_701' },
    executedAgreement: { documentId: await addDocument(l.db, l.orgId, 'GRANT_AGREEMENT'), signedByHolderAndSignatory: true },
  }
}

const selfDealingDenials = (l: LedgerHarness) => count(
  l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'access.denied' AND reason = 'self_dealing' AND actor_user_id = ?",
  l.orgId, IDA_USER_ID,
)

describe('an admin link at the address the platform sends', () => {
  it('takes an internationalized address trimmed and lower-cased, stores it as given, and lists it as stored', async () => {
    const l = await ledgerHarness()
    const link = await createLink(l, l.rw, '  IDA@BÜCHER.TEST  ', 'S04')
    expect(link).toMatchObject({ email: IDA_EMAIL, stakeholderId: l.id('S04'), source: 'admin', removedAt: null })
    expect(await l.db.prepare('SELECT email FROM admin_stakeholder_links WHERE id = ?').bind(link.id).first('email')).toBe(IDA_EMAIL)
    expect((await getJson<{ items: api.AdminStakeholderLink[] }>(l, l.ro, '/admin-links')).items).toEqual([link])

    // The platform's own rule: no space, an `@`, no control character, at most 254 characters once trimmed.
    const longest = `${'a'.repeat(254 - '@bücher.test'.length)}@bücher.test`
    expect(longest).toHaveLength(254)
    for (const email of ['ida @bücher.test', 'ida.bücher.test', 'ida@bü\u0007cher.test', `a${longest}`]) {
      const refused = await l.api('POST', l.path('/admin-links'), l.rw, { email, stakeholderId: l.id('S05'), source: 'admin' })
      expect(refused.status, JSON.stringify(email)).toBe(400)
      expect(errorOf(await refused.json()).code).toBe('validation_failed')
    }
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM admin_stakeholder_links WHERE org_id = ?', l.orgId)).toBe(1)
    // The longest one the platform sends passes the table's own CHECK too.
    expect((await createLink(l, l.rw, longest, 'S05')).email).toBe(longest)

    // An ASCII address as before.
    expect((await createLink(l, l.rw, 'Morgan.Admin@Example.Test', 'S05')).email).toBe('morgan.admin@example.test')
    // Holders' and contacts' addresses keep the ordinary rule: ASCII only.
    const holderAddress = await l.api('POST', l.path(`/stakeholders/${l.id('S05')}/emails`), l.sa, { email: IDA_EMAIL, kind: 'contact' })
    expect(holderAddress.status).toBe(400)
    expect(errorOf(await holderAddress.json()).code).toBe('validation_failed')
    const asciiAddress = await l.api('POST', l.path(`/stakeholders/${l.id('S05')}/emails`), l.sa, { email: 'ida@example.test', kind: 'contact' })
    expect(asciiAddress.status, await asciiAddress.clone().text()).toBe(201)
  })

  it('lets the self-dealing guard recognize her: no command on her own record or its merge group, nor removing her link', async () => {
    const l = await ledgerHarness()
    const ida = idaAt(IDA_EMAIL)
    expect((await getJson<api.MeResponse>(l, ida, '/api/me')).ownStakeholderIds).toEqual([])
    const link = await createLink(l, l.sa, IDA_EMAIL, 'S05')
    expect((await getJson<api.MeResponse>(l, ida, '/api/me')).ownStakeholderIds).toEqual([l.id('S05')])
    // Her record is merged into S04: the link moves to the surviving record, and the guard covers the whole group.
    await commit(l, l.sa, 'merge-stakeholders', {
      mergedStakeholderId: l.id('S05'), survivingStakeholderId: l.id('S04'), reason: 'One synthetic person recorded twice', confirmation: holderName('S05'),
    })
    expect(await l.db.prepare('SELECT email, stakeholder_id FROM admin_stakeholder_links WHERE id = ?').bind(link.id).first())
      .toEqual({ email: IDA_EMAIL, stakeholder_id: l.id('S04') })
    expect((await getJson<api.MeResponse>(l, ida, '/api/me')).ownStakeholderIds).toEqual([l.id('S04'), l.id('S05')].sort())

    // A grant on her own record is refused, as a dry run and as the real call, and audited each time.
    const body = await grantBody(l, 'S04')
    const dry = await l.api('POST', l.path('/commands/grant-equity-compensation?dryRun=true'), ida, body)
    expect(dry.status, await dry.clone().text()).toBe(403)
    expect(errorOf(await dry.json()).code).toBe('self_dealing')
    const seq = (await l.db.prepare('SELECT seq FROM ledger_heads WHERE org_id = ?').bind(l.orgId).first<number>('seq'))!
    const real = await l.api('POST', l.path('/commands/grant-equity-compensation'), ida, {
      ...body, expectedLedgerSeq: seq, expectedDiffSha256: '0'.repeat(64), acknowledge: [],
    })
    expect(real.status, await real.clone().text()).toBe(403)
    expect(errorOf(await real.json()).code).toBe('self_dealing')
    expect(await selfDealingDenials(l)).toBe(2)
    // Another administrator records it.
    await commit(l, l.rw, 'grant-equity-compensation', body)

    // She can't remove her own link; another administrator can, and then the record is no longer hers.
    const removal = await l.api('POST', l.path(`/admin-links/${link.id}/remove`), ida, { reason: 'Synthetic self-link removal attempt' })
    expect(removal.status, await removal.clone().text()).toBe(403)
    expect(errorOf(await removal.json()).code).toBe('self_dealing')
    expect(await selfDealingDenials(l)).toBe(3)
    expect(await l.db.prepare('SELECT removed_at FROM admin_stakeholder_links WHERE id = ?').bind(link.id).first('removed_at')).toBeNull()
    const removed = await l.api('POST', l.path(`/admin-links/${link.id}/remove`), l.rw, { reason: 'Role ended' })
    expect(removed.status, await removed.clone().text()).toBe(200)
    expect((await getJson<api.MeResponse>(l, ida, '/api/me')).ownStakeholderIds).toEqual([])
  })

  it.each([
    [IDA_PUNYCODE, IDA_EMAIL],
    [IDA_EMAIL, IDA_PUNYCODE],
  ])('matches exactly: a link at %s is not Ida signed in at %s', async (linked, signedIn) => {
    const l = await ledgerHarness()
    await createLink(l, l.sa, linked, 'S04')
    const ida = idaAt(signedIn)
    expect((await getJson<api.MeResponse>(l, ida, '/api/me')).ownStakeholderIds).toEqual([])
    const dry = await l.api('POST', l.path('/commands/grant-equity-compensation?dryRun=true'), ida, await grantBody(l, 'S04'))
    expect(dry.status, await dry.clone().text()).toBe(200)
    expect(await selfDealingDenials(l)).toBe(0)
  })
})
