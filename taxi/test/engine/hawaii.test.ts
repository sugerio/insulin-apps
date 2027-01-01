import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { parseFormula } from "../../src/app/shared/engine/formula.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Hawaii's 2026 resident return (rules/us/2026/states/hi/, SUG-12286, from SUG-11023's figures): what its golden cases
// don't show. Each of Hawaii's refusals (R-HI1 to R-HI12) and the shared three stop the printing, once a return, the
// person's and, on a joint return, the spouse's answer; the tax holds at the Tax Table's and the schedules' edges; the
// filing requirement is a note at its amounts; a separate couple's itemizing is decided together; its questions are
// asked only where they change the return; its forms are named by the Hawaii Department of Taxation while they aren't
// out; and Finish and the worksheet say what is left to do and where to mail it.

const rules = rulesFor("us", 2026)!;
const hawaii = rules.states.find((state) => state.code === "HI")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case whose people each have one Form W-2 of these wages for Hawaii, and no other slip. */
function wages(name: string, amounts: Record<string, number>, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name, answers);
  input.slips = Object.entries(amounts).map(([person, amount]) => ({
    id: `${person}-w2`,
    person,
    type: "W2",
    issuer: "Example Employer",
    boxes: { "1": String(amount), "2": "0", "4": (amount * 0.062).toFixed(2), "5": String(amount), "6": (amount * 0.0145).toFixed(2), "15": "HI", "16": String(amount), "17": "100" },
  }));
  return input;
}

/** Each slip of the input as a year holds it, confirmed: printBlockers reads them. */
const confirmed = (input: EngineInput): Slip[] =>
  input.slips.map((slip) => ({
    id: slip.id,
    personId: slip.person,
    type: slip.type,
    issuer: slip.issuer,
    boxes: slip.boxes,
    status: "confirmed",
    source: "manual",
    documentId: null,
    unsure: [],
    confirmedAt: 1,
    updatedAt: 1,
  }));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput, with_: RuleSet = rules): Record<string, string[]> {
  const result = new Evaluation(with_, input).result();
  const year = { rules: with_, issues: [], answers: input.answers, slips: confirmed(input) };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      const spouse = other ? { name: "Spouse", result: other, joint: couple } : undefined;
      return [person.personId, printBlockers(year, person, spouse).map((blocker) => blocker.text)];
    }),
  );
}

