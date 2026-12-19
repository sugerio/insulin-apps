import { api } from "#shared";
import { orgSettings } from "../read/org.ts";

// The freeze (design: no user writes, no due work, no mail while a company is frozen). Today the only reason is an app
// admin's incident freeze, `settings.incident.readOnly`; an export lease and an imported company not yet released will
// freeze it the same way.

/** Why a company with these settings is frozen, or null. */
export function freezeReasonOf(settings: api.OrgSettings): api.FreezeReason | null {
  return settings.incident.readOnly ? "incident" : null;
}

/** Why the company is frozen now, or null (also for a company that doesn't exist). */
export async function companyFreeze(db: D1Database, orgId: string): Promise<api.FreezeReason | null> {
  const row = await db.prepare("SELECT settings FROM orgs WHERE id = ?").bind(orgId).first<{ settings: string }>();
  return row ? freezeReasonOf(orgSettings(row.settings)) : null;
}

/** A SQL condition true when the company `alias` names isn't frozen, for the tick's selections. */
export function notFrozenSql(alias: string): string {
  return `COALESCE(json_extract(${alias}.settings, '$.incident.readOnly'), 0) = 0`;
}
