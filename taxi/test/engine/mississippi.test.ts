import { describe, expect, it } from "vitest";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Mississippi's 2026 Form 80-105 (rules/us/2026/states/ms/, SUG-12281; figures SUG-11017): its two columns on a combined
// return, the filing requirement, what it refuses, each refusal stopping the printing, the answers about a spouse whose
// return isn't here on a separate return, its forms, named as not out yet by the Mississippi Department of Revenue, and
// which questions it asks of whom. The amounts are the golden cases' (us-2026/ms-*, packed in test/golden/us-2026/ms.json);
// these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

/** A golden case's input with one slip's boxes changed. */
function withBoxes(name: string, slipId: string, boxes: Record<string, string>): EngineInput {
  const input = golden(name);
  input.slips = input.slips.map((slip) => (slip.id === slipId ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip));
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line(personId, id).value?.toString() ?? null);
};
const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      return [person.personId, printBlockers(year, person, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

const DOR = "Mississippi Department of Revenue";
const F105 = "Form 80-105, Mississippi Resident Individual Income Tax Return";
const F107 = "Form 80-107, Income/Withholding Tax Schedule";
const F108 = "Form 80-108, Adjustments and Contributions";
const F401 = "Form 80-401, Tax Credit Summary Schedule";
const F106 = "Form 80-106, Individual/Fiduciary Income Tax Voucher";
const notOut = (input: EngineInput, personId = "p1") => formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === DOR)?.forms ?? [];

const R_MS7 =
  "Your spouse didn't live in Mississippi all of 2026: Mississippi then prorates your exemptions on Form 80-205, its non-resident and part-year resident return, which Taxi doesn't prepare";
const R_MS10 =
  "Your spouse files as head of family on their own Mississippi return (Form 80-105, line 4): how your separate return then counts the exemptions (lines 7 to 12 and 15) isn't settled by the Department's instructions, so Taxi doesn't prepare your Mississippi Form 80-105";
const R_MS10_APART =
  "You lived apart from your spouse all of 2026, so they may file as head of family on their own Mississippi return (Form 80-105, line 4), which Taxi doesn't ask: how your separate return then counts the exemptions (lines 7 to 12 and 15) isn't settled by the Department's instructions, so Taxi doesn't prepare your Mississippi Form 80-105";
const R_MS6 =
  "A distribution paid before you met the plan's retirement age, years of service or other requirements, or separation pay, isn't retirement income Mississippi exempts, and Taxi doesn't work out what Mississippi taxes of it (Form 80-105, line 46)";

describe("Mississippi's 2026 Form 80-105", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names its forms by the Department until they are out", () => {
    const evaluation = new Evaluation(rules, golden("ms-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Mississippi", "527", "0"],
    ]);
    expect(blockers(golden("ms-single-wages-interest")).p1).toEqual([]);
    // Form 80-107 always; Form 80-108 with interest or dividends, a Schedule C or itemizing; Form 80-401 with the credit;
    // Form 80-106 with a balance due.
    expect(notOut(golden("ms-dependent-student"))).toEqual([F105, F107]);
    expect(notOut(golden("ms-single-wages-interest"))).toEqual([F105, F107, F108]);
    expect(notOut(golden("ms-itemize-not-federal"))).toEqual([F105, F107, F108]);
    expect(notOut(golden("ms-care-one-child"))).toEqual([F105, F107, F401]);
    expect(notOut(golden("ms-freelancer-single"))).toEqual([F105, F107, F108, F106]);
    // A Florida resident with the same W-2 gets no Form 80-105, and isn't asked Mississippi's questions.
    const florida = golden("ms-single-wages-interest");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^ms[A-Z]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^ms[A-Z]/.test(id))).toEqual([]);
    expect(notOut(florida)).toEqual([]);
  });

  it("shows the combined return on the person preparing's return, Column B only there, and asks the spouse only about their own amounts", () => {
    const input = golden("ms-joint-both-self-employed");
    const [self, spouse] = new Evaluation(rules, input).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("MS105.")).map((each) => each.id)).toEqual([
      "MS105.13A", "MS105.13B", "MS105.16A", "MS105.16B", "MS105.17", "MS105.19", "MS105.23", "MS105.28", "MS105.34", "MS105.37",
    ]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("MS"))).toEqual([]);
    // A return of one person has no Column B among its results.
    const single = new Evaluation(rules, golden("ms-single-wages-interest")).result().people[0]!;
    expect(single.lines.map((each) => each.id).filter((id) => id.startsWith("MS105.") && id.endsWith("B"))).toEqual([]);
    // The use tax is the return's, asked of the person preparing; the estimated payments and the refusals of each.
    expect(asked(input)).toEqual(expect.arrayContaining(["msUseTax", "msEstimatedPayments", "msOtherIncome", "msOtherCredits"]));
    expect(asked(input, "p2")).not.toContain("msUseTax");
    expect(asked(input, "p2")).toEqual(expect.arrayContaining(["msEstimatedPayments", "msOtherIncome", "msMacs"]));
    // Each spouse's business in their own column, less half their own self-employment tax.
    expect(lines(input, ["MS105.39A", "MS105.61A", "MS105.39B", "MS105.61B"])).toEqual(["25000", "1766", "34000", "2402"]);
  });

  it("asks each amount only where its line uses it", () => {
    const of = (name: string, personId = "p1") => asked(golden(name), personId);
    // Exempt interest with interest, a fund's exempt dividends with dividends, Guard pay with W-2 wages.
    expect(of("ms-single-wages-interest")).toContain("msExemptInterest");
    expect(of("ms-dependent-student")).not.toContain("msExemptInterest");
    expect(of("ms-single-wages-interest")).not.toContain("msExemptFundDividends");
    expect(of("ms-combined-swapped-gains", "p2")).toContain("msExemptFundDividends");
    expect(of("ms-single-wages-interest")).toContain("msGuardPay");
    expect(of("ms-freelancer-single")).not.toContain("msGuardPay");
    // The retirement question with a code 2 Form 1099-R, or code 7 or a taxable code G under 59½; not with code 1 alone,
    // at 65, or with a direct rollover that has nothing taxable in box 2a.
    expect(of("ms-not-retirement-income-refused")).toContain("msNotRetirementIncome");
    expect(of("ms-roth-rollover-under-59-refused")).toContain("msNotRetirementIncome");
    expect(of("ms-direct-rollover-under-59")).not.toContain("msNotRetirementIncome");
    // A taxable code G past 59½, as a code 7 there, isn't asked about: a saved Yes refuses nothing.
    const older = golden("ms-roth-rollover-under-59-refused");
    older.people[0] = { ...older.people[0]!, birthDate: "1963-09-09" };
    expect(asked(older)).not.toContain("msNotRetirementIncome");
    expect(unhandled(older)).toEqual([]);
    expect(of("ms-early-distribution")).not.toContain("msNotRetirementIncome");
    expect(of("ms-roth-conversion-63")).not.toContain("msNotRetirementIncome");
    expect(of("ms-retirees-joint")).not.toContain("msNotRetirementIncome");
    // Mississippi's HSA amount only with an HSA (the federal answer, or a W-2 with box 12, code W).
    expect(of("ms-ira-hsa-single")).toContain("msHsaDeduction");
    expect(of("ms-single-wages-interest")).not.toContain("msHsaDeduction");
  });

  it("takes Mississippi's HSA amount only from someone with an HSA, even if an amount was saved", () => {
    expect(line(golden("ms-ira-hsa-single"), "MS105.59A")).toBe("2650");
    const saved = changed("ms-single-wages-interest", { answers: { p1: { msHsaDeduction: "500" } } });
    expect(asked(saved)).not.toContain("msHsaDeduction");
    expect(line(saved, "MS105.59A")).toBe("0");
    // The spouse's, in Column B, the same way.
    const spouse = changed("ms-joint-both-self-employed", { answers: { p2: { msHsaDeduction: "700" } } });
    expect(asked(spouse, "p2")).not.toContain("msHsaDeduction");
    expect(line(spouse, "MS105.59B")).toBe("0");
  });

  it("doesn't ask about exempt interest when the only interest is U.S. Treasury interest in box 3, which it takes off itself", () => {
    const treasury = changed("ms-dependent-student", {
      answers: { p1: { hasInterest: true, hasOtherInterest: false, nomineeAmounts: false } },
      add: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Treasury Direct", boxes: { "3": "100" } }],
    });
    expect(unhandled(treasury)).toEqual([]);
    expect(asked(treasury)).not.toContain("msExemptInterest");
    expect(lines(treasury, ["MS108.B1", "MS108.B2", "MS108.B3"])).toEqual(["100", "100", "0"]);
  });

  it("takes a full-year resident's interest and dividends from Canada on Form 80-108, Part II, as the federal return does", () => {
    // The US return asks each adult in a state about their income from Canada (hasForeignIncomeOrFunds, SUG-11455), and
    // Part II's interest from all sources and its dividends start from the federal amounts.
    const base = golden("ms-single-wages-interest");
    const canadian = changed("ms-single-wages-interest", {
      answers: {
        p1: {
          hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
          canadianWages: "0", canadianWagesTax: "0", canadianInterest: "1000", canadianDividends: "500", canadianQualifiedDividends: "0",
          canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false,
        },
      },
    });
    expect(unhandled(canadian)).toEqual([]);
    const plus = (input: EngineInput, ids: string[]) => lines(input, ids).map(Number);
    const ids = ["MS108.B1", "MS108.B3", "MS108.B6", "MS105.43A", "MS105.44A", "MS105.17"];
    const [b1, b3, b6, l43, l44, tax] = plus(base, ids);
    // 4% of the $1,500 more, the column being over $10,000 already.
    expect(plus(canadian, ids)).toEqual([b1! + 1000, b3! + 1000, b6! + 500, l43! + 1000, l44! + 500, tax! + 60]);
  });

  it("doesn't ask the spouse about MACS once Column A takes the whole $20,000", () => {
    const macs = (amount: string) => changed("ms-joint-both-self-employed", { answers: { p1: { msMacs: amount }, p2: { msMacs: "3000" } } });
    expect(asked(macs("20000"), "p2")).not.toContain("msMacs");
    expect(lines(macs("20000"), ["MS105.57A", "MS105.57B"])).toEqual(["20000", "0"]);
    expect(asked(macs("18000"), "p2")).toContain("msMacs");
    expect(lines(macs("18000"), ["MS105.57A", "MS105.57B"])).toEqual(["18000", "2000"]);
  });

  it("names Form 80-108 with a federal Schedule C, whatever its profit", () => {
    // $1,000 of receipts and $1,000 of supplies: no profit, but Schedule N goes with every Schedule C.
    const business = changed("ms-dependent-student", {
      answers: {
        p1: {
          hasSelfEmployment: true, businessIncome: "1000", businessExtras: "none", businessAdvertising: "0", businessCar: "0", businessContractLabor: "0",
          businessInsurance: "0", businessProfessional: "0", businessOffice: "0", businessRent: "0", businessSupplies: "1000", businessTravel: "0",
          businessMeals: "0", businessUtilities: "0", businessOtherExpenses: "0", qbiLossCarryforward: false, notaryFees: false, medicaidWaiverPayments: false,
        },
      },
    });
    expect(unhandled(business)).toEqual([]);
    expect(lines(business, ["MS105.39A", "MS.scheduleC"])).toEqual(["0", "1"]);
    expect(notOut(business)).toEqual([F105, F107, F108]);
  });

  it("asks about a deferred compensation pension on a Mississippi W-2 (box 11) at any age, and takes a No's off line 38", () => {
    // 63, past 59½: the code 7 IRA distribution alone isn't asked about; the W-2 pension is (tax check SUG-12820, point 2).
    const input = golden("ms-nqdc-pension-retired");
    expect(asked(input)).toContain("msNotRetirementIncome");
    expect(lines(input, ["MS.ownNqdcExempt", "MS105.38A"])).toEqual(["30000", "40000"]);
    const without = golden("ms-nqdc-pension-retired");
    without.slips = without.slips.filter((slip) => slip.id !== "p1-w2-1");
    expect(asked(without)).not.toContain("msNotRetirementIncome");
    expect(lines(without, ["MS.ownNqdcExempt", "MS105.38A"])).toEqual(["0", "40000"]);
    // A pension-only W-2 whose employer left the exempt pension out of box 16, beside wages in full: nothing to take off,
    // and nothing refused (R-MS12 is for a W-2 with other wages whose box 16 is short).
    const leftOut = withBoxes("ms-nqdc-pension-retired", "p1-w2-1", { "16": "0" });
    expect(unhandled(leftOut)).toEqual([]);
    expect(lines(leftOut, ["MS.ownNqdcExempt", "MS105.38A", "MS105.17"])).toEqual(["0", "40000", "868"]);
    // One answer covers every payment, but not a code 1 early distribution: line 46 already taxes it, so the pension's
    // No is the whole return, and a Yes would refuse it.
    const help = rules.questions.get("msNotRetirementIncome")!.help ?? "";
    expect(help).toContain("answer Yes if any one of them was paid before then, leaving out a distribution with code 1 in box 7a");
    expect(help).toContain("once you had met all the plan's requirements");
    // At 57, with the code 7 IRA distribution taken out: the W-2 pension asks, and the code 1 is the only distribution.
    const pensionOnly = golden("ms-nqdc-pension-retired").slips.filter((slip) => slip.id !== "p1-r-0");
    const early = changed("ms-nqdc-pension-retired", { slips: pensionOnly, add: [{ id: "p1-r-9", person: "p1", type: "RIRA", issuer: "Example IRA", boxes: { "1": "5000", "2A": "5000", "7A": "1" } }] });
    early.people[0] = { ...early.people[0]!, birthDate: "1969-05-05" };
    expect(lines(early, ["MS.ownRetirementAsked", "MSSCOPE.retirement"])).toEqual(["1", "0"]);
    expect(asked(early)).toContain("msNotRetirementIncome");
    expect(unhandled(early)).toEqual([]);
    expect(lines(early, ["MS.ownEarly", "MS.ownNqdcExempt"])).toEqual(["5000", "30000"]);
  });

  it("doesn't ask about a W-2 pension where R-MS12 refuses the return whatever the answer, a spouse's on a combined return too", () => {
    // Taxi Lead on SUG-12848, condition 1: the W-2 pension is asked about only where the answer can change the return.
    const short = golden("ms-nqdc-pension-box16-short-refused");
    expect(lines(short, ["MS.ownNqdcUnclear", "MS.ownRetirementAsked"])).toEqual(["1", "0"]);
    expect(asked(short)).not.toContain("msNotRetirementIncome");
    // A code 2 Form 1099-R beside it is still asked about: R-MS12 is about another payment.
    const early = changed("ms-nqdc-pension-box16-short-refused", { add: [{ id: "p1-r-9", person: "p1", type: "R", issuer: "Example Plan", boxes: { "1": "4000", "2A": "4000", "7A": "2" } }] });
    expect(asked(early)).toContain("msNotRetirementIncome");
    // On a combined return, the person preparing's pension-only W-2 isn't asked about once the spouse's W-2 is refused.
    const pension: InputSlip = { id: "p1-w2-9", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "20000", "11": "20000", "15": "MS", "16": "20000", "NQ": "20000" } };
    const spouseShort: InputSlip = { id: "p2-w2-9", person: "p2", type: "W2", issuer: "Old Mill Co", boxes: { "1": "80000", "11": "30000", "15": "MS", "16": "50000", "NQ": "30000" } };
    const alone = changed("ms-retirees-joint", { add: [pension] });
    expect(asked(alone)).toContain("msNotRetirementIncome");
    expect(lines(alone, ["MS.ownNqdcExempt", "MS.ownRetirementAsked"])).toEqual(["20000", "1"]);
    const both = changed("ms-retirees-joint", { add: [pension, spouseShort] });
    expect(lines(both, ["MS.ownNqdcUnclear", "MS.ownRetirementAsked"])).toEqual(["0", "0"]);
    expect(lines(both, ["MS.ownNqdcUnclear", "MS.ownRetirementAsked"], "p2")).toEqual(["1", "0"]);
    expect(asked(both)).not.toContain("msNotRetirementIncome");
    expect(asked(both, "p2")).not.toContain("msNotRetirementIncome");
    expect(unhandled(both).filter((each) => each.startsWith("A Form W-2 has a pension"))).toHaveLength(1);
    // The other way round: the spouse's pension-only W-2 isn't asked about once the person preparing's W-2 is refused.
    const swapped = changed("ms-retirees-joint", { add: [{ ...pension, id: "p2-w2-9", person: "p2" }, { ...spouseShort, id: "p1-w2-9", person: "p1" }] });
    expect(lines(swapped, ["MS.ownNqdcUnclear", "MS.ownRetirementAsked"])).toEqual(["1", "0"]);
    expect(lines(swapped, ["MS.ownNqdcUnclear", "MS.ownRetirementAsked"], "p2")).toEqual(["0", "0"]);
    expect(asked(swapped, "p2")).not.toContain("msNotRetirementIncome");
    expect(unhandled(swapped).filter((each) => each.startsWith("A Form W-2 has a pension"))).toHaveLength(1);
    // Separate returns, both here: each is asked about their own W-2 pension, whatever the other's R-MS12.
    const apart = changed("ms-married-filing-separately", { add: [pension, spouseShort] });
    expect(lines(apart, ["MS.joint", "MS.ownRetirementAsked"])).toEqual(["0", "1"]);
    expect(lines(apart, ["MS.ownNqdcUnclear", "MS.ownRetirementAsked"], "p2")).toEqual(["1", "0"]);
    expect(asked(apart)).toContain("msNotRetirementIncome");
    expect(unhandled(apart)).toEqual([]);
    expect(unhandled(changed("ms-married-filing-separately", { answers: { p1: { msNotRetirementIncome: true } }, add: [pension, spouseShort] }))).toEqual([R_MS6]);
  });

  it("asks a born-in-1966 filer with a code 7 Form 1099-R about the distribution only from a July birthday", () => {
    // Under 59½ at some time in 2026 is born after July 1, 1966. Taxi knows the month, not the day.
    const born = (birthDate: string) => {
      const input = golden("ms-roth-conversion-63");
      input.people[0] = { ...input.people[0]!, birthDate };
      return asked(input);
    };
    expect(born("1966-06-30")).not.toContain("msNotRetirementIncome");
    expect(born("1966-07-15")).toContain("msNotRetirementIncome");
    expect(born("1967-01-01")).toContain("msNotRetirementIncome");
  });
});

