import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// West Virginia's 2026 IT-140 through the API (SUG-12290), the United States' 2026 being open: a couple of 70 and 68
// filing jointly with pensions in both columns of Schedule M, from the golden case wv-spouse-military-and-teacher-pensions,
// is worked out as the case says, and its PDF is the worksheet alone, naming the IT-140 and Schedule M as not out yet by
// the West Virginia Tax Division, with nothing drawn on its forms; a refusal keeps it from printing. The status answers
// (SUG-12601; Chengjun Yuan's card 89fa6a0a on SUG-12240) are asked, stored as given and worked out through it too: a
// widow's year of the death and her late spouse's age (Schedule M line 48), and a disability under 65 (line 47).

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and West Virginia's aren't out: printing downloads none. */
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
const golden = goldenCase("us-2026/wv-spouse-military-and-teacher-pensions") as Golden;

/** The golden case's couple, their dependants, answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const { input } = golden;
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
        maritalStatus: "married",
        filingStatus: "joint",
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "WV", residentAllYear: true })),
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

/** A one-adult golden case entered through the API, its slips confirmed, with the answers named left out. */
async function enterAlone(name: string, maritalStatus: "single" | "widowed", leaveOut: string[]): Promise<{ id: string; year: TaxYear }> {
  const { input } = goldenCase(`us-2026/${name}`) as Golden;
  const self = input.people[0]!;
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: self.name, relationship: self.role, birthDate: self.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus, adults: [{ personId: person.id, province: "WV", residentAllYear: true }] },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = Object.fromEntries(Object.entries(input.answers.p1!).filter(([id]) => !leaveOut.includes(id)));
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { id: person.id, year };
}

