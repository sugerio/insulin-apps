// Changing who signs as a role, in the same envelope (POST /api/envelopes/{id}/tasks/{taskId}/recipient): only a task
// nobody has signed, in an envelope out for signature. The old recipient's links, codes and open pages stop working at
// once; the new one is invited as the task's delivery says; the audit trail names each person for what they did.
// Synthetic data, in-process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { PDFDocument } from 'pdf-lib';
import { blobStore, MIGRATIONS_DIR, splitSql } from './helpers/platform.ts';
import { mailRelay } from './helpers/mail-relay.ts';
import app from './helpers/gateway.ts';
import { AUDIT, auditTrail } from '../src/app/server/esign/audit.ts';
import { consentDisclosure } from '../src/app/server/esign/disclosure.ts';

const ORIGIN = 'https://esign.example.test';
const KEY = 'r'.repeat(64);
const OTHER_KEY = 's'.repeat(64);

type Task = { id: string; role: string; recipientName: string; recipientEmail: string; status: string; delivery: string; openedAt?: string; invitedAt?: string };
type AuditView = { type: string; recipient?: { role: string; name: string; email: string }; detail?: Record<string, unknown> };

async function setup() {
  const mf = new Miniflare({ modules: true, script: 'export default {fetch(){return new Response("ok")}}', d1Databases: ['DB'] });
  const db = await mf.getD1Database('DB');
  for (const name of (await readdir(MIGRATIONS_DIR)).filter(n => n.endsWith('.sql')).sort()) await db.batch(splitSql(await readFile(new URL(name, MIGRATIONS_DIR), 'utf8')).map(s => db.prepare(s)));
  await db.prepare("INSERT INTO tenants(id) VALUES ('tenant'),('other')").run();
  const keyHash = async (key: string) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).toString('hex');
  await db.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,'tenant'),(?,'other')").bind(await keyHash(KEY), await keyHash(OTHER_KEY)).run();
  const relay = mailRelay();
  const env = { DB: db, ARTIFACTS: await blobStore(mf, 'artifacts'), TEST_MAIL: await blobStore(mf, 'test-mail'), OTP_KEY: 'recipient-change-pepper-at-least-32-bytes', TEST_SEAL_KEY: 'recipient-change-seal-key-at-least-32-bytes', COMPLETE_AFTER_SIGN: 'true', ...relay.env };
  const auth = { authorization: `Bearer ${KEY}` };
  const req = (path: string, init: RequestInit = {}) => app.fetch(new Request(ORIGIN + path, init), env);
  const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const pdf = await PDFDocument.create(); pdf.addPage();
  async function envelope(recipients: Record<string, unknown>[]) {
    const form = new FormData(); form.set('file', new File([await pdf.save()], 'synthetic.pdf', { type: 'application/pdf' })); form.set('roles', JSON.stringify(recipients.map(r => r.role)));
    const template = await (await req('/api/templates', { method: 'POST', headers: auth, body: form })).json() as { id: string };
    const created = await req('/api/envelopes', json({ templateId: template.id, documentName: 'Partner Agreement', recipients }, { ...auth, 'idempotency-key': crypto.randomUUID() }));
    assert.equal(created.status, 201, await created.clone().text());
    return (await created.json() as { id: string }).id;
  }
  const read = async (id: string) => await (await req(`/api/envelopes/${id}`, { headers: auth })).json() as { status: string; tasks: Task[] };
  const audit = async (id: string) => (await (await req(`/api/envelopes/${id}/audit`, { headers: auth })).json() as { events: AuditView[] }).events;
  const change = (id: string, taskId: string, body: Record<string, unknown>, headers: Record<string, string> = auth) => req(`/api/envelopes/${id}/tasks/${taskId}/recipient`, json(body, headers));
  const view = (id: string, taskId: string, signedInEmail: string) => req(`/api/envelopes/${id}/tasks/${taskId}/recipient-view`, json({ origin: ORIGIN, signedInEmail }, auth));
  /** Opens the page with a one-time code and returns its headers; with `verify`, also confirms the emailed code. */
  async function open(code: string, verify = true) {
    const { token } = await (await req('/api/public/page-sessions/exchange', json({ code }, { origin: ORIGIN }))).json() as { token: string };
    const headers = { origin: ORIGIN, 'x-esign-session': token };
    if (!verify) return headers;
    const { messageId } = await (await req('/api/public/signing/otp', json({}, headers))).json() as { messageId: string };
    const { otp } = await (await req(`/api/test-mail/${messageId}`, { headers: auth })).json() as { otp: string };
    assert.equal((await req('/api/public/signing/otp/verify', json({ otp }, headers))).status, 204);
    return headers;
  }
  async function sign(headers: Record<string, string>, extra: Record<string, unknown> = {}) {
    const current = await (await req('/api/public/signing/current', { headers })).json() as { id: string; sha256: string };
    return req('/api/public/signing/sign', json({ artifactId: current.id, artifactHash: current.sha256, consent: true, disclosureVersion: (await consentDisclosure()).version, ...extra }, headers));
  }
  const invitations = () => relay.sent.filter(m => m.body.text.includes('/sign#invite='));
  const tokenOf = (text: string) => /#invite=([a-f0-9]{64})/.exec(text)?.[1] ?? '';
  return { mf, db, req, json, auth, envelope, read, audit, change, view, open, sign, invitations, tokenOf };
}

