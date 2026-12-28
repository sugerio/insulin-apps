import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { startServer, type TestServer } from "../support/server.ts";

// A 2026 US return printed, the United States' 2026 being open (rules/index.ts): none of its forms is out, so the PDF
// is the worksheet alone, naming the forms not out yet by agency. Its answers ("Answers this return uses") leave out the
// answers about who a person is to their partner, as 2025's do (SUG-4241, condition 4): 2026 inherits those questions.

let server: TestServer;
afterEach(() => server.close());

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

/** No 2026 form is out: printing downloads none. */
const noForms: FormSource = {
  checkHash: false,
  fetch(url) {
    throw new Error(`No 2026 form is out: ${url} was asked for`);
  },
};

const ANSWERS = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" };

const addPerson = (name: string, relationship: string, birthDate: string) => json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);

/** A finished 2026 return in Florida: Alex alone, or Alex and Sam filing jointly, each with a W-2. */
async function finished(joint: boolean): Promise<Person> {
  const alex = await addPerson("Alex Rivera", "self", "1985-02-02");
  const adults = [alex, ...(joint ? [await addPerson("Sam Rivera", "spouse", "1987-06-06")] : [])];
  let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: adults.map((each) => each.id) } }), 201);
  expect(year.key).toBe("2026-us");
  year = await json<TaxYear>(
    server.call("PUT", "/api/years/2026-us/personal-info", {
      body: { revision: year.revision, maritalStatus: joint ? "married" : "single", ...(joint ? { filingStatus: "joint" } : {}), adults: adults.map((each) => ({ personId: each.id, province: "FL", residentAllYear: true })) },
    }),
  );
  for (const [index, each] of adults.entries()) {
    const wages = index ? "30000" : "40000";
    const boxes = { 1: wages, 2: "3500", 4: "0", 5: wages, 6: (Number(wages) * 0.0145).toFixed(2) };
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: each.id, type: "W2", issuer: index ? "Initech" : "Acme Tools", boxes } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: each.id, answers: ANSWERS } }));
  }
  year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
  expect(year.returns[0]!.steps.finish).toBe("done");
  return alex;
}

/** A heading of the worksheet's answers: "Answers this return uses", or, on a joint return, each person's. */
const ANSWERS_HEADING = /^(?:.+'s answers|Answers) this return uses$/;

/** The worksheet's text, and its answers: from the first answers heading to "How each line is worked out". */
async function printed(personId: string) {
  const response = await server.call("GET", `/api/years/2026-us/returns/${personId}/forms`);
  expect(response.status, await response.clone().text()).toBe(200);
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
  const items: string[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    items.push(...(await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item.str] : [])));
  }
  const [start, end] = [items.findIndex((item) => ANSWERS_HEADING.test(item)), items.indexOf("How each line is worked out")];
  // Without its headings the section would be empty, and every "doesn't list" below would pass unread.
  expect(start, "the worksheet's answers heading").toBeGreaterThanOrEqual(0);
  expect(end, "the heading after the answers").toBeGreaterThan(start);
  const answers = items.slice(start, end).join(" ");
  return { text: items.join(" ").replace(/\s+/g, " "), answers: answers.replace(/\s+/g, " ") };
}

describe("a 2026 US return's worksheet", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  });

  it("never lists a registered domestic partner's answer, single, and says its forms aren't out yet", async () => {
    const alex = await finished(false);
    const { text, answers } = await printed(alex.id);
    expect(text).toContain("Alex Rivera: 2026 US return worksheet");
    expect(text).toContain("Not ready to file yet: these 2026 forms aren't out yet");
    // The forms not out yet, by agency: the IRS's 2025 ones, which a 2026 return doesn't print on.
    expect(text).toContain("Forms not out yet IRS: Form 1040, U.S. Individual Income Tax Return");
    // The section holds the answers the return asks for, in 2026's words.
    expect(answers).toContain("At any time during 2026, did you");
    expect(answers).not.toContain("registered domestic partner");
  });

  it("never lists a couple's partnership answers, filing jointly", async () => {
    const alex = await finished(true);
    const { answers } = await printed(alex.id);
    expect(answers).toContain("At any time during 2026, did you");
    expect(answers).not.toContain("not married to each other");
    expect(answers).not.toContain("another marriage or registered domestic partnership");
  });
});

