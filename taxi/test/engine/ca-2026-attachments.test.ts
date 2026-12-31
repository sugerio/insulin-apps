import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase, goldenCases } from "../support/golden.ts";

// What California asks a 2026 Form 540 to carry that Taxi doesn't print (SUG-9211, from the California audit's gaps,
// SUG-9131): the attachments, named under "Forms to fill in yourself" on Finish and the worksheet, and the lines of
// California's forms left to the person, named among the worksheet's notes on the California return, which it shows
// while FTB's 2026 forms aren't out. Each is said only on a return where its condition holds. No amount changes: the
// golden cases (us-2026/ca-*) are unchanged. People and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const california = rules.states.find((state) => state.code === "CA")!;
const golden = (name: string) => goldenCase(`us-2026/${name}`) as { input: EngineInput };
const words = (text: string) => text.replace(/\s+/g, " ");

/** A federal case as a California resident's for the whole year, its W-2 wages California's. */
const inCalifornia = (input: EngineInput): EngineInput => ({
  ...input,
  people: input.people.map((person) => ({ ...person, province: "CA" })),
  answers: Object.fromEntries(Object.entries(input.answers).map(([id, answers]) => [id, { ...answers, livedInStateAllYear: true, caFullYearCoverage: true, caUseTax: "0", caPaidRent: false, caEstimatedPayments: "0" }])),
  slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 15: "CA", 16: slip.boxes["1"]!, 17: "2000" } } : slip)),
});

/** The forms to fill in yourself that a return names, by their name. */
const named = (input: EngineInput, form: string, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).filter((each) => each.form === form);

/** The worksheet of a person's return, as the download prints it. */
function worksheet(input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.filingStatus === "joint";
  const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
  return printedReturn(rules, evaluation, {
    year: { year: 2026, country: "us" },
    joint,
    personId,
    name: input.people.find((each) => each.id === personId)!.name,
    facts: personalFacts(evaluation.input, personId, { joint }),
    language: "en",
    slips,
    people: input.people.map((person) => ({ personId: person.id, name: person.name, answers: input.answers[person.id] ?? {} })),
    hints: [],
    now: 1_798_761_600_000,
  }).worksheet([]);
}

/** The worksheet's notes on the California return, and its forms to fill in yourself. */
const caNotes = (input: EngineInput, personId = "p1") =>
  (worksheet(input, personId).sections.find((section) => section.heading === "Notes on the California return")?.rows ?? []).map((row) => row.text);
const toAddRows = (input: EngineInput, personId = "p1") =>
  (worksheet(input, personId).sections.find((section) => section.heading === "Forms to fill in yourself")?.rows ?? []).map((row) => `${row.text}: ${row.notes?.join(" ")}`);

const FTB3805P = "Form FTB 3805P, Additional Taxes on Qualified Plans (Including IRAs) and Other Tax-Favored Accounts";
const FEDERAL_COPY = "A copy of your federal return, for Form 540";
const ESTIMATES = "A statement of your estimated tax payments, attached to the front of Form 540";
const DOCTOR = "A doctor's statement for the blind exemption credit, attached to the back of Form 540";

