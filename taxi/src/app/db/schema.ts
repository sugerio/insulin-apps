// The app's tables, in Drizzle's SQLite dialect. After changing this file, run `npm run db:generate` to write the
// migration; never edit a published migration.
//
// Conventions: ids are server-made UUIDs. Every table carries `org_id`, the owner of the profile the row belongs to,
// by their e-mail address in lower case (Taxi is a personal app: server/lib/identity.ts), and every query names it, so
// one person's profile never reads another's rows. The column keeps the name it had when it held the platform's
// organization id; rows from then are keyed by an organization's id, which no person's address matches.
// Instants are INTEGER Unix epoch milliseconds (`*_at`); dates are TEXT 'YYYY-MM-DD'; booleans are INTEGER 0/1.
//
// No column holds a SIN, a home address or bank details: people write those on the paper return when they sign it.
// Uploaded files are kept as uploaded (document_chunks), so a slip's printed SIN and address are in its bytes.
import { sql } from "drizzle-orm";
import { blob, check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { COUNTRIES, FILING_STATUSES, MARITAL_STATUSES, OUTSIDE_US, PROVINCES, RELATIONSHIPS, US_STATES } from "../shared/people.ts";

const inList = (column: string, values: readonly string[]) =>
  sql.raw(`${column} IN (${values.map((value) => `'${value}'`).join(", ")})`);

/**
 * One profile per person, made by their first change or their first share. The table keeps its first name,
 * `households`.
 */
export const profiles = sqliteTable(
  "households",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    createdAt: integer("created_at").notNull(),
    /** The owner's name as the platform last gave it when they saved something, for the people they share it with. */
    ownerName: text("owner_name"),
  },
  (table) => [uniqueIndex("households_org_unique").on(table.orgId)],
);

export const SHARE_ROLES = ["ADMIN", "EDITOR", "VIEWER"] as const;

/**
 * Someone a profile is shared with, by their e-mail address in lower case, and their role on it: Admin (prepares and
 * shares), Editor (prepares) or Viewer (reads). They have it from the moment it is shared: signing in to Insulin Apps
 * with that address is all it takes. The owner is never a share.
 */
export const profileShares = sqliteTable(
  "profile_shares",
  {
    id: text("id").primaryKey(),
    /** The profile's owner, as on every other table. */
    orgId: text("org_id").notNull(),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role", { enum: SHARE_ROLES }).notNull(),
    /** Who shared it, by address: the owner or one of the profile's admins. */
    invitedBy: text("invited_by").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("profile_shares_profile_email").on(table.profileId, table.email),
    index("profile_shares_email").on(table.email),
    index("profile_shares_org").on(table.orgId),
    check("profile_shares_role", inList("role", SHARE_ROLES)),
    check("profile_shares_not_owner", sql`email <> org_id`),
    check("profile_shares_email_length", sql`length(email) BETWEEN 3 AND 254`),
  ],
);

/** The people in the profile. At most one `self` and one `spouse` per profile (partial unique indexes). */
export const people = sqliteTable(
  "people",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    profileId: text("household_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    relationship: text("relationship", { enum: RELATIONSHIPS }).notNull(),
    birthDate: text("birth_date").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("people_org").on(table.orgId),
    uniqueIndex("people_one_self").on(table.profileId).where(sql`relationship = 'self'`),
    uniqueIndex("people_one_spouse").on(table.profileId).where(sql`relationship = 'spouse'`),
    check("people_relationship", inList("relationship", RELATIONSHIPS)),
    check("people_name_length", sql`length(name) BETWEEN 1 AND 100`),
    check("people_birth_date", sql`birth_date GLOB '[12][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'`),
  ],
);

/**
 * A tax year of the profile for one country: the facts that change from year to year, under one revision. A profile
 * can hold a year for each country (Canada's and the United States' returns for the same year). Whether the two
 * adults' returns are prepared together isn't stored: it is whether the spouse is one of the year's people.
 */
export const taxYears = sqliteTable(
  "tax_years",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    profileId: text("household_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    // The country whose return this year is: "ca" or "us" (shared/people.ts COUNTRIES). The app checks the value; a
    // CHECK here would make SQLite rebuild the table, which other tables reference with ON DELETE CASCADE.
    country: text("country", { enum: COUNTRIES }).notNull().default("ca"),
    maritalStatus: text("marital_status", { enum: MARITAL_STATUSES }),
    // A married couple's US filing status: "joint" or "separate" (shared/people.ts FILING_STATUSES); checked by the app,
    // for the same reason as country.
    filingStatus: text("filing_status", { enum: FILING_STATUSES }),
    revision: integer("revision").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("tax_years_household_year_country").on(table.profileId, table.year, table.country),
    index("tax_years_org").on(table.orgId),
    check("tax_years_marital_status", sql`marital_status IS NULL OR ${inList("marital_status", MARITAL_STATUSES)}`),
    check("tax_years_revision", sql`revision >= 1`),
  ],
);

