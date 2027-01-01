import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { startServer, type TestServer } from "../support/server.ts";

// The amount paid with an extension request (SUG-8973; Chengjun Yuan's approval of 2026-12-25 on SUG-8913, card
// 3a090758, with the stored-data conditions of 2026-12-19 on SUG-4212): one amount, asked once per return (a joint
// return's of the person preparing, each separate return's of its own person), saved through the answers route as that
// answer only (no copy in another table), never written to a log, and not in the usage report. Schedule 3 line 10, which
// line 15 carries to Form 1040 line 31.

const rules = rulesFor("us", 2026)!;
const KEY = "2026-us";

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000 });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** Every answer a finished 2026 return of a Florida employee asks, but the amount paid with an extension request. */
const ANSWERS = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0" };

/** Alex and Sam, married filing jointly in Florida, each with a W-2, every answer given but the extension payment. */
async function couple() {
  const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1985-02-02" } }), 201);
  const sam = await json<Person>(server.call("POST", "/api/people", { body: { name: "Sam Rivera", relationship: "spouse", birthDate: "1986-06-06" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [alex.id, sam.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", `/api/years/${KEY}/personal-info`, {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: [alex, sam].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })) },
    }),
  );
  for (const [person, wages] of [[alex, "60000"], [sam, "30000"]] as const) {
    const boxes = { 1: wages, 2: String(Number(wages) / 10), 4: String(Number(wages) * 0.062), 5: wages, 6: String(Number(wages) * 0.0145) };
    year = await json<TaxYear>(server.call("POST", `/api/years/${KEY}/slips`, { body: { revision: year.revision, personId: person.id, type: "W2", issuer: "Acme Tools", boxes } }), 201);
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: person.id, answers: ANSWERS } }));
  }
  year = await json<TaxYear>(server.call("POST", `/api/years/${KEY}/slips/confirm`, { body: { revision: year.revision } }));
  return { alex, sam, year };
}

const estimateOf = () => json<Estimate>(server.call("GET", `/api/years/${KEY}/estimate`));
const personOf = (estimate: Estimate, id: string) => estimate.result.people.find((each) => each.personId === id)!;
/** A line of a return as the year's estimate works it out, as the page does from the estimate's input. */
const lineOf = (estimate: Estimate, personId: string, id: string) => new Evaluation(rules, estimate.input).line(personId, id).value?.toString() ?? null;
const resultLine = (estimate: Estimate, personId: string, id: string) => personOf(estimate, personId).lines.find((each) => each.id === id)!;
/** The refund less the amount owed. */
const netOf = (estimate: Estimate, personId: string) => Number(resultLine(estimate, personId, "F1040.34").value) - Number(resultLine(estimate, personId, "F1040.37").value);

describe("the amount paid with an extension request, through the answers route", () => {
  it("is asked once on a joint return, saved as that answer only, and counted once on line 10, 15 and Form 1040 line 31", async () => {
    let { alex, sam, year } = await couple();
    // Asked of the person preparing, for the couple, as an estimate of none until answered; never of the spouse.
    let estimate = await estimateOf();
    expect(personOf(estimate, alex.id).questions).toContain("extensionPayment");
    expect(personOf(estimate, sam.id).questions).not.toContain("extensionPayment");
    expect(personOf(estimate, alex.id).estimates).toEqual([{ question: "extensionPayment", ask: "Paid with an extension request (Form 4868 or Form 2350)", assumed: "0" }]);
    expect(year.returns[0]!.steps).toMatchObject({ credits: "todo", finish: "todo" });
    const paidBefore = Number(resultLine(estimate, alex.id, "F1040.33").value);
    const netBefore = netOf(estimate, alex.id);

    // Every console method, from the first request that carries an amount to the last: no log line holds it.
    const logged = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) => vi.spyOn(console, method));
    const leaked = (amount: string) => logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes(amount));

    // A malformed amount is refused, naming the field.
    const refused = await json<{ error: { code: string; issues: { path: string; message: string }[] } }>(
      server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: alex.id, answers: { extensionPayment: "12.345" } } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "answers.extensionPayment", message: "Enter an amount like 1234.56" }]);

    // Saved: the year's steps are done, the answer is stored, and the lines take it once.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: alex.id, answers: { extensionPayment: "1234.56" } } }));
    expect(year.returns[0]!.steps).toMatchObject({ credits: "done", finish: "done" });
    estimate = await estimateOf();
    expect(estimate.input.answers[alex.id]).toMatchObject({ extensionPayment: "1234.56" });
    expect(personOf(estimate, alex.id).estimates).toEqual([]);
    expect(["S3.10", "S3.15", "F1040.31"].map((id) => lineOf(estimate, alex.id, id))).toEqual(["1234.56", "1234.56", "1234.56"]);
    expect(Number(resultLine(estimate, alex.id, "F1040.33").value) - paidBefore).toBeCloseTo(1234.56, 2);
    expect(resultLine(estimate, alex.id, "F1040.33").status).toBe("complete");
    expect(netOf(estimate, alex.id) - netBefore).toBeCloseTo(1234.56, 2);

    // It is stored as its answer and nowhere else, and the usage report counts nothing of it.
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("1234.56")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual(["answers.extensionPayment"]);
    expect(await usage()).toBe(counted);
    expect(counted.toLowerCase()).not.toMatch(/extension|4868|answer/);

    // A spouse's own answer, saved on a joint return, isn't added beside the couple's.
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: sam.id, answers: { extensionPayment: "500" } } }));
    estimate = await estimateOf();
    expect(lineOf(estimate, alex.id, "F1040.31")).toBe("1234.56");

    // Filed separately, each return asks its own and takes its own: the couple's answer isn't on both.
    year = await json<TaxYear>(
      server.call("PUT", `/api/years/${KEY}/personal-info`, {
        body: { revision: year.revision, maritalStatus: "married", filingStatus: "separate", adults: [alex, sam].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })) },
      }),
    );
    estimate = await estimateOf();
    expect([alex, sam].map((each) => personOf(estimate, each.id).questions.includes("extensionPayment"))).toEqual([true, true]);
    expect([lineOf(estimate, alex.id, "F1040.31"), lineOf(estimate, sam.id, "F1040.31")]).toEqual(["1234.56", "500"]);

    // Cleared, the answer's row is gone, and the return asks it again.
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: alex.id, answers: { extensionPayment: null } } }));
    const left = await server.db.prepare("SELECT question FROM answers WHERE question = 'extensionPayment' AND person_id = ?").bind(alex.id).all();
    expect(left.results).toEqual([]);
    estimate = await estimateOf();
    expect(personOf(estimate, alex.id).estimates.map((each) => each.question)).toEqual(["extensionPayment"]);
    expect([leaked("12.345"), leaked("1234.56"), leaked('"500"')]).toEqual([[], [], []]);
    for (const spy of logged) spy.mockRestore();
  });
});
