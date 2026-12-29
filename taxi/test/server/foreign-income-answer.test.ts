import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Income from Canada or another country for someone in a state on December 31 (SUG-11455, incident SUG-11449; figures
// SUG-11454): a yes/no of each adult in a state, approved by Taxi Lead under the owner's conditions (taxi-routine §4),
// whose Yes asks the Canadian income card (its existing amounts, approved by Chengjun Yuan on SUG-11449), the pensions,
// the funds and the other income from outside the United States. The answer is stored as itself only (no copy in
// another table), never written to a log, and not in the usage report. People, employers and amounts are fictional.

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

/** The answers that are a choice, not a yes/no. */
const CHOICES = { died: "no", qualifyingChildOfOther: "no", estimatedPayments: "0", extensionPayment: "0" };

/** Riley Quinn, single, in Florida all of 2026, with a W-2 of $52,000 and $5,000 withheld, every other question answered No. */
async function florida(): Promise<{ riley: Person; year: TaxYear }> {
  const riley = await json<Person>(server.call("POST", "/api/people", { body: { name: "Riley Quinn", relationship: "self", birthDate: "1981-03-14" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [riley.id] } }), 201);
  const path = `/api/years/${year.key}`;
  year = await json<TaxYear>(server.call("PUT", `${path}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: riley.id, province: "FL", residentAllYear: true }] } }));
  const boxes = { 1: "52000", 2: "5000", 3: "52000", 4: "3224", 5: "52000", 6: "754" };
  year = await json<TaxYear>(server.call("POST", `${path}/slips`, { body: { revision: year.revision, personId: riley.id, type: "W2", issuer: "Harbor Logistics Inc.", boxes } }), 201);
  year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: { hasWages: true, hasValidSSN: true, livedAbroadPartYear: false, ...CHOICES } } }));
  for (let round = 0; round < 6; round += 1) {
    const person = (await json<Estimate>(server.call("GET", `${path}/estimate`))).result.people[0]!;
    const assumed = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, false])]);
    if (Object.keys(assumed).length === 0) break;
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: assumed } }));
  }
  year = await json<TaxYear>(server.call("POST", `${path}/slips/confirm`, { body: { revision: year.revision } }));
  return { riley, year };
}

const person = (estimate: Estimate) => estimate.result.people[0]!;
/** A line of the return, worked out from the engine input the server gives: its stored answers and slips. */
const lineOf = (estimate: Estimate, id: string) => new Evaluation(rulesFor("us", 2026)!, estimate.input).line(person(estimate).personId, id).value?.toString() ?? null;
const CARD = ["hasCanadianIncome", "hasCanadianPension", "hasCanadianFunds", "hasOtherForeignIncome"];
const NO_CARD = { hasCanadianIncome: false, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false };
/** The card's amounts, as the figures' golden case us-resident-canadian-interest enters them (US$1,200 of interest, no tax). */
const INTEREST = {
  hasCanadianIncome: true, canadianWages: "0", canadianWagesTax: "0", canadianInterest: "1200", canadianDividends: "0",
  canadianQualifiedDividends: "0", canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", hasForeignAccounts: true,
};
const TREATY =
  "For ordinary portfolio dividends and interest paid to a U.S. resident, Canada's tax is at most 15% of the dividends and nothing on the interest (Canada–US tax treaty, Articles X and XI): what Canada withheld above that isn't credited on Form 1116, and can be claimed back from the CRA. Enter only the tax the treaty allows. This app doesn't work out Canada's tax on other income";

describe("income from Canada or another country, for someone in a state all year", () => {
  it("asks the card only after a Yes, takes its income, and is stored as its answer only, in no log and no usage count", async () => {
    let { riley, year } = await florida();
    const path = `/api/years/${year.key}`;
    // No: none of the card is asked, and the return is finished as before.
    let estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.input.answers[riley.id]).toMatchObject({ hasForeignIncomeOrFunds: false });
    expect(person(estimate).questions).toContain("hasForeignIncomeOrFunds");
    expect(person(estimate).questions.filter((id) => CARD.includes(id))).toEqual([]);
    expect(person(estimate).missing).toEqual([]);
    expect([lineOf(estimate, "F1040.2b"), lineOf(estimate, "F1040.11a")]).toEqual(["0", "52000"]);
    expect(year.returns[0]!.steps).toMatchObject({ finish: "done" });

    // A value that isn't yes or no is refused, naming the answer.
    const wrong = await server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: { hasForeignIncomeOrFunds: "maybe" } } });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(await wrong.json())).toContain("hasForeignIncomeOrFunds");

    // Yes, saved with the logs watched: the card, the pensions, the funds and the other income are asked, and Income
    // waits for them.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: { hasForeignIncomeOrFunds: true } } }));
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(estimate.input.answers[riley.id]).toMatchObject({ hasForeignIncomeOrFunds: true });
    expect(person(estimate).questions).toEqual(expect.arrayContaining(CARD));
    expect(year.returns[0]!.steps).toMatchObject({ finish: "todo" });

    // US$1,200 of interest from a savings account in Canada, no Canadian tax: line 2b, no Form 1116 (golden case 1).
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: { ...NO_CARD, ...INTEREST } } }));
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(person(estimate).missing).toEqual([]);
    expect(person(estimate).unhandled).toEqual([]);
    expect(["F1040.2b", "F1040.11a", "F1040.16", "F1040.34"].map((id) => lineOf(estimate, id))).toEqual(["1200", "53200", "4207", "793"]);
    expect(year.returns[0]!.steps).toMatchObject({ finish: "done" });
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /hasForeignIncomeOrFunds|canadianInterest/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();

    // Stored once, as the answer itself, in the answers table and nowhere else; the usage report is unchanged.
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("hasForeignIncomeOrFunds")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual(["answers.hasForeignIncomeOrFunds"]);
    expect(await usage()).toBe(counted);
    expect(counted).not.toMatch(/foreign|canadian/i);
  });

  it("credits Canada's 15% on dividends on Form 1116, and refuses more, saying what to enter", async () => {
    let { riley, year } = await florida();
    const path = `/api/years/${year.key}`;
    const dividends = (tax: string) => ({ ...NO_CARD, ...INTEREST, hasForeignIncomeOrFunds: true, canadianInterest: "0", canadianDividends: "4000", canadianQualifiedDividends: "4000", canadianInvestmentTax: tax });
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: dividends("600") } }));
    let estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    // Form 1116 asks about an earlier year's loss account; No.
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: { foreignLossAccount: false } } }));
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(person(estimate).missing).toEqual([]);
    expect(person(estimate).unhandled).toEqual([]);
    // W-2 $52,000 and US$4,000 of qualified dividends with US$600 of Canada's tax (15%): Form 1116's passive category
    // credits it up to its limit, the U.S. tax on that income.
    expect(["F1040.3b", "F1040.11a", "US.form1116", "F1116P.9", "F1116P.24", "S3.1"].map((id) => lineOf(estimate, id))).toEqual(["4000", "56000", "1", "600", "290.1", "290.1"]);
    // 25% withheld: refused, telling them to enter the treaty's rate.
    year = await json<TaxYear>(server.call("PUT", `${path}/answers`, { body: { revision: year.revision, personId: riley.id, answers: { canadianInvestmentTax: "1000" } } }));
    estimate = await json<Estimate>(server.call("GET", `${path}/estimate`));
    expect(person(estimate).unhandled).toEqual([TREATY]);
    expect(year.returns[0]!.steps).toMatchObject({ finish: "todo" });
  });
});
