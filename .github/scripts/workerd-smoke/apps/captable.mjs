// Cap Table's workerd smoke checks (smoke.mjs --app captable): the main paths with synthetic data, one organization
// kept apart from another, a template import, document uploads and downloads up to the 10 MiB limit, and the holder
// view. Then what reaches outside the Worker, against the stand-ins (captable-stand-ins.mjs): a grant sent for
// signature through Esign, the platform's tick sending the signing link through the mail relay and bringing the signed
// agreement back, and the company archive exported, an import abandoned, and the archive restored with new ids and with
// its own. The archive is read and written with the browser's own code (src/app/shared/archive), which Node runs from
// its TypeScript as it is.
import { createHash, randomUUID } from 'node:crypto'
import { strToU8, unzipSync, zipSync } from 'fflate'
import * as archive from '../../../../captable/src/app/shared/archive/index.ts'
import { CLIENT_ID, CLIENT_SECRET, blankPdf, startStandIns } from './captable-stand-ins.mjs'

const AS_OF = '2026-10-27'
const GRANT_DATE = '2026-11-02'
const HOLDER_EMAIL = 'smoke.holder@example.test'
/** Both parties' signature and date boxes, on the agreement's second page. */
const BOXES = [
  { type: 'Signature', role: 'holder', page: 2, required: true, rect: { x: 0.1, y: 0.5, width: 0.3, height: 0.05 } },
  { type: 'Date signed', role: 'holder', page: 2, required: true, rect: { x: 0.1, y: 0.6, width: 0.3, height: 0.05 } },
  { type: 'Signature', role: 'company', page: 2, required: true, rect: { x: 0.1, y: 0.7, width: 0.3, height: 0.05 } },
  { type: 'Date signed', role: 'company', page: 2, required: true, rect: { x: 0.1, y: 0.8, width: 0.3, height: 0.05 } },
]

/** The harness waits for this path to answer this status before the checks start. */
export const ready = { path: '/api/health', status: 200 }

/** The mail relay, the token endpoint and Esign, for the organization the checks connect to Esign. */
export function standIns() {
  return startStandIns({ organizationId: 'smoke-console-org' })
}

function identity(
  role = 'OWNER',
  email = 'owner@example.test',
  userId = `smoke-${role.toLowerCase()}`,
  organizationId = 'smoke-console-org',
) {
  return {
    'x-suger-user-id': userId,
    'x-suger-organization-id': organizationId,
    'x-suger-app-id': 'captable-workerd-smoke',
    'x-suger-app-role': role,
    'x-suger-user-email': email,
    'x-suger-user-name': 'Smoke Test User',
  }
}

function sameOriginHeaders(base, headers = {}) {
  return { ...identity(), Origin: base, 'Sec-Fetch-Site': 'same-origin', ...headers }
}

function xml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function column(index) {
  let value = index + 1
  let letters = ''
  while (value > 0) {
    value -= 1
    letters = String.fromCharCode(65 + value % 26) + letters
    value = Math.floor(value / 26)
  }
  return letters
}

function rowXml(row, values) {
  const cells = values.map((value, index) => value === '' ? ''
    : `<c r="${column(index)}${row}" t="inlineStr"><is><t>${xml(value)}</t></is></c>`).join('')
  return `<row r="${row}">${cells}</row>`
}

