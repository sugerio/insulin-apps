import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { OWNER, startServer, type TestServer } from "../support/server.ts";

// Form 2441, lines 12 and 21 (SUG-14027, Taxi Lead's decision 2): careBenefitsOverPlanOrInWages rewords
// careBenefitsOverPlan, whose No didn't say that box 10 is within the plan and none of it in box 1. A year saved with the
// old answer, the spouse's included, asks the new question before its return is final and prints nothing until then;
// the old one can only be cleared, and saving the new one removes the old one in the same batch. The answer is kept as
// that answer only, in no log line and not in the usage report. People, employers and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const KEY = "2026-us";
const NEW = "careBenefitsOverPlanOrInWages";
const OLD = "careBenefitsOverPlan";
const OVER =
  "Some or all of your dependent care benefits in box 10 are over your plan's exclusion or already in your wages in box 1: Form 2441 then leaves them out of line 12, or enters no more than your plan's maximum on line 21, which this app doesn't work out yet";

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

/** The answer the engine assumes, or No (or none) to a question with no usual answer. */
function usual(question: string, assumed?: string | boolean): string | boolean {
  if (assumed !== undefined) return assumed;
  const type = rules.questions.get(question)!.type;
  return type === "boolean" ? false : type === "choice" ? rules.questions.get(question)!.options![0]! : "0";
}

/** Asked only once the credits can be worked out, which waits for the question about box 10. */
const CREDITS = { priorDisallowedEic: false, priorDisallowedCtc: false, priorDisallowedAotc: false };

/**
 * Ada and Ben Lark, married filing jointly in Florida, with their daughter of 4: each has a W-2 with box 10 (Ada $3,000,
 * Ben $2,000), and the account paid all $5,000 of her care. Every question is answered but the one about box 10.
 */
async function couple() {
  const ada = await json<Person>(server.call("POST", "/api/people", { body: { name: "Ada Lark", relationship: "self", birthDate: "1988-02-02" } }), 201);
  const ben = await json<Person>(server.call("POST", "/api/people", { body: { name: "Ben Lark", relationship: "spouse", birthDate: "1987-06-06" } }), 201);
  const cam = await json<Person>(server.call("POST", "/api/people", { body: { name: "Cam Lark", relationship: "child", birthDate: "2022-03-03" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [ada.id, ben.id, cam.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", `/api/years/${KEY}/personal-info`, {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: [ada, ben].map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })) },
    }),
  );
  for (const [person, wages, box10] of [[ada, "52000", "3000"], [ben, "38000", "2000"]] as const) {
    const boxes = { 1: wages, 2: String(Number(wages) / 10), 3: wages, 4: String(Number(wages) * 0.062), 5: wages, 6: String(Number(wages) * 0.0145), 10: box10 };
    year = await json<TaxYear>(server.call("POST", `/api/years/${KEY}/slips`, { body: { revision: year.revision, personId: person.id, type: "W2", issuer: "Harbor Works", boxes } }), 201);
  }
  const child = { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, cantCareForSelf: false, careExpenses: "5000", careAccountPaid: "5000" };
  year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: cam.id, answers: child } }));
  for (const person of [ada, ben]) {
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: person.id, answers: { hasWages: true, hasValidSSN: true, paidForCare: true, ...CREDITS } } }));
  }
  // The rest as the engine assumes them, and the usual answer to the questions with none, but the one about box 10.
  for (let round = 0; round < 8; round += 1) {
    const estimate = await estimateOf();
    let answered = 0;
    for (const person of estimate.result.people) {
      const given = Object.fromEntries(
        [...person.estimates.map((each): [string, string | boolean] => [each.question, each.assumed]), ...person.missing.map((each): [string, string | boolean] => [each.question, usual(each.question)])].filter(
          ([question]) => question !== NEW && rules.questions.has(question),
        ),
      );
      if (Object.keys(given).length === 0) continue;
      answered += 1;
      year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: person.personId, answers: given } }));
    }
    for (const dependant of estimate.result.dependants) {
      const given = Object.fromEntries([...dependant.estimates.map((each): [string, string | boolean] => [each.question, each.assumed]), ...dependant.missing.map((each): [string, string | boolean] => [each.question, usual(each.question)])]);
      if (Object.keys(given).length === 0) continue;
      answered += 1;
      year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: dependant.dependantId, answers: given } }));
    }
    if (answered === 0) break;
  }
  year = await json<TaxYear>(server.call("POST", `/api/years/${KEY}/slips/confirm`, { body: { revision: year.revision } }));
  return { ada, ben, year };
}

