import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { openForTests } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// Ohio's 2026 IT 1040 through the API (SUG-9751), on a stack the switch opens the United States' 2026 on
// (TAXI_TEST_OPEN_YEARS, lib/test-years.ts): a single Ohio resident, from the golden case oh-single-wages, is worked out
// as the case says, and the worksheet printed while no 2026 form is out names Form IT 1040 by the department, and the
// school district and city income tax returns Taxi doesn't prepare (PR #132's e2e, B1).

let server: TestServer;
afterEach(() => {
  server.close();
  openForTests([]);
});

/** No 2026 form is out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: noForms }, { TAXI_TEST_OPEN_YEARS: "us:2026" });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/oh-single-wages.json"), "utf8")) as { input: EngineInput; expected: Record<string, Record<string, string>> };

/** The golden case's person, their answers and slips, entered through the API, with the slips confirmed. */
async function enter(): Promise<{ id: string; year: TaxYear }> {
  const [each] = golden.input.people;
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each!.name, relationship: each!.role, birthDate: each!.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "OH", residentAllYear: true }] } }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers: golden.input.answers.p1 } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { id: person.id, year };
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

describe("a 2026 IT 1040 through the API", () => {
  it("is worked out as the golden case says, and its worksheet names the returns Taxi doesn't prepare while the IT 1040 isn't out", async () => {
    const { id, year } = await enter();
    expect(year.returns.find((each) => each.personId === id)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === id)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const line of ["IT1040.1", "IT1040.3", "IT1040.5", "IT1040.10", "IT1040.17", "IT1040.22", "IT1040.26"]) expect(lines[line], line).toBe(golden.expected.p1![line]);

    const text = await worksheet(id);
    expect(text).toContain("Forms not out yet Ohio Department of Taxation: Form IT 1040");
    // The IRS's 2026 forms the return uses are out and printed (SUG-8864).
    expect(text).not.toContain("IRS: Form 1040");
    expect(text).toContain("Forms to fill in yourself");
    expect(text).toContain("Ohio's school district income tax return for 2026 (Form SD 100), if your school district taxes income");
    expect(text).toContain("A municipal income tax return for 2026, with your Ohio city or village, if it taxes income");
  });
});