const LEE = { name: 'Lee Partner', email: 'lee@partner.test', title: 'COO', onBehalfOf: 'Vela Inc', namedBy: 'Ana Partner, from the partner portal' };

test('the host changes its signer before they sign: same envelope and task, the old page stops, the new signer signs', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', title: 'CEO' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test' }]);
    const [ana] = (await h.read(id)).tasks;
    // Ana opened her page and confirmed her code, but did not sign.
    const old = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    const unusedCode = (await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code;

    const changed = await h.change(id, ana.id, { ...LEE, expectedEmail: 'ana@partner.test', reason: 'Ana left the company', by: 'Dana Seller (Kestrel)' });
    assert.equal(changed.status, 200, await changed.clone().text());
    assert.deepEqual(await changed.json(), { envelopeId: id, taskId: ana.id, role: 'partner', recipientName: 'Lee Partner', recipientEmail: 'lee@partner.test', status: 'ACTIVE', changed: true });

    const envelope = await h.read(id);
    assert.equal(envelope.status, 'IN_PROGRESS');
    assert.deepEqual(envelope.tasks.map(t => [t.id, t.recipientName, t.recipientEmail, t.status]), [[ana.id, 'Lee Partner', 'lee@partner.test', 'ACTIVE'], [envelope.tasks[1].id, 'Marcus Seller', 'marcus@seller.test', 'PENDING']]);
    assert.equal(envelope.tasks[0].openedAt, undefined, 'Ana opening her page is not the new signer opening theirs');

    // Everything Ana held stops at once: her verified page, a code not yet used, and a new link for her.
    assert.notEqual((await h.req('/api/public/signing/current', { headers: old })).status, 200);
    assert.notEqual((await h.sign(old)).status, 202, 'her verified page cannot sign as the new signer');
    assert.notEqual((await h.req('/api/public/signing/otp', h.json({}, old))).status, 200);
    assert.notEqual((await h.req('/api/public/page-sessions/exchange', h.json({ code: unusedCode }, { origin: ORIGIN }))).status, 200);
    assert.deepEqual([(await h.view(id, ana.id, 'ana@partner.test')).status], [403]);

    // Lee signs, for the company the change named.
    const lee = await h.open((await (await h.view(id, ana.id, 'lee@partner.test')).json() as { code: string }).code);
    const signed = await h.sign(lee, { title: 'COO', authorityConfirmed: true });
    assert.equal(signed.status, 202, await signed.clone().text());
    const signature = await h.db.prepare('SELECT facts_json FROM signatures WHERE task_id=?').bind(ana.id).first<{ facts_json: string }>();
    assert.equal(JSON.parse(signature!.facts_json).recipientEmail, 'lee@partner.test');

    // One change in the trail, and each event names the person it was about.
    const events = await h.audit(id);
    const changes = events.filter(e => e.type === AUDIT.recipientChanged);
    assert.equal(changes.length, 1);
    assert.deepEqual(changes[0].detail, { role: 'partner', from: { name: 'Ana Partner', email: 'ana@partner.test' }, to: { name: 'Lee Partner', email: 'lee@partner.test' }, by: 'Dana Seller (Kestrel)', reason: 'Ana left the company' });
    assert.deepEqual(changes[0].recipient, { role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' });
    const at = events.indexOf(changes[0]);
    const named = (from: number, to: number) => new Set(events.slice(from, to).filter(e => e.recipient?.role === 'partner').map(e => e.recipient!.email));
    assert.deepEqual([...named(0, at)], ['ana@partner.test']);
    assert.deepEqual([...named(at + 1, events.length)], ['lee@partner.test']);
    const signedEvent = events.find(e => e.type === AUDIT.signed);
    assert.equal(signedEvent?.recipient?.email, 'lee@partner.test');
    assert.equal(signedEvent?.detail?.onBehalfOf, 'Vela Inc');
  } finally { await h.mf.dispose(); }
});

