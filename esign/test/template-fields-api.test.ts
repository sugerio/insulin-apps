// A host's template made with its placed fields in one call (POST /api/templates with `fields`, app.ts): stored and read
// back with them, as the field editor would store the same fields on the same PDF; an envelope sent from it is signed in
// them; fields the editor would refuse are refused with the editor's answers, and nothing is stored; a PDF that only a
// template signed on an added page could keep is refused with fields; without fields the route answers as before.
// Synthetic data, in-process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { blobStore, MIGRATIONS_DIR, splitSql } from './helpers/platform.ts';
import app from './helpers/gateway.ts';
import { finalizeEnvelopeStep, processEnvelopeStep } from '../src/app/server/esign/envelope-completion.ts';

const KEY = 'local-test-key-' + 'f'.repeat(32), SELF = 'https://esign.example.com', HOST = 'https://host.example.com';
const ROLES = ['partner', 'seller'];
const sha256 = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes))), (n) => n.toString(16).padStart(2, '0')).join('');

type Field = { id: string; type: string; role: string; page: number; required: boolean; rect: { x: number; y: number; width: number; height: number }; name?: string; label?: string; default?: string };
// On a US Letter page (612 by 792 points): each signer's Signature on a line of its own, the partner's date below theirs,
// and a pre-filled field nobody signs.
const partnerSignature: Field = { id: 'partner-sig', type: 'Signature', role: 'partner', page: 1, required: true, rect: { x: 0.1, y: 0.7, width: 0.3, height: 0.06 } };
const partnerDate: Field = { id: 'partner-date', type: 'Date signed', role: 'partner', page: 1, required: true, rect: { x: 0.1, y: 0.78, width: 0.25, height: 0.045 } };
const sellerSignature: Field = { id: 'seller-sig', type: 'Signature', role: 'seller', page: 1, required: true, rect: { x: 0.55, y: 0.85, width: 0.3, height: 0.06 } };
const legalName: Field = { id: 'legal-name', type: 'Prefill', role: '', page: 1, required: true, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.04 }, name: 'partner.legalName', label: 'Partner legal name' };
const FIELDS = [partnerSignature, partnerDate, sellerSignature, legalName];

async function setup() {
  const mf = new Miniflare({ modules: true, script: 'export default {fetch(){return new Response("ok")}}', d1Databases: ['DB'] });
  const db = await mf.getD1Database('DB'), bucket = await blobStore(mf, 'artifacts');
  for (const name of (await readdir(MIGRATIONS_DIR)).filter((n) => n.endsWith('.sql')).sort()) await db.batch(splitSql(await readFile(new URL(name, MIGRATIONS_DIR), 'utf8')).map((s) => db.prepare(s)));
  await db.batch([db.prepare("INSERT INTO tenants (id) VALUES ('t')"), db.prepare("INSERT INTO api_keys (key_hash, tenant_id) VALUES (?, 't')").bind(await sha256(new TextEncoder().encode(KEY)))]);
  const env = { DB: db, ARTIFACTS: bucket, TEST_MAIL: await blobStore(mf, 'test-mail'), OTP_KEY: 'local-test-pepper-at-least-32-bytes', TEST_SEAL_KEY: 'local-test-seal-key-at-least-32-bytes' };
  const req = (path: string, init: RequestInit = {}) => app.fetch(new Request(SELF + path, init), env);
  const auth = { authorization: `Bearer ${KEY}` };
  const post = (path: string, body: unknown, headers: Record<string, string> = auth) => req(path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  /** POST /api/templates, multipart: the PDF, the roles and, when given, `fields` as is (a string) or as JSON. */
  const upload = (pdf: Uint8Array, fields?: unknown, extra: Record<string, string> = {}) => {
    const form = new FormData();
    form.set('file', new File([Uint8Array.from(pdf)], 'synthetic.pdf', { type: 'application/pdf' }));
    form.set('roles', JSON.stringify(ROLES));
    if (fields !== undefined) form.set('fields', typeof fields === 'string' ? fields : JSON.stringify(fields));
    for (const [key, value] of Object.entries(extra)) form.set(key, value);
    return req('/api/templates', { method: 'POST', headers: auth, body: form });
  };
  const get = async (path: string) => { const response = await req(path, { headers: auth }); assert.equal(response.status, 200, await response.clone().text()); return response.json() as Promise<any>; };
  const stored = async () => ({
    templates: (await db.prepare('SELECT count(*) AS n FROM templates').first<{ n: number }>())!.n,
    objects: (await bucket.list({ prefix: 'templates/' })).objects.length,
  });
  return { mf, db, bucket, env, req, auth, post, upload, get, stored };
}

/** A one-page US Letter PDF with a line of text, which Esign stores as it comes. */
async function letter() {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([612, 792]).drawText('Notice of stock option grant', { x: 60, y: 720, size: 16, font });
  return pdf.save();
}

/** Runs `fn` without the upload's log lines (pdf-upload.ts logs every rewrite, refusal and PDF kept as uploaded). */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const info = console.info, warn = console.warn;
  console.info = () => {}; console.warn = () => {};
  try { return await fn(); } finally { console.info = info; console.warn = warn; }
}

