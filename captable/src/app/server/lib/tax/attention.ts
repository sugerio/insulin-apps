import type { engine } from "#shared";
import { parseKeyRing } from "../seal.ts";
import type { OrgRow } from "../read/org.ts";
import { chainViews, freshForms, keptList, loadYear, needsCorrection, taxInputs } from "./forms.ts";
import { opensWith } from "./tax-ids.ts";

// The dashboard's Form 3921 lines (docs/architecture.md, Form 3921): issued forms that need a correction (the exercise
// was reversed or changed, or IRIS found errors), years handled outside Cap Table whose ledger list changed since it was
// kept, and tax ids the credential key can't open, which are never read as empty.

export interface TaxAttention {
  /** Issued forms needing a correction, and the earliest tax year among them. */
  corrections: { count: number; taxYear: number | null };
  /** Marked years whose list differs from the kept one. */
  changedYears: number[];
  unreadableTaxIds: number;
}

export async function taxAttention(db: D1Database, org: OrgRow, state: engine.LedgerState, sealKey: string | undefined): Promise<TaxAttention> {
  const { results: years } = await db.prepare(
    `SELECT DISTINCT tax_year FROM tax_form_records WHERE org_id = ?1 AND status <> 'draft'
     UNION SELECT tax_year FROM tax_year_marks WHERE org_id = ?1 ORDER BY tax_year`,
  ).bind(org.id).all<{ tax_year: number }>();
  const attention: TaxAttention = { corrections: { count: 0, taxYear: null }, changedYears: [], unreadableTaxIds: 0 };
  if (years.length > 0) {
    const inputs = await taxInputs(db, org);
    for (const { tax_year: taxYear } of years) {
      const data = await loadYear(db, org.id, taxYear);
      const fresh = freshForms(state, taxYear, inputs);
      if (data.mark) {
        if (JSON.stringify(keptList(fresh)) !== data.mark.kept) attention.changedYears.push(taxYear);
        continue;
      }
      const byKey = new Map(fresh.map((form) => [form.key, form]));
      const count = chainViews(data).filter((view) => needsCorrection(view, byKey.get(view.key)) !== null).length;
      if (count > 0) {
        attention.corrections.count += count;
        attention.corrections.taxYear ??= taxYear;
      }
    }
  }
  const parsed = await parseKeyRing(sealKey);
  const { results: sealed } = await db.prepare("SELECT key_version, key_fingerprint FROM stakeholder_tax_ids WHERE org_id = ?")
    .bind(org.id).all<{ key_version: number; key_fingerprint: string }>();
  // Without a usable ring nothing opens; the ring's own line and alert say why.
  if ("ring" in parsed) attention.unreadableTaxIds = sealed.filter((row) => !opensWith(parsed.ring, row)).length;
  return attention;
}
