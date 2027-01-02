import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Schedule 1, lines 16 and 17 (SUG-7739, from SUG-7738's figures): contributions to a SEP, SIMPLE or qualified plan for
// oneself, and the self-employed health insurance deduction, asked of each person whose own business has a profit, each
// Yes refused (self-employment.yaml SCOPE.selfEmployedPlans); and the note on educator expenses (line 11) on a return
// with a Form W-2 (forms.yaml notes.EDUCATOR). The rules are 2025's, which 2026 extends, but for the note's 2026 text
// (rules/us/2026/adjustments.yaml), so each test runs on both years' cases of the same names. The golden cases (us-2026
// sbiz-se-retirement-plan-refused.json, sbiz-se-health-insurance-refused.json,
// joint-spouse-se-health-insurance-refused.json) give the refusals' lines; every other case with a business answers both
// No, with its lines unchanged. This checks the owner's conditions on the two questions (SUG-4212): each is asked only
// where its answer changes the return, and an answer to it where it isn't asked changes no line, message, form to add or
// note.

const YEARS = [2026, 2025] as const;
const RULES = { 2025: rulesFor("us", 2025)!, 2026: rulesFor("us", 2026)! };
const rulesOf = (input: EngineInput) => RULES[input.year as 2025 | 2026];
/** A golden case of either year (2025's of these names have the same people and amounts). */
const golden = (name: string, year: number = 2026) => goldenInput(`us-${year}/${name}`);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const without = (input: EngineInput, questions: string[], personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: Object.fromEntries(Object.entries(input.answers[personId]!).filter(([id]) => !questions.includes(id))) },
});
const person = (input: EngineInput, personId = "p1") => new Evaluation(rulesOf(input), input).result().people.find((each) => each.personId === personId)!;
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rulesOf(input), input).line(personId, id).value?.toString() ?? null;
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput) => {
  const rules = rulesOf(input);
  const evaluation = new Evaluation(rules, input);
  return evaluation.result().people.map(({ personId, lines, missing, estimates, unhandled }) => ({
    personId,
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules, evaluation, personId),
    finish: notesOf(rules, evaluation, personId, "finish"),
    worksheet: notesOf(rules, evaluation, personId, "worksheet"),
    mail: mailOf(rules, evaluation, personId),
  }));
};

const QUESTIONS = ["businessRetirementPlan", "businessHealthInsurance"];
/** Which of the two questions a person's return asks. */
const asked = (input: EngineInput, personId = "p1") => QUESTIONS.filter((id) => person(input, personId).questions.includes(id));
const PLAN = "Contributions to a SEP, SIMPLE or qualified plan for yourself (Schedule 1, line 16, as Pub. 560 explains) aren't worked out by this app yet";
const INSURANCE = "The self-employed health insurance deduction (Schedule 1, line 17, with the worksheet in the Instructions for Form 1040 or Form 7206) isn't worked out by this app yet";
const SPOUSE_PLAN = "Your spouse's contributions to a SEP, SIMPLE or qualified plan for themselves (Schedule 1, line 16, as Pub. 560 explains) aren't worked out by this app yet";
const SPOUSE_INSURANCE = "Your spouse's self-employed health insurance deduction (Schedule 1, line 17, with the worksheet in the Instructions for Form 1040 or Form 7206) isn't worked out by this app yet";

// side-business-ss-cap: single, $140,000 of wages and a business of $70,000 with $5,000 of expenses ($250 of them other
// expenses), a profit of $65,000, both questions answered No.
const business = (year: number) => golden("side-business-ss-cap", year);
/** The business with more other expenses: a profit of `profit` (below 0, a loss). */
const profitOf = (profit: number, year: number) => withAnswers(business(year), { businessOtherExpenses: String(65250 - profit) });
/** joint-both-self-employed: the person preparing has a W-2 and a business, the spouse a business with Forms 1099-NEC. */
const bothBusinesses = (year: number) => golden("joint-both-self-employed", year);
/** The same with the person preparing's business taken off: their W-2 only, and the spouse's business. */
const spouseBusiness = (year: number) => withAnswers(bothBusinesses(year), { hasSelfEmployment: false });
/** The spouse's business ($40,000 on a Form 1099-NEC, $6,000 of expenses) with more other expenses: a profit of `profit`. */
const spouseProfitOf = (profit: number, year: number) => withAnswers(spouseBusiness(year), { businessOtherExpenses: String(34000 - profit) }, "p2");