const estimateOf = () => json<Estimate>(server.call("GET", `/api/years/${KEY}/estimate`));
const personOf = (estimate: Estimate, id: string) => estimate.result.people.find((each) => each.personId === id)!;
const lineOf = (estimate: Estimate, personId: string, id: string) => new Evaluation(rules, estimate.input).line(personId, id).value?.toString() ?? null;
/** The rows of both questions, by person: what the answers table holds. */
const stored = async () =>
  (
    await server.db
      .prepare("SELECT person_id AS person, question, value FROM answers WHERE question IN (?, ?) ORDER BY person_id, question")
      .bind(OLD, NEW)
      .all<{ person: string; question: string; value: string }>()
  ).results;
const prints = async (personId: string) => (await server.call("GET", `/api/years/${KEY}/returns/${personId}/forms`)).status;

describe("a year saved with careBenefitsOverPlan, before it was reworded", () => {
  it("asks the reworded question of each spouse with box 10, prints nothing until both answer, and removes each old answer as its new one is saved", async () => {
    let { ada, ben, year } = await couple();
    // Without the question answered, the joint return waits for both spouses.
    let estimate = await estimateOf();
    expect([personOf(estimate, ada.id).missing.map((item) => item.question), personOf(estimate, ben.id).missing.map((item) => item.question)]).toEqual([[NEW], [NEW]]);

    // Each answered No before the rewording (PR #281's words), as a year saved between the two releases holds it.
    const { id: taxYearId } = (await server.db.prepare("SELECT id FROM tax_years").first<{ id: string }>())!;
    for (const person of [ada, ben]) {
      await server.db
        .prepare("INSERT INTO answers (id, org_id, tax_year_id, person_id, question, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)")
        .bind(`before-the-rewording-${person.id}`, OWNER.email, taxYearId, person.id, OLD, "false")
        .run();
    }
    year = await json<TaxYear>(server.call("GET", `/api/years/${KEY}`));

    // The old No is read by nothing: each spouse is asked again, Credits is still to do, and nothing prints.
    estimate = await estimateOf();
    for (const person of [ada, ben]) {
      expect(personOf(estimate, person.id).missing.map((item) => item.question)).toEqual([NEW]);
      expect(personOf(estimate, person.id).questions).not.toContain(OLD);
      expect(personOf(estimate, person.id).unhandled).toEqual([]);
    }
    expect(personOf(estimate, ada.id).lines.find((line) => line.id === "F1040.24")!.status).toBe("missing");
    // One joint return, the person preparing's.
    expect(year.returns.map((each) => each.steps.credits)).toEqual(["todo"]);
    expect(await prints(ada.id)).toBe(409);

    // The old question can't be answered any more, only cleared.
    const reworded = await server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: ada.id, answers: { [OLD]: false } } });
    expect(reworded.status).toBe(400);
    expect(((await reworded.json()) as { error: { issues: unknown[] } }).error.issues).toEqual([{ path: `answers.${OLD}`, message: `Reworded: answer ${NEW} instead` }]);

    // Ada answers No: her old answer goes in the same batch, Ben's stays, and the joint return still waits for his.
    const logged = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) => vi.spyOn(console, method));
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: ada.id, answers: { [NEW]: false } } }));
    expect(await stored()).toEqual(
      [
        { person: ada.id, question: NEW, value: "false" },
        { person: ben.id, question: OLD, value: "false" },
      ].sort((a, b) => a.person.localeCompare(b.person)),
    );
    estimate = await estimateOf();
    expect([personOf(estimate, ada.id).missing, personOf(estimate, ben.id).missing.map((item) => item.question)]).toEqual([[], [NEW]]);
    expect(await prints(ada.id)).toBe(409);

    // Ben answers No too: line 12 is both spouses' box 10 together, and the return prints.
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: ben.id, answers: { [NEW]: false } } }));
    expect((await stored()).map((row) => row.question)).toEqual([NEW, NEW]);
    estimate = await estimateOf();
    expect(estimate.result.people.flatMap((person) => [...person.missing, ...person.unhandled])).toEqual([]);
    expect([lineOf(estimate, ada.id, "US.careBox10"), lineOf(estimate, ada.id, "F2441.12")]).toEqual(["5000", "5000"]);
    expect(year.returns.map((each) => each.steps.credits)).toEqual(["done"]);
    expect(await usage()).toBe(counted);
    expect(await prints(ada.id)).toBe(200);

    // A Yes is refused: nothing prints.
    year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: ada.id, answers: { [NEW]: true } } }));
    estimate = await estimateOf();
    expect(personOf(estimate, ada.id).unhandled).toEqual([OVER]);
    expect(await prints(ada.id)).toBe(409);

    // Nothing logged the question, and only the answers table holds it.
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes("careBenefits"))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map(
      (each) => each.name,
    );
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("careBenefitsOverPlan")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual([`answers.${NEW}`, `answers.${NEW}`]);
    expect(counted.toLowerCase()).not.toMatch(/care|benefit|answer/);
  }, 120_000);
});