describe("California's 2026 attachments: forms to fill in yourself", () => {
  it("names FTB 3805P with an early distribution's tax on line 63, and says to write its name there (f540-G4)", () => {
    const owes = golden("ca-early-distribution-owes").input;
    const [form] = named(owes, FTB3805P);
    expect(form?.why).toBe(
      'because Form 540, line 63, has $250.00 of California\'s additional tax on an early distribution: get the 2026 form at ftb.ca.gov, fill in its Part I, attach it to Form 540, and write "FTB 3805P" to the left of the amount on line 63',
    );
    expect(toAddRows(owes)).toContain(`${FTB3805P}: ${form!.why}`);
    // On a joint return, one for each of you who had the distribution.
    const joint = golden("ca-retirees-joint").input;
    const retirement = joint.slips.find((slip) => slip.type === "R" || slip.type === "RIRA")!;
    retirement.boxes = { ...retirement.boxes, "7A": "1" };
    expect(new Evaluation(rules, joint).line("p1", "F540.63").value?.isZero()).toBe(false);
    expect(named(joint, FTB3805P)[0]?.why).toMatch(/\. On a joint return, each of you who had an early distribution fills in an FTB 3805P of their own, and line 63 adds their tax together$/);
    // None without the tax.
    expect(named(golden("ca-single-renter").input, FTB3805P)).toEqual([]);
    expect(named(golden("ca-retirees-joint").input, FTB3805P)).toEqual([]);
  });

  it("names a copy of the federal return when it has forms or schedules other than Schedules A and B, behind Form 540's own (f540-G6)", () => {
    const owes = golden("ca-early-distribution-owes").input;
    const [form] = named(owes, FEDERAL_COPY);
    expect(form?.why).toBe(
      "because your federal return has forms or schedules other than Schedules A and B (Form 540 Booklet, Attachments): attach a copy of your Form 1040 with all its forms and schedules, put behind Form 540 and the California forms and schedules that go with it. The federal return itself goes to the IRS",
    );
    // FTB 3514 with business income asks for it too, with Schedules C and SE (ftb3514-G9).
    const business = named(golden("ca-self-employed-parent").input, FEDERAL_COPY)[0]?.why;
    expect(business).toBe(`${form!.why}. FTB 3514 asks for it too, with federal Schedule C and Schedule SE, for the business income on its line 18 (3514 Booklet, line 18)`);
    // A childless earned income credit: its only federal schedule is Schedule 3-A, new in 2026.
    const eic = inCalifornia(golden("eic-no-child").input);
    expect(new Evaluation(rules, eic).line("p1", "S3A.2").value?.isPositive()).toBe(true);
    expect(named(eic, FEDERAL_COPY)[0]?.why).toBe(form!.why);
    // A federal return of Form 1040 alone, or with Schedule A alone, attaches nothing.
    for (const name of ["ca-single-renter", "ca-itemized-gifts-no-floor", "ca-american-samoa-bond-interest"]) {
      expect(named(golden(name).input, FEDERAL_COPY), name).toEqual([]);
      expect(new Evaluation(rules, golden(name).input).line("p1", "CAL.federalCopy").value?.toString(), name).toBe("0");
    }
  });

  it("says the federal return has other forms or schedules exactly when one of the federal forms it prints or names applies (CAL.federalCopy)", () => {
    // Every federal form Taxi prints for the year (2025's, not out for 2026 yet, and Schedule 3-A, new in 2026, which
    // its formsNotOut names: schedule3a.yaml) other than Form 1040 and Schedule A, and the federal forms attached to
    // Form 1040 that it names to fill in yourself; Schedule B is one too, but California leaves it out. On each us-2026
    // golden case, the line says the same as the forms.
    const attached = ["Form 8606", "Form 8938", "Form 8332"];
    const federal = [...rules.forms.values(), ...rules.formsNotOut].filter((form) => /(^|\.)irs\.gov$/.test("url" in form ? new URL(form.url).hostname : form.site));
    const others = federal.filter((form) => form.id !== "F1040" && form.id !== "SA");
    expect(others.length).toBeGreaterThan(15);
    expect(others.map((form) => form.id)).toContain("S3A");
    const counted = { yes: 0, no: 0 };
    for (const { name, golden: { input } } of goldenCases("us-2026")) {
      const file = `${name}.json`;
      const evaluation = new Evaluation(rules, input);
      const value = evaluation.line("p1", "CAL.federalCopy").value?.toString() ?? null;
      // Not worked out only on a return that isn't finished (a question left, or something Taxi refuses), as its
      // federal lines aren't: never printed, so no form is named on it.
      if (value === null) {
        const person = evaluation.result().people.find((each) => each.personId === "p1")!;
        expect(person.missing.length + person.estimates.length + person.unhandled.length, file).toBeGreaterThan(0);
        expect(others.some((form) => evaluation.evaluate("p1", form.applies).value === null), file).toBe(true);
        continue;
      }
      // The person preparing's return: on a joint return, the spouse's forms are on it too.
      const has =
        others.some((form) => evaluation.evaluate("p1", form.applies).value === true) ||
        formsToAdd(rules, evaluation, "p1").some((each) => attached.some((form) => each.form.startsWith(form)));
      expect(value, file).toBe(has ? "1" : "0");
      counted[has ? "yes" : "no"] += 1;
    }
    expect(counted.yes).toBeGreaterThan(100);
    expect(counted.no).toBeGreaterThan(20);
  }, 60_000);

  it("names the statement of a couple's estimated tax payments made under each of their numbers (f540-G9)", () => {
    const both = golden("ca-renter-joint-together-homeowner").input;
    both.answers.p1 = { ...both.answers.p1, caEstimatedPayments: "600" };
    both.answers.p2 = { ...both.answers.p2, caEstimatedPayments: "400" };
    // Each entry can hold a payment made jointly, a refund applied from last year or an extension payment, which the
    // Booklet's statement isn't for: the words name the payments each of them made separately, and ask nothing more.
    const why = named(both, ESTIMATES)[0]?.why;
    expect(why).toBe(
      "because you and your spouse each entered California estimated tax payments for 2026, which line 72 adds together on your joint return ($1,000.00). If each of you made your payments separately, under your own social security number (or ITIN), the statement explains that the payments were made under both your numbers (Form 540 Booklet, line 72)",
    );
    expect(why).toContain("If each of you made your payments separately");
    // The spouse's side of the joint return names none: the joint Form 540 is the person preparing's.
    const fromSpouse = formsToAdd(rules, new Evaluation(rules, both), "p2").map((each) => each.form);
    for (const form of [FTB3805P, FEDERAL_COPY, ESTIMATES, DOCTOR]) expect(fromSpouse).not.toContain(form);
    // Only one of them paid, or a single person: nothing to explain.
    const one = golden("ca-renter-joint-together-homeowner").input;
    one.answers.p1 = { ...one.answers.p1, caEstimatedPayments: "600" };
    expect(named(one, ESTIMATES)).toEqual([]);
    expect(new Evaluation(rules, golden("ca-hsa-wages").input).line("p1", "F540.72").value?.toString()).toBe("400");
    expect(named(golden("ca-hsa-wages").input, ESTIMATES)).toEqual([]);
  });

  it("names the doctor's statement for the first year of the blind exemption credit (f540-G10)", () => {
    expect(named(golden("ca-blind-senior").input, DOCTOR)[0]?.why).toBe(
      "because Form 540, line 8, claims the blind exemption credit: the first year you claim it, attach a doctor's statement that you (or your spouse) are visually impaired (Form 540 Booklet, line 8)",
    );
    expect(named(golden("ca-single-renter").input, DOCTOR)).toEqual([]);
  });

  it("names none of them on a return without a California return", () => {
    const florida = golden("ca-early-distribution-owes").input;
    florida.people[0]!.province = "FL";
    const forms = formsToAdd(rules, new Evaluation(rules, florida), "p1").map((each) => each.form);
    for (const form of [FTB3805P, FEDERAL_COPY, ESTIMATES, DOCTOR]) expect(forms).not.toContain(form);
  });
});

