import { api, archive } from "#shared";

// Which rows of each archived table are a company's (docs/architecture.md, The company archive): its own (`org_id`),
// its receipts (`idempotency_keys.scope`), and the people its rows name through a foreign key. The export reads them in
// pages, and an import's Finish reads them back the same way.

/** Every column that names a person, among the tables an archive holds. */
const PEOPLE_COLUMNS = archive.FOREIGN_KEYS
  .filter(([table, , refTable]) => refTable === "users" && archive.archiveTable(table) !== undefined)
  .map(([table, columns]) => [table, columns[0]!] as const);

/**
 * The condition that picks the people a company's rows name, over `?1`, the company: one subquery per column, never
 * one compound SELECT of them all, which D1's SQLite refuses beyond 5 terms.
 */
const PEOPLE_WHERE = PEOPLE_COLUMNS
  .map(([table, column]) => `id IN (SELECT ${column} FROM ${table} WHERE ${table === "orgs" ? "id" : "org_id"} = ?1 AND ${column} IS NOT NULL)`)
  .join(" OR ");

/** The condition that picks a company's rows of `table`, over `?1`. */
export function companyRowsWhere(table: string): string {
  if (table === "orgs") return "id = ?1";
  if (table === "users") return `(${PEOPLE_WHERE})`;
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

/** Each archived table's count of the company's rows, read in one batch (one snapshot), a statement per table. */
export async function companyCounts(db: D1Database, orgId: string): Promise<Record<string, number>> {
  const results = await db.batch<{ n: number }>(archive.ARCHIVE_TABLES.map((table) =>
    db.prepare(`SELECT COUNT(*) AS n FROM ${table.name} WHERE ${companyRowsWhere(table.name)}`).bind(orgId)));
  return Object.fromEntries(archive.ARCHIVE_TABLES.map((table, index) => [table.name, results[index]?.results[0]?.n ?? 0]));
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

/**
 * What people may do while a company is frozen that is audited but changes no record an archive holds: a refusal, a
 * download, a report or snapshot exported, a signing page opened, a one-time file link issued or used (an upload
 * through one is refused), and the Esign connection, which archives leave out.
 */
const UNARCHIVED_ACTIONS = [
  "access.denied", "document.download", "esign.signing_opened", "transfer.issued", "transfer.used", "transfer.refused",
  "esign.connection_saved", "esign.connection_tested",
];

/** Why records may have moved since `snapshot`: a ledger head, a table's count, or a person's audited change. */
export async function movedSince(db: D1Database, orgId: string, snapshot: api.ExportSnapshot): Promise<string | null> {
  const now = await exportSnapshot(db, orgId);
  if (now.ledger.seq !== snapshot.ledger.seq || now.ledger.headHash !== snapshot.ledger.headHash) return "the ledger";
  for (const [table, count] of Object.entries(snapshot.counts)) {
    if (!SYSTEM_TABLES.has(table) && now.counts[table] !== count) return table;
  }
  const changed = await db.prepare(
    `SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND org_seq > ? AND actor_kind = 'user'
       AND action NOT IN (SELECT value FROM json_each(?)) AND action NOT LIKE 'export.%'`,
  ).bind(orgId, snapshot.auditOrgSeq, JSON.stringify(UNARCHIVED_ACTIONS)).first<number>("n");
  return changed ? "an audited change" : null;
}
