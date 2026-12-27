import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, ReadResult, SlipList, TaxYear } from "#shared";
import { promptFor, type ReadContext, type ReadOutcome, type SlipReader } from "../../src/app/server/lib/reader.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A Form 1099-R's box CA5B (rules/us/2026/retirement.yaml, `asked`): what it pays, which the person picks for California's
// exclusion of uniformed services retired pay and Survivor Benefit Plan annuities (Schedule CA (540), line 5, column B;
// Figures SUG-9209 §1.3). The API stores it as one of its codes on the slip, never an amount; AI reading leaves it to the
// person; the estimate names it among the boxes the return reads (`askedBoxes`), so the slip's page asks it only there.

let server: TestServer;
let answers: ReadOutcome[];
let contexts: ReadContext[];
const reader: SlipReader = {
  async read(_file, context) {
    contexts.push(context);
    return answers.shift() ?? { kind: "read", taxYear: 2026, slips: [], model: "test-model" };
  },
};
beforeEach(async () => {
  answers = [];
  contexts = [];
  server = await startServer({ now: () => 1_798_761_600_000, reader: () => reader });
});
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Refusal = { error: { message: string; issues: { path: string; message: string }[] } };

const LABEL = "What this 1099-R pays (California)";
/** What the golden case answers (ca-military-retirement.json) where no answer can be assumed, and the earned income credit's choice, a code; every other question is no. */
const GIVEN: Record<string, string | boolean> = { livedInStateAllYear: true, caFullYearCoverage: true, hasValidSSN: true, caUseTax: "0", qualifyingChildOfOther: "no" };
const W2 = { 1: "40000", 2: "3500", 4: "2480", 5: "40000", 6: "580", 15: "CA", 16: "40000", 17: "1200" };
const R = { 1: "36000", "2A": "36000", 4: "3600", "7A": "7", 14: "1000", 15: "CA" };

/** Dale alone in a 2026 US year, single, in California, with $40,000 of wages, every question answered. */
async function california(): Promise<{ dale: Person; key: string; revision: number }> {
  const dale = await json<Person>(server.call("POST", "/api/people", { body: { name: "Dale Ortiz", relationship: "self", birthDate: "1964-05-05" } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [dale.id] } }), 201);
  const key = year.key;
  year = await json<TaxYear>(
    server.call("PUT", `/api/years/${key}/personal-info`, { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: dale.id, province: "CA", residentAllYear: true }] } }),
  );
  year = await json<TaxYear>(server.call("POST", `/api/years/${key}/slips`, { body: { revision: year.revision, personId: dale.id, type: "W2", issuer: "Coastal Shipyard", boxes: W2 } }), 201);
  for (let round = 0; round < 3; round += 1) {
    const person = (await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!;
    const given = Object.fromEntries([...person.estimates.map((each) => [each.question, each.assumed]), ...person.missing.map((each) => [each.question, GIVEN[each.question] ?? false])]);
    if (Object.keys(given).length === 0) break;
    year = await json<TaxYear>(server.call("PUT", `/api/years/${key}/answers`, { body: { revision: year.revision, personId: dale.id, answers: given } }));
  }
  return { dale, key, revision: year.revision };
}