describe("Mississippi's filing status", () => {
  it("makes head of family someone who paid over half the cost of the home where they and a dependant lived all year, by the federal question", () => {
    expect(line(golden("ms-hoh-two-children"), "MS105.status")).toBe("4");
    expect(line(golden("ms-qss"), "MS105.status")).toBe("4");
    // The federal paidHalfOfHome is Mississippi's test too: a No is single (line 5), whatever the federal status.
    expect(lines(golden("ms-hof-not-paid-half"), ["US.hoh", "MS105.status", "MS105.12"])).toEqual(["0", "5", "9000"]);
    expect(lines(golden("ms-hof-parent-elsewhere"), ["US.hoh", "MS105.status", "MS105.12"])).toEqual(["1", "5", "10500"]);
    // An unrelated friend and her child, dependants all year, who don't make the filer a federal head of household:
    // Mississippi asks paidHalfOfHome itself.
    const friend = golden("ms-hof-unrelated-dependants");
    expect(asked(friend)).toContain("paidHalfOfHome");
    expect(lines(friend, ["US.hoh", "MS105.status", "MS105.11", "MS105.12", "MS.standard"])).toEqual(["0", "4", "8000", "11000", "3400"]);
    const notMaintained = changed("ms-hof-unrelated-dependants", { answers: { p1: { paidHalfOfHome: false } } });
    expect(lines(notMaintained, ["MS105.status", "MS105.11", "MS105.12", "MS.standard"])).toEqual(["5", "6000", "9000", "2300"]);
    // Unanswered, the return waits for it: no default chooses the status.
    const unanswered = golden("ms-hof-unrelated-dependants");
    delete unanswered.answers.p1!.paidHalfOfHome;
    expect(asked(unanswered)).toContain("paidHalfOfHome");
    expect(lines(unanswered, ["MS105.status", "MS105.17"])).toEqual([null, null]);
    expect(unhandled(unanswered)).toEqual([]);
    // No dependant, no question.
    expect(asked(golden("ms-single-wages-interest"))).not.toContain("paidHalfOfHome");
  });

  it("makes a married head of household head of family only after living apart all year, asking it only with a dependant all year", () => {
    expect(asked(golden("ms-married-hoh-apart-all-year"))).toContain("livedApartAllYear");
    expect(lines(golden("ms-married-hoh-apart-all-year"), ["US.hoh", "MS105.status", "MS105.12"])).toEqual(["1", "4", "9500"]);
    expect(lines(golden("ms-married-hoh"), ["US.hoh", "MS105.status"])).toEqual(["1", "3"]);
    expect(asked(golden("ms-hoh-two-children"))).not.toContain("livedApartAllYear");
    expect(asked(golden("ms-married-filing-separately"))).not.toContain("livedApartAllYear");
  });
});

