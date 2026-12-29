import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { ANY_CAUTION, cautionOf } from "../support/state-caution.ts";

// A 2026 Virginia return's worksheet while a form of its year isn't out yet (SUG-10200): it holds Virginia's notes, what
// Taxi leaves out of the return that can make the amounts too high, under Virginia's name, and none of its filing steps
// (its toDo or where to mail it). Once every form is out, the worksheet is as before: the notes follow the toDo, then
// where to mail it, which ends with the caution (SUG-10757). Nor does the worksheet say the caution on a 2026 Virginia,
// Ohio or Pennsylvania return while the state's forms aren't out (test/support/state-caution.ts). Virginia's 2026 forms
// are out and printed (SUG-10759), and so are the IRS's 2026 forms such a return uses (SUG-8864): so that a Virginia
// return has a form not out yet, the IRS's 2026 Form 1040 is named as not out here, as it was before it was out, unless
// `formsOut.all`. The United States' 2026 is opened for this test only; the forms' pages print blank.

const formsOut = vi.hoisted(() => ({ all: false }));

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const openYears = (country: "ca" | "us") => [...actual.openYears(country), ...(country === "us" ? [2026] : [])];
  const rules = actual.rulesFor("us", 2026)!;
  const f1040 = rules.forms.get("F1040")!;
  const irsNotOut = {
    ...rules,
    forms: new Map([...rules.forms].filter(([id]) => id !== "F1040")),
    formsNotOut: [{ id: "F1040", title: f1040.title, site: "www.irs.gov", applies: f1040.applies, appliesText: f1040.appliesText }, ...rules.formsNotOut],
  };
  return {
    ...actual,
    openYears,
    isOpen: (country: "ca" | "us", year: number) => openYears(country).includes(year),
    rulesFor: (country: "ca" | "us", year: number) => (country === "us" && year === 2026 && !formsOut.all ? irsNotOut : actual.rulesFor(country, year)),
  };
});

let server: TestServer;
afterEach(() => {
  formsOut.all = false;
  server.close();
});

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** Blank pages for each form listed: Virginia's, and the IRS's once every form is out. */
const standIn: FormSource = {
  checkHash: false,
  async fetch(url) {
    const form = [...rulesFor("us", 2026)!.forms.values()].find((each) => each.url === url);
    if (!form) throw new Error(`No 2026 form is listed: ${url} was asked for`);
    const pdf = await PDFDocument.create();
    for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
    return pdf.save();
  },
};