/** Who is in a tax year: the person preparing always, their spouse when prepared together, and the dependants. */
export const taxYearPeople = sqliteTable(
  "tax_year_people",
  {
    taxYearId: text("tax_year_id")
      .notNull()
      .references(() => taxYears.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    orgId: text("org_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.taxYearId, table.personId] }), index("tax_year_people_org").on(table.orgId)],
);

/**
 * An adult's return for a tax year: their province (a Canadian year) or state (a US year) on December 31, and whether
 * they lived in the country all year.
 */
export const returns = sqliteTable(
  "returns",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    taxYearId: text("tax_year_id")
      .notNull()
      .references(() => taxYears.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    province: text("province", { enum: PROVINCES }),
    // A US year's state on December 31 (shared/people.ts US_STATES), or ABROAD for outside the United States, in its own
    // column because the CHECK on province names the provinces; checked by the app, as a CHECK added here would make
    // SQLite rebuild the table.
    state: text("state", { enum: [...US_STATES, OUTSIDE_US] }),
    residentAllYear: integer("resident_all_year", { mode: "boolean" }),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("returns_year_person").on(table.taxYearId, table.personId),
    index("returns_org").on(table.orgId),
    check("returns_province", sql`province IS NULL OR ${inList("province", PROVINCES)}`),
  ],
);

/**
 * An adult's answer to a question of the year's rules (`rules/<country>/<year>/questions.yaml`): money as decimal text,
 * yes/no, or a choice, as JSON. One row per person and question; clearing an answer deletes it.
 */
export const answers = sqliteTable(
  "answers",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    taxYearId: text("tax_year_id")
      .notNull()
      .references(() => taxYears.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    value: text("value").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("answers_year_person_question").on(table.taxYearId, table.personId, table.question),
    index("answers_org").on(table.orgId),
    check("answers_value_json", sql`json_valid(value)`),
  ],
);

export const SLIP_STATUSES = ["unconfirmed", "confirmed"] as const;
export const SLIP_SOURCES = ["manual", "ai"] as const;

/**
 * A tax slip of an adult for the year: its type (a slip type of the year's rules), who issued it, and its boxes as
 * printed, as a JSON object of box → decimal text. Any change sets it back to unconfirmed.
 */
export const slips = sqliteTable(
  "slips",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    taxYearId: text("tax_year_id")
      .notNull()
      .references(() => taxYears.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    issuer: text("issuer").notNull(),
    boxes: text("boxes").notNull(),
    status: text("status", { enum: SLIP_STATUSES }).notNull(),
    source: text("source", { enum: SLIP_SOURCES }).notNull(),
    /** The uploaded file AI read it from, for a slip with source `ai`. */
    documentId: text("document_id"),
    /** The boxes AI wasn't sure it read right, as a JSON array; checked first when confirming. */
    unsure: text("unsure").notNull().default("[]"),
    confirmedAt: integer("confirmed_at"),
    confirmedBy: text("confirmed_by"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("slips_year_person").on(table.taxYearId, table.personId),
    index("slips_org").on(table.orgId),
    check("slips_boxes_json", sql`json_valid(boxes) AND json_type(boxes) = 'object'`),
    check("slips_status", inList("status", SLIP_STATUSES)),
    check("slips_source", inList("source", SLIP_SOURCES)),
    check("slips_issuer_length", sql`length(issuer) BETWEEN 1 AND 100`),
    check("slips_unsure_json", sql`json_valid(unsure) AND json_type(unsure) = 'array'`),
  ],
);

// A duplicate upload isn't saved any more (migration 0004 removed the old `duplicate` rows), and changing a CHECK
// rebuilds the table, so `duplicate` now marks a file whose pieces are still being stored, which no reader shows
// (`STAGED` in server/lib/documents.ts).
export const DOCUMENT_STATUSES = ["read", "duplicate", "not_a_slip", "failed", "not_available"] as const;

/**
 * A file uploaded for a tax year (step 2): what it is, its SHA-256 (the same file uploaded twice is found by it), and
 * what reading it gave. The bytes are in `document_chunks`.
 */
export const documents = sqliteTable(
  "documents",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    taxYearId: text("tax_year_id")
      .notNull()
      .references(() => taxYears.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    sha256: text("sha256").notNull(),
    status: text("status", { enum: DOCUMENT_STATUSES }).notNull(),
    /** What reading found or why it didn't, for people. */
    message: text("message").notNull(),
    /** The model that read it, when one did. */
    modelId: text("model_id"),
    /** Whose return it was uploaded in; null for files uploaded before returns were per person. */
    personId: text("person_id"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("documents_year").on(table.taxYearId, table.createdAt),
    index("documents_year_sha").on(table.taxYearId, table.sha256),
    index("documents_org").on(table.orgId),
    check("documents_status", inList("status", DOCUMENT_STATUSES)),
    check("documents_name_length", sql`length(name) BETWEEN 1 AND 200`),
  ],
);

/** An uploaded file's bytes, in pieces of at most 256 KiB (a D1 row is limited in size). */
export const documentChunks = sqliteTable(
  "document_chunks",
  {
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    orgId: text("org_id").notNull(),
    bytes: blob("bytes").notNull(),
  },
  (table) => [primaryKey({ columns: [table.documentId, table.chunkIndex] })],
);

/**
 * A CRA print form (rules/<country>/<year>/forms.yaml), downloaded from canada.ca the first time anyone prints a return
 * on it, so it is fetched once for everyone: `org_id` is `*` (server/lib/forms.ts; copies kept per organization before
 * Taxi was personal are left as they were). Its bytes are the CRA's, kept only if they match the SHA-256 the layout was
 * measured on. Never committed to the repository.
 */
export const formFiles = sqliteTable(
  "form_files",
  {
    orgId: text("org_id").notNull(),
    url: text("url").notNull(),
    sha256: text("sha256").notNull(),
    bytes: blob("bytes").notNull(),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.url] })],
);

export const HINT_DECISIONS = ["accepted", "dismissed"] as const;

/**
 * A person's decision on a hint of their return (`rules/<country>/<year>/hints.yaml`): accepted, with the answers it
 * changed (`previous`: `{ before, after }`, each person → question → value or null; a row from before `after` was kept
 * is the bare `before` map), so it can be undone and checked to still hold, and what it saved then; or dismissed. One
 * row per return and hint; undoing deletes it.
 */
export const hintDecisions = sqliteTable(
  "hint_decisions",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    taxYearId: text("tax_year_id")
      .notNull()
      .references(() => taxYears.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    hint: text("hint").notNull(),
    decision: text("decision", { enum: HINT_DECISIONS }).notNull(),
    /** For an accepted saving: the saving on the year's returns when it was accepted, as decimal text. */
    effect: text("effect"),
    previous: text("previous").notNull().default("{}"),
    decidedBy: text("decided_by").notNull(),
    decidedAt: integer("decided_at").notNull(),
  },
  (table) => [
    uniqueIndex("hint_decisions_year_person_hint").on(table.taxYearId, table.personId, table.hint),
    index("hint_decisions_org").on(table.orgId),
    check("hint_decisions_decision", inList("decision", HINT_DECISIONS)),
    check("hint_decisions_previous_json", sql`json_valid(previous)`),
  ],
);

/** Who changed what, and when: one row per change, never updated. */
export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    at: integer("at").notNull(),
    actorId: text("actor_id").notNull(),
    actorName: text("actor_name"),
    /** `browser`, `mcp` or `api`. */
    accessVia: text("access_via").notNull(),
    /** On `mcp` and `api`, the AI agent's or API client's id (`x-suger-client-id`, opaque); null in the browser. */
    clientId: text("client_id"),
    action: text("action").notNull(),
    subjectId: text("subject_id"),
  },
  (table) => [index("audit_events_org_at").on(table.orgId, table.at)],
);

/**
 * Files AI read for a profile (server/lib/ai.ts): one row claimed before each read, whatever becomes of the file, so a
 * profile's reads in a day can be counted and capped, and those of AI agents and API clients apart. Rows older than a
 * day are deleted as new ones are claimed.
 */
export const aiReads = sqliteTable(
  "ai_reads",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    readAt: integer("read_at").notNull(),
    /** How the read was asked for: `browser`, `mcp` or `api` (rows from before it was kept are the browser's). */
    accessVia: text("access_via").notNull().default("browser"),
  },
  (table) => [index("ai_reads_org_at").on(table.orgId, table.readAt)],
);

/** The hourly usage report's claims (server/lib/usage-metrics.ts). */
export const metricsReports = sqliteTable("metrics_reports", {
  hour: integer("hour").primaryKey(),
  startedAt: integer("started_at").notNull(),
  sentAt: integer("sent_at"),
});
