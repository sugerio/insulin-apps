import { insertAudit } from "../audit.ts";
import { log } from "../http.ts";
import { adminNotices } from "../notifications/admins.ts";
import { mailOrganization } from "../notifications/templates.ts";
import { orgLocalDate } from "../read/org.ts";
import { parseKeyRing } from "../seal.ts";
import { opensWith, resealTaxId, type TaxIdRow } from "./tax-ids.ts";

// Housekeeping for holders' tax ids (docs/architecture.md, Form 3921): each is deleted four years after the last tax
// year a form was issued with it, or the last marked year whose kept list ever named its holder, unless a draft needs
// it; values sealed under an older key are sealed again under the current one; and a company whose tax ids the key
// can't open hears once a company-local day.

/** Tax ids housekeeping deletes, and re-seals, per tick. */
export const TAX_IDS_PER_TICK = 200;

/** Whether a tax id's four years are over on `today`: after 31 December of the fourth year after its last tax year. */
export function taxIdExpired(lastTaxYear: number, today: string): boolean {
  return today > `${lastTaxYear + 4}-12-31`;
}

export async function clearExpiredTaxIds(db: D1Database, now: number, limit = TAX_IDS_PER_TICK): Promise<number> {
  const { results } = await db.prepare(
    `SELECT t.org_id, t.stakeholder_id, t.version, o.timezone,
       MAX(COALESCE((SELECT MAX(r.tax_year) FROM tax_form_records r
                     WHERE r.org_id = t.org_id AND r.stakeholder_id = t.stakeholder_id AND r.status <> 'draft'), 0),
           COALESCE((SELECT MAX(m.tax_year) FROM tax_year_marks m, json_each(m.named_holders) j
                     WHERE m.org_id = t.org_id AND j.value = t.stakeholder_id), 0)) AS last_year
     FROM stakeholder_tax_ids t JOIN orgs o ON o.id = t.org_id
     WHERE NOT EXISTS (SELECT 1 FROM tax_form_records d WHERE d.org_id = t.org_id AND d.stakeholder_id = t.stakeholder_id AND d.status = 'draft')
     ORDER BY t.org_id, t.stakeholder_id`,
  ).all<{ org_id: string; stakeholder_id: string; version: number; timezone: string; last_year: number }>();
  let cleared = 0;
  for (const row of results) {
    if (cleared >= limit) break;
    // A tax id no form was issued with, and no marked year named, has no clock.
    if (row.last_year === 0 || !taxIdExpired(row.last_year, orgLocalDate(row.timezone, now))) continue;
    try {
      await db.batch([
        db.prepare(
          `DELETE FROM stakeholder_tax_ids WHERE org_id = ? AND stakeholder_id = ? AND version = ?
             AND NOT EXISTS (SELECT 1 FROM tax_form_records d WHERE d.org_id = ? AND d.stakeholder_id = ? AND d.status = 'draft')`,
        ).bind(row.org_id, row.stakeholder_id, row.version, row.org_id, row.stakeholder_id),
        // Saved again, or a draft came, meanwhile: the batch fails and the tax id stays.
        db.prepare("INSERT INTO batch_assertions (ok) VALUES (changes() = 1)"),
        insertAudit(db, {
          occurredAt: now, orgId: row.org_id, actorKind: "system", action: "tax_id.cleared", targetType: "stakeholder",
          targetId: row.stakeholder_id, result: "success", details: { lastTaxYear: row.last_year },
        }),
      ]);
    } catch (error) {
      if (!String(error).includes("batch assertion")) throw error;
      continue;
    }
    cleared += 1;
  }
  if (cleared > 0) log("tax_ids_cleared", { count: cleared });
  return cleared;
}

/** Re-seals tax ids sealed under an older key of the ring, a slice per tick; one that doesn't open stays as it is. */
export async function resealTaxIds(db: D1Database, sealKey: string | undefined, limit = TAX_IDS_PER_TICK): Promise<number> {
  const parsed = await parseKeyRing(sealKey);
  if ("problem" in parsed) return 0;
  const ring = parsed.ring;
  const older = [...ring.keys.values()].filter((key) => key.version !== ring.current);
  if (older.length === 0) return 0;
  const { results } = await db.prepare(
    `SELECT * FROM stakeholder_tax_ids WHERE ${older.map(() => "(key_version = ? AND key_fingerprint = ?)").join(" OR ")}
     ORDER BY org_id, stakeholder_id LIMIT ?`,
  ).bind(...older.flatMap((key) => [key.version, key.fingerprint]), limit).all<TaxIdRow>();
  let resealed = 0;
  for (const row of results) resealed += await resealTaxId(db, ring, row);
  if (resealed > 0) log("tax_ids_resealed", { resealed, keyVersion: ring.current });
  return resealed;
}

/** A company with tax ids the ring can't open (their key gone, or a new key under their version) hears once a day. */
export async function alertUnreadableTaxIds(db: D1Database, sealKey: string | undefined, now: number): Promise<void> {
  const parsed = await parseKeyRing(sealKey);
  if ("problem" in parsed) return;
  const { results } = await db.prepare(
    `SELECT t.org_id, t.key_version, t.key_fingerprint, o.display_name, o.timezone
     FROM stakeholder_tax_ids t JOIN orgs o ON o.id = t.org_id WHERE o.status = 'active'`,
  ).all<{ org_id: string; key_version: number; key_fingerprint: string; display_name: string; timezone: string }>();
  const orgs = new Map<string, { display_name: string; timezone: string }>();
  for (const row of results) if (!opensWith(parsed.ring, row)) orgs.set(row.org_id, row);
  for (const [orgId, org] of orgs) {
    const date = orgLocalDate(org.timezone, now);
    log("tax_ids_unreadable", { orgId });
    const alert = await adminNotices(db, now, orgId, "ops.system_alert", {
      organization: mailOrganization(org.display_name), kind: "tax_ids_unreadable", date,
    }, `system-alert:tax_ids_unreadable:${date}`, { type: "org", id: orgId });
    if (alert.statements.length > 0) await db.batch(alert.statements);
  }
}