describe("California's 2026 notes: what is left to write by hand", () => {
  it("names line 5's year of the spouse's death for a qualifying surviving spouse (f540-G11)", () => {
    const widow = inCalifornia(golden("qss-child-adopted-in-year").input);
    expect(new Evaluation(rules, widow).line("p1", "US.qss").value?.toString()).toBe("1");
    expect(caNotes(widow).map(words)).toContain(
      "Form 540, line 5 (Qualifying surviving spouse): write the year your spouse died (2024 or 2025) in the line's entry space, and the name of the child who qualifies you there too if you don't claim them as a dependent (Form 540 Booklet, line 5)",
    );
    expect(caNotes(golden("ca-single-renter").input).join("\n")).not.toContain("line 5");
  });

  it("names line 10's relationship for a dependent who isn't a child or foster child (f540-G17)", () => {
    const parent = inCalifornia(golden("hoh-grandparent-with-you").input);
    expect(caNotes(parent).map(words)).toContain(
      "Form 540, line 10: Taxi writes a dependent's relationship to you only as Child or Foster child. Write each other dependent's relationship to you there yourself, such as Mother, Grandson or Niece (Form 540 Booklet, line 10)",
    );
    for (const name of ["ca-joint-young-children", "ca-single-renter"]) expect(caNotes(golden(name).input).join("\n"), name).not.toContain("line 10");
    // A fourth dependent goes on the statement of other dependents, which names the relationship itself.
    const fourth = inCalifornia(golden("hoh-grandparent-with-you").input);
    const [grandparent] = fourth.family.dependants!.splice(0, 1);
    const child = { id: "d9", name: "Avery Example", birthDate: "2015-04-04", answers: { relationship: "child", monthsWithYou: "12", paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false, childMarried: false, hasSSN: true } };
    fourth.family.dependants = [{ ...child, id: "d7" }, { ...child, id: "d8" }, { ...child, id: "d9" }, grandparent!];
    expect(new Evaluation(rules, fourth).line("p1", "F540.10box").value?.toString()).toBe("4");
    expect(caNotes(fourth).join("\n")).not.toContain("line 10");
    // Third on line 10 after someone who isn't a dependent (a parent with too much income) and two children: named.
    const third = inCalifornia(golden("hoh-grandparent-with-you").input);
    const [dependentParent] = third.family.dependants!.splice(0, 1);
    const notDependent = { ...dependentParent!, id: "d6", name: "Robin Example", answers: { ...dependentParent!.answers, grossIncome: "40000" } };
    third.family.dependants = [notDependent, { ...child, id: "d7" }, { ...child, id: "d8" }, dependentParent!];
    const evaluation = new Evaluation(rules, third);
    expect(third.family.dependants.map((each) => evaluation.line(each.id, "DEP.dependent").value?.toString())).toEqual(["0", "1", "1", "1"]);
    expect(caNotes(third).join("\n")).toContain("Form 540, line 10:");
  });

  it("names FTB 3506's line 2, which Taxi doesn't fill in, and Part I's other sources when it is printed (ftb3506-G4)", () => {
    const care = golden("ca-care-child-atin").input;
    expect(caNotes(care).map(words)).toContain(
      'California\'s FTB 3506: besides the care providers (Part II), still to do by hand: on line 2, for each qualifying person, column (a), their name; column (b), their SSN, or their ITIN or ATIN if one has been issued, or "Died" for someone born and died in 2026 without any, with a copy of their birth and death certificates attached; column (c), their date of birth, or the Yes box if they are disabled; column (d), if you shared custody, the percentage of 2026 the person was in your physical custody (with 50% or less of your child, you don\'t qualify for the credit); column (e), the qualified expenses you paid in 2026 for their care in California; and in Part I, the source and amount of any money you received in 2026 that isn\'t earned income but supported your household, including the kinds Taxi doesn\'t ask about, such as child support, property settlements, public assistance benefits, court awards, inheritances and insurance proceeds (FTB 3506 instructions, Part I and line 2)',
    );
    // No credit, no FTB 3506.
    expect(new Evaluation(rules, golden("ca-care-child-itin-applying").input).line("p1", "F3506.12").value?.toString()).toBe("0");
    expect(caNotes(golden("ca-care-child-itin-applying").input).join("\n")).not.toContain("FTB 3506");
  });

  it("names FTB 3514's lines 1a and 1b when it is printed, and lines 18a to 18e with business income (ftb3514-G8, ftb3514-G9)", () => {
    // Line 1a's box as the answers give it (test/server/ca-2026-ftb3514-line-1a.test.ts has each case; SUG-11448).
    const LINE_1A =
      "California's FTB 3514, Part I, line 1a: check No. As you answered, the IRS has never disallowed the federal earned income credit of you (or your spouse), in whole or in part";
    const LINE_1B =
      "California's FTB 3514, Part I: check Yes or No on line 1b, whether the Franchise Tax Board has disallowed your California EITC before (Yes if it was reduced or disallowed for any reason other than a math or clerical error: 3514 Booklet, Specific Instructions)";
    const LINES_18 =
      "California's FTB 3514, lines 18a to 18e: your business's name and street address, its business license number and its state employer identification number (SEIN) from the Employment Development Department (each left blank if it has none), and on line 18e the six-digit code from box B of federal Schedule C; with more than one business, the one with the largest net profit or loss (3514 Booklet, lines 18 a–e)";
    const employee = caNotes(golden("ca-eitc-child-itin-renewing").input).map(words);
    expect(employee).toContain(LINE_1A);
    expect(employee).toContain(LINE_1B);
    expect(employee).not.toContain(LINES_18);
    const business = caNotes(golden("ca-self-employed-parent").input).map(words);
    expect(business).toContain(LINE_1A);
    expect(business).toContain(LINE_1B);
    expect(business).toContain(LINES_18);
    // Line 18 is "Business income or (loss)", but a business loss is refused for now, so line 18 is never below 0 on a
    // return Taxi finishes. $15,000 of California wages and a business that lost $2,000 ($3,000 of income, $5,000 of
    // supplies).
    const loss = golden("ca-self-employed-parent").input;
    loss.answers.p1 = { ...loss.answers.p1, hasWages: true, businessSupplies: "5000" };
    loss.slips = [
      { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Corner Market", boxes: { 1: "15000", 2: "0", 3: "15000", 4: "930", 5: "15000", 6: "217.50", 15: "CA", 16: "15000", 17: "100" } },
      { ...loss.slips[0]!, boxes: { ...loss.slips[0]!.boxes, "1A": "3000" } },
    ];
    expect(new Evaluation(rules, loss).result().people[0]!.unhandled).toContain("A business loss (Schedule C) isn't worked out by this app yet");
    // No business: wages of $9,000.40 with $0.60 of a nonqualified plan's pension in them round to $8,999 on line 16
    // and $9,000 on line 19, but line 18 has nothing, so no lines 18a to 18e, and the federal copy (named for Schedule
    // 3-A) without FTB 3514's sentence.
    const cents = inCalifornia(golden("eic-no-child").input);
    cents.slips = cents.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, 1: "9000.40", 16: "9000.40", NQ: "0.60" } }));
    const evaluation = new Evaluation(rules, cents);
    expect([evaluation.line("p1", "F3514.16").value?.toString(), evaluation.line("p1", "F3514.19").value?.toString()]).toEqual(["8999", "9000"]);
    expect(evaluation.line("p1", "CAL.form3514").value?.toString()).toBe("1");
    expect(evaluation.line("p1", "CAL.form3514Business").value?.toString()).toBe("0");
    // California's question for line 1a isn't answered here: line 1b's note alone.
    expect(caNotes(cents).map(words)).toContain(LINE_1B);
    expect(caNotes(cents).map(words)).not.toContain(LINE_1A);
    expect(caNotes(cents).map(words)).not.toContain(LINES_18);
    const copy = named(cents, FEDERAL_COPY);
    expect(copy).toHaveLength(1);
    expect(copy[0]!.why).not.toMatch(/FTB 3514 asks for it too/);
    // A joint return where only the spouse has a business ($4,000 of income, $500 of supplies): line 18 is theirs.
    const spouseBusiness = golden("ca-joint-young-children").input;
    const selfEmployed = Object.fromEntries(Object.entries(golden("ca-self-employed-parent").input.answers.p1!).filter(([key]) => /^business|^hasSelfEmployment$/.test(key)));
    spouseBusiness.answers.p1 = { ...spouseBusiness.answers.p1, qbiLossCarryforward: false };
    spouseBusiness.answers.p2 = { ...spouseBusiness.answers.p2, ...selfEmployed, businessSupplies: "500", notaryFees: false, medicaidWaiverPayments: false, qbiLossCarryforward: false };
    spouseBusiness.slips = [...spouseBusiness.slips, { id: "p2-nec-0", person: "p2", type: "NEC", issuer: "Studio", boxes: { "1A": "4000" } }];
    const joint = new Evaluation(rules, spouseBusiness);
    expect([joint.line("p1", "SC.31").value?.toString(), joint.line("p2", "SC.31").value?.toString()]).toEqual(["0", "3500"]);
    expect(joint.line("p1", "CAL.form3514Business").value?.toString()).toBe("1");
    expect(caNotes(spouseBusiness).map(words)).toContain(LINES_18);
    // No California EITC, Young Child or Foster Youth Tax Credit: no FTB 3514.
    expect(caNotes(golden("ca-single-renter").input).join("\n")).not.toContain("FTB 3514");
  });

  it("says where an HSA's gains and losses go when Schedule CA adds what the HSA earned (sca-G11)", () => {
    expect(caNotes(golden("ca-hsa-wages").input).map(words)).toContain(
      "California's Schedule CA (540): Taxi puts everything your HSA earned in 2026 on line 2b, column C, where the instructions put an HSA's interest and other earnings. A gain or loss from selling investments inside the HSA goes instead on California's Schedule D (540), which Taxi doesn't prepare, and from its line 12a or 12b on line 7a, column C for a gain or column B for a loss: if your HSA's statement shows one, move that part there. For a gain, on a return without a capital loss, the total stays the same; otherwise Schedule D (540) may change it (Schedule CA (540) instructions, lines 2 and 7a)",
    );
    expect(caNotes(golden("ca-hsa-medical-still-standard").input).join("\n")).not.toContain("HSA");
  });

  it("keeps 2025's note on federal Schedule A when only California itemizes (f540-G5, sca-G4: CASCHEDULEA, #138)", () => {
    const SCHEDULE_A =
      "California itemizes deductions while your federal return takes the standard deduction: attach a copy of federal Schedule A (Form 1040) to Form 540, as the Schedule CA (540) instructions ask. The federal return doesn't need it";
    const only = new Evaluation(rules, golden("ca-hsa-medical-with-schedule-a").input);
    for (const where of ["finish", "worksheet"] as const) expect(notesOf(rules, only, "p1", where).map(words), where).toContain(SCHEDULE_A);
    for (const name of ["ca-amt-property-tax", "ca-single-renter"]) expect(notesOf(rules, new Evaluation(rules, golden(name).input), "p1", "finish").map(words), name).not.toContain(SCHEDULE_A);
  });
});

