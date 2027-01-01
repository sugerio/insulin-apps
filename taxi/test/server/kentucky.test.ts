import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// Kentucky's 2026 Form 740 through the API (SUG-12265), the United States' 2026 being open: a couple filing jointly with
// two children, from the golden case ky-fstc-joint-family-four, gets a combined Form 740 (Filing Status 2) with the
// family size tax credit, worked out as the case says, and its PDF is the worksheet alone, naming Form 740 and its
// schedules as not out yet by the Kentucky Department of Revenue, nothing of Kentucky's drawn; each person, with military
// pay or without, is asked about the Kentucky National Guard credit, and the answer stored (SUG-12599); a refusal keeps it
// from printing.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Kentucky's aren't out: printing downloads none. */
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
const goldenOf = (name: string) => goldenCase(`us-2026/${name}`) as Golden;
const family = goldenOf("ky-fstc-joint-family-four");

/** A golden case's people (the couple and their dependants by default), answers and slips, entered through the API, with the slips confirmed. */
async function enter(
  change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {},
  golden: Golden = family,
): Promise<{ ids: Record<string, string>; year: TaxYear }> {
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
        maritalStatus: input.family.maritalStatus,
        ...(input.family.maritalStatus === "married" ? { filingStatus: input.family.filingStatus } : {}),
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "KY", residentAllYear: true })),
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

