import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { OWNER, startServer, type TestServer } from "../support/server.ts";

// New York's line 29 answers (SUG-9141, Fix B of incident SUG-9136; Chengjun Yuan's approval of SUG-9138's Q4, with
// conditions): an answer to the old question for someone who turned 59½ in the year (nyPensionAfter59) isn't read as the
// qualifying part, so the return asks the reworded one again and doesn't print until it is answered, and saving it
// removes the old one; the server refuses a share over 100% and a return whose qualifying part is more than its whole;
// and no answer goes in a log line or the usage report.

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

/** us-2026's ny-turned-59-in-2026.json: a New Yorker who turned 59½ in 2026, with a $15,000 IRA distribution, $6,000 of it after that day. */
const CASE = JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/ny-turned-59-in-2026.json"), "utf8")) as {
  input: { people: { birthDate: string }[]; answers: { p1: Record<string, string | boolean> }; slips: { type: string; issuer: string; boxes: Record<string, string> }[] };
};

describe("New York's line 29 answers", () => {
  it("ask the reworded question of a return with the old answer, which goes once it is answered; refuse what doesn't fit; and stay out of logs and usage", async () => {
    const mo = await json<Person>(server.call("POST", "/api/people", { body: { name: "Mo Park", relationship: "self", birthDate: CASE.input.people[0]!.birthDate } }), 201);
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [mo.id] } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: mo.id, province: "NY", residentAllYear: true }] } }));
    for (const slip of CASE.input.slips) {
      year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: mo.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
    }
    const { nyQualifyingAfter59: _, ...before } = CASE.input.answers.p1;
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: before } }));
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
    // The old question can't be answered any more, only cleared.
    const reworded = await server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: { nyPensionAfter59: "6000" } } });
    expect(reworded.status).toBe(400);
    expect(((await reworded.json()) as { error: { issues: unknown[] } }).error.issues).toEqual([{ path: "answers.nyPensionAfter59", message: "Reworded: answer nyQualifyingAfter59 instead" }]);
    // Saved before the rewording: the income after 59½, all of it.
    const { id: taxYearId } = (await server.db.prepare("SELECT id FROM tax_years").first<{ id: string }>())!;
    await server.db
      .prepare("INSERT INTO answers (id, org_id, tax_year_id, person_id, question, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)")
      .bind("before-the-rewording", OWNER.email, taxYearId, mo.id, "nyPensionAfter59", JSON.stringify("6000"))
      .run();
    year = await json<TaxYear>(server.call("GET", "/api/years/2026-us"));

    const estimate = async () => json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const line = (from: Estimate, id: string) => from.result.people[0]!.lines.find((each) => each.id === id);
    const stored = async () =>
      (await server.db.prepare("SELECT question, value FROM answers WHERE question IN ('nyPensionAfter59', 'nyQualifyingAfter59') ORDER BY question").all<{ question: string; value: string }>()).results;
    const prints = async () => (await server.call("GET", `/api/years/2026-us/returns/${mo.id}/forms`)).status;

    // The old answer is read by nothing: the reworded question is needed, Income is still to do, and nothing prints.
    let now = await estimate();
    expect(now.result.people[0]!.missing.map((item) => item.question)).toEqual(["nyQualifyingAfter59"]);
    expect(now.result.people[0]!.unhandled).toEqual([]);
    expect(line(now, "IT201.33")!.status).toBe("missing");
    expect(year.returns[0]!.steps).toMatchObject({ income: "todo", finish: "todo" });
    expect(await prints()).not.toBe(200);

    // More than the IRA's $15,000 it is part of: saved, but the return refuses it, and doesn't print.
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: { nyQualifyingAfter59: "15000.01" } } }));
    now = await estimate();
    expect(now.result.people[0]!.unhandled).toEqual([
      "Your qualifying pension, annuity and IRA income received after you turned 59½ is more than your own taxable pensions, annuities and IRA distributions: it is a part of them. Check the amount on Income",
    ]);
    expect(await prints()).not.toBe(200);
    // Saving the reworded answer removed the old one.
    expect(await stored()).toEqual([{ question: "nyQualifyingAfter59", value: '"15000.01"' }]);

    // Answered within its whole: line 29 takes it, and the return prints. No log line holds the amount, it is kept as its
    // answer only, and the usage report counts nothing of it.
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: { nyQualifyingAfter59: "5987.65" } } }));
    now = await estimate();
    // $55,000 of federal AGI less line 29's $5,988 (whole dollars).
    expect([line(now, "IT201.33")!.value, now.result.people[0]!.missing, now.result.people[0]!.unhandled]).toEqual(["49012", [], []]);
    expect(year.returns[0]!.steps).toMatchObject({ income: "done" });
    // Before printing, which keeps the forms' PDFs, and the report counts their bytes.
    expect(await usage()).toBe(counted);
    expect(await prints()).toBe(200);
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => /5987\.65/.test(text))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (/5987\.65/.test(JSON.stringify(row))) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual(["answers.nyQualifyingAfter59"]);
    expect(counted.toLowerCase()).not.toMatch(/pension|qualifying|decedent|beneficiary|answer/);

    // A Form 1099-R with code 4: the beneficiary's questions are asked, and the server refuses a share over 100%.
    year = await json<TaxYear>(
      server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: mo.id, type: "RIRA", issuer: "Inherited IRA", boxes: { 1: "6000", "2A": "6000", 4: "0", "7A": "4" } } }),
      201,
    );
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
    expect((await estimate()).result.people[0]!.missing.map((item) => item.question)).toEqual(["nyDecedent59"]);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: { nyDecedent59: "before", nyInheritedQualifying: "6000" } } }));
    expect((await estimate()).result.people[0]!.missing.map((item) => item.question).sort()).toEqual(["nyBeneficiaryShare", "nyDecedentExclusion"]);
    const tooMuch = await server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: { nyBeneficiaryShare: "100.01", nyDecedentExclusion: "0" } } });
    expect(tooMuch.status).toBe(400);
    expect(((await tooMuch.json()) as { error: { issues: { path: string; message: string }[] } }).error.issues).toEqual([
      { path: "answers.nyBeneficiaryShare", message: "Enter a percent from 0 to 100, like 12.5" },
    ]);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: mo.id, answers: { nyBeneficiaryShare: "50", nyDecedentExclusion: "0" } } }));
    // Line 29: her own $5,987.65 and the $6,000 she received, within half of the decedent's $20,000: $11,988 off $61,000.
    now = await estimate();
    expect([line(now, "IT201.33")!.value, now.result.people[0]!.missing, now.result.people[0]!.unhandled]).toEqual(["49012", [], []]);
  }, 60_000);
});