test('a template uploaded with its fields is stored and read back with them, as the field editor stores the same fields on the same PDF', async () => {
  const h = await setup();
  try {
    const pdf = await letter();
    const created = await h.upload(pdf, FIELDS, { name: 'Notice of grant' });
    assert.equal(created.status, 201, await created.clone().text());
    const template = await created.json() as { id: string; fields: Field[]; changes: unknown; roles: string[] };
    assert.deepEqual(template.fields, FIELDS, 'the answer has the fields as stored');
    assert.deepEqual(template.roles, ROLES);
    assert.equal(template.changes, null, 'a PDF that needs nothing is stored as it came');
    const row = await h.db.prepare('SELECT fields_json, status, object_key FROM templates WHERE id = ?').bind(template.id).first<{ fields_json: string; status: string; object_key: string }>();
    assert.deepEqual(JSON.parse(row!.fields_json), FIELDS);
    assert.equal(row!.status, 'active', 'ready to send from');
    assert.deepEqual(new Uint8Array(await (await h.bucket.get(row!.object_key))!.arrayBuffer()), Uint8Array.from(pdf));
    const read = await h.get(`/api/templates/${template.id}`);
    assert.equal(read.hasPositionedFields, true);
    assert.equal(read.positionedFieldsSupported, true, 'the fields can be signed');
    assert.deepEqual(read.fields, FIELDS.map(({ id: _id, default: _default, ...f }) => f), 'read back as GET shows placed fields: without their ids');
    assert.deepEqual(read.prefill, [{ name: 'partner.legalName', label: 'Partner legal name', required: true }]);

    // The same fields saved on the same PDF through the field editor, opened inside the host's page: stored alike.
    const session = await h.post('/api/template-editing-sessions', { allowedParentOrigin: HOST, roles: ROLES });
    assert.equal(session.status, 201, await session.clone().text());
    const { sessionId, url } = await session.json() as { sessionId: string; url: string };
    const exchanged = await h.post('/api/public/editor/exchange', { pageId: sessionId, code: new URL(url).hash.slice(1), embedded: true, embedder: HOST, embedders: [HOST] }, { origin: SELF });
    assert.equal(exchanged.status, 200, await exchanged.clone().text());
    const form = new FormData();
    form.set('roles', JSON.stringify(ROLES));
    form.set('fields', JSON.stringify(FIELDS));
    form.set('file', new File([Uint8Array.from(pdf)], 'synthetic.pdf', { type: 'application/pdf' }));
    const saved = await h.req('/api/public/editor/save', { method: 'POST', headers: { 'x-esign-session': (await exchanged.json() as { token: string }).token, origin: SELF }, body: form });
    assert.equal(saved.status, 201, await saved.clone().text());
    const edited = (await saved.json() as { id: string }).id;
    const editedRow = await h.db.prepare('SELECT fields_json, status FROM templates WHERE id = ?').bind(edited).first<{ fields_json: string; status: string }>();
    assert.deepEqual([editedRow!.fields_json, editedRow!.status], [row!.fields_json, row!.status]);
    const editedRead = await h.get(`/api/templates/${edited}`);
    for (const key of ['roles', 'fields', 'prefill', 'hasPositionedFields', 'positionedFieldsSupported']) assert.deepEqual(editedRead[key], read[key], key);
  } finally { await h.mf.dispose(); }
});

