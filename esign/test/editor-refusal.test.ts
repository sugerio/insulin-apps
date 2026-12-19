// A save the server refused (a 422, or a 409 source_changed) saved nothing (ui/EditorPage.ts): the editor says why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refusal, refusedSave } from '../src/app/ui/EditorPage.ts';

test('a refused save says why, and is marked as refused (not uncertain)', () => {
  assert.equal(refusal({ error: 'invalid_signing_fields', message: 'Role seller: missing Signature field' }).message, 'Role seller: add a Signature field.');
  assert.equal(refusal({ error: 'invalid_signing_fields', message: 'Role seller: no required Signature field' }).message, 'Role seller: make at least one Signature field required.');
  assert.equal(refusal({ error: 'invalid_signing_fields', message: 'At most 20 fields' }).message, 'At most 20 fields.');
  assert.match(refusal({ error: 'invalid_pdf_or_fields' }).message, /overlap/);
  assert.match(refusal({ error: 'invalid_roles' }).message, /open it again/);
  // The draft's document was replaced while this editor was open: nothing saved, and it says to open the editor again.
  assert.equal(refusal({ error: 'source_changed' }).message, 'The document was replaced since the editor opened: open the editor again to place the fields on it.');
  assert.match(refusal({}).message, /weren't accepted/);
  // A PDF chosen in the editor that Esign can't prepare for signing: why, and what to do.
  assert.match(refusal({ error: 'invalid_pdf_or_fields', reason: 'pdf_encrypted' }).message, /password-protected or encrypted/);
  assert.match(refusal({ error: 'invalid_pdf_or_fields', reason: 'pdf_page_size', page: 4 }).message, /^Page 4 is empty or larger than 200 inches/);
  assert.match(refusal({ error: 'invalid_pdf_or_fields', reason: 'something_new' }).message, /overlap/, 'an unknown reason falls back on the error');
  assert.equal(refusal({}).refused, true);
});

test('which failed saves are refusals the editor explains: a 422, but not a draft where none is allowed; a replaced document', () => {
  assert.equal(refusedSave(422, { error: 'invalid_pdf_or_fields' }), true);
  assert.equal(refusedSave(422, { error: 'draft_not_allowed' }), false);
  assert.equal(refusedSave(409, { error: 'source_changed' }), true, 'the draft\'s document was replaced: open the editor again');
  assert.equal(refusedSave(409, { error: 'not_draft' }), false, 'any other conflict leaves the result to be checked');
  assert.equal(refusedSave(500, {}), false);
});

test('a refused placement says which fields, as the editor labels them, and on which page; and carries their ids', () => {
  const rect = { x: .1, y: .1, width: .2, height: .1 };
  const fields = [
    { id: 'sig', type: 'Signature', role: 'Partner', page: 2, required: true, rect },
    { id: 'date', type: 'Date signed', role: 'Seller', page: 2, required: true, rect },
    { id: 'name', type: 'Prefill', role: '', page: 1, required: false, rect, name: 'partner.legalName', label: 'Partner legal name' },
    { id: 'printed', type: 'Text', role: 'Partner', page: 3, required: true, rect, label: 'Printed name' },
  ];
  const overlap = refusal({ error: 'invalid_pdf_or_fields', reason: 'fields_overlap', fields: ['sig', 'date'] }, fields);
  assert.equal(overlap.message, 'Partner — Signature and Seller — Date signed overlap on page 2 (outlined in red): move them apart, or make one smaller, and save again.');
  assert.deepEqual(overlap.fields, ['sig', 'date']);
  const offPage = refusal({ error: 'invalid_pdf_or_fields', reason: 'field_off_page', fields: ['name'] }, fields);
  assert.equal(offPage.message, 'Partner legal name (pre-filled) doesn\'t fit on page 1: move it onto the page and save again.');
  assert.deepEqual(offPage.fields, ['name']);
  // A signature is drawn inside its box now: a field beside it is never refused, and the old reason has no words of its own.
  assert.doesNotMatch(refusal({ error: 'invalid_pdf_or_fields', reason: 'signature_runs_into_field', fields: ['sig', 'date'] }, fields).message, /to the right of/);
  const short = refusal({ error: 'invalid_pdf_or_fields', reason: 'signature_too_short', fields: ['sig'] }, fields);
  assert.equal(short.message, 'Partner — Signature on page 2 is too short for a signature: make it at least 30 points high and save again.');
  assert.deepEqual(short.fields, ['sig']);
  // A box too small for what is drawn in it, named with a Text field's label.
  const small = refusal({ error: 'invalid_pdf_or_fields', reason: 'field_too_small', fields: ['printed'] }, fields);
  assert.equal(small.message, 'Partner — Text: Printed name on page 3 is too small for what is drawn in it: make it larger and save again.');
  assert.deepEqual(small.fields, ['printed']);
  // Ids the editor doesn't have, or none: the general words, and no field to show.
  const unknown = refusal({ error: 'invalid_pdf_or_fields', reason: 'fields_overlap', fields: ['gone', 'date'] }, fields);
  assert.match(unknown.message, /^Some fields overlap/);
  assert.deepEqual(unknown.fields, []);
  assert.deepEqual(refusal({ error: 'invalid_pdf_or_fields' }).fields, []);
});
