import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The earned income and business facts the US return never asked that change a total (SUG-9845, from the audit's gaps,
// SUG-8913; the W-2's Figures, SUG-8970): the W-2's box 12 codes, box 13 and box 14a, notary public fees, a loss carried
// forward to Form 8995, and a 1099-INT's bond premium. The golden cases (us-2026: w2-*.json, joint-spouse-*.json,
// sbiz-*.json, qbi-*.json, int-bond-premium-refused.json) give each refusal's words and the lines. This checks the
// owner's conditions on each new question (SUG-4212): it is asked only where its answer changes the return, and an
// answer to it where it isn't asked changes no line, message, form to add or note.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withBoxes = (input: EngineInput, boxes: Record<string, string>, slip = 0): EngineInput => {
  const changed = structuredClone(input);
  changed.slips[slip]!.boxes = { ...changed.slips[slip]!.boxes, ...boxes };
  return changed;
};
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput) => {
  const evaluation = new Evaluation(rules2026, input);
  return evaluation.result().people.map(({ personId, lines, missing, estimates, unhandled }) => ({
    personId,
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules2026, evaluation, personId),
    finish: notesOf(rules2026, evaluation, personId, "finish"),
    worksheet: notesOf(rules2026, evaluation, personId, "worksheet"),
    mail: mailOf(rules2026, evaluation, personId),
  }));
};