// Layouts documents use: two signatures side by side on one line, as contracts, invoices and equity documents put them,
// with a field beside them; and a Text field its signer fills in, labelled to say what to type. A signature is drawn inside
// its own box (field-render.ts fittedSignatureGeometry), so nothing on its line is refused.
test('signatures side by side on one line, and a labelled Text field, are stored and read back', async () => {
  const h = await setup();
  try {
    const line = { y: 0.85, height: 0.06 };
    const partnerSig: Field = { id: 'partner-sig', type: 'Signature', role: 'partner', page: 1, required: true, rect: { x: 0.08, width: 0.28, ...line } };
    const sellerSig: Field = { id: 'seller-sig', type: 'Signature', role: 'seller', page: 1, required: true, rect: { x: 0.36, width: 0.28, ...line } };
    const sellerDate: Field = { id: 'seller-date', type: 'Date signed', role: 'seller', page: 1, required: true, rect: { x: 0.66, width: 0.25, y: 0.86, height: 0.045 } };
    const printed: Field = { id: 'printed', type: 'Text', role: 'partner', page: 1, required: true, rect: { x: 0.08, y: 0.78, width: 0.4, height: 0.045 }, label: 'Printed name' };
    const notes: Field = { id: 'notes', type: 'Text', role: 'seller', page: 1, required: false, rect: { x: 0.5, y: 0.78, width: 0.4, height: 0.045 } };
    const fields = [partnerSig, sellerSig, sellerDate, printed, notes];
    const created = await h.upload(await letter(), fields, { name: 'Side by side' });
    assert.equal(created.status, 201, await created.clone().text());
    const template = await created.json() as { id: string; fields: Field[] };
    assert.deepEqual(template.fields, fields, 'stored as given: the Text field\'s label kept, an unlabelled one without one');
    const read = await h.get(`/api/templates/${template.id}`);
    assert.equal(read.positionedFieldsSupported, true, 'every role can sign');
    assert.deepEqual(read.fields, fields.map(({ id: _id, ...f }) => f));
    // A label is what the signer reads: plain, trimmed, at most 80 characters.
    for (const label of ['', ' Printed name', 'x'.repeat(81), 'Line\nbreak']) {
      const refused = await h.upload(await letter(), [partnerSig, sellerSig, { ...printed, label }]);
      assert.deepEqual([refused.status, await refused.json()], [422, { error: 'invalid_pdf_or_fields' }], JSON.stringify(label));
    }
  } finally { await h.mf.dispose(); }
});

