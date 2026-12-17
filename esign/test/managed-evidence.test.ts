import {blobStore} from './helpers/platform.ts';
// Completing envelopes with the managed seal: sealed once, stored, reused on retry, verified on
// every read, and refused when the stored records or files no longer match. Synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { PDFDocument } from 'pdf-lib';
import { MIGRATIONS_DIR, splitSql as unstable_splitSqlQuery } from './helpers/platform.ts';
import app from './helpers/gateway.ts';
import { finalizeManagedEvidence, verifyManagedEvidence, managedDelivery, managedEvidenceKey, type ManagedEvidenceConfig } from '../src/app/server/esign/seal/managed.ts';
import { deliveryPdf } from '../src/app/server/esign/delivery-pdf.ts';
import { signEvidence } from '../src/app/server/esign/seal/signing.ts';
import { makeSealKey } from './helpers/seal-key.ts';
import { startOpensslTsa } from './helpers/openssl-tsa.ts';
import { mailRelay, RELAY_URL } from './helpers/mail-relay.ts';
import {processEnvelopeStep} from '../src/app/server/esign/envelope-completion.ts';

const ORIGIN = 'https://esign.example.test';
const KEY = 'm'.repeat(64);
const TSA_URL = 'http://tsa.example.test/';

async function sealing() {
  const tsa = await startOpensslTsa();
  const key = await makeSealKey();
  const counts = { sign: 0, tsa: 0 };
  const tsaTrust = { url: TSA_URL, roots: tsa.roots, policies: [tsa.policy], issuerSpkiSha256: [tsa.issuerSpkiSha256], missingAccuracyMs: 1000 };
  const config: ManagedEvidenceConfig = {
    sealer: {
      keyId: key.entry.id, publicKeySpki: key.spki,
      signEvidence: input => { counts.sign++; return signEvidence(input, key.spki, key.privateKey); },
      tsa: tsaTrust,
      fetch: (async (request: Request) => { counts.tsa++; return new Response(await tsa.reply(new Uint8Array(await request.arrayBuffer())), { headers: { 'content-type': 'application/timestamp-reply' } }); }) as typeof fetch,
    },
    trust: { keys: [key.entry], tsa: tsaTrust },
  };
  return { tsa, config, counts };
}

/** A two-signer envelope signed through the API and processed, left FINALIZING. */
async function finishedEnvelope() {
  const mf = new Miniflare({ modules: true, script: 'export default {fetch(){return new Response("ok")}}', d1Databases: ['DB'] });
  const db = await mf.getD1Database('DB'), bucket = await blobStore(mf,'artifacts'), mail = await blobStore(mf,'test-mail');
  for (const name of (await readdir(MIGRATIONS_DIR)).filter(n => n.endsWith('.sql')).sort()) await db.batch(unstable_splitSqlQuery(await readFile(new URL(name,MIGRATIONS_DIR), 'utf8')).map(s => db.prepare(s)));
  await db.prepare("INSERT INTO tenants(id) VALUES ('tenant')").run();
  await db.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,'tenant')").bind(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(KEY))).toString('hex')).run();
  const env = { DB: db, ARTIFACTS: bucket, TEST_MAIL: mail, OTP_KEY: 'managed-evidence-otp-pepper-32-bytes-long' };
  const auth = { authorization: `Bearer ${KEY}` };
  const req = (path: string, init: RequestInit = {}) => app.fetch(new Request(ORIGIN + path, init), env);
  const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const pdf = await PDFDocument.create(); pdf.addPage();
  const form = new FormData(); form.set('file', new File([await pdf.save()], 'synthetic.pdf', { type: 'application/pdf' })); form.set('roles', '["partner","isv"]');
  const template = await (await req('/api/templates', { method: 'POST', headers: auth, body: form })).json() as { id: string };
  const { id } = await (await req('/api/envelopes', json({ templateId: template.id, recipients: [{ role: 'partner', name: 'Ana Partner', email: 'ana@partner.test' }, { role: 'isv', name: 'Marcus Seller', email: 'marcus@seller.test' }] }, { ...auth, 'idempotency-key': crypto.randomUUID() }))).json() as { id: string };
  await req(`/api/envelopes/${id}/prepare`, { method: 'POST', headers: auth });
  for (const index of [0, 1]) {
    const task = (await (await req(`/api/envelopes/${id}`, { headers: auth })).json() as { tasks: { id: string; recipientEmail: string }[] }).tasks[index];
    const { code } = await (await req(`/api/envelopes/${id}/tasks/${task.id}/recipient-view`, json({signedInEmail:task.recipientEmail, origin: ORIGIN }, auth))).json() as { code: string };
    const { token } = await (await req('/api/public/page-sessions/exchange', json({ code }, { origin: ORIGIN }))).json() as { token: string };
    const headers = { origin: ORIGIN, 'x-esign-session': token };
    const { messageId } = await (await req('/api/public/signing/otp', json({}, headers))).json() as { messageId: string };
    const { otp } = await (await req(`/api/test-mail/${messageId}`, { headers: auth })).json() as { otp: string };
    await req('/api/public/signing/otp/verify', json({ otp }, headers));
    const current = await (await req('/api/public/signing/current', { headers })).json() as { id: string; sha256: string };
    assert.equal((await req('/api/public/signing/sign', json({ artifactId: current.id, artifactHash: current.sha256, consent: true }, headers))).status, 202);
    assert.equal(await processEnvelopeStep(env.DB,env.ARTIFACTS,'tenant',id,true), 'processed');
  }
  const status = async () => ((await (await req(`/api/envelopes/${id}`, { headers: auth })).json()) as { status: string }).status;
  assert.equal(await status(), 'FINALIZING');
  return { mf, db, bucket, id, status };
}

