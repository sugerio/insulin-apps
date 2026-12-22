import { api } from "#shared";
import { freezeFactsSql, freezeReason } from "../access/freeze.ts";
import type { ResolvedOrg } from "../access/resolve.ts";
import { log, notFound } from "../http.ts";
import { maskEmail, type ReadContext } from "./context.ts";
import { orgSettings, type OrgRow } from "./org.ts";

/** The company record: profile, settings, ledger head and freeze. The EIN is shown only with PII access. */
export function orgJson(row: OrgRow, head: { seq: number; head_hash: string | null } | null, fullAccess: boolean, now: number): api.Org {
  let address: api.Org["address"] = null;
  if (row.address !== null) {
    try {
      const parsed = api.addressSchema.safeParse(JSON.parse(row.address));
      address = parsed.success ? parsed.data : null;
    } catch {
      address = null;
    }
  }
  return api.orgSchema.parse({
    id: row.id,
    orgKey: row.org_key,
    slug: row.slug,
    status: row.status,
    legalName: row.legal_name,
    displayName: row.display_name,
    entityType: row.entity_type,
    jurisdiction: row.jurisdiction,
    incorporationDate: row.incorporation_date,
    timezone: row.timezone,
    currency: row.currency,
    importSource: row.import_source,
    fiscalYearEnd: row.fiscal_year_end,
    ein: row.ein === null ? null : fullAccess ? row.ein : `••-•••${row.ein.slice(-4)}`,
    address,
    shareUnit: row.share_unit,
    shareUnitFrozen: (head?.seq ?? 0) > 0,
    settings: orgSettings(row.settings),
    ledgerSeq: head?.seq ?? 0,
    ledgerHeadHash: head?.head_hash ?? null,
    frozen: freezeReason({ settings: row.settings, export_lease_until: row.export_lease_until ?? null, arrival_pending: row.arrival_pending ?? 0 }, now),
    version: row.version,
  });
}

export async function orgDetail(db: D1Database, orgId: string, fullAccess: boolean, now: number): Promise<api.Org> {
  const row = await db.prepare(
    `SELECT o.*, ${freezeFactsSql("o")},
       (SELECT source_system FROM import_runs r WHERE r.org_id = o.id AND r.status = 'committed'
        ORDER BY r.updated_at DESC LIMIT 1) AS import_source
     FROM orgs o WHERE o.id = ? AND o.status = 'active'`,
  ).bind(orgId).first<OrgRow>();
  if (!row) throw notFound("Organization not found");
  const head = await db.prepare("SELECT seq, head_hash FROM ledger_heads WHERE org_id = ?").bind(orgId).first<{ seq: number; head_hash: string | null }>();
  return orgJson(row, head, fullAccess, now);
}

/** `GET /api/orgs`: the caller's Insulin organization's active company, when they have access. */
export async function orgList(db: D1Database, orgAccess: ReadonlyMap<string, ResolvedOrg>, now: number): Promise<api.OrgList> {
  const ids = [...orgAccess.keys()];
  if (ids.length === 0) return { items: [] };
  const [orgs, heads] = await db.batch([
    db.prepare(
      `SELECT o.*, ${freezeFactsSql("o")},
         (SELECT source_system FROM import_runs r WHERE r.org_id = o.id AND r.status = 'committed'
          ORDER BY r.updated_at DESC LIMIT 1) AS import_source
       FROM orgs o WHERE o.status = 'active' AND o.id IN (SELECT value FROM json_each(?))
       ORDER BY o.display_name, o.id`,
    ).bind(JSON.stringify(ids)),
    db.prepare("SELECT h.org_id, h.seq, h.head_hash FROM ledger_heads h JOIN orgs o ON o.id = h.org_id WHERE o.status = 'active' AND h.org_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)),
  ]);
  const headOf = new Map(((heads?.results ?? []) as { org_id: string; seq: number; head_hash: string | null }[]).map((row) => [row.org_id, row]));
  return api.orgListSchema.parse({
    items: ((orgs?.results ?? []) as OrgRow[]).map((row) => orgJson(
      row,
      headOf.get(row.id) ?? null,
      orgAccess.get(row.id)?.access === 'admin_rw',
      now,
    )),
  });
}

export interface SignatoryRow {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  capabilities: string;
  active: number;
  pulley_id: string | null;
  version: number;
}

export const SIGNATORY_COLUMNS = "id, name, title, email, capabilities, active, pulley_id, version";

/** A signatory as the API answers it: its e-mail masked for a viewer without personal data. */
export function signatoryJson(row: SignatoryRow, pii: boolean): api.OrgSignatory {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    email: row.email === null || pii ? row.email : maskEmail(row.email),
    capabilities: capabilitiesOf(row),
    active: row.active === 1,
    importedFromPulley: row.pulley_id !== null,
    version: row.version,
  };
}

function capabilitiesOf(row: SignatoryRow): string[] {
  try {
    const value: unknown = JSON.parse(row.capabilities);
    // The column's CHECK keeps it a JSON array; anything that isn't a string in it is dropped, not guessed.
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    log("signatory_capabilities_unreadable", { id: row.id });
    return [];
  }
}

/** Company › Signatories: the officers who sign for the company, active first. */
export async function signatoryList(ctx: ReadContext): Promise<api.OrgSignatoryList> {
  const { results } = await ctx.db.prepare(
    `SELECT ${SIGNATORY_COLUMNS} FROM org_signatories WHERE org_id = ? ORDER BY active DESC, name, id`,
  ).bind(ctx.org.id).all<SignatoryRow>();
  return { items: results.map((row) => signatoryJson(row, ctx.viewer.pii)) };
}
