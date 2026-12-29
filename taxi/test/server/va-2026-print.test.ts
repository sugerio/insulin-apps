import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFArray, PDFDocument, PDFName, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { fillsOf, textsOf, type FilledShape, type PageText } from "../support/pdf.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A 2026 Virginia return downloaded on Virginia's own forms through the API (SUG-10759). The repository never holds an
// agency's PDF, so each form is a stand-in with as many pages (their SHA-256 isn't checked here; the layouts pin the real
// PDFs', test/engine/us-2026-va-forms.test.ts), and on each the kind of marks Virginia's pages keep (SUG-10745 §1.2):
// "WEB" and the form's number at the top, the bars of a barcode, and a fill-in field. Taxi takes the field away, keeps
// those marks, adds no other mark of its own but the entries, and writes them in their places: each amount one digit
// per cell of its comb, a loss unsigned with its LOSS box filled, the first four letters of each last name one per box,
// and filled ovals (a filled shape of the oval's size: the ellipse itself is #152's, test/server/print-settings.test.ts).

const rules = rulesFor("us", 2026)!;
const F760 = rules.forms.get("F760")!;

let server: TestServer;
beforeEach(async () => {
  server = await startServer({ now: () => 1_798_761_600_000, forms: standIn });
  await keepIrsForms2026(server.db);
});
afterEach(() => server.close());

/** A Code 39 barcode's bars, as Virginia's pages draw them at the top right: filled rectangles. */
const BARS = Array.from({ length: 12 }, (_, index) => ({ x: 400 + index * 6, y: 728, width: index % 3 === 0 ? 2.4 : 0.8, height: 14 }));

/** Each 2026 form listed: its pages, each with "WEB", its number and its barcode's bars, and a fill-in field on page 1. */
const standIn: FormSource = {
  checkHash: false,
  async fetch(url) {
    const form = [...rulesFor("us", 2026)!.forms.values()].find((each) => each.url === url);
    if (!form) throw new Error(`No 2026 form is listed: ${url} was asked for`);
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let page = 0; page < form.pages; page += 1) {
      const sheet = pdf.addPage([612, 792]);
      sheet.drawText("WEB", { x: 36, y: 748.7, size: 8, font });
      sheet.drawText("2601031", { x: 37.2, y: 729, size: 6, font });
      for (const bar of BARS) sheet.drawRectangle({ ...bar, color: rgb(0, 0, 0) });
    }
    pdf.getForm().createTextField("Your Name").addToPage(pdf.getPage(0), { x: 37.5, y: 688.2, width: 132, height: 15.5 });
    return pdf.save();
  },
};

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** The answers each Virginia return carries. */
const VIRGINIA = {
  livedInStateAllYear: true,
  vaSubtractions: false,
  vaCredits: false,
  ...{ vaOtherStateInterest: "0", va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0" },
};

/** A single person's golden case, moved to Virginia and entered through the API: a finished 2026 return. */
async function finishedInVirginia(name: string): Promise<Person> {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  const [each] = input.people;
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each!.name, relationship: each!.role, birthDate: each!.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: "VA", residentAllYear: true }] } }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers: { ...input.answers[each!.id], ...VIRGINIA } } }));
  if (input.slips.length > 0) year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  expect(year.returns[0]!.steps.finish).toBe("done");
  return person;
}

const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
  ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasOtherSales: false },
  ...{ died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
  ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
  ...VIRGINIA,
};

/** Chris and Riya Patel, married filing jointly in Virginia, each with a W-2: a finished 2026 joint Virginia return. */
async function finishedJoint(): Promise<Person> {
  const addPerson = (name: string, relationship: string, birthDate: string) => json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);
  const chris = await addPerson("Chris Patel", "self", "1986-01-01");
  const riya = await addPerson("Riya Patel", "spouse", "1988-02-02");
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [chris.id, riya.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: "married", filingStatus: "joint", adults: [chris, riya].map((each) => ({ personId: each.id, province: "VA", residentAllYear: true })) },
    }),
  );
  for (const [each, wages, issuer] of [[chris, "90000", "Northwind"], [riya, "30000", "Contoso"]] as const) {
    const boxes = { 1: wages, 2: "5000", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2), 15: "VA", 16: wages, 17: "2000" };
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: each.id, type: "W2", issuer, boxes } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: each.id, answers: ANSWERS } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  expect(year.returns[0]!.steps.finish).toBe("done");
  return chris;
}

/** The PDF a person's return downloads as. */
async function download(personId: string): Promise<ArrayBuffer> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.arrayBuffer();
}

/** Form 760's first page in a download: the IRS's 2026 forms print first, on blank pages (test/support/irs-2026.ts). */
async function firstVirginiaPage(bytes: ArrayBuffer): Promise<number> {
  const first = (await textsOf(bytes)).findIndex((texts) => texts.some((text) => text.text === "WEB"));
  expect(first).toBeGreaterThanOrEqual(2);
  return first;
}

/** The texts a page draws on a baseline, left to right, each with the middle of its width. */
const onLine = (texts: PageText[], y: number) =>
  texts
    .filter((text) => Math.abs(text.y - y) < 0.2)
    .sort((a, b) => a.x - b.x)
    .map((text) => [text.text, Math.round((text.x + text.width / 2) * 10) / 10]);
