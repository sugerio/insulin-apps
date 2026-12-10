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
import { sendInvitations } from '../src/app/server/esign/invitations.ts';
import { authorizeRecipientSession, exchangeRecipientCode } from '../src/app/server/esign/otp.ts';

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
  /**
   * The app with its database wrapped so that `hook` runs once, just before the first batch sent after a statement
   * whose SQL contains `marker` was prepared: a request that read the task and is about to write meets a change made
   * in between.
   */
  const interleaved = (marker: string, hook: () => Promise<unknown>, overrides: Record<string, unknown> = {}) => {
    let armed = false, fired = false;
    const wrapped = new Proxy(db, { get(target, prop) {
      if (prop === 'prepare') return (sql: string) => { if (!fired && sql.includes(marker)) armed = true; return target.prepare(sql); };
      if (prop === 'batch') return async (statements: D1PreparedStatement[]) => { if (armed && !fired) { fired = true; await hook(); } return target.batch(statements); };
      const value = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === 'function' ? (value as Function).bind(target) : value;
    } });
    return { db: wrapped as D1Database, fetch: (path: string, init: RequestInit) => app.fetch(new Request(ORIGIN + path, init), { ...env, ...overrides, DB: wrapped as D1Database }), fired: () => fired };
  };
  return { mf, db, env, req, json, auth, envelope, read, audit, change, view, open, sign, invitations, tokenOf, interleaved };
}

const LEE = { name: 'Lee Partner', email: 'lee@partner.test', title: 'COO', onBehalfOf: 'Vela Inc', namedBy: 'Ana Partner, from the partner portal' };

test('the host changes its signer before they sign: same envelope and task, the old page stops, the new signer signs', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', title: 'CEO' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test' }]);
    const [ana] = (await h.read(id)).tasks;
    // Ana opened her page and confirmed her code, but did not sign.
    const old = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    const document = await (await h.req('/api/public/signing/current', { headers: old })).json() as { id: string; sha256: string };
    const unusedCode = (await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code;

    const changed = await h.change(id, ana.id, { ...LEE, expectedEmail: 'ana@partner.test', reason: 'Ana left the company', by: 'Dana Seller (Kestrel)' });
    assert.equal(changed.status, 200, await changed.clone().text());
    assert.deepEqual(await changed.json(), { envelopeId: id, taskId: ana.id, role: 'partner', recipientName: 'Lee Partner', recipientEmail: 'lee@partner.test', status: 'ACTIVE', changed: true });

    const envelope = await h.read(id);
    assert.equal(envelope.status, 'IN_PROGRESS');
    assert.deepEqual(envelope.tasks.map(t => [t.id, t.recipientName, t.recipientEmail, t.status]), [[ana.id, 'Lee Partner', 'lee@partner.test', 'ACTIVE'], [envelope.tasks[1].id, 'Marcus Seller', 'marcus@seller.test', 'PENDING']]);
    assert.equal(envelope.tasks[0].openedAt, undefined, 'Ana opening her page is not the new signer opening theirs');

    // Everything Ana held stops at once: her verified page, a code not yet used, and a new link for her.
    assert.equal((await h.req('/api/public/signing/current', { headers: old })).status, 401);
    // With the document her page already loaded: the signature commit itself refuses it, so nobody signs as Lee.
    const stale = await h.req('/api/public/signing/sign', h.json({ artifactId: document.id, artifactHash: document.sha256, consent: true, disclosureVersion: (await consentDisclosure()).version, title: 'COO', authorityConfirmed: true }, old));
    assert.deepEqual([stale.status, await stale.json()], [409, { error: 'signature_rejected' }], 'her verified page cannot sign as the new signer');
    const otp = await h.req('/api/public/signing/otp', h.json({}, old));
    assert.deepEqual([otp.status, await otp.json()], [429, { error: 'otp_unavailable' }], 'no code is sent to her');
    assert.equal((await h.req('/api/public/page-sessions/exchange', h.json({ code: unusedCode }, { origin: ORIGIN }))).status, 401);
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

test('the new signer\'s page views are recorded even for pages the replaced signer viewed', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const old = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    assert.equal((await h.req('/api/public/signing/page-views', h.json({ pages: [1], total: 1 }, old))).status, 200);
    assert.equal((await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' })).status, 200);
    const lee = await h.open((await (await h.view(id, ana.id, 'lee@partner.test')).json() as { code: string }).code);
    const viewed = await h.req('/api/public/signing/page-views', h.json({ pages: [1], total: 1 }, lee));
    assert.deepEqual(await viewed.json(), { viewed: 1, total: 1 });
    assert.deepEqual((await h.audit(id)).filter(e => e.type === AUDIT.pagesViewed).map(e => e.recipient?.email), ['ana@partner.test', 'lee@partner.test']);
  } finally { await h.mf.dispose(); }
});

test('a name or title change keeps the email, and still ends what the earlier details were given', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const old = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    const changed = await h.change(id, ana.id, { name: 'Ana P. Partner', email: 'ana@partner.test', title: 'CFO', expectedEmail: 'ana@partner.test' });
    assert.deepEqual([changed.status, (await changed.json() as { changed: boolean }).changed], [200, true]);
    assert.equal((await h.read(id)).tasks[0].recipientName, 'Ana P. Partner');
    assert.notEqual((await h.req('/api/public/signing/current', { headers: old })).status, 200, 'a page opened under the earlier name signs nothing');
    assert.deepEqual((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).map(e => [e.detail?.from, e.detail?.to]), [[{ name: 'Ana Partner', email: 'ana@partner.test' }, { name: 'Ana P. Partner', email: 'ana@partner.test' }]]);
  } finally { await h.mf.dispose(); }
});

