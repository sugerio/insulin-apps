// The completion notice's subject and text (signed-copies.ts): what each signer reads when everyone has signed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionSubject, completionText } from '../src/app/server/esign/signed-copies.ts';

test('the subject names the document on one line, shortened when long', () => {
  assert.equal(completionSubject('Reseller Agreement'), 'Completed: Reseller Agreement');
  assert.equal(completionSubject('  Mutual\r\nNDA‮ v2  '), 'Completed: Mutual NDA v2', 'no line breaks or bidirectional overrides');
  assert.equal(completionSubject(undefined), 'Completed: your signed document');
  assert.equal(completionSubject(' \n '), 'Completed: your signed document');
  const long = completionSubject('Statement of Work '.repeat(20));
  assert.equal([...long].length, 'Completed: '.length + 150);
  assert.ok(long.endsWith('…'));
});

test('the text says what is attached, and keeps the link as a backup', () => {
  const link = 'https://esign.example.test/copy#token=' + 'a'.repeat(64);
  const attached = completionText('Ana Diaz', 'Reseller Agreement', link, 'env-1', { attached: { filename: 'Reseller Agreement - Signed 2026-12-15.pdf', bytes: new Uint8Array() } });
  assert.equal(attached, [
    'Hello Ana Diaz,', '',
    'Everyone has signed "Reseller Agreement". Your copy is attached (Reseller Agreement - Signed 2026-12-15.pdf): the signed document followed by its certificate of completion. Keep it for your records.', '',
    // A relay from before attachments (in the minutes a release deploys Esign before the gateway) accepts the message
    // and drops the file: the text still holds, and says where the copy is then.
    'If it isn\'t attached, or you can\'t open it, download the same copy from this link. It works once, within 30 days:', '', link, '', 'Envelope: env-1',
  ].join('\n'));
  assert.match(completionText('Ana Diaz', undefined, link, 'env-1', { tooLarge: true }), /^Hello Ana Diaz,\n\nEveryone has signed the document\. Your copy is too large to attach to this email, so download your copy, the signed document followed by its certificate of completion, from this link/);
  const linkOnly = completionText('Ana Diaz', 'NDA', link, 'env-1', null);
  assert.match(linkOnly, /Everyone has signed "NDA"\. Download your copy, the signed document followed by its certificate of completion, from this link and keep it for your records:\n\nhttps:/);
  assert.match(linkOnly, /The link works once, within 30 days\.\n\nEnvelope: env-1$/);
});
