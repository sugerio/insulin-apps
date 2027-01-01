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

// Mississippi's 2026 Form 80-105 through the API (SUG-12281): a married couple filing jointly in Mississippi, both
// self-employed, from the golden case ms-joint-both-self-employed, is worked out as the case says, with each spouse's
// income in their own column of the person preparing's return; its forms are named as not out yet on its worksheet by the
// Mississippi Department of Revenue, with none of its filing steps or the list's sentence while they aren't out; a refusal
// keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Mississippi's aren't out: printing downloads none. */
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

const golden = goldenCase<{ input: EngineInput; expected: Record<string, Record<string, string>> }>("us-2026/ms-joint-both-self-employed");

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
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "MS", residentAllYear: true })) },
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
const mississippi = rulesFor("us", 2026)!.states.find((state) => state.code === "MS")!;
const said = (text: string) => text.replace(/\s+/g, " ");

describe("a 2026 Mississippi Form 80-105 through the API", () => {
  it("is worked out as the golden case says, both columns on the person preparing's return, and printed as the worksheet while its forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["MS105.13A", "MS105.13B", "MS105.16A", "MS105.16B", "MS105.17", "MS105.19", "MS105.23", "MS105.28", "MS105.34", "MS105.37"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(self.unhandled).toEqual([]);
    // The combined return is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("MS"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // No 2026 form is out: the worksheet names Forms 80-105, 80-107, 80-108 (a Schedule C) and 80-106 (a balance due)
    // by their agency, and sums the return up after the federal one.
    for (const form of [
      "Form 80-105, Mississippi Resident Individual Income Tax Return",
      "Form 80-107, Income/Withholding Tax Schedule",
      "Form 80-108, Adjustments and Contributions",
      "Form 80-106, Individual/Fiduciary Income Tax Voucher",
    ]) {
      expect(text).toContain(form);
    }
    expect(text).toContain("Mississippi Department of Revenue");
    expect(text).toContain("$1,029.00 Mississippi: Total amount due (Form 80-105, line 37)");
    expect(text).toContain("$31,598.00 Mississippi: Column B, line 16: taxable income");
    // Neither how to file it nor the list's sentence while its forms aren't out: they come with the list.
    expect(text).not.toContain(said(mississippi.toDo.joint));
    expect(text).not.toContain(said(mississippi.mail));
    expect(text).not.toContain(listedOf("MS"));
    expect(text).not.toMatch(/P\.O\. Box 2305|P\.O\. Box 23192/);
  });

  it("isn't printed when it is refused: a Mississippi credit of the spouse's", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.msOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason =
      "Mississippi credits other than the dependent care credit (Form 80-401), such as the long-term care insurance credit, the charitable contribution credits, the child adoption credit, a business credit, or a credit carried over from another year, aren't worked out by Taxi";
    expect(self.unhandled).toContain(reason);
    expect(self.lines.find((line) => line.id === "MS105.37")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
