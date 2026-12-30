import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase } from "../support/golden.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { listedOf } from "../support/state-list.ts";

// The District of Columbia's 2026 Form D-40 through the API (SUG-12327): a couple filing jointly in the District with two
// children, from the golden case dc-joint-eic, is worked out as the case says, filed as married filing separately on the
// same return (Calculation J) with the DC earned income tax credit; its forms are named as not out yet on its worksheet
// by the Office of Tax and Revenue, with the provisional table's note and none of its filing steps or the list's
// sentence while they aren't out; a refusal keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and the District of Columbia's aren't out: printing downloads none. */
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

const golden = goldenCase<{ input: EngineInput; expected: Record<string, Record<string, string>> }>("us-2026/dc-joint-eic");

/** The golden case's family, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201)).id;
  }
  for (const each of golden.input.family.dependants) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201)).id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "DC", residentAllYear: true })) },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
  for (const each of golden.input.family.dependants) answers[each.id] = structuredClone(each.answers ?? {});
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

const district = rulesFor("us", 2026)!.states.find((state) => state.code === "DC")!;
const said = (text: string) => text.replace(/\s+/g, " ");

describe("a 2026 District of Columbia D-40 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while its forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["D40.4", "D40.16", "D40.19", "D40.20", "D40.26", "D40.36", "D40.42", "D40.43"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(self.unhandled).toEqual([]);
    // Calculation J's combined D-40 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("D40."))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // No 2026 form is out: the worksheet names the D-40 by its agency, sums the D-40 up after the federal return, and says
    // the tax table's figure is Taxi's estimate.
    expect(text).toContain("Office of Tax and Revenue: Form D-40, Individual Income Tax Return (fill-in version)");
    expect(text).toContain("$3,578.00 District of Columbia: Net refund (Form D-40, line 43)");
    expect(text).toContain("$3,199.00 District of Columbia: DC earned income tax credit with qualifying children (Form D-40, line 27d)");
    expect(text).toContain(said(district.notes.find((note) => note.line === "DCR.provisional")!.text));
    expect(text).toContain(said(district.notes.find((note) => note.line === "DCR.combined")!.text));
    // Neither how to file it nor the list's sentence while its forms aren't out: they come with the list.
    expect(text).not.toContain(said(district.toDo.joint));
    expect(text).not.toContain(said(district.mail));
    expect(text).not.toContain(listedOf("DC"));
    expect(text).not.toMatch(/PO Box 96169|PO Box 96145/);
  });

  it("isn't printed when it is refused: a DC Schedule U credit, the spouse's", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.dcOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "Taxi works out the District of Columbia's earned income tax credit and its credit for child and dependent care only: the credits of DC Schedule U (such as the alternative fuel credits, the DC low-income housing tax credit, the DHCD housing provider credit, the credit for franchise taxes paid, or the non-custodial parent's earned income credit on Schedule N) aren't worked out";
    expect(self.unhandled).toContain(reason);
    expect(self.lines.find((line) => line.id === "D40.43")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
