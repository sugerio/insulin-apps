import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Georgia's 2026 Form 500 (rules/us/2026/states/ga/, SUG-7137; figures SUG-7129): what it refuses, each refusal stopping
// the printing; Form 500 named by its agency while Taxi lists no Georgia form; and which questions it asks of whom. The
// amounts are the golden cases' (test/golden/us-2026/ga-*.json); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const georgiaQuestions = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => /^ga[A-Z]/.test(id));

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
    result.people.map((each) => {
      const other = result.people.find((them) => them.personId !== each.personId);
      return [each.personId, printBlockers(year, each, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

describe("Georgia's 2026 Form 500", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names Form 500 by its agency until it is listed", () => {
    const evaluation = new Evaluation(rules, golden("ga-single-wages-interest"));
    const self = evaluation.result().people[0]!;
    expect(balancesOf(rules, self.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Georgia", "0", "53"],
    ]);
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Georgia Department of Revenue", forms: ["Form 500"] });
    expect(blockers(golden("ga-single-wages-interest")).p1).toEqual([]);
    // A Florida resident with the same slips gets no Form 500, and isn't asked Georgia's questions.
    const florida = golden("ga-single-wages-interest");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^ga[A-Z]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^ga[A-Z]/.test(id))).toEqual([]);
  });

  it("shows the joint Form 500 on the person preparing's return, with both spouses' amounts", () => {
    const [self, spouse] = new Evaluation(rules, golden("ga-joint-children-unborn")).result().people;
    expect(self!.lines.filter((line) => line.id.startsWith("GA")).map((line) => line.id)).toEqual([
      "GA500.8", "GA500.10", "GA500.15c", "GA500.16", "GA500.22", "GA500.23", "GA500.28", "GA500.46", "GA500.45",
    ]);
    expect(spouse!.lines.filter((line) => line.id.startsWith("GA"))).toEqual([]);
    // Each spouse is asked about their own payments and contributions; the unborn dependents once, of the person preparing.
    expect(georgiaQuestions(golden("ga-joint-children-unborn"), "p1")).toContain("gaUnbornDependents");
    expect(georgiaQuestions(golden("ga-joint-children-unborn"), "p2")).toEqual(expect.arrayContaining(["gaPath2College", "gaEstimatedPayments"]));
    expect(georgiaQuestions(golden("ga-joint-children-unborn"), "p2")).not.toContain("gaUnbornDependents");
  });

  it("asks the retirement, military, low income and joint property questions only when they can matter", () => {
    // Under 62: the disability question, wages only too (the exclusion takes up to $5,000 of earned income); no military
    // question without a pension. At 62 or older, no disability question.
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).toContain("gaPermanentlyDisabled");
    expect(georgiaQuestions(golden("ga-tips-server"))).toContain("gaPermanentlyDisabled");
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).not.toContain("gaMilitaryRetirement");
    expect(georgiaQuestions(golden("ga-retiree-65-cap"))).not.toContain("gaPermanentlyDisabled");
    expect(georgiaQuestions(golden("ga-age-63-ira"))).not.toContain("gaPermanentlyDisabled");
    // Under 62 with a pension: the military question.
    expect(georgiaQuestions(golden("ga-military-retirees-joint"))).toContain("gaMilitaryRetirement");
    // The low income credit's questions only under $20,000 of federal AGI, the stepchild one of a child.
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).not.toContain("gaLowIncomeBarred");
    expect(georgiaQuestions(golden("ga-low-income-single"))).toContain("gaLowIncomeBarred");
    expect(person(golden("ga-low-income-family")).questions).toContain("gaLowIncomeBarred");
    // Itemizing: the other states' income tax; the standard deduction: not.
    expect(georgiaQuestions(golden("ga-itemized-joint"))).toContain("gaOtherStateIncomeTax");
    expect(georgiaQuestions(golden("ga-single-wages-interest"))).not.toContain("gaOtherStateIncomeTax");
    // Joint property only when moving income between the spouses could change their exclusions: not when each spouse's
    // own exclusion takes all of their retirement income.
    expect(georgiaQuestions(golden("ga-retirees-joint"))).not.toContain("gaJointlyOwned");
  });

  it("gives a disabled person under 62 the retirement income exclusion on wages alone, up to $5,000", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    const disabled = changed("ga-tips-server", { answers: { p1: { gaPermanentlyDisabled: true } } });
    expect(line(disabled, "GARIE.17")).toBe("5000");
    expect(line(disabled, "GA.retDisabled")).toBe("1");
    expect(line(golden("ga-tips-server"), "GARIE.17")).toBe("0");
  });

  it("subtracts each spouse's overtime up to $1,750 only for a full-time hourly employee", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    expect(line(golden("ga-airline-overtime-joint"), "GAS1.7")).toBe("2950");
    const salaried = changed("ga-airline-overtime-joint", { answers: { p1: { gaOvertimeFullTimeHourly: false } } });
    expect(line(salaried, "GAS1.7")).toBe("1200");
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const single = "ga-single-wages-interest";
    const cases: [string, EngineInput, string][] = [
      [
        "other Georgia additions",
        changed(single, { answers: { p1: { gaOtherAdditions: true } } }),
        "Other Georgia additions (Form 500 Schedule 1, lines 2 to 4), such as a Path2College withdrawal not used for education, a lump-sum distribution taxed on Form 4972 or a net operating loss carryover, aren't worked out by Taxi",
      ],
      [
        "other Georgia subtractions",
        changed(single, { answers: { p1: { gaOtherSubtractions: true } } }),
        "Other Georgia subtractions (Form 500 Schedule 1, line 12), such as contributions to another state's 529 plan, railroad retirement benefits, high-deductible health plan premiums, combat zone pay, mutual fund dividends from U.S. government obligations or a surviving family member's veterans benefits, aren't worked out by Taxi",
      ],
      [
        "Schedule 2 credits",
        changed(single, { answers: { p1: { gaSchedule2Credits: true } } }),
        "Georgia credits claimed on Form 500 Schedule 2, such as the qualified education expense (GOAL scholarship), rural hospital, education donation or foster child donation credits, can only be claimed on a return filed electronically, which Taxi doesn't do",
      ],
      [
        "other IND-CR credits",
        changed(single, { answers: { p1: { gaOtherCredits: true } } }),
        "Other Georgia credits claimed on Forms IND-CR, such as the qualified caregiving expense, disaster assistance, National Guard or disabled person home credits, aren't worked out by Taxi",
      ],
      [
        "a disabled person's retirement exclusion with a military one",
        // His only unearned income is the military pension.
        changed("ga-military-retirees-joint", { answers: { p1: { gaPermanentlyDisabled: true } } }),
        "Georgia's retirement income exclusion for a disabled person together with its military retirement exclusion (Schedule 1, pages 2 and 3) isn't worked out by Taxi",
      ],
      [
        "a part-year resident (the shared machinery, in Georgia's words)",
        changed(single, { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Georgia all of 2026: you file Form 500 with Schedule 3, which Taxi doesn't prepare",
      ],
      [
        "wages for another state (the shared machinery, in Georgia's words)",
        changed(single, { slips: golden(single).slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "AL" } } : slip)) }),
        "A form shows wages, or state tax withheld, for a state other than Georgia, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form 500, line 18) on your Georgia return",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
      });
    }

    it("the spouse's own items on a joint return, said on the spouse's return, and the joint Form 500 isn't printed", () => {
      const input = changed("ga-joint-children-unborn", { answers: { p2: { gaOtherCredits: true } } });
      const message = "Other Georgia credits claimed on Forms IND-CR, such as the qualified caregiving expense, disaster assistance, National Guard or disabled person home credits, aren't worked out by Taxi";
      expect(unhandled(input, "p2")).toContain(message);
      expect(new Evaluation(rules, input).line("p1", "GA500.16").value).toBeNull();
      expect(blockers(input).p2).toContain(message);
      expect(blockers(input).p1).not.toEqual([]);
    });

    it("income from property spouses own together, asked only when splitting it could change their exclusions", () => {
      // She is 46 now: her IRA distribution has no exclusion of its own, while his has room under $65,000.
      const input = golden("ga-retirees-joint");
      input.people[1]!.birthDate = "1980-03-03";
      expect(georgiaQuestions(input)).toContain("gaJointlyOwned");
      expect(unhandled(input)).toEqual([]);
      input.answers.p2 = { ...input.answers.p2, gaJointlyOwned: true };
      const message = "Georgia splits income from property you and your spouse own together equally between you for the retirement income exclusion (Schedule 1, page 2), which Taxi doesn't do";
      expect(unhandled(input)).toContain(message);
      expect(blockers(input).p1).toContain(message);
    });

    it("the low income credit filing separately, under $20,000 together, and none at $20,000 or more", () => {
      const w2 = (id: string, personId: string, wages: string): InputSlip => ({
        id, person: personId, type: "W2", issuer: "Example Shop", boxes: { "1": wages, "2": "0", "15": "GA", "16": wages, "17": "50" },
      });
      const low = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "9000"), w2("b", "p2", "6000")] });
      const message = "Filing separately, the Georgia low income credit is limited to what a joint return would get (O.C.G.A. 48-7A-3), which Taxi doesn't work out: file jointly, or work out Form 500 Line 17 yourself";
      expect(unhandled(low, "p1")).toContain(message);
      expect(blockers(low).p1).toContain(message);
      expect(blockers(low).p2).toContain(message);
      // Together $20,000: no credit on either return, and nothing refused.
      const enough = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "9000"), w2("b", "p2", "11000")] });
      expect(unhandled(enough, "p1")).not.toContain(message);
      expect(new Evaluation(rules, enough).line("p1", "GA500.17c").value?.toString()).toBe("0");
      // A spouse who received food stamps bars a joint return's credit: none on the other's separate return, nothing refused.
      const barred = changed("ga-married-filing-separately", { slips: [w2("a", "p1", "9000"), w2("b", "p2", "6000")], answers: { p2: { gaLowIncomeBarred: true } } });
      expect(unhandled(barred, "p1")).not.toContain(message);
      expect(new Evaluation(rules, barred).line("p1", "GA500.17c").value?.toString()).toBe("0");
    });

    it("a capital loss limited on the federal return, only where it could change someone's retirement income exclusion", () => {
      const message = "How a capital loss limited or carried over on your federal return (Form 1040, line 7a) counts for Georgia's retirement income exclusion (Schedule 1, page 2, line 9), or is shared between you and your spouse, isn't worked out by Taxi";
      const loss = (personId: string): InputSlip => ({ id: `${personId}-b-loss`, person: personId, type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "5000", "1E": "15000" } });
      // He is 70 with a $30,000 pension: a $10,000 loss limited to $3,000 makes his exclusion $27,000 or $20,000.
      const joint = changed("ga-retirees-joint", { answers: { p1: { hasBrokerSales: true } }, add: [loss("p1")] });
      expect(unhandled(joint)).toContain(message);
      expect(blockers(joint).p1).toContain(message);
      expect(unhandled(golden("ga-retirees-joint"))).not.toContain(message);
      expect(unhandled(golden("ga-capital-gains-joint-62-64"))).not.toContain(message);
      // He is 64 with $2,000 of dividends and a $9,000 net loss: his line 14 is 0 however the loss counts, so nothing is refused.
      const deep = changed("ga-capital-gains-joint-62-64", { slips: golden("ga-capital-gains-joint-62-64").slips.filter((slip) => slip.type !== "B").concat(loss("p1")) });
      expect(unhandled(deep)).not.toContain(message);
      // Single at 63 with a $15,000 IRA distribution and a $10,000 loss limited to $3,000: the exclusion is $17,000 or $10,000.
      const single = changed("ga-age-63-ira", { answers: { p1: { hasBrokerSales: true } }, add: [loss("p1")] });
      expect(unhandled(single)).toContain(message);
      // A carryover with no sales this year: his line 9 is 0 or the $10,000 carried over, less what the limit gives back.
      const carried = changed("ga-age-63-ira", { answers: { p1: { hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "10000" } } });
      expect(unhandled(carried)).toContain(message);
      // His own gain and carryover offset each other while his spouse's loss is limited: at $60,000 of pension, his
      // exclusion is $65,000 or $60,000, though the return's line 7a differs from their own nets by the $3,000 limit alone.
      const offset = golden("ga-retirees-joint");
      offset.people[1]!.birthDate = "1980-03-03";
      offset.answers.p1 = { ...offset.answers.p1, hasBrokerSales: true, hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "10000" };
      offset.answers.p2 = { ...offset.answers.p2, hasBrokerSales: true };
      offset.slips = offset.slips.map((slip) => (slip.id === "p1-r-0" ? { ...slip, boxes: { ...slip.boxes, "1": "60000", "2A": "60000" } } : slip)).concat(
        { id: "p1-b-gain", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "20000", "1E": "10000" } },
        loss("p2"),
      );
      expect(unhandled(offset)).toContain(message);
      // At the $65,000 limit either way ($100,000 of dividends), nothing is refused.
      const capped = changed("ga-retiree-65-cap", { answers: { p1: { hasBrokerSales: true } }, add: [loss("p1")] });
      expect(unhandled(capped)).not.toContain(message);
      // Both 65 with wages only, one with the loss: line 14 is 0 however the loss is counted, so nothing is refused.
      const wagesOnly = changed("ga-capital-gains-joint-62-64", {
        answers: { p1: { hasDividends: false } },
        slips: golden("ga-capital-gains-joint-62-64").slips.filter((slip) => slip.type === "W2").concat(loss("p1")),
      });
      wagesOnly.people[0]!.birthDate = "1960-03-03";
      wagesOnly.people[1]!.birthDate = "1960-04-04";
      expect(unhandled(wagesOnly)).not.toContain(message);
    });

    it("an unborn dependent on both separate returns", () => {
      const input = changed("ga-married-filing-separately", { answers: { p1: { gaUnbornDependents: "1" }, p2: { gaUnbornDependents: "1" } } });
      const message = "Filing separately, only one of you claims an unborn dependent (Form 500, Line 7b): enter it on one return";
      expect(unhandled(input, "p1")).toContain(message);
      expect(blockers(input).p1).toContain(message);
      const once = changed("ga-married-filing-separately", { answers: { p1: { gaUnbornDependents: "1" } } });
      expect(unhandled(once, "p1")).not.toContain(message);
    });
  });

  it("says when Georgia doesn't require the return", () => {
    const required = (input: EngineInput) => new Evaluation(rules, input).line("p1", "GA.required").value?.toString();
    expect(required(golden("ga-single-wages-interest"))).toBe("1");
    expect(required(golden("ga-dependent-claimable"))).toBe("0");
    // Someone who can be claimed with $3,000 of interest must file federally (unearned income over $1,350): so Georgia too.
    const interest = changed("ga-dependent-claimable", {
      answers: { p1: { hasWages: false, hasInterest: true } },
      slips: [{ id: "p1-int-0", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "3000" } }],
    });
    expect(required(interest)).toBe("1");
    // At 63 with an IRA distribution of exactly the federal standard deduction ($16,100): a federal return is required
    // ("at least"), though the retirement income exclusion leaves no Georgia AGI.
    const atThreshold = changed("ga-age-63-ira", {
      answers: { p1: { hasWages: false } },
      slips: [{ id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Fund IRA", boxes: { "1": "16100", "2A": "16100", "7A": "7" } }],
    });
    expect(new Evaluation(rules, atThreshold).line("p1", "GA500.10").value?.toString()).toBe("0");
    expect(required(atThreshold)).toBe("1");
  });
});