describe("California's 2026 filing steps, once its forms are out", () => {
  it("attach Copy 2 of each W-2 and W-2G, and each 1099 with California tax withheld, not the federal Copy B (f540-G7)", () => {
    for (const text of [california.toDo.alone, california.toDo.joint].map(words)) {
      expect(text).toContain("attach to its lower front Copy 2 of each Form W-2 and W-2G you received, and of each Form 1099 that shows California tax withheld (and any Form 592-B or 593 that does).");
      expect(text).not.toContain("Copy B");
    }
    // 2025's return keeps its words: 2025-only work is left out (Chengjun Yuan's decision of 2026-12-23).
    const ca2025 = rules2025.states.find((state) => state.code === "CA")!;
    expect(words(ca2025.toDo.alone)).toContain("attach Copy B of each W-2 that shows California wages");
  });

  it("mail Form 540 in its own envelope, not with the federal return sent to the IRS, as a copy of it may go with Form 540 (f540-G6)", () => {
    expect(words(california.finish)).toContain("mail it to the Franchise Tax Board in its own envelope, not with the federal return you send the IRS (the worksheet gives the address)");
    expect(words(california.mail)).toMatch(/^Mail Form 540 to the Franchise Tax Board in its own envelope, not with the federal return you send the IRS: /);
    for (const text of [california.finish, california.mail]) expect(text).not.toMatch(/apart from the federal return|separately from the federal return/);
  });
});