test('an envelope sent from a template uploaded with its fields is signed in them, with its pre-filled value drawn', async () => {
  const h = await setup();
  try {
    const created = await h.upload(await letter(), FIELDS);
    assert.equal(created.status, 201, await created.clone().text());
    const template = await created.json() as { id: string };
    const recipients = [{ role: 'partner', name: 'Avery Partner', email: 'avery@example.com' }, { role: 'seller', name: 'Sam Seller', email: 'sam@example.com' }];
    const sent = await h.post('/api/envelopes', { templateId: template.id, recipients, prefill: { 'partner.legalName': 'Kestrel Systems Ltd' } }, { ...h.auth, 'idempotency-key': 'template-fields-api' });
    assert.equal(sent.status, 201, await sent.clone().text());
    const envelope = await sent.json() as { id: string };
    const read = await h.get(`/api/envelopes/${envelope.id}`);
    assert.deepEqual(read.prefill, [{ name: 'partner.legalName', label: 'Partner legal name', value: 'Kestrel Systems Ltd' }]);
    const tasks = read.tasks as { id: string; recipientEmail: string; recipientName: string }[];
    for (const [i, task] of tasks.entries()) {
      const view = await h.post(`/api/envelopes/${envelope.id}/tasks/${task.id}/recipient-view`, { signedInEmail: task.recipientEmail });
      assert.equal(view.status, 201, await view.clone().text());
      const session = await h.post('/api/public/page-sessions/exchange', { code: (await view.json() as { code: string }).code }, { origin: SELF });
      assert.equal(session.status, 200, await session.clone().text());
      const headers = { origin: SELF, 'x-esign-session': (await session.json() as { token: string }).token };
      const otp = await h.post('/api/public/signing/otp', {}, headers);
      assert.equal(otp.status, 202, await otp.clone().text());
      const mail = await (await h.env.TEST_MAIL.get(`test-mail/${(await otp.json() as { messageId: string }).messageId}.json`))!.json() as { otp: string };
      assert.equal((await h.post('/api/public/signing/otp/verify', { otp: mail.otp }, headers)).status, 204);
      const current = await (await h.req('/api/public/signing/current', { headers })).json() as { id: string; sha256: string; fields: Field[] };
      const own = i === 0 ? [partnerSignature, partnerDate] : [sellerSignature];
      assert.deepEqual(current.fields, own, 'each signer signs in their own fields');
      const signature = own[0]!;
      const preview = await h.post('/api/public/signing/preview', { fieldId: signature.id, text: task.recipientName }, headers);
      assert.equal(preview.status, 200, await preview.clone().text());
      const datePreviews: Record<string, string> = {};
      if (i === 0) {
        const date = await h.post('/api/public/signing/preview', { fieldId: partnerDate.id }, headers);
        assert.equal(date.status, 200, await date.clone().text());
        datePreviews[partnerDate.id] = date.headers.get('x-preview-text')!;
      }
      const signed = await h.post('/api/public/signing/sign', { artifactId: current.id, artifactHash: current.sha256, consent: true, signatures: { [signature.id]: task.recipientName }, signaturePreviews: { [signature.id]: preview.headers.get('X-Signature-Preview') }, datePreviews }, headers);
      assert.equal(signed.status, 202, await signed.clone().text());
      assert.equal(await processEnvelopeStep(h.env.DB, h.env.ARTIFACTS, 't', envelope.id), 'processed');
    }
    assert.equal(await finalizeEnvelopeStep(h.env as never, 't', envelope.id), 'finalized');
    assert.equal((await h.get(`/api/envelopes/${envelope.id}`)).status, 'COMPLETED');
    const { results } = await h.db.prepare('SELECT render_json FROM signatures WHERE envelope_id = ? ORDER BY sequence').bind(envelope.id).all<{ render_json: string }>();
    assert.deepEqual(results.map((r) => { const render = JSON.parse(r.render_json); return [render.kind, render.fields.map((f: { id: string }) => f.id)]; }), [['fields', ['partner-sig', 'partner-date']], ['fields', ['seller-sig']]]);
  } finally { await h.mf.dispose(); }
});