const ANSWERS = {
  ...{ hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false },
  ...{ hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasOtherSales: false },
  ...{ died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false },
  ...{ partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false },
  ...{ canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" },
  ...{ livedInStateAllYear: true, vaOtherStateInterest: "0", vaSubtractions: false, va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0", vaCredits: false },
};

/** Chris and Riya Patel, married filing jointly in Virginia, each with a W-2: a finished 2026 joint Virginia return. */
async function finishedInVirginia(): Promise<Person> {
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

/** The worksheet's text, one string with single spaces, and its items as printed (a heading is one). */
async function worksheet(personId: string): Promise<{ text: string; items: string[] }> {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  return { text: items.join(" ").replace(/\s+/g, " "), items };
}

const virginia = rulesFor("us", 2026)!.states.find((state) => state.code === "VA")!;
const said = (text: string) => text.replace(/\s+/g, " ");
/** Virginia's notes on a joint return of two people with Social Security Numbers: every note but the ITIN's. */
const jointNotes = virginia.notes.filter((note) => note.line !== "VA.itin").map((note) => said(note.text));

describe("a 2026 Virginia return's worksheet", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: standIn });
    await keepIrsForms2026(server.db);
  });

  it("holds Virginia's notes under its name while a form isn't out, and none of its filing steps", async () => {
    expect(jointNotes).toHaveLength(3);
    const chris = await finishedInVirginia();
    const { text, items } = await worksheet(chris.id);
    expect(text).toContain("Not ready to file yet: these 2026 forms aren't out yet");
    // The IRS's Form 1040 isn't out here; Virginia's forms are, and are printed.
    expect(text).toContain("IRS: Form 1040, U.S. Individual Income Tax Return");
    expect(text).not.toContain("Virginia Department of Taxation: Form 760");
    expect(items).toContain("Notes on the Virginia return");
    const section = text.slice(text.indexOf("Notes on the Virginia return"));
    for (const note of jointNotes) expect(section).toContain(note);
    // Not its ITIN's, which this return doesn't have; nor how to file it: its toDo, or where to mail it.
    expect(text).not.toContain(said(virginia.notes.find((note) => note.line === "VA.itin")!.text));
    expect(text).not.toContain(said(virginia.toDo.joint));
    expect(text).not.toContain("Virginia: Form 760 and its schedules come after the federal forms");
    expect(text).not.toContain(said(virginia.mail));
    expect(text).not.toMatch(/Mail Form 760|PO Box 1498|Mail the return/);
  });

  it("says the notes after its toDo, and where to mail it, once every form is out, as before", async () => {
    formsOut.all = true;
    const chris = await finishedInVirginia();
    const { text, items } = await worksheet(chris.id);
    expect(text).not.toContain("Not ready to file yet");
    expect(items).not.toContain("Notes on the Virginia return");
    expect(text).toContain([virginia.toDo.joint, ...virginia.notes.filter((note) => note.line !== "VA.itin").map((note) => note.text), virginia.mail].map(said).join(" "));
    expect(text).toContain("Mail the return to the IRS address for your state on irs.gov/WhereToFile");
    expect(text.split(cautionOf("VA"))).toHaveLength(2);
    expect(text.split(ANY_CAUTION)).toHaveLength(2);
  });
});

const golden = (name: string) => JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };

/** A single resident's golden case (one person, their slips and answers), entered through the API: a finished 2026 return. */
async function finishedGolden(name: string): Promise<Person> {
  const { input } = golden(name);
  const [each] = input.people;
  const person = await json<Person>(server.call("POST", "/api/people", { body: { name: each!.name, relationship: each!.role, birthDate: each!.birthDate } }), 201);
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: each!.province, residentAllYear: true }] } }),
  );
  for (const slip of input.slips) {
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
  }
  year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers: input.answers[each!.id] } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  expect(year.returns[0]!.steps.finish).toBe("done");
  return person;
}

describe("a 2026 Virginia, Ohio, Pennsylvania or Georgia return's worksheet while its forms aren't out", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: standIn });
    await keepIrsForms2026(server.db);
  });

  // Ohio's, Pennsylvania's and Georgia's are a single resident's golden case.
  it.each([
    { state: "OH" as const, agency: "Ohio Department of Taxation", form: "Form IT 1040", enter: () => finishedGolden("oh-single-wages") },
    { state: "PA" as const, agency: "Pennsylvania Department of Revenue", form: "PA-40", enter: () => finishedGolden("pa-single") },
    { state: "GA" as const, agency: "Georgia Department of Revenue", form: "Form 500", enter: () => finishedGolden("ga-single-wages-interest") },
  ])("names the $state form by its agency as not out, and doesn't say the caution", async ({ state, agency, form, enter }) => {
    const person = await enter();
    const { text } = await worksheet(person.id);
    expect(text).toContain("Not ready to file yet: these 2026 forms aren't out yet");
    expect(text).toContain(`${agency}: ${form}`);
    expect(text).not.toContain(cautionOf(state));
    expect(text).not.toContain(ANY_CAUTION);
  });

  it("doesn't name Virginia's forms, which are out, nor say its caution while the IRS's aren't", async () => {
    const chris = await finishedInVirginia();
    const { text } = await worksheet(chris.id);
    expect(text).toContain("Not ready to file yet: these 2026 forms aren't out yet");
    expect(text).not.toContain("Virginia Department of Taxation:");
    expect(text).not.toContain(cautionOf("VA"));
    expect(text).not.toContain(ANY_CAUTION);
  });
});
