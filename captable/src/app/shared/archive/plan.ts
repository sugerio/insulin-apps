import { ARCHIVE_LIMITS, type ArchiveOp, type ArchiveRow, type ArchiveStep, type ArchiveValue } from "../api/archive.ts";
import { canonicalJson } from "../engine/canonical.ts";
import { compareText, compareValues } from "./digest.ts";
import { FOREIGN_KEYS } from "./foreign-keys.ts";
import { FORCED_COLUMNS, IMPORTED_TABLES } from "./tables.ts";

// The write plan (docs/architecture.md, The company archive): every row of the archive as an insert, in an order the
// schema's keys and triggers accept, cut into steps of one D1 batch each.
//
// - A referenced row goes first (the foreign keys, and the references triggers check: a signature request's envelope,
//   the confirmed payment-instruction proposal).
// - The ledger goes in command order: each command, then its transactions in seq order, then its dependencies, before
//   the next command, as `commands_claim_next_seq` and the chain triggers require.
// - Everything else goes by its own time, so it meets the rows that existed when it was written.
// - A few rows can't go in as they end up, because a trigger reads them at the moment another row goes in. They go in
//   one version earlier and change once those rows are in:
//   - a merged stakeholder, merged after the merge command (which needs its holdings, which need it);
//   - a frozen document, or one visible to holders, with its links: links go in while it is neither;
//   - a Form 3921 a correction superseded: the correction goes in while it is still `issued`.

export type ArchiveTables = Readonly<Record<string, readonly ArchiveRow[]>>;

/** The SQL statements an op takes on the server: an update checks that it changed one row. */
export function opStatements(op: ArchiveOp): number {
  return op.op === "insert" ? 1 : 2;
}
/** The statements a step spends on its own bookkeeping: the import's state, checked and moved. */
export const STEP_BOOKKEEPING_STATEMENTS = 3;
const STEP_BUDGET = ARCHIVE_LIMITS.statements - STEP_BOOKKEEPING_STATEMENTS;
const ENCODER = new TextEncoder();

export class ArchivePlanError extends Error {
  override name = "ArchivePlanError";
}

/** The values an op binds: its columns, and the key, the expected state and the company for an update. */
export function opBoundValues(op: ArchiveOp): number {
  return op.op === "insert"
    ? Object.keys(op.row).length + FORCED_COLUMNS.length
    : Object.keys(op.set).length + Object.keys(op.key).length + Object.keys(op.expect).length + 1;
}

interface Node {
  index: number;
  op: ArchiveOp;
  at: number;
  rank: number;
  tiebreak: string;
  waitsFor: number;
  next: number[];
}

const TIME_COLUMNS = [
  "created_at", "occurred_at", "recorded_at", "proposed_at", "first_seen_at", "first_visit_at", "started_at", "set_at",
  "marked_at", "sent_at", "updated_at",
];

function timeOf(row: ArchiveRow): number {
  for (const column of TIME_COLUMNS) {
    const value = row[column];
    if (typeof value === "number") return value;
  }
  return 0;
}

const keyText = (values: readonly ArchiveValue[]) => values.map((value) => (value === null ? "\u0000" : String(value))).join("\u0001");

function primaryKeyOf(table: string): readonly string[] {
  const entry = IMPORTED_TABLES.find((candidate) => candidate.name === table);
  if (!entry) throw new ArchivePlanError(`The archive has a table Cap Table doesn't restore: ${table}`);
  return entry.generatedKey ? [] : entry.sortKey;
}

function version(row: ArchiveRow, table: string): number {
  const value = row.version;
  if (typeof value !== "number") throw new ArchivePlanError(`A ${table} row has no version`);
  return value;
}

class Graph {
  readonly nodes: Node[] = [];
  /** Insert nodes by table, then by the values of a column list. */
  private readonly indexes = new Map<string, Map<string, number>>();

  add(op: ArchiveOp, at: number, rank: number, tiebreak: string): number {
    const index = this.nodes.length;
    this.nodes.push({ index, op, at, rank, tiebreak, waitsFor: 0, next: [] });
    return index;
  }

  edge(before: number | undefined, after: number): void {
    if (before === undefined || before === after) return;
    this.nodes[before]!.next.push(after);
    this.nodes[after]!.waitsFor++;
  }

  /** The insert node of the row of `table` whose `columns` hold `values`. */
  find(table: string, columns: readonly string[], values: readonly ArchiveValue[]): number | undefined {
    const name = `${table}\u0002${columns.join(",")}`;
    let index = this.indexes.get(name);
    if (!index) {
      index = new Map();
      for (const node of this.nodes) {
        if (node.op.op !== "insert" || node.op.table !== table) continue;
        index.set(keyText(columns.map((column) => (node.op as Extract<ArchiveOp, { op: "insert" }>).row[column] ?? null)), node.index);
      }
      this.indexes.set(name, index);
    }
    return index.get(keyText(values));
  }