test('fields the field editor would refuse are refused with its answers, and nothing is stored', async () => {
  const h = await setup();
  try {
    const pdf = await letter();
    const before = await h.stored();
    const refuse = async (fields: unknown, body: unknown, what: string) => {
      const response = await h.upload(pdf, fields);
      assert.deepEqual([response.status, await response.json()], [422, body], what);
    };
    const signers = [partnerSignature, partnerDate, sellerSignature];
    const moved = (field: Field, rect: Partial<Field['rect']>): Field => ({ ...field, rect: { ...field.rect, ...rect } });
    await refuse([partnerSignature, partnerDate, moved(sellerSignature, { x: 0.2, y: 0.7 })], { error: 'invalid_pdf_or_fields', reason: 'fields_overlap', fields: ['partner-sig', 'seller-sig'] }, 'overlapping fields');
    await refuse([partnerSignature, moved(partnerDate, { x: 0.9 }), sellerSignature], { error: 'invalid_pdf_or_fields', reason: 'field_off_page', fields: ['partner-date'] }, 'a field past its page\'s edge');
    await refuse([partnerSignature, { ...partnerDate, page: 2 }, sellerSignature], { error: 'invalid_pdf_or_fields' }, 'a field on a page the PDF hasn\'t');
    await refuse([moved(partnerSignature, { height: 0.03 }), partnerDate, sellerSignature], { error: 'invalid_pdf_or_fields', reason: 'signature_too_short', fields: ['partner-sig'] }, 'a Signature box shorter than a signature');
    await refuse([partnerSignature, moved(partnerDate, { width: 0.02 }), sellerSignature], { error: 'invalid_pdf_or_fields', reason: 'field_too_small', fields: ['partner-date'] }, 'a field under 20 points wide, which sending refuses');
    // Boxes too small for the text drawn in them, which no signer could ever sign or no sender ever fill: a date is about
    // 65 by 18 points, drawn 7.3 points below the box's top, and every Date signed field is drawn, optional ones too.
    const too = (field: Field = partnerDate) => ({ error: 'invalid_pdf_or_fields', reason: 'field_too_small', fields: [field.id] }) as const;
    await refuse([partnerSignature, moved(partnerDate, { width: 0.08, height: 0.025 }), sellerSignature], too(), 'a Date signed box about 49 by 20 points');
    await refuse([partnerSignature, { ...moved(partnerDate, { width: 0.1 }), required: false }, sellerSignature], too(), 'an optional Date signed box tall enough but 61 points wide');
    const title: Field = { id: 'partner-title', type: 'Title', role: 'partner', page: 1, required: true, rect: { x: 0.6, y: 0.1, width: 0.3, height: 0.03 } };
    await refuse([...signers, title], too(title), 'a Title box 24 points high');
    await refuse([...signers, moved(legalName, { height: 0.014 })], too(legalName), 'a pre-filled box 11 points high');
    await refuse([partnerSignature, partnerDate, { ...sellerSignature, required: false }], { error: 'invalid_signing_fields', message: 'Role seller: no required Signature field' }, 'a role whose only Signature is optional');
    await refuse([partnerSignature, partnerDate], { error: 'invalid_signing_fields', message: 'Role seller: missing Signature field' }, 'a role without a Signature');
    await refuse([], { error: 'invalid_signing_fields', message: 'Role partner: missing Signature field' }, 'no fields at all');
    await refuse([...signers, { ...partnerDate, id: 'stamp', type: 'Stamp', rect: { x: 0.6, y: 0.1, width: 0.2, height: 0.05 } }], { error: 'invalid_pdf_or_fields' }, 'a field type Esign doesn\'t know');
    await refuse([...signers, { ...partnerDate, id: 'box', type: 'Text box', rect: { x: 0.6, y: 0.1, width: 0.2, height: 0.05 } }], { error: 'invalid_signing_fields', message: 'Role partner: unsupported field type' }, 'a field type signers can\'t sign');
    await refuse([...signers, { ...partnerDate, id: 'witness', role: 'witness', rect: { x: 0.6, y: 0.1, width: 0.2, height: 0.05 } }], { error: 'invalid_pdf_or_fields' }, 'a role the template hasn\'t');
    await refuse([partnerSignature, { ...partnerDate, id: 'partner-sig' }, sellerSignature], { error: 'invalid_pdf_or_fields' }, 'two fields with one id');
    await refuse([{ ...partnerSignature, id: undefined }, partnerDate, sellerSignature], { error: 'invalid_pdf_or_fields' }, 'a field without its id, as GET lists them');
    await refuse('[{"id": "partner-sig",', { error: 'invalid_pdf_or_fields' }, 'malformed JSON');
    await refuse('{"fields": []}', { error: 'invalid_pdf_or_fields' }, 'JSON that isn\'t a list');
    // A file where the JSON belongs.
    const form = new FormData();
    form.set('file', new File([Uint8Array.from(pdf)], 'synthetic.pdf', { type: 'application/pdf' }));
    form.set('roles', JSON.stringify(ROLES));
    form.set('fields', new File([JSON.stringify(FIELDS)], 'fields.json', { type: 'application/json' }));
    const asFile = await h.req('/api/templates', { method: 'POST', headers: h.auth, body: form });
    assert.deepEqual([asFile.status, await asFile.json()], [422, { error: 'invalid_pdf_or_fields' }]);
    assert.deepEqual(await h.stored(), before, 'no template and no PDF stored');
    // Just big enough: a date box 66 by 26 points, a title 26 points high, a pre-filled box 12 points high.
    const fits = await h.upload(pdf, [partnerSignature, moved(partnerDate, { width: 0.108, height: 0.033 }), sellerSignature, { ...title, rect: { ...title.rect, height: 0.033 } }, moved(legalName, { height: 0.0152 })]);
    assert.equal(fits.status, 201, await fits.clone().text());
  } finally { await h.mf.dispose(); }
});

