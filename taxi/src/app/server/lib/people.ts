import {
  COUNTRY_NAMES,
  SUPPORTED_PROVINCES,
  isRegionOf,
  maritalStatusesFor,
  isAdult,
  type AdultYear,
  type Country,
  type CreatePerson,
  type FilingStatus,
  type Issue,
  type MaritalStatus,
  type Person,
  type Province,
  type Region,
  type Relationship,
  type SavePersonalInfo,
  type SetYearPeople,
  type TaxYear,
  type UpdatePerson,
  type YearKey,
  type YearList,
  notOpenMessage,
  yearKeyOf,
} from "#shared";
import { isOpen } from "../../shared/rules/index.ts";
import { ApiError, conflict, isConstraintError, notFound } from "./http.ts";
import { loadWorkspace, stepStatuses } from "./workspace.ts";
import type { Caller } from "./identity.ts";

// The people (the profile) and their tax years in D1. People are the profile's, the same every year; a year names who is in it
// (`tax_year_people`). Every statement names the open profile's owner (`org_id`, identity.ts), so another
// person's ids are simply not found. Each change is one batch, which D1 runs as one transaction, with its audit
// event in the same batch.

type Db = D1Database;

interface PersonRow {
  id: string;
  name: string;
  relationship: Relationship;
  birth_date: string;
}
export interface YearRow {
  id: string;
  year: number;
  country: Country;
  marital_status: MaritalStatus | null;
  filing_status: FilingStatus | null;
  revision: number;
  updated_at: number;
}
interface ReturnRow {
  person_id: string;
  province: Province | null;
  state: Region | null;
  resident_all_year: number | null;
}

const RELATIONSHIP_ORDER: Record<Relationship, number> = { self: 0, spouse: 1, child: 2, other_dependant: 3 };

const toPerson = (row: PersonRow): Person => ({ id: row.id, name: row.name, relationship: row.relationship, birthDate: row.birth_date });

/** A change's audit event: who made it, how they reached Taxi and, through an AI agent or API client, its id. */
export function audit(db: Db, caller: Caller, action: string, subjectId: string | null, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_events (id, org_id, at, actor_id, actor_name, access_via, client_id, action, subject_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), caller.owner, now, caller.userId, caller.name, caller.accessVia, caller.clientId, action, subjectId);
}

/**
 * The open profile's id, made on first use (one per owner: a unique index decides a race). The owner's name is kept
 * from their own changes, so the people they share it with see whose it is.
 */
export async function ensureProfile(db: Db, caller: Caller, now: number): Promise<string> {
  const ownerName = caller.owner === caller.email ? caller.name : null;
  await db
    .prepare(
      `INSERT INTO households (id, org_id, created_at, owner_name) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(org_id) DO UPDATE SET owner_name = excluded.owner_name
       WHERE excluded.owner_name IS NOT NULL AND households.owner_name IS NOT excluded.owner_name`,
    )
    .bind(crypto.randomUUID(), caller.owner, now, ownerName)
    .run();
  const row = await db.prepare("SELECT id FROM households WHERE org_id = ?").bind(caller.owner).first<{ id: string }>();
  if (!row) throw new Error("The profile was not created");
  return row.id;
}

export async function listPeople(db: Db, owner: string): Promise<Person[]> {
  const { results } = await db
    .prepare("SELECT id, name, relationship, birth_date FROM people WHERE org_id = ? ORDER BY created_at, id")
    .bind(owner)
    .all<PersonRow>();
  return results
    .map(toPerson)
    .sort((a, b) => RELATIONSHIP_ORDER[a.relationship] - RELATIONSHIP_ORDER[b.relationship] || a.birthDate.localeCompare(b.birthDate));
}

// ---------------------------------------------------------------------------
// What a year's facts mean: who files, what is missing, what the app can't do

const PROVINCE_NAMES: Record<Province, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "the Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

