import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The two amounts asked about box 2a of a Form 1099-R with code G (incident SUG-8916 D3; Chengjun Yuan's answer to card
// 7351a7ae and conditions of 2026-12-19): New York's line 26 part from a government plan (nyGovernmentRothRollover) and
// the part rolled into a Roth IRA (rothIraRollover). Each is asked only where it changes the return, with no default, so
// a return saved before it was asked has it still to answer and doesn't print; a blank is never taken as 0; and each is
// stored as that answer only (no copy in another table), never written to a log, and not in the usage report.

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

/**
 * Every answer a finished 2025 return asked before these two were: a New York resident outside New York City with a
 * $4,000 Roth IRA contribution, whose plan rolled $20,000 into a Roth IRA (code G).
 */
const BEFORE = {
  hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false,
  hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: true, indirectRollover: false, hasSocialSecurity: false,
  hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false,
  livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false,
  earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: true, rothContribution: "4000", hasItemized: false,
  canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0", paidForCare: false,
  livedInNewYorkAllYear: true, nyLocality: "elsewhere", nycLivingQuarters: false, yonkersLivingQuarters: false, nySalesTax: "0", nyEstimatedPayments: "0", nyPublicRetirement: "0", nyOtherAdditions: false,
  nyOtherSubtractions: false, nyGovernmentPension: "0", ny529: "0", nyRealPropertyCredit: false, nyTuitionPaid: false,
};

describe("the code G amounts for New York's line 26 and the Roth IRA modified AGI", () => {
  it("are asked of a return saved before them, which waits for both; a blank stays unanswered; each is kept as its answer only", async () => {
    const glen = await json<Person>(server.call("POST", "/api/people", { body: { name: "Glen Park", relationship: "self", birthDate: "1964-03-03" } }), 201);
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [glen.id] } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: glen.id, province: "NY", residentAllYear: true }] } }));
    const w2 = { 1: "140000", 2: "25000", 4: "8680", 5: "140000", 6: "2030", 15: "NY", 16: "140000", 17: "7000" };
    year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips", { body: { revision: year.revision, personId: glen.id, type: "W2", issuer: "Acme Tools", boxes: w2 } }), 201);
    const rollover = { 1: "20000", "2A": "20000", 7: "G" };
    year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips", { body: { revision: year.revision, personId: glen.id, type: "R", issuer: "Thrift Savings Plan", boxes: rollover } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: glen.id, answers: BEFORE } }));
    year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips/confirm", { body: { revision: year.revision } }));

    // Both are asked (New York with taxable code G; a Roth contribution with a modified AGI of $160,000 over $150,000),
    // and nothing reads either as 0: Income and Deductions are still to do, and nothing prints.
    const asked = ["nyGovernmentRothRollover", "rothIraRollover"];
    const line = (from: Estimate, id: string) => from.result.people[0]!.lines.find((each) => each.id === id);
    const missing = async () => (await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"))).result.people[0]!.missing.map((item) => item.question).sort();
    expect(await missing()).toEqual(asked);
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"));
    expect(line(estimate, "F1040.24")!.status).toBe("missing");
    expect(year.returns[0]!.steps).toMatchObject({ income: "todo", deductions: "todo", finish: "todo" });
    expect((await server.call("GET", `/api/years/2025-us/returns/${glen.id}/forms`)).status).toBe(409);

    // A blank isn't an amount: refused, and both still unanswered.
    const refused = await server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: glen.id, answers: { nyGovernmentRothRollover: "", rothIraRollover: "" } } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { issues: { path: string }[] } }).error.issues.map((issue) => issue.path).sort()).toEqual(["answers.nyGovernmentRothRollover", "answers.rothIraRollover"]);
    expect(await missing()).toEqual(asked);

    // An explicit 0 answers both; clearing one leaves it unanswered again, not 0.
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: glen.id, answers: { nyGovernmentRothRollover: "0", rothIraRollover: "0" } } }));
    expect(await missing()).toEqual([]);
    expect(year.returns[0]!.steps).toMatchObject({ income: "done", deductions: "done" });
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: glen.id, answers: { rothIraRollover: null } } }));
    expect(await missing()).toEqual(["rothIraRollover"]);
    expect(year.returns[0]!.steps).toMatchObject({ income: "done", deductions: "todo", finish: "todo" });
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: glen.id, answers: { nyGovernmentRothRollover: null } } }));
    expect(await missing()).toEqual(asked);
    expect(year.returns[0]!.steps).toMatchObject({ income: "todo", deductions: "todo", finish: "todo" });
    expect((await server.call("GET", `/api/years/2025-us/returns/${glen.id}/forms`)).status).toBe(409);

    // The amounts are kept as their answers and nowhere else, no log line holds them, and the usage report counts nothing
    // of them.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: glen.id, answers: { nyGovernmentRothRollover: "12345.67", rothIraRollover: "19876.54" } } }));
    expect(year.returns[0]!.steps).toMatchObject({ income: "done", deductions: "done" });
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"));
    // Line 26 takes $12,346 off the $160,000 federal AGI for New York, and the Roth modified AGI, $140,123.46, is under $150,000.
    expect([line(estimate, "IT201.33")!.value, line(estimate, "F1040.24")!.status, estimate.result.people[0]!.unhandled]).toEqual(["147654", "complete", []]);
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /12345\.67|19876\.54/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (/12345\.67|19876\.54/.test(JSON.stringify(row))) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding.sort()).toEqual(["answers.nyGovernmentRothRollover", "answers.rothIraRollover"]);
    expect(await usage()).toBe(counted);
    expect(counted.toLowerCase()).not.toMatch(/roth|rollover|answer/);
    // Answered, the return prints.
    expect((await server.call("GET", `/api/years/2025-us/returns/${glen.id}/forms`)).status).toBe(200);
  }, 60_000);
});
