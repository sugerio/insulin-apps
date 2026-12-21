import { readdirSync } from "node:fs";
import { is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import * as schema from "../../src/app/db/schema.ts";
import { MIGRATIONS_FOLDER } from "../db/helpers.ts";
import { api, archive } from "../../src/app/shared/index.ts";

// The company archive's shared rules: which tables and columns it holds (checked against the schema), the digest's
// order, the write plan and the id remap.

const TABLES = Object.values(schema as Record<string, unknown>).filter((value): value is SQLiteTable => is(value, SQLiteTable)).map((table) => getTableConfig(table));
const ORG = "00000000-0000-4000-8000-000000000001";
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

describe("the archive's tables", () => {
  it("place every table of the schema: archived, or left out with a reason", () => {
    const placed = [...archive.ARCHIVE_TABLES.map((table) => table.name), ...Object.keys(archive.EXCLUDED_TABLES)];
    expect(placed.sort()).toEqual(TABLES.map((table) => table.name).sort());
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("order each table by its primary key, or by (org_id, org_seq) where the database assigns the key", () => {
    for (const table of archive.ARCHIVE_TABLES) {
      const config = TABLES.find((candidate) => candidate.name === table.name)!;
      const primaryKey = config.primaryKeys[0]?.columns.map((column) => column.name) ?? config.columns.filter((column) => column.primary).map((column) => column.name);
      if (table.generatedKey) {
        expect(primaryKey, table.name).toEqual([table.generatedKey]);
        expect(table.sortKey, table.name).toEqual(["org_id", "org_seq"]);
        // Unique, so a page ends between two rows (every insert must give its org_seq: migration 0004's triggers).
        const unique = [
          ...config.indexes.filter((index) => index.config.unique).map((index) => index.config.columns.map((column) => (column as { name: string }).name).join()),
          ...config.uniqueConstraints.map((constraint) => constraint.columns.map((column) => column.name).join()),
        ];
        expect(unique, table.name).toContain("org_id,org_seq");
      } else {
        expect(table.sortKey, table.name).toEqual(primaryKey);
      }
    }
  });

  it("list each archived table's columns with the schema's types", () => {
    for (const table of archive.ARCHIVE_TABLES) {
      const config = TABLES.find((candidate) => candidate.name === table.name)!;
      const columns = archive.archiveColumns(table.name)!;
      expect([...columns.keys()], table.name).toEqual(config.columns.map((column) => column.name));
      for (const column of config.columns) {
        const type = { text: "t", integer: "i", real: "r" }[column.getSQLType()];
        expect(type, `${table.name}.${column.name} is ${column.getSQLType()}`).toBeDefined();
        expect(columns.get(column.name), `${table.name}.${column.name}`).toBe(type);
      }
    }
    expect(archive.archiveColumns("stakeholder_tax_ids")).toBeUndefined();
  });

  it("list the schema's foreign keys between archived tables", () => {
    const archived = new Set(archive.ARCHIVE_TABLES.map((table) => table.name));
    const expected = TABLES.filter((table) => archived.has(table.name)).flatMap((table) => table.foreignKeys.map((foreignKey) => {
      const reference = foreignKey.reference();
      return [table.name, reference.columns.map((column) => column.name), getTableConfig(reference.foreignTable).name, reference.foreignColumns.map((column) => column.name)] as const;
    })).filter(([, , refTable]) => refTable !== "orgs" && refTable !== "transaction_types");
    const text = (keys: readonly archive.ForeignKey[]) => keys.map((key) => JSON.stringify(key)).sort();
    expect(text(archive.FOREIGN_KEYS)).toEqual(text(expected));
    // No archived row names a table the archive leaves out, whose rows a restore couldn't find.
    expect(expected.filter(([, , refTable]) => !archived.has(refTable))).toEqual([]);
  });

  it("record the newest migration", () => {
    const newest = readdirSync(MIGRATIONS_FOLDER).filter((name) => name.endsWith(".sql")).sort().at(-1)!;
    expect(`${archive.ARCHIVE_SCHEMA}.sql`).toBe(newest);
  });
});

describe("the archive's digests", () => {
  it("order text by code point, as SQLite's BINARY collation does, not by UTF-16 unit", () => {
    const words = ["b", "a", "Z", "é", "￿", "😀", "aa", ""];
    expect([...words].sort(archive.compareText)).toEqual(["", "Z", "a", "aa", "b", "é", "￿", "😀"]);
    // JavaScript's own order puts the emoji's surrogate pair before U+FFFF.
    expect([...words].sort()).not.toEqual([...words].sort(archive.compareText));
  });

  it("put NULL first and numbers before text, and chain the lines so a table's digest names its rows and their order", () => {
    expect([3, null, "a", 1].sort((left, right) => archive.compareValues(left, right))).toEqual([null, 1, 3, "a"]);
    const table = archive.archiveTable("audit_events")!;
    const rows = [
      { id: 7, org_id: ORG, org_seq: 2, action: "b", console_organization_id: "console-a" },
      { id: 3, org_id: ORG, org_seq: 1, action: "a", console_organization_id: "console-a" },
    ];
    const summary = archive.tableSummary(table, rows);
    expect(summary.rows).toBe(2);
    // The database's key and the platform organization are left out, so another database's copy digests the same.
    expect(archive.tableSummary(table, rows.map((row) => ({ ...row, id: row.id + 100, console_organization_id: "console-b" })))).toEqual(summary);
    let digest = archive.digestStart("audit_events");
    for (const line of ['{"action":"a","org_id":"' + ORG + '","org_seq":1}', '{"action":"b","org_id":"' + ORG + '","org_seq":2}']) digest = archive.digestNext(digest, line);
    expect(summary.sha256).toBe(digest);
    expect(archive.tableSummary(table, [{ ...rows[0]!, action: "c" }, rows[1]!]).sha256).not.toBe(summary.sha256);
    expect(archive.tableSummary(archive.archiveTable("expiry_runs")!, rows).sha256).not.toBe(summary.sha256);
  });
});

/** A small company: two holders (one merged into the other), a document linked to each and visible, a command. */
function company(): Record<string, api.ArchiveRow[]> {
  const holder = (n: number, at: number, merged: Partial<api.ArchiveRow> = {}) => ({
    id: id(n), org_id: ORG, display_name: `Holder ${n}`, merged_into_id: null, merged_at: null, merged_by_command_id: null, version: 1, created_at: at, ...merged,
  });
  return {
    users: [{ id: "user-1", email: "owner@example.test", display_name: "Owner Example", version: 1, created_at: 1, updated_at: 1, imported_at: null }],
    stakeholders: [holder(10, 100), holder(11, 200, { merged_into_id: id(10), merged_at: 900, merged_by_command_id: id(30), version: 2 })],
    commands: [{ id: id(30), org_id: ORG, first_seq: 1, last_seq: 1, created_at: 900, actor_user_id: "user-1" }],
    transactions: [{ id: id(40), org_id: ORG, command_id: id(30), seq: 1, stakeholder_id: id(11), created_at: 900 }],
    documents: [{ id: id(20), org_id: ORG, holder_visible: 1, holder_published_at: 500, holder_published_by: "user-1", frozen_at: null, frozen_manifest_sha256: null, version: 3, created_at: 300 }],
    document_links: [{ id: id(21), org_id: ORG, document_id: id(20), stakeholder_id: id(11), created_at: 400 }],
  };
}

describe("the write plan", () => {
  it("writes each row once as it ends up, after what it names, staging what a trigger reads at insert", () => {
    const ops = archive.planOps(company());
    const at = (predicate: (op: api.ArchiveOp) => boolean) => ops.findIndex(predicate);
    const insert = (table: string, key: string) => at((op) => op.op === "insert" && op.table === table && op.row.id === key);
    const update = (table: string, key: string) => at((op) => op.op === "update" && op.table === table && op.key.id === key);
    expect(ops.filter((op) => op.op === "insert")).toHaveLength(7);

    // The merged holder goes in unmerged, and is merged after the merge command and its transaction.
    const merged = ops[insert("stakeholders", id(11))] as Extract<api.ArchiveOp, { op: "insert" }>;
    expect(merged.row).toMatchObject({ merged_into_id: null, merged_by_command_id: null, version: 1 });
    expect(ops[update("stakeholders", id(11))]).toEqual({
      op: "update", table: "stakeholders", key: { id: id(11) }, expect: { version: 1 },
      set: { merged_into_id: id(10), merged_at: 900, merged_by_command_id: id(30), version: 2 },
    });
    expect(update("stakeholders", id(11))).toBeGreaterThan(insert("commands", id(30)));
    expect(update("stakeholders", id(11))).toBeGreaterThan(insert("stakeholders", id(10)));
    expect(insert("transactions", id(40))).toBeGreaterThan(insert("commands", id(30)));
    expect(insert("commands", id(30))).toBeGreaterThan(at((op) => op.op === "insert" && op.table === "users"));

    // The visible document goes in hidden, its link after it, and it is shown once linked and its holder merged.
    const document = ops[insert("documents", id(20))] as Extract<api.ArchiveOp, { op: "insert" }>;
    expect(document.row).toMatchObject({ holder_visible: 0, holder_published_at: null, version: 2 });
    expect(insert("document_links", id(21))).toBeGreaterThan(insert("documents", id(20)));
    expect(update("documents", id(20))).toBeGreaterThan(insert("document_links", id(21)));
    expect(update("documents", id(20))).toBeGreaterThan(update("stakeholders", id(11)));
  });

  it("refuses a row that names one the archive doesn't hold, a table it can't restore, and rows that wait on each other", () => {
    const tables = company();
    expect(() => archive.planOps({ ...tables, document_links: [{ ...tables.document_links![0]!, document_id: id(99) }] })).toThrow(archive.ArchivePlanError);
    expect(() => archive.planOps({ ...tables, stakeholder_tax_ids: [] })).toThrow("doesn't restore: stakeholder_tax_ids");
    const loop = { ...tables, stakeholders: [{ ...tables.stakeholders![0]!, merged_into_id: id(11) }, tables.stakeholders![1]!] };
    expect(() => archive.planOps({ ...loop, commands: [], transactions: [] })).toThrow(archive.ArchivePlanError);
  });

  it("cuts steps inside D1's limits, and names the limit a single row breaks", () => {
    const ops: api.ArchiveOp[] = Array.from({ length: 120 }, (_, n) => ({ op: "insert", table: "legends", row: { id: id(n), org_id: ORG, text: "x" } }));
    const steps = archive.cutSteps(ops);
    expect(steps.map((step) => step.n)).toEqual([1, 2, 3]);
    for (const step of steps) {
      expect(step.ops.reduce((sum, op) => sum + archive.opStatements(op), 0) + archive.STEP_BOOKKEEPING_STATEMENTS).toBeLessThanOrEqual(api.ARCHIVE_LIMITS.statements);
    }
    const big = { op: "insert", table: "legends", row: { id: id(1), org_id: ORG, text: "x".repeat(140_000) } } as const;
    expect(archive.cutSteps([big, big]).map((step) => step.ops.length)).toEqual([1, 1]);
    expect(() => archive.cutSteps([{ ...big, row: { ...big.row, text: "x".repeat(300_000) } }])).toThrow("the limit for one step");
    const wide = Object.fromEntries(Array.from({ length: 100 }, (_, n) => [`c${n}`, n]));
    expect(archive.opProblem({ op: "insert", table: "legends", row: wide })).toContain("more than 100 values");
  });
});

describe("the id remap", () => {
  it("gives new ids in the old ones' order, in a UUIDv7's shape that carries the attempt's time", () => {
    const old = [id(3), id(1), "ffffffff-0000-4000-8000-000000000000", id(2)];
    const map = archive.remapIds(old, Date.UTC(2026, 11, 1));
    const sorted = [...old].sort(archive.compareText);
    expect(sorted.map((value) => map.get(value)!)).toEqual([...map.values()].sort(archive.compareText));
    for (const value of map.values()) expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(archive.remapAttemptOf(map.get(id(1))!)).toBe(Date.UTC(2026, 11, 1));
  });

  it("rewrites ids wherever they appear, keeps people's, and refuses a reference to a row it doesn't hold", () => {
    const tables: Record<string, api.ArchiveRow[]> = { ...company(), orgs: [{ id: ORG, settings: JSON.stringify({ privacyNotice: { documentId: id(20) } }) }] };
    const { tables: out, orgId, ids } = archive.remapArchive({ ...tables, transactions: [] }, ORG, Date.UTC(2026, 11, 1));
    expect(orgId).toBe(ids.get(ORG));
    expect(out.stakeholders![1]).toMatchObject({ id: ids.get(id(11)), org_id: orgId, merged_into_id: ids.get(id(10)), merged_by_command_id: ids.get(id(30)) });
    expect(JSON.parse(String(out.orgs![0]!.settings))).toEqual({ privacyNotice: { documentId: ids.get(id(20)) } });
    expect(out.users).toEqual(tables.users);
    expect(out.commands![0]!.actor_user_id).toBe("user-1");
    expect(() => archive.remapArchive({ ...tables, transactions: [], document_links: [{ ...tables.document_links![0]!, document_id: id(99) }] }, ORG, 1))
      .toThrow(archive.ArchiveRemapError);
    expect(() => archive.remapArchive({ ...tables, transactions: [], legends: [{ id: "not-a-uuid", org_id: ORG }] }, ORG, 1)).toThrow("isn't a UUID");
  });
});
