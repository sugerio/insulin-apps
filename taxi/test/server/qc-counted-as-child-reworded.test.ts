import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";
import { OWNER, startServer, type TestServer } from "../support/server.ts";

// Quebec's work premium (TP-1 line 456; SUG-14394, Taxi Lead's decision on SUG-14383): whether someone counted you as
// their child is a choice with no default, qcCountedAsChildChoice, that rewords PR #302's yes/no qcCountedAsChild. A
// yes/no card left off Credits is saved as No, which kept the premium, so a stored answer to the old one may be a No
// nobody gave: it is read by nothing, it can only be cleared, and saving the choice removes it in the same batch. The
// choice stores "yes" or "no" only, with the year's return, in no log line and not in the usage report. The person and
// amounts are the golden case's (test/golden/ca-2026/qc.json), fictional.

const KEY = "2026-ca";
const NEW = "qcCountedAsChildChoice";
const OLD = "qcCountedAsChild";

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

/** Noah, who turned 18 on December 9, 2026 in Quebec, with $10,000 of work income: every answer but the choice. */
async function noah() {
  const golden = goldenInput("ca-2026/qc-work-premium-turned-18-in-december");
  const [adult] = golden.people;
  const self = await json<Person>(server.call("POST", "/api/people", { body: { name: adult!.name, relationship: "self", birthDate: adult!.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "ca", people: [self.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", `/api/years/${KEY}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: self.id, province: "QC", residentAllYear: true }] } }),
  );
  for (const slip of golden.slips) {
    year = await json<TaxYear>(server.call("POST", `/api/years/${KEY}/slips`, { body: { revision: year.revision, personId: self.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = Object.fromEntries(Object.entries(golden.answers.p1!).filter(([id]) => id !== NEW));
  year = await json<TaxYear>(server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId: self.id, answers: { ...answers, qcWorkPremiumStatus: "yes" } } }));
  return { self, year };
}

const estimateOf = () => json<Estimate>(server.call("GET", `/api/years/${KEY}/estimate`));
const lineOf = (estimate: Estimate, id: string) => {
  const { value, status } = new Evaluation(rulesFor("ca", 2026)!, estimate.input).line(estimate.result.people[0]!.personId, id);
  return { value: value?.toString() ?? null, status };
};
/** The rows of both questions: what the answers table holds. */
const stored = async () =>
  (await server.db.prepare("SELECT question, value FROM answers WHERE question IN (?, ?) ORDER BY question").bind(OLD, NEW).all<{ question: string; value: string }>()).results;
const save = (year: TaxYear, personId: string, answers: Record<string, unknown>) => server.call("PUT", `/api/years/${KEY}/answers`, { body: { revision: year.revision, personId, answers } });
const issuesOf = async (response: Response) => {
  expect(response.status).toBe(400);
  return ((await response.json()) as { error: { issues: unknown[] } }).error.issues;
};

describe("whether someone counted you as their child, reworded as a choice (SUG-14394)", () => {
  it("leaves line 456 missing until the choice is made, refuses the old yes/no, and removes it when the choice is saved", async () => {
    let { self, year } = await noah();
    // Unanswered: the TP-1 waits for it, and nothing is stored for it.
    let estimate = await estimateOf();
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual([NEW]);
    expect(lineOf(estimate, "TP1.456").status).toBe("missing");
    expect(await stored()).toEqual([]);

    // The old yes/no can't be answered any more, Yes or No, only cleared.
    for (const value of [false, true]) {
      expect(await issuesOf(await save(year, self.id, { [OLD]: value }))).toEqual([{ path: `answers.${OLD}`, message: `Reworded: answer ${NEW} instead` }]);
    }
    year = await json<TaxYear>(save(year, self.id, { [OLD]: null }));
    // The choice takes only its options.
    for (const value of [false, "unsure", ""]) {
      expect(await issuesOf(await save(year, self.id, { [NEW]: value }))).toEqual([{ path: `answers.${NEW}`, message: "Choose one of yes, no" }]);
    }

    // A No stored to the old yes/no (as PR #302's Credits page saved a card left off the return) is read by nothing.
    const { id: taxYearId } = (await server.db.prepare("SELECT id FROM tax_years").first<{ id: string }>())!;
    await server.db
      .prepare("INSERT INTO answers (id, org_id, tax_year_id, person_id, question, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)")
      .bind("before-the-rewording", OWNER.email, taxYearId, self.id, OLD, "false")
      .run();
    year = await json<TaxYear>(server.call("GET", `/api/years/${KEY}`));
    estimate = await estimateOf();
    expect(estimate.result.people[0]!.missing.map((item) => item.question)).toEqual([NEW]);
    expect(estimate.result.people[0]!.questions).not.toContain(OLD);
    expect(lineOf(estimate, "TP1.456").status).toBe("missing");

    // No: the old answer goes in the same batch, and line 456 is the premium.
    const logged = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) => vi.spyOn(console, method));
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    year = await json<TaxYear>(save(year, self.id, { [NEW]: "no" }));
    expect(await stored()).toEqual([{ question: NEW, value: '"no"' }]);
    estimate = await estimateOf();
    expect(estimate.result.people[0]!.missing).toEqual([]);
    expect(lineOf(estimate, "TP1.456")).toMatchObject({ value: "881.6", status: "complete" });

    // Yes: no premium.
    year = await json<TaxYear>(save(year, self.id, { [NEW]: "yes" }));
    expect(await stored()).toEqual([{ question: NEW, value: '"yes"' }]);
    expect(lineOf(await estimateOf(), "TP1.456")).toMatchObject({ value: "0", status: "complete" });
    expect(await usage()).toBe(counted);

    // Cleared: unanswered again, and nothing stored.
    year = await json<TaxYear>(save(year, self.id, { [NEW]: null }));
    expect(await stored()).toEqual([]);
    expect(lineOf(await estimateOf(), "TP1.456").status).toBe("missing");

    // Nothing logged the question, and only the answers table held it.
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes("qcCountedAsChild"))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    year = await json<TaxYear>(save(year, self.id, { [NEW]: "no" }));
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map(
      (each) => each.name,
    );
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("qcCountedAsChild")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual([`answers.${NEW}`]);
    expect(counted.toLowerCase()).not.toMatch(/counted|child|answer/);
  }, 120_000);
});
