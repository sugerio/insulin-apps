import { api, archive } from "#shared";

// Which rows of each archived table are a company's (docs/architecture.md, The company archive): its own (`org_id`),
// its receipts (`idempotency_keys.scope`), and the people its rows name through a foreign key. The export reads them in
// pages, and an import's Finish reads them back the same way.

/** Every column that names a person, among the tables an archive holds. */
const PEOPLE_COLUMNS = archive.FOREIGN_KEYS
  .filter(([table, , refTable]) => refTable === "users" && archive.archiveTable(table) !== undefined)
  .map(([table, columns]) => [table, columns[0]!] as const);

/** The ids of the people a company's rows name, as a subquery over `?1`, the company. */
const PEOPLE_SQL = PEOPLE_COLUMNS
  .map(([table, column]) => `SELECT ${column} FROM ${table} WHERE ${table === "orgs" ? "id" : "org_id"} = ?1 AND ${column} IS NOT NULL`)
  .join(" UNION ");

/** The condition that picks a company's rows of `table`, over `?1`. */
export function companyRowsWhere(table: string): string {
  if (table === "orgs") return "id = ?1";
  if (table === "users") return `id IN (${PEOPLE_SQL})`;
  if (table === "idempotency_keys") return "scope = ?1";
  return "org_id = ?1";
}

/** One page of a table's company rows after `after` (its sort key's values), and the key to continue from. */
export async function companyRowsPage(
  db: D1Database, orgId: string, table: archive.ArchiveTable, after: readonly (string | number)[] | null, limit: number = api.ARCHIVE_LIMITS.pageRows,
): Promise<{ rows: api.ArchiveRow[]; next: (string | number)[] | null }> {
  const key = table.sortKey;
  const tuple = `(${key.join(", ")})`;
  const placeholders = `(${key.map((_, index) => `?${index + 2}`).join(", ")})`;
  const { results } = await db.prepare(
    `SELECT * FROM ${table.name} WHERE ${companyRowsWhere(table.name)}${after ? ` AND ${tuple} > ${placeholders}` : ""}
     ORDER BY ${key.join(", ")} LIMIT ${limit + 1}`,
  ).bind(orgId, ...(after ?? [])).all<api.ArchiveRow>();
  const rows = results.slice(0, limit);
  const last = rows.at(-1);
  const next = results.length > limit && last ? key.map((column) => last[column] as string | number) : null;
  return { rows, next };
}

/** Each archived table's count of the company's rows. */
export async function companyCounts(db: D1Database, orgId: string): Promise<Record<string, number>> {
  const { results } = await db.prepare(
    archive.ARCHIVE_TABLES
      .map((table) => `SELECT '${table.name}' AS name, COUNT(*) AS n FROM ${table.name} WHERE ${companyRowsWhere(table.name)}`)
      .join(" UNION ALL "),
  ).bind(orgId).all<{ name: string; n: number }>();
  return Object.fromEntries(results.map((row) => [row.name, row.n]));
}

/** What an export reads at its start: the ledger head, the highest audit sequence and each table's count. */
export async function exportSnapshot(db: D1Database, orgId: string): Promise<api.ExportSnapshot> {
  const head = await db.prepare(
    `SELECT h.seq, h.head_hash, (SELECT COALESCE(MAX(org_seq), 0) FROM audit_events WHERE org_id = ?1) AS audit_seq
     FROM ledger_heads h WHERE h.org_id = ?1`,
  ).bind(orgId).first<{ seq: number; head_hash: string | null; audit_seq: number }>();
  return {
    ledger: { seq: head?.seq ?? 0, headHash: head?.head_hash ?? null },
    auditOrgSeq: head?.audit_seq ?? 0,
    counts: await companyCounts(db, orgId),
  };
}

/**
 * Tables that may change while a company is frozen, by the app itself: who was seen and visited, the alerts queued, the
 * audit log (refusals and member events), and the people rows behind them. An export's end doesn't compare them.
 */
export const SYSTEM_TABLES = new Set(["audit_events", "seen_members", "portal_visits", "notifications", "notification_attempts", "users"]);

/** Why records may have moved since `snapshot`: a ledger head, a table's count, or a person's audited change. */
export async function movedSince(db: D1Database, orgId: string, snapshot: api.ExportSnapshot): Promise<string | null> {
  const now = await exportSnapshot(db, orgId);
  if (now.ledger.seq !== snapshot.ledger.seq || now.ledger.headHash !== snapshot.ledger.headHash) return "the ledger";
  for (const [table, count] of Object.entries(snapshot.counts)) {
    if (!SYSTEM_TABLES.has(table) && now.counts[table] !== count) return table;
  }
  const changed = await db.prepare(
    `SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND org_seq > ? AND actor_kind = 'user' AND action <> 'access.denied'`,
  ).bind(orgId, snapshot.auditOrgSeq).first<number>("n");
  return changed ? "an audited change" : null;
}