  /** Kahn's order, the earliest ready node first: by time, then by table, then by key. */
  order(): ArchiveOp[] {
    const heap: Node[] = [];
    const before = (left: Node, right: Node) =>
      left.at !== right.at ? left.at < right.at : left.rank !== right.rank ? left.rank < right.rank : left.index < right.index;
    const push = (node: Node) => {
      heap.push(node);
      let child = heap.length - 1;
      while (child > 0) {
        const parent = (child - 1) >> 1;
        if (!before(heap[child]!, heap[parent]!)) break;
        [heap[child], heap[parent]] = [heap[parent]!, heap[child]!];
        child = parent;
      }
    };
    const pop = (): Node => {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let parent = 0;
        for (;;) {
          const left = parent * 2 + 1;
          const right = left + 1;
          let smallest = parent;
          if (left < heap.length && before(heap[left]!, heap[smallest]!)) smallest = left;
          if (right < heap.length && before(heap[right]!, heap[smallest]!)) smallest = right;
          if (smallest === parent) break;
          [heap[parent], heap[smallest]] = [heap[smallest]!, heap[parent]!];
          parent = smallest;
        }
      }
      return top;
    };
    for (const node of this.nodes) if (node.waitsFor === 0) push(node);
    const ordered: ArchiveOp[] = [];
    while (heap.length > 0) {
      const node = pop();
      ordered.push(node.op);
      for (const next of node.next) {
        const waiting = this.nodes[next]!;
        waiting.waitsFor--;
        if (waiting.waitsFor === 0) push(waiting);
      }
    }
    if (ordered.length !== this.nodes.length) {
      const stuck = this.nodes.find((node) => node.waitsFor > 0)!;
      throw new ArchivePlanError(`The archive's rows depend on each other in a circle, at ${stuck.op.table} ${stuck.tiebreak}`);
    }
    return ordered;
  }
}

const insertRow = (node: Node) => (node.op as Extract<ArchiveOp, { op: "insert" }>).row;

/** Sorts the archive's rows into an order the database accepts, then cuts it into steps. */
export function buildPlan(tables: ArchiveTables): ArchiveStep[] {
  return cutSteps(planOps(tables));
}