test('a signer Esign invites: the old link stops, the new signer is emailed a new one', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', delivery: 'email' }]);
    const [ana] = (await h.read(id)).tasks;
    assert.equal(h.invitations().length, 1);
    const oldToken = h.tokenOf(h.invitations()[0].body.text);
    assert.equal((await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' })).status, 200);
    assert.equal((await h.req('/api/public/signing/invitation', h.json({ token: oldToken }, { origin: ORIGIN }))).status, 401, 'the old link no longer works');
    assert.equal(h.invitations().length, 2);
    const invitation = h.invitations()[1];
    assert.equal(invitation.body.to, 'lee@partner.test');
    assert.match(invitation.body.text, /^Hello Lee Partner,/);
    assert.equal((await h.req('/api/public/signing/invitation', h.json({ token: h.tokenOf(invitation.body.text) }, { origin: ORIGIN }))).status, 201);
    const trail = await auditTrail(h.db, id);
    assert.deepEqual(trail.filter(e => e.type === AUDIT.invitationSent).map(e => e.detail?.to), ['ana@partner.test', 'lee@partner.test']);
    assert.ok(trail.findIndex(e => e.type === AUDIT.recipientChanged) < trail.findLastIndex(e => e.type === AUDIT.invitationSent));
  } finally { await h.mf.dispose(); }
});

test('a later signer is changed before their turn, and the new one gets the turn', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test', delivery: 'email' }]);
    const [ana, marcus] = (await h.read(id)).tasks;
    const body = { name: 'Nora Seller', email: 'nora@seller.test', expectedEmail: 'marcus@seller.test' };
    const changed = await h.change(id, marcus.id, body);
    assert.deepEqual((await changed.json() as { status: string }).status, 'PENDING');
    assert.equal(h.invitations().length, 0, 'nobody is invited before their turn');
    assert.equal((await h.sign(await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code))).status, 202);
    assert.deepEqual(h.invitations().map(m => m.body.to), ['nora@seller.test']);
    // A retry that arrives late, after the envelope moved on, is told the change was made.
    await h.db.prepare("UPDATE envelopes SET status='VOIDED' WHERE id=?").bind(id).run();
    const late = await h.change(id, marcus.id, body);
    assert.deepEqual([late.status, (await late.json() as { changed: boolean }).changed], [200, false]);
  } finally { await h.mf.dispose(); }
});

test('a signed task, or an envelope no longer out for signature, refuses a change', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test' }]);
    const [ana, marcus] = (await h.read(id)).tasks;
    assert.equal((await h.sign(await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code))).status, 202);
    const refused = await h.change(id, ana.id, { ...LEE, expectedEmail: 'ana@partner.test' });
    assert.deepEqual([refused.status, await refused.json()], [409, { error: 'task_already_signed' }]);
    for (const status of ['VOIDED', 'DECLINED', 'EXPIRED', 'FINALIZING', 'COMPLETED']) {
      await h.db.prepare('UPDATE envelopes SET status=? WHERE id=?').bind(status, id).run();
      const ended = await h.change(id, marcus.id, { name: 'Nora Seller', email: 'nora@seller.test', expectedEmail: 'marcus@seller.test' });
      assert.deepEqual([ended.status, await ended.json()], [409, { error: 'envelope_not_editable' }], status);
    }
    assert.equal((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).length, 0);
  } finally { await h.mf.dispose(); }
});

test('a retry is safe, and a change made meanwhile is never undone', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const body = { ...LEE, expectedEmail: 'ana@partner.test' };
    assert.equal((await h.change(id, ana.id, body)).status, 200);
    const again = await h.change(id, ana.id, body);
    assert.equal(again.status, 200);
    assert.equal((await again.json() as { changed: boolean }).changed, false, 'the same change again writes nothing');
    const stale = await h.change(id, ana.id, { name: 'Kim Partner', email: 'kim@partner.test', expectedEmail: 'ana@partner.test' });
    assert.deepEqual([stale.status, await stale.json()], [409, { error: 'recipient_changed' }]);
    assert.equal((await h.read(id)).tasks[0].recipientEmail, 'lee@partner.test');
    assert.equal((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).length, 1);
  } finally { await h.mf.dispose(); }
});

