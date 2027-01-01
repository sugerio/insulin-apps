import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// North Dakota's 2026 resident return (rules/us/2026/states/nd/, SUG-12326, from SUG-11027's figures, revision 3): what
// its golden cases don't show. Each of North Dakota's own refusals (R-ND1 to R-ND4) stops the printing, the person's and,
// on a joint return, the spouse's, and so do the shared three and a Canadian employer's wages; the two interim refusals
// of the marriage penalty credit hold at their edges; the filing requirement is the federal one, at Chart A's threshold;
// a separate return asks nothing of the spouse; the tax table and the $5.00 rule hold at their edges; its questions are
// asked only where they change the return; Form ND-1 is named by the North Dakota Office of State Tax Commissioner while
// it isn't out; and its notes, the provisional Tax Table's among them, are said where they apply.

const rules = rulesFor("us", 2026)!;
const northDakota = rules.states.find((state) => state.code === "ND")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case with each Form W-2's box 1 (and its state wages) of one person set to an amount. */
function wages(name: string, personId: string, amount: string): EngineInput {
  const input = golden(name);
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

/** Form ND-1's lines a refused return doesn't show: every one of them (Figures §8). */
const SHOWN = ["ND1.1a", "ND1.1b", "ND1.5", "NDCG.3", "ND1.9", "ND1.11", "ND1.12", "ND1.14", "ND1.17", "ND1.18", "ND1.20", "NDMP.1", "NDMP.12", "NDMP.statute", "ND1.22", "ND1.26", "ND1.27", "ND1.28", "ND1.32", "ND1.36", "ND.required"];

const R_ND3 =
  "North Dakota hasn't published its 2026 maximum marriage penalty credit yet (Form ND-1, line 22, in the Office of State Tax Commissioner's 2026 instructions), so Taxi doesn't prepare a joint North Dakota return whose marriage penalty credit before that maximum is over $312, 2025's maximum, until it does";
const R_ND4 =
  "Taxi doesn't prepare a joint North Dakota return yet when military pay or military or peace officer retirement benefits are subtracted (Form ND-1, lines 9, 11 and 14), or wages are excluded on Form 2555, and a marriage penalty credit (line 22) may arise: the 2025 instructions' worksheet counts that income and the law (N.D.C.C. 57-38-01.28) leaves it out, and the 2026 instructions aren't published yet";

describe("North Dakota's 2026 return (Form ND-1)", () => {
  it("is prepared beside the federal return for a North Dakota resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("nd-single-tax-table"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["North Dakota", "121", "0"],
    ]);
    expect(evaluation.line("p1", "ND.net").value?.toString()).toBe("121");
    // Living in Florida: no North Dakota return, and no North Dakota question asked.
    const florida = golden("nd-single-tax-table");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("nd"))).toEqual([]);
  });

  it("puts a joint Form ND-1 on the return of the person preparing, with both spouses' amounts, and none on the spouse's", () => {
    const evaluation = new Evaluation(rules, golden("nd-marriage-penalty-credit"));
    // Both spouses' North Dakota tax withheld: $30 and $10.
    expect(evaluation.line("p1", "ND1.26").value?.toString()).toBe("40");
    expect(evaluation.line("p2", "ND.return").value?.toString()).toBe("0");
    for (const id of ["ND1.1b", "ND1.18", "ND1.26", "ND1.32"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("North Dakota");
  });

  it("takes the Tax Table's tax at each row's middle below $100,000, and the rate schedule from $100,000", () => {
    // $99,999 is in the row $99,950 to $100,000, taxed at $99,975: 1.95% of $50,400 = $982.80, so $983; $100,000 takes the
    // schedule, 1.95% of $50,425 = $983.29, so $983 too (Figures §5).
    expect(lineOf(golden("nd-single-table-99999"), "ND1.18")).toBe("99999");
    expect(lineOf(golden("nd-single-table-99999"), "ND.taxBase")).toBe("99975");
    expect(lineOf(golden("nd-single-table-99999"), "ND1.20")).toBe("983");
    expect(lineOf(golden("nd-single-schedule-100000"), "ND1.18")).toBe("100000");
    expect(lineOf(golden("nd-single-schedule-100000"), "ND.taxBase")).toBe("100000");
    expect(lineOf(golden("nd-single-schedule-100000"), "ND1.20")).toBe("983");
    // $49,600 is in the row $49,600 to $49,650, taxed at $49,625: 1.95% of $50 = $0.975, so $1; $49,575 is the top of the
    // 0% band, but its row's middle, $49,575 too ($49,550 + $25), pays nothing.
    expect(lineOf(golden("nd-single-first-dollar"), "ND1.20")).toBe("1");
    expect(lineOf(golden("nd-single-0-percent-top"), "ND1.20")).toBe("0");
  });

  it("works each schedule tax to the cent, then rounds it to the dollar, at the 2.5% rate too", () => {
    // $260,020 single: $3,916.09 plus 2.5% of $9,620 = $4,156.59, so $4,157 (nd-single-2-5-percent).
    expect(lineOf(golden("nd-single-2-5-percent"), "ND1.20")).toBe("4157");
    // A qualifying surviving spouse takes the joint schedule, and no marriage penalty credit: $92,800 is in the row
    // $92,800 to $92,850, 1.95% of $10,025 = $195.49, so $195.
    const survivor = golden("nd-qualifying-surviving-spouse");
    expect(lineOf(survivor, "ND1.20")).toBe("195");
    expect(lineOf(survivor, "NDMP.1")).toBe("0");
    expect(lineOf(survivor, "ND1.22")).toBe("0");
  });

  it("starts from federal taxable income before its floor at 0, rounded once, and taxes none of a negative one", () => {
    expect(lineOf(golden("nd-negative-fti"), "ND1.1b")).toBe("-6980");
    expect(lineOf(golden("nd-negative-fti"), "F1040.15")).toBe("0");
    expect(lineOf(golden("nd-negative-fti"), "ND1.18")).toBe("0");
    // Federal taxable income of $95,791.58 is $95,792 on line 1b, not lines 11a and 14 rounded apart ($95,791).
    expect(lineOf(golden("nd-marriage-penalty-self-employed"), "ND1.1b")).toBe("95792");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and interest only: no pension. Interest (Form 1099-INT, box 1) asks for line 5's U.S. obligation income.
    const single = asked(golden("nd-single-tax-table"));
    expect(single).toEqual(expect.arrayContaining(["ndUsFundDividends", "ndMilitaryPay", "ndCollegeSave", "ndPayments", "ndOtherAdjustments", "ndOtherCredits"]));
    for (const id of ["ndPeaceOfficerRetirement", "ndMilitaryRetirement"]) expect(single, id).not.toContain(id);
    // Ordinary dividends ask for it too; a taxable pension asks for peace officer and military retirement; social security
    // and IRA distributions alone ask none of them.
    expect(asked(golden("nd-capital-gain-distributions"))).toContain("ndUsFundDividends");
    expect(asked(golden("nd-retirees-joint"))).not.toContain("ndUsFundDividends");
    expect(asked(golden("nd-peace-officer-retirement", { p1: { ndPeaceOfficerRetirement: "0" } }))).toEqual(expect.arrayContaining(["ndPeaceOfficerRetirement", "ndMilitaryRetirement"]));
    // A peace officer's pension that takes all of the taxable pensions leaves nothing for line 14: it isn't asked.
    expect(asked(golden("nd-peace-officer-retirement"))).toContain("ndPeaceOfficerRetirement");
    expect(asked(golden("nd-peace-officer-retirement"))).not.toContain("ndMilitaryRetirement");
    expect(asked(golden("nd-retirees-joint"), "p2")).not.toContain("ndMilitaryRetirement");
    // No W-2, no military pay.
    expect(asked(golden("nd-freelancer-single"))).not.toContain("ndMilitaryPay");
    // On a joint return, each spouse answers their own.
    for (const id of ["ndMilitaryPay", "ndCollegeSave", "ndPayments", "ndOtherAdjustments", "ndOtherCredits"]) expect(asked(golden("nd-marriage-penalty-credit"), "p2"), id).toContain(id);
  });

  it("subtracts peace officer retirement first, then military retirement, from the person's taxable pensions, and military pay up to the W-2 wages", () => {
    // A $45,000 pension: $50,000 claimed as a peace officer's is $45,000, and nothing is left for line 14.
    const both = golden("nd-peace-officer-retirement", { p1: { ndPeaceOfficerRetirement: "50000", ndMilitaryRetirement: "10000" } });
    expect(lineOf(both, "ND1.9")).toBe("45000");
    expect(lineOf(both, "ND1.14")).toBe("0");
    const split = golden("nd-peace-officer-retirement", { p1: { ndPeaceOfficerRetirement: "30000", ndMilitaryRetirement: "20000" } });
    expect(lineOf(split, "ND1.9")).toBe("30000");
    expect(lineOf(split, "ND1.14")).toBe("15000");
    // $90,000 of wages: $95,000 of military pay is $90,000.
    expect(lineOf(golden("nd-military-pay", { p1: { ndMilitaryPay: "95000" } }), "ND1.11")).toBe("90000");
  });

  it("rounds lines 9, 11 and 14 of a joint return once, from both spouses' amounts", () => {
    // Each spouse's $10,000.50 of Guard pay is $20,001.00 together, so $20,001, not $10,001 + $10,001.
    expect(lineOf(golden("nd-military-pay-joint-no-credit", { p1: { ndMilitaryPay: "10000.50" }, p2: { ndMilitaryPay: "10000.50" } }), "ND1.11")).toBe("20001");
    // A $5,000 pension added for the spouse beside the person's $30,000, each with $1,000.50 of a peace officer's and $1,000.50
    // of military retirement: $2,001 on each line, not $1,001 + $1,001.
    const retirees = golden("nd-retirees-joint", {
      p1: { ndPeaceOfficerRetirement: "1000.50", ndMilitaryRetirement: "1000.50" },
      p2: { hasPension: true, ndPeaceOfficerRetirement: "1000.50", ndMilitaryRetirement: "1000.50" },
    });
    retirees.slips = [...retirees.slips, { id: "p2-r-9", person: "p2", type: "R", issuer: "State Pension Plan", boxes: { "1": "5000", "2A": "5000", "7A": "7" } }];
    expect(lineOf(retirees, "ND1.9")).toBe("2001");
    expect(lineOf(retirees, "ND1.14")).toBe("2001");
  });

  it("rounds line 5 once, Treasury interest with a fund's U.S. obligation dividends, which are at most the ordinary dividends", () => {
    // $100.49 in box 3 and $100.49 of a fund's dividends are $200.98, so $201, not $100 + $100.
    const both = golden("nd-capital-gain-distributions", { p1: { hasInterest: true, ndUsFundDividends: "100.49" } });
    both.slips = [...both.slips, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "1": "100.49", "3": "100.49" } }];
    expect(lineOf(both, "ND1.5")).toBe("201");
    // $5,000 claimed of $4,000 of ordinary dividends (Form 1099-DIV, box 1a) is $4,000.
    expect(lineOf(golden("nd-capital-gain-distributions", { p1: { ndUsFundDividends: "5000" } }), "ND1.5")).toBe("4000");
  });

  it("subtracts on line 5 a federal agency's interest that federal law exempts, in box 1 of a Form 1099-INT, at most the interest and ordinary dividends", () => {
    // $2,000 of Federal Home Loan Bank bond interest beside $120 of bank interest (SUG-12980, M1): line 5 is $2,000, taxable
    // income $69,020, the provisional table's tax $379 (row $69,000 to $69,050), and $121 refunded of $500 withheld.
    const agency = golden("nd-single-tax-table", { p1: { ndUsFundDividends: "2000" } });
    agency.slips = [...agency.slips, { id: "p1-int-9", person: "p1", type: "INT", issuer: "Example Securities", boxes: { "1": "2000" } }];
    expect(asked(agency)).toContain("ndUsFundDividends");
    expect(lineOf(agency, "ND1.5")).toBe("2000");
    expect(lineOf(agency, "ND1.18")).toBe("69020");
    expect(lineOf(agency, "ND1.20")).toBe("379");
    expect(lineOf(agency, "ND1.32")).toBe("121");
    // $5,000 claimed of $2,120 of interest and no dividends is $2,120.
    const more = golden("nd-single-tax-table", { p1: { ndUsFundDividends: "5000" } });
    more.slips = agency.slips;
    expect(lineOf(more, "ND1.5")).toBe("2120");
  });

  it("caps College SAVE contributions at $5,000, and $10,000 on a joint return of both spouses' together", () => {
    expect(lineOf(golden("nd-college-save-single", { p1: { ndCollegeSave: "5001" } }), "ND1.12")).toBe("5000");
    expect(lineOf(golden("nd-college-save-joint", { p1: { ndCollegeSave: "6000" }, p2: { ndCollegeSave: "3000" } }), "ND1.12")).toBe("9000");
    expect(lineOf(golden("nd-college-save-joint", { p1: { ndCollegeSave: "6000" }, p2: { ndCollegeSave: "6000" } }), "ND1.12")).toBe("10000");
  });

  // Figures §8, R-ND1 and R-ND2: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, string, string][] = [
    ["R-ND1", "ndOtherAdjustments", "North Dakota's other additions and subtractions (Schedule ND-1SA"],
    ["R-ND2", "ndOtherCredits", "North Dakota's other credits (Schedule ND-1TC"],
  ];
  for (const [id, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const before = golden("nd-marriage-penalty-credit");
        expect(unhandled(before)).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = golden("nd-marriage-penalty-credit", { [who]: { [question]: true } });
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  // Figures §6.2 (Taxi Lead, 2026-12-29): a credit before the maximum (worksheet line 12) of $312 or less is the credit; over
  // it the return is refused until the 2026 maximum is published.
  it("computes a marriage penalty credit before the maximum of $312, and refuses one of $313 (R-ND3), once, stopping the printing", () => {
    const at312 = golden("nd-marriage-penalty-credit-312");
    expect(lineOf(at312, "NDMP.12")).toBe("312");
    expect(lineOf(at312, "ND1.22")).toBe("312");
    expect(unhandled(at312)).toEqual([]);
    const at313 = golden("nd-marriage-penalty-credit-313-refused");
    expect(lineOf(at313, "NDW.mp12")).toBe("313");
    expect(unhandled(at313)).toEqual([R_ND3]);
    expect(blockers(at313).p1).toContain(R_ND3);
    for (const line of SHOWN) expect(lineOf(at313, line), line).toBeNull();
  });

  // Figures §6.3 (Taxi Lead, 2026-12-29): a joint return with an amount on line 9, 11 or 14 is refused where a credit arises
  // by either reading, the worksheet's line 12 or the statute's.
  it("refuses the marriage penalty credit with military pay where a credit arises by either reading (R-ND4), and computes the return without one", () => {
    // $20,000 of Guard pay, and the spouse's $12,000 under $16,100: no credit by either reading, so computed.
    const noCredit = golden("nd-military-pay-joint-no-credit");
    expect(lineOf(noCredit, "ND1.11")).toBe("20000");
    expect(lineOf(noCredit, "NDW.mp12")).toBe("0");
    expect(lineOf(noCredit, "NDW.statute")).toBe("0");
    expect(unhandled(noCredit)).toEqual([]);
    expect(lineOf(noCredit, "ND1.25")).toBe("527");
    // Two reservists: no credit by the worksheet, $320 by the statute.
    const statute = golden("nd-marriage-penalty-both-military-refused");
    expect(lineOf(statute, "NDW.mp12")).toBe("0");
    expect(lineOf(statute, "NDW.statute")).toBe("320");
    expect(unhandled(statute)).toEqual([R_ND4]);
    expect(blockers(statute).p1).toContain(R_ND4);
    for (const line of SHOWN) expect(lineOf(statute, line), line).toBeNull();
    // $320 by the worksheet and $170 by the statute: both refusals, in the scope line's order.
    expect(unhandled(golden("nd-marriage-penalty-military-pay"))).toEqual([R_ND3, R_ND4]);
    // The same return without the military pay has the worksheet's $320 alone: R-ND3 only.
    expect(unhandled(golden("nd-marriage-penalty-military-pay", { p2: { ndMilitaryPay: "0" } }))).toEqual([R_ND3]);
  });

  it("asks none of its own questions where a shared refusal stops the return: a part-year resident, a couple in two states, another state's W-2", () => {
    const own = (ids: string[]) => ids.filter((id) => id.startsWith("nd"));
    // With a W-2 and a taxable pension, a full-year resident is asked about them; a part-year resident about nothing of North Dakota's.
    const full = golden("nd-peace-officer-retirement", { p1: { ndPeaceOfficerRetirement: "0" } });
    expect(own(asked(full))).toEqual(expect.arrayContaining(["ndPeaceOfficerRetirement", "ndMilitaryRetirement", "ndOtherAdjustments"]));
    const partYear = golden("nd-peace-officer-retirement", { p1: { ndPeaceOfficerRetirement: "0", livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in North Dakota all of 2026: you file Form ND-1 with Schedule ND-1NR, which Taxi doesn't prepare"]);
    expect(own(asked(partYear))).toEqual([]);
    // Until the person says whether they lived in North Dakota all year, nothing of North Dakota's is asked either.
    const unanswered = golden("nd-capital-gain-distributions");
    delete unanswered.answers.p1!.livedInStateAllYear;
    expect(asked(unanswered)).toContain("livedInStateAllYear");
    expect(own(asked(unanswered))).toEqual([]);
    // A joint couple, the spouse in Minnesota on December 31: neither is asked.
    const twoStates = golden("nd-marriage-penalty-credit");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "MN" } : each));
    expect(own(asked(twoStates, "p1"))).toEqual([]);
    expect(own(asked(twoStates, "p2"))).toEqual([]);
    // A W-2 for South Dakota (ST.scopeOtherState).
    const otherState = golden("nd-single-tax-table");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "SD" } } : slip));
    expect(unhandled(otherState)).toHaveLength(1);
    expect(own(asked(otherState))).toEqual([]);
  });

  it("says a shared refusal of a joint return once, on the return of the person preparing it", () => {
    // Either spouse a part-year resident: the reason is the person preparing's (Figures §8), and the spouse's return has none.
    for (const who of ["p1", "p2"]) {
      const partYear = golden("nd-marriage-penalty-credit", { [who]: { livedInStateAllYear: false } });
      expect(unhandled(partYear, "p2"), who).toEqual([]);
      expect(unhandled(partYear), who).toHaveLength(1);
      expect(blockers(partYear).p1!.filter((text) => text.includes("live in North Dakota all of 2026")), who).toHaveLength(1);
    }
  });

  it("counts each spouse's part of the taxable dependent care benefits (Form 1040, line 1e) in the credit's qualified income, as the filer's return shares them", () => {
    const care = (box10: Record<string, string>) => {
      const input = golden("nd-marriage-penalty-credit", { p1: { careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false }, p2: { careStudentMonths: "0", careDisabledMonths: "0", careBenefitsOverPlanOrInWages: false } });
      input.slips = input.slips.map((slip) => (slip.type === "W2" && box10[slip.person] ? { ...slip, boxes: { ...slip.boxes, "10": box10[slip.person]! } } : slip));
      return input;
    };
    // $2,000 of benefits on the spouse's W-2 and no dependant: all taxable (line 1e), all the spouse's: $56,000 + $2,000.
    const spouse = care({ p2: "2000" });
    expect(unhandled(spouse)).toEqual([]);
    expect(lineOf(spouse, "NDW.mp3a")).toBe("60000");
    expect(lineOf(spouse, "NDW.mp3b")).toBe("58000");
    // The statute counts them too: with nothing on lines 9, 11 and 14 its credit is the worksheet's.
    expect(lineOf(spouse, "NDW.statute")).toBe(lineOf(spouse, "NDW.mp12"));
    // The same benefits on the person's own W-2: theirs.
    const own = care({ p1: "2000" });
    expect(lineOf(own, "NDW.mp3a")).toBe("62000");
    expect(lineOf(own, "NDW.mp3b")).toBe("56000");
    // Unequal box 10, $500 and $1,500.50: shared by box 10, each part rounded once with the rest of its spouse's income.
    const both = care({ p1: "500", p2: "1500.50" });
    expect(lineOf(both, "NDW.mp3a")).toBe("60500");
    expect(lineOf(both, "NDW.mp3b")).toBe("57501");
  });

  it("refuses the marriage penalty credit with wages excluded on Form 2555 where only the worksheet, which counts them, gives a credit (R-ND4)", () => {
    // The spouse's $15,000 W-2 and $41,000 of a Canadian employer's wages excluded on Form 2555, the person's $101,000 W-2:
    // the worksheet's line 3 counts $56,000 for the spouse and gives a $20 credit; the statute's counts $15,000, under
    // $16,100, and gives none. Neither reading is chosen: refused.
    const input = wages("nd-marriage-penalty-credit", "p1", "101000");
    input.slips = input.slips.map((slip) => (slip.type === "W2" && slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "1": "15000", "5": "15000", "16": "15000" } } : slip));
    input.answers.p2 = {
      ...input.answers.p2, livedAbroadPartYear: true, usGovernmentPay: false, hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false,
      hasCanadianFunds: false, hasOtherForeignIncome: false, canadianWages: "41000", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0",
      canadianQualifiedDividends: "0", canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false,
      claimForeignExclusion: true, foreignBonaFide: true,
    };
    expect(lineOf(input, "F2555.42", "p2")).toBe("41000");
    expect(lineOf(input, "NDW.mp3b")).toBe("56000");
    expect(lineOf(input, "NDW.mp12")).toBe("20");
    expect(lineOf(input, "NDW.statute")).toBe("0");
    expect(unhandled(input)).toContain(R_ND4);
    for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
  });

  it("refuses the marriage penalty credit with wages excluded on Form 2555 where only the statute, which leaves them out, gives a credit (R-ND4)", () => {
    // Both spouses exclude wages: the person $70,000 of W-2 wages and $30,000 excluded, the spouse $60,000 and $50,000.
    // Taxable income $97,800. The worksheet's line 3 counts $100,000 and $110,000, line 6 $83,900: no credit. The
    // statute's counts $70,000 and $60,000, line 6 $43,900: $293 less $84, a $209 credit. Neither reading is chosen: refused.
    const abroad = (excluded: string): Answers => ({
      livedAbroadPartYear: true, usGovernmentPay: false, hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false,
      hasCanadianFunds: false, hasOtherForeignIncome: false, canadianWages: excluded, canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0",
      canadianQualifiedDividends: "0", canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false,
      claimForeignExclusion: true, foreignBonaFide: true,
    });
    const input = golden("nd-marriage-penalty-credit", { p1: abroad("30000"), p2: abroad("50000") });
    const w2 = { p1: "70000", p2: "60000" } as Record<string, string>;
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": w2[slip.person]!, "5": w2[slip.person]!, "16": w2[slip.person]! } } : slip));
    expect(lineOf(input, "F2555.42", "p1")).toBe("30000");
    expect(lineOf(input, "F2555.42", "p2")).toBe("50000");
    expect(lineOf(input, "NDW.mp1")).toBe("97800");
    expect(lineOf(input, "NDW.mp3a")).toBe("100000");
    expect(lineOf(input, "NDW.mp3b")).toBe("110000");
    expect(lineOf(input, "NDW.mp12")).toBe("0");
    expect(lineOf(input, "NDW.statute")).toBe("209");
    expect(unhandled(input)).toContain(R_ND4);
    for (const line of SHOWN) expect(lineOf(input, line), line).toBeNull();
  });

  it("refuses what every state's return refuses, in North Dakota's words", () => {
    const partYear = golden("nd-single-tax-table", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in North Dakota all of 2026: you file Form ND-1 with Schedule ND-1NR, which Taxi doesn't prepare"]);
    for (const line of SHOWN) expect(lineOf(partYear, line), line).toBeNull();
    const otherState = golden("nd-single-tax-table");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "SD" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (Schedule ND-1CR) on your North Dakota return, or what North Dakota's reciprocity agreements with other states change",
    );
    const twoStates = golden("nd-marriage-penalty-credit");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "MN" } : each));
    expect(unhandled(twoStates).length).toBeGreaterThan(0);
    expect(lineOf(twoStates, "ND1.18")).toBeNull();
  });

  it("takes income from Canada of someone in North Dakota all year (SUG-11455): wages, interest and dividends from the federal return, and no credit for Canada's tax", () => {
    const card = (amounts: Answers): Answers => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
    });
    const base = golden("nd-single-tax-table");
    expect(asked(base)).toContain("hasForeignIncomeOrFunds");
    // Interest and dividends paid in Canada are on Form 1040, lines 2b and 3b, so in federal taxable income (line 1b); the
    // qualified dividends are 40% subtracted on line 13. North Dakota's credit (Schedule ND-1CR, 57-38-30.3) is for income tax
    // paid to another state, not to a foreign country (the Office's page "Credit for Income Tax Paid to Another State & Its
    // Local Jurisdictions"), so Canada's 15% on the dividends refuses nothing: the federal return credits it on Form 1116.
    const investments = golden("nd-single-tax-table", { p1: card({ canadianInterest: "1000", canadianDividends: "500", canadianQualifiedDividends: "500", canadianInvestmentTax: "75" }) });
    expect(unhandled(investments)).toEqual([]);
    expect(Number(lineOf(investments, "ND1.1b")) - Number(lineOf(base, "ND1.1b"))).toBe(1500);
    expect(Number(lineOf(investments, "ND1.13")) - Number(lineOf(base, "ND1.13"))).toBe(200);
    // A Canadian employer's wages, which no W-2 shows, are on Form 1040 line 1a, so in federal taxable income (line 1b): no
    // North Dakota line reads a W-2's box 16, and nothing refuses them (SUG-12980, L1). The person's, and the spouse's on a
    // joint return, where they are the spouse's qualified income for the marriage penalty credit too.
    const own = golden("nd-single-tax-table", { p1: card({ canadianWages: "6000" }) });
    expect(unhandled(own)).toEqual([]);
    expect(Number(lineOf(own, "ND1.1b")) - Number(lineOf(base, "ND1.1b"))).toBe(6000);
    const spouse = golden("nd-marriage-penalty-credit", { p2: card({ canadianWages: "6000" }) });
    expect(unhandled(spouse)).toEqual([]);
    expect(Number(lineOf(spouse, "NDW.mp3b")) - Number(lineOf(golden("nd-marriage-penalty-credit"), "NDW.mp3b"))).toBe(6000);
    // Wages from a Canadian employer as the only wages: no W-2 at all, and so no military pay asked.
    const only = golden("nd-single-tax-table", { p1: { ...card({ canadianWages: "85000" }), hasWages: false } });
    only.slips = only.slips.filter((slip) => slip.type !== "W2");
    expect(unhandled(only)).toEqual([]);
    expect(lineOf(only, "ND1.18")).not.toBeNull();
    expect(asked(only)).not.toContain("ndMilitaryPay");
    // Military pay is at most the W-2 wages, never a Canadian employer's: $95,000 claimed of $90,000 on a W-2, beside $6,000
    // from Canada, is $90,000.
    expect(lineOf(golden("nd-military-pay", { p1: card({ canadianWages: "6000", ndMilitaryPay: "95000" }) }), "ND1.11")).toBe("90000");
  });

  it("asks the filing requirement of the federal return, Chart A's gross income, and says when North Dakota doesn't require the return", () => {
    // Single, under 65: $16,100. Wages of $15,979 and $120 of interest are $16,099 of gross income; $15,980 is $16,100.
    const under = wages("nd-single-wages-interest", "p1", "15979");
    expect(lineOf(under, "F1040.9")).toBe("16099");
    expect(lineOf(under, "ND.filingThreshold")).toBe("16100");
    expect(lineOf(under, "ND.required")).toBe("0");
    expect(lineOf(wages("nd-single-wages-interest", "p1", "15980"), "ND.required")).toBe("1");
    const evaluation = new Evaluation(rules, under);
    expect(notesOf(rules, evaluation, "p1", "finish")).toContain(
      "North Dakota's filing requirement doesn't ask you to file Form ND-1 for 2026: Taxi prepared it all the same. File it to get back North Dakota tax withheld, or a refundable North Dakota credit, on it",
    );
    // 65 or older, single: $2,050 more. Born in 1961, the person is 65 by December 31, 2026.
    const older = { ...wages("nd-single-wages-interest", "p1", "18029"), people: under.people.map((each) => ({ ...each, birthDate: "1961-06-01" })) };
    expect(lineOf(older, "ND.filingThreshold")).toBe("18150");
    expect(lineOf(older, "ND.required")).toBe("0");
    // A loss is gross income of none, but the federal return may be required: Taxi takes it as required (Figures §1).
    expect(lineOf(golden("nd-capital-loss-only"), "ND.required")).toBe("1");
    expect(lineOf(golden("nd-negative-fti"), "ND.required")).toBe("0");
    expect(lineOf(golden("nd-dependent-student"), "ND.required")).toBe("1");
  });

  it("prepares a separate return from the person's own federal return, asking nothing of the spouse", () => {
    const separate = golden("nd-married-filing-separately");
    expect(lineOf(separate, "ND1.18")).toBe("123900");
    expect(lineOf(separate, "ND1.18", "p2")).toBe("35900");
    // The spouse's answers don't reach the person's return: their Yes refuses only their own.
    const spouseRefused = golden("nd-married-filing-separately", { p2: { ndOtherCredits: true } });
    expect(unhandled(spouseRefused)).toEqual([]);
    expect(lineOf(spouseRefused, "ND1.20")).toBe("1609");
    expect(unhandled(spouseRefused, "p2")).toHaveLength(1);
    // A spouse not in Taxi: North Dakota asks the person their own questions only, and nothing of the spouse.
    const alone = golden("nd-separate-spouse-not-in-taxi");
    expect(alone.people).toHaveLength(1);
    expect(asked(alone).filter((id) => id.startsWith("nd")).sort()).toEqual(["ndCollegeSave", "ndMilitaryPay", "ndOtherAdjustments", "ndOtherCredits", "ndPayments"]);
    expect(unhandled(alone)).toEqual([]);
    expect(lineOf(alone, "NDMP.1")).toBe("0");
  });

  it("enters an overpayment or a balance under $5.00 as 0, and says so on the worksheet", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(northDakota, stateJoint(northDakota, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    const refund = "Your North Dakota overpayment is under $5.00, so Form ND-1 refunds nothing (line 29).";
    const balance = "Your North Dakota balance is under $5.00, so Form ND-1 owes nothing (line 33).";
    expect(lineOf(golden("nd-refund-under-5"), "ND1.32")).toBe("0");
    expect(notes(golden("nd-refund-under-5"))).toContain(refund);
    expect(lineOf(golden("nd-refund-5"), "ND1.32")).toBe("5");
    expect(notes(golden("nd-refund-5"))).not.toContain(refund);
    expect(lineOf(golden("nd-owe-under-5"), "ND1.36")).toBe("0");
    expect(notes(golden("nd-owe-under-5"))).toContain(balance);
    expect(lineOf(golden("nd-owe-5"), "ND1.36")).toBe("5");
    expect(notes(golden("nd-owe-5"))).not.toContain(balance);
  });

  it("says the Tax Table is provisional on the worksheet where it sets the tax: under $100,000 with tax, not from $100,000 or with none", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(northDakota, stateJoint(northDakota, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    const provisional = "Form ND-1, line 20: the North Dakota Office of State Tax Commissioner hasn't published its 2026 Tax Table yet, so this figure is Taxi's estimate from the published rates";
    expect(notes(golden("nd-single-tax-table"))).toContain(provisional);
    expect(notes(golden("nd-single-table-99999"))).toContain(provisional);
    expect(notes(golden("nd-single-schedule-100000"))).not.toContain(provisional);
    expect(notes(golden("nd-single-wages-interest"))).not.toContain(provisional);
    // Finish says it, under $100,000, while Form ND-1 isn't out (disclosures).
    expect(northDakota.disclosures).toContain(`If your North Dakota taxable income is under $100,000: ${provisional}`);
    // The peace officer's first-year proof, where line 9 has an amount.
    expect(notes(golden("nd-peace-officer-retirement"))).toContain("attach your POST profile or other proof of your service to Form ND-1");
    expect(notes(golden("nd-single-tax-table"))).not.toContain("POST profile");
  });

  it("names Form ND-1 by the North Dakota Office of State Tax Commissioner while it isn't out, and draws nothing", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "North Dakota Office of State Tax Commissioner");
    expect(agency(golden("nd-single-tax-table"))).toEqual({ agency: "North Dakota Office of State Tax Commissioner", forms: ["Form ND-1, Individual Income Tax Return"] });
    // The spouse of a joint return has none of their own; no North Dakota form is drawn.
    expect(agency(golden("nd-marriage-penalty-credit"), "p2")).toBeUndefined();
    expect([...rules.forms.keys()].filter((id) => /^ND/.test(id))).toEqual([]);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(northDakota, stateJoint(northDakota, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("nd-single-tax-table"))[0]).toBe(northDakota.toDo.alone);
    expect(toDo(golden("nd-marriage-penalty-credit"))[0]).toBe(northDakota.toDo.joint);
    for (const text of [northDakota.toDo.alone, northDakota.toDo.joint, northDakota.mail, northDakota.finish, northDakota.disclosures]) {
      expect(text).not.toMatch(/[{}]/);
    }
    expect(northDakota.toDo.alone).toContain("school district code (Item B) and income source code (Item C)");
    expect(northDakota.toDo.joint).toContain("sign Form ND-1 (both of you)");
    expect(northDakota.mail).toContain("April 15, 2027");
    expect(northDakota.mail).toContain("PO Box 5621, Bismarck, ND 58506-5621");
    expect(northDakota.mail).toContain('Form ND-1PRV and a check or money order payable to "ND State Tax Commissioner"');
    expect(northDakota.mail).toContain("a copy of your federal return, loose");
    expect(northDakota.disclosures).toContain("(lines 31 and 35)");
    expect(northDakota.disclosures).toContain("(line 37, Schedule ND-1UT)");
  });
});
