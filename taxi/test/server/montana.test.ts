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

// Montana's 2026 Form 2 through the API (SUG-12299): retirees filing jointly in Montana, from the golden case
// mt-retirees-joint (line 7 for both, Montana tax withheld on Forms 1099-R, estimated payments), are worked out as the
// case says, its forms are named as not out yet on its worksheet by the Montana Department of Revenue, with none of its
// filing steps or the list's sentence while they aren't out; a refusal keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** The IRS's 2026 forms are kept (keepIrsForms2026) and Montana's aren't out: printing downloads none. */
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

const golden = goldenCase<{ input: EngineInput; expected: Record<string, Record<string, string>> }>("us-2026/mt-retirees-joint");

/** The golden case's couple, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    ids[each.id] = (await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201)).id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "MT", residentAllYear: true })) },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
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

const montana = rulesFor("us", 2026)!.states.find((state) => state.code === "MT")!;
const said = (text: string) => text.replace(/\s+/g, " ");

describe("a 2026 Montana Form 2 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while its forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["MT2.8", "MT2.9", "MT2.16", "MT2.27", "MT2.23"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect([lines["MT2.8"], lines["MT2.27"]]).toEqual(["17280", "888"]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect(self.unhandled).toEqual([]);
    // The joint Form 2 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("MT2."))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // No 2026 form is out: the worksheet names Form 2 by its agency, and sums Form 2 up after the federal return on the
    // 2026 instructions' lines: federal taxable income, line 7 for both spouses, the tax and the refund.
    expect(text).toContain("Montana Department of Revenue: Form 2, Montana Individual Income Tax Return");
    expect(text).not.toContain("Form 2 Schedule I");
    expect(text).toContain("$28,900.00 Montana: Federal taxable income for Montana (Form 2, line 4)");
    expect(text).toContain("$11,620.00 Montana: Subtraction for taxpayers 65 or older (Form 2, line 7)");
    expect(text).toContain("$812.00 Montana: Montana tax (Form 2, line 9)");
    expect(text).toContain("$888.00 Montana: Refund (Form 2, line 27)");
    // Neither how to file it nor the list's sentence while its forms aren't out: they come with the list.
    expect(text).not.toContain(said(montana.toDo.joint));
    expect(text).not.toContain(said(montana.mail));
    expect(text).not.toContain(listedOf("MT"));
    expect(text).not.toMatch(/PO Box 6308|PO Box 6577/);
  });

  it("isn't printed when it is refused: the spouse's Elderly Homeowner/Renter Credit", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.mtElderlyCredit = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "Montana's Elderly Homeowner/Renter Credit (Schedule 2EC) isn't worked out by Taxi";
    expect(self.unhandled).toContain(reason);
    expect(self.lines.find((line) => line.id === "MT2.27")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