/** Fill the app-generated workbook so the smoke always exercises the public template format. */
function syntheticTemplate(blank) {
  const archive = unzipSync(blank)
  const rows = new Map([
    [2, ['Smoke Example, Inc.', AS_OF, 'USD']],
    [3, ['holder_1', 'Smoke Holder', 'Individual', 'Founder', 'smoke.holder@example.test', '', '']],
    [4, ['common', 'Common Stock', 'Common', '1000', '', '0.01']],
    [5, ['plan_1', 'Smoke Stock Plan', 'common', '200', '2024-01-01', '90']],
    [6, ['CS-1', 'holder_1', 'common', '', '100', '2024-01-02', '0.01']],
  ])
  for (const [sheet, values] of rows) {
    const name = `xl/worksheets/sheet${sheet}.xml`
    const current = new TextDecoder().decode(archive[name])
    if (!current.includes('</sheetData>')) throw new Error(`Generated workbook is missing ${name}`)
    archive[name] = strToU8(current.replace('</sheetData>', `${rowXml(2, values)}</sheetData>`))
  }
  return zipSync(archive, { level: 6 })
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** A change from the app's own pages: same origin, JSON, a new idempotency key. */
function write(base, body, who = identity(), method = 'POST') {
  return {
    method,
    headers: sameOriginHeaders(base, { ...who, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }),
    body: JSON.stringify(body),
  }
}

async function upload(base, json, orgId, bytes, { filename, kind = 'OTHER', link = null, label }) {
  return json(base, `/api/orgs/${orgId}/documents`, {
    method: 'POST',
    headers: sameOriginHeaders(base, {
      'Content-Type': 'application/pdf', 'X-Filename': filename, 'X-Document-Kind': kind,
      'X-Content-SHA256': sha256(bytes), 'Idempotency-Key': randomUUID(),
      ...(link ? { 'X-Link-Target': link.target, 'X-Link-Id': link.id, 'X-Link-Role': link.role } : {}),
    }),
    body: bytes,
  }, 201, label)
}

/** The platform's tick: no identity, and `x-suger-access-via: schedule`. */
function tick(base, json, label) {
  return json(base, '/api/scheduled', { method: 'POST', headers: { 'x-suger-access-via': 'schedule' } }, 200, label)
}

function multipartTemplate(bytes, commit = false) {
  const form = new FormData()
  if (!commit) form.set('source', 'template')
  form.set('asOfDate', AS_OF)
  form.set('timezone', 'America/New_York')
  form.set('jurisdiction', 'US-NY')
  form.set('fiscalYearEnd', '09-30')
  form.set('files', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'smoke-cap-table.xlsx')
  return form
}

export default async function checks({ base, response, json, standIns }) {
  await response(base, '/api/health', {}, 200, 'health')
  await response(base, '/api/me', {}, 401, 'missing console identity')
  const owner = sameOriginHeaders(base)
  const setupMe = await json(base, '/api/me', { headers: owner }, 200, 'owner setup state')
  if (setupMe.company !== null) throw new Error('owner setup state: expected no company')
  await response(base, '/companies/deep-link', {}, 200, 'SPA deep link')
  await response(base, '/api/__suger/version', { headers: owner }, 200, 'runtime version')
  await response(base, '/api/__suger/app-builder/data', {}, 404, 'app builder data panel closed without identity')
  await response(base, '/api/__suger/app-builder/data', { headers: owner }, 404, 'app builder data panel closed with identity')

  await response(base, '/api/orgs', {
    method: 'POST',
    headers: sameOriginHeaders('https://outside.example.test', {
      Origin: 'https://outside.example.test', 'Sec-Fetch-Site': 'cross-site',
      'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(),
    }),
    body: JSON.stringify({ orgKey: 'should-not-exist', legalName: 'Blocked, Inc.', displayName: 'Blocked', timezone: 'UTC' }),
  }, 403, 'cross-origin write refused')

  const placeholder = await json(base, '/api/orgs', {
    method: 'POST', headers: sameOriginHeaders(base, { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }),
    body: JSON.stringify({ orgKey: 'smoke-example', legalName: 'Smoke Placeholder, Inc.', displayName: 'Smoke Placeholder',
      timezone: 'America/New_York', jurisdiction: 'US-NY', currency: 'USD', fiscalYearEnd: '09-30' }),
  }, 201, 'empty company setup')
  await response(base, `/api/orgs/${placeholder.id}/dashboard`, { headers: owner }, 200, 'empty dashboard')
  await response(base, `/api/admin/orgs/${placeholder.id}/verify-ledger`, {
    method: 'POST', headers: sameOriginHeaders(base, { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }), body: '{}',
  }, 200, 'empty ledger verification')
  await response(base, `/api/orgs/${placeholder.id}/process-due`, { method: 'POST', headers: owner }, 200, 'empty process-due')

  const blank = await response(base, '/api/import/template', { headers: owner }, 200, 'template download')
  const workbook = syntheticTemplate(blank.body)
  const preview = await json(base, '/api/import/preview', {
    method: 'POST', headers: owner, body: multipartTemplate(workbook),
  }, 201, 'template import preview')
  if (!preview.preview.canImport || preview.preview.problems.some((problem) => problem.severity === 'error')) {
    throw new Error(`template import preview was not ready: ${JSON.stringify(preview.preview.problems)}`)
  }
  if (preview.preview.counts.stakeholders !== 1 || preview.preview.counts.securities !== 1) {
    throw new Error(`template import preview had wrong counts: ${JSON.stringify(preview.preview.counts)}`)
  }
  const secondIdentity = identity('OWNER', 'second.owner@example.test', 'smoke-second-owner', 'smoke-console-org-2')
  const secondOwner = sameOriginHeaders(base, secondIdentity)
  const secondSetup = await json(base, '/api/me', { headers: secondOwner }, 200, 'second organization setup state')
  if (secondSetup.company !== null) throw new Error('second organization setup state: expected no company')
  await response(base, `/api/orgs/${placeholder.id}/dashboard`, { headers: secondOwner }, 404, 'second organization cannot read first dashboard')
  await response(base, `/api/import/runs/${preview.runId}/commit`, {
    method: 'POST',
    headers: sameOriginHeaders(base, { ...secondIdentity, 'Idempotency-Key': randomUUID() }),
    body: multipartTemplate(workbook, true),
  }, 404, 'second organization cannot commit first import')
  await response(base, `/api/import/runs/${preview.runId}`, {
    headers: secondOwner,
  }, 404, 'second organization cannot read first import')
  const secondCompany = await json(base, '/api/orgs', {
    method: 'POST',
    headers: sameOriginHeaders(base, {
      ...secondIdentity, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(),
    }),
    body: JSON.stringify({ orgKey: 'smoke-example', legalName: 'Second Smoke Example, Inc.', displayName: 'Second Smoke Example',
      timezone: 'UTC', jurisdiction: 'US-DE', currency: 'USD', fiscalYearEnd: '12-31' }),
  }, 201, 'second organization company setup')
  await response(base, `/api/orgs/${secondCompany.id}/dashboard`, { headers: secondOwner }, 200, 'second organization dashboard')
  await response(base, `/api/admin/orgs/${placeholder.id}/verify-ledger`, {
    method: 'POST',
    headers: sameOriginHeaders(base, { ...secondIdentity, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }),
    body: '{}',
  }, 404, 'second organization cannot verify first ledger')
  const imported = await json(base, `/api/import/runs/${preview.runId}/commit`, {
    method: 'POST', headers: sameOriginHeaders(base, { 'Idempotency-Key': randomUUID() }), body: multipartTemplate(workbook, true),
  }, 200, 'template import commit')
  await response(base, `/api/orgs/${imported.orgId}/cap-table?asOf=${AS_OF}`, { headers: owner }, 200, 'cap table after import')
  await response(base, `/api/orgs/${imported.orgId}/dashboard`, { headers: owner }, 200, 'dashboard after import')
  await response(base, `/api/orgs/${imported.orgId}/dashboard`, { headers: secondOwner }, 404, 'second organization remains isolated')
  await response(base, `/api/orgs/${secondCompany.id}/dashboard`, { headers: owner }, 404, 'first organization remains isolated')
  const holderHeaders = sameOriginHeaders(base, identity('USER', 'smoke.holder@example.test', 'smoke-holder'))
  const holderOverview = await json(base, '/api/portal/overview', { headers: holderHeaders }, 200, 'matching holder view')
  const secondHolderHeaders = sameOriginHeaders(base, identity(
    'USER', 'smoke.holder@example.test', 'smoke-holder', 'smoke-console-org-2',
  ))
  await response(base, '/api/portal/overview', { headers: secondHolderHeaders }, 404, 'second organization holder remains isolated')
  await response(base, `/api/admin/orgs/${imported.orgId}/verify-ledger`, {
    method: 'POST', headers: sameOriginHeaders(base, { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }), body: '{}',
  }, 200, 'imported ledger verification')

  const secondPreview = await json(base, '/api/import/preview', {
    method: 'POST', headers: owner, body: multipartTemplate(workbook),
  }, 201, 'second import preview')
  await response(base, `/api/import/runs/${secondPreview.runId}/commit`, {
    method: 'POST', headers: sameOriginHeaders(base, { 'Idempotency-Key': randomUUID() }), body: multipartTemplate(workbook, true),
  }, 409, 'second import refused')

  const documentBytes = new Uint8Array(1_600_000)
  for (let index = 0; index < documentBytes.length; index += 1) documentBytes[index] = index % 251
  documentBytes.set(new TextEncoder().encode('%PDF-1.7\n% synthetic workerd smoke\n'))
  const uploaded = await json(base, `/api/orgs/${imported.orgId}/documents`, {
    method: 'POST',
    headers: sameOriginHeaders(base, {
      'Content-Type': 'application/pdf', 'X-Filename': 'synthetic-smoke.pdf', 'X-Document-Kind': 'GRANT_AGREEMENT',
      'X-Content-SHA256': sha256(documentBytes), 'Idempotency-Key': randomUUID(),
      'X-Link-Target': 'stakeholder', 'X-Link-Id': holderOverview.holdings[0].stakeholderId, 'X-Link-Role': 'AGREEMENT',
    }),
    body: documentBytes,
  }, 201, 'chunked document upload')
  await response(base, `/api/orgs/${imported.orgId}/documents/${uploaded.id}/holder-visibility`, {
    method: 'POST',
    headers: sameOriginHeaders(base, { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }),
    body: JSON.stringify({ version: 1, visible: true }),
  }, 200, 'holder document visibility')
  const editor = sameOriginHeaders(base, identity('EDITOR', 'editor@example.test', 'smoke-editor'))
  const downloaded = await response(base, `/api/orgs/${imported.orgId}/documents/${uploaded.id}/download`, { headers: editor }, 200, 'EDITOR document download')
  if (sha256(downloaded.body) !== sha256(documentBytes)) throw new Error('Document download bytes differed from the upload')
  await response(base, `/api/portal/documents/${uploaded.id}/download`, {
    headers: holderHeaders,
  }, 200, 'matching holder document download')
  await response(base, `/api/portal/documents/${uploaded.id}/download`, {
    headers: secondHolderHeaders,
  }, 404, 'second organization cannot download first holder document')
  const viewer = sameOriginHeaders(base, identity('VIEWER', 'unmatched@example.test', 'smoke-viewer'))
  await response(base, '/api/portal/overview', { headers: viewer }, 404, 'unmatched VIEWER refused')

  const context = { base, response, json, standIns }
  const large = await largestDocument(context, imported.orgId)
  await eSignature(context, imported.orgId, holderOverview.holdings[0].stakeholderId)
  await companyArchive(context, imported.orgId, large)
}

/** A document of exactly 10 MiB, the most a document may be, uploaded and downloaded whole. */
async function largestDocument({ base, response, json }, orgId) {
  const bytes = new Uint8Array(10 * 1024 * 1024)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = (index * 7) % 253
  bytes.set(new TextEncoder().encode('%PDF-1.7\n% synthetic 10 MiB workerd smoke\n'))
  const uploaded = await upload(base, json, orgId, bytes, { filename: 'synthetic-10-mib.pdf', label: '10 MiB document upload' })
  const downloaded = await response(base, `/api/orgs/${orgId}/documents/${uploaded.id}/download`, { headers: sameOriginHeaders(base) }, 200, '10 MiB document download')
  if (sha256(downloaded.body) !== sha256(bytes)) throw new Error('The 10 MiB document came back different')
  return { id: uploaded.id, sha256: sha256(bytes) }
}

/**
 * A grant awaiting both signatures, sent for signature through the Esign stand-in: the company's Esign client saved
 * (its secret sealed under the test key ring), a template from boxes placed in Esign's editor, a packet, the envelope.
 * The tick sends the holder's signing link through the relay; once everyone has signed in Esign, the next tick brings
 * the signed agreement back and the grant is executed.
 */
async function eSignature({ base, json, standIns }, orgId, holderId) {
  const owner = sameOriginHeaders(base)
  const company = await json(base, `/api/orgs/${orgId}`, { headers: owner }, 200, 'company before e-signature')
  await json(base, `/api/orgs/${orgId}/kill-switches`, write(base, { version: company.version, holderMailHold: false }), 200, 'holder-mail hold turned off')
  const common = (await json(base, `/api/orgs/${orgId}/stock-classes`, { headers: owner }, 200, 'share classes')).items[0]
  const plan = (await json(base, `/api/orgs/${orgId}/stock-plans`, { headers: owner }, 200, 'equity plans')).items[0]
  if (!common || !plan) throw new Error('The imported company has no share class or no equity plan')
  const consent = await upload(base, json, orgId, blankPdf(1), { filename: 'synthetic-board-consent.pdf', kind: 'BOARD_CONSENT', label: 'board consent upload' })
  const report = await upload(base, json, orgId, blankPdf(1), { filename: 'synthetic-409a.pdf', kind: 'VALUATION_REPORT', label: 'valuation report upload' })
  const valuation = await json(base, `/api/orgs/${orgId}/valuations`, write(base, {
    provider: 'Example Valuation Partners', effectiveDate: AS_OF, prices: [{ stockClassId: common.id, pricePerShare: '0.01' }], reportDocumentId: report.id,
  }), 201, '409A valuation')
  const grant = {
    stockPlanId: plan.id, stakeholderId: holderId, quantity: '48', board: { approvalDate: GRANT_DATE, consentDocumentId: consent.id },
    optionType: 'NSO',
    vesting: {
      terms: { explicit: [{ date: '2027-11-02', quantity: '48' }] }, vestingStartDate: GRANT_DATE, earlyExercisable: false,
      accelerationTerms: { kind: 'NONE' }, matchesSignedAgreement: true,
    },
    exercisePrice: '0.01', valuationId: valuation.id, expirationDate: '2036-11-01', exemption: { federal: 'RULE_701' },
    awaitingSignatures: { missing: 'both' },
  }
  const dryRun = await json(base, `/api/orgs/${orgId}/commands/grant-equity-compensation?dryRun=true`, write(base, grant), 200, 'grant dry run')
  const granted = await json(base, `/api/orgs/${orgId}/commands/grant-equity-compensation`, write(base, {
    ...grant, expectedLedgerSeq: dryRun.ledgerSeq, expectedDiffSha256: dryRun.diffSha256, acknowledge: dryRun.warnings.map((warning) => warning.code),
  }), 200, 'grant awaiting both signatures')
  const securityId = granted.created.securityIds[0]
  const signatory = await json(base, `/api/orgs/${orgId}/signatories`, write(base, {
    name: 'Sam Signatory', title: 'Chief Executive Officer', email: 'signatory@example.test',
  }), 201, 'company signatory')
  const agreement = await upload(base, json, orgId, blankPdf(2), {
    filename: 'synthetic-notice-of-grant.pdf', kind: 'GRANT_AGREEMENT', link: { target: 'security', id: securityId, role: 'AGREEMENT' }, label: 'agreement upload',
  })

  const connection = await json(base, `/api/orgs/${orgId}/esign/connection`, write(base, {
    version: 0, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, enabled: true, confirmation: 'CONFIRM',
  }, identity(), 'PUT'), 200, 'Esign connection saved and tested')
  if (connection.status !== 'connected' || connection.lastTest?.ok !== true) throw new Error(`Esign connection test failed: ${JSON.stringify(connection.lastTest)}`)
  const session = await json(base, `/api/orgs/${orgId}/esign/editor-sessions`, write(base, { documentId: agreement.id }), 201, 'Esign editor session')
  standIns.esign.save(session.sessionId, BOXES)
  const template = await json(base, `/api/orgs/${orgId}/esign/templates`, write(base, { sessionId: session.sessionId, name: 'Smoke notice of grant' }), 201, 'signing template')
  const packet = await json(base, `/api/orgs/${orgId}/esign/packets`, write(base, {
    securityId, documents: [{ documentId: agreement.id, templateId: template.id }],
  }), 201, 'packet prepared')
  const envelope = await json(base, `/api/orgs/${orgId}/esign/envelopes`, write(base, {
    packetId: packet.id, holderEmail: HOLDER_EMAIL, companySignatoryId: signatory.id,
  }), 201, 'envelope sent')
  if (envelope.status !== 'IN_PROGRESS') throw new Error(`envelope sent: ${envelope.status}`)

  const first = await tick(base, json, 'tick sends the signing link')
  if (first.jobs.outbox?.status !== 'ok' || first.jobs.esign?.status !== 'ok') throw new Error(`tick sends the signing link: ${JSON.stringify(first.jobs)}`)
  const link = standIns.mail.find((message) => message.to === HOLDER_EMAIL)
  if (!link || !link.text.includes('/signing')) throw new Error(`The relay was sent no signing link for the holder: ${JSON.stringify(standIns.mail.map((message) => message.to))}`)

  standIns.esign.complete(envelope.envelopeId, 2)
  const second = await tick(base, json, 'tick brings the signed agreement back')
  if (second.jobs.esign?.status !== 'ok') throw new Error(`tick brings the signed agreement back: ${JSON.stringify(second.jobs)}`)
  const envelopes = await json(base, `/api/orgs/${orgId}/esign/envelopes`, { headers: owner }, 200, 'envelopes after signing')
  const signed = envelopes.items.find((item) => item.id === envelope.id)
  if (signed?.status !== 'COMPLETED' || !signed.signedDocumentId) throw new Error(`envelopes after signing: ${JSON.stringify(signed)}`)
  const security = await json(base, `/api/orgs/${orgId}/securities/${securityId}`, { headers: owner }, 200, 'grant after signing')
  if (security.executionStatus !== 'executed') throw new Error(`grant after signing: ${security.executionStatus}`)
}

/** The import routes, as the setup page reaches them, for one organization's owner. */
function importClient({ base, json, response }, who) {
  const headers = sameOriginHeaders(base, who)
  const send = (body) => ({ method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return {
    open: async () => (await json(base, '/api/archive-imports/open', { headers }, 200, 'open import')).import,
    preflight: async (table, ids) => (await json(base, '/api/archive-imports/preflight', send({ table, ids }), 200, `preflight ${table}`)).collisions,
    create: (request) => json(base, '/api/archive-imports', send(request), 201, 'import created'),
    step: async (importId, step) => (await json(base, `/api/archive-imports/${importId}/steps`, send(step), 200, 'import step')).stepsDone,
    document: async (importId, id, sha, bytes) => {
      const result = await response(base, `/api/archive-imports/${importId}/documents/${id}`, {
        method: 'PUT', headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-Content-SHA256': sha }, body: bytes,
      }, 200, `import document of ${bytes.byteLength} bytes`)
      return JSON.parse(new TextDecoder().decode(result.body)).missingDocuments
    },
    finish: (importId) => json(base, `/api/archive-imports/${importId}/finish`, send({}), 200, 'import finish'),
  }
}

/** Restores `zip` into the organization of `who` to its arrival, checks its ledger and its largest document, and releases it. */
async function restore(context, zip, idMode, who, largest) {
  const { base, json, response } = context
  const headers = sameOriginHeaders(base, who)
  const prepared = archive.prepareImport(await archive.readArchive(zip), idMode, Date.now())
  const done = await archive.runImport(importClient(context, who), prepared, null)
  if (done.status !== 'arrived') throw new Error(`${idMode} restore: ${done.status} ${JSON.stringify(done.finish)}`)
  const verified = await json(base, `/api/admin/orgs/${done.orgId}/verify-ledger`, write(base, {}, who), 200, `${idMode} restore ledger verification`)
  if (verified.ok !== true) throw new Error(`${idMode} restore ledger verification: ${JSON.stringify(verified)}`)
  const copy = [...prepared.documents].find(([, document]) => document.sha256 === largest.sha256)
  if (!copy) throw new Error(`${idMode} restore: the 10 MiB document isn't in the archive`)
  const downloaded = await response(base, `/api/orgs/${done.orgId}/documents/${copy[0]}/download`, { headers }, 200, `${idMode} restore 10 MiB document download`)
  if (sha256(downloaded.body) !== largest.sha256) throw new Error(`${idMode} restore: the 10 MiB document came back different`)
  const org = await json(base, `/api/orgs/${done.orgId}`, { headers }, 200, `${idMode} restore arrived frozen`)
  if (org.frozen !== 'arrival') throw new Error(`${idMode} restore arrived frozen: ${org.frozen}`)
  const released = await json(base, `/api/archive-imports/${done.id}/release`, write(base, { version: done.version, confirmation: org.displayName }, who), 200, `${idMode} restore released`)
  if (released.status !== 'released') throw new Error(`${idMode} restore released: ${released.status}`)
  return done
}

/**
 * The company archive: exported under its lease (the company frozen meanwhile), an import begun and abandoned, then
 * restored beside the original with new ids, and, as a copy of it under fresh ids, restored keeping its own: each in
 * an organization of its own, arriving frozen until it is released by name.
 */
async function companyArchive(context, orgId, largest) {
  const { base, json, response } = context
  const owner = sameOriginHeaders(base)
  const exportBase = `/api/orgs/${orgId}/archive/export`
  const lease = await json(base, exportBase, write(base, {}), 201, 'export lease')
  const auth = { leaseId: lease.leaseId, token: lease.token }
  const frozen = await json(base, `/api/orgs/${orgId}`, { headers: owner }, 200, 'company frozen for the export')
  if (frozen.frozen !== 'export') throw new Error(`company frozen for the export: ${frozen.frozen}`)
  const read = await archive.readCompany({
    rows: (table, after) => json(base, `${exportBase}/rows`, write(base, { ...auth, table, after }), 200, `export rows of ${table}`),
    document: async (id) => (await response(base, `${exportBase}/documents/${id}`, write(base, auth), 200, 'export document')).body,
  })
  const built = archive.buildArchive({ source: 'export', orgId, exportedAt: Date.now(), snapshot: lease.snapshot, read })
  await response(base, `${exportBase}/finish`, write(base, { ...auth, manifestSha256: built.manifestSha256 }), 200, 'export finished')
  const after = await json(base, `/api/orgs/${orgId}`, { headers: owner }, 200, 'company after the export')
  if (after.frozen !== null) throw new Error(`company after the export: frozen ${after.frozen}`)
  const zip = archive.zipArchive(built.files)

  const third = identity('OWNER', 'third.owner@example.test', 'smoke-third-owner', 'smoke-console-org-3')
  await json(base, '/api/me', { headers: sameOriginHeaders(base, third) }, 200, 'third organization setup state')
  const abandoned = archive.prepareImport(await archive.readArchive(zip), 'remap', Date.now())
  const client = importClient(context, third)
  const begun = await client.create(abandoned.request)
  await client.step(begun.id, abandoned.steps[0])
  const open = await client.open()
  if (open?.id !== begun.id || open.stepsDone !== 1) throw new Error(`open import after a step: ${JSON.stringify(open)}`)
  const ended = await json(base, `/api/archive-imports/${begun.id}/abandon`, write(base, { version: open.version, confirmation: after.displayName }, third), 200, 'import abandoned')
  if (ended.status !== 'abandoned') throw new Error(`import abandoned: ${ended.status}`)
  if (await client.open() !== null) throw new Error('An abandoned import is still open')
  await restore(context, zip, 'remap', third, largest)

  // The keep restore needs ids this database doesn't hold yet: the archive again, under fresh ids, as its own export.
  const contents = await archive.readArchive(zip)
  const fresh = archive.remapArchive(contents.tables, orgId, Date.now())
  const head = fresh.tables.ledger_heads[0]
  const documentTable = archive.ARCHIVE_TABLES.find((table) => table.name === 'documents')
  const documents = archive.sortRows(documentTable, fresh.tables.documents)
    .map((row) => ({ id: String(row.id), sha256: String(row.sha256), bytes: Number(row.byte_size) }))
  const copy = archive.buildArchive({
    source: 'export', orgId: fresh.orgId, exportedAt: Date.now(),
    snapshot: { ...lease.snapshot, ledger: { seq: Number(head.seq), headHash: head.head_hash ?? null } },
    read: { tables: fresh.tables, blobs: contents.blobs, documents },
  })
  const fourth = identity('OWNER', 'fourth.owner@example.test', 'smoke-fourth-owner', 'smoke-console-org-4')
  await json(base, '/api/me', { headers: sameOriginHeaders(base, fourth) }, 200, 'fourth organization setup state')
  const kept = await restore(context, archive.zipArchive(copy.files), 'keep', fourth, largest)
  if (kept.orgId !== fresh.orgId) throw new Error(`keep restore: arrived as ${kept.orgId}, not ${fresh.orgId}`)
}
