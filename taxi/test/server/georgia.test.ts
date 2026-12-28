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

// Georgia's 2026 Form 500 through the API (SUG-7137): a couple filing jointly in Georgia with three children and a baby
// expected, from the golden case ga-joint-children-unborn, is worked out as the case says, and its worksheet names Form
// 500 by the Georgia Department of Revenue while Taxi lists no Georgia form; a refusal keeps it from printing.

let server: TestServer;
afterEach(() => server.close());

/** No 2026 form is listed: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is listed: ${url} was asked for`);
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

const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/ga-joint-children-unborn.json"), "utf8")) as {
  input: EngineInput;
  expected: Record<string, Record<string, string>>;
};

/** The golden case's couple and children, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  for (const each of golden.input.family.dependants ?? []) {
    const child = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: "child", birthDate: each.birthDate } }), 201);
    ids[each.id] = child.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "GA", residentAllYear: true })) },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
  for (const each of golden.input.family.dependants ?? []) answers[each.id] = structuredClone(each.answers ?? {});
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

describe("a 2026 Form 500 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while Form 500 isn't listed", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["GA500.8", "GA500.10", "GA500.15c", "GA500.16", "GA500.22", "GA500.23", "GA500.28", "GA500.46", "GA500.45"]) {
      expect(lines[id], id).toBe(golden.expected.p1![id]);
    }
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint Form 500 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("GA"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // Taxi lists no Georgia form: the worksheet names Form 500 by its agency, and sums Form 500 up after the federal return.
    expect(text).toContain("Georgia Department of Revenue: Form 500");
    expect(text).toContain(
      "$2,657.00 Georgia: Refund (Form 500, line 46) $120,000.00 Georgia: Federal adjusted gross income (Form 500, line 8) $115,000.00 Georgia: Georgia adjusted gross income (Form 500, line 10) $65,000.00 Georgia: Georgia taxable income (Form 500, line 15c) $3,244.00 Georgia: Tax (Form 500, line 16) $250.00 Georgia: Total credits used (Form 500, line 22)",
    );
  });

  it("isn't printed when it is refused: a Georgia credit filed only electronically", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p1!.gaSchedule2Credits = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const message =
      "Georgia credits claimed on Form 500 Schedule 2, such as the qualified education expense (GOAL scholarship), rural hospital, education donation or foster child donation credits, can only be claimed on a return filed electronically, which Taxi doesn't do";
    expect(self.unhandled).toContain(message);
    expect(self.lines.find((line) => line.id === "GA500.45")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("Georgia credits claimed on Form 500 Schedule 2");
  });
});
