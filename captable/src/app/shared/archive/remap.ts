import type { ArchiveRow } from "../api/archive.ts";
import { canonicalJson } from "../engine/canonical.ts";
import { chainHash, genesisHash, type ChainedRow } from "../engine/hashing.ts";
import { sha256Hex } from "../engine/sha256.ts";
import { compareText, compareValues } from "./digest.ts";
import { FOREIGN_KEYS } from "./foreign-keys.ts";
import { frozenManifestText, type ManifestDocument, type ManifestImportLinkRow, type ManifestLinkRow } from "./manifest.ts";
import type { ArchiveTables } from "./plan.ts";
import { ARCHIVE_TABLES } from "./tables.ts";

// A remap gives the company new ids (docs/architecture.md, The company archive), for a restore beside the company it
// came from, or a retry after an abandoned import. Every id of the company's own rows is rewritten wherever it
// appears, payloads and settings included; people's ids, Esign's and Pulley's stay. The new ids keep the old ones'
// order exactly, as the engine breaks ties by id. What the ids feed is computed again: payload hashes, the hash chain
// under the new genesis, frozen documents' manifests and scheduled terminations' request hashes. Each rewritten
// payload, mapped back, must hash to the archive's.

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Tables whose `id` isn't Cap Table's: Esign's editor sessions. */
const KEPT_IDS = new Set(["users", "esign_editor_sessions"]);

export class ArchiveRemapError extends Error {
  override name = "ArchiveRemapError";
}

export interface Remapped {
  tables: Record<string, ArchiveRow[]>;
  orgId: string;
  /** Old id to new, for the report. */
  ids: ReadonlyMap<string, string>;
}

/** New ids in the old ones' order: a time prefix for the attempt, then a counter, in a UUIDv7's shape. */
export function remapIds(oldIds: Iterable<string>, attemptAt: number): Map<string, string> {
  const sorted = [...new Set(oldIds)].sort(compareText);
  const time = Math.trunc(attemptAt).toString(16).padStart(12, "0").slice(-12);
  const map = new Map<string, string>();
  sorted.forEach((id, index) => {
    const counter = (index + 1).toString(16).padStart(18, "0");
    map.set(id, `${time.slice(0, 8)}-${time.slice(8, 12)}-7${counter.slice(0, 3)}-8${counter.slice(3, 6)}-${counter.slice(6)}`);
  });
  return map;
}

function rewrite(text: string, map: ReadonlyMap<string, string>): string {
  return text.replace(UUID, (id) => map.get(id) ?? id);
}

/** Every company id in the archive, and a check that each reference names one of them or a person. */
function companyIds(tables: ArchiveTables, orgId: string): Set<string> {
  const ids = new Set<string>([orgId]);
  for (const table of ARCHIVE_TABLES) {
    if (KEPT_IDS.has(table.name) || table.name === "orgs" || table.name === "ledger_heads") continue;
    for (const row of tables[table.name] ?? []) {
      const id = row.id;
      if (id === undefined || typeof id === "number" || id === null) continue;
      if (!UUID_ONLY.test(id)) throw new ArchiveRemapError(`A ${table.name} id isn't a UUID, so it can't be given a new one`);
      ids.add(id);
    }
  }
  for (const [table, columns, refTable] of FOREIGN_KEYS) {
    if (refTable === "users" || KEPT_IDS.has(refTable)) continue;
    for (const row of tables[table] ?? []) {
      for (const column of columns) {
        const value = row[column];
        if (column === "org_id" || typeof value !== "string") continue;
        if (!ids.has(value)) throw new ArchiveRemapError(`A ${table} row names a ${refTable} row the archive doesn't hold`);
      }
    }
  }
  return ids;
}

export function remapArchive(tables: ArchiveTables, orgId: string, attemptAt: number): Remapped {
  const ids = remapIds(companyIds(tables, orgId), attemptAt);
  const back = new Map([...ids].map(([from, to]) => [to, from]));
  const newOrgId = ids.get(orgId)!;
  const out: Record<string, ArchiveRow[]> = {};
  for (const [name, rows] of Object.entries(tables)) {
    out[name] = rows.map((row) => {
      if (name === "users") return { ...row };
      const copy: ArchiveRow = {};
      for (const [column, value] of Object.entries(row)) {
        // Esign's editor session ids are its own.
        copy[column] = typeof value === "string" && !(name === "esign_editor_sessions" && column === "id") ? rewrite(value, ids) : value;
      }
      return copy;
    });
  }

  // Payloads: canonical again (an id may be a key), with their hashes; each maps back to the archive's hash.
  const sourceTransactions = new Map((tables.transactions ?? []).map((row) => [String(row.id), row]));
  for (const row of out.transactions ?? []) {
    const payload = canonicalJson(JSON.parse(String(row.payload)));
    const original = sourceTransactions.get(back.get(String(row.id)) ?? "");
    if (!original || sha256Hex(canonicalJson(JSON.parse(rewrite(payload, back)))) !== original.payload_sha256) {
      throw new ArchiveRemapError("A transaction's payload doesn't map back to the archive's hash");
    }
    row.payload = payload;
    row.payload_sha256 = sha256Hex(payload);
  }
  // The chain, under the new company's genesis.
  let previous = genesisHash(newOrgId);
  const ledger = [...(out.transactions ?? [])].sort((left, right) => compareValues(left.seq, right.seq));
  for (const row of ledger) {
    row.prev_hash = previous;
    row.chain_hash = chainHash(previous, row as unknown as ChainedRow);
    previous = String(row.chain_hash);
  }
  for (const head of out.ledger_heads ?? []) {
    head.genesis_hash = genesisHash(newOrgId);
    head.head_hash = ledger.length > 0 ? previous : null;
  }
  // Scheduled terminations keep the SHA-256 of their canonical request.
  for (const row of out.scheduled_terminations ?? []) {
    if (typeof row.request !== "string") continue;
    row.request = canonicalJson(JSON.parse(row.request));
    row.request_sha256 = sha256Hex(row.request);
  }
  // Frozen documents: the manifest covers ids, so it is made again.
  const linksOf = (table: string, documentId: unknown) => (out[table] ?? []).filter((link) => link.document_id === documentId);
  for (const row of out.documents ?? []) {
    if (row.frozen_at === null || row.frozen_at === undefined) continue;
    row.frozen_manifest_sha256 = sha256Hex(frozenManifestText(
      row as unknown as ManifestDocument,
      linksOf("document_links", row.id) as unknown as ManifestLinkRow[],
      linksOf("document_import_links", row.id) as unknown as ManifestImportLinkRow[],
    ));
  }
  return { tables: out, orgId: newOrgId, ids };
}
