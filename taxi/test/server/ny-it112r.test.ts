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

// New York's 2026 resident credit, Form IT-112-R, through the API (SUG-12317, figures SUG-12306): a New York resident whose
// wages New Jersey taxed gets Form IT-201's line 41 from the other state's tax entered, and Form IT-112-R printed with
// the New Jersey return Taxi prepares beside it; a Yes to income other than wages there isn't printed. Blank pages stand
// in for the state agencies' forms, so what Taxi draws is all there is to read.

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

const credit = goldenCase("us-2026/ny-it112r-nj-limit-not-binding") as Golden;
/** The New Jersey NJ-1040NR's answers, for the return Taxi prepares beside New York's. */
const newJersey = { njYearWages: "80000", njDisabled: false, njVeteran: false, njPartner: false, njOtherItems: false, njNrTelecommute: false, njDwelling: false, njNrEstimatedPayments: "0", njMedicalExpenses: "0", njBest: "0", njClass: "0", njTuition: "0" };

describe("a 2026 Form IT-201 with Form IT-112-R through the API", () => {
  it("credits New Jersey's tax on line 41 as the golden case says, stores only the answers entered, and prints Form IT-112-R", async () => {
    const { ids } = await enter(credit, (answers) => {
      Object.assign(answers.p1!, newJersey);
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    const lines = Object.fromEntries(self.lines.map((line) => [line.id, line.value]));
    for (const id of ["IT201.33", "IT201.38", "IT201.46", "IT201.62", "IT201.80"]) expect(lines[id], id).toBe(credit.expected.p1![id]);
    expect(self.lines.filter((line) => line.status !== "complete")).toEqual([]);
    expect([...self.missing, ...self.estimates]).toEqual([]);
    expect(self.unhandled).toEqual([]);
    expect(self.questions).toEqual(expect.arrayContaining(["ny112rOtherTax", "ny112rOtherWages", "ny112rOtherPayments", "ny112rOtherIncome", "ny112rWorkOutside", "ny112rDualResident"]));
    // What is stored: the form's entries and the two answers, as entered.
    const stored = estimate.input.answers[ids.p1!]!;
    expect({ tax: stored.ny112rOtherTax, wages: stored.ny112rOtherWages, payments: stored.ny112rOtherPayments, income: stored.ny112rOtherIncome, outside: stored.ny112rWorkOutside, dual: stored.ny112rDualResident }).toEqual({
      tax: "2948", wages: "80000", payments: "0", income: "no", outside: "no", dual: "no",
    });
    // The PDF: Form IT-112-R's limit (line 26's decimal and line 27) and credit.
    const text = (await pdfText(ids.p1!)).join(" ");
    expect(text).toContain("0.9816");
    expect(text).toMatch(/\b3734\b/);
    expect(text).toMatch(/\b2948\b/);
  }, 30_000);

  it("asks the other state's tax until it is entered, and doesn't print the return then (409)", async () => {
    const { ids } = await enter(credit, (answers) => {
      Object.assign(answers.p1!, newJersey);
      delete answers.p1!.ny112rOtherTax;
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.missing.map((each) => each.question)).toContain("ny112rOtherTax");
    expect(self.lines.find((line) => line.id === "IT201.80")!.value).toBeNull();
    await json(server.call("GET", `/api/years/2026-us/returns/${ids.p1!}/forms`), 409);
  }, 30_000);

  it("doesn't print a return whose other state taxed income other than wages (409), naming Form IT-112-R", async () => {
    const { ids } = await enter(credit, (answers) => {
      Object.assign(answers.p1!, newJersey, { ny112rOtherIncome: "yes" });
    });
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    const self = estimate.result.people.find((each) => each.personId === ids.p1)!;
    expect(self.unhandled.join(" ")).toContain("Taxi's Form IT-112-R takes only wages another state taxed");
    expect(self.lines.find((line) => line.id === "IT201.80")!.value).toBeNull();
    const refused = await json<{ error: { code: string; message: string } }>(server.call("GET", `/api/years/2026-us/returns/${ids.p1!}/forms`), 409);
    expect(refused.error.message).toContain("Form IT-112-R");
  }, 30_000);
});