const spouseStatuses = (country: Country) => (country === "ca" ? "choose married or living common-law" : "choose married");
const UNPARTNERED = "choose single, widowed, divorced or separated";

/**
 * The issues of a year: `blocking` ones stop the Personal info step, `unsupported` ones say a return can't be prepared
 * here. `adults` are the year's adults, each prepared.
 */
export function assess(
  country: Country,
  people: Person[],
  members: ReadonlySet<string>,
  maritalStatus: MaritalStatus | null,
  adults: AdultYear[],
  filingStatus: FilingStatus | null = null,
): Issue[] {
  const issues: Issue[] = [];
  const add = (code: Issue["code"], kind: Issue["kind"], personId: string | null, message: string) =>
    issues.push({ code, kind, personId, message });
  const self = people.find((person) => person.relationship === "self");
  // Who the profile says your partner is, in this year or not: the status follows it.
  const partner = people.find((person) => person.relationship === "spouse");
  if (!self || !members.has(self.id)) add("no_self", "blocking", null, "Add yourself to the profile and to this year.");
  if (maritalStatus === null) add("no_marital_status", "blocking", null, "Choose your marital status on December 31.");
  else if (!maritalStatusesFor(country, partner !== undefined).includes(maritalStatus)) {
    // Saved before the people in the Profile changed (a spouse added or removed): ask again.
    add(
      "marital_status_mismatch",
      "blocking",
      partner?.id ?? null,
      partner ? `${partner.name} is your spouse or partner in the Profile: ${spouseStatuses(country)}.` : `The Profile has no spouse or partner: ${UNPARTNERED}.`,
    );
  }
  // A married couple on a US return files jointly or separately; jointly, the spouse must be in the year.
  if (country === "us" && maritalStatus === "married") {
    if (filingStatus === null) add("no_filing_status", "blocking", null, "Choose whether you file jointly or separately.");
    else if (filingStatus === "joint" && adults.length < 2) {
      add("no_filing_status", "blocking", partner?.id ?? null, `${partner?.name ?? "Your spouse"} isn't in this year: add them to file jointly, or file separately.`);
    }
  }
  for (const adult of adults) {
    const name = people.find((person) => person.id === adult.personId)?.name ?? "This person";
    if (country === "ca") {
      if (adult.province === null) add("no_province", "blocking", adult.personId, `Choose ${name}'s province on December 31.`);
      else if (!SUPPORTED_PROVINCES.includes(adult.province as Province)) {
        add("unsupported_province", "unsupported", adult.personId, `${name}'s return for ${PROVINCE_NAMES[adult.province as Province]} needs other software.`);
      }
    } else if (adult.province === null) {
      // A US year asks the state: it decides the state return, and the federal rules for a community property state.
      // A state whose return the app doesn't prepare isn't an issue: the federal return is complete without it.
      add("no_province", "blocking", adult.personId, `Choose ${name}'s state on December 31.`);
    }
    if (adult.residentAllYear === null) {
      const question = country === "ca" ? `lived in Canada all year` : `was a U.S. citizen or resident alien all year`;
      add("no_residency", "blocking", adult.personId, `Say whether ${name} ${question}.`);
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Reads

/** A year of the profile as a request named it, resolved once (`resolveYear`): its row, number and country. */
export interface YearRef {
  id: string;
  year: number;
  country: Country;
}

const YEAR_COLUMNS = "id, year, country, marital_status, filing_status, revision, updated_at";

/**
 * The year a path names (`2025-us`, or a bare `2025`), resolved once per request: everything after reads it by id, so a
 * year of the other country started meanwhile changes nothing. A bare year is refused when the profile holds that year
 * for both countries. A year not open for its country (shared/rules/index.ts) is refused, whether its key or a bare year
 * names it: one started while it was open is kept, and reached again once it opens.
 */
export async function resolveYear(db: Db, owner: string, key: YearKey): Promise<YearRef> {
  const { results: rows } = await db
    .prepare(`SELECT id, year, country FROM tax_years WHERE org_id = ? AND year = ?${key.country ? " AND country = ?" : ""} ORDER BY country`)
    .bind(owner, key.year, ...(key.country ? [key.country] : []))
    .all<YearRef>();
  const results = rows.filter((row) => isOpen(row.country, row.year));
  const named = (country: Country) => (country === "us" ? "the United States" : COUNTRY_NAMES[country]);
  if (results.length === 0 && rows.length > 0) throw notFound(notOpenMessage(rows[0]!));
  if (results.length === 0) {
    throw notFound(`The ${key.year} tax year hasn't been started${key.country ? ` for ${named(key.country)}` : ""}`);
  }
  if (results.length > 1) {
    throw conflict(
      `Your profile has ${key.year} returns for ${results.map((row) => named(row.country)).join(" and ")}: name one, as ${results.map((row) => yearKeyOf(row)).join(" or ")}.`,
    );
  }
  return results[0]!;
}

/** A year's row, by the year a request resolved. Years are never deleted, so it is always there. */
export async function yearRow(db: Db, owner: string, year: YearRef): Promise<YearRow> {
  const row = await db.prepare(`SELECT ${YEAR_COLUMNS} FROM tax_years WHERE org_id = ? AND id = ?`).bind(owner, year.id).first<YearRow>();
  if (!row) throw notFound(`The ${year.year} tax year hasn't been started`);
  return row;
}

/** The profile's year of a number for a country, if it was started. */
function yearRowOf(db: Db, owner: string, year: number, country: Country): Promise<YearRow | null> {
  return db.prepare(`SELECT ${YEAR_COLUMNS} FROM tax_years WHERE org_id = ? AND year = ? AND country = ?`).bind(owner, year, country).first<YearRow>();
}

async function viewOf(db: Db, owner: string, row: YearRow): Promise<TaxYear> {
  const [people, memberRows, returns, others] = await Promise.all([
    listPeople(db, owner),
    db.prepare("SELECT person_id FROM tax_year_people WHERE org_id = ? AND tax_year_id = ?").bind(owner, row.id).all<{ person_id: string }>(),
    db
      .prepare("SELECT person_id, province, state, resident_all_year FROM returns WHERE org_id = ? AND tax_year_id = ?")
      .bind(owner, row.id)
      .all<ReturnRow>(),
    db.prepare("SELECT year, country FROM tax_years WHERE org_id = ? AND year = ? AND id <> ?").bind(owner, row.year, row.id).all<{ year: number; country: Country }>(),
  ]);
  const memberIds = new Set(memberRows.results.map((entry) => entry.person_id));
  // The other country's year of the same number, while it is open.
  const other = others.results.find((each) => isOpen(each.country, each.year));
  const byPerson = new Map(returns.results.map((entry) => [entry.person_id, entry]));
  const adults: AdultYear[] = people
    .filter((person) => isAdult(person.relationship) && memberIds.has(person.id))
    .map((person) => {
      const saved = byPerson.get(person.id);
      return {
        personId: person.id,
        province: (row.country === "us" ? saved?.state : saved?.province) ?? null,
        residentAllYear: saved?.resident_all_year === null || saved?.resident_all_year === undefined ? null : saved.resident_all_year === 1,
        prepared: true,
      };
    });
  const issues = assess(row.country, people, memberIds, row.marital_status, adults, row.filing_status);
  const members = people.filter((person) => memberIds.has(person.id)).map((person) => person.id);
  const workspace = await loadWorkspace(db, owner, row.id);
  return {
    key: yearKeyOf(row),
    year: row.year,
    country: row.country,
    otherKey: other ? yearKeyOf(other) : null,
    revision: row.revision,
    maritalStatus: row.marital_status,
    filingStatus: row.filing_status,
    prepareTogether: people.some((person) => person.relationship === "spouse" && memberIds.has(person.id)),
    people,
    members,
    adults,
    issues,
    returns: stepStatuses(
      { year: row.year, country: row.country, maritalStatus: row.marital_status, filingStatus: row.filing_status, people, members, adults },
      issues,
      workspace,
    ),
    updatedAt: row.updated_at,
  };
}

export async function getYear(db: Db, owner: string, year: YearRef): Promise<TaxYear> {
  return viewOf(db, owner, await yearRow(db, owner, year));
}

/** The profile's years open for their country, and `supported`: the years open for each country. */
export async function listYears(db: Db, owner: string, supported: YearList["supported"]): Promise<YearList> {
  const { results } = await db
    .prepare(
      `SELECT ${YEAR_COLUMNS} FROM tax_years WHERE org_id = ? ORDER BY year DESC, country`,
    )
    .bind(owner)
    .all<YearRow>();
  const years = await Promise.all(results.filter((row) => isOpen(row.country, row.year)).map((row) => viewOf(db, owner, row)));
  return {
    supported,
    people: await listPeople(db, owner),
    years: years.map((view) => ({
      key: view.key,
      year: view.year,
      country: view.country,
      revision: view.revision,
      members: view.members,
      returns: view.returns.map((progress) => ({ ...progress, name: view.people.find((person) => person.id === progress.personId)?.name ?? "" })),
      updatedAt: view.updatedAt,
    })),
  };
}

// ---------------------------------------------------------------------------
// Writes

/** The year's people, checked: everyone is in the profile, and the person preparing is one of them. */
function checkMembers(people: Person[], ids: string[]): void {
  const known = new Set(people.map((person) => person.id));
  const unknown = ids.findIndex((id) => !known.has(id));
  if (unknown >= 0) {
    throw new ApiError("validation_failed", "Everyone in the year must be in the profile", [
      { path: `people.${unknown}`, message: "Not in this profile" },
    ]);
  }
  const self = people.find((person) => person.relationship === "self");
  if (!self) throw conflict("Add yourself to the profile first.");
  if (!ids.includes(self.id)) {
    throw new ApiError("validation_failed", "You are always in your own tax year", [{ path: "people", message: "Include yourself" }]);
  }
}

const insertMember = (db: Db, owner: string, taxYearId: string, personId: string, now: number) =>
  db
    .prepare(
      `INSERT INTO tax_year_people (tax_year_id, person_id, org_id, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(tax_year_id, person_id) DO NOTHING`,
    )
    .bind(taxYearId, personId, owner, now);

/**
 * Starts a tax year for a country with the people in it. One that exists for that country is returned as it is,
 * whoever was asked for (the unique index settles a race: the people go in only with the year this call inserted); the
 * other country's year of the same number is a year of its own.
 */
export async function startYear(
  db: Db,
  caller: Caller,
  year: number,
  country: Country,
  memberIds: string[],
  now: number,
): Promise<{ view: TaxYear; created: boolean }> {
  const existing = await yearRowOf(db, caller.owner, year, country);
  if (existing) return { view: await viewOf(db, caller.owner, existing), created: false };
  checkMembers(await listPeople(db, caller.owner), memberIds);
  const profileId = await ensureProfile(db, caller, now);
  const id = crypto.randomUUID();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO tax_years (id, org_id, household_id, year, country, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(household_id, year, country) DO NOTHING`,
      )
      .bind(id, caller.owner, profileId, year, country, now, now),
    // Only into the year this batch made: when another start won the race, `id` names no row and nothing is added.
    ...memberIds.map((personId) =>
      db
        .prepare(
          `INSERT INTO tax_year_people (tax_year_id, person_id, org_id, created_at)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tax_years WHERE id = ?)`,
        )
        .bind(id, personId, caller.owner, now, id),
    ),
    audit(db, caller, "tax_year.started", id, now),
  ]);
  const row = await yearRowOf(db, caller.owner, year, country);
  if (!row) throw new Error("The tax year was not created");
  return { view: await viewOf(db, caller.owner, row), created: (inserted?.meta.changes ?? 0) > 0 };
}

/**
 * The statement that bumps a year's revision only when it is still the one the caller read, and otherwise writes -1,
 * which `CHECK (revision >= 1)` refuses: the whole batch then rolls back and the caller gets a 409 to reload. It goes
 * first in every batch that changes a year.
 */
export function bumpRevision(db: Db, owner: string, taxYearId: string, revision: number, now: number, set = "", values: unknown[] = []) {
  return db
    .prepare(
      `UPDATE tax_years SET ${set}updated_at = ?, revision = CASE WHEN revision = ? THEN revision + 1 ELSE -1 END
       WHERE id = ? AND org_id = ?`,
    )
    .bind(...values, now, revision, taxYearId, owner);
}

export async function runGuarded(db: Db, statements: D1PreparedStatement[]): Promise<void> {
  try {
    await db.batch(statements);
  } catch (error) {
    if (isConstraintError(error, "tax_years_revision") || isConstraintError(error, "revision >= 1")) {
      throw conflict("Someone else changed this year since you opened it. Reload to see their changes.");
    }
    throw error;
  }
}

/** Changes who is in a year. Someone taken out loses their facts, answers, slips and hint decisions for that year. */
export async function setYearPeople(db: Db, caller: Caller, year: YearRef, input: SetYearPeople, now: number): Promise<TaxYear> {
  const row = await yearRow(db, caller.owner, year);
  const people = await listPeople(db, caller.owner);
  checkMembers(people, input.people);
  const keep = JSON.stringify(input.people);
  // A joint return needs the spouse in the year: without them, the couple files separately (the only status left).
  const spouse = people.find((person) => person.relationship === "spouse");
  const spouseLeaves = spouse !== undefined && !input.people.includes(spouse.id);
  /** The files uploaded in the return of someone taken out: a file still holding a slip of someone kept stays. */
  const leftFiles = `org_id = ? AND tax_year_id = ? AND person_id IS NOT NULL AND person_id NOT IN (SELECT value FROM json_each(?))`;
  const stillUsed = `EXISTS (SELECT 1 FROM slips WHERE slips.document_id = documents.id)`;
  await runGuarded(db, [
    spouseLeaves && row.filing_status === "joint"
      ? bumpRevision(db, caller.owner, row.id, input.revision, now, "filing_status = ?, ", ["separate"])
      : bumpRevision(db, caller.owner, row.id, input.revision, now),
    db
      .prepare("DELETE FROM tax_year_people WHERE org_id = ? AND tax_year_id = ? AND person_id NOT IN (SELECT value FROM json_each(?))")
      .bind(caller.owner, row.id, keep),
    // Someone taken out of the year takes their facts, answers, slips and hint decisions for that year with them.
    ...["returns", "answers", "slips", "hint_decisions"].map((table) =>
      db
        .prepare(`DELETE FROM ${table} WHERE org_id = ? AND tax_year_id = ? AND person_id NOT IN (SELECT value FROM json_each(?))`)
        .bind(caller.owner, row.id, keep),
    ),
    // ...and the files uploaded in their return, once their slips are gone; one still holding someone else's slip goes
    // to the person preparing's return (no person), as when someone is removed from the profile.
    db
      .prepare(`DELETE FROM document_chunks WHERE org_id = ? AND document_id IN (SELECT id FROM documents WHERE ${leftFiles} AND NOT ${stillUsed})`)
      .bind(caller.owner, caller.owner, row.id, keep),
    db.prepare(`DELETE FROM documents WHERE ${leftFiles} AND NOT ${stillUsed}`).bind(caller.owner, row.id, keep),
    db.prepare(`UPDATE documents SET person_id = NULL WHERE ${leftFiles}`).bind(caller.owner, row.id, keep),
    ...input.people.map((personId) => insertMember(db, caller.owner, row.id, personId, now)),
    audit(db, caller, "tax_year.people_changed", row.id, now),
  ]);
  return getYear(db, caller.owner, year);
}

/** Saves a year's facts (marital status, each adult's province and residency) under the year's revision. */
export async function savePersonalInfo(db: Db, caller: Caller, year: YearRef, input: SavePersonalInfo, now: number): Promise<TaxYear> {
  const row = await yearRow(db, caller.owner, year);
  const view = await viewOf(db, caller.owner, row);
  const adults = new Set(view.adults.map((adult) => adult.personId));
  const seen = new Set<string>();
  for (const [index, adult] of input.adults.entries()) {
    if (!adults.has(adult.personId) || seen.has(adult.personId)) {
      throw new ApiError("validation_failed", "Each adult must be you or your spouse in this year, once", [
        { path: `adults.${index}.personId`, message: "Not an adult of this year" },
      ]);
    }
    seen.add(adult.personId);
  }
  const hasSpouse = view.people.some((person) => person.relationship === "spouse");
  if (input.maritalStatus !== null && !maritalStatusesFor(view.country, hasSpouse).includes(input.maritalStatus)) {
    throw new ApiError("validation_failed", "The marital status doesn't match the Profile", [
      {
        path: "maritalStatus",
        message: hasSpouse ? `With a spouse or partner in the Profile, ${spouseStatuses(view.country)}` : `Without a spouse or partner in the Profile, ${UNPARTNERED}`,
      },
    ]);
  }
  // Only a married couple on a US return has a filing status: it is dropped when the status isn't married.
  if (input.filingStatus != null && (view.country !== "us" || input.maritalStatus !== "married")) {
    throw new ApiError("validation_failed", "Only a married couple on a US return has a filing status", [
      { path: "filingStatus", message: "Leave it empty unless married on a US return" },
    ]);
  }
  const filingStatus = input.maritalStatus === "married" ? (input.filingStatus === undefined ? row.filing_status : input.filingStatus) : null;
  // A Canadian year records a province, a US year a state (in its own column), in the same field.
  const index = input.adults.findIndex((adult) => adult.province !== null && !isRegionOf(view.country, adult.province));
  if (index >= 0) {
    throw new ApiError("validation_failed", view.country === "us" ? "A US year records a state" : "A Canadian year records a province", [
      { path: `adults.${index}.province`, message: view.country === "us" ? "Choose a US state" : "Choose a province or territory" },
    ]);
  }
  await runGuarded(db, [
    bumpRevision(db, caller.owner, row.id, input.revision, now, "marital_status = ?, filing_status = ?, ", [input.maritalStatus, filingStatus]),
    ...input.adults.map((adult) =>
      db
        .prepare(
          `INSERT INTO returns (id, org_id, tax_year_id, person_id, province, state, resident_all_year, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tax_year_id, person_id) DO UPDATE SET
             province = excluded.province, state = excluded.state, resident_all_year = excluded.resident_all_year,
             updated_at = excluded.updated_at`,
        )
        .bind(
          crypto.randomUUID(),
          caller.owner,
          row.id,
          adult.personId,
          view.country === "ca" ? adult.province : null,
          view.country === "us" ? adult.province : null,
          adult.residentAllYear === null ? null : adult.residentAllYear ? 1 : 0,
          now,
          now,
        ),
    ),
    audit(db, caller, "personal_info.saved", row.id, now),
  ]);
  return getYear(db, caller.owner, year);
}

function personConflict(error: unknown): never {
  if (isConstraintError(error, "people.household_id")) {
    throw conflict("The profile already has that person: there can be one of you and one spouse or partner.");
  }
  throw error;
}

export async function addPerson(db: Db, caller: Caller, input: CreatePerson, now: number): Promise<Person> {
  const profileId = await ensureProfile(db, caller, now);
  const id = crypto.randomUUID();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO people (id, org_id, household_id, name, relationship, birth_date, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, caller.owner, profileId, input.name, input.relationship, input.birthDate, now, now),
      audit(db, caller, "person.added", id, now),
    ]);
  } catch (error) {
    personConflict(error);
  }
  return { id, ...input };
}

async function personRow(db: Db, owner: string, id: string): Promise<PersonRow> {
  const row = await db
    .prepare("SELECT id, name, relationship, birth_date FROM people WHERE org_id = ? AND id = ?")
    .bind(owner, id)
    .first<PersonRow>();
  if (!row) throw notFound("Person not found");
  return row;
}

/**
 * Moves on the revision of every year the person is in, before a change to who files in those years or that takes
 * their facts out, so a save started from the year as read before is refused (409) rather than lost or failing.
 * Unguarded: the change is the profile's, not one year's someone opened.
 */
function bumpYearsOf(db: Db, owner: string, personId: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE tax_years SET revision = revision + 1, updated_at = ?
       WHERE org_id = ? AND id IN (SELECT tax_year_id FROM tax_year_people WHERE person_id = ? AND org_id = ?)`,
    )
    .bind(now, owner, personId, owner);
}

export async function updatePerson(db: Db, caller: Caller, id: string, input: UpdatePerson, now: number): Promise<Person> {
  const current = await personRow(db, caller.owner, id);
  // The person preparing stays themselves: who "you" are is the one fact the profile is built around.
  if (input.relationship !== undefined && (current.relationship === "self") !== (input.relationship === "self")) {
    throw conflict("You can't change who \"you\" are. Add or remove people instead.");
  }
  // Only the fields sent are written, so two changes saved at the same time to different fields both stay.
  const fields = Object.entries({ name: input.name, relationship: input.relationship, birth_date: input.birthDate }).filter(([, value]) => value !== undefined);
  // A person who is no longer an adult files no return.
  const noReturn = input.relationship !== undefined && !isAdult(input.relationship);
  try {
    await db.batch([
      ...(input.relationship !== undefined ? [bumpYearsOf(db, caller.owner, id, now)] : []),
      db
        .prepare(`UPDATE people SET ${fields.map(([column]) => `${column} = ?, `).join("")}updated_at = ? WHERE id = ? AND org_id = ?`)
        .bind(...fields.map(([, value]) => value), now, id, caller.owner),
      ...(noReturn ? [db.prepare("DELETE FROM returns WHERE person_id = ? AND org_id = ?").bind(id, caller.owner)] : []),
      audit(db, caller, "person.changed", id, now),
    ]);
  } catch (error) {
    personConflict(error);
  }
  return toPerson(await personRow(db, caller.owner, id));
}

export async function removePerson(db: Db, caller: Caller, id: string, now: number): Promise<void> {
  const current = await personRow(db, caller.owner, id);
  if (current.relationship === "self") throw conflict("You can't remove yourself from the profile.");
  await db.batch([
    bumpYearsOf(db, caller.owner, id, now),
    db.prepare("DELETE FROM returns WHERE person_id = ? AND org_id = ?").bind(id, caller.owner),
    db.prepare("DELETE FROM answers WHERE person_id = ? AND org_id = ?").bind(id, caller.owner),
    db.prepare("DELETE FROM slips WHERE person_id = ? AND org_id = ?").bind(id, caller.owner),
    db.prepare("DELETE FROM hint_decisions WHERE person_id = ? AND org_id = ?").bind(id, caller.owner),
    db.prepare("UPDATE documents SET person_id = NULL WHERE person_id = ? AND org_id = ?").bind(id, caller.owner),
    db.prepare("DELETE FROM tax_year_people WHERE person_id = ? AND org_id = ?").bind(id, caller.owner),
    db.prepare("DELETE FROM people WHERE id = ? AND org_id = ?").bind(id, caller.owner),
    audit(db, caller, "person.removed", id, now),
  ]);
}