/** The estimate of the one adult's return: its lines by id, what it asks, misses and assumes, and their stored answers. */
async function estimateOf(id: string) {
  const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
  const self = estimate.result.people.find((each) => each.personId === id)!;
  return {
    lines: Object.fromEntries(self.lines.map((line) => [line.id, line.value])),
    incomplete: self.lines.filter((line) => line.status !== "complete").map((line) => line.id),
    questions: self.questions,
    missing: self.missing.map((each) => each.question),
    estimates: self.estimates.map((each) => each.question),
    unhandled: self.unhandled,
    answers: estimate.input.answers[id] ?? {},
  };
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

describe("a 2026 IT-140 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while West Virginia's forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "WV140.1", "WV140.4", "WV140.7", "WV140.8", "WV140.9", "WV140.10", "WV140.23", "WV140.24", "WV140.28"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint IT-140 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("WV140"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864); West Virginia's aren't: the worksheet
    // names them by their agency, and sums the IT-140 up.
    expect(text).toContain("filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 1-A (Form 1040), Additional Deductions.");
    expect(text).toContain("Forms not out yet West Virginia Tax Division: Form IT-140, West Virginia Personal Income Tax Return");
    expect(text).toContain("West Virginia Tax Division: Schedule M, Modifications to Adjusted Gross Income");
    // No credit: no Recap or FTC-1.
    expect(text).not.toContain("West Virginia Tax Division: Tax Credit Recap Schedule");
    expect(text).toContain("$147.00 West Virginia: Refund (Form IT-140, line 28)");
    expect(text).toContain("$32,000.00 West Virginia: West Virginia taxable income (Form IT-140, line 7) $853.00 West Virginia: Total tax (Form IT-140, line 8)");
  });

  it("isn't printed when it is refused: the spouse's West Virginia credit for property tax", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.wvPropertyTaxCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "West Virginia's credits for property tax (the Senior Citizen Tax Credit, Schedule SCTC-A;";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "WV140.28")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });

  it("asks a widow the year her spouse died, stores the option chosen, and then asks the spouse's age for line 48", async () => {
    const golden = goldenCase("us-2026/wv-surviving-spouse-deduction") as Golden;
    let { id, year } = await enterAlone("wv-surviving-spouse-deduction", "widowed", ["wvSurvivingSpouse", "wvSpouseWasSenior"]);
    // The federal answers say the spouse died in 2024 or 2025, and line 48 could be $8,000: the year is asked, with no
    // default, so the West Virginia return isn't finished; R-WV6 no longer refuses it.
    let estimate = await estimateOf(id);
    expect(estimate.questions).toContain("wvSurvivingSpouse");
    expect(estimate.questions).not.toContain("wvSpouseWasSenior");
    expect(estimate.missing).toContain("wvSurvivingSpouse");
    expect(estimate.incomplete).toEqual(expect.arrayContaining(["WV140.4", "WV140.28"]));
    expect(estimate.unhandled).toEqual([]);
    expect(year.returns.find((each) => each.personId === id)!.steps.finish).not.toBe("done");
    // Only an option is stored: a year written as a number is refused.
    const wrong = await json<{ error: { message: string } }>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: id, answers: { wvSurvivingSpouse: "2025" } } }), 400);
    expect(JSON.stringify(wrong)).toContain("Choose one of lastYear, yearBefore");
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: id, answers: { wvSurvivingSpouse: "lastYear" } } }));
    estimate = await estimateOf(id);
    expect(estimate.answers.wvSurvivingSpouse).toBe("lastYear");
    expect(estimate.questions).toContain("wvSpouseWasSenior");
    expect(estimate.estimates).toContain("wvSpouseWasSenior");
    // Until it is answered, a spouse under 65 and not disabled is assumed: no line 48, but box (d)'s exemption, so taxable
    // income is $40,120 less $4,000, and the Tax Table's row $36,100 to $36,160 taxes its middle: $632.50 + $11,130 × 3.16%.
    expect([estimate.lines["WV140.4"], estimate.lines["WV140.7"], estimate.lines["WV140.8"]]).toEqual(["40120", "36120", "984"]);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: id, answers: { wvSpouseWasSenior: true } } }));
    estimate = await estimateOf(id);
    expect(estimate.answers.wvSpouseWasSenior).toBe(true);
    expect(estimate.incomplete).toEqual([]);
    for (const line of ["WV140.1", "WV140.4", "WV140.7", "WV140.8", "WV140.28"]) expect(estimate.lines[line], line).toBe(golden.expected.p1![line]);
    expect(year.returns.find((each) => each.personId === id)!.steps.finish).toBe("done");
    const text = await worksheet(id);
    expect(text).toContain("$468.00 West Virginia: Refund (Form IT-140, line 28)");
  });

  it("asks someone under 65 whether a physician certified them as disabled, and takes line 47 from a Yes", async () => {
    const golden = goldenCase("us-2026/wv-disabled-under-65") as Golden;
    let { id, year } = await enterAlone("wv-disabled-under-65", "single", ["wvDisabled"]);
    // Unanswered, it is assumed No: line 47 at 0, as on wv-single-wages-interest, and nothing refused.
    let estimate = await estimateOf(id);
    expect(estimate.questions).toContain("wvDisabled");
    expect(estimate.estimates).toContain("wvDisabled");
    expect(estimate.unhandled).toEqual([]);
    expect(estimate.lines["WV140.28"]).toBe("153");
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: id, answers: { wvDisabled: true } } }));
    estimate = await estimateOf(id);
    expect(estimate.answers.wvDisabled).toBe(true);
    expect(estimate.incomplete).toEqual([]);
    for (const line of ["WV140.1", "WV140.4", "WV140.7", "WV140.8", "WV140.28"]) expect(estimate.lines[line], line).toBe(golden.expected.p1![line]);
    expect(year.returns.find((each) => each.personId === id)!.steps.finish).toBe("done");
    const text = await worksheet(id);
    expect(text).toContain("$405.00 West Virginia: Refund (Form IT-140, line 28)");
    expect(text).toContain("On Schedule M, line 47(b), write the year the disability began");
  });
});
