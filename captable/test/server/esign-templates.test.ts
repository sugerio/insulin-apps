import { describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { concurrently, ledgerHarness, type LedgerHarness } from '../support/ledger-helpers.ts'
import { CLIENT_ID, CLIENT_SECRET, ESIGN_ORIGIN, FakeEsign, type FakeField } from '../support/fake-esign.ts'
import { addFile, call, connect, FIELDS, json, newTemplate, openEditor, pdf, rect, refusal } from '../support/esign-helpers.ts'

// Signing templates (routes/esign-templates.ts): someone who records changes places the signers' boxes on a PDF of the
// company in Esign's editor, which Cap Table's page frames, and keeps them as a template. Cap Table reads the boxes from
// Esign, never from the page, and keeps only boxes it can sign and fill: every box required, a party's or a value it
// fills from the grant, on a page the document has.

const ADMIN_MCP = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })
const EDITOR = consoleHeaders({ userId: 'esign-editor', role: 'EDITOR', email: 'esign.editor@example.test', name: 'Editor Example' })
const APP_ORIGIN = 'https://captable.apps.example.test'

async function audits(l: LedgerHarness) {
  const { results } = await l.db.prepare(
    "SELECT action, details FROM audit_events WHERE org_id = ? AND action LIKE 'esign.template%' ORDER BY org_seq",
  ).bind(l.orgId).all<{ action: string; details: string }>()
  return results.map((entry): Record<string, unknown> => ({ action: entry.action, ...JSON.parse(entry.details) as Record<string, unknown> }))
}

