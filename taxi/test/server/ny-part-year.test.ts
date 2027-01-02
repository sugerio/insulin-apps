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

// New York's 2026 part-year resident return, Form IT-203, through the API (SUG-12315, figures SUG-12306): a mover from
// New York to Florida gets Form IT-203 from the columns they enter; pair B, from New York to New Jersey, gets it with the
// NJ-1040 whose Schedule NJ-COJ reads New York's tax on the nonresident period; a part-year New York City resident's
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

const moverOut = goldenCase("us-2026/ny-py-ny-to-fl") as Golden;
const pair = goldenCase("us-2026/ny-py-pair-to-nj") as Golden;

describe("a 2026 part-year Form IT-203 through the API", () => {
  it("works out a mover from New York to Florida as the golden case says, storing only the answers entered", async () => {
    const { ids } = await enter(moverOut);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IT203.31", "IT203.31s", "IT203.46", "IT203.59", "IT203.66", "IT203.70"]) expect(lines[id], id).toBe(moverOut.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates]).toEqual([]);
    expect(self.unhandled).toEqual([]);
    expect(self.lines.some((line) => line.id.startsWith("IT201"))).toBe(false);
    // What is stored: where they lived and the two columns entered, as answers, and nothing else of them.
    const stored = estimate.input.answers[ids.p1!]!;
    expect({ residence1State: stored.residence1State, residence2State: stored.residence2State, residence2From: stored.residence2From, nyResidentWages: stored.nyResidentWages, nyNonresidentNyWages: stored.nyNonresidentNyWages, nyResidentInterest: stored.nyResidentInterest }).toEqual({
      residence1State: "NY", residence2State: "FL", residence2From: "2026-09-01", nyResidentWages: "63000", nyNonresidentNyWages: "0", nyResidentInterest: "300",
    });
    // The PDF: Form IT-203 named among the forms not out yet, and Form IT-203-B for item H's Schedule B.
    const text = (await pdfText(ids.p1!)).join(" ");
    expect(text).toContain("Form IT-203, Nonresident and Part-Year Resident Income Tax Return (New York State)");
  });

  it("works out pair B: the part-year Form IT-203 and the NJ-1040 whose Schedule NJ-COJ reads its tax on the nonresident period", async () => {
    const { ids } = await enter(pair);
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IT203.31", "IT203.31s", "IT203.46", "IT203.68", "NJ1040.42", "NJ1040.43", "NJ1040.80"]) expect(lines[id], id).toBe(pair.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates]).toEqual([]);
    expect(self.unhandled).toEqual([]);
    // Box 9a is New York's tax on column C ($4,881 × 54,000 / 100,300 = $2,628): New Jersey's two entries aren't asked.
    expect(self.questions).not.toContain("njCojTax");
    expect(self.questions).not.toContain("njCojIncome");
    const text = (await pdfText(ids.p1!)).join(" ");
    expect(text).toMatch(/2,628(\.00)?|2628/);
  });

  it("doesn't print a part-year New York City resident's IT-203 (409), naming Form IT-360.1", async () => {
    const { ids } = await enter(moverOut, (answers) => {
      Object.assign(answers.p1!, { nyLocality: "nyc" });
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled.join(" ")).toContain("Form IT-360.1");
    expect(self.lines.find((line) => line.id === "IT203.70")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1!}/forms`), 409);
    expect(refused.error.message).toContain("Form IT-360.1");
  });
});
