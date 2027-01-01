import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { keepIrsForms2026 } from "../support/irs-2026.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { goldenCase as readGolden } from "../support/golden.ts";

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

const ANSWERS = { hasWages: true, hasInterest: false, hasTipsOrOvertime: false, hasCarLoan: false, hasSelfEmployment: false, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasLossCarryover: false, hasIraDistribution: false, hasPension: false, hasSocialSecurity: false, hasOtherIncome: false, medicaidWaiverPayments: false, otherSchedule2Tax: false, inmateWages: false, qualifiedOpportunityFund: false, hasOtherInterest: false, foreignTrust: false, hasForeignAccounts: false, hasForeignAssets8938Us: false, hasForeignAssets8938JointUs: false, hasOtherSales: false, died: "no", digitalAssets: false, hasMarketplace: false, livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false, hasHsa: false, hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false, hasItemized: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", extensionPayment: "0" };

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
    await keepIrsForms2026(server.db);
  });

  it("never lists a registered domestic partner's answer, single, and prints the IRS's 2026 Form 1040 before the worksheet", async () => {
    const alex = await finished(false);
    const { text, answers } = await printed(alex.id);
    expect(text).toContain("Alex Rivera: 2026 US return worksheet");
    // The IRS's 2026 forms are out (SUG-8864): the return's are printed, and none is named as not out.
    expect(text).not.toContain("Not ready to file yet");
    expect(text).toContain("Before this worksheet are the IRS's own forms, filled in with what Taxi knows: Form 1040, U.S. Individual Income Tax Return");
    expect(text).not.toContain("Forms not out yet");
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
    await keepIrsForms2026(server.db);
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

  // Form 8938 of someone living in the United States (SUG-11456, the audit SUG-9517's M5): asked of everyone, with or
  // without an account abroad, by the U.S. thresholds, and of a couple filing jointly once, about their total.
  const F8938 = "Form 8938, Statement of Specified Foreign Financial Assets";

  it("names Form 8938 for a person living in Florida over $50,000 of foreign assets, without an account abroad", async () => {
    const alex = await finished(false);
    expect((await printed(alex.id)).text).not.toContain(F8938);
    await answer(alex.id, { hasForeignAssets8938Us: true });
    const { text } = await printed(alex.id);
    expect(text).toContain(F8938);
    expect(text).not.toContain(FBAR);
  });

  it("names one Form 8938 on a joint return for the couple's total, answered on the return of the person preparing", async () => {
    const alex = await finished(true);
    // The spouse's own Yes to the single thresholds isn't the couple's question: nothing is named.
    await answer(await spouse(), { hasForeignAssets8938Us: true });
    expect((await printed(alex.id)).text).not.toContain(F8938);
    await answer(alex.id, { hasForeignAssets8938JointUs: true });
    expect((await printed(alex.id)).text.split(F8938).length - 1).toBe(1);
  });

  it("says the basis is lower for nondividend distributions, single and for the spouse on a joint return", async () => {
    const alex = await finished(false);
    expect((await printed(alex.id)).text).not.toContain("nondividend distributions");
    await nondividend(alex.id);
    expect((await printed(alex.id)).text).toContain("The nondividend distributions in box 3 of your Forms 1099-DIV aren't on this return: they lower your basis in the shares");
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
    const partner = await finished(true);
    await nondividend(await spouse());
    expect((await printed(partner.id)).text).toContain("The nondividend distributions in box 3 of your spouse's Forms 1099-DIV aren't on this return: they lower their basis in the shares");
  });
});

