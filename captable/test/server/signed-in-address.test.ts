import { describe, expect, it } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import { appRequestWithDatabase, consoleHeaders } from '../support/server-harness.ts'
import { FakeEsign, TEST_SEAL_KEY } from '../support/fake-esign.ts'
import { addFile, call, connect, json, newTemplate, pdf } from '../support/esign-helpers.ts'
import {
  addDocument, addEmail, commit, count, demoRow, errorOf, getJson, headSeq, holderIdentity, holderName, ledgerHarness, linkAdmin,
  VS1_TEMPLATE_ID, type Identity, type LedgerHarness,
} from '../support/ledger-helpers.ts'

// The platform sends the signed-in person's address (`x-suger-user-email`) as it holds it. The Insulin Apps gateway
// lower-cases it; another sender, such as the Insulin console, may keep capitals or spaces. Cap Table trims and
// lower-cases it once, in JavaScript, as every stored address is (resolveCurrentIdentity): SQL's lower() folds ASCII
// only, so `IDA@BÜCHER.TEST` would miss `ida@bücher.test` in every match, and the self-dealing guard would let an
// administrator record a transaction on their own holdings.

/** [what the sender sends, as Cap Table matches and records it]: each as the gateway sends it, then as another might. */
const ADDRESSES: [label: string, sent: string, folded: string][] = [
  ['as the gateway sends it', 'ida@bücher.test', 'ida@bücher.test'],
  ['in capitals', 'IDA@BÜCHER.TEST', 'ida@bücher.test'],
  ['in capitals, padded with spaces', '  IDA@BÜCHER.TEST  ', 'ida@bücher.test'],
  ['an ASCII address in mixed case', 'Ida.Example@Example.Test', 'ida.example@example.test'],
]

/** How a stakeholder record is someone's own, each stored as Cap Table stores it (lower-cased in JavaScript). */
const LINKS: [label: string, link: (l: LedgerHarness, stakeholderId: string, email: string) => Promise<string>][] = [
  ['an admin link', (l, stakeholderId, email) => linkAdmin(l.db, l.orgId, email, stakeholderId)],
  ['a stakeholder e-mail', (l, stakeholderId, email) => addEmail(l.db, l.orgId, stakeholderId, email)],
]

const CASES = LINKS.flatMap(([how, link]) => ADDRESSES.map(([label, sent, folded]) => [how, label, link, sent, folded] as const))

const IDA_USER_ID = 'user-ida'

/** Ida, an app admin, signed in at `email`, URI-encoded as the platform sends it. */
function adminAt(email: string): Identity {
  return consoleHeaders({ userId: IDA_USER_ID, role: 'ADMIN', email: encodeURIComponent(email), name: 'Ida Example' })
}