export function planOps(tables: ArchiveTables): ArchiveOp[] {
  const graph = new Graph();
  const known = new Set(IMPORTED_TABLES.map((table) => table.name));
  for (const name of Object.keys(tables)) {
    if (!known.has(name) && name !== "orgs" && name !== "ledger_heads") throw new ArchivePlanError(`The archive has a table Cap Table doesn't restore: ${name}`);
  }
  const inserts = new Map<string, number[]>();
  /** Staged rows' later change, by table and key. */
  const updates = new Map<string, number>();
  const rowsOf = (table: string) => tables[table] ?? [];
  const context: StageContext = { linkTimes: new Map(), corrections: new Map() };
  for (const name of ["document_links", "document_import_links"]) {
    for (const link of rowsOf(name)) {
      const document = String(link.document_id);
      context.linkTimes.set(document, [...(context.linkTimes.get(document) ?? []), Number(link.created_at)]);
    }
  }
  for (const record of rowsOf("tax_form_records")) {
    if (typeof record.corrects_id === "string") context.corrections.set(record.corrects_id, record);
  }

  // Every row as an insert, staged where a trigger needs it to be earlier first.
  IMPORTED_TABLES.forEach((table, rank) => {
    const key = primaryKeyOf(table.name);
    const nodes: number[] = [];
    for (const original of rowsOf(table.name)) {
      const tiebreak = keyText(key.map((column) => original[column] ?? null));
      const staged = stage(table.name, original, context);
      const row = staged?.insert ?? original;
      const node = graph.add({ op: "insert", table: table.name, row: withoutGenerated(table.generatedKey, row) }, timeOf(original), rank, tiebreak);
      nodes.push(node);
      if (staged) {
        const later = graph.add(
          { op: "update", table: table.name, key: pick(original, key), expect: staged.expect, set: staged.set },
          staged.at, rank, tiebreak,
        );
        graph.edge(node, later);
        updates.set(`${table.name}\u0002${tiebreak}`, later);
      }
    }
    inserts.set(table.name, nodes);
  });

  const updateOf = (table: string, values: readonly ArchiveValue[]) => updates.get(`${table}\u0002${keyText(values)}`);

  // The foreign keys: the referenced row goes first. A staged column's reference holds back only its later change.
  for (const [table, columns, refTable, refColumns] of FOREIGN_KEYS) {
    if (!known.has(table) || (!known.has(refTable) && refTable !== "users")) continue;
    for (const node of inserts.get(table) ?? []) {
      const row = insertRow(graph.nodes[node]!);
      const original = originalOf(graph, node, updateOf, table);
      const values = columns.map((column) => original[column] ?? null);
      if (values.some((value) => value === null)) continue;
      const referenced = graph.find(refTable, refColumns, values);
      if (referenced === undefined) {
        throw new ArchivePlanError(`A ${table} row names a ${refTable} row the archive doesn't hold (${columns.join(", ")})`);
      }
      const stagedAway = columns.some((column) => (row[column] ?? null) === null);
      const later = updateOf(table, primaryKeyOf(table).map((column) => original[column] ?? null));
      graph.edge(referenced, stagedAway && later !== undefined ? later : node);
    }
  }

  // References triggers check that no foreign key declares.
  for (const node of inserts.get("signature_requests") ?? []) {
    const envelope = insertRow(graph.nodes[node]!).esign_envelope_id;
    if (typeof envelope !== "string") continue;
    const referenced = graph.find("esign_envelopes", ["id"], [envelope]);
    if (referenced === undefined) throw new ArchivePlanError("A signature request names an envelope the archive doesn't hold");
    graph.edge(referenced, node);
  }
  for (const node of inserts.get("payment_instructions") ?? []) {
    for (const proposal of inserts.get("payment_instruction_proposals") ?? []) {
      if (insertRow(graph.nodes[proposal]!).status === "ACTIVE") graph.edge(proposal, node);
    }
  }

  // Staged rows change once what their trigger reads is in.
  for (const linkTable of ["document_links", "document_import_links"]) {
    for (const link of inserts.get(linkTable) ?? []) {
      const row = insertRow(graph.nodes[link]!);
      const later = updateOf("documents", [row.document_id ?? null]);
      if (later === undefined) continue;
      graph.edge(link, later);
      // A holder merged since counts as the one they merged into.
      const holder = holderOf(graph, row);
      const merge = holder === null ? undefined : updateOf("stakeholders", [holder]);
      if (merge !== undefined) graph.edge(merge, later);
    }
  }
  for (const node of inserts.get("tax_form_records") ?? []) {
    const corrects = insertRow(graph.nodes[node]!).corrects_id;
    // The correction goes in while the form it corrects is still issued.
    const superseded = typeof corrects === "string" ? updateOf("tax_form_records", [corrects]) : undefined;
    if (superseded !== undefined) graph.edge(node, superseded);
  }

  // The ledger, in command order.
  const commands = [...(inserts.get("commands") ?? [])].sort((left, right) => {
    const a = insertRow(graph.nodes[left]!);
    const b = insertRow(graph.nodes[right]!);
    return compareValues(a.first_seq, b.first_seq) || compareValues(a.created_at, b.created_at) || compareText(String(a.id), String(b.id));
  });
  const byCommand = (table: string) => {
    const grouped = new Map<string, number[]>();
    for (const node of inserts.get(table) ?? []) {
      const command = String(insertRow(graph.nodes[node]!).command_id);
      grouped.set(command, [...(grouped.get(command) ?? []), node]);
    }
    return grouped;
  };
  const transactions = byCommand("transactions");
  const dependencies = byCommand("command_dependencies");
  let previous: number[] = [];
  for (const command of commands) {
    for (const before of previous) graph.edge(before, command);
    const id = String(insertRow(graph.nodes[command]!).id);
    const ledger = [...(transactions.get(id) ?? [])].sort((left, right) => compareValues(insertRow(graph.nodes[left]!).seq, insertRow(graph.nodes[right]!).seq));
    let last = command;
    for (const transaction of ledger) {
      graph.edge(last, transaction);
      last = transaction;
    }
    previous = [last, ...(dependencies.get(id) ?? [])];
  }

  return graph.order();
}

function withoutGenerated(generatedKey: string | undefined, row: ArchiveRow): ArchiveRow {
  if (!generatedKey || !(generatedKey in row)) return row;
  const { [generatedKey]: _dropped, ...rest } = row;
  return rest;
}

function pick(row: ArchiveRow, columns: readonly string[]): ArchiveRow {
  return Object.fromEntries(columns.map((column) => [column, row[column] ?? null]));
}

/** The row as the archive holds it: the insert, with a staged row's later columns put back. */
function originalOf(
  graph: Graph, node: number, updateOf: (table: string, values: readonly ArchiveValue[]) => number | undefined, table: string,
): ArchiveRow {
  const row = insertRow(graph.nodes[node]!);
  const later = updateOf(table, primaryKeyOf(table).map((column) => row[column] ?? null));
  if (later === undefined) return row;
  return { ...row, ...(graph.nodes[later]!.op as Extract<ArchiveOp, { op: "update" }>).set };
}