// Living in Canada with Form 1116 (SUG-8971; the audit's foreign-G4 and foreign-G12, SUG-8913): the worksheet names Form
// 1116's statements, of lines 3a and 3b and of the currency conversion, and the statement revoking the exclusion claimed
// for an earlier year, the person's own or the spouse's, on a single return and a joint one, and none of them otherwise.
// The answers are the golden cases' (abroad-ftc-wages-interest-single.json, abroad-joint-credited-line7-under-line10.json).
describe("a 2026 US return of someone living in Canada: Form 1116's statements and the exclusion's revocation", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
  });

  type Case = {
    input: {
      people: { name: string; birthDate: string }[];
      answers: Record<string, Record<string, string | boolean>>;
      slips: { person: string; type: string; issuer: string; boxes: Record<string, string> }[];
    };
  };
  const goldenCase = (name: string) => readGolden(`us-2026/${name}`) as Case;

  /** The golden case's return, finished through the API, with `changed` answers for each of its people ("p1", "p2"). */
  async function abroad(name: string, changed: Record<string, Record<string, string | boolean>> = {}): Promise<Person[]> {
    const { input } = goldenCase(name);
    const people = [];
    for (const [index, each] of input.people.entries()) people.push(await addPerson(each.name, index ? "spouse" : "self", each.birthDate));
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: people.map((each) => each.id) } }), 201);
    year = await json<TaxYear>(
      server.call("PUT", "/api/years/2026-us/personal-info", {
        body: {
          revision: year.revision,
          maritalStatus: people.length > 1 ? "married" : "single",
          ...(people.length > 1 ? { filingStatus: "joint" } : {}),
          adults: people.map((each) => ({ personId: each.id, province: "ABROAD", residentAllYear: true })),
        },
      }),
    );
    for (const slip of input.slips) {
      const personId = people[Number(slip.person.slice(1)) - 1]!.id;
      year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
    }
    for (const [index, each] of people.entries()) {
      const id = `p${index + 1}`;
      year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: each.id, answers: { ...input.answers[id], ...changed[id] } } }));
    }
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    return people;
  }

  const EXPENSES = "A statement of the deductions on Form 1116, lines 3a and 3b";
  const CURRENCY = "A statement of how the Canadian amounts on Form 1116 were converted into US dollars";
  const REVOKE = "A statement revoking your choice of the foreign earned income exclusion";
  const REVOKE_SPOUSE = "A statement revoking your spouse's choice of the foreign earned income exclusion";

  it("names Form 1116's statements, and the revocation for a Yes, single", async () => {
    const [avery] = await abroad("abroad-ftc-wages-interest-single");
    const { text } = await printed(avery!.id);
    expect(text).toContain(EXPENSES);
    expect(text).toContain("attach a statement listing each deduction included on lines 3a and 3b");
    expect(text).toContain(CURRENCY);
    expect(text).toContain("attach a detailed explanation of how you figured the conversion rate");
    expect(text).not.toContain(REVOKE);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
    const [again] = await abroad("abroad-ftc-wages-interest-single", { p1: { exclusionEarlierYear: true } });
    expect((await printed(again!.id)).text).toContain(`${REVOKE} because you claimed the foreign earned income exclusion for an earlier year and don't claim it for 2026`);
  });

  it("names them on a joint return, with the spouse's revocation", async () => {
    const [jordan] = await abroad("abroad-joint-credited-line7-under-line10", { p2: { exclusionEarlierYear: true } });
    const { text } = await printed(jordan!.id);
    expect(text.split(EXPENSES).length - 1).toBe(1);
    expect(text.split(CURRENCY).length - 1).toBe(1);
    expect(text).toContain(REVOKE_SPOUSE);
    expect(text).not.toContain(REVOKE);
  });

  it("names none of them without Form 1116", async () => {
    const [avery] = await abroad("abroad-ftc-wages-interest-single", { p1: { canadianWagesTax: "0", canadianInvestmentTax: "0" } });
    const { text } = await printed(avery!.id);
    for (const statement of [EXPENSES, CURRENCY, REVOKE]) expect(text).not.toContain(statement);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
    const alex = await finished(true);
    const home = (await printed(alex.id)).text;
    for (const statement of [EXPENSES, CURRENCY, REVOKE, REVOKE_SPOUSE]) expect(home).not.toContain(statement);
  });
});

// The VIN of each car whose loan interest is deducted (SUG-8981; the audit's s1a23-G10, SUG-8913): Taxi never asks for
// it, so Finish and the worksheet say to write it on Schedule 1-A, line 28, for the car of either spouse on a joint
// return, and say nothing of it without a deduction.
describe("a 2026 US return's car loan interest", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
  });

  const VIN =
    "Schedule 1-A, line 28: write the vehicle identification number (VIN) of each car whose loan interest is deducted in column (i), on the row with that car's interest, where Taxi ticked Yes for its original use and its final assembly in the United States. Taxi doesn't ask for the VIN";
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