test('two changes at once from the same recipient: one wins, the other is told it changed', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const answers = await Promise.all(['lee', 'kim'].map(async name => { const r = await h.change(id, ana.id, { name: `${name} Partner`, email: `${name}@partner.test`, expectedEmail: 'ana@partner.test' }); return [r.status, await r.json()] as const; }));
    assert.deepEqual(answers.map(([status]) => status).sort(), [200, 409]);
    assert.deepEqual(answers.find(([status]) => status === 409)?.[1], { error: 'recipient_changed' });
    assert.equal((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).length, 1);
  } finally { await h.mf.dispose(); }
});

test('a change that lands after the request read the task: the lost write answers what the task is now', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const other = { name: 'Kim Partner', email: 'kim@partner.test', expectedEmail: 'ana@partner.test' };
    const run = h.interleaved("json_extract(detail_json, '$.changeId')", () => h.change(id, ana.id, other));
    const lost = await run.fetch(`/api/envelopes/${id}/tasks/${ana.id}/recipient`, h.json({ name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' }, h.auth));
    assert.ok(run.fired());
    assert.deepEqual([lost.status, await lost.json()], [409, { error: 'recipient_changed' }]);
    assert.equal((await h.read(id)).tasks[0].recipientEmail, 'kim@partner.test');
    // The same change made by someone else in between: the request that lost answers that it is done.
    const nora = { name: 'Nora Partner', email: 'nora@partner.test', expectedEmail: 'kim@partner.test' };
    const same = h.interleaved("json_extract(detail_json, '$.changeId')", () => h.change(id, ana.id, nora));
    const raced = await same.fetch(`/api/envelopes/${id}/tasks/${ana.id}/recipient`, h.json(nora, h.auth));
    assert.ok(same.fired());
    assert.deepEqual([raced.status, (await raced.json() as { changed: boolean }).changed], [200, false]);
    assert.equal((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).length, 2);
  } finally { await h.mf.dispose(); }
});

test('a decline from the replaced recipient\'s page that lands after the change ends nothing', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const old = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    const run = h.interleaved("SET status='DECLINED'", () => h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' }));
    const declined = await run.fetch('/api/public/signing/decline', h.json({ reason: 'Not me' }, old));
    assert.ok(run.fired());
    assert.deepEqual([declined.status, await declined.json()], [409, { error: 'unavailable' }]);
    assert.equal((await h.read(id)).status, 'IN_PROGRESS');
    assert.equal((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.declined).length, 0);
  } finally { await h.mf.dispose(); }
});

