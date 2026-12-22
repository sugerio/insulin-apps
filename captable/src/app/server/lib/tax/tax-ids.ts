import { api } from "#shared";
import { ApiError } from "../http.ts";
import { bytesToHex, utf8 } from "../encoding.ts";
import { keyRingOf, open, seal, SealError, type KeyRing } from "../seal.ts";

// Holders' tax ids (SSN or ITIN), for Form 3921: one current row per stakeholder in `stakeholder_tax_ids`, sealed under
// CAPTABLE_SEAL_KEY's newest key with the company and the stakeholder as associated data, so a value moved to another
// row doesn't open. Only the last four digits are ever read back; the whole number leaves the app only in the IRIS
// export. A change is audited without the value.

export interface TaxIdRow {
  org_id: string;
  stakeholder_id: string;
  kind: api.TaxIdKind;
  ciphertext: string;
  key_version: number;
  key_fingerprint: string;
  last4: string;
  source: "admin" | "csv" | "holder";
  set_by: string | null;
  set_at: number;
  /** When a number on file was last replaced by another; null since the first entry. */
  replaced_at: number | null;
  version: number;
}

/** The associated data: a value opens only for its own company and stakeholder. */
const subject = (orgId: string, stakeholderId: string) => `${orgId}:${stakeholderId}`;

/** The key ring, or 503 when the deploy has none or a broken one: a tax id is never stored unsealed. */
export async function taxIdRing(sealKey: string | undefined): Promise<KeyRing> {
  try {
    return await keyRingOf(sealKey);
  } catch (error) {
    if (error instanceof SealError) throw new ApiError("unavailable", "Tax ids can't be saved: the app's credential key isn't set up");
    throw error;
  }
}

/**
 * What an idempotency receipt keeps of a tax id: an HMAC under the ring's current key, never a plain digest, since nine
 * digits are quick to guess from one.
 */
export async function tinRequestDigest(ring: KeyRing, orgId: string, tin: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", ring.keys.get(ring.current)!.bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(`tax-id-request:${orgId}:${api.normalizedTin(tin)}`))));
}

/** The statement that saves a stakeholder's tax id, replacing any earlier one. */
export async function taxIdStatement(
  db: D1Database, ring: KeyRing, input: { orgId: string; stakeholderId: string; kind: api.TaxIdKind; tin: string; source: TaxIdRow["source"]; userId: string | null; now: number },
): Promise<D1PreparedStatement> {
  const digits = api.normalizedTin(input.tin);
  const sealed = await seal(ring, "tax-id", subject(input.orgId, input.stakeholderId), digits);
  // Only another number replacing one on file is a change, which is how an issued form knows its tax id changed
  // (forms.ts, tinChangedSince): the last four digits alone miss a correction to the others. The same number entered
  // again keeps its times. A first entry, also after housekeeping cleared one or a restore left it out, replaced none;
  // nor did one entered over a value the key no longer opens, which is as unknown as a missing one.
  const current = await db.prepare("SELECT * FROM stakeholder_tax_ids WHERE org_id = ? AND stakeholder_id = ?")
    .bind(input.orgId, input.stakeholderId).first<TaxIdRow>();
  const opened = current === null ? null : await openTaxId(ring, current).catch(() => null);
  const same = opened !== null && current!.kind === input.kind && opened === digits;
  const replacedAt = current === null ? null : opened === null || same ? current.replaced_at : input.now;
  return db.prepare(
    `INSERT INTO stakeholder_tax_ids (org_id, stakeholder_id, kind, ciphertext, key_version, key_fingerprint, last4, source, set_by, set_at, replaced_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT (org_id, stakeholder_id) DO UPDATE SET kind = excluded.kind, ciphertext = excluded.ciphertext,
       key_version = excluded.key_version, key_fingerprint = excluded.key_fingerprint, last4 = excluded.last4,
       source = excluded.source, set_by = excluded.set_by, set_at = excluded.set_at, replaced_at = excluded.replaced_at,
       version = stakeholder_tax_ids.version + 1`,
  ).bind(input.orgId, input.stakeholderId, input.kind, sealed.ciphertext, sealed.keyVersion, sealed.keyFingerprint, digits.slice(5),
    input.source, input.userId, same ? current!.set_at : input.now, replacedAt);
}

/** A row as reads show it: the kind and the last four digits. */
export function taxIdJson(row: Pick<TaxIdRow, "kind" | "last4" | "source" | "set_at">): api.TaxId {
  return { kind: row.kind, last4: row.last4, source: row.source, setAt: row.set_at };
}

/** The whole number, for the IRIS export only. Throws when the value doesn't open: it is never read as empty. */
export async function openTaxId(ring: KeyRing, row: TaxIdRow): Promise<string> {
  return open(ring, "tax-id", subject(row.org_id, row.stakeholder_id), {
    ciphertext: row.ciphertext, keyVersion: row.key_version, keyFingerprint: row.key_fingerprint,
  });
}

/** Whether the ring can open a row: its version is in the ring, under the key it was sealed with. */
export function opensWith(ring: KeyRing, row: Pick<TaxIdRow, "key_version" | "key_fingerprint">): boolean {
  return ring.keys.get(row.key_version)?.fingerprint === row.key_fingerprint;
}

/** Re-seals a row under the ring's current key, if it opens; the write applies only while the row is unchanged. */
export async function resealTaxId(db: D1Database, ring: KeyRing, row: TaxIdRow): Promise<number> {
  let digits: string;
  try {
    digits = await openTaxId(ring, row);
  } catch {
    return 0;
  }
  const sealed = await seal(ring, "tax-id", subject(row.org_id, row.stakeholder_id), digits);
  const written = await db.prepare(
    `UPDATE stakeholder_tax_ids SET ciphertext = ?, key_version = ?, key_fingerprint = ?, version = version + 1
     WHERE org_id = ? AND stakeholder_id = ? AND ciphertext = ? AND version = ?`,
  ).bind(sealed.ciphertext, sealed.keyVersion, sealed.keyFingerprint, row.org_id, row.stakeholder_id, row.ciphertext, row.version).run();
  return written.meta.changes;
}
