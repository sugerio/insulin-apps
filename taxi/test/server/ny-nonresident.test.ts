import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";

// New York's 2026 nonresident return, Form IT-203, through the API (SUG-12313, figures SUG-12306): a New Jersey resident
// with New York wages gets Form IT-203 and the NJ-1040 with Schedule NJ-COJ, whose credit reads the IT-203's tax; a
// Floridian with New York wages gets Form IT-203 alone, with Form IT-203-B's Schedule A printed; a statutory resident's
// return isn't printed. Blank pages stand in for the state agencies' forms, so what Taxi draws is all there is to read.

let server: TestServer;
afterEach(() => {
  server.close();
});

const rules = rulesFor("us", 2026)!;

/** A state agency's form: blank pages, as many as its layout's. The IRS's 2026 forms are kept as downloaded. */
const blankForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    const form = [...rules.forms.values()].find((each) => each.url === url);
    if (!form) throw new Error(`${url} was asked for`);
    const pdf = await PDFDocument.create();
    for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
    return pdf.save();
  },
};

beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: blankForms });
  await keepIrsForms2026(server.db);
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

type Golden = { input: EngineInput; expected: Record<string, Record<string, string>> };

/** A golden case's people, answers and slips entered through the API, with the slips confirmed. */
async function enter(golden: Golden, change: (answers: Record<string, Record<string, string | boolean>>) => void = () => {}): Promise<{ ids: Record<string, string>; year: TaxYear }> {
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) {
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each.name, relationship: each.role, birthDate: each.birthDate } }), 201);
    ids[each.id] = person.id;
  }
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: Object.values(ids) } }), 201);
  const married = golden.input.family.maritalStatus === "married";
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: {
        revision: year.revision,
        maritalStatus: golden.input.family.maritalStatus,
        ...(married ? { filingStatus: golden.input.family.filingStatus } : {}),
        adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: each.province, residentAllYear: true })),
      },
    }),
  );
  for (const slip of golden.input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  const answers = structuredClone(golden.input.answers);
  change(answers);
  for (const [personId, each] of Object.entries(answers)) {
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: ids[personId], answers: each } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  return { ids, year };
}

/** The printed PDF's text, page by page. */
async function pdfText(personId: string): Promise<string[]> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    pages.push((await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])).join(" "));
  }
  return pages;
}

const pair = goldenCase("us-2026/ny-nr-pair-nj-commuter") as Golden;
const florida = goldenCase("us-2026/ny-nr-fl-schedule-a") as Golden;

describe("a 2026 Form IT-203 through the API", () => {
  it("works out a New Jersey resident's IT-203 and the NJ-1040's Schedule NJ-COJ from it, as the golden case says", async () => {
    const { ids } = await enter(pair);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IT203.31", "IT203.31s", "IT203.46", "IT203.59", "IT203.66", "IT203.68", "NJ1040.42", "NJ1040.43", "NJ1040.80"]) {
      expect(lines[id], id).toBe(pair.expected.p1![id]);
    }
    // Line 45, a ratio, isn't among the amounts the estimate shows.
    expect(lines["IT203.45"]).toBeUndefined();
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates]).toEqual([]);
    expect(self.unhandled).toEqual([]);
    // Schedule NJ-COJ's box 9a is the IT-203's line 50 ($4,273): the two entries New Jersey would ask aren't asked.
    expect(self.questions).not.toContain("njCojTax");
    // What is stored: the answers as entered, New York's included, and nothing else of them.
    const stored = estimate.input.answers[ids.p1!]!;
    expect({ nyWorkedOutside: stored.nyWorkedOutside, nyLivingQuarters: stored.nyLivingQuarters, nyYonkersEarnings: stored.nyYonkersEarnings }).toEqual({ nyWorkedOutside: false, nyLivingQuarters: false, nyYonkersEarnings: false });
    // The PDF: the NJ-1040 and Schedule NJ-COJ printed, and Form IT-203 named among the forms not out yet, with Form IT-2.
    const text = (await pdfText(ids.p1!)).join(" ");
    expect(text).toContain("Form IT-203, Nonresident and Part-Year Resident Income Tax Return (New York State)");
    expect(text).toMatch(/4,273(\.00)?/);
  });

  it("works out a Floridian's IT-203 alone, and prints Form IT-203-B's Schedule A from the days", async () => {
    const { ids } = await enter(florida);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IT203.31", "IT203.31s", "IT203.46", "IT203.68"]) expect(lines[id], id).toBe(florida.expected.p1![id]);
    expect(self.lines.some((line) => line.id.startsWith("NJ") || line.id.startsWith("IT201"))).toBe(false);
    const stored = estimate.input.answers[ids.p1!]!;
    expect([stored.nyDaysTotal, stored.nyDaysOutside, stored.nyDaysHome]).toEqual(["365", "58", "28"]);
    const pages = await pdfText(ids.p1!);
    const scheduleA = pages.find((page) => page.includes("0.8712"));
    expect(scheduleA).toBeDefined();
    expect(scheduleA).toContain("95832");
    expect(scheduleA).toContain("233");
  });

  it("doesn't print a statutory resident's IT-203 (409), naming Form IT-201", async () => {
    const { ids } = await enter(florida, (answers) => {
      Object.assign(answers.p1!, { nyLivingQuarters: true, nyAbodeSubstantiallyAllYear: true, ny184Days: true });
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled.join(" ")).toContain("on Form IT-201 rather than Form IT-203");
    expect(self.lines.find((line) => line.id === "IT203.68")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1!}/forms`), 409);
    expect(refused.error.message).toContain("a statutory resident");
  });
});
