import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { measureUsage, reportBody } from "../../src/app/server/lib/usage-metrics.ts";
import { goldenCase } from "../support/golden.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Alabama's 2026 Form 40 through the API (SUG-12288), the United States' 2026 being open: a head of family who itemizes,
// with two children (the golden case al-hoh-two-children), and a couple filing separately whose returns both take the
// standard deduction (al-separate-standard-at-17749), are worked out as the cases say, and each PDF is the IRS's
// 2026 forms it uses and the worksheet, naming Alabama's forms as not out yet by the Alabama Department of Revenue; a
// refusal keeps it from printing.
// Long-term care premiums (al-itemized-long-term-care) go on Schedule A line 26, kept as each spouse's answer only.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Alabama's aren't out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const golden = (name: string) => goldenCase<Golden>(`us-2026/${name}`);

/** A golden case's people, their dependants, answers and slips, entered through the API, with the slips confirmed. */
async function enter(
  { input }: Golden,
  change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {},
): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  for (const each of input.family.dependants) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: input.family.maritalStatus,
        ...(input.family.filingStatus ? { filingStatus: input.family.filingStatus } : {}),
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "AL", residentAllYear: true })),
      },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(input.answers);
  for (const each of input.family.dependants) answers[each.id] = structuredClone(each.answers ?? {});
  change(answers);
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

/** The worksheet's text. */
async function worksheet(personId: string): Promise<string> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  return items.join(" ").replace(/\s+/g, " ");
}

const RESULT = ["AL40.10", "AL40.11", "AL40.12", "AL40.16", "AL40.17", "AL40.21", "AL40.30", "AL40.35"];

describe("a 2026 Alabama Form 40 through the API", () => {
  it("is worked out as the golden case says for a head of family who itemizes, and printed as the worksheet while Alabama's forms aren't out", async () => {
    const hoh = golden("al-hoh-two-children");
    const { ids, year } = await enter(hoh);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "F1040.22", ...RESULT]) expect(lines[id], id).toBe(hoh.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);

    const text = await worksheet(ids.p1!);
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864), but for Schedule 3-A (the earned income
    // credit); Alabama's aren't.
    expect(text).toContain("filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents.");
    expect(text).toContain("Forms not out yet IRS: Schedule 3-A (Form 1040), Federal Public Benefit");
    for (const form of [
      "Form 40, Alabama Individual Income Tax Return",
      "Schedule W-2, Wages, Salaries, Tips, etc.",
      "Schedules A and B (Form 40), Itemized Deductions and Interest and Dividend Income",
      "Schedules DS and HOF, Dependents and Head of Family",
      "Form 40V, Individual Income Tax Payment Voucher",
    ]) {
      expect(text).toContain(`Alabama Department of Revenue: ${form}`);
    }
    expect(text).not.toContain("Schedule RS, Retirement Schedule");
    expect(text).toContain("$483.00 Alabama: Amount you owe (Form 40, line 30) $59,000.00 Alabama: Total income (Form 40, line 8)");
    expect(text).toContain("$59,000.00 Alabama: Alabama adjusted gross income (Form 40, line 10)");
    expect(text).toContain("$4,514.00 Alabama: Itemized deductions or standard deduction (Form 40, line 11)");
  });

  it("works out both separate returns with the same deduction, each printed as its worksheet", async () => {
    const pair = golden("al-separate-standard-at-17749");
    const { ids } = await enter(pair);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    for (const personId of ["p1", "p2"]) {
      const person = estimate.result.people.find((each) => each.personId === ids[personId])!;
      const lines = Object.fromEntries(person.lines.map((line) => [line.id, line.value]));
      for (const id of RESULT) expect(lines[id], `${personId} ${id}`).toBe(pair.expected[personId]![id]);
      expect(person.lines.filter((line) => line.status !== "complete"), personId).toEqual([]);
      const text = await worksheet(ids[personId]!);
      expect(text).toContain("Alabama Department of Revenue: Form 40, Alabama Individual Income Tax Return");
      expect(text).toContain("your Form 40 takes the standard deduction, so your spouse's Alabama Form 40 must take it too");
    }
  });

  it("deducts both spouses' long-term care premiums on Schedule A line 26, each kept as their answer only", async () => {
    // Her premiums with cents: line 1 is $12,000 less $4,000.17, $8,000, and line 26 $4,000, as the case says; line 11,
    // $55,675, takes them.
    const ltc = golden("al-itemized-long-term-care");
    const usage = async () => JSON.stringify(reportBody(await measureUsage(server.db, 0, null)));
    const logged = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const { ids, year } = await enter(ltc, (answers) => {
      answers.p1!.itemLongTermCare = "3000.17";
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    for (const personId of ["p1", "p2"]) expect(estimate.result.people.find((each) => each.personId === ids[personId])!.questions, personId).toContain("itemLongTermCare");
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of RESULT) expect(lines[id], id).toBe(ltc.expected.p1![id]);
    expect([self.missing, self.unhandled]).toEqual([[], []]);
    const text = await worksheet(ids.p1!);
    expect(text).toContain("$55,675.00 Alabama: Itemized deductions or standard deduction (Form 40, line 11)");
    // No log line holds the amount, the usage report doesn't count it, and only the answers table holds it.
    expect(logged.flatMap((spy) => spy.mock.calls).map((call) => JSON.stringify(call)).filter((text) => text.includes("3000.17"))).toEqual([]);
    for (const spy of logged) spy.mockRestore();
    expect(await usage()).not.toContain("3000.17");
    expect((await usage()).toLowerCase()).not.toMatch(/premium|long-term|itemlongtermcare/);
    const tables = (await server.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results.map((each) => each.name);
    const holding: string[] = [];
    for (const table of tables) {
      const rows = (await server.db.prepare(`SELECT * FROM "${table}"`).all<Record<string, unknown>>()).results;
      for (const row of rows) if (JSON.stringify(row).includes("3000.17")) holding.push(`${table}.${String(row.question ?? row.id)}`);
    }
    expect(holding).toEqual(["answers.itemLongTermCare"]);
  });

  it("isn't printed when it is refused: an Alabama credit on Schedule OC", async () => {
    const { ids, year } = await enter(golden("al-hoh-two-children"), (answers) => {
      answers.p1!.alOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "An Alabama credit on Schedule OC (the Alabama Accountability Act credits, the adoption credit, the storm shelter credit, the volunteer first responder credits or any other) isn't worked out by Taxi";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "AL40.30")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