const unhandled = (input: EngineInput, personId = "p1", with_: RuleSet = rules) =>
  new Evaluation(with_, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
const lineOf = (input: EngineInput, id: string, personId = "p1", with_: RuleSet = rules) => new Evaluation(with_, input).line(personId, id).value?.toString() ?? null;

describe("Hawaii's 2026 return (Form N-11)", () => {
  it("is prepared beside the federal return for a Hawaii resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("hi-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Hawaii", "467", "0"],
    ]);
    expect(evaluation.line("p1", "HI.net").value?.toString()).toBe("467");
    // Living in Florida: no Hawaii return, and no Hawaii question asked.
    const florida = golden("hi-single-wages-interest");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("hi"))).toEqual([]);
  });

  it("puts a joint Form N-11 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("hi-joint-children"));
    expect(evaluation.line("p1", "HI11.6e").value?.toString()).toBe("5");
    expect(evaluation.line("p1", "HI11.39").value?.toString()).toBe("6000");
    expect(evaluation.line("p2", "HI.return").value?.toString()).toBe("0");
    for (const id of ["HI11.7", "HI11.39", "HI11.28", "HI11.49a"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Hawaii");
  });

  it("takes the tax from the Tax Table at each row's midpoint under $100,000, and from the schedules from $100,000", () => {
    // $30,976 is in the row $30,950 to $31,000: $859 + 6.8% of $6,975 = $1,333.30, so $1,333 (Figures §5).
    expect(lineOf(golden("hi-single-wages-interest"), "HI11.28")).toBe("30976");
    expect(lineOf(golden("hi-single-wages-interest"), "HI11.29")).toBe("1333");
    // $130,856, married filing separately: $8,391 + 7.9% of $5,856 = $8,853.62, so $8,854.
    expect(lineOf(golden("hi-married-filing-separately"), "HI11.28")).toBe("130856");
    expect(lineOf(golden("hi-married-filing-separately"), "HI11.29")).toBe("8854");
    // No taxable income, no tax.
    expect(lineOf(golden("hi-retirees-joint"), "HI11.28")).toBe("0");
    expect(lineOf(golden("hi-retirees-joint"), "HI11.29")).toBe("0");
    // Each status's own schedule: the head of household's $45,712 is in its row $45,700 to $45,750, $1,289 + 6.8% of
    // $9,725 = $1,950.30.
    expect(lineOf(golden("hi-married-hoh-lived-apart"), "HI11.29")).toBe("1950");
  });

  it("works the student loan worksheet's share to three places, and none at $65,000 or more", () => {
    expect(lineOf(golden("hi-student-loan-hawaii-phase-out"), "HISL.5")).toBe("0.333");
    expect(lineOf(golden("hi-student-loan-hawaii-phase-out"), "HIADD.g")).toBe("833");
    // Skip lines 3-6 and enter -0- on line 7.
    expect(lineOf(golden("hi-student-loan-over-65000"), "HISL.4")).toBe("0");
    expect(lineOf(golden("hi-student-loan-over-65000"), "HISL.7")).toBe("0");
  });

  // Figures §1: a note, not a gate. The amounts are the standard deduction with the exemptions; for someone who can be
  // claimed, their standard deduction; anyone with a business files.
  describe("its filing requirement", () => {
    const required = (input: EngineInput) => lineOf(input, "HI.required");
    const note = "Hawaii's filing requirement doesn't ask you to file Form N-11 for 2026: Taxi prepared it all the same. File it to get back Hawaii tax withheld, or a refundable Hawaii credit, on it";

    it("asks a single filer for a return over $9,144 of gross income, and says so where it doesn't", () => {
      // At these wages the earned income credit, Form N-311 and Schedule X ask their answers: given, so the balance is
      // worked out (a return waiting on an answer has no note, print.ts notRequired).
      const low = { hasInterest: false, qualifyingChildOfOther: "no", hiCreditsPresence: false, hiRentPaid: "0" };
      const under = wages("hi-single-wages-interest", { p1: 9144 }, { p1: low });
      expect(lineOf(under, "HI.filingThreshold")).toBe("9144");
      expect(lineOf(under, "HI.grossIncome")).toBe("9144");
      expect(required(under)).toBe("0");
      expect(notesOf(rules, new Evaluation(rules, under), "p1", "finish")).toContain(note);
      expect(notesOf(rules, new Evaluation(rules, under), "p1", "worksheet")).toContain(note);
      const over = wages("hi-single-wages-interest", { p1: 9145 }, { p1: low });
      expect(required(over)).toBe("1");
      expect(notesOf(rules, new Evaluation(rules, over), "p1", "finish")).not.toContain(note);
    });

    it("asks a couple filing jointly, one of them 65 or older, over $19,432", () => {
      const couple = (amount: number) => {
        const input = wages("hi-joint-children", { p1: amount, p2: 0 });
        input.slips = input.slips.filter((slip) => slip.person === "p1");
        input.people = input.people.map((each) => (each.id === "p2" ? { ...each, birthDate: "1955-05-05" } : each));
        input.family = { ...input.family, dependants: [] };
        input.answers.p2 = { ...input.answers.p2, hasWages: false };
        return input;
      };
      expect(lineOf(couple(19432), "HI.filingThreshold")).toBe("19432");
      expect(required(couple(19432))).toBe("0");
      expect(required(couple(19433))).toBe("1");
      // Both 65 or older: $20,576.
      expect(lineOf(golden("hi-retirees-joint"), "HI.filingThreshold")).toBe("20576");
    });

    it("asks someone who can be claimed for a return over their own standard deduction", () => {
      // $5,000 of gross income over the $3,000 standard deduction (the greater of $500 and earned income).
      expect(lineOf(golden("hi-dependent-interest"), "HI.filingThreshold")).toBe("3000");
      expect(required(golden("hi-dependent-interest"))).toBe("1");
      // $3,000 of wages alone: no more than the standard deduction.
      const earned = wages("hi-dependent-interest", { p1: 3000 }, { p1: { hasInterest: false } });
      expect(lineOf(earned, "HI.filingThreshold")).toBe("3000");
      expect(required(earned)).toBe("0");
    });

    it("asks anyone with a business for a return, whatever its profit", () => {
      // $52,000 of receipts and as much in expenses: no profit and no gross income, but a business (Doing business in
      // Hawaii, Figures §1). A loss itself is refused by the federal return (SC.31: "A business loss (Schedule C) isn't
      // worked out by this app yet").
      const expenses = { businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0" };
      const even = golden("hi-freelancer-single", { p1: { businessIncome: "0", ...expenses, businessOtherExpenses: "52000" } });
      expect(lineOf(even, "SC.31")).toBe("0");
      expect(lineOf(even, "HI.grossIncome")).toBe("0");
      expect(lineOf(even, "HI.filingThreshold")).toBe("9144");
      expect(required(even)).toBe("1");
      expect(unhandled(golden("hi-freelancer-single", { p1: { businessIncome: "0", ...expenses, businessOtherExpenses: "60000" } }))).toEqual([
        "A business loss (Schedule C) isn't worked out by this app yet",
      ]);
    });
  });

  it("decides a separate couple's itemizing together, with both Hawaii returns in Taxi", () => {
    // Cash gifts on the first spouse's separate return ($140,000 of Hawaii AGI): less 0.5% ($700), and less the limit of
    // 3% of Hawaii AGI over $83,400 ($1,698); without itemizing, $8,000 with $1,000 of the gifts (line 23 worksheet). The
    // second spouse ($52,000) itemizes the $2,640 of Hawaii tax withheld (under $100,000 of federal AGI), or takes $8,000.
    const schedule = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0" };
    const gifts = (amount: number) =>
      golden("hi-married-filing-separately", { p1: { ...schedule, itemCashGifts: String(amount), itemNoncashGifts: "0", cashGiftsNot12f: "no", itemizedNotTaken: "no", livedApartLastSixMonths: false } });
    // $13,000: $10,602, more than the first spouse's $9,000 alone, but with the second's $2,640 less than their $17,000
    // together: neither itemizes (Figures §2).
    const some = gifts(13000);
    expect(lineOf(some, "HIIW.11")).toBe("10602");
    expect(lineOf(some, "HI.notItemizing")).toBe("9000");
    expect(lineOf(some, "HIIW.11", "p2")).toBe("2640");
    expect(lineOf(some, "HI.itemizes")).toBe("0");
    expect(lineOf(some, "HI.itemizes", "p2")).toBe("0");
    expect(lineOf(some, "HI11.23")).toBe("9000");
    expect(lineOf(some, "HI11.23", "p2")).toBe("8000");
    // $20,000: $17,602, and $20,242 together, more than $17,000: both itemize, the second spouse its $2,640.
    const more = gifts(20000);
    expect(lineOf(more, "HI.itemizes")).toBe("1");
    expect(lineOf(more, "HI.itemizes", "p2")).toBe("1");
    expect(lineOf(more, "HI11.22")).toBe("17602");
    expect(lineOf(more, "HI11.22", "p2")).toBe("2640");
    expect(lineOf(more, "HI11.23", "p2")).toBe("0");
    // A spouse not in Taxi who itemizes makes the separate return itemize.
    const absent = golden("hi-separate-spouse-not-in-taxi", { p1: { hiSpouseItemizes: true } });
    expect(lineOf(golden("hi-separate-spouse-not-in-taxi"), "HI11.23")).toBe("8000");
    expect(lineOf(absent, "HI.itemizes")).toBe("1");
    expect(lineOf(absent, "HI11.23")).toBe("0");
  });

  it("asks its questions only where they change the return", () => {
    // The spouse's four answers: a separate return whose spouse isn't in Taxi, not with both returns here.
    const spouseQuestions = ["hiSpouseFederalAgi", "hiSpouseAgi", "hiSpouseExemption"];
    for (const id of spouseQuestions) expect(asked(golden("hi-separate-spouse-not-in-taxi")), id).toContain(id);
    for (const id of [...spouseQuestions, "hiSpouseItemizes"]) expect(asked(golden("hi-married-filing-separately")), id).not.toContain(id);
    // The spouse's federal AGI only while your own is under $60,000 (Form N-311), their AGI only while your Hawaii AGI is
    // under $30,000 (Schedule X), and neither when you can be claimed.
    const alone = (amount: number, answers: Answers = {}) => wages("hi-separate-spouse-not-in-taxi", { p1: amount }, { p1: answers });
    expect(asked(alone(59999))).toContain("hiSpouseFederalAgi");
    expect(asked(alone(60000))).not.toContain("hiSpouseFederalAgi");
    expect(asked(alone(29999))).toContain("hiSpouseAgi");
    expect(asked(alone(30000))).not.toContain("hiSpouseAgi");
    for (const id of ["hiSpouseFederalAgi", "hiSpouseAgi", "hiSpouseExemption"]) expect(asked(alone(18000, { canBeClaimed: true })), id).not.toContain(id);
    expect(asked(golden("hi-joint-children"))).not.toContain("hiSpouseItemizes");
    // The rent only where Hawaii AGI is under $30,000 and you can't be claimed; the presence question only with a credit
    // it would refuse.
    expect(asked(golden("hi-renters-agi-29999"))).toContain("hiRentPaid");
    expect(asked(golden("hi-food-credit-single-40000"))).not.toContain("hiRentPaid");
    expect(asked(golden("hi-dependent-earned-under-500"))).not.toContain("hiRentPaid");
    expect(asked(golden("hi-food-credit-single-39999"))).toContain("hiCreditsPresence");
    expect(asked(golden("hi-food-credit-single-40000"))).not.toContain("hiCreditsPresence");
    // The rent and the presence in Hawaii of each spouse on a joint return; the car seat once a return.
    expect(asked(golden("hi-retirees-joint"), "p2")).toEqual(expect.arrayContaining(["hiRentPaid", "hiCreditsPresence"]));
    expect(asked(golden("hi-joint-children"), "p2")).not.toContain("hiChildSeat");
    // The car seat on every return, with or without a dependant (tax check SUG-13003, F1); the bond interest with
    // tax-exempt interest; the pensions with a Form 1099-R; reserve pay with a W-2.
    expect(asked(golden("hi-joint-children"))).toContain("hiChildSeat");
    expect(asked(golden("hi-single-wages-interest"))).toContain("hiChildSeat");
    expect(asked(golden("hi-capital-gains-threshold"))).toContain("hiExemptBondInterest");
    expect(asked(golden("hi-single-wages-interest"))).not.toContain("hiExemptBondInterest");
    expect(asked(golden("hi-retirees-joint"))).toEqual(expect.arrayContaining(["hiPensionExcluded", "hiPensionScheduleJ"]));
    expect(asked(golden("hi-single-wages-interest"))).not.toContain("hiPensionScheduleJ");
    expect(asked(golden("hi-single-wages-interest"))).toContain("hiReservePay");
  });

  it("asks no credit's question on a refused return: the car seat only on a return worked out, the presence only with a credit", () => {
    const left = (input: EngineInput): EngineInput => ({
      ...input,
      answers: Object.fromEntries(
        Object.entries(input.answers).map(([id, given]) => [id, Object.fromEntries(Object.entries(given).filter(([key]) => key !== "hiChildSeat" && key !== "hiCreditsPresence"))]),
      ),
    });
    // A return refused by an answer, as a part-year resident's or by R-HI12 asks for no car seat.
    for (const input of [
      golden("hi-single-wages-interest", { p1: { hiOtherAdditions: true } }),
      golden("hi-single-wages-interest", { p1: { livedInStateAllYear: false } }),
      golden("hi-tips-itemizer"),
    ]) {
      expect(unhandled(input)).not.toEqual([]);
      expect(asked(left(input))).not.toContain("hiChildSeat");
    }
    // A separate return whose spouse's Hawaii return is refused: the couple's itemizing and Schedule X read that return,
    // so this one isn't worked out either, and asks neither question; its printing waits on the spouse's, which says why.
    const spouseRefused = left(golden("hi-married-filing-separately", { p2: { hiOtherCredits: true } }));
    expect(asked(spouseRefused)).not.toContain("hiCreditsPresence");
    expect(asked(spouseRefused)).not.toContain("hiChildSeat");
    expect(blockers(spouseRefused).p1!.join("\n")).toContain("Other Hawaii credits (Schedule CR)");
    // Nor whether someone filing separately lived apart from their spouse, which only the care credit (Schedule X) reads,
    // of someone who paid for no care.
    const refusedSeparate = golden("hi-married-filing-separately", { p1: { hiOtherAdditions: true } });
    const { livedApartLastSixMonths: _apart, ...answers } = refusedSeparate.answers.p1!;
    expect(asked({ ...refusedSeparate, answers: { ...refusedSeparate.answers, p1: answers } })).not.toContain("livedApartLastSixMonths");
  });

  it("has someone filing separately itemize when their spouse, a head of household with a Hawaii return here, itemizes", () => {
    // The first spouse lived apart with their son of 4, a head of household (unmarried, [INS] p. 9), and itemizes alone:
    // $5,900 of cash gifts on $140,000 of Hawaii AGI less 0.5% ($700), with the $8,800 of Hawaii tax withheld (under
    // $150,000 of federal AGI as head of household), $14,000, more than $12,000 with $1,000 of the gifts. The second files
    // separately: "You must itemize deductions if ... You are married, filing a separate return, and your spouse itemizes"
    // ([INS] p. 17): the $2,640 of Hawaii tax withheld, not the $8,000 standard deduction, which the couple's comparison
    // (both filing separately) would give ($16,640 against $21,000).
    const schedule = { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0" };
    const input = golden("hi-married-filing-separately", {
      p1: { ...schedule, itemCashGifts: "5900", itemNoncashGifts: "0", cashGiftsNot12f: "no", itemizedNotTaken: "no", livedApartLastSixMonths: true, paidHalfOfHome: true },
      p2: { livedApartLastSixMonths: true },
    });
    const son = { id: "d1", name: "Kit Ortiz", birthDate: "2022-06-06", claimedBy: "p1", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } };
    const couple: EngineInput = { ...input, family: { ...input.family, dependants: [son] } };
    expect(lineOf(couple, "US.hoh")).toBe("1");
    expect(lineOf(couple, "US.separate", "p2")).toBe("1");
    expect(lineOf(couple, "HI.itemizes")).toBe("1");
    expect(lineOf(couple, "HI11.22")).toBe("14000");
    expect(lineOf(couple, "HI.itemizes", "p2")).toBe("1");
    expect(lineOf(couple, "HI11.22", "p2")).toBe("2640");
    expect(lineOf(couple, "HI11.23", "p2")).toBe("0");
    expect(asked(couple, "p2")).not.toContain("hiSpouseItemizes");
    // When the head of household doesn't itemize, the second spouse chooses for themselves.
    const fewer = golden("hi-married-filing-separately", { p1: { livedApartLastSixMonths: true, paidHalfOfHome: true }, p2: { livedApartLastSixMonths: true } });
    const apart: EngineInput = { ...fewer, family: { ...fewer.family, dependants: [son] } };
    expect(lineOf(apart, "HI.itemizes")).toBe("0");
    expect(lineOf(apart, "HI.itemizes", "p2")).toBe("0");
    expect(lineOf(apart, "HI11.23", "p2")).toBe("8000");
  });

  it("counts someone born on or before January 1, 1962 as 65 or older for the extra exemption, as its source says", () => {
    expect(rules.lines.get("HI.self65")!.source).toContain("born on or before January 1, 1962");
    const born = (date: string): EngineInput => {
      const input = golden("hi-single-wages-interest");
      return { ...input, people: input.people.map((person) => (person.id === "p1" ? { ...person, birthDate: date } : person)) };
    };
    expect(lineOf(born("1962-01-01"), "HI.self65")).toBe("1");
    expect(lineOf(born("1962-01-02"), "HI.self65")).toBe("0");
  });

  it("adds both spouses' rent on a joint return: $600 each is over the $1,000 the renters' credit needs", () => {
    // hi-retirees-joint: two retirees of 70 and 68, Hawaii AGI $20,000, $18,000 of rent on the first: $50 for each of
    // the two exemptions and each one 65 or older, $200 (Schedule X lines 8 to 12).
    expect(lineOf(golden("hi-retirees-joint"), "HI11.31")).toBe("200");
    const shared = golden("hi-retirees-joint", { p1: { hiRentPaid: "600" }, p2: { hiRentPaid: "600" } });
    expect(lineOf(shared, "HIXR.7")).toBe("1200");
    expect(lineOf(shared, "HI11.31")).toBe("200");
    expect(lineOf(golden("hi-retirees-joint", { p1: { hiRentPaid: "600" } }), "HI11.31")).toBe("0");
  });

  it("names all five U.S. territories' bonds as not added, as North Carolina's help does (SUG-11276)", () => {
    const question = rules.questions.get("hiExemptBondInterest")!;
    for (const text of [question.ask, question.help!]) {
      expect(text).toContain("Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands");
    }
  });

  // Figures §8: each refusal stops the printing, once a return; a question's Yes refuses, the person's own or, filing
  // jointly, the spouse's.
  const refusals: [string, () => EngineInput, string, Answers, string][] = [
    ["R-HI1", () => golden("hi-joint-children"), "hiOtherAdditions", { hiOtherAdditions: true }, "Other Hawaii additions to federal AGI (Form N-11, line 10)"],
    ["R-HI2", () => golden("hi-joint-children"), "hiOtherSubtractions", { hiOtherSubtractions: true }, "Other Hawaii subtractions from federal AGI (Form N-11, lines 16 to 18"],
    ["R-HI3", () => golden("hi-joint-children"), "hiOtherCredits", { hiOtherCredits: true }, "Other Hawaii credits (Schedule CR)"],
    ["R-HI4", () => golden("hi-retirees-joint"), "hiPensionScheduleJ", { hiPensionScheduleJ: true }, "A pension or annuity Hawaii taxes only in part (Schedule J)"],
    ["R-HI5", () => golden("hi-joint-children"), "hiDisabilityExemption", { hiDisabilityExemption: true }, "The $7,000 exemption for someone the Hawaii Department of Taxation has certified"],
  ];
  for (const [id, base, question, yes, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const before = base();
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], ...yes } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        // Not one line of the return is worked out.
        for (const line of ["HI11.7", "HI11.20", "HI11.28", "HI11.29", "HI11.49a", "HI11.50"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("refuses foreign earned income excluded on Form 2555 (R-HI6), which Hawaii taxes", () => {
    // A full-year state resident has no qualifying period abroad for all of the year, which the federal return refuses
    // (feie.yaml US.ownFeieQualifies): the refusal guards a federal rule that may change. Its line is given an amount here.
    const line = rules.lines.get("US.excludedForeign")!;
    const excluded: RuleSet = { ...rules, lines: new Map(rules.lines).set("US.excludedForeign", { ...line, text: "5000", formula: parseFormula("5000") }) };
    const reason = "Foreign earned income or housing you excluded on federal Form 2555: Hawaii taxes it (Form N-11, line 10), which Taxi doesn't work out";
    expect(unhandled(golden("hi-single-wages-interest"))).toEqual([]);
    expect(unhandled(golden("hi-single-wages-interest"), "p1", excluded)).toEqual([reason]);
    expect(blockers(golden("hi-single-wages-interest"), excluded).p1).toContain(reason);
    expect(lineOf(golden("hi-single-wages-interest"), "HI11.20", "p1", excluded)).toBeNull();
  });

  it("refuses foreign tax the federal return doesn't credit in full (R-HI7)", () => {
    // $20 of foreign tax on a fund's dividends, with no federal tax for it to come off.
    const input = golden("hi-low-income-family", { p1: { hasDividends: true, nomineeAmounts: false } });
    input.slips = [...input.slips, { id: "p1-div", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "1A": "100", "7": "20" } }];
    expect(lineOf(input, "S3.1")).toBe("0");
    const reason = "Foreign tax your federal return doesn't credit in full: Hawaii's credit for it (Schedule CR, line 12) isn't worked out by Taxi";
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "HI11.7")).toBeNull();
    // Canada's tax entered under Income from Canada (SUG-11455), with the gate's Yes and nothing else on the card: Hawaii
    // may credit what the federal credit doesn't use (the Other State and Foreign Tax Credit Worksheet, lines 6 to 8).
    const card = (amounts: Record<string, string>) =>
      golden("hi-single-wages-interest", {
        p1: {
          ...{ hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false },
          ...{ canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0" },
          ...{ canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts },
        },
      });
    // Untaxed Canadian wages reach line 7 through federal AGI.
    const untaxed = card({ canadianWages: "6000" });
    expect(Number(lineOf(untaxed, "HI11.7")) - Number(lineOf(golden("hi-single-wages-interest"), "HI11.7"))).toBe(6000);
    expect(unhandled(untaxed)).toEqual([]);
    // Canada taxed them and the federal credit uses only part of it.
    const taxed = card({ canadianWages: "50000", canadianWagesTax: "6500" });
    expect(Number(lineOf(taxed, "F1116.35"))).toBeLessThan(6500);
    expect(unhandled(taxed)).toEqual([reason]);
    expect(blockers(taxed).p1).toContain(reason);
    expect(lineOf(taxed, "HI11.7")).toBeNull();
    // All of it used: nothing left to credit.
    const used = card({ canadianWages: "50000", canadianWagesTax: "100" });
    expect([lineOf(used, "F1116.35"), unhandled(used)]).toEqual(["100", []]);
  });

  it("refuses someone counted for the food/excise or renters' credit who wasn't in Hawaii long enough (R-HI8), asked only with the credit", () => {
    const reason =
      "Someone counted for Hawaii's food/excise tax credit (Form N-311) or renters' credit (Schedule X) was in Hawaii for nine months or less of 2026, or in prison, jail or a youth correctional facility all year, which Taxi doesn't work out";
    const input = golden("hi-renters-agi-29999", { p1: { hiCreditsPresence: true } });
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    for (const line of ["HI11.28", "HI11.30", "HI11.31", "HI11.49a"]) expect(lineOf(input, line), line).toBeNull();
    // The spouse's Yes on a joint return refuses it too.
    const spouse = golden("hi-retirees-joint", { p2: { hiCreditsPresence: true } });
    expect(unhandled(spouse)).toEqual([reason]);
    expect(blockers(spouse).p1).toContain(reason);
    // With line 30 and line 31 at 0 it isn't asked, and a Yes changes nothing.
    expect(lineOf(golden("hi-food-credit-single-40000"), "HI311.9")).toBe("0");
    expect(unhandled(golden("hi-food-credit-single-40000", { p1: { hiCreditsPresence: true } }))).toEqual([]);
  });

  it("refuses gifts to charity over 30% of Hawaii AGI when itemizing (R-HI9), but not under it", () => {
    const reason =
      "Gifts to charity over 30% of your Hawaii AGI may be limited on your Hawaii return (federal Publication 526, as the instructions for line 21d say), which Taxi doesn't work out";
    // $60,000 of Hawaii AGI: $18,000 of gifts isn't over 30%, $18,001 is.
    const gifts = (amount: number) => golden("hi-charity-non-itemizer", { p1: { itemCashGifts: String(amount) } });
    expect(lineOf(gifts(18000), "HI.itemizes")).toBe("1");
    expect(unhandled(gifts(18000))).toEqual([]);
    expect(unhandled(gifts(18001))).toEqual([reason]);
    expect(blockers(gifts(18001)).p1).toContain(reason);
    expect(lineOf(gifts(18001), "HI11.22")).toBeNull();
  });

  it("refuses mortgage insurance premiums the federal return phases out entirely and Hawaii doesn't (R-HI10)", () => {
    // $102,500 of wages and $8,000 of U.S. Treasury interest: a federal AGI of $110,500 leaves no federal premiums; Hawaii
    // AGI is $102,500, which leaves 70% of the $1,200.
    const input = golden("hi-mortgage-premiums-phase-out", { p1: { hasInterest: true } });
    input.slips = [
      ...input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "102500", "5": "102500", "16": "102500" } } : slip)),
      { id: "p1-int", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "3": "8000" } },
    ];
    expect(lineOf(input, "SA.8d")).toBe("0");
    expect(lineOf(input, "HIA.premiums")).toBe("840");
    const reason = "Mortgage insurance premiums Hawaii deducts at your Hawaii AGI that your federal return phases out entirely aren't worked out by Taxi for Hawaii";
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "HI11.28")).toBeNull();
    // Where the federal return keeps some premiums, Hawaii's are worked out (hi-mortgage-premiums-phase-out: $600 of $1,200).
    expect(unhandled(golden("hi-mortgage-premiums-phase-out"))).toEqual([]);
  });

  it("refuses dependent care benefits with a full-time student spouse (R-HI11), where Hawaii didn't adopt the federal amounts", () => {
    const input = golden("hi-care-student-spouse", { p1: { careBenefitsForfeited: "0", careBenefitsOverPlanOrInWages: false } });
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "2000" } } : slip));
    const reason =
      "Dependent care benefits with a spouse treated as earning income as a full-time student: Hawaii didn't adopt the federal amounts for that (Schedule X, Section B), which Taxi doesn't work out";
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "HI11.32")).toBeNull();
    // Without the benefits, Schedule X counts the student's $200 a month (hi-care-student-spouse).
    expect(unhandled(golden("hi-care-student-spouse"))).toEqual([]);
  });

  it("refuses the tips deduction with Hawaii itemized deductions more than line 23 (R-HI12) until the Department of Taxation says, and only then", () => {
    const reason =
      "A Hawaii tips deduction (Form N-11, line 26) with Hawaii itemized deductions more than the amount on line 23: the Department of Taxation's instructions describe the deduction for those who don't itemize, and it hasn't said whether those who itemize may claim it too, so Taxi doesn't work out this Hawaii return";
    const input = golden("hi-tips-itemizer");
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "HITW.G")).toBe("9000");
    expect(lineOf(input, "HIIW.11")).toBe("20000");
    for (const line of ["HI11.22", "HI11.26", "HI11.28", "HI11.29", "HI11.49a"]) expect(lineOf(input, line), line).toBeNull();
    // Tips without itemizing: the deduction, no refusal.
    expect(unhandled(golden("hi-tips-agi-150999"))).toEqual([]);
    expect(lineOf(golden("hi-tips-agi-150999"), "HI11.26")).toBe("9000");
    // Itemizing without tips left after the phase-out: no refusal.
    expect(lineOf(golden("hi-itemized-joint"), "HITW.G")).toBe("0");
    expect(unhandled(golden("hi-itemized-joint"))).toEqual([]);
  });

  it("refuses what every state's return refuses, in Hawaii's words, and stops the printing", () => {
    const partYear = golden("hi-single-wages-interest", { p1: { livedInStateAllYear: false } });
    const reason = "You didn't live in Hawaii all of 2026: you file Form N-15, which Taxi doesn't prepare";
    expect(unhandled(partYear)).toEqual([reason]);
    expect(blockers(partYear).p1).toContain(reason);
    expect(lineOf(partYear, "HI11.7")).toBeNull();
    const otherState = golden("hi-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "CA" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Hawaii Schedule CR) on your Hawaii return");
    // Hawaii has no reciprocity agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
    const twoStates = golden("hi-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "CA" } : each));
    expect(unhandled(twoStates).join("\n")).toContain("Hawaii");
    expect(blockers(twoStates).p1!.join("\n")).toContain("Hawaii");
  });

  it("names its forms by the Hawaii Department of Taxation while they aren't out, each schedule where the return has it, and draws none", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Hawaii Department of Taxation");
    expect(agency(golden("hi-single-wages-interest"))).toEqual({ agency: "Hawaii Department of Taxation", forms: ["Form N-11, Individual Income Tax Return (Resident)"] });
    // Food/excise, renters' and care credits, and the earned income tax credit.
    expect(agency(golden("hi-low-income-family"))!.forms).toEqual([
      "Form N-11, Individual Income Tax Return (Resident)",
      "Schedule X, Tax Credits for Hawaii Residents",
      "Form N-311, Refundable Food/Excise Tax Credit",
      "Form N-356, Earned Income Tax Credit",
      "Schedule CR, Schedule of Tax Credits",
    ]);
    expect(agency(golden("hi-care-benefits-and-credit"))!.forms).toEqual(["Form N-11, Individual Income Tax Return (Resident)", "Schedule X, Tax Credits for Hawaii Residents"]);
    // The spouse of a joint return has none of their own; no Hawaii form is drawn.
    expect(agency(golden("hi-joint-children"), "p2")).toBeUndefined();
    expect([...rules.forms.keys()].filter((id) => /^(N11|HISX|N311|N356|HISCR)/.test(id))).toEqual([]);
  });

  it("says its General Excise Tax note on a return with a business, and on no other", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(hawaii, stateJoint(hawaii, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    const excise = "Hawaii taxes a business's gross receipts under the General Excise Tax (Forms G-45 and G-49";
    expect(notes(golden("hi-freelancer-single"))).toContain(excise);
    expect(notes(golden("hi-single-wages-interest"))).not.toContain(excise);
    // A Schedule C without receipts is still a Schedule C (line 53's Yes).
    const expenses = { businessCar: "0", businessOffice: "0", businessSupplies: "0", businessMeals: "0", businessUtilities: "0", businessOtherExpenses: "0" };
    const none = golden("hi-freelancer-single", { p1: { businessIncome: "0", ...expenses } });
    none.slips = none.slips.filter((slip) => slip.type !== "NEC");
    expect(lineOf(none, "HI11.53")).toBe("0");
    expect(lineOf(none, "HI.scheduleC")).toBe("1");
    expect(notes(none)).toContain(excise);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(hawaii, stateJoint(hawaii, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("hi-single-wages-interest"))[0]).toBe(hawaii.toDo.alone);
    expect(toDo(golden("hi-joint-children"))[0]).toBe(hawaii.toDo.joint);
    for (const text of [hawaii.toDo.alone, hawaii.toDo.joint, hawaii.mail, hawaii.finish, hawaii.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(hawaii.toDo.alone).toContain("the first four letters of your last name in capitals");
    expect(hawaii.toDo.alone).toContain("line 53's business activity, product and General Excise Tax number");
    expect(hawaii.toDo.joint).toContain("the invoice for a child car seat when you claim line 33");
    // April 20, not the federal April 15 (Figures §9).
    expect(hawaii.mail).toContain("Mail Form N-11 by April 20, 2027");
    expect(hawaii.mail).not.toContain("April 15");
    expect(hawaii.mail).toContain("Attn: Payment Section, P.O. Box 1530, Honolulu HI 96806-1530");
    expect(hawaii.mail).toContain('payable to "Hawaii State Tax Collector"');
    expect(hawaii.mail).toContain("P.O. Box 3559, Honolulu HI 96811-3559");
    expect(hawaii.mail).toContain("until October 20, 2027 to file");
    expect(hawaii.mail).toContain("Form N-200V");
    expect(hawaii.finish).toContain("Line 51 is the amount you owe: add any penalty and interest you pay with it");
    // Figures §8's two disclosures, said while the forms aren't out too.
    expect(hawaii.disclosures).toContain("Hawaii treats partners in a civil union as married");
    expect(hawaii.disclosures).toContain("Taxi prepares the Hawaii return with your federal filing status");
  });
});
