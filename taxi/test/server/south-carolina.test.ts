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

// South Carolina's 2026 SC1040 through the API (SUG-11852), the United States' 2026 being open: a couple filing jointly
// with three children, from the golden case sc-joint-children, is worked out as the case says, and its PDF is the IRS's
// 2026 forms it uses and the worksheet, naming the SC1040 and Schedule ADJ as not out yet by the South Carolina
// Department of Revenue, with South Carolina's caution; a refusal keeps it from printing.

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
const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/sc-joint-children.json"), "utf8")) as Golden;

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
        adults: input.people.map((each) => ({ personId: ids[each.id], province: "SC", residentAllYear: true })),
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

describe("a 2026 SC1040 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while South Carolina's forms aren't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["F1040.11a", "SC1040.1", "SC1040.5", "SC1040.6", "SC1040.14", "SC1040.15", "SC1040.23", "SC1040.30", "SC1040.34"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint SC1040 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("SC1040"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // The IRS's 2026 forms the return uses are out and print first (SUG-8864); South Carolina's aren't: the worksheet
    // names them by their agency, and sums the SC1040 up.
    expect(text).toContain(
      "filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return; Schedule 8812 (Form 1040), Credits for Qualifying Children and Other Dependents.",
    );
    expect(text).toContain("Forms not out yet South Carolina Department of Revenue: Form SC1040, Individual Income Tax Return");
    expect(text).toContain("South Carolina Department of Revenue: Schedule ADJ, South Carolina Adjustments Schedule");
    // No earned income tax credit: no SC1040TC.
    expect(text).not.toContain("Form SC1040TC, Tax Credits");
    expect(text).toContain("$2,473.00 South Carolina: Refund (Form SC1040, line 30) $120,000.00 South Carolina: Federal adjusted gross income (Form SC1040, line 1)");
    expect(text).toContain("$78,740.00 South Carolina: Income subject to tax (Form SC1040, line 5) $3,137.00 South Carolina: Tax (Form SC1040, line 6)");
  });

  it("isn't printed when it is refused: another South Carolina credit", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p2!.scOtherCredits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const reason = "South Carolina credits other than the earned income tax credit aren't worked out by Taxi";
    expect(self.unhandled.join("\n")).toContain(reason);
    expect(self.lines.find((line) => line.id === "SC1040.34")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain(reason);
  });
});