describe('signing templates', () => {
  it('opens Esign\'s editor on a PDF of the company for Cap Table\'s page, and keeps the boxes saved there as a template', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const bytes = await pdf(2)
    const documentId = await addFile(l, bytes)

    const session = await openEditor(l, esign, { documentId })
    expect(session).toEqual({ sessionId: 'edit-1', url: `${ESIGN_ORIGIN}/editor/page/edit-1#code=code-1`, origin: ESIGN_ORIGIN, expiresAt: l.clock.time + 2 * 3_600_000 })
    // Bound to Cap Table's own address; the editor offers the signers' roles and only the values Cap Table fills in.
    expect(esign.sessions.get('edit-1')!.request).toEqual({
      allowedParentOrigin: APP_ORIGIN, roles: ['holder', 'company'], name: 'Notice of grant.pdf',
      metadata: { 'captable.org': l.orgId, 'captable.document': documentId }, prefill: api.ESIGN_PREFILLS,
    })
    expect(esign.sessions.get('edit-1')!.source).toEqual(bytes)

    const early = await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: 'edit-1', name: 'Notice of grant' })
    expect(await refusal(early)).toEqual([422, 'invariant_violation', ['ESIGN_EDITOR_NOT_SAVED'], 'The boxes aren\'t saved yet: choose Save in the editor first'])

    const esignTemplateId = esign.save('edit-1', FIELDS)
    const created = await json<api.EsignTemplate>(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: 'edit-1', name: '  Notice of grant ' }), 201)
    expect(created).toMatchObject({
      name: 'Notice of grant', pageCount: 2, editable: true, createdBy: 'Admin Example', updatedBy: 'Admin Example', archivedAt: null, version: 1,
      summary: { holder: { signatures: 1, dates: 1, titles: 0, texts: 1 }, company: { signatures: 1, dates: 1, titles: 0, texts: 0 }, prefill: ['holder.name'] },
    })
    expect(created.boxes.map((box) => [box.id, box.type, box.party, box.page, box.name ?? box.label ?? null])).toEqual([
      ['prefill-1', 'Prefill', null, 1, 'holder.name'],
      ['holder-signature-1', 'Signature', 'holder', 2, null],
      ['holder-date-1', 'Date signed', 'holder', 2, null],
      ['company-signature-1', 'Signature', 'company', 2, null],
      ['company-date-1', 'Date signed', 'company', 2, null],
      ['holder-text-1', 'Text', 'holder', 2, 'Printed name'],
    ])
    expect(await l.db.prepare('SELECT esign_template_id, source_sha256, page_count FROM esign_templates WHERE id = ?').bind(created.id).first())
      .toEqual({ esign_template_id: esignTemplateId, source_sha256: expect.stringMatching(/^[0-9a-f]{64}$/), page_count: 2 })
    expect(await audits(l)).toEqual([{ action: 'esign.template_saved', documentId, pages: 2, boxes: 6, summary: 'Signing template saved' }])

    // A session keeps what it saved once.
    const twice = await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: 'edit-1', name: 'Another' })
    expect((await refusal(twice)).slice(0, 3)).toEqual([422, 'invariant_violation', ['ESIGN_EDITOR_SESSION_INVALID']])

    // Everyone who sees the cap table sees the templates, and whether boxes can be placed.
    for (const identity of [l.rw, l.ro, ADMIN_MCP]) {
      expect(await json(await call(l, esign.env(), 'GET', '/esign/templates', identity), 200)).toEqual({ esignReady: true, items: [created] })
    }
  })

  it('keeps a session\'s boxes once, when two saves race', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const session = await openEditor(l, esign, { documentId: await addFile(l, await pdf(2)) })
    esign.save(session.sessionId, FIELDS)
    const answers = await concurrently([1, 2].map((n) => () => call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: `Notice ${n}` })))
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_templates').first('n')).toBe(1)
  })

  it('refuses boxes Cap Table can\'t sign or fill, and says which', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const signature = FIELDS[1]!
    const cases: [FakeField[], string, { name: string; default?: string }[]?][] = [
      [[{ ...signature, required: false }], 'Every box is required: tick Required on each box in the editor'],
      [[{ ...signature, role: 'witness' }], 'Boxes belong to the holder or the company, not witness'],
      [[{ ...signature, type: 'Initials' }], 'Cap Table uses signature, date, title, text and pre-filled boxes only: remove the Initials box'],
      [[signature, { ...FIELDS[0]!, name: 'partner.name', label: 'Partner' }], 'Cap Table can\'t fill the pre-filled box Partner: remove it, and place only the pre-filled boxes the editor offers'],
      [[signature, FIELDS[0]!], 'Cap Table fills Holder name from each grant: clear the value typed for it in the editor', [{ name: 'holder.name', default: 'Avery Example' }]],
      [[{ ...signature, page: 3 }], 'A box is on a page the document doesn\'t have'],
      [Array.from({ length: 21 }, (_, n) => ({ ...signature, rect: rect(n / 25) })), 'Esign signs at most 20 boxes that signers fill in; this template has 21'],
    ]
    for (const [fields, message, prefill] of cases) {
      const session = await openEditor(l, esign, { documentId })
      esign.save(session.sessionId, fields, prefill)
      const refused = await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Notice of grant' })
      expect(await refusal(refused)).toEqual([422, 'invariant_violation', ['ESIGN_BOXES_INVALID'], message])
    }
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_templates').first('n')).toBe(0)
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_editor_sessions WHERE used_at IS NOT NULL').first('n')).toBe(0)
  })

  it('uses a session only for whoever opened it, within two hours, through the connection as it was', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const keep = (sessionId: string, identity = l.rw) => call(l, esign.env(), 'POST', '/esign/templates', identity, { sessionId, name: 'Notice of grant' })
    const invalid = [422, 'invariant_violation', ['ESIGN_EDITOR_SESSION_INVALID'], 'This editor has closed, or was opened by someone else: open it again']

    const mine = await openEditor(l, esign, { documentId })
    esign.save(mine.sessionId, FIELDS)
    expect(await refusal(await keep(mine.sessionId, l.sa))).toEqual(invalid)
    expect(await refusal(await keep('edit-unknown'))).toEqual(invalid)

    const late = await openEditor(l, esign, { documentId })
    esign.save(late.sessionId, FIELDS)
    l.clock.time += 2 * 3_600_000
    expect(await refusal(await keep(late.sessionId))).toEqual(invalid)

    const before = await openEditor(l, esign, { documentId })
    esign.save(before.sessionId, FIELDS)
    // An app admin enters the client again: what was opened before goes through it no more.
    const resaved = await call(l, esign.env(), 'PUT', '/esign/connection', l.sa, { version: 1, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, enabled: true, confirmation: 'CONFIRM' })
    expect(resaved.status).toBe(200)
    expect(await refusal(await keep(before.sessionId))).toEqual(invalid)
    const after = await openEditor(l, esign, { documentId })
    esign.save(after.sessionId, FIELDS)
    expect((await keep(after.sessionId)).status).toBe(201)
  })

  it('refuses a name another template in use has, whatever its case, and frees it once that one is archived', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const first = await newTemplate(l, esign, documentId)
    const other = await newTemplate(l, esign, documentId, FIELDS, 'Exercise notice')
    const patch = (id: string, body: Record<string, unknown>) => call(l, esign.env(), 'PATCH', `/esign/templates/${id}`, l.rw, body)
    const taken = [422, 'invariant_violation', ['ESIGN_TEMPLATE_NAME_TAKEN'], 'Another signing template is named notice of GRANT: choose another name']

    const session = await openEditor(l, esign, { documentId })
    esign.save(session.sessionId, FIELDS)
    const save = (name: string) => call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name })
    expect(await refusal(await save(' notice of GRANT '))).toEqual(taken)
    expect(await refusal(await patch(other.id, { version: 1, name: 'notice of GRANT' }))).toEqual(taken)
    // Its own name, in another case, is its to take.
    expect(await json(await patch(first.id, { version: 1, name: 'Notice of Grant' }), 200)).toMatchObject({ name: 'Notice of Grant', version: 2 })

    // An archived template holds no name; restored, it needs one that is free. The refused session still has its boxes.
    await json(await patch(first.id, { version: 2, archived: true }), 200)
    await json(await save('Notice of grant'), 201)
    expect((await refusal(await patch(first.id, { version: 3, archived: false }))).slice(0, 3)).toEqual(taken.slice(0, 3))
    expect(await json(await patch(first.id, { version: 3, archived: false, name: 'Notice of grant (2)' }), 200)).toMatchObject({ name: 'Notice of grant (2)', archivedAt: null, version: 4 })
    expect((await audits(l)).at(-1)).toMatchObject({ action: 'esign.template_restored', renamed: true, archived: false })
    // In use already, a new name is a rename, not a restore.
    await json(await patch(first.id, { version: 4, archived: false, name: 'Notice, renamed' }), 200)
    expect((await audits(l)).at(-1)).toMatchObject({ action: 'esign.template_saved', renamed: true, archived: false })
  })

  it.each(['a new name', 'a rename', 'a replacement'])('keeps nothing of %s when someone else changes the templates between the check and the save', async (kind) => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const other = await newTemplate(l, esign, documentId, FIELDS, 'Other')
    const session = await openEditor(l, esign, { documentId })
    esign.save(session.sessionId, FIELDS)
    const third = await newTemplate(l, esign, documentId, FIELDS, 'Third')
    // Once this save's own check has passed, right before its batch: another takes the name, or replaces the same one.
    const meanwhile = kind === 'a replacement' ? 'UPDATE esign_templates SET archived_at = 1, version = version + 1 WHERE id = ? AND version = 1'
      : "UPDATE esign_templates SET name = 'NOTICE', version = version + 1 WHERE id = ? AND name = 'Other'"
    let saving = false
    const db = new Proxy(l.db, {
      get(target, property) {
        if (property === 'prepare') {
          return (sql: string) => {
            saving ||= /(INSERT INTO|UPDATE) esign_templates/.test(sql)
            return target.prepare(sql)
          }
        }
        if (property === 'batch') {
          return async (statements: D1PreparedStatement[]) => {
            if (saving) await target.prepare(meanwhile).bind(other.id).run()
            return target.batch(statements)
          }
        }
        const value = Reflect.get(target, property) as unknown
        return typeof value === 'function' ? value.bind(target) as unknown : value
      },
    })
    const raced = kind === 'a rename' ? await call({ ...l, db }, esign.env(), 'PATCH', `/esign/templates/${third.id}`, l.rw, { version: 1, name: 'Notice' })
      : await call({ ...l, db }, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, ...(kind === 'a replacement' ? { name: 'Other', replace: { id: other.id, version: 1 } } : { name: 'Notice' }) })
    expect([raced.status, await raced.json()]).toMatchObject([409, { error: { reason: 'state_changed' } }])
    expect((await l.db.prepare('SELECT name FROM esign_templates ORDER BY name').all()).results).toEqual([{ name: kind === 'a replacement' ? 'Other' : 'NOTICE' }, { name: 'Third' }])
  })

  it.each(['a new name', 'a replacement'])('answers a retry that overlaps the save of %s as that save', async (kind) => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const first = await newTemplate(l, esign, documentId)
    const session = await openEditor(l, esign, { documentId })
    esign.save(session.sessionId, FIELDS)
    const body = { sessionId: session.sessionId, ...(kind === 'a new name' ? { name: 'Exercise notice' } : { name: first.name, replace: { id: first.id, version: 1 } }) }
    const save = (env = esign.env()) => call(l, env, 'POST', '/esign/templates', l.rw, body, 'one-save-twice')
    // The answer to the first was lost; it lands while the retry waits for Esign.
    let landed: Response | null = null
    const retry = await save(esign.env({
      ESIGN_FETCH: async (input: string, init?: RequestInit) => {
        const answer = await esign.fetch(input, init)
        if (landed === null && input.includes(session.sessionId)) landed = await save()
        return answer
      },
    }))
    expect(landed!.status).toBe(201)
    expect([retry.status, await retry.json()]).toEqual([201, await landed!.json()])
  })

  it('replaces a template by one with its name, archiving it, only as the person saw it', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const first = await newTemplate(l, esign, documentId)
    const other = await newTemplate(l, esign, documentId, FIELDS, 'Exercise notice')
    const session = await openEditor(l, esign, { documentId })
    esign.save(session.sessionId, FIELDS.slice(1, 5))
    const save = (replace: { id: string; version: number }, name = 'Notice of grant') => call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name, replace })

    const stale = await save({ id: first.id, version: 2 })
    expect([stale.status, await stale.json()]).toMatchObject([409, { error: { reason: 'stale_version' } }])
    expect((await save({ id: other.id, version: 1 })).status).toBe(400)
    expect((await save({ id: crypto.randomUUID(), version: 1 })).status).toBe(404)
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_templates WHERE archived_at IS NULL').first('n')).toBe(2)

    const next = await json<api.EsignTemplate>(await save({ id: first.id, version: 1 }), 201)
    expect(next).toMatchObject({ name: 'Notice of grant', version: 1, summary: { prefill: [] } })
    expect(next.id).not.toBe(first.id)
    const { items } = await json<api.EsignTemplateList>(await call(l, esign.env(), 'GET', '/esign/templates?includeArchived=true'), 200)
    expect(items.find((item) => item.id === first.id)).toMatchObject({ archivedAt: l.clock.time, version: 2, boxes: first.boxes })
    expect((await audits(l)).slice(-2)).toMatchObject([
      { action: 'esign.template_replaced', replacedBy: next.id, archived: true }, { action: 'esign.template_saved', replaces: first.id },
    ])
    // Archived meanwhile: there is nothing to replace any more.
    const again = await openEditor(l, esign, { documentId })
    esign.save(again.sessionId, FIELDS)
    expect((await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: again.sessionId, name: 'Notice of grant', replace: { id: first.id, version: 2 } })).status).toBe(409)
  })

  it('still updates, replaces and archives templates that shared a name before names were checked', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const first = await newTemplate(l, esign, documentId)
    const twin = await newTemplate(l, esign, documentId, FIELDS, 'Twin')
    await l.db.prepare("UPDATE esign_templates SET name = 'Notice of grant', version = 2 WHERE id = ?").bind(twin.id).run()
    const moved = await openEditor(l, esign, { templateId: first.id })
    esign.save(moved.sessionId, FIELDS)
    await json(await call(l, esign.env(), 'PATCH', `/esign/templates/${first.id}`, l.rw, { version: 1, sessionId: moved.sessionId }), 200)
    const session = await openEditor(l, esign, { documentId })
    esign.save(session.sessionId, FIELDS)
    await json(await call(l, esign.env(), 'POST', '/esign/templates', l.rw, { sessionId: session.sessionId, name: 'Notice of grant', replace: { id: first.id, version: 2 } }), 201)
    await json(await call(l, esign.env(), 'PATCH', `/esign/templates/${twin.id}`, l.rw, { version: 2, archived: true }), 200)
  })

  it('moves a template\'s boxes in the editor, renames, archives and restores it, each moving its version', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const template = await newTemplate(l, esign, documentId)
    const other = await newTemplate(l, esign, documentId, FIELDS, 'Exercise notice')
    const patch = (id: string, body: Record<string, unknown>) => call(l, esign.env(), 'PATCH', `/esign/templates/${id}`, l.rw, body)

    const session = await openEditor(l, esign, { templateId: template.id })
    const source = (await l.db.prepare('SELECT esign_template_id FROM esign_templates WHERE id = ?').bind(template.id).first<string>('esign_template_id'))!
    expect(esign.sessions.get(session.sessionId)!.request).toEqual({
      allowedParentOrigin: APP_ORIGIN, sourceTemplateId: source, metadata: { 'captable.org': l.orgId, 'captable.template': template.id }, prefill: api.ESIGN_PREFILLS,
    })
    const moved = FIELDS.slice(1, 5).map((field) => ({ ...field, page: 1 }))
    const saved = esign.save(session.sessionId, moved)
    // A session opened on one template keeps no boxes for another.
    expect((await refusal(await patch(other.id, { version: 1, sessionId: session.sessionId }))).slice(0, 3)).toEqual([422, 'invariant_violation', ['ESIGN_EDITOR_SESSION_INVALID']])
    const boxes = await json<api.EsignTemplate>(await patch(template.id, { version: 1, sessionId: session.sessionId }), 200)
    expect(boxes).toMatchObject({ version: 2, name: 'Notice of grant', summary: { holder: { signatures: 1, dates: 1, texts: 0 }, prefill: [] } })
    expect(boxes.boxes.every((box) => box.page === 1)).toBe(true)
    expect(await l.db.prepare('SELECT esign_template_id FROM esign_templates WHERE id = ?').bind(template.id).first('esign_template_id')).toBe(saved)

    const stale = await patch(template.id, { version: 1, name: 'Old' })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ error: { code: 'conflict', reason: 'stale_version' } })
    expect(await json(await patch(template.id, { version: 2, name: 'Notice of grant (2027)' }), 200)).toMatchObject({ name: 'Notice of grant (2027)', version: 3 })
    expect(await json(await patch(template.id, { version: 3, archived: true }), 200)).toMatchObject({ archivedAt: l.clock.time, editable: false, version: 4 })

    const list = async (query = '') => (await json<api.EsignTemplateList>(await call(l, esign.env(), 'GET', `/esign/templates${query}`), 200)).items.map((item) => item.name)
    expect(await list()).toEqual(['Exercise notice'])
    expect(await list('?includeArchived=true')).toEqual(['Exercise notice', 'Notice of grant (2027)'])
    const archived = await call(l, esign.env(), 'POST', '/esign/editor-sessions', l.rw, { templateId: template.id })
    expect((await refusal(archived)).slice(0, 3)).toEqual([422, 'invariant_violation', ['ESIGN_TEMPLATE_NOT_EDITABLE']])
    expect(await json(await patch(template.id, { version: 4, archived: false }), 200)).toMatchObject({ archivedAt: null, editable: true, version: 5 })

    expect((await audits(l)).map((entry) => [entry.action, entry.renamed ?? null, entry.boxesReplaced ?? null, entry.archived ?? null])).toEqual([
      ['esign.template_saved', null, null, null],
      ['esign.template_saved', null, null, null],
      ['esign.template_saved', false, true, false],
      ['esign.template_saved', true, false, false],
      ['esign.template_archived', false, false, true],
      ['esign.template_restored', false, false, false],
    ])
  })

  it('places boxes only on a PDF Esign can sign, and only while e-signature is on', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    const open = (body: Record<string, string>, env = esign.env()) => call(l, env, 'POST', '/esign/editor-sessions', l.rw, body)
    const documentId = await addFile(l, await pdf(2))
    expect(await refusal(await open({ documentId }))).toEqual([422, 'invariant_violation', ['ESIGN_NOT_SET_UP'], expect.stringContaining('isn\'t on for this company')])
    expect((await refusal(await open({ documentId }, esign.env({ SUGER_MAIL_URL: undefined })))).slice(0, 3)).toEqual([422, 'invariant_violation', ['ESIGN_UNAVAILABLE']])
    await connect(l, esign)

    const notPdf = (message: string): [number, string, string[], string] => [422, 'invariant_violation', ['ESIGN_DOCUMENT_NOT_PDF'], message]
    expect(await refusal(await open({ documentId: await addFile(l, new TextEncoder().encode('a,b'), { filename: 'Grants.csv', contentType: 'text/csv' }) })))
      .toEqual(notPdf('Grants.csv isn\'t a PDF of at most 5 MB: Esign signs PDFs only'))
    expect(await refusal(await open({ documentId: await addFile(l, new TextEncoder().encode('%PDF-1.7 broken'), { filename: 'Broken.pdf' }) })))
      .toEqual(notPdf('Broken.pdf can\'t be read as a PDF'))
    // A classic trailer naming an encryption dictionary, as a password-protected PDF has.
    const plain = new TextDecoder('latin1').decode(await pdf(1, { useObjectStreams: false }))
    expect(plain).toContain('trailer\n<<')
    const encrypted = plain.replace('trailer\n<<', 'trailer\n<<\n/Encrypt 1 0 R')
    expect(await refusal(await open({ documentId: await addFile(l, Uint8Array.from(encrypted, (char) => char.charCodeAt(0)), { filename: 'Locked.pdf' }) })))
      .toEqual(notPdf('Locked.pdf is encrypted or password-protected: upload a copy without a password'))
    expect(await refusal(await open({ documentId: await addFile(l, await pdf(101), { filename: 'Long.pdf' }) })))
      .toEqual(notPdf('Long.pdf has more than 100 pages: Esign signs at most 100'))
    esign.sourceRefusal = 'invalid_file'
    expect((await refusal(await open({ documentId })))[2]).toEqual(['ESIGN_DOCUMENT_NOT_PDF'])
    esign.sourceRefusal = null
    expect((await open({ documentId: await addFile(l, await pdf(1), { archived: true }) })).status).toBe(404)
    expect((await open({ documentId: crypto.randomUUID() })).status).toBe(404)
    expect((await open({ templateId: crypto.randomUUID() })).status).toBe(404)

    // Esign out of reach: nothing is kept, and the person may try again.
    const down = await open({ documentId }, esign.env({ ESIGN_FETCH: async () => Response.json({ error: 'unavailable' }, { status: 503 }) }))
    expect(down.status).toBe(503)
    expect(await l.db.prepare('SELECT COUNT(*) AS n FROM esign_editor_sessions').first('n')).toBe(0)

    // Stopped by the platform, or turned off: no editor, and the list says boxes can't be placed.
    await l.db.prepare("UPDATE esign_connections SET stopped_at = ?, stopped_reason = 'invalid_client' WHERE org_id = ?").bind(l.clock.time, l.orgId).run()
    expect((await refusal(await open({ documentId }))).slice(0, 3)).toEqual([422, 'invariant_violation', ['ESIGN_STOPPED']])
    expect(await json(await call(l, esign.env(), 'GET', '/esign/templates'), 200)).toEqual({ esignReady: false, items: [] })
  })

  it('opens no PDF in the editor that only app admins open: Esign would show its pages to all who use the template', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const folder = crypto.randomUUID()
    await l.db.prepare(
      "INSERT INTO document_collections (id, org_id, kind, name, source, created_at, updated_at, restricted_to_admins) VALUES (?, ?, 'FOLDER', 'Board only', 'app', 1, 1, 1)",
    ).bind(folder, l.orgId).run()
    const restricted = await addFile(l, await pdf(1), { filename: 'Board minutes.pdf', folderId: folder })
    const copyB = await addFile(l, await pdf(1), { filename: 'Form 3921 Copy B.pdf', kind: 'FORM_3921', source: 'generated' })

    for (const documentId of [restricted, copyB]) {
      expect((await call(l, esign.env(), 'POST', '/esign/editor-sessions', EDITOR, { documentId })).status).toBe(404)
    }
    // An app admin is told why: a template, its packets and their signed copies are open to all the company's staff.
    for (const [documentId, filename] of [[restricted, 'Board minutes.pdf'], [copyB, 'Form 3921 Copy B.pdf']]) {
      expect(await refusal(await call(l, esign.env(), 'POST', '/esign/editor-sessions', l.rw, { documentId }))).toEqual([
        422, 'invariant_violation', ['ESIGN_DOCUMENT_RESTRICTED'],
        `${filename} opens for app admins only, and Esign shows its pages to everyone who reviews or signs it: choose a document all the company's staff may open`,
      ])
    }
    expect(esign.sessions.size).toBe(0)
  })

  it('is made and changed in a browser, by those who record changes', async () => {
    const l = await ledgerHarness()
    const esign = new FakeEsign()
    await connect(l, esign)
    const documentId = await addFile(l, await pdf(2))
    const template = await newTemplate(l, esign, documentId)
    for (const identity of [ADMIN_MCP, l.ro]) {
      expect((await call(l, esign.env(), 'POST', '/esign/editor-sessions', identity, { documentId })).status).toBe(403)
      expect((await call(l, esign.env(), 'POST', '/esign/templates', identity, { sessionId: 'edit-1', name: 'Notice' })).status).toBe(403)
      expect((await call(l, esign.env(), 'PATCH', `/esign/templates/${template.id}`, identity, { version: 1, archived: true })).status).toBe(403)
    }
    expect(esign.sessions.size).toBe(1)
    const bad = await call(l, esign.env(), 'GET', '/esign/templates?includeArchived=yes')
    expect(bad.status).toBe(400)
  })
})
