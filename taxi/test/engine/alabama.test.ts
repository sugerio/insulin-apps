import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Alabama's 2026 resident return (rules/us/2026/states/al/, SUG-12288, from SUG-11009's figures): what its golden cases
// don't show. Each of Alabama's own refusals (R-AL1 to R-AL12) says so once for the return and stops the printing, the
// person's and, on a joint return, for the spouse's answers too; the filing requirement holds at each status's edge; the
// separate returns' same deduction (40-18-15(d)) is chosen the way the figures say; the Tax Table's rule holds at its
// edges; its questions are asked only where they change the return; its forms are named by the Alabama Department of
// Revenue while they aren't out; and its notes are said where they apply.

const rules = rulesFor("us", 2026)!;
const alabama = rules.states.find((state) => state.code === "AL")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** Another state's case moved to Alabama: its people, its forms' state boxes, and the Alabama return's answers left at their defaults. */
function moved(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const input = golden(name);
  return {
    ...input,
    people: input.people.map((person) => ({ ...person, province: "AL" })),
    slips: input.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).map(([box, value]) => [box, /^[A-Z]{2}$/.test(value) && ["15", "14", "6"].includes(box) ? "AL" : value])) })),
    answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, livedInStateAllYear: true, ...answers[id] }])),
  };
}

