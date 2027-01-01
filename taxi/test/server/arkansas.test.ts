import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// Arkansas's 2026 Form AR1000F through the API (SUG-12605), the United States' 2026 being open: a couple filing jointly with
// three children, from the golden case ar-joint-separately-same-return, gets a Form AR1000F filed separately on the same
// return (Filing Status 4), worked out as the case says, the spouse's column on the spouse's return, and its PDF is the
// IRS's 2026 forms it uses and the worksheet, naming Form AR1000F and its schedules as not out yet by the Arkansas
// Department of Finance and Administration, nothing of Arkansas's drawn; a refusal keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Arkansas's aren't out: printing downloads none. */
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
const golden = goldenCase("us-2026/ar-joint-separately-same-return") as Golden;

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
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "AR", residentAllYear: true })),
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

describe("a 2026 Arkansas Form AR1000F through the API", () => {
  it("is worked out as the golden case says, Filing Status 4 with the spouse's column on the spouse's return, and printed as the worksheet while Arkansas's forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "AR1000F.25", "AR1000F.28", "AR1000F.29", "AR1000F.33", "AR1000F.34", "AR1000F.37", "AR1000F.38", "AR1000F.44", "AR1000F.50", "AR1000F.51"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The spouse's column B shows no result of its own: the return's balance is the person preparing's.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("AR1000F"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864); Arkansas's aren't.
    expect(text).toContain("filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents.");
    expect(text).toContain("Arkansas Department of Finance and Administration: Form AR1000F, Arkansas Individual Income Tax Return, Full Year Resident");
    expect(text).toContain("Arkansas Department of Finance and Administration: Form AR1000TC, Schedule of Tax Credits and Business Incentive Credits");
    expect(text).not.toContain("Form AR3, Itemized Deduction Schedule");
    expect(text).not.toContain("Form AR2441");
    expect(text).toContain("and prepared Filing Status 4, which owes less");
    // The note points to the two line 38s, which the worksheet lists among the lines worked out.
    expect(text).toContain("this worksheet's lines AR.fs2Line38 and AR.fs4Line38 give the net tax of each");
    expect(text).toContain("AR.fs2Line38 Line 38 on a joint Arkansas return (Filing Status 2) with the Regular Tax Table");
    expect(text).toContain("AR.fs4Line38 Line 38 on an Arkansas return filed separately on the same return (Filing Status 4)");
    expect(text).toContain("If only one of you owes a debt to an Arkansas agency");
  });

  it("isn't printed when it is refused: another Arkansas credit", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.arOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "You claim an Arkansas credit Taxi doesn't prepare";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "AR1000F.51")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