/** Ida as a holder (a Viewer), signed in at `email`. */
function holderAt(email: string): Identity {
  return holderIdentity(encodeURIComponent(email))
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

/** The addresses recorded on Ida's self-dealing refusals, oldest first. */
async function refusalsRecorded(l: LedgerHarness): Promise<(string | null)[]> {
  const { results } = await l.db.prepare(
    "SELECT actor_email FROM audit_events WHERE org_id = ? AND action = 'access.denied' AND reason = 'self_dealing' AND actor_user_id = ? ORDER BY occurred_at, rowid",
  ).bind(l.orgId, IDA_USER_ID).all<{ actor_email: string | null }>()
  return results.map((row) => row.actor_email)
}

/** Acme with OPT-2 (S05's grant) waiting for both signatures, the company connected to Esign, and OPT-2's notice with a template. */
async function pendingAgreement(emails: Record<string, string> = {}) {
  const l = await ledgerHarness({
    emails,
    extend: (acme) => {
      acme.b.command('pending:OPT-2', (c) => { c.tx('X_EXECUTION_STATUS', '2026-10-01', { security_id: acme.id('OPT-2'), status: 'pending_both' }) })
    },
  })
  const esign = new FakeEsign()
  await connect(l, esign)
  const notice = await addFile(l, await pdf(2), { filename: 'Notice of grant.pdf' })
  await l.db.prepare(`INSERT INTO document_links (id, org_id, document_id, role, security_id, created_at) VALUES (?, ?, ?, 'AGREEMENT', ?, ?)`)
    .bind(crypto.randomUUID(), l.orgId, notice, l.id('OPT-2'), l.clock.time).run()
  const template = await newTemplate(l, esign, notice)
  const prepare = (identity: Identity) => call(l, esign.env(), 'POST', '/esign/packets', identity,
    { securityId: l.id('OPT-2'), documents: [{ documentId: notice, templateId: template.id }] }, crypto.randomUUID())
  return { l, esign, prepare }
}

/** Ida's record S05, merged into S04: the guard covers the whole group. */
async function ownMergedRecord(l: LedgerHarness, link: (typeof LINKS)[number][1], folded: string): Promise<void> {
  await link(l, l.id('S05'), folded)
  await commit(l, l.sa, 'merge-stakeholders', {
    mergedStakeholderId: l.id('S05'), survivingStakeholderId: l.id('S04'), reason: 'One synthetic person recorded twice', confirmation: holderName('S05'),
  })
}

describe('an administrator signed in at an address in any case', () => {
  it.each(CASES)('through %s, sent %s: is refused a grant on their own record and its merge group, audited at the folded address',
    async (_how, _label, link, sent, folded) => {
      const l = await ledgerHarness()
      const ida = adminAt(sent)
      await ownMergedRecord(l, link, folded)
      const body = await grantBody(l, 'S04')
      const holdings = () => count(l.db, 'SELECT COUNT(*) AS n FROM securities WHERE org_id = ? AND stakeholder_id IN (?, ?)', l.orgId, l.id('S04'), l.id('S05'))
      const before = { seq: await headSeq(l), numbers: await demoRow(l), holdings: await holdings() }
      const dry = await l.api('POST', l.path('/commands/grant-equity-compensation?dryRun=true'), ida, body)
      expect(dry.status, await dry.clone().text()).toBe(403)
      expect(errorOf(await dry.json()).code).toBe('self_dealing')
      // The real call, with the head and diff another administrator's review shows: refused all the same.
      const preview = await l.api('POST', l.path('/commands/grant-equity-compensation?dryRun=true'), l.rw, body)
      expect(preview.status, await preview.clone().text()).toBe(200)
      const reviewed = await preview.json() as api.CommandResult
      const real = await l.api('POST', l.path('/commands/grant-equity-compensation'), ida, {
        ...body, expectedLedgerSeq: reviewed.ledgerSeq, expectedDiffSha256: reviewed.diffSha256, acknowledge: reviewed.warnings.map((warning) => warning.code),
      })
      expect(real.status, await real.clone().text()).toBe(403)
      expect(errorOf(await real.json()).code).toBe('self_dealing')
      expect({ seq: await headSeq(l), numbers: await demoRow(l), holdings: await holdings() }).toEqual(before)
      expect(await refusalsRecorded(l)).toEqual([folded, folded])

      // Another administrator records the same grant.
      await commit(l, l.rw, 'grant-equity-compensation', body)
      expect(await holdings()).toBe(before.holdings + 1)
    })

  it.each(CASES)('through %s, sent %s: has /api/me list their own record and its merge group, at the folded address', async (_how, _label, link, sent, folded) => {
    const l = await ledgerHarness()
    const ida = adminAt(sent)
    expect((await getJson<api.MeResponse>(l, ida, '/api/me')).ownStakeholderIds).toEqual([])
    await ownMergedRecord(l, link, folded)
    const me = await getJson<api.MeResponse>(l, ida, '/api/me')
    expect(me.ownStakeholderIds).toEqual([l.id('S04'), l.id('S05')].sort())
    expect(me.user.email).toBe(folded)
  })

  it.each(CASES)('through %s, sent %s: is refused preparing an agreement on their own holdings for signature', async (_how, _label, link, sent, folded) => {
    const { l, esign, prepare } = await pendingAgreement()
    await link(l, l.id('S05'), folded)
    const own = await prepare(adminAt(sent))
    expect(own.status, await own.clone().text()).toBe(403)
    expect(errorOf(await own.json()).code).toBe('self_dealing')
    const uploads = () => [...esign.templates.values()].filter((template) => template.upload !== undefined)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM esign_packets WHERE org_id = ?', l.orgId)).toBe(0)
    expect(uploads()).toEqual([])
    expect(await refusalsRecorded(l)).toEqual([folded])
    expect(await l.db.prepare("SELECT target_id FROM audit_events WHERE org_id = ? AND action = 'access.denied' AND actor_user_id = ?")
      .bind(l.orgId, IDA_USER_ID).first('target_id')).toBe(l.id('OPT-2'))

    // Another administrator prepares it, and Esign receives it.
    await json<api.EsignPacket>(await prepare(l.rw), 201)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM esign_packets WHERE org_id = ?', l.orgId)).toBe(1)
    expect(uploads()).toHaveLength(1)
  })

  it('has no address when the platform sends only spaces, and so makes no changes', async () => {
    const l = await ledgerHarness()
    const blank = adminAt('   ')
    expect((await getJson<api.MeResponse>(l, blank, '/api/me')).user.email).toBeNull()
    const dry = await l.api('POST', l.path('/commands/grant-equity-compensation?dryRun=true'), blank, await grantBody(l, 'S04'))
    expect(dry.status, await dry.clone().text()).toBe(403)
    expect(errorOf(await dry.json()).code).toBe('forbidden')
  })
})

describe('a holder signed in at an address in any case', () => {
  it.each(ADDRESSES)('sent %s: sees their own holdings, and enters a tax id on their own record only', async (_label, sent, folded) => {
    const l = await ledgerHarness({ emails: { S04: folded } })
    const holder = holderAt(sent)
    const me = await getJson<api.MeResponse>(l, holder, '/api/me')
    expect(me.portal.matches.map((match) => match.stakeholderId)).toEqual([l.id('S04')])
    expect(me.ownStakeholderIds).toEqual([])
    expect((await getJson<api.PortalOverview>(l, holder, '/api/portal/overview')).holdings.map((holding) => holding.stakeholderId)).toEqual([l.id('S04')])

    // They also sign in for S21 as its contact: S21's tax id isn't theirs to give.
    await l.db.prepare("INSERT INTO stakeholder_emails (id, org_id, stakeholder_id, email, kind, purpose, contact_name, created_at) VALUES (?, ?, ?, ?, 'contact', 'both', 'Synthetic Contact', ?)")
      .bind(crypto.randomUUID(), l.orgId, l.id('S21'), folded, l.clock.time).run()
    expect((await getJson<api.MeResponse>(l, holder, '/api/me')).portal.matches.map((match) => match.stakeholderId).sort())
      .toEqual([l.id('S04'), l.id('S21')].sort())
    const tax =(method: string, suffix: string, body?: unknown) => appRequestWithDatabase(l.db, `/api/portal/orgs/${l.orgId}${suffix}`, {
      method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }, holder, { CAPTABLE_SEAL_KEY: TEST_SEAL_KEY })
    expect(await json(await tax('PUT', '/tax-id', { kind: 'SSN', tin: '123-45-6701' }), 200)).toEqual({ taxId: { kind: 'SSN', last4: '6701' } })
    expect((await json<api.PortalTax>(await tax('GET', '/tax'), 200)).taxId).toEqual({ kind: 'SSN', last4: '6701' })
    expect((await l.db.prepare('SELECT stakeholder_id FROM stakeholder_tax_ids WHERE org_id = ?').bind(l.orgId).all()).results)
      .toEqual([{ stakeholder_id: l.id('S04') }])
    // Someone else, at another address, has no record of theirs here.
    const other = await appRequestWithDatabase(l.db, `/api/portal/orgs/${l.orgId}/tax`, {}, holderAt('IDA@XN--BCHER-KVA.TEST'), { CAPTABLE_SEAL_KEY: TEST_SEAL_KEY })
    expect(other.status).toBe(404)
  })

  it.each(ADDRESSES)('sent %s: finds the agreement waiting for their signature, and signs it as the address it went to', async (_label, sent, folded) => {
    const { l, esign, prepare } = await pendingAgreement({ S05: folded })
    const packet = await json<api.EsignPacket>(await prepare(l.rw), 201)
    await l.db.prepare(
      `INSERT INTO org_signatories (id, org_id, name, title, capabilities, active, created_at, updated_at, email) VALUES (?, ?, ?, ?, '[]', 1, ?, ?, ?)`,
    ).bind('00000000-0000-4000-8000-0000000000c1', l.orgId, 'Sam Signatory', 'Chief Executive Officer', l.clock.time, l.clock.time, 'sam.signatory@example.test').run()
    // The holder's one address, as the record holds it.
    const envelope = await json<api.EsignEnvelope>(await call(l, esign.env(), 'POST', '/esign/envelopes', l.rw,
      { packetId: packet.id, companySignatoryId: '00000000-0000-4000-8000-0000000000c1' }, crypto.randomUUID()), 201)
    expect(envelope.signers[0]).toMatchObject({ party: 'holder', email: folded })

    const atRoot = { ...l, path: (suffix: string) => suffix }
    const holder = holderAt(sent)
    const list = await json<api.SigningTaskList>(await call(atRoot, esign.env(), 'GET', '/api/signing', holder), 200)
    expect(list.items.map((item) => [item.signatureRequestId, item.party, item.turn])).toEqual([[envelope.signers[0]!.signatureRequestId, 'holder', 'yours']])
    await json<api.SigningView>(await call(atRoot, esign.env(), 'POST', `/api/signing/${envelope.signers[0]!.signatureRequestId}/view`, holder), 200)
    expect(esign.views.at(-1)!.body).toMatchObject({ signedInEmail: folded })
    // Someone else, at another address, has nothing to sign.
    expect((await json<api.SigningTaskList>(await call(atRoot, esign.env(), 'GET', '/api/signing', holderAt('IDA@XN--BCHER-KVA.TEST')), 200)).items).toEqual([])
  })
})