describe("self-employed retirement plans and health insurance (Schedule 1, lines 16 and 17)", () => {
  it("asks both of someone whose business has a profit, one under $400 of net earnings too, and of no one else", () => {
    for (const year of YEARS) {
      expect(asked(business(year)), String(year)).toEqual(QUESTIONS);
      // A profit of $300: no self-employment tax, but a profit neither deduction has a floor for.
      expect(line(profitOf(300, year), "SE.12")).toBe("0");
      expect(asked(profitOf(300, year))).toEqual(QUESTIONS);
      // A profit of 0 gives neither deduction, and a loss is refused by itself: not asked.
      expect(line(profitOf(0, year), "SC.31")).toBe("0");
      expect(asked(profitOf(0, year))).toEqual([]);
      expect(asked(profitOf(-5000, year))).toEqual([]);
      // No business: not asked.
      expect(asked(withAnswers(business(year), { hasSelfEmployment: false }))).toEqual([]);
    }
  });

  it("asks them on Deductions, line 16 then line 17, before the traditional IRA, in each year's words", () => {
    for (const year of YEARS) {
      const rules = RULES[year];
      const deductions = [...rules.questions.values()].filter((question) => question.module === "deductions" && question.parent === undefined).map((question) => question.id);
      expect(deductions.slice(deductions.indexOf("hasIraContribution") - 2, deductions.indexOf("hasIraContribution"))).toEqual(QUESTIONS);
      for (const id of QUESTIONS) expect(rules.questions.get(id)).toMatchObject({ type: "boolean", default: false });
      expect(rules.questions.get("businessRetirementPlan")!.ask).toBe(`Contributions for ${year} to a SEP, a SIMPLE IRA or a solo 401(k) as a self-employed person`);
      expect(rules.questions.get("businessRetirementPlan")!.help).toContain(
        `Count Roth contributions too, contributions for ${year} made, or that will be made, in ${year + 1} by the deadlines Pub. 560 gives`,
      );
      expect(rules.questions.get("businessHealthInsurance")!.ask).toBe(`Health insurance premiums for ${year} you paid as a self-employed person`);
      expect(rules.questions.get("businessHealthInsurance")!.help).toContain(
        `your children under 27 at the end of ${year}, with the policy in your name or your business's (Schedule 1, line 17)`,
      );
      // The traditional IRA's help says a SEP or SIMPLE IRA of a business's owner is asked separately.
      expect(rules.questions.get("hasIraContribution")!.help).toContain("not what you put in as a business's owner to a SEP or SIMPLE IRA (asked separately)");
    }
  });

  it("refuses each Yes in the person's words, both when both are Yes, and leaves the return's total tax not worked out", () => {
    for (const year of YEARS) {
      const plan = withAnswers(business(year), { businessRetirementPlan: true });
      expect(unhandled(plan), String(year)).toEqual([PLAN]);
      expect(line(plan, "F1040.24")).toBeNull();
      const insurance = withAnswers(business(year), { businessHealthInsurance: true });
      expect(unhandled(insurance)).toEqual([INSURANCE]);
      expect(line(insurance, "F1040.24")).toBeNull();
      expect(unhandled(withAnswers(business(year), { businessRetirementPlan: true, businessHealthInsurance: true }))).toEqual([PLAN, INSURANCE]);
      // A profit under $400 of net earnings: refused all the same.
      expect(unhandled(withAnswers(profitOf(300, year), { businessHealthInsurance: true }))).toEqual([INSURANCE]);
      // A loss says only that the loss isn't worked out.
      expect(unhandled(withAnswers(profitOf(-5000, year), { businessHealthInsurance: true, businessRetirementPlan: true }))).toEqual([
        "A business loss (Schedule C) isn't worked out by this app yet",
      ]);
    }
  });

  it("changes no line answered No, and holds the return until they are answered", () => {
    for (const year of YEARS) {
      const answered = person(business(year));
      const unanswered = person(without(business(year), QUESTIONS));
      expect(answered.unhandled, String(year)).toEqual([]);
      expect(answered.estimates).toEqual([]);
      expect(answered.lines.every((each) => each.status === "complete")).toBe(true);
      expect(unanswered.lines.map((each) => each.value)).toEqual(answered.lines.map((each) => each.value));
      expect(unanswered.estimates.map((each) => [each.question, each.assumed])).toEqual([
        ["businessRetirementPlan", false],
        ["businessHealthInsurance", false],
      ]);
    }
  });

  it("asks each spouse on a joint return about their own business, and refuses the return in the spouse's words", () => {
    for (const year of YEARS) {
      // Both with a business: each is asked.
      expect([asked(bothBusinesses(year), "p1"), asked(bothBusinesses(year), "p2")], String(year)).toEqual([QUESTIONS, QUESTIONS]);
      // The person preparing has wages only: the spouse with the business is asked, and they aren't.
      expect([asked(spouseBusiness(year), "p1"), asked(spouseBusiness(year), "p2")]).toEqual([[], QUESTIONS]);
      const insurance = withAnswers(spouseBusiness(year), { businessHealthInsurance: true }, "p2");
      expect(unhandled(insurance)).toEqual([SPOUSE_INSURANCE]);
      expect(line(insurance, "F1040.24")).toBeNull();
      expect(unhandled(withAnswers(spouseBusiness(year), { businessRetirementPlan: true }, "p2"))).toEqual([SPOUSE_PLAN]);
      // Each spouse's own Yes, each in their own words on the joint return.
      const each = withAnswers(withAnswers(bothBusinesses(year), { businessRetirementPlan: true }), { businessHealthInsurance: true }, "p2");
      expect(unhandled(each)).toEqual([PLAN, SPOUSE_INSURANCE]);
      // The spouse's No: worked out.
      expect(line(spouseBusiness(year), "F1040.24")).not.toBeNull();
      // The spouse's profit under $400 of net earnings asks both, and a Yes is refused; a profit of 0 or a loss asks neither.
      expect(line(spouseProfitOf(300, year), "SC.31", "p2")).toBe("300");
      expect(asked(spouseProfitOf(300, year), "p2")).toEqual(QUESTIONS);
      expect(unhandled(withAnswers(spouseProfitOf(300, year), { businessRetirementPlan: true }, "p2"))).toEqual([SPOUSE_PLAN]);
      expect(line(spouseProfitOf(0, year), "SC.31", "p2")).toBe("0");
      expect([asked(spouseProfitOf(0, year), "p2"), asked(spouseProfitOf(-2000, year), "p2")]).toEqual([[], []]);
    }
  });

  it("asks each return its own when the spouses file separately: one's Yes refuses only their own return", () => {
    for (const year of YEARS) {
      const separate = withAnswers(spouseBusiness(year), { businessHealthInsurance: true }, "p2");
      separate.family.filingStatus = "separate";
      expect(asked(separate, "p1"), String(year)).toEqual([]);
      expect(unhandled(separate, "p1")).not.toContain(SPOUSE_INSURANCE);
      expect(unhandled(separate, "p2")).toContain(INSURANCE);
    }
  });

  it("changes nothing with an answer to a question the return no longer asks: no line, message, form or note", () => {
    for (const year of YEARS) {
      const stale: [string, EngineInput][] = [
        ["no business", withAnswers(business(year), { hasSelfEmployment: false })],
        ["a profit of 0", profitOf(0, year)],
        ["a loss", profitOf(-5000, year)],
        ["the person preparing without a business, on a joint return", spouseBusiness(year)],
      ];
      for (const [what, input] of stale) {
        expect(shown(withAnswers(input, { businessRetirementPlan: true, businessHealthInsurance: true })), `${year}: ${what}`).toEqual(shown(input));
      }
      // The spouse's, on a joint return: a business taken off, a profit of 0 and a loss.
      const spouseStale: [string, EngineInput][] = [
        ["the spouse's business taken off", withAnswers(spouseBusiness(year), { hasSelfEmployment: false }, "p2")],
        ["the spouse's profit of 0", spouseProfitOf(0, year)],
        ["the spouse's loss", spouseProfitOf(-2000, year)],
      ];
      for (const [what, input] of spouseStale) {
        expect(shown(withAnswers(input, { businessRetirementPlan: true, businessHealthInsurance: true }, "p2")), `${year}: ${what}`).toEqual(shown(input));
      }
    }
  });
});