describe("Mississippi's filing requirement", () => {
  const NOT_REQUIRED = "Mississippi's filing requirement doesn't ask you to file Form 80-105 for 2026: Taxi prepared it all the same. File it to get back Mississippi tax withheld, or a refundable Mississippi credit, on it";
  const notes = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish");

  it("asks for the return when income is more than $8,300 single", () => {
    // $6,000 + $2,300: a dependant gets both in full.
    const at = withBoxes("ms-dependent-student", "p1-w2-0", { "1": "8300", "3": "8300", "5": "8300", "16": "8300" });
    expect(lines(at, ["MS105.49A", "MS.required"])).toEqual(["8300", "0"]);
    expect(notes(at)).toContain(NOT_REQUIRED);
    const over = withBoxes("ms-dependent-student", "p1-w2-0", { "1": "8301", "3": "8301", "5": "8301", "16": "8301" });
    expect(lines(over, ["MS105.49A", "MS.required"])).toEqual(["8301", "1"]);
    expect(notes(over)).not.toContain(NOT_REQUIRED);
  });

  it("asks for the return when a couple's income is more than $16,600, both columns together", () => {
    // $12,000 + $4,600, with Column B's $2,000 of wages.
    const at = withBoxes("ms-ira-spousal", "p1-w2-0", { "1": "14600", "16": "14600" });
    expect(lines(at, ["MS105.49A", "MS105.49B", "MS.required"])).toEqual(["14600", "2000", "0"]);
    expect(notes(at)).toContain(NOT_REQUIRED);
    const over = withBoxes("ms-ira-spousal", "p1-w2-0", { "1": "14601", "16": "14601" });
    expect(lines(over, ["MS105.49A", "MS105.49B", "MS.required"])).toEqual(["14601", "2000", "1"]);
  });

  it("counts both separate returns' income against the couple's exemption and $4,600", () => {
    // $140,000 and $52,000: required on both.
    for (const personId of ["p1", "p2"]) expect(line(golden("ms-married-filing-separately"), "MS.required", personId), personId).toBe("1");
    // Each under $16,600 alone, $12,000 + $4,600 together: $10,000, and $4,600 of wages with $2,000 of interest.
    const couple = (spouseWages: string) => {
      const input = withBoxes("ms-married-filing-separately", "p1-w2-0", { "1": "10000", "2": "500", "4": "620", "5": "10000", "6": "145", "16": "10000", "17": "300" });
      input.slips = input.slips.map((slip) => (slip.id === "p2-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": spouseWages, "2": "300", "4": "285", "5": spouseWages, "6": "67", "16": spouseWages, "17": "100" } } : slip));
      return input;
    };
    for (const personId of ["p1", "p2"]) {
      expect(lines(couple("4600"), ["MS105.12", "MS.required"], personId), personId).toEqual(["12000", "0"]);
      expect(lines(couple("4601"), ["MS105.12", "MS.required"], personId), personId).toEqual(["12000", "1"]);
    }
  });

  it("asks for a separate return whose spouse's return isn't here whatever its income, as the couple's isn't known", () => {
    // [I25] p. 4: "you and your spouse have gross income in excess of $16,600 plus $1,500 for each dependent", and this
    // return's own $16,500 (the spouse 65 or older and one dependant of theirs) + $4,600 can't say it (Taxi Lead, SUG-12822).
    const at = withBoxes("ms-married-hoh", "p1-w2-0", { "1": "21100", "5": "21100", "16": "21100" });
    expect(lines(at, ["MS105.12", "MS105.49A", "MS.required"])).toEqual(["16500", "21100", "1"]);
    expect(notes(at)).not.toContain(NOT_REQUIRED);
    const low = withBoxes("ms-married-hoh", "p1-w2-0", { "1": "5000", "5": "5000", "16": "5000" });
    expect(lines(low, ["MS105.49A", "MS.required"])).toEqual(["5000", "1"]);
    expect(notes(low)).not.toContain(NOT_REQUIRED);
  });
});