/** The input with one person's Forms W-2 replaced by one Alabama W-2 of these wages (and their FICA). */
function wages(input: EngineInput, personId: string, amount: number): EngineInput {
  const others = input.slips.filter((slip) => !(slip.person === personId && slip.type === "W2"));
  const w2 = {
    id: `${personId}-w2-test`,
    person: personId,
    type: "W2",
    issuer: "Example Works",
    boxes: { "1": String(amount), "4": (amount * 0.062).toFixed(2), "5": String(amount), "6": (amount * 0.0145).toFixed(2), "15": "AL", "16": String(amount), "17": "0" },
  };
  return { ...input, slips: [...others, w2] };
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

// The refusals' messages, as SUG-11009 §8 gives them.
const R = {
  1: "Income Alabama taxes that your federal return doesn't, or taxes differently (a different cost basis in a pension or IRA for Alabama, a withdrawal from an Alabama 529, ABLE, catastrophe savings or first-time home buyer savings account not used as the law allows, or other income on Form 40, page 2, Part I, line 7), isn't worked out by Taxi, so Taxi doesn't prepare your Alabama Form 40",
  2: "Income Alabama exempts that Taxi doesn't take out (severance or termination pay after a layoff, up to $50,000; military pay for a combat zone, a deployment or a state or federal activation beyond what your federal return leaves out; income as a foreign missionary; a gain on exchanging precious metal bullion; a firefighter's cancer insurance benefits; or a fund's dividends from U.S. government obligations) isn't worked out by Taxi, so Taxi doesn't prepare your Alabama Form 40",
  3: "An Alabama adjustment to income Taxi doesn't work out (Form 40, page 2, Part II: alimony paid, adoption expenses, moving expenses, a small employer's health insurance, retrofitting your home against wind or flood, a catastrophe savings account, a first-time home buyer savings account, a firefighter's cancer insurance, an ABLE account, or a portable benefit account), so Taxi doesn't prepare your Alabama Form 40",
  4: "An Alabama itemized deduction Taxi doesn't work out (Schedule A: a casualty or theft loss, unreimbursed job expenses or other deductions over 2% of your Alabama adjusted gross income, gambling losses or other deductions on line 25, railroad retirement tax, an occupational tax you paid to a city or county yourself, state unemployment insurance tax paid to another state, federal gift or generation-skipping transfer taxes, or gifts to charity carried over from an earlier year's Alabama limit), so Taxi doesn't prepare your Alabama Form 40",
  5: "An Alabama credit on Schedule OC (the Alabama Accountability Act credits, the adoption credit, the storm shelter credit, the volunteer first responder credits or any other) isn't worked out by Taxi, so Taxi doesn't prepare your Alabama Form 40",
  6: "You support a relative Alabama lets you claim as a dependent who isn't a dependent on your federal return (Alabama has no income test): Taxi doesn't work out Alabama's own dependents, so Taxi doesn't prepare your Alabama Form 40",
  7: "You paid income tax to another country: Alabama's credit for it (Schedule OC, Section B) isn't worked out by Taxi, so Taxi doesn't prepare your Alabama Form 40",
  8: "Part of your federal refundable credits is taken back as a federal public benefit (Schedule 3-A): how Alabama's federal income tax deduction (Form 40, line 12) counts it isn't published yet, so Taxi doesn't prepare your Alabama Form 40",
  9: "Your foreign earned income exclusion (Form 2555) goes on Alabama's Form 40, page 2, Part I, line 7, as a negative amount, which Taxi doesn't work out, so Taxi doesn't prepare your Alabama Form 40",
  10: "You and your spouse weren't living together on December 31, 2026: Alabama allows a joint return only then, and Taxi doesn't prepare separate Alabama returns with a joint federal return, so Taxi doesn't prepare your Alabama Form 40",
  11: "Alabama's instructions say a spouse on a joint return must have a social security number, so Taxi doesn't prepare a joint Alabama Form 40 when you or your spouse has an ITIN or no number",
  12: "Alabama's new deduction for qualified overtime pay (Act 2026-604, up to $1,000) isn't worked out by Taxi until the Alabama Department of Revenue publishes how its 2026 Form 40 takes it, so Taxi doesn't prepare your Alabama Form 40 when you or your spouse has qualified overtime pay (Form W-2, box 12, code TT)",
} as const;


// L4 (tax check SUG-12402): a blank box can't be copied, so the message asks for a corrected W-2, or the wages a form shows
// that Taxi didn't read (tax check SUG-12663, D: the booklet says not to change a W-2's amounts).
// M2 (tax check SUG-12402): a parent elsewhere makes the filer head of family, so the refusal names only the grandchild,
// niece or nephew.
const HOF_OPEN =
  "Your federal head of household status comes through someone Alabama may not count for head of family (a grandchild, niece or nephew whose support you didn't pay more than half of, as Alabama counts an unmarried grandchild but a niece or nephew only as your dependent), so Taxi doesn't prepare your Alabama Form 40";
const W2_MIXED =
  "Some of your Forms W-2 for Alabama (box 15) have Alabama wages in box 16 and some don't: ask your employer for a corrected Form W-2 that shows your Alabama wages in box 16 (if a form shows them and Taxi didn't read them, enter them at Confirm), as Alabama's Schedule W-2 takes them, or Taxi doesn't prepare your Alabama Form 40";

/** Says exactly this, once, and stops the printing: no tax or balance on the return, and Finish's blockers name it. */
function refusedOnce(input: EngineInput, reason: string, personId = "p1") {
  expect(unhandled(input, personId)).toEqual([reason]);
  expect(blockers(input)[personId]).toContain(reason);
  for (const id of ["AL40.17", "AL40.21", "AL40.30", "AL40.35"]) expect(lineOf(input, id, personId), id).toBeNull();
}

describe("Alabama's 2026 return (Form 40)", () => {
  it("is prepared beside the federal return for an Alabama resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("al-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Alabama", "0", "8"],
    ]);
    expect(evaluation.line("p1", "AL.net").value?.toString()).toBe("-8");
    // Living in Florida: no Alabama return, and no Alabama question asked.
    const florida = golden("al-single-wages-interest");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    florida.slips = florida.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { "1": "40000", "2": "3500", "4": "2480", "5": "40000", "6": "580" } } : slip));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("al"))).toEqual([]);
  });

  it("puts a joint Form 40 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("al-joint-children"));
    expect(evaluation.line("p1", "AL40.5b").value?.toString()).toBe("120000");
    expect(evaluation.line("p1", "AL40.5a").value?.toString()).toBe("4600");
    expect(evaluation.line("p1", "AL.status").value?.toString()).toBe("2");
    expect(evaluation.line("p2", "AL.return").value?.toString()).toBe("0");
    for (const id of ["AL40.5b", "AL40.10", "ALSA.27", "AL40.35", "AL40.30"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Alabama");
  });

  it("takes wages from box 16 of the Alabama W-2s (box 1 when it is blank) and box 1 of a W-2 for no state", () => {
    const input = golden("al-single-wages-interest");
    // A second W-2 with no state boxes (an employer in a state without an income tax): its box 1 is Alabama wages too.
    input.slips = [...input.slips, { id: "p1-w2-1", person: "p1", type: "W2", issuer: "Example Freight", boxes: { "1": "1000.50", "4": "62.03", "5": "1000.50", "6": "14.51" } }];
    expect(lineOf(input, "AL40.5b")).toBe("41001");
    expect(lineOf(input, "ALSA.6")).toBe("3137");
    // An Alabama W-2 with box 16 blank gives its box 1 (SUG-11009 §3.1).
    const withoutBox16 = (slip: EngineInput["slips"][number]) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "16")) });
    const blank = golden("al-single-wages-interest");
    blank.slips = blank.slips.map((slip) => (slip.type === "W2" ? { ...withoutBox16(slip), boxes: { ...withoutBox16(slip).boxes, "1": "40000.50" } } : slip));
    expect(lineOf(blank, "AL40.5b")).toBe("40001");
    expect(unhandled(blank)).toEqual([]);
    // A box left blank on the paper slip is entered as 0 at Confirm: the same as a box 16 not entered.
    const zero = golden("al-single-wages-interest");
    zero.slips = zero.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "16": "0" } } : slip));
    expect(lineOf(zero, "AL40.5b")).toBe("40000");
    expect(unhandled(zero)).toEqual([]);
    // One Alabama W-2 with box 16 and one without: no sum picks out the blank one's box 1, so Taxi asks for box 16.
    const mixed = golden("al-single-wages-interest");
    mixed.slips = [...mixed.slips, withoutBox16({ id: "p1-w2-1", person: "p1", type: "W2", issuer: "Example Freight", boxes: { "1": "1000", "4": "62", "5": "1000", "6": "14.50", "15": "AL", "16": "1000" } })];
    refusedOnce(
      mixed,
      W2_MIXED,
    );
    // The same with the blank box 16 entered as 0.
    const mixedZero = golden("al-single-wages-interest");
    mixedZero.slips = [...zero.slips, { id: "p1-w2-1", person: "p1", type: "W2", issuer: "Example Freight", boxes: { "1": "1000", "4": "62", "5": "1000", "6": "14.50", "15": "AL", "16": "1000" } }];
    refusedOnce(
      mixedZero,
      W2_MIXED,
    );
  });

  it("adds the taxable dependent care benefits (Form 1040, line 1e), which no Form W-2 box holds, on Part I, line 7, once for the return (tax check SUG-12663, B)", () => {
    // $5,000 of benefits in box 10 for $3,300 of care: Alabama excludes them as the federal return does (40-18-14(a)(3)l,
    // IRC 129), so the $1,700 the federal return taxes is Alabama income too. Line 5b is Schedule W-2's line 18 alone; the
    // benefits are "items not included in 'State wages' box on W-2 forms" ([BK] p. 8, line 7).
    const input = moved("care-benefits-taxable");
    expect(lineOf(input, "F1040.1e")).toBe("1700");
    expect(lineOf(input, "AL40.5b")).toBe("48000");
    expect([lineOf(input, "AL40P1.7"), lineOf(input, "AL40P1.8"), lineOf(input, "AL40.7")]).toEqual(["1700", "1700", "1700"]);
    expect(lineOf(input, "AL40.10")).toBe("49700");
    // Still Alabama gross income, for the filing requirement.
    expect(Number(lineOf(input, "AL.grossIncome")) - Number(lineOf(input, "AL40.5b")) - Number(lineOf(input, "AL40.6"))).toBe(1700);
    // On a joint return line 1e is the couple's, on the return of the person preparing, and counted once: $6,000 of
    // benefits for $3,000 of care.
    const joint = moved("care-joint-two-children");
    joint.slips = joint.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "6000" } } : slip));
    joint.family = { ...joint.family, dependants: joint.family.dependants.map((each, index) => ({ ...each, answers: { ...each.answers, careExpenses: index === 0 ? "2000" : "1000" } })) };
    const benefits = lineOf(joint, "F1040.1e");
    expect(Number(benefits)).toBeGreaterThan(0);
    expect(lineOf(joint, "AL40.5b")).toBe(String(60000 + 25000));
    expect(lineOf(joint, "AL40P1.7")).toBe(benefits);
    expect(lineOf(joint, "AL40.5b", "p2")).toBe("0");
    expect(lineOf(joint, "AL40P1.7", "p2")).toBe("0");
  });

  it("refuses each of Alabama's yes-or-no refusals once for the return, the person's answer or the spouse's on a joint return (R-AL1 to R-AL6)", () => {
    const questions = ["alOtherAdditions", "alOtherExclusions", "alOtherAdjustments", "alOtherItemized", "alOtherCredits", "alOtherDependants"] as const;
    questions.forEach((question, at) => {
      const reason = R[(at + 1) as 1 | 2 | 3 | 4 | 5 | 6];
      refusedOnce(golden("al-single-wages-interest", { p1: { [question]: true } }), reason);
      // On a joint return, the spouse's Yes refuses the one joint return, said once.
      const spouse = golden("al-joint-children", { p2: { [question]: true } });
      refusedOnce(spouse, reason);
      expect(unhandled(spouse, "p2")).toEqual([]);
      refusedOnce(golden("al-joint-children", { p1: { [question]: true }, p2: { [question]: true } }), reason);
    });
  });

  it("refuses foreign tax paid (R-AL7), the person's or the spouse's on a joint return", () => {
    const input = golden("al-single-wages-interest");
    input.slips = input.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "6": "5" } } : slip));
    refusedOnce(input, R[7]);
    const joint = golden("al-joint-children");
    joint.slips = [...joint.slips, { id: "p2-div-0", person: "p2", type: "DIV", issuer: "Example Fund", boxes: { "1A": "100", "7": "3" } }];
    joint.answers = { ...joint.answers, p2: { ...joint.answers.p2, hasDividends: true } };
    refusedOnce(joint, R[7]);
  });

  it("refuses a Schedule 3-A take-back (R-AL8) and a foreign earned income exclusion (R-AL9)", () => {
    refusedOnce(golden("al-public-benefit-refused"), R[8]);
    expect(lineOf(golden("al-public-benefit-refused"), "F1040.32b")).not.toBe("0");
    // Someone back in Alabama by December 31 with a Form 2555 (federally refused too, for part of the year): Alabama's
    // own refusal is said beside the federal one.
    const feie = golden("moved-to-us-feie-part-year-refused");
    feie.people = feie.people.map((person) => ({ ...person, province: "AL" }));
    feie.answers = { p1: { ...feie.answers.p1, livedInStateAllYear: true } };
    expect(lineOf(feie, "F2555.45")).toBe("40000");
    expect(unhandled(feie)).toContain(R[9]);
    expect(lineOf(feie, "AL40.17")).toBeNull();
  });

  it("refuses a joint return of spouses who weren't living together on December 31 (R-AL10), asking only the person preparing", () => {
    refusedOnce(golden("al-joint-children", { p1: { alApartDec31: true } }), R[10]);
    expect(asked(golden("al-joint-children"))).toContain("alApartDec31");
    expect(asked(golden("al-joint-children"), "p2")).not.toContain("alApartDec31");
    expect(asked(golden("al-single-wages-interest"))).not.toContain("alApartDec31");
    expect(asked(golden("al-married-filing-separately"))).not.toContain("alApartDec31");
  });

  it("refuses a joint return where either spouse has no social security number (R-AL11), but not one whose number isn't valid for work", () => {
    refusedOnce(golden("al-joint-itin-spouse-refused"), R[11]);
    refusedOnce(golden("al-joint-itin-filer-refused"), R[11]);
    for (const tin of ["itin", "renewing", "applying", "none"]) {
      refusedOnce(golden("al-joint-children", { p2: { hasValidSSN: false, tin } }), R[11]);
      refusedOnce(golden("al-joint-children", { p1: { hasValidSSN: false, tin } }), R[11]);
    }
    expect(unhandled(golden("al-joint-ssn-not-valid-for-work"))).toEqual([]);
    expect(lineOf(golden("al-joint-ssn-not-valid-for-work"), "AL40.35")).toBe("197");
    // Filing alone with an ITIN, the return is prepared.
    expect(unhandled(golden("al-itin-filer"))).toEqual([]);
  });

  it("refuses qualified overtime (R-AL12) by the answer, by code TT and by the spouse's, whatever the federal deduction", () => {
    refusedOnce(golden("al-overtime-single"), R[12]);
    // The answer alone (no code TT), married filing separately: the other spouse's return is prepared.
    const separate = golden("al-overtime-separate-refused");
    refusedOnce(separate, R[12]);
    expect(unhandled(separate, "p2")).toEqual([]);
    expect(lineOf(separate, "S1A.14c")).toBe("0");
    // Code TT alone, an ITIN filer whose federal deduction is 0.
    refusedOnce(golden("al-overtime-itin-refused"), R[12]);
    expect(lineOf(golden("al-overtime-itin-refused"), "S1A.14c")).toBe("0");
    // Only the spouse has overtime, on a joint return.
    refusedOnce(golden("al-overtime-spouse-joint-refused"), R[12]);
    // No overtime: the same return is prepared.
    const none = golden("al-tips-server");
    expect(unhandled(none)).toEqual([]);
    expect(lineOf(none, "AL.ownOvertime")).toBe("0");
  });

  it("refuses what every state's return refuses, in Alabama's words, and a Canadian employer's wages", () => {
    const partYear = golden("al-single-wages-interest", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Alabama all of 2026: you file Form 40 (part-year resident) or Form 40NR, which Taxi doesn't prepare"]);
    expect(lineOf(partYear, "AL40.17")).toBeNull();
    const otherState = golden("al-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "GA" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Schedule CR) on your Alabama return");
    // Alabama has no reciprocity agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
    const twoStates = golden("al-joint-children");
    twoStates.people = twoStates.people.map((person) => (person.role === "spouse" ? { ...person, province: "GA" } : person));
    expect(unhandled(twoStates).join("\n")).toContain("One of you lived in another state on December 31: with a joint federal return, your Alabama return is then Form 40 (part-year resident) or Form 40NR");
    expect(alabama.partYearForm).toBe("Form 40 (part-year resident) or Form 40NR");
    // Back in Alabama by December 31, with wages from a Canadian employer (no W-2) and the Canadian tax on them: Alabama
    // takes wages from box 16 alone, and its credit for the foreign tax (Schedule OC, Section B) isn't worked out (R-AL7).
    const canada = moved("moved-to-us-canadian-wages-before-move");
    expect(unhandled(canada)).toEqual([
      "Your wages from a Canadian employer, entered under Income from Canada, aren't on a Form W-2: Taxi's Alabama return takes wages from box 16 of the Forms W-2 alone, and doesn't add them",
      R[7],
    ]);
    expect(lineOf(canada, "AL40.17")).toBeNull();
  });

  it("takes income from Canada of someone in Alabama all year (SUG-11455): interest and dividends from the federal return, a Canadian employer's wages and Canada's tax refused", () => {
    const card = (amounts: Answers): Answers => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
    });
    const base = golden("al-single-wages-interest");
    expect(asked(base)).toContain("hasForeignIncomeOrFunds");
    // Interest and dividends paid in Canada are on Form 1040, lines 2b and 3b, and so on Form 40, line 6.
    const investments = golden("al-single-wages-interest", { p1: card({ canadianInterest: "1000", canadianDividends: "500", canadianQualifiedDividends: "500" }) });
    expect(unhandled(investments)).toEqual([]);
    expect(Number(lineOf(investments, "AL40.6")) - Number(lineOf(base, "AL40.6"))).toBe(1500);
    // Canada's 15% on the dividends: Alabama may credit it (Schedule OC, Section B), which Taxi doesn't work out (R-AL7).
    refusedOnce(golden("al-single-wages-interest", { p1: card({ canadianDividends: "500", canadianQualifiedDividends: "500", canadianInvestmentTax: "75" }) }), R[7]);
    // A Canadian employer's wages, which no W-2 shows, and the spouse's on a joint return.
    const wagesOnly = "Your wages from a Canadian employer, entered under Income from Canada, aren't on a Form W-2: Taxi's Alabama return takes wages from box 16 of the Forms W-2 alone, and doesn't add them";
    refusedOnce(golden("al-single-wages-interest", { p1: card({ canadianWages: "6000" }) }), wagesOnly);
    refusedOnce(golden("al-joint-children", { p2: card({ canadianWages: "6000" }) }), wagesOnly.replace("Your wages", "Your spouse's wages"));
  });

  it("asks about the filing requirement's amounts by Alabama filing status: each amount less $1 is under it, the amount itself is required", () => {
    const at = (name: string, personId: string, amount: number) => lineOf(wages(golden(name), personId, amount), "AL.required", personId);
    // Single: $4,500 (al-dependent-student, a W-2 alone).
    expect(at("al-dependent-student", "p1", 4499)).toBe("0");
    expect(at("al-dependent-student", "p1", 4500)).toBe("1");
    // Head of family: $8,200 (al-eic-two-children).
    expect(lineOf(wages(golden("al-eic-two-children"), "p1", 8200), "AL.status")).toBe("4");
    expect(at("al-eic-two-children", "p1", 8199)).toBe("0");
    expect(at("al-eic-two-children", "p1", 8200)).toBe("1");
    // Married filing separately: $5,750 (al-separate-standard-at-17749's first spouse).
    expect(lineOf(wages(golden("al-separate-standard-at-17749"), "p1", 5750), "AL.status")).toBe("3");
    expect(at("al-separate-standard-at-17749", "p1", 5749)).toBe("0");
    expect(at("al-separate-standard-at-17749", "p1", 5750)).toBe("1");
    // Married filing jointly: $11,500, both spouses' income together (al-joint-children, the second spouse's W-2 gone).
    const joint = (amount: number) => {
      const input = wages(golden("al-joint-children"), "p1", amount);
      input.slips = input.slips.filter((slip) => slip.person !== "p2");
      input.answers = { ...input.answers, p2: { ...input.answers.p2, hasWages: false } };
      return lineOf(input, "AL.required");
    };
    expect(joint(11499)).toBe("0");
    expect(joint(11500)).toBe("1");
    // A sale on a Form 1099-B always counts, as a gain may be netted against a loss.
    expect(lineOf(golden("al-capital-loss-separate"), "AL.required")).toBe("1");
  });

  it("says when Alabama doesn't require the return, and files it all the same", () => {
    const under = wages(golden("al-dependent-student"), "p1", 4499);
    expect(notesOf(rules, new Evaluation(rules, under), "p1", "finish")).toContain(
      "Alabama's filing requirement doesn't ask you to file Form 40 for 2026: Taxi prepared it all the same. File it to get back Alabama tax withheld, or a refundable Alabama credit, on it",
    );
    expect(notesOf(rules, new Evaluation(rules, golden("al-single-wages-interest")), "p1", "finish").join("\n")).not.toContain("filing requirement");
  });

  it("gives Alabama's filing status: a married head of household files separately, a qualifying surviving spouse single, head of family only through someone Alabama counts", () => {
    expect(lineOf(golden("al-married-hoh"), "AL.status")).toBe("3");
    expect(lineOf(golden("al-qss-single"), "AL.status")).toBe("1");
    expect(lineOf(golden("al-hoh-two-children"), "AL.status")).toBe("4");
    // A foster child makes a federal head of household, but is neither an Alabama dependent nor a head of family's
    // qualifying person ([BK] p. 10): single, with no dependent exemption.
    const foster = golden("al-hoh-two-children");
    foster.family = { ...foster.family, dependants: foster.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, relationship: "foster" } })) };
    expect(lineOf(foster, "US.hoh")).toBe("1");
    expect(lineOf(foster, "AL.status")).toBe("1");
    expect(lineOf(foster, "AL40P3.1")).toBe("0");
    expect(lineOf(foster, "AL40.13")).toBe("1500");
    // An unmarried child whose support the filer didn't pay over half of: still head of family (test 2(a)), not a dependent.
    const child = golden("al-hoh-two-children");
    child.family = { ...child.family, dependants: child.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, supportedByYou: false, childMarried: false } })) };
    expect(lineOf(child, "AL.status")).toBe("4");
    expect(lineOf(child, "AL40P3.1")).toBe("0");
    // A grandchild, niece or nephew (one answer) in the same place: a grandchild would count, a niece or nephew wouldn't.
    const descendant = golden("al-hoh-two-children");
    descendant.family = {
      ...descendant.family,
      dependants: descendant.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, relationship: "descendant", supportedByYou: false, childMarried: false } })),
    };
    refusedOnce(
      descendant,
      HOF_OPEN,
    );
    // A dependent parent whose main home the filer kept up makes them head of family without living with them, as it
    // makes them head of household federally ([BK] p. 6, test 1: "Your parent did not have to live with you"; r.
    // 810-3-19-.02(1)(a)2.(ii)(III)): al-hoh-parent-elsewhere, tax check SUG-12402 M2, without paidHalfOfHome.
    const parent = golden("al-hoh-parent-elsewhere");
    expect([lineOf(parent, "US.hoh"), lineOf(parent, "AL.status"), lineOf(parent, "AL40.13")]).toEqual(["1", "4", "3000"]);
    expect(unhandled(parent)).toEqual([]);
    expect(asked(parent)).not.toContain("paidHalfOfHome");
    // Children at home, in a home the filer didn't pay over half the cost of, don't make them head of family ([BK] p. 6,
    // test 1: a home you kept up), but the parent elsewhere does, alone.
    const home = golden("al-hoh-two-children", { p1: { paidHalfOfHome: false } });
    home.family = { ...home.family, dependants: [...home.family.dependants, { ...parent.family.dependants[0]!, id: "d9" }] };
    expect([lineOf(home, "US.hoh"), lineOf(home, "AL.status")]).toEqual(["1", "4"]);
    expect(unhandled(home)).toEqual([]);
    // Without the parent, those children in a home the filer didn't keep up: single, as before.
    const alone = golden("al-hoh-two-children", { p1: { paidHalfOfHome: false } });
    expect(lineOf(alone, "AL.status")).toBe("1");
    // A married child released to the other parent (Form 8332) makes the filer head of family ([BK] p. 6, test 2(b); r.
    // 810-3-19-.02(1)(a)2.(ii)(II)(A)), not as a dependent: al-hoh-married-child-released, tax check SUG-12402 M4. Not
    // released, a married child who isn't the filer's dependent doesn't.
    const released = golden("al-hoh-married-child-released");
    expect(["US.hoh", "AL.status", "AL40.13", "AL40P3.1"].map((id) => lineOf(released, id))).toEqual(["1", "4", "3000", "0"]);
    expect(lineOf(released, "DEP.alHofPerson", "d1")).toBe("1");
    expect(unhandled(released)).toEqual([]);
    // The same child not released, whose support the filer didn't pay over half of: still the filer's federal dependent
    // and head of household's qualifying child, but no Alabama dependent, so not a married child Alabama counts: single.
    const kept = golden("al-hoh-married-child-released");
    kept.family = { ...kept.family, dependants: kept.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, releasedToOther: false, supportedByYou: false } })) };
    expect(["US.hoh", "DEP.hohQualifying", "DEP.alDependant", "DEP.alHofPerson"].map((id) => lineOf(kept, id, id.startsWith("DEP.") ? "d1" : "p1"))).toEqual(["1", "1", "0", "0"]);
    expect(lineOf(kept, "AL.status")).toBe("1");
    expect(unhandled(kept)).toEqual([]);
    // As Alabama dependents, they count either way.
    const supported = golden("al-hoh-two-children");
    supported.family = { ...supported.family, dependants: supported.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, relationship: "descendant" } })) };
    expect(unhandled(supported)).toEqual([]);
    expect(lineOf(supported, "AL.status")).toBe("4");
    expect(lineOf(supported, "AL40P3.1")).toBe("2");
  });

  it("asks the support question of a federal qualifying child on an Alabama return, and counts a dependent only with a Yes", () => {
    const no = golden("al-hoh-two-children");
    no.family = { ...no.family, dependants: no.family.dependants.map((each, at) => (at === 0 ? { ...each, answers: { ...each.answers, supportedByYou: false } } : each)) };
    expect(lineOf(no, "AL40P3.1")).toBe("1");
    expect(lineOf(no, "AL40.14")).toBe("500");
    // Unanswered, the question is missing: the return waits for it.
    const unanswered = golden("al-hoh-two-children");
    unanswered.family = {
      ...unanswered.family,
      dependants: unanswered.family.dependants.map((each) => ({ ...each, answers: Object.fromEntries(Object.entries(each.answers ?? {}).filter(([key]) => key !== "supportedByYou")) })),
    };
    expect(new Evaluation(rules, unanswered).line("p1", "AL40P3.1").status).toBe("missing");
    // In Florida, nobody asks: the federal return is complete without it.
    const florida = golden("al-hoh-two-children");
    florida.people = florida.people.map((person) => ({ ...person, province: "FL" }));
    florida.slips = florida.slips.map((slip) => ({ ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => !["15", "16", "17"].includes(box))) }));
    florida.family = { ...florida.family, dependants: unanswered.family.dependants };
    for (const id of ["F1040.24", "F1040.34", "F1040.37"]) expect(new Evaluation(rules, florida).line("p1", id).status, id).toBe("complete");
    expect(new Evaluation(rules, florida).line("p1", "AL40P3.1").value?.toString()).toBe("0");
  });

  it("makes spouses filing separately take the same deduction, unless they lived apart all year (40-18-15(d))", () => {
    // Both returns here: together, both standard deductions cost less ($593 + $1,848) than both itemizing ($648 +
    // $1,803), though the second spouse alone would itemize.
    const both = new Evaluation(rules, golden("al-separate-standard-at-17749"));
    expect(["AL.taxIfItemized", "AL.taxIfStandard"].map((id) => both.line("p1", id).value?.toString())).toEqual(["648", "593"]);
    expect(["AL.taxIfItemized", "AL.taxIfStandard"].map((id) => both.line("p2", id).value?.toString())).toEqual(["1803", "1848"]);
    expect(["p1", "p2"].map((id) => both.line(id, "AL.itemizes").value?.toString())).toEqual(["0", "0"]);
    // A tie itemizes: with other Alabama 529 contributions, itemizing costs the first spouse $50 ($758 against $708)
    // and saves the second $50 ($1,798 against $1,848).
    const tie = golden("al-separate-standard-at-17749", { p1: { al529: "20" }, p2: { al529: "35" } });
    const tied = new Evaluation(rules, tie);
    expect(["AL40.10", "AL.taxIfItemized", "AL.taxIfStandard"].map((id) => tied.line("p1", id).value?.toString())).toEqual(["19980", "758", "708"]);
    expect(["AL40.10", "AL.taxIfItemized", "AL.taxIfStandard"].map((id) => tied.line("p2", id).value?.toString())).toEqual(["44965", "1798", "1848"]);
    expect(["p1", "p2"].map((id) => tied.line(id, "AL.itemizes").value?.toString())).toEqual(["1", "1"]);
    expect(["p1", "p2"].map((id) => tied.line(id, "AL40.17").value?.toString())).toEqual(["758", "1798"]);
    // The app's choice (decide.ts) keeps the same: neither option does better on the two returns together.
    const decided = decide(rules, golden("al-separate-standard-at-17749"));
    expect(["p1", "p2"].map((id) => decided.line(id, "AL.itemizes").value?.toString())).toEqual(["0", "0"]);
    // Living apart all year, each takes the larger: the second spouse itemizes. Both must say so.
    const apart = golden("al-separate-standard-at-17749", { p1: { livedApartAllYear: true }, p2: { livedApartAllYear: true } });
    expect(["p1", "p2"].map((id) => lineOf(apart, "AL.itemizes", id))).toEqual(["0", "1"]);
    const oneSays = golden("al-separate-standard-at-17749", { p1: { livedApartAllYear: true } });
    expect(["p1", "p2"].map((id) => lineOf(oneSays, "AL.itemizes", id))).toEqual(["0", "0"]);
    // The spouse's return not here: their own choice binds (al-married-hoh-spouse-standard), unless apart all year
    // (al-married-hoh), or they file no Alabama return.
    expect(lineOf(golden("al-married-hoh-spouse-standard"), "AL.itemizes")).toBe("0");
    expect(lineOf(golden("al-married-hoh-spouse-standard", { p1: { alSpouseDeduction: "itemized" } }), "AL.itemizes")).toBe("1");
    expect(lineOf(golden("al-married-hoh-spouse-standard", { p1: { alSpouseDeduction: "noReturn" } }), "AL.itemizes")).toBe("1");
    expect(lineOf(golden("al-married-hoh"), "AL.itemizes")).toBe("1");
    expect(asked(golden("al-married-hoh"))).not.toContain("alSpouseDeduction");
    expect(asked(golden("al-married-hoh-spouse-standard"))).toContain("alSpouseDeduction");
    expect(asked(golden("al-separate-standard-at-17749"))).not.toContain("alSpouseDeduction");
    // The spouse's return here, as a Georgia resident who may file Alabama's Form 40NR: their Alabama return is prepared
    // elsewhere, so their choice binds as well.
    const georgia = golden("al-separate-standard-at-17749");
    georgia.people = georgia.people.map((person) => (person.role === "spouse" ? { ...person, province: "GA" } : person));
    expect(asked(georgia)).toContain("alSpouseDeduction");
    georgia.answers = { ...georgia.answers, p1: { ...georgia.answers.p1, alSpouseDeduction: "itemized" } };
    expect(lineOf(georgia, "AL.itemizes")).toBe("1");
    georgia.answers = { ...georgia.answers, p1: { ...georgia.answers.p1, alSpouseDeduction: "noReturn" } };
    expect(lineOf(georgia, "AL.itemizes")).toBe("0");
    // The couple's one choice is the person preparing's: answers that differ can't split the two returns.
    const split = golden("al-separate-standard-at-17749", { p1: { alItemizeTogether: "itemize" }, p2: { alItemizeTogether: "standard" } });
    expect(["p1", "p2"].map((id) => lineOf(split, "AL.itemizes", id))).toEqual(["1", "1"]);
  });

  it("caps property taxes as the federal return does for the person: a married head of household unmarried under IRC 7703(b) has the full cap, a separate return half of it after the reduction (tax check SUG-12663, C)", () => {
    // Lived apart all year (IRC 7703(b)): married filing separately in Alabama, but §164's full cap, as 40-18-15(a)(3)f
    // follows it, with Alabama AGI.
    const caps = (input: EngineInput) => ["AL.status", "SA.saltLimit", "AL.saltCap", "ALSA.5"].map((id) => lineOf(input, id));
    expect(caps(golden("al-married-hoh-property-tax-over-separate-cap"))).toEqual(["3", "40400", "40400", "30000"]);
    // A head of household only through a nonresident-alien spouse, and a federal separate return: the separate cap.
    const nra = { livedApartLastSixMonths: false, spouseNonresidentAlien: true, livedApartAllYear: false, alSpouseDeduction: "noReturn" };
    expect(caps(golden("al-married-hoh-property-tax-over-separate-cap", { p1: nra }))).toEqual(["3", "20200", "20200", "20200"]);
    const separate = { livedApartLastSixMonths: false, livedApartAllYear: false, alSpouseDeduction: "itemized" };
    expect(lineOf(golden("al-married-hoh-property-tax-over-separate-cap", { p1: separate }), "US.separate")).toBe("1");
    expect(caps(golden("al-married-hoh-property-tax-over-separate-cap", { p1: separate }))).toEqual(["3", "20200", "20200", "20200"]);
    // The separate cap is the federal one's with Alabama AGI: the full cap less 30% of the AGI over the separate start, at
    // least $10,000, then halved. At $300,000, half of $40,400 - $14,250; at $400,000, half the floor.
    const separateAt = (amount: number) => wages(golden("al-itemized-separate", { p1: { itemRealEstateTax: "20000" } }), "p1", amount);
    const withAgi = (input: EngineInput) => [lineOf(input, "AL40.10"), ...caps(input).slice(1)];
    expect(withAgi(separateAt(300000))).toEqual(["300000", "13075", "13075", "13075"]);
    expect(withAgi(separateAt(400000))).toEqual(["400000", "5000", "5000", "5000"]);
  });

  it("takes the tax from the Tax Table's rule: $0 under $50, $1 under $100, rows of $100 at their middle, and the continued rule from $100,000", () => {
    // The wages that leave this taxable income, from a case's single W-2: al-dependent-student's below $1,000 (its
    // standard deduction and exemption, $4,500, and no federal tax), al-single-wages-interest's near $100,000.
    const tax = (taxable: number, name = taxable < 1000 ? "al-dependent-student" : "al-single-wages-interest") => {
      const base = golden(name);
      const at = (w: number) => Number(lineOf(wages(base, "p1", w), "AL40.16"));
      let w = taxable + 4500;
      for (let i = 0; i < 30 && at(w) !== taxable; i++) w += Math.max(-2000, Math.min(2000, Math.round((taxable - at(w)) * 1.2))) || (taxable > at(w) ? 1 : -1);
      for (let step = -40; step <= 40 && at(w) !== taxable; step++) if (at(w + step) === taxable) w += step;
      return [lineOf(wages(base, "p1", w), "AL40.16"), lineOf(wages(base, "p1", w), "AL40.17")];
    };
    expect(tax(49)).toEqual(["49", "0"]);
    expect(tax(50)).toEqual(["50", "1"]);
    expect(tax(99)).toEqual(["99", "1"]);
    // $100 to $200: 2% of $150, $3.
    expect(tax(100)).toEqual(["100", "3"]);
    // $16,000 to $16,100: $10 + $100 + 5% of $13,050 = $762.50, so $763 ([BK]'s table).
    expect(tax(16050)).toEqual(["16050", "763"]);
    // $99,999 is in the last row: $4,957.50, so $4,958; $100,000 and over: 5% more plus $4,958.
    expect(tax(99999)).toEqual(["99999", "4958"]);
    expect(tax(100000)).toEqual(["100000", "4958"]);
    expect(tax(100010)).toEqual(["100010", "4959"]);
    // Married filing jointly: the joint column, $723 for $16,000 to $16,100 (al-joint-children's own $101,777: $5,007).
    expect(lineOf(golden("al-joint-children"), "AL40.16")).toBe("101777");
    expect(lineOf(golden("al-joint-children"), "AL40.17")).toBe("5007");
  });

  it("limits the IRA deduction with Alabama adjusted gross income, not the federal modified AGI", () => {
    // al-ira-hsa-single: covered by a plan, modified AGI $82,437 in the phase-out from $81,000, both returns $7,370.
    expect(lineOf(golden("al-ira-hsa-single"), "AL40P2.1")).toBe("7370");
    expect(lineOf(golden("al-ira-hsa-single"), "S1.20")).toBe("7370");
    // An Alabama 529 contribution of $5,000 lowers Alabama AGI below $81,000: the whole contribution, $8,000, while the
    // federal deduction stays $7,370.
    const lower = golden("al-ira-hsa-single", { p1: { al529: "5000" } });
    expect(lineOf(lower, "AL.iraMagi")).toBe("77437");
    expect(lineOf(lower, "AL40P2.1")).toBe("8000");
    expect(lineOf(lower, "S1.20")).toBe("7370");
  });

  it("deducts car loan interest with Alabama AGI, $200 less for each $1,000 or part over $100,000", () => {
    // al-car-loan-single: Alabama AGI $60,000, the whole interest.
    const base = golden("al-car-loan-single");
    const interest = lineOf(base, "ALSA.11c");
    expect(Number(interest)).toBeGreaterThan(0);
    const over = (amount: number) => lineOf(wages(base, "p1", amount), "ALSA.11c");
    const agi = (amount: number) => lineOf(wages(base, "p1", amount), "AL40.10");
    // Find the wages that put Alabama AGI at $100,000, then $1 and $1,001 over.
    const extra = 100000 - Number(agi(60000));
    expect(agi(60000 + extra)).toBe("100000");
    expect(over(60000 + extra)).toBe(interest);
    expect(over(60000 + extra + 1)).toBe(String(Number(interest) - 200));
    expect(over(60000 + extra + 1001)).toBe(String(Number(interest) - 400));
  });

  it("deducts long-term care premiums in full on line 26 and leaves them out of line 1, both spouses' on a joint return", () => {
    // al-itemized-long-term-care: $4,000 of premiums in $12,000 of medical expenses. Line 1 is the $8,000 left, under the
    // 4% floor ($10,000), and line 26 the $4,000, in full.
    const input = golden("al-itemized-long-term-care");
    expect(["SA.1", "ALSA.1", "ALSA.4", "ALSA.26"].map((id) => lineOf(input, id))).toEqual(["12000", "8000", "0", "4000"]);
    // Each spouse's premiums: hers alone, then his alone.
    expect(lineOf(golden("al-itemized-long-term-care", { p2: { itemLongTermCare: "0" } }), "ALSA.26")).toBe("3000");
    expect(lineOf(golden("al-itemized-long-term-care", { p1: { itemLongTermCare: "0" } }), "ALSA.26")).toBe("1000");
    // Without premiums, all $12,000 is line 1's, $2,000 over the floor: $2,000 less deducted than with them.
    const none = golden("al-itemized-long-term-care", { p1: { itemLongTermCare: "0" }, p2: { itemLongTermCare: "0" } });
    expect(["ALSA.1", "ALSA.4", "ALSA.26", "ALSA.27"].map((id) => lineOf(none, id))).toEqual(["12000", "2000", "0", "53675"]);
    expect(lineOf(input, "ALSA.27")).toBe("55675");
    // The federal return keeps them in its medical expenses, as before.
    expect(lineOf(input, "F1040.12e")).toBe(lineOf(none, "F1040.12e"));
    // Separate returns: each spouse's own, on their own Form 40.
    const separate = golden("al-itemized-separate", { p2: { itemLongTermCare: "1000" } });
    expect(["ALSA.1", "ALSA.26"].map((id) => lineOf(separate, id, "p2"))).toEqual(["3500", "1000"]);
    expect(["ALSA.1", "ALSA.26"].map((id) => lineOf(separate, id, "p1"))).toEqual(["0", "0"]);
  });

  it("deducts on line 26 the premiums above the federal limit too, each person's own answer, both spouses' on a joint return (tax check SUG-12402, M1)", () => {
    // al-itemized-long-term-care-over-limit: $930 of each spouse's premiums in their medical expenses, the federal limit
    // at 47 and 46, and $2,070 and $70 above it. Line 1 leaves out the $1,860; line 26 takes all $4,000.
    const over = golden("al-itemized-long-term-care-over-limit");
    expect(["SA.1", "ALSA.1", "ALSA.26", "ALSA.27", "AL40.17"].map((id) => lineOf(over, id))).toEqual(["9860", "8000", "4000", "55675", "7753"]);
    // Without the new answers line 26 is the $1,860 in the medical expenses alone, and the tax $107 more.
    const within = golden("al-itemized-long-term-care-over-limit", { p1: { alLongTermCareOverLimit: "0" }, p2: { alLongTermCareOverLimit: "0" } });
    expect(["ALSA.26", "ALSA.27", "AL40.17"].map((id) => lineOf(within, id))).toEqual(["1860", "53535", "7860"]);
    // Each spouse's own: hers alone, then his alone.
    expect(lineOf(golden("al-itemized-long-term-care-over-limit", { p2: { alLongTermCareOverLimit: "0" } }), "ALSA.26")).toBe("3930");
    expect(lineOf(golden("al-itemized-long-term-care-over-limit", { p1: { alLongTermCareOverLimit: "0" } }), "ALSA.26")).toBe("1930");
    // Rounded once, the sum of the answers: $1,860 + $2,070.25 + $70.25 is $4,000.50, so $4,001 (each rounded alone, $4,000).
    expect(lineOf(golden("al-itemized-long-term-care-over-limit", { p1: { alLongTermCareOverLimit: "2070.25" }, p2: { alLongTermCareOverLimit: "70.25" } }), "ALSA.26")).toBe("4001");
    // The amount above the limit isn't in the medical expenses, so it is never checked against them, nor taken from line 1.
    const large = golden("al-itemized-long-term-care-over-limit", { p2: { alLongTermCareOverLimit: "5000" } });
    expect(unhandled(large)).toEqual([]);
    expect(["ALSA.1", "ALSA.26"].map((id) => lineOf(large, id))).toEqual(["8000", "8930"]);
    // Separate returns: each spouse's own, on their own Form 40.
    const separate = golden("al-itemized-separate", { p2: { itemLongTermCare: "1000", alLongTermCareOverLimit: "500" } });
    expect(["ALSA.1", "ALSA.26"].map((id) => lineOf(separate, id, "p2"))).toEqual(["3500", "1500"]);
    expect(lineOf(separate, "ALSA.26", "p1")).toBe("0");
  });

  it("asks for the premiums above the federal limit only of someone with premiums in their medical expenses on an Alabama return, with the limits and Alabama's requirements", () => {
    const over = golden("al-itemized-long-term-care-over-limit");
    expect(asked(over, "p1")).toContain("alLongTermCareOverLimit");
    expect(asked(over, "p2")).toContain("alLongTermCareOverLimit");
    expect(asked(golden("al-itemized-long-term-care-over-limit", { p2: { itemLongTermCare: "0" } }), "p2")).not.toContain("alLongTermCareOverLimit");
    expect(asked(golden("al-itemized-joint"))).not.toContain("alLongTermCareOverLimit");
    expect(asked(golden("al-single-wages-interest"))).not.toContain("alLongTermCareOverLimit");
    // Not on a New York return, which reads itemLongTermCare too.
    expect(asked(golden("ny-itemized-long-term-care"))).toContain("itemLongTermCare");
    expect(asked(golden("ny-itemized-long-term-care"))).not.toContain("alLongTermCareOverLimit");
    const question = rules.questions.get("alLongTermCareOverLimit")!;
    expect(question.ask).toBe("Long-term care insurance premiums you paid in 2026 above the federal limit for your age");
    // Rev. Proc. 2025-32 §3.27, by age at the end of 2026.
    for (const limit of ["40 or younger, $500", "41 to 50, $930", "51 to 60, $1,860", "61 to 70, $4,960", "over 70, $6,200"]) expect(question.help).toContain(limit);
    expect(question.help).toContain("the part you didn't include in your medical expenses");
    // L6: Alabama's own requirements for the insurance.
    expect(question.help).toContain("meets Alabama's requirements (your insurer can tell you)");
    expect(rules.questions.get("itemLongTermCare")!.help).toContain("meets Alabama's requirements (your insurer can tell you)");
  });

  it("refuses long-term care premiums more than the medical expenses they are part of, for each spouse", () => {
    const reason = "Your premiums for long-term care insurance are more than your medical and dental expenses: they are a part of them. Check the amount on Deductions";
    refusedOnce(golden("al-itemized-long-term-care", { p1: { itemLongTermCare: "10000.01" } }), reason);
    expect(unhandled(golden("al-itemized-long-term-care", { p1: { itemLongTermCare: "10000" } }))).toEqual([]);
    refusedOnce(
      golden("al-itemized-long-term-care", { p2: { itemLongTermCare: "2000.01" } }),
      "Your spouse's premiums for long-term care insurance are more than your spouse's medical and dental expenses: they are a part of them. Check the amount on Deductions",
    );
    refusedOnce(golden("al-itemized-separate", { p2: { itemLongTermCare: "4500.01" } }), reason, "p2");
    // The federal return stays complete.
    expect(new Evaluation(rules, golden("al-itemized-long-term-care", { p1: { itemLongTermCare: "10000.01" } })).line("p1", "F1040.24").status).toBe("complete");
  });

  it("asks about long-term care premiums of an Alabama itemizer with medical expenses, and of New York's, no one else", () => {
    const elsewhere = (input: EngineInput, province: string): EngineInput => ({ ...input, people: input.people.map((person) => ({ ...person, province })) });
    // Each spouse of a joint Alabama return who itemizes medical expenses.
    const joint = golden("al-itemized-long-term-care");
    expect(asked(joint, "p1")).toContain("itemLongTermCare");
    expect(asked(joint, "p2")).toContain("itemLongTermCare");
    // Not a spouse without medical expenses, or who doesn't itemize.
    expect(asked(golden("al-itemized-separate"), "p1")).not.toContain("itemLongTermCare");
    expect(asked(golden("al-itemized-separate"), "p2")).toContain("itemLongTermCare");
    expect(asked(golden("al-itemized-long-term-care", { p2: { hasItemized: false } }), "p2")).not.toContain("itemLongTermCare");
    // New York's case, as before.
    expect(asked(golden("ny-itemized-long-term-care"))).toContain("itemLongTermCare");
    // The same returns in another state: not asked.
    for (const state of ["TX", "GA", "CA"]) {
      expect(asked(elsewhere(joint, state), "p1"), state).not.toContain("itemLongTermCare");
      expect(asked(elsewhere(golden("ny-itemized-long-term-care"), state)), state).not.toContain("itemLongTermCare");
    }
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("al-single-wages-interest"));
    for (const id of ["alExemptRetirement", "alAlabamaBondInterest", "alSpouseDeduction", "alApartDec31", "livedApartAllYear"]) expect(single, id).not.toContain(id);
    for (const id of ["al529", "alSeTaxPaid", "alEstimatedPayments", "alUseTax", "alOtherAdditions", "alOtherCredits"]) expect(single, id).toContain(id);
    expect(asked(golden("al-retirees-joint"))).toContain("alExemptRetirement");
    expect(asked(golden("al-freelancer-single"))).toContain("alSeTaxPaid");
    // Tax-exempt interest asks about Alabama's and the territories' bonds.
    const exempt = golden("al-single-wages-interest");
    exempt.slips = exempt.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "8": "300" } } : slip));
    expect(asked(exempt)).toContain("alAlabamaBondInterest");
    expect(lineOf(exempt, "AL40.6")).toBe("420");
    expect(lineOf(golden("al-single-wages-interest", { p1: { alAlabamaBondInterest: "100" } }), "AL40.6")).toBe("120");
    exempt.answers = { p1: { ...exempt.answers.p1, alAlabamaBondInterest: "100" } };
    expect(lineOf(exempt, "AL40.6")).toBe("320");
  });

  it("deducts the self-employment tax paid in the year for earlier years on every Alabama return, with or without a business this year (tax check SUG-12402, M3)", () => {
    // al-se-tax-prior-year: $1,413 paid in April 2026 for a business closed in 2025.
    const paid = golden("al-se-tax-prior-year");
    expect(paid.answers.p1!.hasSelfEmployment).toBe(false);
    expect(["ALSA.6", "AL40.16", "AL40.17", "AL40.35"].map((id) => lineOf(paid, id))).toEqual(["4473", "31512", "1538", "62"]);
    // Asked of each spouse on a joint return, and each one's own added.
    const joint = golden("al-joint-children");
    expect(asked(joint, "p1")).toContain("alSeTaxPaid");
    expect(asked(joint, "p2")).toContain("alSeTaxPaid");
    const both = golden("al-joint-children", { p1: { alSeTaxPaid: "100" }, p2: { alSeTaxPaid: "200" } });
    expect(Number(lineOf(both, "ALSA.6")) - Number(lineOf(joint, "ALSA.6"))).toBe(300);
    // Not asked outside Alabama.
    const texas = golden("al-single-wages-interest");
    texas.people = texas.people.map((person) => ({ ...person, province: "TX" }));
    expect(asked(texas)).not.toContain("alSeTaxPaid");
  });

  it("refuses a filer Alabama makes single whom it may treat as head of family through an unmarried child who isn't their dependent, asking no one else (tax check SUG-12402, O1; SUG-12663, A)", () => {
    const reason = "Alabama may let you file as head of family through an unmarried child or grandchild who lived with you, even one who isn't your dependent, and Taxi doesn't work that out yet, so Taxi doesn't prepare your Alabama Form 40";
    expect(asked(golden("al-single-wages-interest"))).toContain("alHofUnmarriedChild");
    refusedOnce(golden("al-single-wages-interest", { p1: { alHofUnmarriedChild: true } }), reason);
    expect(unhandled(golden("al-single-wages-interest", { p1: { alHofUnmarriedChild: false } }))).toEqual([]);
    // A federal head of household whom Alabama makes single (siblings the filer doesn't support over half aren't Alabama
    // dependants) is asked too, as test 2(a) can still make them head of family.
    expect(asked(golden("al-hoh-siblings-not-supported"))).toContain("alHofUnmarriedChild");
    refusedOnce(golden("al-hoh-siblings-not-supported", { p1: { alHofUnmarriedChild: true } }), reason);
    // Not of a filer Alabama makes head of family, a joint or separate return, a qualifying surviving spouse, or outside
    // Alabama.
    expect(asked(golden("al-hoh-two-children"))).not.toContain("alHofUnmarriedChild");
    expect(asked(golden("al-joint-children"))).not.toContain("alHofUnmarriedChild");
    expect(asked(golden("al-joint-children"), "p2")).not.toContain("alHofUnmarriedChild");
    expect(asked(golden("al-married-filing-separately"))).not.toContain("alHofUnmarriedChild");
    expect(asked(golden("al-married-filing-separately"), "p2")).not.toContain("alHofUnmarriedChild");
    expect(asked(golden("al-married-hoh"))).not.toContain("alHofUnmarriedChild");
    expect(asked(golden("al-qss-single"))).not.toContain("alHofUnmarriedChild");
    const texas = golden("al-single-wages-interest");
    texas.people = texas.people.map((person) => ({ ...person, province: "TX" }));
    expect(asked(texas)).not.toContain("alHofUnmarriedChild");
    expect(rules.questions.get("alHofUnmarriedChild")!.ask).toBe(
      "An unmarried child, stepchild, adopted child, grandchild or other descendant of yours (not a foster child), who isn't a dependent on your federal return, lived with you more than half of 2026 in a home you paid more than half the cost of keeping up",
    );
  });

  it("refuses gifts other than by cash or check that, with the cash gifts, come to more than 50% of Alabama AGI, as the federal return does with its AGI (tax check SUG-12402, L2)", () => {
    const reason = "Your gifts to charity are more than 60% (by cash or check) or 20% (other gifts) of your Alabama adjusted gross income, or more than 50% of it together with gifts other than by cash or check: Alabama may limit them and carry the rest over, which Taxi doesn't work out, so Taxi doesn't prepare your Alabama Form 40";
    // al-itemized-separate's second spouse, with $4,000 to Alabama's 529 fund: Alabama AGI $26,000, federal AGI $30,000, so
    // Alabama's 50% ($13,000) binds before the federal return's ($15,000).
    const gifts = (cash: number, noncash: number) =>
      golden("al-itemized-separate", { p2: { al529: "4000", itemCashGifts: String(cash), itemNoncashGifts: String(noncash), cashGiftsNot12f: "no" } });
    expect([lineOf(gifts(0, 0), "AL40.10", "p2"), lineOf(gifts(0, 0), "F1040.11a", "p2")]).toEqual(["26000", "30000"]);
    // No gifts other than by cash or check: only the 60% limit, so $14,000 of cash gifts is worked out.
    expect(unhandled(gifts(14000, 0), "p2")).toEqual([]);
    // $300 of other gifts with $12,700 of cash gifts is exactly 50% of Alabama AGI; $1 more is over it.
    expect(unhandled(gifts(12700, 300), "p2")).toEqual([]);
    expect(lineOf(gifts(12700, 300), "ALSA.18", "p2")).toBe(String(13000 - 130));
    refusedOnce(gifts(12701, 300), reason, "p2");
    // The cash gifts' own 60% still refuses, alone.
    refusedOnce(gifts(15601, 0), reason, "p2");
    expect(unhandled(gifts(15600, 0), "p2")).toEqual([]);
  });

  it("refuses cash gifts line 12f doesn't take that, with gifts other than by cash or check, come to more than 30% of Alabama AGI, as the federal return does with its AGI", () => {
    const reason = "Your cash gifts to a donor-advised fund, a supporting organization or another of the organizations Deductions names, with your gifts other than by cash or check, come to more than 30% of your Alabama adjusted gross income: Alabama may limit them to 30% and carry the rest over, which Taxi doesn't work out, so Taxi doesn't prepare your Alabama Form 40";
    // The same second spouse: Alabama's 30% ($7,800) binds before the federal return's ($9,000).
    const gifts = (cash: number, noncash: number, not12f: boolean) =>
      golden("al-itemized-separate", {
        p2: { al529: "4000", itemCashGifts: String(cash), itemNoncashGifts: String(noncash), cashGiftsNot12f: not12f ? "yes" : "no", ...(not12f ? { itemCashGiftsNot12f: String(cash) } : {}) },
      });
    expect(unhandled(gifts(7800, 0, true), "p2")).toEqual([]);
    expect(lineOf(gifts(7800, 0, true), "ALSA.18", "p2")).toBe(String(7800 - 130));
    refusedOnce(gifts(7801, 0, true), reason, "p2");
    // Gifts other than by cash or check count toward it too.
    expect(unhandled(gifts(7500, 300, true), "p2")).toEqual([]);
    refusedOnce(gifts(7500, 301, true), reason, "p2");
    // Cash gifts line 12f takes aren't under it.
    expect(unhandled(gifts(7801, 0, false), "p2")).toEqual([]);
    // Cash gifts over 60% of Alabama AGI by cents are left to the 60% test, which reads line 15's whole dollars: $15,600.40
    // with $0.10 of it to a donor-advised fund is line 15's $15,600, worked out.
    const cents = golden("al-itemized-separate", { p2: { al529: "4000", itemCashGifts: "15600.40", itemNoncashGifts: "0", cashGiftsNot12f: "yes", itemCashGiftsNot12f: "0.10" } });
    expect(unhandled(cents, "p2")).toEqual([]);
    expect(lineOf(cents, "ALSA.15", "p2")).toBe("15600");
    // On a joint Form 40, the spouse's gifts count with the person preparing's $400 of other gifts: Alabama AGI $240,000
    // (federal $250,000), so 30% is $72,000.
    const joint = (cash: number) =>
      golden("al-itemized-joint", {
        p1: { al529: "10000" },
        p2: { hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemNoncashGifts: "0", itemCashGifts: String(cash), cashGiftsNot12f: "yes", itemCashGiftsNot12f: String(cash) },
      });
    expect(unhandled(joint(71600))).toEqual([]);
    refusedOnce(joint(71601), reason);
  });

  it("names every U.S. government retirement and disability fund and the Alabama Judicial Retirement System among the plans Alabama doesn't tax (tax check SUG-12402, L1)", () => {
    const help = rules.questions.get("alExemptRetirement")!.help!;
    expect(help).toContain("the Alabama Judicial Retirement System");
    expect(help).toContain("a federal civil service, military, Foreign Service or TVA pension or another U.S. government retirement and disability fund");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's help does", () => {
    const question = rules.questions.get("alAlabamaBondInterest")!;
    expect(question.ask).toContain("Alabama or U.S. territory bonds");
    for (const place of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) expect(question.help).toContain(place);
  });

  it("names its forms by the Alabama Department of Revenue while they aren't out, each where the return has it, and draws none", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Alabama Department of Revenue");
    expect(agency(golden("al-single-wages-interest"))).toEqual({
      agency: "Alabama Department of Revenue",
      forms: ["Form 40, Alabama Individual Income Tax Return", "Schedule W-2, Wages, Salaries, Tips, etc.", "Schedules A and B (Form 40), Itemized Deductions and Interest and Dividend Income", "Form 40V, Individual Income Tax Payment Voucher"],
    });
    expect(agency(golden("al-hoh-two-children"))!.forms).toContain("Schedules DS and HOF, Dependents and Head of Family");
    expect(agency(golden("al-retirees-joint"))!.forms).toContain("Schedule RS, Retirement Schedule");
    expect(agency(golden("al-retirees-joint"))!.forms).not.toContain("Schedules A and B (Form 40), Itemized Deductions and Interest and Dividend Income");
    expect(agency(golden("al-capital-loss-separate"))!.forms).toContain("Schedule D (Form 40), Net Profit or Loss from Sale of Real Estate, Stocks, Bonds");
    expect(agency(golden("al-joint-children"))!.forms).toContain("Schedule ATP, Additional Taxes and Penalties");
    expect(agency(golden("al-retirees-joint"))!.forms).not.toContain("Form 40V, Individual Income Tax Payment Voucher");
    // The spouse of a joint return has none of their own; no Alabama form is drawn.
    expect(agency(golden("al-joint-children"), "p2")).toBeUndefined();
    expect([...rules.forms.keys()].filter((id) => /^AL/.test(id))).toEqual([]);
  });

  it("says its notes where they apply: itemizing alone, the spouses' same deduction, the penalty, the occupational taxes", () => {
    const notes = (input: EngineInput, personId = "p1") => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line(personId, id).value;
      return stateToDo(alabama, stateJoint(alabama, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
    };
    const alone = "Your Alabama return itemizes its deductions (Schedule A) though your federal return takes the standard deduction";
    const itemizeToo = "your Form 40 itemizes, so your spouse's Alabama Form 40 must itemize too";
    const standardToo = "your Form 40 takes the standard deduction, so your spouse's Alabama Form 40 must take it too";
    const penalty = "see Form 2210AL";
    const occupational = "The city or county occupational tax on your W-2 (box 19) is the city's or county's own";
    const selfEmployed = "you may owe it to the city on your self-employment income";
    expect(notes(golden("al-single-wages-interest"))).toContain(alone);
    expect(notes(golden("al-dependent-student"))).not.toContain(alone);
    expect(notes(golden("al-married-filing-separately"))).toContain(itemizeToo);
    expect(notes(golden("al-married-filing-separately"), "p2")).toContain(itemizeToo);
    expect(notes(golden("al-separate-standard-at-17749"))).toContain(standardToo);
    expect(notes(golden("al-married-hoh"))).not.toContain(itemizeToo);
    expect(notes(golden("al-married-hoh-spouse-standard"))).toContain(standardToo);
    expect(notes(golden("al-married-hoh-spouse-standard", { p1: { alSpouseDeduction: "noReturn" } }))).not.toContain("must itemize too");
    // $548 owed: the penalty note; $483 owed: none.
    expect(lineOf(golden("al-married-hoh-spouse-standard"), "AL40.30")).toBe("548");
    expect(notes(golden("al-married-hoh-spouse-standard"))).toContain(penalty);
    expect(notes(golden("al-hoh-two-children"))).not.toContain(penalty);
    expect(notes(golden("al-occupational-tax-birmingham"))).toContain(occupational);
    expect(notes(golden("al-single-wages-interest"))).not.toContain(occupational);
    expect(notes(golden("al-freelancer-single"))).toContain(selfEmployed);
    expect(notes(golden("al-single-wages-interest"))).not.toContain(selfEmployed);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(alabama, stateJoint(alabama, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("al-single-wages-interest"))[0]).toBe(alabama.toDo.alone);
    expect(toDo(golden("al-joint-children"))[0]).toBe(alabama.toDo.joint);
    for (const text of [alabama.toDo.alone, alabama.toDo.joint, alabama.mail, alabama.finish, alabama.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(alabama.toDo.alone).toContain("NRA box");
    expect(alabama.toDo.alone).toContain("pages 1 and 2 of your federal Form 1040 and its Schedule 1");
    expect(alabama.mail).toContain("April 15, 2027");
    expect(alabama.mail).toContain("P.O. Box 154, Montgomery AL 36135-0001");
    expect(alabama.mail).toContain("P.O. Box 2401, Montgomery AL 36140-0001, with Form 40V");
    expect(alabama.mail).toContain("P.O. Box 327469, Montgomery AL 36132-7469");
    expect(alabama.mail).toContain("October 15, 2027");
    // The note on refunds by check comes before the caution, which ends both texts.
    for (const text of [alabama.finish!, alabama.mail!]) {
      expect(text.indexOf("Expect any refund as a paper check")).toBeLessThan(text.indexOf("hasn't confirmed"));
      expect(text.endsWith("The Alabama Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.")).toBe(true);
    }
  });
});