/** The middle of each of the last `count` of a comb's cells: x + cell × (n + ½). */
const cells = (x: number, cell: number, of: number, count: number) => Array.from({ length: count }, (_, index) => Math.round((x + cell * (of - count + index + 0.5)) * 10) / 10);
/** A filled shape centred at x and y, of this width and height, within a tenth of a point. */
const filledAt = (shapes: FilledShape[], x: number, y: number, width: number, height: number) =>
  shapes.some((shape) => Math.abs(shape.x0 - (x - width / 2)) < 0.1 && Math.abs(shape.x1 - (x + width / 2)) < 0.1 && Math.abs(shape.y0 - (y - height / 2)) < 0.1 && Math.abs(shape.y1 - (y + height / 2)) < 0.1);

describe("a 2026 Virginia return's download", () => {
  it("writes a loss on line 1 unsigned, one digit per cell, and fills the LOSS box beside it, keeping the page's own marks", async () => {
    // negative-agi-loss-only, in Virginia: a federal AGI of -$3,000.
    const nora = await finishedInVirginia("negative-agi-loss-only");
    const bytes = await download(nora.id);
    const printed = await PDFDocument.load(bytes);
    // The IRS's forms, Form 760's two pages, then the worksheet; no fill-in field is left.
    const first = await firstVirginiaPage(bytes);
    expect(printed.getPageCount()).toBeGreaterThan(first + F760.pages);
    expect(printed.catalog.has(PDFName.of("AcroForm"))).toBe(false);
    const annotations = (page: PDFPage) => page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.size() ?? 0;
    expect(printed.getPages().slice(first, first + F760.pages).map(annotations)).toEqual([0, 0]);
    const [texts, shapes] = [(await textsOf(bytes))[first]!, (await fillsOf(bytes))[first]!];
    const line1 = F760.fields.find((field) => field.key === "1" && field.kind === "amount")!;
    if (line1.kind !== "amount") throw new Error("Line 1 is an amount");
    expect(onLine(texts, line1.y)).toEqual(["3", "0", "0", "0"].map((digit, index) => [digit, cells(line1.x, line1.cell!, line1.cells!, 4)[index]]));
    expect(texts.some((text) => /[-()]/.test(text.text) && Math.abs(text.y - line1.y) < 0.2)).toBe(false);
    const loss = line1.negative!;
    if (loss.mark !== "fill") throw new Error("Line 1's LOSS box is filled");
    expect(filledAt(shapes, loss.x, loss.y, loss.width, loss.height)).toBe(true);
    // The page's own marks are as they were: "WEB", the form's number, and every bar of its barcode.
    expect(texts.map((text) => text.text)).toEqual(expect.arrayContaining(["WEB", "2601031"]));
    for (const bar of BARS) expect(filledAt(shapes, bar.x + bar.width / 2, bar.y + bar.height / 2, bar.width, bar.height), `bar at ${bar.x}`).toBe(true);
    // Nothing else is drawn but the entries: every other text on an entry's baseline, and every other filled shape one of
    // the four LOSS boxes (lines 1, 3, 9 and 15).
    const baselines = F760.fields.filter((field) => field.page === 1).map((field) => field.y);
    const others = texts.filter((text) => text.text !== "WEB" && text.text !== "2601031");
    expect(others.length).toBeGreaterThan(20);
    expect(others.filter((text) => !baselines.some((y) => Math.abs(text.y - y) < 0.2)).map((text) => text.text)).toEqual([]);
    expect(shapes).toHaveLength(BARS.length + 4);
  });

  it("refuses a Virginia form that isn't the PDF its layout was measured on, naming who changed it", async () => {
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: { ...standIn, checkHash: true } });
    await keepIrsForms2026(server.db);
    const nora = await finishedInVirginia("negative-agi-loss-only");
    const response = await server.call("GET", `/api/years/2026-us/returns/${nora.id}/forms`);
    const refused = (await response.json()) as { error: { code: string; message: string } };
    expect([response.status, refused.error.code]).toEqual([503, "unavailable"]);
    expect(refused.error.message).toMatch(/^The Virginia Department of Taxation has changed Form 760, Virginia Resident Income Tax Return on tax\.virginia\.gov/);
  });

  it("writes both last names' first four letters one per box, Filing Status 2, and fills the oval for no use tax due", async () => {
    const chris = await finishedJoint();
    const bytes = await download(chris.id);
    const first = await firstVirginiaPage(bytes);
    const [page1, page2] = (await textsOf(bytes)).slice(first);
    const at = (key: string) => {
      const field = F760.fields.find((each) => each.key === key)!;
      return { ...field, cell: "cell" in field ? field.cell! : 0 };
    };
    for (const key of ["lastNameLetters", "spouseLastNameLetters"]) {
      const { x, y, cell } = at(key);
      expect(onLine(page1!, y), key).toEqual(["P", "A", "T", "E"].map((letter, index) => [letter, Math.round((x + cell * (index + 0.5)) * 10) / 10]));
    }
    expect(onLine(page1!, at("filingStatus").y).map(([text]) => text)).toEqual(["2"]);
    const oval = at("noUseTax");
    if (oval.kind !== "tick") throw new Error("noUseTax is a tick");
    expect(filledAt((await fillsOf(bytes))[first + 1]!, oval.x, oval.y, oval.width!, oval.height!)).toBe(true);
    expect(page2!.map((text) => text.text)).toEqual(expect.arrayContaining(["WEB"]));
  });
});
