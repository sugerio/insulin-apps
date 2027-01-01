import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The Roth IRA answer (incident SUG-8916 D2; Chengjun Yuan's conditions of 2026-12-19 and 2026-12-25): asked of
// everyone asked about a traditional IRA, its own saved answer, with no default, so a return saved before it was asked
// (with a No about a traditional IRA) has it still to answer and is finished only once it is; stored as that answer only
// (no copy in another table), never written to a log, and not in the usage report.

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

/** Every answer a finished 2025 return in Florida asked before the Roth IRA question was: a No to the traditional one. */
const BEFORE = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" };

describe("the Roth IRA answer", () => {
  it("is asked of a return saved with a No about a traditional IRA, which is finished only once it is answered", async () => {
    const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" } }), 201);
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "FL", residentAllYear: true }] } }));
    const boxes = { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580" };
    year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips", { body: { revision: year.revision, personId: alex.id, type: "W2", issuer: "Acme Tools", boxes } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: alex.id, answers: BEFORE } }));
    year = await json<TaxYear>(server.call("POST", "/api/years/2025-us/slips/confirm", { body: { revision: year.revision } }));

    // The No about a traditional IRA doesn't answer it: Deductions and Finish are still to do, and nothing reads it as 0.
    const line = (from: Estimate, id: string) => from.result.people[0]!.lines.find((each) => each.id === id)!;
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"));
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual(["hasRothContribution"]);
    expect([line(estimate, "F1040.24").status, line(estimate, "F1040.34").value]).toEqual(["missing", null]);
    expect(year.returns[0]!.steps).toMatchObject({ income: "done", deductions: "todo", credits: "done", confirm: "done", finish: "todo" });
    expect((await server.call("GET", `/api/years/2025-us/returns/${alex.id}/forms`)).status).toBe(409);

    // Answered No, the return is finished, with the same lines as before the question was asked.
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: alex.id, answers: { hasRothContribution: false, hasSaverContributions: false } } }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"));
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect([line(estimate, "F1040.24").value, line(estimate, "F1040.34").value]).toEqual(["2675", "825"]);
    expect(year.returns[0]!.steps).toMatchObject({ deductions: "done", finish: "done" });

    // A Yes asks the amount, and the return waits for it.
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: alex.id, answers: { hasRothContribution: true } } }));
    estimate = await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"));
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual(["rothContribution"]);
    expect(year.returns[0]!.steps).toMatchObject({ deductions: "todo", finish: "todo" });

    // The amount is kept as its answer and nowhere else, no log line holds it, and the usage report counts nothing of it.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025-us/answers", { body: { revision: year.revision, personId: alex.id, answers: { rothContribution: "1234.56" } } }));
    expect(year.returns[0]!.steps).toMatchObject({ deductions: "done", finish: "done" });
    await json<Estimate>(server.call("GET", "/api/years/2025-us/estimate"));
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes("1234.56"))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("1234.56")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual(["answers.rothContribution"]);
    expect(await usage()).toBe(counted);
    expect(counted.toLowerCase()).not.toMatch(/roth|ira|answer/);
  });
});