describe("a 2026 Kentucky Form 740 through the API", () => {
  it("is worked out as the golden case says, a combined return with the family size tax credit, and printed as the worksheet while Kentucky's forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "KY740.5", "KY740.9", "KY740.11", "KY740.12", "KY740.19", "KY740.21", "KY740.26", "KY740.28", "KY740.32", "KY740.41", "KY740.36"]) {
      expect(lines[id], id).toBe(family.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("KY740"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // The IRS's 2026 forms the return uses print first (SUG-8864), but for Schedule 3-A, which isn't out, with the earned
    // income credit; Kentucky's aren't out either.
    expect(text).toContain(
      "filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule EIC (Form 1040), Earned Income Credit; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents.",
    );
    expect(text).toContain("Forms not out yet IRS: Schedule 3-A (Form 1040), Federal Public Benefit");
    expect(text).toContain("Kentucky Department of Revenue: Form 740, Kentucky Individual Income Tax Return, Full-Year Residents Only");
    expect(text).toContain("Kentucky Department of Revenue: Schedule ITC, Individual Tax Credit Summary");
    expect(text).toContain("Kentucky Department of Revenue: Schedule KW-2, Kentucky Income Tax Withheld");
    expect(text).not.toContain("Schedule A, Kentucky Itemized Deductions");
    expect(text).toContain("and prepared the combined return, which owes less");
    // The note points to the two line 26s, which the worksheet lists among the lines worked out, with the line 22s.
    expect(text).toContain("this worksheet's lines KY.fs2Line26 and KY.fs3Line26 give the tax of each");
    expect(text).toContain("KY.fs3Line26 Line 26 on a joint Kentucky return (Filing Status 3), the tax after the child and dependent care credit");
    expect(text).toContain("KY.fs2Line26 Line 26 on a combined Kentucky return (Filing Status 2), the tax after the child and dependent care credit");
    expect(text).toContain("KY.fs3Line22 Line 22 on a joint Kentucky return (Filing Status 3), the tax after the family size tax credit");
    expect(text).toContain("KY.fs2Line22 Line 22 on a combined Kentucky return (Filing Status 2), the tax after the family size tax credit");
  });

  it("asks a person whether they were in the Kentucky National Guard, with military pay or without, stores the answer and gives the $20 credit (SUG-12599)", async () => {
    // ky-active-duty-pay: $30,000 of military pay subtracted (Schedule M line 13), a member of the Kentucky National Guard.
    const member = goldenOf("ky-active-duty-pay");
    const { ids, year } = await enter(undefined, member);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const read = async () => {
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
      const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
      return { estimate, self, lines: Object.fromEntries(self.lines.map((line) => [line.id, line.value])) };
    };
    const yes = await read();
    expect(yes.self.questions).toEqual(expect.arrayContaining(["kyActiveDutyPay", "kyNationalGuard"]));
    expect(yes.estimate.input.answers[ids.p1!]).toMatchObject({ kyActiveDutyPay: "30000", kyNationalGuard: true });
    expect(yes.self.unhandled).toEqual([]);
    // The result lines: Kentucky AGI with the military pay subtracted, the tax, line 19 after the $20 credit, the refund.
    for (const id of ["KY740.5", "KY740.9", "KY740.11", "KY740.12", "KY740.19", "KY740.26", "KY740.32", "KY740.41", "KY740.36"]) expect(yes.lines[id], id).toBe(member.expected.p1![id]);
    expect([yes.lines["KY740.9"], yes.lines["KY740.19"], yes.lines["KY740.41"]]).toEqual(["12000", "282", "138"]);
    expect(yes.self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    const text = await worksheet(ids.p1!);
    expect(text).toContain("Kentucky Department of Revenue: Schedule ITC, Individual Tax Credit Summary");
    // The worksheet: each answer before its question, each line's amount before its id.
    expect(text).toContain("Yes You were a member of the Kentucky National Guard at the end of 2026");
    expect(text).toContain("$30,000.00 KYM.13 Schedule M, line 13: active duty military pay");
    expect(text).toContain("$20.00 KY740.17 Personal tax credits (Schedule ITC, Section B)");
    expect(text).not.toContain("when you have military pay");
    expect(text).not.toContain("so it doesn't prepare a Kentucky return with military pay");

    // No: stored as such, the military pay still subtracted, no credit and no Schedule ITC.
    const saved = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p1, answers: { kyNationalGuard: false } } }));
    expect(saved.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const no = await read();
    expect(no.estimate.input.answers[ids.p1!]).toMatchObject({ kyNationalGuard: false });
    expect([no.lines["KY740.9"], no.lines["KY740.19"], no.lines["KY740.41"]]).toEqual(["12000", "302", "118"]);
    const without = await worksheet(ids.p1!);
    expect(without).toContain("No You were a member of the Kentucky National Guard at the end of 2026");
    expect(without).toContain("$30,000.00 KYM.13 Schedule M, line 13: active duty military pay");
    expect(without).not.toContain("$20.00 KY740.17");
    expect(without).not.toContain("Schedule ITC, Individual Tax Credit Summary");

    // No military pay: still asked, and a Yes still gives the $20 (KRS 141.020(3)(a)8 sets no pay test). Kentucky AGI
    // $42,000 less $3,360 is $38,640; 3.5% is $1,352.40, $1,352; less $20, $1,332; $420 withheld, $912 owed.
    const again = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: saved.revision, personId: ids.p1, answers: { kyActiveDutyPay: "0", kyNationalGuard: true } } }));
    expect(again.revision).toBeGreaterThan(saved.revision);
    expect(again.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const none = await read();
    expect(none.estimate.input.answers[ids.p1!]).toMatchObject({ kyActiveDutyPay: "0", kyNationalGuard: true });
    expect(none.self.questions).toEqual(expect.arrayContaining(["kyActiveDutyPay", "kyNationalGuard"]));
    expect([none.lines["KY740.9"], none.lines["KY740.12"], none.lines["KY740.19"], none.lines["KY740.36"], none.lines["KY740.41"]]).toEqual(["42000", "1352", "1332", "912", "0"]);
    const unpaid = await worksheet(ids.p1!);
    expect(unpaid).toContain("Yes You were a member of the Kentucky National Guard at the end of 2026");
    expect(unpaid).toContain("$20.00 KY740.17 Personal tax credits (Schedule ITC, Section B)");
  });

  it("asks each spouse of a couple with no military pay, stores each answer, and gives a member's $20 in their own column (SUG-12599)", async () => {
    // ky-joint-combined (Filing Status 2): the spouse's column $932 less $20 is $912, so line 19 is $3,944 ($3,964 with
    // neither member) and the refund $256 ($236).
    const couple = goldenOf("ky-joint-combined");
    const { ids, year } = await enter(undefined, couple);
    const read = async () => {
      const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
      const person = (id: string) => estimate.result.people.find((each) => each.personId === ids[id])!;
      return { estimate, self: person("p1"), spouse: person("p2"), lines: Object.fromEntries(person("p1").lines.map((line) => [line.id, line.value])) };
    };
    const before = await read();
    expect(before.self.questions).toContain("kyNationalGuard");
    expect(before.spouse.questions).toContain("kyNationalGuard");
    for (const who of ["p1", "p2"]) expect(before.estimate.input.answers[ids[who]!], who).toMatchObject({ kyActiveDutyPay: "0", kyNationalGuard: false });
    expect([before.lines["KY740.19"], before.lines["KY740.41"]]).toEqual([couple.expected.p1!["KY740.19"], couple.expected.p1!["KY740.41"]]);
    expect([before.lines["KY740.19"], before.lines["KY740.41"]]).toEqual(["3964", "236"]);
    expect(await worksheet(ids.p1!)).not.toContain("Schedule ITC, Individual Tax Credit Summary");

    const saved = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids.p2, answers: { kyNationalGuard: true } } }));
    expect(saved.revision).toBeGreaterThan(year.revision);
    expect(saved.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const after = await read();
    expect(after.estimate.input.answers[ids.p2!]).toMatchObject({ kyNationalGuard: true });
    expect(after.estimate.input.answers[ids.p1!]).toMatchObject({ kyNationalGuard: false });
    expect(after.self.unhandled).toEqual([]);
    expect([after.lines["KY740.19"], after.lines["KY740.41"]]).toEqual(["3944", "256"]);
    expect(after.self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(await worksheet(ids.p1!)).toContain("Kentucky Department of Revenue: Schedule ITC, Individual Tax Credit Summary");
  });

  it("isn't printed when it is refused: another Kentucky credit", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.kyOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "You claim a Kentucky credit or owe a Kentucky recapture Taxi doesn't prepare";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "KY740.36")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