describe("the earned income and business questions the US return asks (SUG-9845)", () => {
  it("asks about excess deferrals only over the lowest plan limit, adding every deferral code, with one employer too", () => {
    // w2-deferrals-at-floor-not-asked.json: one W-2 with $17,000 in code D, the 2026 SIMPLE plan limit.
    const atFloor = golden("w2-deferrals-at-floor-not-asked");
    expect(asked(atFloor)).not.toContain("excessDeferrals");
    expect(asked(withBoxes(atFloor, { "12D": "17000.01" }))).toContain("excessDeferrals");
    // Codes D, E, F, G, S, AA, BB and EE add up; the others (code W, an HSA) don't.
    const split = withBoxes(atFloor, { "12D": "0", "12E": "3000", "12F": "2000", "12G": "2000", "12S": "2000", "12AA": "3000", "12BB": "2500", "12EE": "2500.01" });
    expect(asked(split)).toContain("excessDeferrals");
    expect(asked(withBoxes(atFloor, { "12D": "16000", "12W": "4000" }))).not.toContain("excessDeferrals");
    // Designated Roth contributions alone (codes AA, BB and EE) are already in box 1, so their excess isn't on line 1h:
    // not asked. With some other deferral beside them, the excess may be on line 1h: asked.
    expect(asked(withBoxes(atFloor, { "12D": "0", "12AA": "20000", "12BB": "5000" }))).not.toContain("excessDeferrals");
    expect(asked(withBoxes(atFloor, { "12D": "8000", "12AA": "10000" }))).toContain("excessDeferrals");
    // 2025's floor is its own SIMPLE plan limit, $16,500: the shared rule reads each year's.
    expect([rules2025, rules2026].map((rules) => rules.params.get("deferralFloor")!.value.toString())).toEqual(["16500", "17000"]);
    const year2025 = { ...withBoxes(atFloor, { "12D": "16500" }), year: 2025 };
    expect(asked(year2025, "p1", rules2025)).not.toContain("excessDeferrals");
    expect(asked({ ...year2025, slips: withBoxes(atFloor, { "12D": "16500.01" }).slips }, "p1", rules2025)).toContain("excessDeferrals");
  });

  it("asks about moving expenses only with a code P amount, and about notary fees only of someone with a business", () => {
    const moving = golden("w2-moving-expenses-same");
    expect(asked(moving)).toContain("movingExpensesDiffer");
    expect(asked(withBoxes(moving, { "12P": "0" }))).not.toContain("movingExpensesDiffer");
    const notary = golden("sbiz-notary-refused");
    expect(asked(notary)).toContain("notaryFees");
    expect(asked(withAnswers(notary, { hasSelfEmployment: false }))).not.toContain("notaryFees");
    // On a joint return, the spouse with the business is asked, and the other isn't.
    const joint = golden("joint-spouse-notary-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("notaryFees"))).toEqual([false, true]);
  });

  it("asks about a loss carried forward wherever Form 8995 applies: a business's profit or REIT dividends, at or under the threshold", () => {
    const business = golden("sbiz-qbi-carryforward-refused");
    expect(asked(business)).toContain("qbiLossCarryforward");
    // Qualified REIT dividends without a business (qbi-carryforward-reit-dividends-refused.json).
    expect(asked(golden("qbi-carryforward-reit-dividends-refused"))).toContain("qbiLossCarryforward");
    // No qualified business income or REIT dividends: no deduction to reduce.
    expect(asked(withAnswers(business, { hasSelfEmployment: false }))).not.toContain("qbiLossCarryforward");
    expect(asked(withAnswers(business, { businessOtherExpenses: "30000" }))).not.toContain("qbiLossCarryforward");
    // No taxable income left for the deduction (line 14 is 0): it is 0 whatever was carried forward, and Form 8995 isn't
    // printed (the second opinion's case: $2,000 of REIT dividends and no wages).
    const noTaxableIncome = withBoxes(golden("qbi-carryforward-reit-dividends-refused"), { 1: "0", 2: "0", 4: "0", 5: "0", 6: "0" });
    expect(new Evaluation(rules2026, noTaxableIncome).line("p1", "F8995.10").value?.toString()).toBe("400");
    expect(new Evaluation(rules2026, noTaxableIncome).line("p1", "F8995.14").value?.toString()).toBe("0");
    expect(asked(noTaxableIncome)).not.toContain("qbiLossCarryforward");
    // Over the threshold, Form 8995-A is refused instead.
    const over = withBoxes(business, { 1: "250000" });
    expect(asked(over)).not.toContain("qbiLossCarryforward");
    expect(new Evaluation(rules2026, over).result().people[0]!.unhandled).toEqual([expect.stringMatching(/figured on Form 8995-A, which this app doesn't prepare yet$/)]);
    // On a joint return both spouses are asked: one Form 8995 takes the carryforward of either.
    const joint = golden("joint-spouse-qbi-carryforward-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("qbiLossCarryforward"))).toEqual([true, true]);
  });

  it("still says filing jointly costs less when only one spouse filing separately is asked about a loss carried forward", () => {
    // Filed separately, only the spouse with a business has a Form 8995 to ask about; the joint what-if reads both
    // spouses' answers, so the other's, never asked, is its default (No) there, as with any answer not given yet.
    const separate = golden("joint-spouse-qbi-carryforward-refused");
    separate.family.filingStatus = "separate";
    separate.slips[0]!.boxes = { ...separate.slips[0]!.boxes, 1: "200000", 2: "30000", 5: "200000" };
    for (const personId of ["p1", "p2"]) {
      Object.assign(separate.answers[personId]!, {
        livedInCommunityState: false,
        spouseLivedInCommunityState: false,
        heldCommunityProperty: false,
        registeredPartnerInCommunityState: false,
      });
    }
    delete separate.answers.p1!.qbiLossCarryforward;
    separate.answers.p2!.qbiLossCarryforward = false;
    for (const rules of [rules2026, rules2025]) {
      const input = { ...structuredClone(separate), year: rules === rules2026 ? 2026 : 2025 };
      // The 2025 W-2 has no code TA.
      if (rules === rules2025) delete input.slips[0]!.boxes["12TA"];
      expect(new Evaluation(rules, input).result().people.map((person) => person.unhandled)).toEqual([[], []]);
      expect([asked(input, "p1", rules), asked(input, "p2", rules)].map((questions) => questions.includes("qbiLossCarryforward"))).toEqual([false, true]);
      const saving = (each: EngineInput) => findHints(rules, each).find((hint) => hint.id === "fileJointly")?.effect;
      expect(Number(saving(input))).toBeGreaterThan(1000);
      expect(saving(input)).toBe(saving(withAnswers(input, { qbiLossCarryforward: false })));
    }
  });

  it("changes nothing with an answer to a question the return no longer asks: no line, message, form or note", () => {
    const stale: [string, EngineInput, Record<string, boolean>][] = [
      ["excess deferrals at the floor", golden("w2-deferrals-at-floor-not-asked"), { excessDeferrals: true }],
      ["moving expenses without code P", golden("w2-trump-account-at-limit"), { movingExpensesDiffer: true }],
      ["notary fees without a business", golden("w2-trump-account-at-limit"), { notaryFees: true }],
      ["a loss carried forward without Form 8995", golden("w2-trump-account-at-limit"), { qbiLossCarryforward: true }],
    ];
    for (const [what, input, answer] of stale) {
      expect(shown(withAnswers(input, answer)), what).toEqual(shown(input));
      expect(shown(input)[0]!.unhandled, what).toEqual([]);
    }
  });

  it("reads the W-2 boxes that change the return, and none of the codes that change nothing", () => {
    const unread = ["12C", "12J", "12L", "12V", "12Y", "12DD", "12FF", "12GG", "12HH"];
    const read = ["12A", "12B", "12D", "12E", "12F", "12G", "12H", "12K", "12M", "12N", "12P", "12Q", "12R", "12S", "12T", "12Z", "12AA", "12BB", "12EE", "12II", "13S", "14R"];
    for (const [rules, own] of [[rules2025, []], [rules2026, ["12TA"]]] as const) {
      const w2 = rules.slips.get("W2")!;
      expect(unread.filter((box) => box in w2.boxes), String(rules.year)).toEqual([]);
      expect([...read, ...own].filter((box) => !rules.usedBoxes.get("W2")!.has(box)), String(rules.year)).toEqual([]);
      expect([w2.codes["13S"], w2.codes["14R"]]).toEqual([["X"], ["X"]]);
    }
    // Code TA starts with the 2026 form, read over each person's $2,500 (rules/us/2026/screening.yaml).
    expect(["12TA" in rules2025.slips.get("W2")!.boxes, rules2026.params.get("trumpEmployerLimit")!.value.toString()]).toEqual([false, "2500"]);
  });

  it("leaves a 1099-INT's bond premium on Treasury obligations and tax-exempt bonds unread, so either shows as not handled", () => {
    for (const rules of [rules2025, rules2026]) {
      const int = rules.slips.get("INT")!;
      expect([int.boxes["12"], int.boxes["13"]]).toEqual(["Bond premium on Treasury obligations", "Bond premium on tax-exempt bond"]);
      expect(["11", "12", "13"].filter((box) => rules.usedBoxes.get("INT")!.has(box) || int.informational.includes(box))).toEqual([]);
    }
  });
});

// Medicaid waiver payments for care given in the person's home (SUG-9845, from SUG-10050 §7 O2, hand-over SUG-10064):
// nontaxable ones in W-2 box 1, or on a 1099-NEC or 1099-MISC of a home care business, come off on Schedule 1, line 8s
// (or as a Schedule C expense), which Taxi doesn't work out. The golden cases (us-2026: medicaid-waiver-*.json,
// joint-spouse-medicaid-waiver-refused.json) give the words and the lines.
describe("Medicaid waiver payments in wages or a business (SUG-9845)", () => {
  const OWN = /^Medicaid waiver payments for caring for someone who lived in your home with you may be nontaxable: /;
  const SPOUSE = /^Your spouse's Medicaid waiver payments for caring for someone who lived in their home with them may be nontaxable: /;
  const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules2026, input).result().people.find((each) => each.personId === personId)!.unhandled;

  it("asks each person with wages in box 1 of a W-2 or self-employment income, each spouse their own, and no one else", () => {
    const wages = golden("medicaid-waiver-no");
    expect(asked(wages)).toContain("medicaidWaiverPayments");
    // A W-2 with nothing in box 1 holds none of them: its code II has its own refusal.
    expect(asked(withBoxes(wages, { 1: "0" }))).not.toContain("medicaidWaiverPayments");
    // A business without a W-2 (sbiz-notary-refused.json's), and no wages and no business (interest only).
    expect(asked(golden("sbiz-notary-refused"))).toContain("medicaidWaiverPayments");
    expect(asked(golden("medicaid-waiver-not-asked"))).not.toContain("medicaidWaiverPayments");
    // On a joint return, one spouse with a W-2 and the other with a business: each is asked their own.
    const joint = golden("joint-spouse-medicaid-waiver-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("medicaidWaiverPayments"))).toEqual([true, true]);
    // 2025 shares the question and its refusal.
    const year2025 = { ...wages, year: 2025 };
    expect(asked(year2025, "p1", rules2025)).toContain("medicaidWaiverPayments");
  });

  it("refuses a Yes in the person's own words or the spouse's, through wages or a business", () => {
    expect(unhandled(golden("medicaid-waiver-w2-refused"))).toEqual([expect.stringMatching(OWN)]);
    // A business's Medicaid waiver payments, the person's own.
    expect(unhandled(withAnswers(golden("sbiz-notary-refused"), { notaryFees: false, medicaidWaiverPayments: true }))).toEqual([expect.stringMatching(OWN)]);
    // The spouse's through a business (the golden case), and through a W-2: named on the joint return.
    expect(unhandled(golden("joint-spouse-medicaid-waiver-refused"))).toEqual([expect.stringMatching(SPOUSE)]);
    const spouseWages = withAnswers(withBoxes(golden("joint-spouse-w2-code-h-refused"), { "12H": "0" }, 1), { medicaidWaiverPayments: true }, "p2");
    expect(unhandled(spouseWages)).toEqual([expect.stringMatching(SPOUSE)]);
    // The person's own Yes on a joint return, in the person's words.
    const own = withAnswers(withAnswers(golden("joint-spouse-medicaid-waiver-refused"), { medicaidWaiverPayments: false }, "p2"), { medicaidWaiverPayments: true });
    expect(unhandled(own)).toEqual([expect.stringMatching(OWN)]);
    // A No changes nothing: the golden case's lines are today's (medicaid-waiver-no.json).
    expect(unhandled(golden("medicaid-waiver-no"))).toEqual([]);
  });

  it("changes nothing with a Yes where it isn't asked: no line, message, form or note", () => {
    const stale: [string, EngineInput][] = [
      ["no wages and no business", withAnswers(golden("medicaid-waiver-not-asked"), { medicaidWaiverPayments: false })],
      ["a W-2 with nothing in box 1", withBoxes(golden("medicaid-waiver-no"), { 1: "0", 2: "0", 4: "0", 5: "0", 6: "0" })],
    ];
    for (const [what, input] of stale) {
      expect(shown(withAnswers(input, { medicaidWaiverPayments: true })), what).toEqual(shown(input));
      expect(shown(input)[0]!.unhandled, what).toEqual([]);
    }
  });
});

// What else the US return can't take around earned income (SUG-8975, from the audit's gaps, SUG-8913: s1a23-G11,
// f1040-G12 = sch1-G11 and sch1-G14; and the California audit's ftb3514-G10 and G12, hand-overs SUG-9131 and SUG-9324):
// another tax the person owes on Schedule 2, a disability pension (Form 1099-R code 3) before the employer's minimum
// retirement age, wages earned as an inmate, and Forms RRB-1099 and RRB-1099-R. The rules and words are Figures SUG-8970
// §4, §5 and §10, and SUG-9209 §1.2 for the RRB-1099-R. The golden cases (us-2026: schedule-2-other-tax-refused.json,
// pension-code-3-*.json, inmate-wages-refused.json, joint-spouse-*.json, ca-inmate-wages-refused.json) give the words and
// the lines; this checks where each question is asked, that a No or a Yes where it isn't asked changes nothing, and the
// help.
describe("other taxes on Schedule 2, a disability pension before the minimum retirement age, wages as an inmate (SUG-8975)", () => {
  const unhandled = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
  const SCHEDULE_2 = "Another tax you owe on Schedule 2 isn't worked out by this app yet, so this return can't be printed until it is";
  const SCHEDULE_2_SPOUSE = "Your spouse owes another tax on Schedule 2, which isn't worked out by this app yet, so this return can't be printed until it is";
  const PENSION =
    "A disability pension (Form 1099-R, code 3) received before your employer's minimum retirement age is earned income on Form 1040, line 1h, which this app doesn't work out yet";
  const PENSION_SPOUSE =
    "Your spouse's disability pension (Form 1099-R, code 3) received before their employer's minimum retirement age is earned income on Form 1040, line 1h, which this app doesn't work out yet";
  const INMATE = "Wages for work done as an inmate in a penal institution go on Schedule 1, line 8u, and aren't earned income for the earned income credit, which this app doesn't work out yet";
  /** A joint return of the pension case's Jamie and a spouse with a W-2, the 1099-R moved to the one named. */
  const jointPension = (holder: "p1" | "p2") => {
    const input = golden("joint-spouse-schedule-2-other-tax-refused");
    input.answers.p2!.otherSchedule2Tax = false;
    const pension = golden("pension-code-3-reached-minimum-age").slips[0]!;
    input.slips.push({ ...pension, id: `${holder}-r-0`, person: holder });
    input.answers[holder] = { ...input.answers[holder], hasPension: true, pensionBeforeMinimumAge: false };
    return input;
  };

  it("asks everyone about another tax on Schedule 2, each spouse their own, in both years", () => {
    for (const name of ["schedule-2-other-tax-refused", "pension-code-3-reached-minimum-age", "medicaid-waiver-not-asked"]) expect(asked(golden(name)), name).toContain("otherSchedule2Tax");
    const joint = golden("joint-spouse-schedule-2-other-tax-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("otherSchedule2Tax"))).toEqual([true, true]);
    expect(asked({ ...golden("schedule-2-other-tax-refused"), year: 2025 }, "p1", rules2025)).toContain("otherSchedule2Tax");
    expect(rules2026.questions.get("otherSchedule2Tax")).toMatchObject({ module: "credits", ask: "You owe another federal tax for 2026 listed on Schedule 2 (Form 1040)", default: false });
  });

  it("asks about a disability pension only with a plan's Form 1099-R with code 3, never an IRA's, a California resident's too", () => {
    const pension = golden("pension-code-3-reached-minimum-age");
    expect(asked(pension)).toContain("pensionBeforeMinimumAge");
    for (const code of ["7", "4", "G"]) expect(asked(withBoxes(pension, { "7A": code })), code).not.toContain("pensionBeforeMinimumAge");
    // An IRA's code 3 is always lines 4a and 4b (Instructions, line 1h).
    const ira = { ...pension, slips: pension.slips.map((slip) => ({ ...slip, type: "RIRA" })), answers: { p1: { ...pension.answers.p1, hasPension: false, hasIraDistribution: true, iraBasis: false } } };
    expect(asked(ira)).not.toContain("pensionBeforeMinimumAge");
    // A California resident (ftb3514-G10): FTB 3514 counts it as earned income too, and the federal refusal stops both.
    const california = { ...pension, people: pension.people.map((person) => ({ ...person, province: "CA" })) };
    expect(asked(california)).toContain("pensionBeforeMinimumAge");
    expect(unhandled(withAnswers(california, { pensionBeforeMinimumAge: true }))).toEqual([PENSION]);
    // 2025 reads box 7, 2026 box 7a.
    const year2025 = { ...pension, year: 2025, slips: pension.slips.map((slip) => ({ ...slip, boxes: { 1: "15000", 4: "1500", "2A": "15000", 7: "3" } })) };
    expect(asked(year2025, "p1", rules2025)).toContain("pensionBeforeMinimumAge");
    expect(unhandled(withAnswers(year2025, { pensionBeforeMinimumAge: true }), "p1", rules2025)).toEqual([PENSION]);
    // On a joint return, only the spouse with the 1099-R is asked.
    const joint = jointPension("p2");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("pensionBeforeMinimumAge"))).toEqual([false, true]);
  });

  it("asks about wages as an inmate of each person with wages in box 1 of a W-2, each spouse their own, and no one else", () => {
    expect(asked(golden("inmate-wages-refused"))).toContain("inmateWages");
    expect(asked(withBoxes(golden("inmate-wages-refused"), { 1: "0" }))).not.toContain("inmateWages");
    expect(asked(golden("pension-code-3-reached-minimum-age"))).not.toContain("inmateWages");
    const joint = golden("joint-spouse-inmate-wages-refused");
    expect([asked(joint, "p1"), asked(joint, "p2")].map((questions) => questions.includes("inmateWages"))).toEqual([true, true]);
    // Only the spouse with wages in box 1 is asked: here the person preparing has none.
    const spouseOnly = withBoxes(joint, { 1: "0", 2: "0", 4: "0", 5: "0", 6: "0" }, 0);
    expect([asked(spouseOnly, "p1"), asked(spouseOnly, "p2")].map((questions) => questions.includes("inmateWages"))).toEqual([false, true]);
    // A California resident is asked the same question: one answer serves the federal and the California return.
    expect(asked(golden("ca-inmate-wages-refused"))).toContain("inmateWages");
    expect(asked({ ...golden("inmate-wages-refused"), year: 2025 }, "p1", rules2025)).toContain("inmateWages");
  });

  it("refuses a Yes in the person's own words, or the spouse's on a joint return", () => {
    expect(unhandled(golden("schedule-2-other-tax-refused"))).toEqual([SCHEDULE_2]);
    expect(unhandled(golden("joint-spouse-schedule-2-other-tax-refused"))).toEqual([SCHEDULE_2_SPOUSE]);
    expect(unhandled(golden("pension-code-3-before-minimum-age-refused"))).toEqual([PENSION]);
    expect(unhandled(withAnswers(jointPension("p2"), { pensionBeforeMinimumAge: true }, "p2"))).toEqual([PENSION_SPOUSE]);
    expect(unhandled(withAnswers(jointPension("p1"), { pensionBeforeMinimumAge: true }))).toEqual([PENSION]);
    expect(unhandled(golden("inmate-wages-refused"))).toEqual([INMATE]);
    // A No changes nothing: the golden cases answered No (pension-code-3-reached-minimum-age.json, and every W-2's) are today's.
    expect(unhandled(golden("pension-code-3-reached-minimum-age"))).toEqual([]);
    // Schedule 2 answered No, single and joint: the return is worked out, its lines by hand from the 2026 Tax Table
    // (single, $23,900 of taxable income: $2,623, SUG-8970 §8; joint, $50,800: the $50,800-$50,850 row, 10% of $24,800
    // and 12% of the rest of $50,825, $5,603).
    const total = (input: EngineInput) => ["F1040.24", "F1040.34"].map((id) => new Evaluation(rules2026, input).line("p1", id).value?.toString());
    const single = withAnswers(golden("schedule-2-other-tax-refused"), { otherSchedule2Tax: false });
    expect([unhandled(single), total(single)]).toEqual([[], ["2623", "877"]]);
    const joint = withAnswers(golden("joint-spouse-schedule-2-other-tax-refused"), { otherSchedule2Tax: false }, "p2");
    expect([unhandled(joint), total(joint)]).toEqual([[], ["5603", "497"]]);
    // Married filing separately, the other spouse's Yes is theirs alone: it doesn't refuse this return.
    const separate = structuredClone(golden("joint-spouse-schedule-2-other-tax-refused"));
    separate.family.filingStatus = "separate";
    expect(unhandled(separate)).toEqual([]);
    expect(unhandled(separate, "p2")).toEqual([SCHEDULE_2]);
    const separateInmate = structuredClone(golden("joint-spouse-inmate-wages-refused"));
    separateInmate.family.filingStatus = "separate";
    expect([unhandled(separateInmate), unhandled(separateInmate, "p2")]).toEqual([[], [INMATE]]);
  });

  it("changes nothing with a Yes where it isn't asked: no line, message, form or note", () => {
    const stale: [string, EngineInput, Record<string, boolean>][] = [
      ["a disability pension without a code 3", withBoxes(golden("pension-code-3-reached-minimum-age"), { "7A": "7" }), { pensionBeforeMinimumAge: true }],
      ["a disability pension without a 1099-R", golden("w2-trump-account-at-limit"), { pensionBeforeMinimumAge: true }],
      ["wages as an inmate without a W-2", golden("pension-code-3-reached-minimum-age"), { inmateWages: true }],
      ["wages as an inmate with nothing in box 1", withBoxes(golden("inmate-wages-refused"), { 1: "0", 2: "0", 4: "0", 5: "0", 6: "0" }), { inmateWages: false }],
    ];
    for (const [what, input, answer] of stale) {
      expect(shown(withAnswers(input, answer)), what).toEqual(shown(input));
      expect(shown(input)[0]!.unhandled, what).toEqual([]);
    }
    // Box 1 empty, a Yes left from before changes nothing either.
    const noWages = withBoxes(golden("inmate-wages-refused"), { 1: "0", 2: "0", 4: "0", 5: "0", 6: "0" });
    expect(shown(withAnswers(noWages, { inmateWages: true }))).toEqual(shown(withAnswers(noWages, { inmateWages: false })));
    // On a joint return, the spouse's Yes left from before: their W-2 has nothing in box 1 now, or their 1099-R no code 3.
    const spouseNoWages = withBoxes(golden("joint-spouse-inmate-wages-refused"), { 1: "0", 2: "0", 4: "0", 5: "0", 6: "0" }, 1);
    expect(shown(spouseNoWages)).toEqual(shown(withAnswers(spouseNoWages, { inmateWages: false }, "p2")));
    expect(shown(spouseNoWages).map((each) => each.unhandled)).toEqual([[], []]);
    const spouseCode7 = withAnswers(withBoxes(jointPension("p2"), { "7A": "7" }, 2), { pensionBeforeMinimumAge: true }, "p2");
    expect(shown(spouseCode7)).toEqual(shown(withAnswers(spouseCode7, { pensionBeforeMinimumAge: false }, "p2")));
    expect(shown(spouseCode7).map((each) => each.unhandled)).toEqual([[], []]);
  });

  it("names Forms RRB-1099 and RRB-1099-R as forms this app doesn't take, in both years, and still refuses a 1099-R with no code", () => {
    for (const rules of [rules2025, rules2026]) {
      const help = (id: string) => rules.questions.get(id)!.help ?? "";
      expect(help("hasSocialSecurity"), String(rules.year)).toContain(
        "A Form RRB-1099 from the Railroad Retirement Board (social security equivalent railroad retirement benefits) isn't entered here: this app doesn't take it yet, so answer Yes to Other income instead.",
      );
      expect(help("hasPension"), String(rules.year)).toContain(
        "A Form RRB-1099-R from the Railroad Retirement Board (tier 2 benefits, vested dual benefits or a supplemental annuity) isn't one: it shows no distribution code, and its taxable part is figured with the Simplified Method or the General Rule (IRS Publication 575). This app doesn't take it yet, so answer Yes to Other income instead.",
      );
      expect(help("hasOtherIncome"), String(rules.year)).toContain("railroad retirement benefits (Form RRB-1099 or RRB-1099-R)");
      expect(rules.slips.get("R")!.about, String(rules.year)).toMatch(/\. Not a Form RRB-1099-R from the Railroad Retirement Board, which this app doesn't take yet: answer Yes to Other income for it$/);
      expect(rules.slips.get("RIRA")!.about, String(rules.year)).not.toContain("RRB");
      // AI reading reads neither as a Form SSA-1099 or 1099-R.
      expect(rules.reading.notes.join(" "), String(rules.year)).toContain(
        "A Form RRB-1099 or RRB-1099-R from the Railroad Retirement Board isn't a Form SSA-1099 or 1099-R: leave it out.",
      );
    }
    // An RRB-1099-R entered as a 1099-R anyway has no code in box 7a: refused, on a single and a joint return.
    const noCode = (input: EngineInput, slipId: string) => ({ ...input, slips: input.slips.map((slip) => (slip.id === slipId ? { ...slip, boxes: { 1: "15000", "2A": "15000" } } : slip)) });
    const NO_CODE = "A Form 1099-R has a distribution code in box 7a this app doesn't work out yet (only 1, 2, 3, 4, 7, G and H), or none: check box 7a at Confirm";
    expect(unhandled(noCode(golden("pension-code-3-reached-minimum-age"), "p1-r-0"))).toEqual([NO_CODE]);
    // On a joint return the spouse's own line says it (US.ownRetirementScope, read through SCOPE.retirement).
    expect(new Evaluation(rules2026, noCode(jointPension("p2"), "p2-r-0")).result().people.map((each) => each.unhandled)).toEqual([[], [NO_CODE]]);
  });

  it("names the credits the return doesn't take on Finish and the worksheet of every US return, in both years", () => {
    const CREDITS =
      "This return doesn't claim these credits, which this app doesn't work out yet: the residential clean energy credit (Form 5695), the general business credit (Form 3800), the credit for prior year minimum tax (Form 8801), the adoption credit (Form 8839), the credit for the elderly or disabled (Schedule R), the clean vehicle credits (Form 8936), the mortgage interest credit (Form 8396), the District of Columbia first-time homebuyer credit (Form 8859), the credit for federal tax on fuels (Form 4136), and the other credits of Schedule 3, lines 6 and 13. If one applies to you, it would lower your tax or raise your refund";
    for (const input of [golden("pension-code-3-reached-minimum-age"), golden("joint-spouse-inmate-wages-refused")]) {
      const [own] = shown(input);
      expect([own!.finish.filter((note) => note === CREDITS).length, own!.worksheet.filter((note) => note === CREDITS).length]).toEqual([1, 1]);
    }
    const year2025 = { ...golden("inmate-wages-refused"), year: 2025 };
    const evaluation = new Evaluation(rules2025, year2025);
    expect(notesOf(rules2025, evaluation, "p1", "finish")).toContain(CREDITS);
    // Canada's returns have no such note.
    expect(rulesFor("ca", 2026)!.notes.map((note) => note.text)).not.toContain(CREDITS);
  });
});
