import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Maryland's 2026 resident return (rules/us/2026/states/md/, SUG-12604, from SUG-9747's figures, revision 2): what its
// golden cases don't show. Each of Maryland's own refusals (R-MD1 to R-MD6) stops the printing, the person's and, on a
// joint return, the spouse's, and so do the shared three; the tax table and Worksheet 17A meet at $100,000; the filing
// requirement holds at its level; the child tax credit ends at $24,001 and takes a child 6 to 16 with a disability; the
// refundable care credit (Part CC line 7) and the earned income credit under 25 are worked out; its questions are asked
// only where they change the return; Form 502 and its forms are named by the Comptroller of Maryland while they aren't
// out; and its notes and what is left to do by hand are said where they apply.

const rules = rulesFor("us", 2026)!;
const maryland = rules.states.find((state) => state.code === "MD")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case with each Form W-2's box 1 (and its Medicare and state wages) of one person set to an amount. */
function wages(name: string, personId: string, amount: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name, answers);
  return { ...input, slips: input.slips.map((slip) => (slip.type === "W2" && slip.person === personId ? { ...slip, boxes: { ...slip.boxes, "1": amount, "5": amount, "16": amount } } : slip)) };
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
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const year = { rules, issues: [], answers: input.answers, slips: confirmed(input) };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      const spouse = other ? { name: "Spouse", result: other, joint: couple } : undefined;
      return [person.personId, printBlockers(year, person, spouse).map((blocker) => blocker.text)];
    }),
  );
}

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
const lineOf = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

/** A Schedule C with only its gross income asked: no expenses, nothing else. */
const SELF_EMPLOYED: Answers = {
  hasSelfEmployment: true,
  businessExtras: "none",
  businessAdvertising: "0",
  businessCar: "0",
  businessContractLabor: "0",
  businessInsurance: "0",
  businessProfessional: "0",
  businessOffice: "0",
  businessRent: "0",
  businessSupplies: "0",
  businessTravel: "0",
  businessMeals: "0",
  businessUtilities: "0",
  businessOtherExpenses: "0",
  qbiLossCarryforward: false,
  notaryFees: false,
};

/** Form 502's lines a refused return doesn't show: every one from Maryland AGI on (Figures §8). */
const SHOWN = ["MD502.16", "MD502.18", "MD502.20", "MD502.21a", "MD502.21", "MD502.28", "MD502.29", "MD502.34", "MD502.35", "MD502.51", "MD502.54"];

const R_MD1 = "You have a Maryland addition to income Taxi doesn't work out (Form 502, line 4 or 5), so Taxi doesn't prepare your Maryland Form 502";
const R_MD2 = "You claim a Maryland subtraction Taxi doesn't work out (on Form 502SU, or Form 502, line 10b or 12), so Taxi doesn't prepare your Maryland Form 502";
const R_MD3 = "You claim a Maryland credit Taxi doesn't work out (on Form 502CR or Form 500CR), so Taxi doesn't prepare your Maryland Form 502";
const R_MD4 =
  "You and your spouse lived in different Maryland counties or taxing areas on December 31, 2026: Maryland asks you to file separate returns, or to split the local tax between you on a joint one, which Taxi doesn't prepare";
const R_MD5 =
  "Some of your capital gain is from a sale Maryland's additional 2% tax leaves out (Form 502CG, lines 2 to 7), which Taxi doesn't work out, so Taxi doesn't prepare your Maryland Form 502";
const R_MD6 =
  "Your spouse had no income in 2026: Maryland may let you claim your spouse's exemption (Form 502, filing status 2, for a spouse who had no income), which Taxi doesn't work out, so Taxi doesn't prepare your Maryland Form 502";
const R_MD8 =
  "Not all of the pensions and annuities on your Forms 1099-R (other than the military and public safety retirement income Maryland subtracts) are known to be from an employer's retirement plan: Maryland's pension exclusion (Form 502, line 10a, Worksheet 13A; Form 502R) takes only the payments from one, and Taxi doesn't split them, so Taxi doesn't prepare your Maryland Form 502";
const R_MD7 =
  "A Form W-2 shows local income tax withheld in box 19: a Maryland employer withholds the county or Baltimore City tax with the state tax in box 17, so box 19 is taken as another place's tax, which Maryland may credit (Form 502CR, Part A) and Taxi doesn't work out, so Taxi doesn't prepare your Maryland Form 502";