test('an invitation send that read the replaced recipient sends them nothing once the change lands', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', delivery: 'email' }]);
    const [ana] = (await h.read(id)).tasks;
    // As if the first invitation were only now being sent, and the change's own invitation not yet (no mail relay).
    await h.db.prepare('DELETE FROM invitations').run();
    const noMail = { ...h.env, SUGER_MAIL_URL: undefined };
    const sent: string[] = [];
    const mailer = { send: async (to: string) => { sent.push(to); } } as unknown as Parameters<typeof sendInvitations>[3];
    const run = h.interleaved('INSERT INTO invitations', () => app.fetch(new Request(`${ORIGIN}/api/envelopes/${id}/tasks/${ana.id}/recipient`, h.json({ name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' }, h.auth)), noMail));
    // sendInvitations reserves with a single run(), not a batch: wrap run too, by sending the reservation through batch.
    const wrapped = new Proxy(run.db, { get(target, prop) {
      if (prop === 'prepare') return (sql: string) => {
        const statement = target.prepare(sql);
        if (!sql.startsWith('INSERT INTO invitations')) return statement;
        return { bind: (...values: unknown[]) => ({ run: async () => (await target.batch([statement.bind(...values)]))[0] }) };
      };
      const value = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === 'function' ? (value as Function).bind(target) : value;
    } });
    await sendInvitations(wrapped as D1Database, 'tenant', id, mailer, ORIGIN);
    assert.ok(run.fired());
    assert.deepEqual(sent, [], 'the replaced recipient gets no link');
    assert.equal(await h.db.prepare('SELECT COUNT(*) AS n FROM invitations WHERE sent_at IS NOT NULL').first<number>('n'), 0, 'the new recipient is still owed one');
  } finally { await h.mf.dispose(); }
});

test('a signing link asked for the replaced recipient is not issued once the change lands', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const run = h.interleaved('INSERT INTO access_codes', () => h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' }));
    const view = await run.fetch(`/api/envelopes/${id}/tasks/${ana.id}/recipient-view`, h.json({ origin: ORIGIN, signedInEmail: 'ana@partner.test' }, h.auth));
    assert.ok(run.fired());
    assert.deepEqual([view.status, await view.json()], [404, { error: 'recipient_unavailable' }]);
  } finally { await h.mf.dispose(); }
});

test('what the replaced recipient held stops working whatever the time on the server that checks it', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const before = Date.now() - 1000;
    const { code } = await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string };
    const old = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code, false);
    assert.equal((await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' })).status, 200);
    // A request whose clock read a moment before the change.
    await assert.rejects(() => exchangeRecipientCode(h.db, code, ORIGIN, before));
    await assert.rejects(() => authorizeRecipientSession(h.db, old['x-esign-session'], ORIGIN, before));
  } finally { await h.mf.dispose(); }
});

test('the new recipient is invited at once when their turn came while the change was being made', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test', delivery: 'email' }]);
    const [ana, marcus] = (await h.read(id)).tasks;
    // Ana's signature completes between the change's read and its write: Marcus's task becomes the active one.
    const run = h.interleaved("json_extract(detail_json, '$.changeId')", () => h.db.batch([
      h.db.prepare("UPDATE tasks SET status='SIGNED' WHERE id=?").bind(ana.id),
      h.db.prepare("UPDATE tasks SET status='ACTIVE' WHERE id=?").bind(marcus.id),
    ]));
    const changed = await run.fetch(`/api/envelopes/${id}/tasks/${marcus.id}/recipient`, h.json({ name: 'Nora Seller', email: 'nora@seller.test', expectedEmail: 'marcus@seller.test' }, h.auth));
    assert.equal(changed.status, 200);
    assert.deepEqual(h.invitations().map(m => m.body.to), ['nora@seller.test']);
  } finally { await h.mf.dispose(); }
});

test('a reason and names in any script fit the request', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const changed = await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test', reason: '署'.repeat(500), by: '署'.repeat(300), namedBy: '署'.repeat(300), title: '署'.repeat(128), onBehalfOf: '署'.repeat(200) });
    assert.equal(changed.status, 200, await changed.clone().text());
  } finally { await h.mf.dispose(); }
});