test('a PDF Esign can only keep as uploaded is refused with fields and kept without them, which answers as before', async () => {
  const h = await setup();
  const warn = console.warn, info = console.info, logged: [string, string, string][] = [];
  const log = (level: string) => (...args: unknown[]) => { const facts = args[1] as { route: string; code: string }; logged.push([level, facts.route, facts.code]); };
  console.warn = log('warn'); console.info = log('info');
  try {
    // Page 2 has a comment with no appearance of its own: it can't be flattened, so fields can't be signed on this PDF.
    const pdf = await PDFDocument.create();
    pdf.addPage([612, 792]);
    pdf.addPage([612, 792]).node.set(PDFName.of('Annots'), pdf.context.obj([pdf.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30] })]));
    const bytes = await pdf.save();
    const before = await h.stored();
    const refused = await h.upload(bytes, [partnerSignature, partnerDate, sellerSignature]);
    assert.deepEqual([refused.status, await refused.json()], [422, { error: 'invalid_pdf', reason: 'pdf_annotation_without_appearance', page: 2 }]);
    assert.deepEqual(await h.stored(), before, 'nothing stored');
    assert.deepEqual(logged, [['warn', 'template', 'pdf_annotation_without_appearance']]);

    // Without fields, as before: kept as uploaded, for a signature page; the answer has no fields, and neither has GET.
    logged.length = 0;
    const kept = await h.upload(bytes);
    assert.equal(kept.status, 201, await kept.clone().text());
    const body = await kept.json() as Record<string, unknown> & { id: string };
    assert.deepEqual(Object.keys(body).sort(), ['changes', 'defaultSigners', 'id', 'metadata', 'roles', 'tags']);
    assert.deepEqual({ ...body, id: '' }, { id: '', metadata: {}, roles: ROLES, defaultSigners: {}, tags: [], changes: null });
    assert.deepEqual(logged, [['info', 'template', 'pdf_annotation_without_appearance']]);
    const row = await h.db.prepare('SELECT fields_json, object_key, uploaded_sha256 FROM templates WHERE id = ?').bind(body.id).first<{ fields_json: string; object_key: string; uploaded_sha256: string | null }>();
    assert.deepEqual([row!.fields_json, row!.uploaded_sha256], ['[]', null]);
    assert.deepEqual(new Uint8Array(await (await h.bucket.get(row!.object_key))!.arrayBuffer()), Uint8Array.from(bytes));
    const read = await h.get(`/api/templates/${body.id}`);
    assert.deepEqual([read.hasPositionedFields, read.positionedFieldsSupported, read.fields], [false, false, []]);
    // Sent, it is signed on an added page: the envelope has no placed fields.
    const sent = await h.post('/api/envelopes', { templateId: body.id, recipients: [{ role: 'partner', name: 'Avery Partner', email: 'avery@example.com' }, { role: 'seller', name: 'Sam Seller', email: 'sam@example.com' }] }, { ...h.auth, 'idempotency-key': 'no-fields' });
    assert.equal(sent.status, 201, await sent.clone().text());
    const envelope = await h.db.prepare('SELECT fields_json FROM envelopes WHERE id = ?').bind((await sent.json() as { id: string }).id).first<{ fields_json: string }>();
    assert.equal(envelope!.fields_json, '[]');
    // A field the route doesn't know is still refused, by name.
    const unknown = await quietly(() => h.upload(bytes, undefined, { draft: 'true' }));
    assert.deepEqual([unknown.status, await unknown.json()], [422, { error: 'unknown_field', fields: ['draft'] }]);
  } finally { console.warn = warn; console.info = info; await h.mf.dispose(); }
});