// Educator expenses (Schedule 1, line 11; SUG-7739, figures SUG-7738 §4 and §5): Taxi never asks about them, so Finish and
// the worksheet of a return with a Form W-2 say it doesn't take them, in 2026's words, which name Schedule A too; once on
// a joint return, and not on a return without a W-2. A self-employed person's answers about lines 16 and 17 are listed
// with the answers the return uses only while the return asks them. The returns are the golden cases', finished through
// the API (side-business-ss-cap.json: a W-2 and a business; freelancer-single.json: Forms 1099-NEC, no W-2).
describe("a 2026 US return's note on educator expenses, and the self-employed's answers on the worksheet", () => {
  beforeEach(async () => {
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
  });

  const EDUCATOR =
    "Taxi doesn't take the deductions for educator expenses, on Schedule 1, line 11, or as an itemized deduction on Schedule A. Who can take them, and how, is in the Instructions for Form 1040 (2026), Schedule 1, line 11, and the Instructions for Schedule A";
  const INSURANCE_ANSWER = "Health insurance premiums for 2026 you paid as a self-employed person";
  const PLAN_ANSWER = "Contributions for 2026 to a SEP, a SIMPLE IRA or a solo 401(k) as a self-employed person";
  const count = (text: string, part: string) => text.split(part).length - 1;

  /** What Finish says of filing a return, as the page works it out from the estimate. */
  async function finishNotes(personId: string): Promise<string[]> {
    const rules = rulesFor("us", 2026)!;
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2026-us/estimate"));
    return notesOf(rules, new Evaluation(rules, estimate.input), personId, "finish");
  }

  /** A single golden case's return in its state, finished through the API, with `changed` answers. */
  async function fromGolden(name: string, changed: Record<string, string | boolean> = {}): Promise<Person> {
    const { input } = readGolden(`us-2026/${name}`) as { input: { people: { name: string; birthDate: string; province: string }[]; answers: Record<string, Record<string, string | boolean>>; slips: { type: string; issuer: string; boxes: Record<string, string> }[] } };
    const [only] = input.people;
    const person = await addPerson(only!.name, "self", only!.birthDate);
    let year = await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [person.id] } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: only!.province, residentAllYear: true }] } }));
    for (const slip of input.slips) year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes } }), 201);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: person.id, answers: { ...input.answers.p1, ...changed } } }));
    year = await json<TaxYear>(server.call("POST", "/api/years/2026-us/slips/confirm", { body: { revision: year.revision } }));
    expect(year.returns[0]!.steps.finish).toBe("done");
    return person;
  }

  it("names educator expenses on Finish and the worksheet of a return with a W-2, single and joint, once", async () => {
    const alex = await finished(false);
    expect(count((await finishNotes(alex.id)).join("\n"), EDUCATOR)).toBe(1);
    const { text } = await printed(alex.id);
    expect(text).toMatch(/Notes on filing .*Taxi doesn't take the deductions for educator expenses/);
    expect(count(text, EDUCATOR)).toBe(1);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
    const couple = await finished(true);
    expect(count((await finishNotes(couple.id)).join("\n"), EDUCATOR)).toBe(1);
    expect(count((await printed(couple.id)).text, EDUCATOR)).toBe(1);
  });

  it("says nothing of educator expenses on a return without a W-2, and lists a business's answers only while the return asks them", async () => {
    const freelancer = await fromGolden("freelancer-single");
    expect((await finishNotes(freelancer.id)).join("\n")).not.toContain("educator");
    const { text, answers } = await printed(freelancer.id);
    expect(text).not.toContain("educator");
    // A business with a profit: both answers, No, are among those the return uses.
    expect(answers).toContain(`${PLAN_ANSWER} No`);
    expect(answers).toContain(`${INSURANCE_ANSWER} No`);
    server.close();
    server = await startServer({ now: () => 1_798_761_600_000, forms: noForms });
    await keepIrsForms2026(server.db);
    // A Yes left from before the business came off the return: not asked, not listed, and the return prints.
    const former = await fromGolden("side-business-ss-cap", { hasSelfEmployment: false, businessHealthInsurance: true, businessRetirementPlan: true });
    const again = await printed(former.id);
    expect(again.answers).not.toContain(INSURANCE_ANSWER);
    expect(again.answers).not.toContain(PLAN_ANSWER);
    expect(count(again.text, EDUCATOR)).toBe(1);
  });
});