test('an invitation already being emailed to the replaced recipient is not recorded as sent once the change lands', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', delivery: 'email' }]);
    const [ana] = (await h.read(id)).tasks;
    // The sender resends Ana's invitation; while the mail is on its way, the recipient is changed to Lee.
    const mailer = { send: async () => { await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' }); } } as unknown as Parameters<typeof sendInvitations>[3];
    const { resendInvitation } = await import('../src/app/server/esign/invitations.ts');
    assert.equal(await resendInvitation(h.db, 'tenant', id, ana.id, mailer, ORIGIN), 'failed', 'the send no longer owns the invitation');
    const events = (await h.audit(id)).filter(e => e.type === AUDIT.invitationSent || e.type === AUDIT.recipientChanged).map(e => [e.type, e.detail?.to]);
    assert.deepEqual(events.slice(-2), [[AUDIT.recipientChanged, { name: 'Lee Partner', email: 'lee@partner.test' }], [AUDIT.invitationSent, 'lee@partner.test']], 'after the change, only the new recipient\'s invitation');
  } finally { await h.mf.dispose(); }
});

test('two resends at once, with no change of signer: both are sent and recorded', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', delivery: 'email' }]);
    const [ana] = (await h.read(id)).tasks;
    const { resendInvitation } = await import('../src/app/server/esign/invitations.ts');
    // While the first resend's mail is on its way, a second resend replaces its token: the first one's mail still went out.
    let inner: string | undefined;
    const quiet = { send: async () => {} } as unknown as Parameters<typeof sendInvitations>[3];
    const outer = { send: async () => { inner = await resendInvitation(h.db, 'tenant', id, ana.id, quiet, ORIGIN); } } as unknown as Parameters<typeof sendInvitations>[3];
    assert.deepEqual([await resendInvitation(h.db, 'tenant', id, ana.id, outer, ORIGIN), inner], ['sent', 'sent']);
    const resent = (await auditTrail(h.db, id)).filter(e => e.type === AUDIT.invitationSent && e.detail?.resend === true).map(e => e.detail?.to);
    assert.deepEqual(resent, ['ana@partner.test', 'ana@partner.test'], 'each mail that reached the signer is recorded');
  } finally { await h.mf.dispose(); }
});

test('a signature or a void that lands while the change is being made wins, and the change writes nothing', async () => {
  const h = await setup();
  try {
    const answer = async (response: Response) => [response.status, await response.json()];
    for (const name of ['Lee Partner', 'Ana Q. Partner']) {
      // Ana signs between the change's read and its write; for a name-only change no trigger stands behind the guard.
      const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test' }]);
      const [ana] = (await h.read(id)).tasks;
      const page = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
      const run = h.interleaved("json_extract(detail_json, '$.changeId')", async () => assert.equal((await h.sign(page)).status, 202));
      const email = name === 'Lee Partner' ? 'lee@partner.test' : 'ana@partner.test';
      assert.deepEqual(await answer(await run.fetch(`/api/envelopes/${id}/tasks/${ana.id}/recipient`, h.json({ name, email, expectedEmail: 'ana@partner.test' }, h.auth))), [409, { error: 'task_already_signed' }], name);
      assert.ok(run.fired());
      assert.deepEqual([(await h.read(id)).tasks[0].recipientName, (await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).length], ['Ana Partner', 0]);
    }
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    const run = h.interleaved("json_extract(detail_json, '$.changeId')", () => h.req(`/api/envelopes/${id}/void`, h.json({}, h.auth)));
    assert.deepEqual(await answer(await run.fetch(`/api/envelopes/${id}/tasks/${ana.id}/recipient`, h.json({ name: 'Ana Q. Partner', email: 'ana@partner.test', expectedEmail: 'ana@partner.test' }, h.auth))), [409, { error: 'envelope_not_editable' }]);
    assert.ok(run.fired());
    assert.equal((await h.read(id)).tasks[0].recipientName, 'Ana Partner');
  } finally { await h.mf.dispose(); }
});

