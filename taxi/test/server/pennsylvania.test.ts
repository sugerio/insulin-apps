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

// Pennsylvania's 2026 PA-40 through the API (SUG-7135), on a stack the switch opens the United States' 2026 on
// (TAXI_TEST_OPEN_YEARS, lib/test-years.ts): a couple filing jointly in Pennsylvania, from the golden case pa-joint, is
// worked out as the case says, its PA-40 is named as not out yet on its worksheet, with what it doesn't prepare; a
// refusal keeps it from printing. A single filer with U.S. territory bonds, from pa-territory-and-other-state-bonds, gets
// PA Schedule A line 8 on the worksheet (incident SUG-10842, PA1).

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

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };
const goldenCase = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as Golden;
const golden = goldenCase("pa-joint");

/** The golden case's people (pa-joint's couple by default), their answers and slips, entered through the API, with the slips confirmed. */
async function enter(change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}, { input } = golden): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  const family = input.family.maritalStatus === "married" ? { maritalStatus: "married", filingStatus: input.family.filingStatus } : { maritalStatus: input.family.maritalStatus };
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, ...family, adults: input.people.map((each) => ({ personId: ids[each.id], province: "PA", residentAllYear: true })) },
    }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = structuredClone(input.answers);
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

describe("a 2026 PA-40 through the API", () => {
  it("is worked out as the golden case says, beside the federal return, and printed as the worksheet while the PA-40 isn't out", async () => {
    const { ids, year } = await enter();
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["PA40.9", "PA40.11", "PA40.12", "PA40.21", "PA40.24", "PA40.30", "PA40.28"]) expect(lines[id], id).toBe(golden.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    // The joint PA-40 is the person preparing's: none of its lines is on the spouse's return.
    expect(estimate.result.people.find((each) => each.personId === ids.p2)!.lines.filter((line) => line.id.startsWith("PA"))).toEqual([]);

    const text = await worksheet(ids.p1!);
    // No 2026 form is out: the worksheet names the PA-40 by its agency, and sums the PA-40 up after the federal return.
    expect(text).toContain("Forms not out yet Pennsylvania Department of Revenue: PA-40");
    // The IRS's 2026 forms the return uses are out and printed (SUG-8864).
    expect(text).not.toContain("IRS: Form 1040");
    expect(text).toContain("$365.00 Pennsylvania: Refund (PA-40, line 30) $192,000.00 Pennsylvania: Total PA taxable income (PA-40, line 9)");
    expect(text).toContain("A local earned income tax return for 2026, filed with the tax collector for where you live");
  });

  it("takes U.S. territory bond interest off on PA Schedule A line 8, which the worksheet gives with its description and source", async () => {
    const bonds = goldenCase("pa-territory-and-other-state-bonds");
    const { ids, year } = await enter(undefined, bonds);
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.questions).toContain("paExemptInterestTerritories");
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["PA40.9", "PA40.11", "PA40.12", "PA40.30", "PA40.28"]) expect(lines[id], id).toBe(bonds.expected.p1![id]);

    // Each line's amount reads before its label in the PDF's text.
    const text = await worksheet(ids.p1!);
    expect(text).toContain(
      "$1,500.00 PAA.8 PA Schedule A, line 8: other reduction adjustments (interest on U.S. territory obligations) = line.PA.ownTerritoryInterest Schedule A (2025), line 8:",
    );
    expect(text).toContain('its description "Interest on U.S. territory obligations"');
    expect(text).toContain(
      "PIT Bulletin 2024-01; 48 USC 745 (Puerto Rico), 1423a (Guam), 1403 (U.S. Virgin Islands) and 1670(b) (American Samoa, bonds issued after October 16, 2004, by Pub. L. 108-326; its industrial development bonds, under 1670 since 1984); the Covenant with the Northern Mariana Islands, 607(a)",
    );
    expect(text).toContain("$2,000.00 PAA.9 PA Schedule A, line 9: interest Pennsylvania doesn't tax = line.PAA.6 + line.PAA.7 + line.PAA.8");
    // The answer is among those the return uses.
    expect(text).toContain(
      "$1,500.00 Of your tax-exempt interest (Form 1099-INT, box 8), the part from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds)",
    );
  });

  it("isn't printed when it is refused: spouses who must file separate PA-40s", async () => {
    const { ids, year } = await enter((answers) => {
      answers.p1!.paSeparateRequired = true;
    });
    expect(year.returns.find((each) => each.personId === ids.p1)!.steps.finish).not.toBe("done");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled).toContain(
      "You must file separate PA-40s, because one of you owes child or spousal support, another debt to the PA Department of Human Services, or a court-ordered obligation. Taxi doesn't prepare two PA returns from one joint federal return yet",
    );
    expect(self.lines.find((line) => line.id === "PA40.28")!.value).toBeNull();
    // Refused as a return that isn't finished (409), naming the refusal, not as a failure.
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1}/forms`), 409);
    expect(refused.error.code).toBe("conflict");
    expect(refused.error.message).toContain("You must file separate PA-40s");
  });
});
