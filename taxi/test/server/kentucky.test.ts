import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Kentucky's 2026 Form 740 through the API (SUG-12265), the United States' 2026 being open: a couple filing jointly with
// two children, from the golden case ky-fstc-joint-family-four, gets a combined Form 740 (Filing Status 2) with the
// family size tax credit, worked out as the case says, and its PDF is the worksheet alone, naming Form 740 and its
// schedules as not out yet by the Kentucky Department of Revenue, nothing of Kentucky's drawn; a refusal keeps it from
// printing.

let server: TestServer;
afterEach(() => server.close());

/** No 2026 form is out: printing downloads none. */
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
const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/ky-fstc-joint-family-four.json"), "utf8")) as Golden;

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
      expect(lines[id], id).toBe(golden.expected.p1![id]);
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
