import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// Vermont's 2026 Form IN-111 through the API (SUG-12284), the United States' 2026 being open: a couple filing jointly
// with three children, from the golden case vt-joint-children, is worked out as the case says, and its PDF is the
// worksheet alone, naming Form IN-111 and Schedule IN-112 as not out yet by the Vermont Department of Taxes, nothing of
// the Department's drawn; a refusal keeps it from printing. The two status answers (SUG-12600): a veteran's, asked
// under $30,000 of federal AGI, gives the veteran tax credit, and a civil union's, asked of a filer not married
// federally, refuses the return; each is stored as the answer alone, and the return waits for it while unanswered.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Vermont's aren't out: printing downloads none. */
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

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>>; refused?: Record<string, string[]> };
const golden = goldenCase("us-2026/vt-joint-children") as Golden;

/** A golden case's people, their dependants, answers and slips, entered through the API, with the slips confirmed. */
async function enter(
  change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {},
  { input }: Golden = golden,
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
        filingStatus: input.family.filingStatus ?? null,
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "VT", residentAllYear: true })),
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

describe("a 2026 Form IN-111 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while Vermont's forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "VT111.7", "VT111.8", "VT111.26c", "VT111.29", "VT111.32"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // Married, with $120,000 of federal AGI: neither status question is asked of either spouse.
    for (const person of estimate.result.people) expect(person.questions.filter((id) => id === "vtVeteran" || id === "vtCivilUnion")).toEqual([]);
    // The joint IN-111 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("VT111"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864); Vermont's aren't: the worksheet names
    // them by their agency, and sums the IN-111 up.
    expect(text).toContain("filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents.");
    expect(text).toContain("Forms not out yet Vermont Department of Taxes: Form IN-111, Vermont Income Tax Return");
    expect(text).toContain("Vermont Department of Taxes: Schedule IN-112, Vermont Tax Adjustments and Credits");
    // No capital gain, no early distribution, a refund: no IN-153, IN-119 or IN-116.
    expect(text).not.toContain("Vermont Department of Taxes: Schedule IN-153");
    expect(text).not.toContain("Vermont Department of Taxes: Schedule IN-119");
    expect(text).not.toContain("Vermont Department of Taxes: Form IN-116");
    expect(text).toContain("$1,010.00 Vermont: Refund (Form IN-111, line 29)");
    expect(text).toContain("$77,300.00 Vermont: Vermont taxable income (Form IN-111, line 7) $2,590.00 Vermont: Tax (Form IN-111, line 8)");
  }, 30_000);

  it("isn't printed when it is refused: another Vermont credit, the spouse's", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.vtOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "Vermont's other credits (Schedules IN-117 and IN-119)";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "VT111.29")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  }, 30_000);

  it("asks a veteran under $30,000 of federal AGI, stores the answer alone, works out the veteran tax credit, and waits while it is unanswered", async () => {
    const veteran = goldenCase("us-2026/vt-veteran-phase-out") as Golden;
    const { ids, year } = await enter(undefined, veteran);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    let self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.questions).toEqual(expect.arrayContaining(["vtVeteran", "vtCivilUnion"]));
    // Stored as the answer, true, and nothing else.
    expect(estimate.input.answers[ids.p1!]!.vtVeteran).toBe(true);
    // The refundable credits are the veteran tax credit alone, $135 (Schedule IN-112, Part II, line 12).
    const lines = () => Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["VT111.7", "VT111.8", "VT111.26c", "VT111.29", "VT111.32"]) expect(lines()[id], id).toBe(veteran.expected.p1![id]);
    expect([lines()["VT111.26c"], lines()["VT111.32"]]).toEqual(["135", "39"]);
    const text = await worksheet(ids.p1!);
    expect(text).toContain("$135.00 Vermont: Refundable credits (Schedule IN-112, Part II)");
    // Its answers list has the veteran's answer, and never the civil union's: like a registered domestic partnership's,
    // the worksheet doesn't list it (Docs, Getting started).
    expect(text).toContain("You have a discharge record or other record of separation from active duty");
    expect(text).not.toContain("civil union");

    // Cleared: the credit and the balance wait for the answer, and the return isn't printed.
    let changed = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p1, answers: { vtVeteran: null } } }));
    expect(changed.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.missing.map((item) => item.question)).toEqual(["vtVeteran"]);
    expect(estimate.input.answers[ids.p1!]!).not.toHaveProperty("vtVeteran");
    expect([lines()["VT111.8"], lines()["VT111.26c"], lines()["VT111.32"]]).toEqual(["474", null, null]);
    await json(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);

    // No: no credit, $474 of tax less $300 withheld, $174 to pay.
    changed = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: changed.revision, personId: ids.p1, answers: { vtVeteran: false } } }));
    expect(changed.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect([lines()["VT111.26c"], lines()["VT111.32"]]).toEqual(["0", "174"]);
  }, 30_000);

  it("refuses the return of a filer in a civil union (R-VT6), naming it, and prepares it with No", async () => {
    const civilUnion = goldenCase("us-2026/vt-civil-union-refused") as Golden;
    const { ids, year } = await enter(undefined, civilUnion);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    let estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    let self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual(civilUnion.refused!.p1);
    expect(estimate.input.answers[ids.p1!]!.vtCivilUnion).toBe(true);
    expect(self.lines.find((line) => line.id === "VT111.29")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Partners in a civil union file their Vermont return as a married couple");

    // Cleared: the Vermont return waits for the answer, and isn't printed.
    let changed = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p1, answers: { vtCivilUnion: null } } }));
    expect(changed.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.missing.map((item) => item.question)).toEqual(["vtCivilUnion"]);
    expect(self.unhandled).toEqual([]);
    expect(self.lines.find((line) => line.id === "VT111.8")!.value).toBeNull();
    await json(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);

    changed = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: changed.revision, personId: ids.p1, answers: { vtCivilUnion: false } } }));
    expect(changed.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toEqual([]);
    // vt-single-wages-interest's return: a $101 refund.
    expect(self.lines.find((line) => line.id === "VT111.29")!.value).toBe("101");
    const text = await worksheet(ids.p1!);
    expect(text).toContain("Vermont Department of Taxes: Form IN-111, Vermont Income Tax Return");
  }, 30_000);
});