test('the request is checked: its fields, the name on the signature page, the task and the organization', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const expectedEmail = 'ana@partner.test';
    const answer = async (response: Response) => [response.status, await response.json()];
    assert.deepEqual(await answer(await h.change(id, ana.id, { name: 'Lee', email: 'lee@partner.test', expectedEmail, delivery: 'email' })), [422, { error: 'unknown_field', fields: ['delivery'] }]);
    for (const bad of [{ email: 'lee@partner.test', expectedEmail }, { name: 'Lee', email: 'not-an-email', expectedEmail }, { name: 'Lee', email: 'lee@partner.test' }, { name: ' ', email: 'lee@partner.test', expectedEmail }, { name: 'Lee', email: 'lee@partner.test', expectedEmail, reason: 'x'.repeat(501) }, { name: 'Lee', email: 'lee@partner.test', expectedEmail, by: 'x'.repeat(301) }, { name: 'Lee', email: 'lee@partner.test', expectedEmail, title: 7 }]) {
      assert.deepEqual(await answer(await h.change(id, ana.id, bad)), [422, { error: 'invalid_recipient' }], JSON.stringify(bad));
    }
    assert.deepEqual(await answer(await h.change(id, ana.id, { name: '李雷', email: 'lee@partner.test', expectedEmail })), [422, { error: 'unsupported_recipient_name' }]);
    assert.deepEqual(await answer(await h.change(id, crypto.randomUUID(), { name: 'Lee', email: 'lee@partner.test', expectedEmail })), [404, { error: 'not_found' }]);
    assert.equal((await h.change(id, ana.id, { name: 'Lee', email: 'lee@partner.test', expectedEmail }, { authorization: `Bearer ${OTHER_KEY}` })).status, 404);
    assert.equal((await h.read(id)).tasks[0].recipientEmail, 'ana@partner.test');
  } finally { await h.mf.dispose(); }
});

test('the certificate of completion shows the change, and each event names who it was about', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    assert.equal((await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test', by: 'Dana Seller', reason: 'Ana left' })).status, 200);
    const lee = await h.open((await (await h.view(id, ana.id, 'lee@partner.test')).json() as { code: string }).code);
    assert.equal((await h.sign(lee)).status, 202);
    assert.equal((await h.read(id)).status, 'COMPLETED');

    const delivery = await h.req(`/api/envelopes/${id}/delivery-pdf`, { headers: h.auth });
    assert.equal(delivery.status, 200);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const document = await pdfjs.getDocument({ data: new Uint8Array(await delivery.arrayBuffer()), useSystemFonts: true }).promise;
    const words: string[] = [];
    for (let n = 1; n <= document.numPages; n++) for (const item of (await (await document.getPage(n)).getTextContent()).items) if ('str' in item) words.push(item.str);
    const text = words.join(' ').replace(/\s+/g, ' ');
    assert.match(text, /Signer changed: Ana Partner \(ana@partner\.test\) replaced by Lee Partner \(lee@partner\.test\); reason: Ana left Dana Seller/);
    assert.match(text, /Signing link issued to Ana Partner .*Signing link issued to Lee Partner/);
    assert.equal(text.match(/Opened the document/g)?.length, 2, 'each recipient\'s first opening');
    assert.match(text, /Signer 1 Lee Partner/);
    assert.match(text, /signed in to the sender's system as lee@partner\.test/);
    assert.doesNotMatch(text, /signed in to the sender's system as ana@partner\.test/, 'the signer is identified by their own code');

    const certificate = await (await h.req(`/api/envelopes/${id}/certificate`, { headers: h.auth })).json() as { audit: { afterSeal: { type: string; detail?: Record<string, unknown> }[] } };
    assert.deepEqual(certificate.audit.afterSeal.find(e => e.type === AUDIT.recipientChanged)?.detail?.to, { name: 'Lee Partner', email: 'lee@partner.test' }, 'the certificate page has what it needs to name each event');
  } finally { await h.mf.dispose(); }
});