describe("a combined return's two columns", () => {
  it("combines a negative column with a positive one, taxed in Column A", () => {
    // Column A $40,000 of wages less a $4,000 IRA deduction, $36,000; Column B $2,000 less $6,000, -$4,000. Column A takes
    // the whole $16,600 (down to $19,400), Column B none: $19,400 and -$4,000 combine to $15,400, taxed in Column A.
    const input = withBoxes("ms-ira-spousal", "p1-w2-0", { "1": "40000", "16": "40000" });
    expect(lines(input, ["MS105.16A", "MS105.16B", "MS.bothColumns", "MSTAX.1A", "MSTAX.2A", "MSTAX.1B", "MSTAX.2B", "MS105.17"])).toEqual([
      "19400", "-4000", "0", "10000", "5400", "0", "0", "216",
    ]);
    // Both negative: no tax (ms-ira-spousal).
    expect(lines(golden("ms-ira-spousal"), ["MS105.16A", "MS105.16B", "MS105.17"])).toEqual(["-10600", "-4000", "0"]);
  });

  it("taxes each column in its own column when Column A's taxable income is $0, as neither is negative", () => {
    // The spouse earns the $52,000 and the person preparing is the student: Column B takes the whole $18,100 (down to
    // $33,900), and Column A, with no income, is $0. Only a negative column is combined ([I25] p. 7, line 17), so the
    // Schedule of Tax Computation is Column B's.
    const input = golden("ms-care-joint-over-50000");
    input.slips = input.slips.map((slip) => ({ ...slip, person: slip.person === "p1" ? "p2" : "p1" }));
    input.answers.p1 = { ...input.answers.p1, hasWages: false, careStudentMonths: "9" };
    input.answers.p2 = { ...input.answers.p2, hasWages: true, careStudentMonths: "0" };
    expect(unhandled(input)).toEqual([]);
    expect(lines(input, ["MS105.16A", "MS105.16B", "MS.bothColumns", "MSTAX.1A", "MSTAX.2A", "MSTAX.1B", "MSTAX.2B", "MS105.17"])).toEqual([
      "0", "33900", "1", "0", "0", "10000", "23900", "956",
    ]);
  });

  it("shares a capital loss the federal $3,000 limit cuts between the columns with a loss, and leaves a gain in its column", () => {
    const sales = (self: { proceeds: string; cost: string }, spouse: { proceeds: string; cost: string }) => {
      const input = changed("ms-joint-spouse-interest", {
        answers: { p1: { hasBrokerSales: true, brokerBasisCorrection: false, hasOtherSales: false }, p2: { hasBrokerSales: true, brokerBasisCorrection: false, hasOtherSales: false } },
        add: [
          { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": self.proceeds, "1E": self.cost } },
          { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": spouse.proceeds, "1E": spouse.cost } },
        ],
      });
      return lines(input, ["F1040.7a", "MS105.40A", "MS105.40B"]);
    };
    // Losses of $4,000 and $2,000, $3,000 allowed: two thirds and one third.
    expect(sales({ proceeds: "1000", cost: "5000" }, { proceeds: "2000", cost: "4000" })).toEqual(["-3000", "-2000", "-1000"]);
    // A $1,000 gain and a $5,000 loss: Column A keeps its gain, Column B the rest of the $3,000 loss.
    expect(sales({ proceeds: "3000", cost: "2000" }, { proceeds: "1000", cost: "6000" })).toEqual(["-3000", "1000", "-4000"]);
    // Within the limit, each column's own net: a $1,500 loss and a $500 gain.
    expect(sales({ proceeds: "500", cost: "2000" }, { proceeds: "1500", cost: "1000" })).toEqual(["-1000", "-1500", "500"]);
  });

  it("taxes the spouse's early distribution in Column B", () => {
    // A $5,000 code 1 IRA distribution of the spouse's, taxable federally with the 10% additional tax.
    const input = changed("ms-joint-spouse-interest", {
      answers: { p2: { hasIraDistribution: true, iraBasis: false } },
      add: [{ id: "p2-r-0", person: "p2", type: "RIRA", issuer: "Example IRA", boxes: { "1": "5000", "2A": "5000", "7A": "1" } }],
    });
    expect(unhandled(input)).toEqual([]);
    expect(lines(input, ["MS105.46A", "MS105.46B", "MS105.49B", "MS105.66B"])).toEqual(["0", "5000", "57000", "57000"]);
    expect(asked(input, "p2")).not.toContain("msNotRetirementIncome");
  });
});

describe("what Mississippi's 2026 return refuses", () => {
  // Each refusal says why, once on the return, and keeps the return from printing: the Form 80-105's tax isn't worked out.
  const refusals: [string, EngineInput, string, string[]][] = [
    [
      "other Mississippi income (R-MS1), the spouse's on a combined return",
      changed("ms-joint-both-self-employed", { answers: { p2: { msOtherIncome: true } } }),
      "Other Mississippi income (Form 80-108, Schedule N), such as a withdrawal from an MPACT, MACS, catastrophe savings, first-time home buyer or ABLE account not used for its purpose, a net operating loss carried to 2026, or depletion over cost basis, isn't worked out by Taxi",
      ["p1"],
    ],
    [
      "income Mississippi leaves out (R-MS2)",
      changed("ms-single-wages-interest", { answers: { p1: { msOtherExclusions: true } } }),
      "Income Mississippi leaves out that Taxi doesn't work out, such as a gain on shares of a financial institution domiciled in Mississippi, or on an interest in a Mississippi corporation, partnership or limited liability company held over a year (Miss. Code 27-7-9(f)), or reservation income (Form 80-340)",
      ["p1"],
    ],
    [
      "another adjustment (R-MS3)",
      changed("ms-single-wages-interest", { answers: { p1: { msOtherAdjustments: true } } }),
      "Mississippi adjustments Taxi doesn't work out (Form 80-105, lines 51 to 64, and Form 80-108, Schedule N), such as catastrophe savings account or first-time home buyer savings account deposits, ABLE account contributions, agricultural disaster program compensation, or unreimbursed costs of donating an organ",
      ["p1"],
    ],
    [
      "another credit (R-MS4), on both separate returns",
      changed("ms-married-filing-separately", { answers: { p1: { msOtherCredits: true }, p2: { msOtherCredits: true } } }),
      "Mississippi credits other than the dependent care credit (Form 80-401), such as the long-term care insurance credit, the charitable contribution credits, the child adoption credit, a business credit, or a credit carried over from another year, aren't worked out by Taxi",
      ["p1", "p2"],
    ],
    [
      "itemized deductions limited for the 37% bracket (R-MS5)",
      golden("ms-itemized-limit-refused"),
      "Your federal itemized deductions are limited for the 37% bracket (Schedule A, line 17): Mississippi limits its itemized deductions (Form 80-108, Part I) correspondingly, which Taxi doesn't work out",
      ["p1"],
    ],
    [
      "a distribution that isn't retirement income (R-MS6)",
      golden("ms-not-retirement-income-refused"),
      "A distribution paid before you met the plan's retirement age, years of service or other requirements, or separation pay, isn't retirement income Mississippi exempts, and Taxi doesn't work out what Mississippi taxes of it (Form 80-105, line 46)",
      ["p1"],
    ],
    [
      "a separate return beside a spouse living in another state (R-MS7)",
      (() => {
        const input = golden("ms-married-filing-separately");
        input.people[1] = { ...input.people[1]!, province: "FL" };
        for (const id of Object.keys(input.answers.p2!)) if (/^ms[A-Z]|livedInStateAllYear/.test(id)) delete input.answers.p2![id];
        input.slips = input.slips.filter((slip) => slip.person !== "p2" || slip.type !== "W2");
        return input;
      })(),
      R_MS7,
      ["p1"],
    ],
    [
      "state and local taxes over the federal limit with real estate taxes (R-MS8)",
      golden("ms-salt-cap-property-tax-refused"),
      "Your state and local taxes are over the federal limit (Schedule A, line 5e) and include real estate or personal property taxes: how much of them Mississippi's itemized deductions keep (Form 80-108, lines 3b and 3c) isn't settled by the Department's instructions, and Taxi doesn't work it out",
      ["p1"],
    ],
    ["a separate return whose spouse, not here, didn't live in Mississippi all year (R-MS7, msSpouseLivedInMs)", golden("ms-spouse-nonresident-refused"), R_MS7, ["p1"]],
    ["a separate return beside a spouse, not here, you lived apart from all year (R-MS10, livedApartAllYear)", golden("ms-separate-apart-all-year-refused"), R_MS10_APART, ["p1"]],
    [
      "a combined return's taxable dependent care benefits on both spouses' W-2s (R-MS11)",
      golden("ms-care-benefits-both-spouses-refused"),
      "Mississippi taxes taxable dependent care benefits (Form 1040, line 1e) in the column of the spouse whose employer provided them, and Taxi can't tell whose they are when both of you have them on a W-2 (box 10) or some were carried over from last year",
      ["p1"],
    ],
    ["a W-2 deferred compensation pension before the plan's retirement age (R-MS6)", golden("ms-nqdc-pension-before-retirement-refused"), R_MS6, ["p1"]],
    [
      "a W-2 deferred compensation pension beside wages whose box 16 is less than box 1 (R-MS12)",
      golden("ms-nqdc-pension-box16-short-refused"),
      "A Form W-2 has a pension from a nonqualified deferred compensation plan or a nongovernmental 457 plan (box 11), and a Form W-2 with other wages has Mississippi wages (box 16) less than box 1: Taxi can't tell how much of the pension, which Mississippi may exempt, box 16 holds",
      ["p1"],
    ],
    [
      "a part-year resident (every state's refusal, in Mississippi's words)",
      changed("ms-single-wages-interest", { answers: { p1: { livedInStateAllYear: false } } }),
      "You didn't live in Mississippi all of 2026: you file Form 80-205, the Non-Resident and Part-Year Resident Return, which Taxi doesn't prepare",
      ["p1"],
    ],
    [
      "wages another state taxes (every state's refusal, naming Form 80-160)",
      changed("ms-single-wages-interest", { add: [{ id: "p1-w2-al", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "5000", "3": "5000", "5": "5000", "15": "AL", "16": "5000", "17": "200" } }] }),
      "A form shows wages, or state tax withheld, for a state other than Mississippi, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form 80-160) on your Mississippi return",
      ["p1"],
    ],
    [
      "spouses filing jointly who lived in two states (every state's refusal)",
      (() => {
        const input = golden("ms-joint-spouse-interest");
        input.people[1] = { ...input.people[1]!, province: "TN" };
        return input;
      })(),
      "One of you lived in another state on December 31: with a joint federal return, your Mississippi return is then Form 80-205, the Non-Resident and Part-Year Resident Return, or a return apart from your spouse's, which Taxi doesn't prepare",
      ["p1"],
    ],
    [
      "a Canadian employer's wages, which no W-2 shows (Mississippi takes wages from the W-2s alone)",
      changed("ms-single-wages-interest", {
        answers: {
          p1: {
            // The gate opens the card for someone who lived in the state all year (hasForeignIncomeOrFunds, SUG-11455).
            hasInterest: false, hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianWages: "15000", canadianInterest: "0", canadianDividends: "0",
            canadianQualifiedDividends: "0", canadianWagesTax: "0", canadianInvestmentTax: "0", hasCanadianFunds: false, hasCanadianPension: false,
            canadianWagesWorkInUs: "no", claimForeignExclusion: false, hasOtherForeignIncome: false, w2WagesWorkInCanada: "0",
          },
        },
        slips: golden("ms-single-wages-interest").slips.filter((slip) => slip.type === "W2"),
      }),
      "Your wages from a Canadian employer, entered under Income from Canada, aren't on a Form W-2: Taxi's Mississippi return takes wages from box 16 of the Forms W-2 alone, and doesn't add them",
      ["p1"],
    ],
  ];

  it.each(refusals)("refuses %s, once, and doesn't print it", (_, input, reason, people) => {
    const stopped = blockers(input);
    for (const personId of people) {
      expect(unhandled(input, personId).filter((each) => each === reason), personId).toEqual([reason]);
      expect(line(input, "MS105.17", personId), personId).toBeNull();
      expect(stopped[personId]!.length, personId).toBeGreaterThan(0);
    }
  });

  // SUG-11017 §2 and §13: five answers about a spouse whose return isn't here, asked on a separate return (line 3) only;
  // the residence and blindness approved by Chengjun Yuan (card 89fa6a0a on SUG-12240), the rest by Taxi Lead.
  const SPOUSE = ["msSpouseLivedInMs", "msSpouseOver65", "msSpouseBlind", "msSpouseDependants", "msSpouseItemizes"];
  const spouseAsked = (input: EngineInput, personId = "p1") => asked(input, personId).filter((id) => SPOUSE.includes(id));
  const SPOUSE_DEPENDANTS =
    "Mississippi counts your spouse's dependants on your separate return too (Form 80-105, lines 6 and 7): type each one's name, Social Security number and relationship on line 6 (more than four on Form 80-491), as Taxi has only how many there are.";

  it("asks about a spouse whose return isn't here on a separate return, and adds their boxes and dependants to the couple's line 12", () => {
    // The spouse is 65 or older and claims one dependant: $12,000 + $1,500 x (2 dependants + 1 box) = $16,500, half $8,250.
    const input = golden("ms-married-hoh");
    expect(unhandled(input)).toEqual([]);
    expect([...spouseAsked(input)].sort()).toEqual([...SPOUSE].sort());
    expect(lines(input, ["MS105.status", "MS105.7", "MS105.8", "MS105.12", "MS105.15A", "MS105.17"])).toEqual(["3", "2", "1", "16500", "8250", "1578"]);
    // The spouse's age box: without it, line 8 is 0 and line 12 $15,000.
    expect(lines(changed("ms-married-hoh", { answers: { p1: { msSpouseOver65: false } } }), ["MS105.8", "MS105.12"])).toEqual(["0", "15000"]);
    // The spouse's blind box, beside the age box.
    expect(lines(changed("ms-married-hoh", { answers: { p1: { msSpouseBlind: true } } }), ["MS105.8", "MS105.12"])).toEqual(["2", "18000"]);
    // The spouse's dependants, counted on line 7 with this return's son (more than four: Form 80-491).
    const many = changed("ms-married-hoh", { answers: { p1: { msSpouseDependants: "4" } } });
    expect(lines(many, ["MS105.7", "MS105.12"])).toEqual(["5", "21000"]);
    expect(notOut(many)).toContain("Form 80-491, Additional Dependents");
    expect(lines(changed("ms-married-hoh", { answers: { p1: { msSpouseDependants: "0" } } }), ["MS105.7", "MS105.12"])).toEqual(["1", "15000"]);
    // The worksheet says to type the spouse's dependants on line 6, which Taxi only counts.
    const mississippi = rules.states.find((state) => state.code === "MS")!;
    const typed = (each: EngineInput) => {
      const evaluation = new Evaluation(rules, each);
      return stateNotes(mississippi, (id) => evaluation.line("p1", id).value).filter((text) => text === SPOUSE_DEPENDANTS);
    };
    expect(typed(input)).toEqual([SPOUSE_DEPENDANTS]);
    expect(typed(changed("ms-married-hoh", { answers: { p1: { msSpouseDependants: "0" } } }))).toEqual([]);
    expect(typed(golden("ms-married-filing-separately"))).toEqual([]);
    // A spouse who itemizes on their Mississippi return: this one itemizes too, here with nothing to itemize.
    expect(lines(changed("ms-married-hoh", { answers: { p1: { msSpouseItemizes: true } } }), ["MS.itemizes", "MS105.14A", "MS105.17"])).toEqual(["1", "0", "1670"]);
  });

  it("asks first whether that spouse lived in Mississippi all year, and refuses a No (R-MS7) without asking the rest", () => {
    const away = golden("ms-spouse-nonresident-refused");
    expect(unhandled(away)).toEqual([R_MS7]);
    expect(spouseAsked(away)).toEqual(["msSpouseLivedInMs"]);
    // Unanswered, it isn't assumed: the return waits for it.
    const unanswered = golden("ms-married-hoh");
    for (const id of SPOUSE) delete unanswered.answers.p1![id];
    expect(unhandled(unanswered)).toEqual([]);
    expect(spouseAsked(unanswered)).toEqual(["msSpouseLivedInMs"]);
    expect(new Evaluation(rules, unanswered).line("p1", "MS105.17").status).toBe("missing");
    // A separate return whose spouse isn't in this year, made from a single filer's case: worked out with the answers.
    const alone = golden("ms-single-wages-interest");
    alone.family = { ...alone.family, maritalStatus: "married", filingStatus: "separate" };
    alone.answers.p1 = { ...alone.answers.p1, spouseItemizes: false, spouseLivedInCommunityState: false, livedApartLastSixMonths: false, spouseNonresidentAlien: false, legalSeparationApart: false };
    expect(spouseAsked(alone)).toEqual(["msSpouseLivedInMs"]);
    expect(asked(alone)).not.toContain("livedApartAllYear");
    // After a Yes, whether you lived apart all year (the federal answer, with no default): the return waits for it, and
    // a Yes refuses (R-MS10), asking nothing else about the spouse.
    alone.answers.p1 = { ...alone.answers.p1, msSpouseLivedInMs: true, msSpouseOver65: false, msSpouseBlind: false, msSpouseDependants: "0", msSpouseItemizes: false };
    expect(asked(alone)).toContain("livedApartAllYear");
    expect(spouseAsked(alone)).toEqual(["msSpouseLivedInMs"]);
    expect(new Evaluation(rules, alone).line("p1", "MS105.17").status).toBe("missing");
    const apart = { ...alone, answers: { ...alone.answers, p1: { ...alone.answers.p1, livedApartAllYear: true } } };
    expect(unhandled(apart)).toEqual([R_MS10_APART]);
    expect(spouseAsked(apart)).toEqual(["msSpouseLivedInMs"]);
    // A No: the four answers, and the return worked out.
    alone.answers.p1 = { ...alone.answers.p1, livedApartAllYear: false };
    expect([...spouseAsked(alone)].sort()).toEqual([...SPOUSE].sort());
    expect(unhandled(alone)).toEqual([]);
    expect(lines(alone, ["MS105.status", "MS105.12", "MS105.15A"])).toEqual(["3", "12000", "6000"]);
  });

  it("asks nothing about the spouse where their return is here, on a joint return, or of a head of family", () => {
    // Both separate returns here: worked out on both, from each other's returns.
    for (const personId of ["p1", "p2"]) {
      expect(unhandled(golden("ms-married-filing-separately"), personId), personId).toEqual([]);
      expect(line(golden("ms-married-filing-separately"), "MS.pair", personId), personId).toBe("1");
      expect(spouseAsked(golden("ms-married-filing-separately"), personId), personId).toEqual([]);
    }
    // A federal head of household who lived apart all year is head of family, the spouse out of it, though the case holds
    // the answers.
    expect(unhandled(golden("ms-married-hoh-apart-all-year"))).toEqual([]);
    expect(spouseAsked(golden("ms-married-hoh-apart-all-year"))).toEqual([]);
    expect(spouseAsked(golden("ms-joint-both-self-employed"))).toEqual([]);
    expect(spouseAsked(golden("ms-single-wages-interest"))).toEqual([]);
    // Nor whether you lived apart all year, which only a separate return whose spouse isn't here, or a head of family's
    // test, reads.
    for (const personId of ["p1", "p2"]) expect(asked(golden("ms-married-filing-separately"), personId), personId).not.toContain("livedApartAllYear");
    for (const name of ["ms-joint-both-self-employed", "ms-single-wages-interest"]) expect(asked(golden(name)), name).not.toContain("livedApartAllYear");
  });

  it("says on every separate return to type the spouse's name and number, and that Mississippi also takes a combined return", () => {
    // SUG-11017 §9.1 (what the person types: "on a separate return, the spouse's name and SSN") and §2 (the combined
    // return's note "for a couple filing separately federally"), whether or not the spouse's return is here.
    const mississippi = rules.states.find((state) => state.code === "MS")!;
    const notes = (input: EngineInput, personId = "p1") => {
      const evaluation = new Evaluation(rules, input);
      return stateNotes(mississippi, (id) => evaluation.line(personId, id).value).join("\n");
    };
    const SPOUSE_NUMBER = /At the top of Form 80-105, type your spouse's name and Social Security number in the spouse's boxes/;
    const COMBINED = /Mississippi also lets a married couple file one combined return/;
    for (const personId of ["p1", "p2"]) {
      expect(notes(golden("ms-married-filing-separately"), personId), personId).toMatch(SPOUSE_NUMBER);
      expect(notes(golden("ms-married-filing-separately"), personId), personId).toMatch(COMBINED);
    }
    expect(notes(golden("ms-married-hoh"))).toMatch(SPOUSE_NUMBER);
    expect(notes(golden("ms-married-hoh"))).toMatch(COMBINED);
    for (const name of ["ms-joint-both-self-employed", "ms-married-hoh-apart-all-year", "ms-single-wages-interest"]) {
      expect(notes(golden(name)), name).not.toMatch(SPOUSE_NUMBER);
      expect(notes(golden(name)), name).not.toMatch(COMBINED);
    }
  });

  it("refuses a separate return beside a spouse who is head of family, and not the head of family's (R-MS10)", () => {
    // p1 lived apart from p2 all year with their child and paid over half the home: federal head of household, and
    // Mississippi head of family; p2 files separately, line 3, beside a head of family, which the instructions don't settle.
    const input = changed("ms-care-separate-apart", { answers: { p1: { livedApartAllYear: true, paidHalfOfHome: true } } });
    expect(lines(input, ["US.hoh", "MS105.status"], "p1")).toEqual(["1", "4"]);
    expect(unhandled(input, "p1")).toEqual([]);
    expect(line(input, "MS105.status", "p2")).toBe("3");
    expect(unhandled(input, "p2")).toEqual([R_MS10]);
    expect(line(input, "MS105.17", "p2")).toBeNull();
  });
});