// Accounts outside the United States of someone living in it, and nondividend distributions no more than the basis
// (SUG-8980; SUG-8913 schd-G13 and schd-G9): the worksheet names Schedule B and the FBAR, or says the basis is lower, on a
// single return and a joint one, and says nothing of either otherwise.
describe("a 2026 US return's foreign accounts and nondividend distributions", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  });

  /** Saves these answers on a person's return, and checks the return is still finished. */
  async function answer(personId: string, answers: Record<string, string | boolean>) {
    const year = await json<TaxYear>(server.call("GET", "/api/years/2026-us"));
    const saved = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId, answers } }));
    expect(saved.returns[0]!.steps.finish).toBe("done");
  }

  /** Adds a fund's 1099-DIV with $2,000 of nondividend distributions (box 3) to a person's return, confirmed. */
  async function nondividend(personId: string) {
    let year = await json<TaxYear>(server.call("GET", "/api/years/2026-us"));
    year = await json<TaxYear>(
      server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId, type: "DIV", issuer: "Harbor Income Fund", boxes: { "1A": "150", "1B": "150", 3: "2000" } } }),
      201,
    );
    await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
    await answer(personId, { hasDividends: true, nomineeAmounts: false, nondividendOverBasis: false });
  }

  /** Sam's id: the spouse's answers are their own, on the couple's one return. */
  const spouse = async () => (await json<{ people: Person[] }>(server.call("GET", "/api/people"))).people.find((each) => each.relationship === "spouse")!.id;

  const FBAR = "FinCEN Form 114, Report of Foreign Bank and Financial Accounts (the FBAR)";
  const SCHEDULE_B = "Schedule B (Form 1040), Interest and Ordinary Dividends";

  it("names Schedule B and the FBAR for a single person living in Florida with an account abroad, and not without one", async () => {
    const alex = await finished(false);
    expect((await printed(alex.id)).text).not.toContain(FBAR);
    await answer(alex.id, { hasForeignAccounts: true });
    const { text } = await printed(alex.id);
    expect(text).toContain(FBAR);
    expect(text).toContain(SCHEDULE_B);
    expect(text).toContain("or you had a financial account in a foreign country");
  });

  it("names them on a joint return for the spouse's account abroad", async () => {
    const alex = await finished(true);
    expect((await printed(alex.id)).text).not.toContain(SCHEDULE_B);
    await answer(await spouse(), { hasForeignAccounts: true });
    const { text } = await printed(alex.id);
    expect(text).toContain(FBAR);
    expect(text).toContain(SCHEDULE_B);
  });

  it("says the basis is lower for nondividend distributions, single and for the spouse on a joint return", async () => {
    const alex = await finished(false);
    expect((await printed(alex.id)).text).not.toContain("nondividend distributions");
    await nondividend(alex.id);
    expect((await printed(alex.id)).text).toContain("The nondividend distributions in box 3 of your Forms 1099-DIV aren't on this return: they lower your basis in the shares");
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    const partner = await finished(true);
    await nondividend(await spouse());
    expect((await printed(partner.id)).text).toContain("The nondividend distributions in box 3 of your spouse's Forms 1099-DIV aren't on this return: they lower their basis in the shares");
  });
});

// The VIN of each car whose loan interest is deducted (SUG-8981; the audit's s1a23-G10, SUG-8913): Taxi never asks for
// it, so Finish and the worksheet say to write it on Schedule 1-A, line 28, for the car of either spouse on a joint
// return, and say nothing of it without a deduction.
describe("a 2026 US return's car loan interest", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
  });

  const VIN =
    "Schedule 1-A, line 28: write the vehicle identification number (VIN) of each car whose loan interest is deducted in column (i), on the row with that car's interest, and check Yes under it for (1), its original use, and (2), its final assembly in the United States. Taxi doesn't ask for the VIN";
  const CAR = { hasCarLoan: true, carLoanInterest: "5000", carLoanQualifies: "yes", carLoanSecondCar: "no" };

  /** Saves these answers on a person's return, and checks the return is still finished. */
  async function answer(personId: string, answers: Record<string, string | boolean>) {
    const year = await json<TaxYear>(server.call("GET", "/api/years/2026-us"));
    const saved = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId, answers } }));
    expect(saved.returns[0]!.steps.finish).toBe("done");
  }

  /** What Finish says of filing a return, as the page works it out from the estimate. */
  async function finishNotes(personId: string): Promise<string[]> {
    const rules = rulesFor("us", 2026)!;
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    return notesOf(rules, new Evaluation(rules, estimate.input), personId, "finish");
  }

  const spouse = async () => (await json<{ people: Person[] }>(server.call("GET", "/api/people"))).people.find((each) => each.relationship === "spouse")!.id;

  it("says to write the VIN on line 28 on Finish and the worksheet, single, and nothing of it without a car", async () => {
    const alex = await finished(false);
    expect(await finishNotes(alex.id)).not.toContain(VIN);
    expect((await printed(alex.id)).text).not.toContain("vehicle identification number");
    await answer(alex.id, CAR);
    expect(await finishNotes(alex.id)).toContain(VIN);
    const { text, answers } = await printed(alex.id);
    expect(text).toMatch(/Notes on filing .*Schedule 1-A, line 28: write the vehicle identification number/);
    expect(text).toContain(VIN);
    expect(answers).toContain("Interest on a loan for a new car: You also paid interest on a loan for another car that qualifies No");
  });

  it("says it on a joint return for the spouse's car", async () => {
    const alex = await finished(true);
    expect((await printed(alex.id)).text).not.toContain("vehicle identification number");
    await answer(await spouse(), CAR);
    expect(await finishNotes(alex.id)).toContain(VIN);
    expect((await printed(alex.id)).text).toContain(VIN);
  });
});
