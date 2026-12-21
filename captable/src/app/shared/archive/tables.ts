// The company archive's tables (docs/architecture.md, The company archive): which tables an export holds, how each
// one's rows are ordered for the digests, and which tables stay out. The server and the browser both read this list;
// a test checks it against the schema, so a new table must be placed here.

export interface ArchiveTable {
  name: string;
  /** The columns that order its rows: the primary key, or (org_id, org_seq) where the database assigns the key. */
  sortKey: readonly string[];
  /** An integer key the database assigns. The archive leaves it out: every database gives its own, and `org_seq` keeps the order. */
  generatedKey?: string;
  /** How the export finds the company's rows, when the table has no `org_id`. */
  scope?: "users" | "receipts";
}

/**
 * The tables an archive holds, in the order a restore tries them when nothing else orders two rows. `orgs` and
 * `ledger_heads` are kept for the record: an import creates the company itself, and the ledger's triggers move its head.
 */
export const ARCHIVE_TABLES: readonly ArchiveTable[] = [
  { name: "orgs", sortKey: ["id"] },
  { name: "ledger_heads", sortKey: ["org_id"] },
  { name: "users", sortKey: ["id"], scope: "users" },
  { name: "idempotency_keys", sortKey: ["id"], scope: "receipts" },
  { name: "stock_classes", sortKey: ["id"] },
  { name: "stock_plans", sortKey: ["id"] },
  { name: "vesting_terms", sortKey: ["id"] },
  { name: "legends", sortKey: ["id"] },
  { name: "org_signatories", sortKey: ["id"] },
  { name: "document_collections", sortKey: ["id"] },
  { name: "documents", sortKey: ["id"] },
  { name: "stakeholders", sortKey: ["id"] },
  { name: "stakeholder_emails", sortKey: ["id"] },
  { name: "admin_stakeholder_links", sortKey: ["id"] },
  { name: "valuations", sortKey: ["id"] },
  { name: "valuation_prices", sortKey: ["valuation_id", "stock_class_id"] },
  { name: "valuation_events", sortKey: ["id"] },
  { name: "commands", sortKey: ["id"] },
  { name: "securities", sortKey: ["id"] },
  { name: "transactions", sortKey: ["id"] },
  { name: "command_dependencies", sortKey: ["command_id", "depends_on_command_id"] },
  { name: "stakeholder_merge_link_moves", sortKey: ["command_id", "kind", "row_id"] },
  { name: "exercise_requests", sortKey: ["id"] },
  { name: "scheduled_terminations", sortKey: ["id"] },
  { name: "certificates", sortKey: ["id"] },
  { name: "election_83b_records", sortKey: ["id"] },
  { name: "document_links", sortKey: ["id"] },
  { name: "document_import_links", sortKey: ["id"] },
  { name: "cap_table_snapshots", sortKey: ["org_id", "id"] },
  { name: "expiry_runs", sortKey: ["org_id", "org_seq"], generatedKey: "id" },
  { name: "import_runs", sortKey: ["id"] },
  { name: "payment_instruction_proposals", sortKey: ["org_id", "id"] },
  { name: "payment_instructions", sortKey: ["org_id"] },
  { name: "esign_templates", sortKey: ["id"] },
  { name: "esign_envelopes", sortKey: ["id"] },
  { name: "signature_requests", sortKey: ["id"] },
  { name: "esign_signing_links", sortKey: ["org_id", "signature_request_id"] },
  { name: "esign_executions", sortKey: ["org_id", "esign_envelope_id"] },
  { name: "esign_packets", sortKey: ["id"] },
  { name: "esign_packet_documents", sortKey: ["packet_id", "position"] },
  { name: "esign_editor_sessions", sortKey: ["org_id", "id"] },
  { name: "esign_send_attempts", sortKey: ["id"] },
  { name: "notifications", sortKey: ["id"] },
  { name: "notification_attempts", sortKey: ["notification_id", "attempt_no"] },
  { name: "portal_visits", sortKey: ["org_id", "user_id"] },
  { name: "approved_staff_lists", sortKey: ["org_id"] },
  { name: "approved_staff", sortKey: ["org_id", "email"] },
  { name: "company_tax_settings", sortKey: ["org_id"] },
  { name: "tax_form_consents", sortKey: ["id"] },
  { name: "tax_form_records", sortKey: ["id"] },
  { name: "tax_form_uploads", sortKey: ["id"] },
  { name: "tax_form_upload_records", sortKey: ["upload_id", "record_id"] },
  { name: "tax_year_marks", sortKey: ["org_id", "tax_year"] },
  { name: "audit_events", sortKey: ["org_id", "org_seq"], generatedKey: "id" },
];

/** Tables an import writes from the archive's rows: all but the company row and the ledger head. */
export const IMPORTED_TABLES: readonly ArchiveTable[] = ARCHIVE_TABLES.filter((table) => table.name !== "orgs" && table.name !== "ledger_heads");

/** The tables no archive holds, and why. */
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  batch_assertions: "The database's own check table; it never keeps a row.",
  metrics_reports: "The app's hourly usage reports, for every company at once.",
  transaction_types: "The ledger's fixed list of transaction types, the same in every database.",
  rate_counters: "Short-lived counters of download and request limits.",
  job_cursors: "Where the scheduled jobs stopped; the restored company starts its own.",
  document_blobs: "Document bytes go in the archive as files of their own, `documents/<sha256>`.",
  document_upload_chunks: "Uploads still in progress.",
  file_transfers: "One-time links for AI agents: secret, and short-lived.",
  stakeholder_tax_ids: "Holders' tax ids never leave Cap Table but in the IRIS export: enter them again after a restore.",
  esign_connections: "The sealed Esign client and its token: enter the client again after a restore.",
  ledger_checkpoints: "The restored company makes its own once it has arrived.",
  ledger_verifications: "The restored company verifies its ledger again.",
  export_leases: "An export's own lease.",
  archive_imports: "An import's own progress.",
  seen_members: "The people seen with staff access, whom admin notices go to: a restored company, which may be in another organization, learns its own as they sign in.",
};

/** Columns an import sets itself, whatever the archive holds: the platform organization the company belongs to. */
export const FORCED_COLUMNS = ["console_organization_id"] as const;

/** The newest migration this Cap Table has: an archive records it, and a restore refuses one from a newer Cap Table. */
export const ARCHIVE_SCHEMA = "0007_parity_triggers";

export function archiveTable(name: string): ArchiveTable | undefined {
  return ARCHIVE_TABLES.find((table) => table.name === name);
}
