import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// New York's IT-196 answers and the foreign real estate tax California reads too (SUG-9144, Fix D of incident SUG-9136;
// Chengjun Yuan's approval of SUG-9138's Q4 and its card 1264c0f1, with conditions): each is asked only where it changes
// the return, the server refuses an amount below 0 (not only the page), long-term care premiums over the medical
// expenses hold the New York return until corrected, and no answer goes in a log line or the usage report.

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

/** us-2026's ny-itemized-long-term-care.json: a New Yorker of 65 with $12,000 of medical expenses, $3,000 of them premiums. */
const CASE = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/ny-itemized-long-term-care.json"), "utf8")) as {
  input: { people: { birthDate: string }[]; answers: { p1: Record<string, string | boolean> }; slips: { type: string; issuer: string; boxes: Record<string, string> }[] };
};
const NEW = ["itemLongTermCare", "nyPropertyTaxCredits", "foreignRealEstateTax"];

describe("New York's and California's itemized deduction answers", () => {
  it("are asked only where they change the return, refused below 0 or over their whole, and kept out of logs and usage", async () => {
    const ida = await json<Person>(server.call("POST", "/api/people", { body: { name: "Ida Lane", relationship: "self", birthDate: CASE.input.people[0]!.birthDate } }), 201);
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [ida.id] } }), 201);
    const livingIn = async (province: string) => {
      year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: ida.id, province, residentAllYear: true }] } }));
    };
    await livingIn("NY");
    for (const slip of CASE.input.slips) {
      year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ida.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
    }
    const before = Object.fromEntries(Object.entries(CASE.input.answers.p1).filter(([id]) => !NEW.includes(id)));
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ida.id, answers: before } }));
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));

    const estimate = async () => json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const asked = async () => {
      const person = (await estimate()).result.people[0]!;
      return [...person.missing, ...person.estimates].map((item) => item.question).filter((id) => NEW.includes(id)).sort();
    };
    const save = (answers: Record<string, string>) => server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ida.id, answers } });
    const line = (from: Estimate, id: string) => from.result.people[0]!.lines.find((each) => each.id === id);

    // In New York, itemizing with medical expenses over Schedule A's floor and real estate tax: all three.
    expect(await asked()).toEqual(NEW.slice().sort());
    expect(year.returns[0]!.steps).toMatchObject({ deductions: "todo" });
    // The server refuses an amount below 0 for each, whatever the page does.
    for (const id of NEW) {
      const refused = await save({ [id]: "-1" });
      expect(refused.status, id).toBe(400);
      expect(((await refused.json()) as { error: { issues: unknown[] } }).error.issues).toEqual([{ path: `answers.${id}`, message: "Enter an amount like 1234.56" }]);
    }
    // Premiums over the $12,000 of medical expenses they are part of: saved, but the New York return refuses them.
    year = await json<TaxYear>(save({ itemLongTermCare: "12000.01", nyPropertyTaxCredits: "0", foreignRealEstateTax: "0" }));
    expect((await estimate()).result.people[0]!.unhandled).toEqual([
      "Your premiums for long-term care insurance are more than your medical and dental expenses: they are a part of them. Check the amount on Deductions",
    ]);
    expect((await server.call("GET", `/api/years/2026-us/returns/${ida.id}/forms`)).status).not.toBe(200);

    // Within it: subtraction F, and the return prints. No log line holds the amounts, each is kept as its answer only,
    // and the usage report counts nothing of them.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(save({ itemLongTermCare: "3000.17", nyPropertyTaxCredits: "100.29", foreignRealEstateTax: "400.37" }));
    const now = await estimate();
    // IT-196 line 6, $8,500 less $100, and line 8, $400, in whole dollars; line 41, $4,000 and .2500 of Schedule A line
    // 4's $6,000: line 49 is $11,300, off New York AGI of $80,000.
    expect([line(now, "IT201.33")!.value, line(now, "IT201.38")!.value]).toEqual(["80000", "68700"]);
    expect([now.result.people[0]!.missing, now.result.people[0]!.unhandled]).toEqual([[], []]);
    expect(year.returns[0]!.steps).toMatchObject({ deductions: "done" });
    expect(await usage()).toBe(counted);
    expect((await server.call("GET", `/api/years/2026-us/returns/${ida.id}/forms`)).status).toBe(200);
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /3000\.17|100\.29|400\.37/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (/3000\.17|100\.29|400\.37/.test(JSON.stringify(row))) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding.sort()).toEqual(["answers.foreignRealEstateTax", "answers.itemLongTermCare", "answers.nyPropertyTaxCredits"]);
    expect(counted.toLowerCase()).not.toMatch(/premium|care|star|foreign|real estate|answer/);

    // In California, only the foreign real estate tax; in Texas, none of them.
    await livingIn("CA");
    expect((await estimate()).result.people[0]!.questions.filter((id) => NEW.includes(id))).toEqual(["foreignRealEstateTax"]);
    await livingIn("TX");
    expect((await estimate()).result.people[0]!.questions.filter((id) => NEW.includes(id))).toEqual([]);
  }, 60_000);
});
