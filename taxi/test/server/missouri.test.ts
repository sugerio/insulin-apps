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

// Missouri's 2026 MO-1040 through the API (SUG-12187), the United States' 2026 being open: a couple filing combined, 67
// and 66, who own their home, from the golden case mo-ptc-owners-joint, is worked out as the case says, with the property
// tax credit, and its PDF lists the entries of Forms MO-1040, MO-A, MO-PTS for the Missouri Department of Revenue's own
// fill-in forms, drawing none of them; a refusal keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** Missouri's forms are listed, never drawn, and the IRS's 2026 forms are kept (keepIrsForms2026): printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No form is drawn: ${url} was asked for`);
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
const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/mo-ptc-owners-joint.json"), "utf8")) as Golden;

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
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "MO", residentAllYear: true })),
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

describe("a 2026 MO-1040 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and lists Missouri's entries for DOR's own fill-in forms", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "MO1040.6", "MO1040.8", "MO1040.14", "MO1040.26", "MO1040.36", "MO1040.43", "MO1040.45", "MO1040.53", "MO1040.56"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(lines["MO1040.43"]).toBe("940");
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The combined MO-1040 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("MO1040"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // Missouri's forms are out and listed: the PDF names each of DOR's fill-in forms the return has, and what to type.
    expect(text).toContain("Missouri Department of Revenue");
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864), before the list.
    expect(text).toContain(
      "filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 1-A (Form 1040), Additional Deductions. After them comes the list",
    );
    for (const form of ["Form MO-1040, Individual Income Tax Return (Long Form)", "Form MO-A, Individual Income Tax Adjustments", "Form MO-PTS, Property Tax Credit Schedule"]) {
      expect(text, form).toContain(form);
    }
    // Owners, so no MO-CRP; no earned income credit, so no MO-WFTC; no premiums, so no Form 5695.
    for (const form of ["Form MO-CRP, Certification of Rent Paid", "Form MO-WFTC, Missouri Working Family Tax Credit", "Form 5695, Qualified Health"]) {
      expect(text, form).not.toContain(form);
    }
    expect(text).toContain("dor.mo.gov");
    expect(text).toContain("Qualifications: A. 65 years of age or older");
  });

  it("isn't printed when it is refused: a credit on Form MO-TC", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.moOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "You claim a Missouri credit on Form MO-TC, which Taxi doesn't prepare, so Taxi doesn't prepare your Missouri Form MO-1040";
    expect(self.unhandled).toContain(reason);
    expect(self.lines.find((line) => line.id === "MO1040.56")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