test('an invitation link of the replaced recipient opened as the change lands gives no code', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', delivery: 'email' }]);
    const [ana] = (await h.read(id)).tasks;
    const token = h.tokenOf(h.invitations()[0].body.text);
    const run = h.interleaved('INSERT INTO access_codes', () => app.fetch(new Request(`${ORIGIN}/api/envelopes/${id}/tasks/${ana.id}/recipient`, h.json({ name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' }, h.auth)), { ...h.env, SUGER_MAIL_URL: undefined }));
    const opened = await run.fetch('/api/public/signing/invitation', h.json({ token }, { origin: ORIGIN }));
    assert.ok(run.fired());
    assert.deepEqual([opened.status, await opened.json()], [401, { error: 'invalid_invitation' }]);
    assert.equal(await h.db.prepare('SELECT COUNT(*) AS n FROM access_codes WHERE subject_id=? AND used_at IS NULL').bind(ana.id).first<number>('n'), 0);
  } finally { await h.mf.dispose(); }
});

test('what the task keeps and what the change records: its message and how its signer is reached, the new contact, who asked', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test', title: 'CEO', delivery: 'email', message: { body: 'Please sign by Friday.' }, afterSigning: ['We will countersign.'] }]);
    const [ana] = (await h.read(id)).tasks;
    // A title alone is a change: the facts on the certificate are the signer's.
    const titled = await h.change(id, ana.id, { name: 'Ana Partner', email: 'ana@partner.test', title: 'CFO', expectedEmail: 'ana@partner.test' });
    assert.equal((await titled.json() as { changed: boolean }).changed, true);
    assert.equal((await h.change(id, ana.id, { name: 'Lee Partner', email: 'lee@partner.test', expectedEmail: 'ana@partner.test' })).status, 200);
    const row = await h.db.prepare('SELECT details_json FROM tasks WHERE id=?').bind(ana.id).first<{ details_json: string }>();
    assert.deepEqual(JSON.parse(row!.details_json), { afterSigning: ['We will countersign.'], delivery: 'email', message: { body: 'Please sign by Friday.' } }, 'the earlier title is the earlier signer\'s');
    assert.match(h.invitations().at(-1)!.body.text, /Please sign by Friday\./);
    assert.ok(await h.db.prepare("SELECT 1 FROM contacts WHERE email_key='lee@partner.test'").first(), 'the new signer is in the contacts');
    assert.deepEqual((await auditTrail(h.db, id)).filter(e => e.type === AUDIT.recipientChanged).map(e => e.detail?.by), ['Host product', 'Host product'], 'who asked: the caller, when the request names nobody');
  } finally { await h.mf.dispose(); }
});

test('without a change of signer, the certificate lists the events as it always did', async () => {
  const h = await setup();
  try {
    const id = await h.envelope([{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }]);
    const [ana] = (await h.read(id)).tasks;
    await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code, false);
    const page = await h.open((await (await h.view(id, ana.id, 'ana@partner.test')).json() as { code: string }).code);
    await h.req('/api/public/signing/page-views', h.json({ pages: [1], total: 2 }, page));
    await h.req('/api/public/signing/page-views', h.json({ pages: [2], total: 2 }, page));
    assert.equal((await h.sign(page)).status, 202);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const delivery = await h.req(`/api/envelopes/${id}/delivery-pdf`, { headers: h.auth });
    const document = await pdfjs.getDocument({ data: new Uint8Array(await delivery.arrayBuffer()), useSystemFonts: true }).promise;
    const words: string[] = [];
    for (let n = 1; n <= document.numPages; n++) for (const item of (await (await document.getPage(n)).getTextContent()).items) if ('str' in item) words.push(item.str);
    const text = words.join(' ').replace(/\s+/g, ' ').replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, 'T');
    // Each signer's first link and opening stand for the repeats, and their page views are counted once: the rows a
    // stored delivery PDF was built with, which a rebuild must reproduce.
    assert.match(text, /Time Event By IP address T Sent for signature Sender T Signing link issued to Ana Partner Sender T Opened the document Ana Partner T Confirmed the emailed code Ana Partner T Viewed 2 of 2 pages Ana Partner T Signed Ana Partner A signing link/);
  } finally { await h.mf.dispose(); }
});
