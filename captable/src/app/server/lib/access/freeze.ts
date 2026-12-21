import { api } from "#shared";
import { orgSettings } from "../read/org.ts";

// The freeze (design: no user writes, no due work, no mail while a company is frozen), for one of three reasons: an
// app admin's incident freeze (`settings.incident.readOnly`), a live export lease, or an import that arrived and isn't
// released yet (docs/architecture.md, The company archive).

/** What decides the freeze, as `FREEZE_FACTS_SQL` selects it beside a company row. */
export interface FreezeFacts {
  settings: string;
  export_lease_until: number | null;
  arrival_pending: number;
}

/** The columns `FreezeFacts` reads, for a SELECT over `orgs` as `alias`. */
export function freezeFactsSql(alias: string): string {
  return `(SELECT l.expires_at FROM export_leases l WHERE l.org_id = ${alias}.id) AS export_lease_until,
    EXISTS (SELECT 1 FROM archive_imports a WHERE a.org_id = ${alias}.id AND a.status = 'arrived') AS arrival_pending`;
}

/** Why a company is frozen now, or null. A live export lease names itself first, as it ends soonest. */
export function freezeReason(facts: FreezeFacts, now: number): api.FreezeReason | null {
  if (facts.export_lease_until !== null && facts.export_lease_until > now) return "export";
  if (facts.arrival_pending) return "arrival";
  return orgSettings(facts.settings).incident.readOnly ? "incident" : null;
}

/** Why the company is frozen now, or null (also for a company that doesn't exist). */
export async function companyFreeze(db: D1Database, orgId: string, now: number): Promise<api.FreezeReason | null> {
  const row = await db.prepare(`SELECT o.settings, ${freezeFactsSql("o")} FROM orgs o WHERE o.id = ?`).bind(orgId).first<FreezeFacts>();
  return row ? freezeReason(row, now) : null;
}

/** A SQL condition true when the company `alias` names isn't frozen at `now`, a SQL expression (a number or a parameter). */
export function notFrozenSql(alias: string, now: string): string {
  return `COALESCE(json_extract(${alias}.settings, '$.incident.readOnly'), 0) = 0
    AND NOT EXISTS (SELECT 1 FROM export_leases l WHERE l.org_id = ${alias}.id AND l.expires_at > ${now})
    AND NOT EXISTS (SELECT 1 FROM archive_imports a WHERE a.org_id = ${alias}.id AND a.status = 'arrived')`;
}