/** The stakeholder a document link is about: directly, or through a security or an exercise request. */
function holderOf(graph: Graph, link: ArchiveRow): string | null {
  if (typeof link.stakeholder_id === "string") return link.stakeholder_id;
  for (const [column, table] of [["security_id", "securities"], ["exercise_request_id", "exercise_requests"]] as const) {
    const id = link[column];
    if (typeof id !== "string") continue;
    const node = graph.find(table, ["id"], [id]);
    const holder = node === undefined ? null : insertRow(graph.nodes[node]!).stakeholder_id;
    if (typeof holder === "string") return holder;
  }
  return null;
}

interface StageContext {
  /** When each document's links were made. */
  linkTimes: Map<string, number[]>;
  /** The correction of each Form 3921 that has one. */
  corrections: Map<string, ArchiveRow>;
}

interface Staged {
  insert: ArchiveRow;
  set: ArchiveRow;
  expect: ArchiveRow;
  at: number;
}

/** A row that goes in one version earlier, and the change that brings it to the archive's state. */
function stage(table: string, row: ArchiveRow, context: StageContext): Staged | null {
  const earlier = (columns: ArchiveRow, at: number): Staged => {
    const finalVersion = version(row, table);
    return {
      insert: { ...row, ...columns, version: finalVersion - 1 },
      set: { ...Object.fromEntries(Object.keys(columns).map((column) => [column, row[column] ?? null])), version: finalVersion },
      expect: { version: finalVersion - 1 },
      at,
    };
  };
  if (table === "stakeholders" && (row.merged_into_id ?? null) !== null) {
    return earlier({ merged_into_id: null, merged_at: null, merged_by_command_id: null }, typeof row.merged_at === "number" ? row.merged_at : timeOf(row));
  }
  if (table === "documents" && (row.frozen_at !== null || row.holder_visible === 1 || row.holder_published_at !== null)) {
    const linkTimes = context.linkTimes.get(String(row.id)) ?? [];
    if (linkTimes.length === 0) return null;
    return earlier(
      { holder_visible: 0, holder_published_at: null, holder_published_by: null, frozen_at: null, frozen_manifest_sha256: null },
      Math.max(typeof row.frozen_at === "number" ? row.frozen_at : 0, ...linkTimes),
    );
  }
  if (table === "tax_form_records" && row.status === "superseded") {
    const correction = context.corrections.get(String(row.id));
    return earlier({ status: "issued" }, correction ? timeOf(correction) : timeOf(row));
  }
  return null;
}

/** Cuts the ops into steps: each under D1's statement and size limits. */
export function cutSteps(ops: readonly ArchiveOp[]): ArchiveStep[] {
  const steps: ArchiveStep[] = [];
  let current: ArchiveOp[] = [];
  let statements = 0;
  let bytes = 0;
  const flush = () => {
    if (current.length === 0) return;
    steps.push({ n: steps.length + 1, ops: current });
    current = [];
    statements = 0;
    bytes = 0;
  };
  for (const op of ops) {
    const problem = opProblem(op);
    if (problem) throw new ArchivePlanError(problem);
    const size = ENCODER.encode(canonicalJson(op)).length + 1;
    if (statements + opStatements(op) > STEP_BUDGET || bytes + size > ARCHIVE_LIMITS.stepBytes - 64) flush();
    current.push(op);
    statements += opStatements(op);
    bytes += size;
  }
  flush();
  return steps;
}

/** Why one op can't go in any step: D1's limits, named. */
export function opProblem(op: ArchiveOp): string | null {
  if (opBoundValues(op) > ARCHIVE_LIMITS.boundValues) {
    return `A ${op.table} row binds more than ${ARCHIVE_LIMITS.boundValues} values, D1's limit for one statement`;
  }
  const values = op.op === "insert" ? Object.values(op.row) : [...Object.values(op.set), ...Object.values(op.key), ...Object.values(op.expect)];
  for (const value of values) {
    if (typeof value === "string" && ENCODER.encode(value).length > ARCHIVE_LIMITS.valueBytes) {
      return `A ${op.table} value is over ${ARCHIVE_LIMITS.valueBytes} bytes, D1's limit for one value`;
    }
  }
  if (ENCODER.encode(canonicalJson(op)).length > ARCHIVE_LIMITS.stepBytes - 64) {
    return `A ${op.table} row is over ${ARCHIVE_LIMITS.stepBytes / 1024} KiB, the limit for one step`;
  }
  return null;
}