describe("Maryland's 2026 return (Form 502)", () => {
  it("is prepared beside the federal return for a Maryland resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("md-single-baltimore-city"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Maryland", "287", "0"],
    ]);
    expect(evaluation.line("p1", "MDR.net").value?.toString()).toBe("287");
    // Living in Virginia: no Maryland return, and no Maryland question asked.
    const virginia = golden("md-single-baltimore-city");
    virginia.people = virginia.people.map((each) => ({ ...each, province: "VA" }));
    const elsewhere = new Evaluation(rules, virginia).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).not.toContain("Maryland");
    expect(elsewhere.questions.filter((id) => id.startsWith("md"))).toEqual([]);
  });

  it("puts a joint Form 502 on the return of the person preparing, with both spouses' amounts, and none on the spouse's", () => {
    const evaluation = new Evaluation(rules, golden("md-itemized-joint"));
    // Both spouses' Maryland tax withheld: $8,500 and $3,500.
    expect(evaluation.line("p1", "MD502.42").value?.toString()).toBe("12000");
    expect(evaluation.line("p2", "MDR.return").value?.toString()).toBe("0");
    for (const id of ["MD502.1", "MD502.16", "MD502.29", "MD502.42", "MD502.51", "MD502.54"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Maryland");
  });

  it("takes the tax table's tax at each row's middle below $100,000 of taxable net income, and Worksheet 17A from $100,000", () => {
    // Single, Baltimore City: $104,879 of wages and $120 of interest are $104,999 of federal AGI, less $3,400 and the
    // exemption of $1,600 (Chart 10A, $100,001 to $125,000): $99,999, in the row $99,950 to $100,000, taxed at $99,975:
    // $90 + 4.75% of $96,975 = $4,696.31, so $4,696. $1 more is $100,000, on the schedule itself: $4,697.50, so $4,698.
    const under = wages("md-single-baltimore-city", "p1", "104879");
    expect(lineOf(under, "MD502.20")).toBe("99999");
    expect(lineOf(under, "MDR.taxBase")).toBe("99975");
    expect(lineOf(under, "MD502.21a")).toBe("4696");
    const at = wages("md-single-baltimore-city", "p1", "104880");
    expect(lineOf(at, "MD502.20")).toBe("100000");
    expect(lineOf(at, "MDR.taxBase")).toBe("100000");
    expect(lineOf(at, "MD502.21a")).toBe("4698");
    // The local tax is the rate on the income itself, not the row's: 3.20% of $99,999 is $3,199.97, so $3,200.
    expect(lineOf(under, "MD502.29")).toBe("3200");
  });

  it("works Anne Arundel's tax from its brackets, at the row's middle below $100,000, and blanks its rate box", () => {
    // Anne Arundel, single, $33,520 of taxable net income: the row $33,500 to $33,550, 2.70% of $33,525 = $905.18, so $905.
    const annapolis = golden("md-single-baltimore-city", { p1: { mdCounty: "02" } });
    expect(lineOf(annapolis, "MD502.20")).toBe("33520");
    expect(lineOf(annapolis, "MD502.29")).toBe("905");
    expect(lineOf(annapolis, "MD502.localRate")).toBe("0");
    // Its local earned income credit is at .0270: $664 × 10 × .0270 = $179.28, so $179.
    expect(lineOf(golden("md-eic-no-child", { p1: { mdCounty: "02" } }), "MD502.30")).toBe("179");
  });

  it("takes Anne Arundel's first table row, $0 to $50, at its middle: $1 of local tax for $1 to $49 of taxable net income, none at $0", () => {
    // md-anne-arundel-under-50: the dependent taxpayer's $3,420 less $3,400 is $20, in the row $0 to $50, taxed at $25:
    // 2.70% of $25 = $0.675, so $1, where the state table's first row is $0.
    const twenty = golden("md-anne-arundel-under-50");
    expect(lineOf(twenty, "MD502.20")).toBe("20");
    expect(lineOf(twenty, "MD502.21a")).toBe("0");
    expect(lineOf(twenty, "MD502.29")).toBe("1");
    for (const [amount, income] of [["3401", "1"], ["3449", "49"]] as const) {
      const input = wages("md-anne-arundel-under-50", "p1", amount);
      expect(lineOf(input, "MD502.20"), amount).toBe(income);
      expect(lineOf(input, "MD502.29"), amount).toBe("1");
    }
    // At $0 of taxable net income there is no local tax (Instruction 19: "at least $1").
    expect(lineOf(golden("md-dependent-negative-line-18", { p1: { mdCounty: "02" } }), "MD502.29")).toBe("0");
  });

  it("asks the filing requirement at Maryland's minimum filing level, and says when Maryland doesn't require the return", () => {
    // Single, under 65: $16,100. $15,979 of wages and $120 of interest are $16,099 of gross income; $15,980 is $16,100.
    // (At these wages the federal earned income credit asks whether the person is someone else's qualifying child.)
    const under = wages("md-single-baltimore-city", "p1", "15979", { p1: { qualifyingChildOfOther: "no" } });
    expect(lineOf(under, "MDR.grossIncome")).toBe("16099");
    expect(lineOf(under, "MDR.filingLevel")).toBe("16100");
    expect(lineOf(under, "MDR.required")).toBe("0");
    expect(lineOf(wages("md-single-baltimore-city", "p1", "15980", { p1: { qualifyingChildOfOther: "no" } }), "MDR.required")).toBe("1");
    expect(notesOf(rules, new Evaluation(rules, under), "p1", "finish")).toContain(
      "Maryland's filing requirement doesn't ask you to file Form 502 for 2026: Taxi prepared it all the same. File it to get back Maryland tax withheld, or a refundable Maryland credit, on it",
    );
    // 65 or older, single: $18,150.
    const older = { ...under, people: under.people.map((each) => ({ ...each, birthDate: "1960-06-01" })) };
    expect(lineOf(older, "MDR.filingLevel")).toBe("18150");
    // A dependent taxpayer: $16,100 at any age, with the negative line 18 of md-dependent-negative-line-18 (-$400) and no tax.
    const dependent = golden("md-dependent-negative-line-18");
    expect(lineOf({ ...dependent, people: dependent.people.map((each) => ({ ...each, birthDate: "1958-06-01" })) }, "MDR.filingLevel")).toBe("16100");
    expect(lineOf(dependent, "MD502.18")).toBe("-400");
    expect(lineOf(dependent, "MD502.20")).toBe("0");
    expect(lineOf(dependent, "MDR.required")).toBe("0");
    // Joint, one spouse 65 or older: $33,850.
    const joint = golden("md-itemized-joint");
    expect(lineOf({ ...joint, people: joint.people.map((each) => (each.id === "p2" ? { ...each, birthDate: "1958-04-04" } : each)) }, "MDR.filingLevel")).toBe("33850");
  });

  it("gives the Maryland child tax credit to $24,000 of federal AGI and none from $24,001, and to a child 6 to 16 with a disability", () => {
    // Max's son of 4: $500 less $50 for each $1,000 (or part) over $15,000: $50 at $24,000, none at $24,001.
    expect(lineOf(wages("md-separate-eic-ctc", "p1", "24000"), "MD502CR.CC8")).toBe("50");
    expect(lineOf(wages("md-separate-eic-ctc", "p1", "24001"), "MD502CR.CC8")).toBe("0");
    expect(lineOf(wages("md-separate-eic-ctc", "p1", "15000"), "MD502CR.CC8")).toBe("500");
    // A son of 8: only with a disability, asked only where the credit is more than 0.
    const eight = (disabled: boolean, amount = "20000") => {
      const input = wages("md-separate-eic-ctc", "p1", amount);
      return {
        ...input,
        family: { ...input.family, dependants: input.family.dependants.map((each) => ({ ...each, birthDate: "2018-06-06", answers: { ...each.answers, mdChildDisability: disabled } })) },
      };
    };
    expect(lineOf(eight(true), "MD502CR.CC8")).toBe("250");
    expect(lineOf(eight(false), "MD502CR.CC8")).toBe("0");
    const evaluation = new Evaluation(rules, eight(true));
    expect(evaluation.line("d1", "DEP.mdChildDisabled").value?.toString()).toBe("1");
    const questions = (input: EngineInput) => new Evaluation(rules, input).result().dependants?.find((each) => each.dependantId === "d1")?.questions ?? [];
    expect(questions(eight(true))).toContain("mdChildDisability");
    expect(questions(eight(true, "24001"))).not.toContain("mdChildDisability");
    // A child of 4 isn't asked: the credit takes them anyway.
    expect(questions(golden("md-separate-eic-ctc"))).not.toContain("mdChildDisability");
  });

  it("refunds the care credit over the Maryland tax at federal AGI up to $62,900 (Part CC line 7), and none above", () => {
    // md-care-one-child's head of household with $20,000 of wages and a $30,000 county pension, totally disabled: the
    // pension exclusion leaves Maryland a small tax, under the care credit worked on the federal credit allowed.
    const disabled = (pension: string, wagesAmount: string) => {
      const input = wages("md-care-one-child", "p1", wagesAmount, { p1: { hasPension: true, mdTotallyDisabled: true, mdPensionPlan: "all" } });
      return { ...input, slips: [...input.slips, { id: "p1-r-9", person: "p1", type: "R", issuer: "County Pension Plan", boxes: { "1": pension, "2A": pension, "7A": "7" } }] };
    };
    const low = disabled("30000", "20000");
    expect(lineOf(low, "MD502.1")).toBe("50000");
    expect(Number(lineOf(low, "MD502CR.B4"))).toBeGreaterThan(Number(lineOf(low, "MD502.21")));
    expect(lineOf(low, "MD502CR.CC7")).toBe(String(Number(lineOf(low, "MD502CR.B4")) - Number(lineOf(low, "MD502.21"))));
    expect(lineOf(low, "MD502CR.CC10")).toBe(String(Number(lineOf(low, "MD502CR.CC7")) + Number(lineOf(low, "MD502CR.CC8"))));
    // $62,901 of federal AGI: none refunded.
    const high = disabled("42901", "20000");
    expect(lineOf(high, "MD502.1")).toBe("62901");
    expect(lineOf(high, "MD502CR.CC7")).toBe("0");
  });

  it("works the care credit's decimal from the 2026 chart, by each band or part of one", () => {
    // Every status but joint: .3200 to $30,000, .3168 from $30,001, .1824 from $114,001 to $115,700, none from $115,701.
    const at = (agi: string) => lineOf(wages("md-care-one-child", "p1", agi), "MD502CR.B3");
    expect(at("30000")).toBe("0.32");
    expect(at("30001")).toBe("0.3168");
    expect(at("40000")).toBe("0.304");
    expect(at("115700")).toBe("0.1824");
    expect(at("115701")).toBe("0");
  });

  it("fills line 1b with Worksheet 18B line 2 where the poverty level credit is the only credit that uses it", () => {
    // md-poverty-level-credit's worker, 70, with $2,000 of self-employment profit as well: no earned income credit, so line
    // 1b is the $12,000 of wages and the $2,000 of profit (Worksheet 18B line 2), not the federal earned income that takes
    // off half the self-employment tax.
    const input = golden("md-poverty-level-credit", { p1: { ...SELF_EMPLOYED, businessIncome: "2000" } });
    expect(lineOf(input, "MD502.22")).toBe("0");
    expect(lineOf(input, "MD502.23")).toBe("700");
    expect(lineOf(input, "US.earnedIncome")).toBe("13858.7");
    expect(lineOf(input, "MD502.1b")).toBe("14000");
    // With an earned income credit, line 1b is the federal earned income (Instruction 11).
    expect(lineOf(golden("md-self-employed-parent-eic"), "US.earnedIncome")).toBe("16728.34");
    expect(lineOf(golden("md-self-employed-parent-eic"), "MD502.1b")).toBe("16728");
  });

  it("gives the earned income credit to a worker under 25 without a qualifying child, whom the federal credit's age test leaves out", () => {
    // md-eic-no-child's worker, 21: no federal credit (Step 4's 25 to 64), Maryland's from the EIC Table, $664, the first
    // box under line 22 checked, and its refundable part.
    const young = golden("md-eic-no-child");
    young.people = young.people.map((each) => ({ ...each, birthDate: "2005-03-03" }));
    expect(lineOf(young, "F1040.27a")).toBe("0");
    expect(lineOf(young, "MD502.22")).toBe("664");
    expect(lineOf(young, "MD502.eicNotFederal")).toBe("1");
    expect(lineOf(young, "MD502.45")).toBe("597");
    // 65 or older: no relief from the maximum age.
    const older = golden("md-eic-no-child");
    older.people = older.people.map((each) => ({ ...each, birthDate: "1960-03-03" }));
    expect(lineOf(older, "MD502.22")).toBe("0");
    // Someone another person can claim keeps the federal dependent test, its exception too: a claimer who files only to
    // get back tax withheld doesn't take the credit away (md-eic-no-child's worker, 21, whom a parent can claim).
    const claimable = (refundOnly: boolean): EngineInput => {
      const input = golden("md-eic-no-child", { p1: { canBeClaimed: true, claimerRefundOnly: refundOnly } });
      return { ...input, people: input.people.map((each) => ({ ...each, birthDate: "2005-03-03" })) };
    };
    expect(asked(claimable(true))).toContain("claimerRefundOnly");
    expect(lineOf(claimable(true), "MD502.22")).toBe("664");
    expect(lineOf(claimable(false), "MD502.22")).toBe("0");
  });

  it("takes the two-income subtraction from the lower earner's own Maryland income, after their own adjustments, at most $1,200", () => {
    // md-joint-two-children-and-a-teen with the spouse's wages at $2,000 and $1,500 of student loan interest she paid:
    // her own income is $2,000 less the $1,500 deduction, $500 (Worksheet 13D).
    const input = wages("md-joint-two-children-and-a-teen", "p2", "2000", { p2: { hasStudentLoan: true, studentLoanInterest: "1500" } });
    expect(lineOf(input, "S1.21")).toBe("1500");
    expect(lineOf(input, "MDR.ownStudentLoan", "p2")).toBe("1500");
    expect(lineOf(input, "MDR.ownStudentLoan")).toBe("0");
    expect(lineOf(input, "MD502.14")).toBe("500");
    // At $2,000 of wages with no deduction, $1,200 at most.
    expect(lineOf(wages("md-joint-two-children-and-a-teen", "p2", "2000"), "MD502.14")).toBe("1200");
  });

  it("shares between the spouses the part of federal AGI neither one's own items account for, in the two-income subtraction", () => {
    // md-joint-two-children-and-a-teen with the spouse's wages at $25,000 and a $40,000 long-term loss carried over:
    // federal AGI takes only $3,000 of it, so her share of federal AGI is $22,000, not $25,000 less $40,000.
    const carryover = (amount: string) => wages("md-joint-two-children-and-a-teen", "p2", "25000", { p2: { hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: amount } });
    expect(lineOf(carryover("40000"), "F1040.7a")).toBe("-3000");
    expect(lineOf(carryover("40000"), "MD502.14")).toBe("1200");
    expect(lineOf(carryover("40000"), "MD502.54")).toBe(lineOf(carryover("3000"), "MD502.54"));
    // The $3,000 the joint return takes is the loss's owner's: at $10,000 of wages her share is $7,000, the person
    // preparing's his $90,000 of wages, not half of the $37,000 the limit disallows each.
    const small = (amount: string) => wages("md-joint-two-children-and-a-teen", "p2", "10000", { p2: { hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: amount } });
    expect(lineOf(small("40000"), "MDR.ownCapitalShare", "p2")).toBe("-3000");
    expect(lineOf(small("40000"), "MD502.14")).toBe("1200");
    expect(lineOf(small("40000"), "MD502.54")).toBe(lineOf(small("3000"), "MD502.54"));
    // A spouse with a net gain keeps it, and the spouse with the loss takes the rest of line 7a; with two losses, the
    // $3,000 is shared in proportion to them.
    const both = (own: string, spouse: string) => {
      const input = small(spouse);
      return { ...input, answers: { ...input.answers, p1: { ...input.answers.p1, hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: own } } };
    };
    expect(lineOf(both("10000", "30000"), "MDR.ownCapitalShare")).toBe("-750");
    expect(lineOf(both("10000", "30000"), "MDR.ownCapitalShare", "p2")).toBe("-2250");
    const mixed = small("20000");
    mixed.slips.push({ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "1A": "10000", "2A": "10000" } });
    mixed.answers.p1 = { ...mixed.answers.p1, hasDividends: true };
    expect(lineOf(mixed, "MDR.ownCapitalShare")).toBe("10000");
    expect(lineOf(mixed, "MDR.ownCapitalShare", "p2")).toBe("-13000");
    // Taxable dependent care benefits (Form 1040, line 1e) are the spouse's whose Form W-2 shows them: a couple with one
    // income gets no two-income subtraction from them.
    const careAnswers = { careDisabledMonths: "0", careStudentMonths: "0", careBenefitsCarriedOver: "0", careBenefitsForfeited: "0" };
    const oneIncome = golden("md-joint-two-children-and-a-teen", {
      p1: { paidForCare: true, spouseNeedsCare: false, householdEmployer: false, priorYearCare: false, careBenefitsOverPlanOrInWages: false, ...careAnswers },
      p2: { paidForCare: false, ...careAnswers },
    });
    oneIncome.slips = oneIncome.slips.filter((slip) => !(slip.type === "W2" && slip.person === "p2")).map((slip) => (slip.type === "W2" && slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "10": "7000" } } : slip));
    oneIncome.family = { ...oneIncome.family, dependants: oneIncome.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, careExpenses: "1000" } })) };
    expect(Number(lineOf(oneIncome, "F1040.1e"))).toBeGreaterThan(0);
    expect(lineOf(oneIncome, "MD502.14")).toBe("0");
    // The couple's amounts are the person preparing's: with $800 of wages the spouse's portion is $800 less half of line
    // 9, and the spouse isn't asked the care questions the joint federal return asks only of the person preparing.
    const twoIncomes = golden("md-joint-two-children-and-a-teen", {
      p1: { paidForCare: true, spouseNeedsCare: false, householdEmployer: false, priorYearCare: false, careBenefitsOverPlanOrInWages: false, ...careAnswers },
      p2: { careDisabledMonths: "0", careStudentMonths: "0" },
    });
    twoIncomes.slips = twoIncomes.slips.map((slip) =>
      slip.type === "W2" && slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "10": "5000" } } : slip.type === "W2" && slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "1": "800", "5": "800", "16": "800" } } : slip,
    );
    twoIncomes.family = { ...twoIncomes.family, dependants: twoIncomes.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, careExpenses: "1000" } })) };
    for (const id of ["paidForCare", "careBenefitsCarriedOver", "careBenefitsForfeited"]) expect(asked(twoIncomes, "p2"), id).not.toContain(id);
    expect(lineOf(twoIncomes, "MD502.14")).toBe(String(800 - Number(lineOf(twoIncomes, "MD502.9")) / 2));
  });

  it("subtracts care expenses (line 9) only where the federal credit can be taken: not on a separate return of spouses who lived together", () => {
    // md-separate-eic-ctc with $4,000 of care for the person preparing's son: Form 2441 has no line 6 on a separate
    // return unless the spouses lived apart for the last 6 months and the person paid more than half of the home.
    const care = (answers: Answers): EngineInput => {
      const input = golden("md-separate-eic-ctc", { p1: { paidForCare: true, householdEmployer: false, priorYearCare: false, careBenefitsCarriedOver: "0", ...answers } });
      return { ...input, family: { ...input.family, dependants: input.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, careExpenses: "4000", cantCareForSelf: false } })) } };
    };
    expect(lineOf(care({ livedApartLastSixMonths: false }), "S3.2")).toBe("0");
    expect(lineOf(care({ livedApartLastSixMonths: false }), "MD502.9")).toBe("0");
    expect(lineOf(care({ livedApartLastSixMonths: true, paidHalfOfHome: false }), "MD502.9")).toBe("0");
    expect(lineOf(care({ livedApartLastSixMonths: true, paidHalfOfHome: true }), "MD502.9")).toBe("3000");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and interest only: the county, the pickup (a W-2), the estimated payments and the refusals.
    const single = asked(golden("md-single-baltimore-city"));
    expect(single).toEqual(expect.arrayContaining(["mdCounty", "mdStatePickup", "mdCollegeSavings", "mdTeacherSupplies", "mdEstimatedPayments", "mdOtherAdditions", "mdOtherSubtractions", "mdOtherCredits"]));
    for (const id of ["mdBondInterestNotAdded", "mdUsObligationDividends", "mdMilitaryRetirement", "mdPublicSafetyRetirement", "mdTotallyDisabled", "mdCapitalGainExcluded", "mdSpouseNoIncome", "mdJointDifferentArea"]) {
      expect(single, id).not.toContain(id);
    }
    // Tax-exempt interest asks for the Maryland and territory part (md-additions-subtractions); a pension under 65 asks
    // military, public safety and total disability (md-military-retirement); a gain over $350,000 asks the excluded gain.
    expect(asked(golden("md-additions-subtractions"))).toContain("mdBondInterestNotAdded");
    expect(asked(golden("md-military-retirement"))).toEqual(expect.arrayContaining(["mdMilitaryRetirement", "mdPublicSafetyRetirement"]));
    expect(asked(golden("md-military-retirement", { p1: { mdMilitaryRetirement: "0" } }))).toContain("mdTotallyDisabled");
    expect(asked(golden("md-pension-exclusion"))).not.toContain("mdTotallyDisabled");
    expect(asked(golden("md-capital-gains-surtax"))).toContain("mdCapitalGainExcluded");
    expect(asked(golden("md-capital-gains-350000"))).not.toContain("mdCapitalGainExcluded");
    // A separate return asks about the spouse's income; a joint one asks the person preparing about two counties, once.
    expect(asked(golden("md-married-filing-separately-howard"))).toContain("mdSpouseNoIncome");
    expect(asked(golden("md-itemized-joint"))).toEqual(expect.arrayContaining(["mdCounty", "mdJointDifferentArea"]));
    expect(asked(golden("md-itemized-joint"), "p2")).not.toContain("mdCounty");
    expect(asked(golden("md-itemized-joint"), "p2")).not.toContain("mdJointDifferentArea");
    // On a joint return, each spouse answers their own amounts and refusals.
    for (const id of ["mdStatePickup", "mdCollegeSavings", "mdTeacherSupplies", "mdEstimatedPayments", "mdOtherAdditions", "mdOtherSubtractions", "mdOtherCredits"]) {
      expect(asked(golden("md-itemized-joint"), "p2"), id).toContain(id);
    }
  });

  // Figures §8, R-MD1 to R-MD3: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, string, string][] = [
    ["R-MD1", "mdOtherAdditions", R_MD1],
    ["R-MD2", "mdOtherSubtractions", R_MD2],
    ["R-MD3", "mdOtherCredits", R_MD3],
  ];
  for (const [id, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const before = golden("md-joint-two-children-and-a-teen");
        expect(unhandled(before)).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = golden("md-joint-two-children-and-a-teen", { [who]: { [question]: true } });
        expect(unhandled(input)).toEqual([words]);
        expect(unhandled(input, "p2")).toEqual([]);
        expect(blockers(input).p1).toContain(words);
        for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("counts only box 17 of a Maryland Form W-2 on line 42, and refuses local tax withheld in box 19 (R-MD7), the spouse's too, once", () => {
    // A Maryland employer withholds the state and local tax as one amount in box 17; box 19 is another place's tax, such
    // as a Pennsylvania locality's, which Form 502CR Part A may credit (the tax check, SUG-13376).
    const boxes = (personId: string, box19: string): EngineInput => {
      const input = golden("md-joint-two-children-and-a-teen");
      return { ...input, slips: input.slips.map((slip) => (slip.type === "W2" && slip.person === personId ? { ...slip, boxes: { ...slip.boxes, "19": box19, "20": "EXAMPLE TWP" } } : slip)) };
    };
    const plain = golden("md-joint-two-children-and-a-teen");
    expect(lineOf(boxes("p1", "0"), "MD502.42")).toBe(lineOf(plain, "MD502.42"));
    for (const personId of ["p1", "p2"]) {
      const input = boxes(personId, "300");
      expect(unhandled(input), personId).toEqual([R_MD7]);
      expect(lineOf(input, "MD502.42"), personId).toBe(lineOf(plain, "MD502.42"));
      expect(blockers(input).p1).toContain(R_MD7);
      for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
    }
  });

  it("takes the pension exclusion only for an employer retirement plan's payments, asked only where it gives an amount, and refuses some (R-MD8)", () => {
    // md-pension-exclusion's $18,000 county pension, at 71: the whole pension when all of it is from an employer's plan;
    // none from an annuity bought from an insurance company or a Keogh plan; only some of it is refused.
    const plan = (answer: string) => golden("md-pension-exclusion", { p1: { mdPensionPlan: answer } });
    expect(asked(plan("all"))).toContain("mdPensionPlan");
    // The question leaves out only what codes u and v subtract: public safety retirement only from 55, so a totally
    // disabled person under 55 counts all of theirs.
    const help = rules.questions.get("mdPensionPlan")!.help!.replace(/\s+/g, " ");
    expect(help).toContain("up to $20,000 of military retirement income from age 55 ($12,500 before) and, from age 55, up to $16,000 of public safety retirement income");
    expect(lineOf(plan("all"), "MD502.10a")).toBe("18000");
    expect(lineOf(plan("none"), "MD502.10a")).toBe("0");
    expect(Number(lineOf(plan("none"), "MD502.16")) - Number(lineOf(plan("all"), "MD502.16"))).toBe(18000);
    expect(unhandled(plan("some"))).toEqual([R_MD8]);
    expect(blockers(plan("some")).p1).toContain(R_MD8);
    for (const line of SHOWN) expect(lineOf(plan("some"), line), line).toBeNull();
    // Not asked under 65 without a total disability, nor where social security leaves no exclusion ($40,600 or more).
    const young = golden("md-pension-exclusion", { p1: { mdTotallyDisabled: false } });
    young.people = young.people.map((each) => ({ ...each, birthDate: "1970-05-15" }));
    expect(asked(young)).toContain("mdTotallyDisabled");
    expect(asked(young)).not.toContain("mdPensionPlan");
    expect(lineOf(young, "MD502.10a")).toBe("0");
    const disabled = golden("md-pension-exclusion", { p1: { mdTotallyDisabled: true } });
    disabled.people = young.people;
    expect(asked(disabled)).toContain("mdPensionPlan");
    expect(lineOf(disabled, "MD502.10a")).toBe("18000");
    const benefits = golden("md-pension-exclusion");
    benefits.slips = benefits.slips.map((slip) => (slip.type === "SSA" ? { ...slip, boxes: { ...slip.boxes, "3": "41000", "5": "41000" } } : slip));
    expect(lineOf(benefits, "MDR.ownPensionMax")).toBe("0");
    expect(asked(benefits)).not.toContain("mdPensionPlan");
    // Nor where military retirement (code u) takes the whole pension: the question is about what is left after it.
    const military = golden("md-military-retirement");
    military.people = military.people.map((each) => ({ ...each, birthDate: "1955-08-08" }));
    military.slips = military.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "1": "20000", "2A": "20000" } } : slip));
    expect(lineOf(military, "MD502SU.u")).toBe("20000");
    expect(asked(military)).not.toContain("mdPensionPlan");
    expect(lineOf(military, "MD502.10a")).toBe("0");
    // With $30,000 of it, the $10,000 left is asked about; none takes only line 10a away, and code u stays.
    const moreMilitary = (answer: string): EngineInput => {
      const input = golden("md-military-retirement", { p1: { mdPensionPlan: answer } });
      input.people = military.people;
      return input;
    };
    expect(asked(moreMilitary("all"))).toContain("mdPensionPlan");
    expect(lineOf(moreMilitary("all"), "MD502.10a")).toBe("10000");
    expect(lineOf(moreMilitary("none"), "MD502.10a")).toBe("0");
    expect(lineOf(moreMilitary("none"), "MD502SU.u")).toBe("20000");
    // A public safety pension over code v's $16,000 is from an employee retirement system: the rest is asked about and
    // excluded (md-public-safety-retirement's $30,000, at 71).
    const safety = golden("md-public-safety-retirement", { p1: { mdPensionPlan: "all" } });
    safety.people = safety.people.map((each) => ({ ...each, birthDate: "1955-08-08" }));
    expect(lineOf(safety, "MD502SU.v")).toBe("16000");
    expect(lineOf(safety, "MDR.ownPensionBase")).toBe("14000");
    expect(asked(safety)).toContain("mdPensionPlan");
    expect(lineOf(safety, "MD502.10a")).toBe("14000");
    // None takes only line 10a away: code v is still subtracted.
    const unqualified = golden("md-public-safety-retirement", { p1: { mdPensionPlan: "none" } });
    unqualified.people = safety.people;
    expect(lineOf(unqualified, "MD502SU.v")).toBe("16000");
    expect(lineOf(unqualified, "MD502.10a")).toBe("0");
    // Unanswered, the exclusion waits for the answer: neither 0 nor the whole pension.
    const unanswered = golden("md-pension-exclusion");
    unanswered.answers = { ...unanswered.answers, p1: Object.fromEntries(Object.entries(unanswered.answers.p1 ?? {}).filter(([id]) => id !== "mdPensionPlan")) };
    expect(lineOf(unanswered, "MD502.10a")).toBeNull();
    expect(new Evaluation(rules, unanswered).result().people.find((each) => each.personId === "p1")!.missing.map((each) => each.question)).toContain("mdPensionPlan");
    // On a joint return, the spouse's own pension asks the spouse, whose "some" refuses the return.
    const joint = (answer: string): EngineInput => {
      const input = golden("md-joint-two-children-and-a-teen", { p2: { hasPension: true, mdTotallyDisabled: false, mdPensionPlan: answer } });
      input.people = input.people.map((each) => (each.id === "p2" ? { ...each, birthDate: "1958-02-02" } : each));
      input.slips.push({ id: "p2-r-0", person: "p2", type: "R", issuer: "State Retirement Agency", boxes: { "1": "12000", "2A": "12000", "7A": "7" } });
      return input;
    };
    expect(asked(joint("all"), "p2")).toContain("mdPensionPlan");
    expect(asked(joint("all"))).not.toContain("mdPensionPlan");
    expect(lineOf(joint("all"), "MD502.10a")).toBe("12000");
    expect(lineOf(joint("none"), "MD502.10a")).toBe("0");
    expect(unhandled(joint("some"))).toEqual([R_MD8]);
    // Both spouses with a pension, answering differently: each one's column follows their own answer.
    const both = (mine: string, theirs: string): EngineInput => {
      const input = joint(theirs);
      input.answers = { ...input.answers, p1: { ...input.answers.p1, hasPension: true, mdTotallyDisabled: false, mdPensionPlan: mine } };
      input.people = input.people.map((each) => (each.id === "p1" ? { ...each, birthDate: "1957-03-03" } : each));
      input.slips.push({ id: "p1-r-0", person: "p1", type: "R", issuer: "Example Teachers' Pension Plan", boxes: { "1": "10000", "2A": "10000", "7A": "7" } });
      return input;
    };
    expect(asked(both("all", "none"))).toContain("mdPensionPlan");
    expect(lineOf(both("all", "none"), "MD502.10a")).toBe("10000");
    expect(lineOf(both("none", "all"), "MD502.10a")).toBe("12000");
    expect(lineOf(both("all", "all"), "MD502.10a")).toBe("22000");
    expect(unhandled(both("some", "all"))).toEqual([R_MD8]);
  });

  it("counts a birthday on January 1 as the day before, for Maryland's 65 and 55 tests at the end of the year, but not the earned income credit's under 65", () => {
    // Taxi Lead on SUG-13422, under Chengjun Yuan's convention (SUG-9324): someone born January 1, 1962 is 65 on December
    // 31, 2026 (line B, line 24, line 10a and the filing level), and someone born January 1, 1972 is 55 (codes u and v).
    const born = (name: string, birthDate: string, answers: Answers = {}): EngineInput => {
      const input = golden(name, { p1: answers });
      input.people = input.people.map((each) => ({ ...each, birthDate }));
      return input;
    };
    const turning65 = born("md-pension-exclusion", "1962-01-01", { mdTotallyDisabled: false });
    const still64 = born("md-pension-exclusion", "1962-01-02", { mdTotallyDisabled: false });
    expect(lineOf(turning65, "MD502.exB")).toBe("1");
    expect(lineOf(still64, "MD502.exB")).toBe("0");
    expect(lineOf(turning65, "MD502.24")).toBe("1000");
    expect(lineOf(still64, "MD502.24")).toBe("0");
    expect(lineOf(turning65, "MD502.10a")).toBe("18000");
    expect(lineOf(still64, "MD502.10a")).toBe("0");
    expect(lineOf(turning65, "MDR.filingLevel")).toBe("18150");
    expect(lineOf(still64, "MDR.filingLevel")).toBe("16100");
    // The earned income credit's under 65 is its own exception, by the birthday: still under 65 at the end of 2026.
    expect(lineOf(turning65, "MDR.under65")).toBe("1");
    // md-military-retirement's $30,000 of military retirement, and md-public-safety-retirement's $30,000 of public safety's.
    expect(lineOf(born("md-military-retirement", "1972-01-01"), "MD502SU.u")).toBe("20000");
    expect(lineOf(born("md-military-retirement", "1972-01-02"), "MD502SU.u")).toBe("12500");
    expect(lineOf(born("md-public-safety-retirement", "1972-01-01"), "MD502SU.v")).toBe("16000");
    expect(lineOf(born("md-public-safety-retirement", "1972-01-02"), "MD502SU.v")).toBe("0");
  });

  it("refuses a joint return of spouses in two Maryland counties or taxing areas (R-MD4), once, and stops the printing", () => {
    const input = golden("md-joint-two-subdivisions-refused");
    expect(unhandled(input)).toEqual([R_MD4]);
    expect(blockers(input).p1).toContain(R_MD4);
    for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
    // Answered No, the same couple's return is worked out.
    expect(unhandled(golden("md-joint-two-subdivisions-refused", { p1: { mdJointDifferentArea: false } }))).toEqual([]);
  });

  it("refuses an excluded capital gain over $350,000 of federal AGI (R-MD5), the spouse's on a joint return too", () => {
    const input = golden("md-capital-gain-excluded-refused");
    expect(unhandled(input)).toEqual([R_MD5]);
    expect(blockers(input).p1).toContain(R_MD5);
    for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
    // At $350,000 the question isn't asked, and a Yes refuses nothing.
    expect(unhandled(golden("md-capital-gains-350000", { p1: { mdCapitalGainExcluded: true } }))).toEqual([]);
  });

  it("refuses a separate return whose spouse had no income (R-MD6), and asks nothing else of the spouse", () => {
    const input = golden("md-married-filing-separately-howard", { p1: { mdSpouseNoIncome: true } });
    expect(unhandled(input)).toEqual([R_MD6]);
    expect(unhandled(input, "p2")).toEqual([]);
    expect(blockers(input).p1).toContain(R_MD6);
    for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
    // Each spouse's separate Form 502 has its own county and exemption: Howard for both, $800 and $3,200.
    expect(lineOf(golden("md-married-filing-separately-howard"), "MD502.19", "p2")).toBe("3200");
    expect(lineOf(golden("md-married-filing-separately-howard"), "MD502.19")).toBe("800");
  });

  it("refuses what every state's return refuses, in Maryland's words", () => {
    const partYear = golden("md-single-baltimore-city", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Maryland all of 2026: you file Form 502 as a part-year resident (Instruction 26) or Form 505, which Taxi doesn't prepare"]);
    for (const line of SHOWN) expect(lineOf(partYear, line), line).toBeNull();
    expect(asked(partYear).filter((id) => id.startsWith("md"))).toEqual([]);
    const otherState = golden("md-single-baltimore-city");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "DE" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (Form 502CR, Part A) on your Maryland return, or what Maryland's reciprocity agreements with other states change",
    );
    const twoStates = golden("md-itemized-joint");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "VA" } : each));
    expect(unhandled(twoStates).length).toBeGreaterThan(0);
    expect(lineOf(twoStates, "MD502.20")).toBeNull();
  });

  it("takes a resident's income from Canada from federal AGI, with no Maryland credit for Canada's tax", () => {
    const card = (amounts: Answers): Answers => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
    });
    const base = golden("md-single-baltimore-city");
    const canada = golden("md-single-baltimore-city", { p1: card({ canadianInterest: "1000", canadianDividends: "500", canadianInvestmentTax: "75" }) });
    expect(unhandled(canada)).toEqual([]);
    expect(Number(lineOf(canada, "MD502.1")) - Number(lineOf(base, "MD502.1"))).toBe(1500);
    const own = golden("md-single-baltimore-city", { p1: card({ canadianWages: "6000" }) });
    expect(unhandled(own)).toEqual([]);
    expect(Number(lineOf(own, "MD502.1")) - Number(lineOf(base, "MD502.1"))).toBe(6000);
  });

  it("names Form 502 and the forms the return needs by the Comptroller of Maryland while they aren't out, and draws nothing", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Comptroller of Maryland");
    expect(agency(golden("md-single-baltimore-city"))).toEqual({ agency: "Comptroller of Maryland", forms: ["Form 502, Maryland Resident Income Tax Return"] });
    expect(agency(golden("md-care-one-child"))!.forms).toEqual([
      "Form 502, Maryland Resident Income Tax Return",
      "Form 502B, Dependents' Information",
      "Form 502CR, Income Tax Credits for Individuals",
    ]);
    expect(agency(golden("md-separate-eic-ctc"))!.forms).toContain("Form 502CR, Income Tax Credits for Individuals");
    expect(agency(golden("md-additions-subtractions"))!.forms).toContain("Form 502SU, Subtractions from Income");
    expect(agency(golden("md-capital-gains-surtax"))!.forms).toContain("Form 502CG, Capital Gain Income");
    expect(agency(golden("md-pension-exclusion"))!.forms).toContain("Form 502R, Retirement Income");
    expect(agency(golden("md-capital-gains-350000"))!.forms).not.toContain("Form 502CG, Capital Gain Income");
    // The spouse of a joint return has none of their own; no Maryland form is drawn.
    expect(agency(golden("md-itemized-joint"), "p2")).toBeUndefined();
    expect([...rules.forms.keys()].filter((id) => /^MD/.test(id))).toEqual([]);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, where and when to mail it, and the interest note at $500 due", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(maryland, stateJoint(maryland, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("md-single-baltimore-city"))[0]).toBe(maryland.toDo.alone);
    expect(toDo(golden("md-itemized-joint"))[0]).toBe(maryland.toDo.joint);
    for (const text of [maryland.toDo.alone, maryland.toDo.joint, maryland.mail, maryland.finish, maryland.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(maryland.toDo.alone).toContain("4-digit political subdivision code");
    expect(maryland.toDo.joint).toContain("sign Form 502 (both of you)");
    expect(maryland.mail).toContain("April 15, 2027");
    expect(maryland.mail).toContain("PO Box 8888, Annapolis, MD 21401-8888");
    expect(maryland.mail).toContain("110 Carroll Street, Annapolis, MD 21411-0001");
    // $664 due: the interest note; $298 due: none.
    const note = "You may owe interest for underpaying Maryland estimated tax: see Form 502UP.";
    expect(toDo(golden("md-high-earner-anne-arundel-treasury"))).toContain(note);
    expect(toDo(golden("md-self-employed-frederick"))).not.toContain(note);
  });
});