test('a finished envelope is sealed once, completed, and verified on every read', async () => {
  const { tsa, config, counts } = await sealing();
  const e = await finishedEnvelope();
  try {
    const sealed = await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    assert.equal(await e.status(), 'COMPLETED');
    assert.deepEqual(counts, { sign: 1, tsa: 1 });
    assert.equal(sealed.keyId, config.sealer.keyId);
    const row = await e.db.prepare("SELECT object_key,key_id,timestamp_time FROM seals WHERE envelope_id=? AND mode='KEY_TSA'").bind(e.id).first();
    assert.deepEqual(row, { object_key: managedEvidenceKey(e.id), key_id: config.sealer.keyId, timestamp_time: sealed.timestampTime });
    const verified = await verifyManagedEvidence(e.db, e.bucket, 'tenant', e.id, config.trust);
    assert.deepEqual(verified.identities.map(({ email, role }) => ({ email, role })), [{ email: 'ana@partner.test', role: 'partner' }, { email: 'marcus@seller.test', role: 'isv' }], 'the sealed signers');
    assert.ok(verified.identities.every(identity => /^[0-9a-f]{64}$/.test(identity.disclosure?.sha256 ?? '')), 'with the consent text they agreed to');
    assert.equal(verified.signatures.length, 2);
    assert.equal(verified.seal.timestampTime, sealed.timestampTime);
    // Finalizing again changes nothing and makes no new signature or timestamp.
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    assert.deepEqual(counts, { sign: 1, tsa: 1 });
    await assert.rejects(verifyManagedEvidence(e.db, e.bucket, 'other-tenant', e.id, config.trust));
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('a retry after a stored seal but before completion reuses the seal', async () => {
  const { tsa, config, counts } = await sealing();
  const e = await finishedEnvelope();
  try {
    const failingDb = new Proxy(e.db, { get(target, prop) { if (prop === 'batch') return async () => { throw new Error('simulated D1 outage'); }; const v = Reflect.get(target, prop, target); return typeof v === 'function' ? v.bind(target) : v; } });
    await assert.rejects(finalizeManagedEvidence(failingDb, e.bucket, 'tenant', e.id, config), /simulated D1 outage/);
    assert.equal(await e.status(), 'FINALIZING');
    assert.ok(await e.bucket.get(managedEvidenceKey(e.id)), 'the seal was stored before the outage');
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    assert.equal(await e.status(), 'COMPLETED');
    assert.deepEqual(counts, { sign: 1, tsa: 1 }, 'the stored seal is reused');
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('a seal that would not verify is never stored: the envelope stays FINALIZING, and is sealed once its key is trusted', async () => {
  const { tsa, config } = await sealing();
  const e = await finishedEnvelope();
  try {
    const entry = config.trust.keys[0]!;
    // Stored seals are never replaced, so a key keys.ts doesn't list, or lists as not yet in use, must not seal anything.
    for (const keys of [[], [{ ...entry, from: new Date(Date.now() + 86_400_000).toISOString() }]]) {
      await assert.rejects(finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, { ...config, trust: { ...config.trust, keys } }));
      assert.equal(await e.bucket.get(managedEvidenceKey(e.id)), null, 'nothing stored');
      assert.equal(await e.status(), 'FINALIZING');
    }
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    assert.equal(await e.status(), 'COMPLETED');
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('verification fails when the signed PDF or the stored seal changes, and the delivery PDF says how it was sealed', async () => {
  const { tsa, config } = await sealing();
  const e = await finishedEnvelope();
  try {
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    const verified = await verifyManagedEvidence(e.db, e.bucket, 'tenant', e.id, config.trust);
    const delivery = await deliveryPdf(e.db, e.bucket, 'tenant', e.id, managedDelivery(e.db, e.bucket, 'tenant', e.id, config.trust));
    assert.equal(delivery.metadata.format, 'esign-delivery-v2');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loaded = await pdfjs.getDocument({ data: new Uint8Array(delivery.bytes), useSystemFonts: true }).promise;
    const pageText = (await (await loaded.getPage(loaded.numPages)).getTextContent()).items.map((i: any) => i.str ?? '').join(' ');
    assert.match(pageText, /Sealed by E-sign/);
    assert.match(pageText, /Certificate page 1 of 1/, 'two signers fit on one certificate page');
    assert.doesNotMatch(pageText, /LOCAL TEST ONLY/);
    const allText = (await Promise.all(Array.from({ length: loaded.numPages }, async (_, i) => (await (await loaded.getPage(i + 1)).getTextContent()).items.map((x: any) => x.str ?? '').join(' ')))).join(' ');
    assert.match(allText, /Events \(UTC\)/);
    assert.match(allText, /Confirmed the emailed code +Ana Partner/);
    assert.match(allText, /Signed +Marcus Seller/);
    assert.match(allText, /Sealed and completed +E-sign/);
    assert.ok(allText.includes(`Completed and sealed ${new Date(verified.seal.timestampTime).toISOString().slice(0, 19).replace('T', ' ')} UTC`));
    assert.ok(allText.includes(verified.seal.keyId), 'the seal key fingerprint');
    assert.match(allText, /Email +ana@partner\.test/, 'the sealed email');
    const finalKey = verified.signatures[verified.signatures.length - 1].object_key;
    const original = await (await e.bucket.get(finalKey))!.arrayBuffer();
    await e.bucket.put(finalKey, 'tampered');
    await assert.rejects(verifyManagedEvidence(e.db, e.bucket, 'tenant', e.id, config.trust));
    await e.bucket.put(finalKey, original);
    const seal = await (await e.bucket.get(managedEvidenceKey(e.id)))!.text();
    await e.bucket.put(managedEvidenceKey(e.id), seal.replace('"time":', '"time": '));
    await assert.rejects(verifyManagedEvidence(e.db, e.bucket, 'tenant', e.id, config.trust), /Evidence integrity failure/);
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('the seal covers the audit trail up to sealing; later events are reported apart, and an inserted event is detected', async () => {
  const { tsa, config } = await sealing();
  const e = await finishedEnvelope();
  try {
    const { auditTrail, recordAudit, AUDIT } = await import('../src/app/server/esign/audit.ts');
    const before = await auditTrail(e.db, e.id);
    assert.ok(before.length >= 10, 'two signers left their events');
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    const sealedContent = JSON.parse(JSON.parse(await (await e.bucket.get(managedEvidenceKey(e.id)))!.text()).manifest);
    assert.equal(sealedContent.format, 'esign-sealed-evidence-v2');
    assert.deepEqual(sealedContent.audit.map((a: { id: number }) => a.id), before.map(a => a.id));
    await recordAudit(e.db, { envelopeId: e.id, type: AUDIT.copySent, detail: { to: 'ana@partner.test' } });
    const verified = await verifyManagedEvidence(e.db, e.bucket, 'tenant', e.id, config.trust);
    assert.deepEqual(verified.audit.sealed.map(a => a.id), before.map(a => a.id));
    assert.deepEqual(verified.audit.afterSeal.map(a => a.type), [AUDIT.completed, AUDIT.copySent]);
    // An event slipped in among the sealed ones (ids are otherwise only ever increasing).
    await e.db.prepare("INSERT INTO audit_events (id,envelope_id,type,occurred_at) VALUES (0,?,'SIGNED',1)").bind(e.id).run();
    await assert.rejects(verifyManagedEvidence(e.db, e.bucket, 'tenant', e.id, config.trust), /Seal does not match/);
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('once completed, each signer is emailed one link to their copy: the signed PDF with its certificate, downloaded once', async () => {
  const { tsa, config } = await sealing();
  const e = await finishedEnvelope();
  try {
    const { sendSignedCopies, useCopyLink, COPY_LINK_TTL_MS, envelopesOwingCopies } = await import('../src/app/server/esign/signed-copies.ts');
    const { mailerFor } = await import('../src/app/server/esign/mail.ts');
    const { auditTrail, AUDIT } = await import('../src/app/server/esign/audit.ts');
    const mail = mailRelay();
    const mailer = mailerFor({ ESIGN_ENV: 'prod', ...mail.env }, 'tenant')!;
    await assert.rejects(sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN), /not completed/);
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    await assert.rejects(sendSignedCopies(e.db, 'other-tenant', e.id, mailer, ORIGIN), /not completed/, 'another organization\'s envelope');
    const now = Date.now();
    // Sent a month before it completed, it still owes its copies: due work retries them for a week from its seal's
    // timestamp too, not only from when it was sent.
    await e.db.prepare('UPDATE envelopes SET created_at=? WHERE id=?').bind(now - 30 * 24 * 60 * 60 * 1000, e.id).run();
    assert.deepEqual((await envelopesOwingCopies(e.db, now)).map((row) => row.id), [e.id]);
    // Past the tick's deadline (envelope-completion.ts sweepEnvelopes), no notice starts and none is reserved: the next
    // run sends them all.
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, now, undefined, now - 1), { sent: 0, skipped: 0 });
    assert.equal(mail.sent.length, 0);
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, now), { sent: 2, skipped: 0 });
    assert.deepEqual(mail.sent.map(r => r.body.to), ['ana@partner.test', 'marcus@seller.test']);
    assert.deepEqual(mail.sent.map(r => [r.url, r.headers.get('authorization'), r.headers.get('x-suger-organization-id')]), Array(2).fill([RELAY_URL, 'Bearer synthetic-app-token', 'tenant']));
    const tokens = mail.sent.map(r => /https:\/\/esign\.example\.test\/copy#token=([a-f0-9]{64})/.exec(r.body.text)?.[1]);
    assert.ok(tokens.every(Boolean), 'each notice carries a link to the copy page');
    assert.notEqual(tokens[0], tokens[1]);
    // Running again (process-due, a retry) sends nothing more.
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN), { sent: 0, skipped: 2 });
    assert.equal(mail.sent.length, 2);
    const copies = (await auditTrail(e.db, e.id)).filter(a => a.type === AUDIT.copySent);
    assert.deepEqual(copies.map(c => c.detail?.to), ['ana@partner.test', 'marcus@seller.test']);
    // Only the token's hash is kept; a link opens its signer's copy once, and not after 30 days.
    assert.equal((await e.db.prepare('SELECT COUNT(*) AS n FROM signed_copy_links WHERE token_hash IN (?,?)').bind(tokens[0], tokens[1]).first<{ n: number }>())!.n, 0);
    assert.equal(await useCopyLink(e.db, tokens[1]!, now + COPY_LINK_TTL_MS), null, 'expired');
    const tasks = (await e.db.prepare('SELECT id FROM tasks WHERE envelope_id=? ORDER BY routing_order').bind(e.id).all<{ id: string }>()).results;
    const opens = await Promise.all([useCopyLink(e.db, tokens[0]!, now + 1), useCopyLink(e.db, tokens[0]!, now + 1)]);
    assert.deepEqual(opens.filter(Boolean), [{ tenantId: 'tenant', envelopeId: e.id, taskId: tasks[0]!.id }], 'two opens at once download it once');
    assert.equal(await useCopyLink(e.db, tokens[0]!, now + 2), null, 'used');
    assert.equal(await useCopyLink(e.db, 'f'.repeat(64), now), null, 'unknown');
    // What the link downloads: the signed PDF with the certificate pages.
    const delivery = await deliveryPdf(e.db, e.bucket, 'tenant', e.id, managedDelivery(e.db, e.bucket, 'tenant', e.id, config.trust));
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({ data: Uint8Array.from(delivery.bytes), useSystemFonts: true }).promise;
    const lastPage = (await (await pdf.getPage(pdf.numPages)).getTextContent()).items.map((i: any) => i.str ?? '').join(' ');
    assert.match(lastPage, /Sealed by E-sign/, 'the copy carries the certificate pages');
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('a copy too large to attach, or one the relay refuses with it, goes as the link alone; a limit is tried again later', async () => {
  const { tsa, config } = await sealing();
  const e = await finishedEnvelope();
  try {
    const { sendSignedCopies, ATTACHMENT_MAX_BYTES } = await import('../src/app/server/esign/signed-copies.ts');
    const { mailerFor } = await import('../src/app/server/esign/mail.ts');
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    await e.db.prepare('UPDATE envelopes SET details_json=? WHERE id=?').bind(JSON.stringify({ documentName: 'Acme Reseller\r\nBcc: x@example.test' }), e.id).run();
    const reset = () => e.db.prepare('DELETE FROM copy_deliveries WHERE envelope_id=?').bind(e.id).run();
    const pdf = new Uint8Array([...new TextEncoder().encode('%PDF-1.7\n'), 0x25, 0x25]);
    let answers: number[] = [];
    const mail = mailRelay(() => answers.shift() ?? 202);
    const mailer = mailerFor({ ESIGN_ENV: 'prod', ...mail.env }, 'tenant')!;
    const attached = (i: number) => mail.sent[i]!.body.attachments?.length ?? 0;

    // Too large: the link alone, saying why; the subject names the document on one line.
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, Date.now(), async () => ({ filename: 'Big.pdf', bytes: new Uint8Array(ATTACHMENT_MAX_BYTES + 1) })), { sent: 2, skipped: 0 });
    assert.deepEqual(mail.sent.map((_, i) => attached(i)), [0, 0]);
    assert.equal(mail.sent[0]!.body.subject, 'Completed: Acme Reseller Bcc: x@example.test');
    assert.match(mail.sent[0]!.body.text, /too large to attach to this email, so download your copy/);
    assert.match(mail.sent[0]!.body.text, /\/copy#token=[a-f0-9]{64}/);

    // Refused with the attachment (400, or 502 send_failed): asked again at once for the link alone, and sent.
    for (const refused of [400, 502]) {
      await reset(); mail.sent.length = 0; answers = [refused, 202, refused, 202];
      assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, Date.now(), async () => ({ filename: 'Agreement.pdf', bytes: pdf })), { sent: 2, skipped: 0 }, String(refused));
      assert.deepEqual(mail.sent.map((_, i) => attached(i)), [1, 0, 1, 0], `${refused}: with it, then without`);
      assert.doesNotMatch(mail.sent[1]!.body.text, /attached|too large/);
    }

    // A limit (429) is not the attachment's fault: nothing more is sent now, and the next run attaches it again.
    await reset(); mail.sent.length = 0; answers = [429, 429];
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, Date.now(), async () => ({ filename: 'Agreement.pdf', bytes: pdf })), { sent: 0, skipped: 0 });
    assert.deepEqual(mail.sent.map((_, i) => attached(i)), [1, 1]);

    // A copy that can't be built: the link alone, built no more than once a run.
    await reset(); mail.sent.length = 0; let tries = 0;
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, Date.now(), async () => { tries++; throw new Error('storage unavailable'); }), { sent: 2, skipped: 0 });
    assert.equal(tries, 1);
    assert.deepEqual(mail.sent.map((_, i) => attached(i)), [0, 0]);
    assert.match(mail.sent[0]!.body.text, /^Hello .+,\n\nEveryone has signed "Acme Reseller Bcc: x@example\.test"\. Download your copy/);
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});

test('a notice the relay could not send (502 send_failed, 503, 429) is tried again later, never marked sent', async () => {
  const { tsa, config } = await sealing();
  const e = await finishedEnvelope();
  try {
    const { sendSignedCopies } = await import('../src/app/server/esign/signed-copies.ts');
    const { mailerFor } = await import('../src/app/server/esign/mail.ts');
    const { auditTrail, AUDIT } = await import('../src/app/server/esign/audit.ts');
    await finalizeManagedEvidence(e.db, e.bucket, 'tenant', e.id, config);
    const sentAt = async () => (await e.db.prepare('SELECT sent_at FROM copy_deliveries WHERE envelope_id=? ORDER BY task_id').bind(e.id).all<{ sent_at: number | null }>()).results.map(r => r.sent_at);
    let status = 502, now = Date.now();
    const mail = mailRelay(() => status);
    const mailer = mailerFor({ ESIGN_ENV: 'prod', ...mail.env }, 'tenant')!;
    for (const refused of [502, 503, 429]) {
      status = refused;
      assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, now), { sent: 0, skipped: 0 }, String(refused));
      assert.deepEqual(await sentAt(), [null, null]);
      // A reservation left by a failed attempt blocks another for a while, then is retried.
      assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, now + 1), { sent: 0, skipped: 2 });
      now += 16 * 60 * 1000;
    }
    assert.equal((await auditTrail(e.db, e.id)).filter(a => a.type === AUDIT.copySent).length, 0);
    status = 202;
    assert.deepEqual(await sendSignedCopies(e.db, 'tenant', e.id, mailer, ORIGIN, now), { sent: 2, skipped: 0 });
    assert.ok((await sentAt()).every(t => t === now));
    assert.equal((await auditTrail(e.db, e.id)).filter(a => a.type === AUDIT.copySent).length, 2);
  } finally { await e.mf.dispose(); await tsa.dispose(); }
});
