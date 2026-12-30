import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Living outside the United States for part of the year (SUG-11452, incident SUG-11449): a yes/no of each adult in a
// state on December 31, approved by Taxi Lead under the owner's conditions of 2026-12-19 and 2026-12-25 (taxi-routine
// §4). A Yes asks the main home for the earned income credit, and changes the return; the income from Canada is asked
// after the gate every adult in a state answers, whatever this answer (SUG-11455, test/server/foreign-income-answer.test.ts).
// The answer is stored as itself only (no copy in another table), never written to a log, and not in the usage report.
// People, employers and amounts are fictional.

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_767_225_600_000 });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** The answers that are a choice, not a yes/no: the earned income credit's and the rest. */
const CHOICES = { died: "no", qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes", estimatedPayments: "0" };

/** Morgan Ellis, single, in Florida for 2026, with a W-2 of $6,020 and $150 withheld, every other question answered No. */
async function florida(): Promise<{ morgan: Person; year: TaxYear }> {
  const morgan = await json<Person>(server.call("POST", "/api/people", { body: { name: "Morgan Ellis", relationship: "self", birthDate: "1990-05-10" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [morgan.id] } }), 201);
  const path = `/api/years/${year.key}`;
  year = await json<TaxYear>(server.call("PUT", `${path}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: morgan.id, province: "FL", residentAllYear: true }] } }));
  const boxes = { 1: "6020", 2: "150", 4: "373.24", 5: "6020", 6: "87.29" };
  year = await json<TaxYear>(server.call("POST", `${path}/slips`, { body: { revision: year.revision, personId: morgan.id, type: "W2", issuer: "Gulf Coast Diner", boxes } }), 201);
  year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: morgan.id, answers: { hasWages: true, hasValidSSN: true, livedAbroadPartYear: false, ...CHOICES } } }));
  for (let round = 0; round < 6; round += 1) {
    const person = (await json<Estimate>(server.call("GET", `${path}/estimate`))).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: morgan.id, answers: assumed } }));
  }
  year = await json<TaxYear>(server.call("POST", `${path}/slips/confirm`, { body: { revision: year.revision } }));
  return { morgan, year };
}

const lineOf = (estimate: Estimate, id: string) => estimate.result.people[0]!.lines.find((each) => each.id === id)?.value ?? null;

describe("living outside the United States for part of the year", () => {
  it("changes the return once answered Yes, asks the main home, and is stored as its answer only, in no log and no usage count", async () => {
    let { morgan, year } = await florida();
    const path = `/api/years/${year.key}`;
    // No: the credit without a qualifying child, $461 (draft 2026 EIC Table, $6,000-$6,050), refund $611.
    let estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect([lineOf(estimate, "F1040.27a"), lineOf(estimate, "F1040.34")]).toEqual(["461", "611"]);
    expect(year.returns[0]!.steps).toMatchObject({ personal: "done", finish: "done" });

    // A value that isn't yes or no is refused, naming the answer.
    const wrong = await server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: morgan.id, answers: { livedAbroadPartYear: "sometimes" } } });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(await wrong.json())).toContain("livedAbroadPartYear");

    // Yes, saved with the logs watched: the main home is asked and the return waits for it.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: morgan.id, answers: { livedAbroadPartYear: true } } }));
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.input.answers[morgan.id]).toMatchObject({ livedAbroadPartYear: true });
    expect(estimate.result.people[0]!.missing.map((each) => each.question)).toEqual(["usHomeHalfYear"]);
    expect(estimate.result.people[0]!.questions).toEqual(expect.arrayContaining(["livedAbroadPartYear", "usHomeHalfYear", "hasForeignIncomeOrFunds"]));
    // The gate, answered No, keeps the card closed: a Yes here doesn't open it alone.
    expect(estimate.result.people[0]!.questions).not.toContain("hasCanadianIncome");
    expect(year.returns[0]!.steps).toMatchObject({ personal: "todo", finish: "todo" });

    // Main home in the United States 122 days, no income from Canada: no credit, refund $150.
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: morgan.id, answers: { usHomeHalfYear: false, hasCanadianIncome: false, hasCanadianFunds: false, hasCanadianPension: false, hasOtherForeignIncome: false } } }));
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect([lineOf(estimate, "F1040.27a"), lineOf(estimate, "F1040.34")]).toEqual(["0", "150"]);
    expect(year.returns[0]!.steps).toMatchObject({ personal: "done", finish: "done" });
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /livedAbroadPartYear|usHomeHalfYear/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();

    // Stored once, as the answer itself, in the answers table and nowhere else; the usage report is unchanged.
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("livedAbroadPartYear")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual(["answers.livedAbroadPartYear"]);
    expect(await usage()).toBe(counted);
    expect(counted).not.toMatch(/abroad|livedAbroad|usHome/i);
  });
});