describe("the note on educator expenses (Schedule 1, line 11)", () => {
  const EDUCATOR = {
    2025: "Taxi doesn't take the deduction for educator expenses (Schedule 1, line 11). Who can take it, and how, is in the Instructions for Form 1040 (2025), Schedule 1, line 11",
    2026: "Taxi doesn't take the deductions for educator expenses, on Schedule 1, line 11, or as an itemized deduction on Schedule A. Who can take them, and how, is in the Instructions for Form 1040 (2026), Schedule 1, line 11, and the Instructions for Schedule A",
  };
  /** The note on the return's Finish and its worksheet. */
  const educator = (input: EngineInput, personId = "p1") => {
    const evaluation = new Evaluation(rulesOf(input), input);
    return (["finish", "worksheet"] as const).map((where) => notesOf(rulesOf(input), evaluation, personId, where).filter((note) => /educator/.test(note)));
  };

  it("is on Finish and the worksheet of a return with a Form W-2, in each year's words, whatever its box 1", () => {
    for (const year of YEARS) {
      expect(educator(business(year)), String(year)).toEqual([[EDUCATOR[year]], [EDUCATOR[year]]]);
      const blank = business(year);
      blank.slips[0]!.boxes["1"] = "0";
      expect(educator(blank)).toEqual([[EDUCATOR[year]], [EDUCATOR[year]]]);
      // Box 1 left blank: the page saves the W-2 without it, and it is still a Form W-2.
      const noBox1 = business(year);
      delete noBox1.slips[0]!.boxes["1"];
      expect(educator(noBox1)).toEqual([[EDUCATOR[year]], [EDUCATOR[year]]]);
    }
  });

  it("isn't on a return without a Form W-2, and names no form to add", () => {
    for (const year of YEARS) {
      // freelancer-single: two Forms 1099-NEC, no W-2.
      expect(educator(golden("freelancer-single", year)), String(year)).toEqual([[], []]);
      for (const input of [business(year), bothBusinesses(year)]) {
        const rules = rulesOf(input);
        expect(formsToAdd(rules, new Evaluation(rules, input), "p1").filter((each) => /educator|line 11/i.test(`${each.form} ${each.why}`))).toEqual([]);
      }
    }
  });

  it("is on a joint return once, when either spouse has a Form W-2, and on each separate return with a W-2 of its own", () => {
    for (const year of YEARS) {
      // The person preparing has the W-2; the spouse, Forms 1099-NEC.
      expect(educator(bothBusinesses(year)), String(year)).toEqual([[EDUCATOR[year]], [EDUCATOR[year]]]);
      // The spouse's W-2 only.
      const spouseOnly = bothBusinesses(year);
      spouseOnly.slips[0]!.person = "p2";
      expect(educator(spouseOnly)).toEqual([[EDUCATOR[year]], [EDUCATOR[year]]]);
      // The spouse's W-2 only, with box 1 left blank.
      const spouseNoBox1 = bothBusinesses(year);
      spouseNoBox1.slips[0]!.person = "p2";
      delete spouseNoBox1.slips[0]!.boxes["1"];
      expect(educator(spouseNoBox1)).toEqual([[EDUCATOR[year]], [EDUCATOR[year]]]);
      // Filing separately: on the return with the W-2, and not on the other.
      const separate = bothBusinesses(year);
      separate.family.filingStatus = "separate";
      expect([educator(separate, "p1"), educator(separate, "p2")]).toEqual([
        [[EDUCATOR[year]], [EDUCATOR[year]]],
        [[], []],
      ]);
    }
  });
});