/** The year's estimate for its one person: the boxes it reads, and California AGI (Form 540, line 17). */
async function estimate(key: string): Promise<{ askedBoxes: string[]; caAgi: string | null | undefined }> {
  const person = (await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`))).result.people[0]!;
  return { askedBoxes: person.askedBoxes, caAgi: person.lines.find((line) => line.id === "F540.17")?.value };
}

describe("a Form 1099-R's box CA5B, what it pays, for California's exclusion of military retired pay", () => {
  it("is saved as one of its codes and read back; the estimate names it as read and takes $20,000 off California AGI", async () => {
    const { dale, key, revision } = await california();
    // With no 1099-R yet, the return already reads it: a new one's page asks it.
    expect((await estimate(key)).askedBoxes).toContain("R.CA5B");
    let year = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: dale.id, type: "R", issuer: "Defense Finance and Accounting Service", boxes: { ...R, CA5B: "USRP" } } }),
      201,
    );
    let [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips.filter((each) => each.type === "R");
    expect(slip!.boxes).toEqual({ ...R, CA5B: "USRP" });
    expect(await estimate(key)).toEqual({ askedBoxes: expect.arrayContaining(["R.CA5B"]), caAgi: "56000" });

    // None of these: nothing comes off, as before.
    year = await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: year.revision, boxes: { ...R, CA5B: "NONE" } } }));
    expect((await estimate(key)).caAgi).toBe("76000");
    // Left empty, the same.
    await json<TaxYear>(server.call("PATCH", `/api/years/${key}/slips/${slip!.id}`, { body: { revision: year.revision, boxes: R } }));
    [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips.filter((each) => each.type === "R");
    expect(slip!.boxes).toEqual(R);
    expect((await estimate(key)).caAgi).toBe("76000");
  });

  it("refuses a code it doesn't have, and the box on an IRA's 1099-R or a 2025 one, which have none", async () => {
    const { dale, key, revision } = await california();
    const add = (type: string, boxes: Record<string, string>, on = key) =>
      json<Refusal>(server.call("POST", `/api/years/${on}/slips`, { body: { revision, personId: dale.id, type, issuer: "Defense Finance and Accounting Service", boxes } }), 400);
    expect((await add("R", { ...R, CA5B: "MILITARY" })).error.issues).toEqual([{ path: "boxes.CA5B", message: "One of USRP, SBP, FSHARE, RRB, NONE" }]);
    expect((await add("R", { ...R, CA5B: "usrp pay" })).error.issues).toEqual([{ path: "boxes.CA5B", message: "One of USRP, SBP, FSHARE, RRB, NONE" }]);
    expect((await add("RIRA", { ...R, CA5B: "USRP" })).error.issues).toEqual([{ path: "boxes.CA5B", message: "RIRA has no box CA5B" }]);
    const year2025 = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [dale.id] } }), 201);
    const refused = await json<Refusal>(
      server.call("POST", `/api/years/${year2025.key}/slips`, { body: { revision: year2025.revision, personId: dale.id, type: "R", issuer: "DFAS", boxes: { 1: "36000", 7: "7", CA5B: "USRP" } } }),
      400,
    );
    expect(refused.error.issues).toEqual([{ path: "boxes.CA5B", message: "R has no box CA5B" }]);
    expect((await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips.map((slip) => slip.type)).toEqual(["W2"]);
  });

  it("is left to the person by AI reading, which isn't asked for it", async () => {
    const { dale, key } = await california();
    answers.push({
      kind: "read",
      taxYear: 2026,
      slips: [{ type: "R", person: "DALE ORTIZ", issuer: "Defense Finance and Accounting Service", boxes: { ...R, CA5B: "USRP" }, unsure: ["CA5B"] }],
      model: "test-model",
    });
    const pdf = new TextEncoder().encode("%PDF-1.4\n% 1099-r\n%%EOF\n") as Uint8Array<ArrayBuffer>;
    const result = await json<ReadResult>(
      server.call("POST", `/api/years/${key}/documents`, { raw: pdf, headers: { "Content-Type": "application/pdf", "X-File-Name": "1099r.pdf", "X-Person-Id": dale.id } }),
    );
    expect(result.status).toBe("read");
    const [slip] = (await json<SlipList>(server.call("GET", `/api/years/${key}/slips`))).slips.filter((each) => each.type === "R");
    expect(slip!.boxes).toEqual(R);
    expect(slip!.unsure).toEqual([]);
    const prompt = promptFor(contexts[0]!);
    expect(prompt).toContain("2A (Taxable amount)");
    expect(prompt).not.toContain("CA5B");
    expect(prompt).not.toContain(LABEL);
    expect(prompt).not.toContain("USRP");
  });

  it("is stored as the slip's box and nowhere else, kept out of the logs, and not in the usage report", async () => {
    const { dale, key, revision } = await california();
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const counted = await usage();
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const year = await json<TaxYear>(
      server.call("POST", `/api/years/${key}/slips`, { body: { revision, personId: dale.id, type: "R", issuer: "Defense Finance and Accounting Service", boxes: { ...R, CA5B: "FSHARE" } } }),
      201,
    );
    await json<TaxYear>(server.call("POST", `/api/years/${key}/slips/confirm`, { body: { revision: year.revision, personId: dale.id } }));
    await json<Estimate>(server.call("GET", `/api/years/${key}/estimate`));
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes("FSHARE"))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    const tables = (
      await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()
    ).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("FSHARE")) holding.push(`${table}.${String(row.type ?? row.id)}`);
    }
    expect(holding).toEqual(["slips.R"]);
    expect(await usage()).toBe(counted);
  });
});
