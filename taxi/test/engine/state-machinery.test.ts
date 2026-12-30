import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput, type Explanation } from "../../src/app/shared/engine/evaluate.ts";
import { parseFormula } from "../../src/app/shared/engine/formula.ts";
import { STATE_WORDS, loadRuleSet, slipCode, type CompiledRules, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { agencyOf, formsNotOut, notesOf, printBlockers, stateJoint, statesOf } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT, RULES_ROOT } from "../../scripts/rules-source.ts";
import { zephyrRules } from "../support/state-machinery.ts";

// The shared state machinery of 2026 (rules/us/2026/state-returns.yaml, SUG-7132): a state's return beside the federal
// one, its withholding from the person's own forms, the hooks its file fills in (its filing requirement, and whether a
// couple's return is joint), its form named by its agency while it isn't out, and what it refuses, said in the state's
// own words. Zephyr (ZZ, test/fixtures/state-machinery/) is a fictional state put into a scratch copy of the 2026 rules,
// as a real state's folder goes.

const ANSWERS = {
  hasWages: true,
  hasInterest: false,
  hasTipsOrOvertime: false,
  canBeClaimed: false,
  isBlind: false,
  estimatedPayments: "0", extensionPayment: "0",
  hasCarLoan: false,
  hasSelfEmployment: false,
  hasStudentLoan: false,
  paidForEducation: false,
  hasDividends: false,
  hasBrokerSales: false,
  hasIraDistribution: false,
  hasPension: false,
  hasSocialSecurity: false,
  hasLossCarryover: false,
  hasHsa: false,
  hasIraContribution: false, hasRothContribution: false,
  hasItemized: false,
  hasOtherIncome: false,
  medicaidWaiverPayments: false,
  otherSchedule2Tax: false,
  inmateWages: false,
  qualifiedOpportunityFund: false,
  hasOtherSales: false,
  hasOtherInterest: false,
  foreignTrust: false,
  nomineeAmounts: false,
  hasForeignAccounts: false,
  paidForCare: false,
  digitalAssets: false,
  hasValidSSN: true, livedAbroadPartYear: false, hasForeignIncomeOrFunds: false,
  died: "no",
  livedInStateAllYear: true,
};
type Answers = Record<string, string | boolean>;
type InputSlip = EngineInput["slips"][number];
const w2 = (id: string, person: string, boxes: Record<string, string>): InputSlip => ({ id, person, type: "W2", issuer: "Example Works", boxes });

/** One person living in `state` on December 31, with a W-2 of $60,000 whose state boxes are `stateBoxes`. */
function single(state: string, { answers = {}, slips }: { answers?: Answers; slips?: InputSlip[] } = {}): EngineInput {
  return {
    country: "us",
    year: 2026,
    people: [{ id: "p1", name: "Robin Example", role: "self", birthDate: "1985-04-05", province: state, residentAllYear: true }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { p1: { ...ANSWERS, hasMarketplace: false, registeredPartnerInCommunityState: false, ...answers } },
    slips: slips ?? [w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "ZZ", "16": "60000", "17": "2500" })],
  };
}

/** A married couple filing jointly, living in `states` on December 31, each with a W-2 for their own state. */
function joint(states: [string, string], { answers = [{}, {}], slips }: { answers?: [Answers, Answers]; slips?: InputSlip[] } = {}): EngineInput {
  return {
    country: "us",
    year: 2026,
    people: [
      { id: "p1", name: "Robin Example", role: "self", birthDate: "1985-04-05", province: states[0], residentAllYear: true },
      { id: "p2", name: "Kai Example", role: "spouse", birthDate: "1986-07-08", province: states[1], residentAllYear: true },
    ],
    family: { maritalStatus: "married", dependants: [], filingStatus: "joint" },
    answers: {
      p1: { ...ANSWERS, hasMarketplace: false, partnerNotMarried: false, earlierMarriageInCommunityState: false, ...answers[0] },
      p2: { ...ANSWERS, ...answers[1] },
    },
    slips: slips ?? [
      w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": states[0], "16": "60000", "17": "2500" }),
      w2("w2", "p2", { "1": "40000", "2": "3000", "4": "2480", "5": "40000", "6": "580", "15": states[1], "16": "40000", "17": "1200" }),
    ],
  };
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
function blockers(rules: RuleSet, input: EngineInput): Record<string, string[]> {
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

const unhandled = (rules: RuleSet, input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;

describe("the shared state machinery for 2026", () => {
  const rules = zephyrRules();
  const zephyr = rules.states.find((state) => state.code === "ZZ")!;

  it("shows a full-year resident's state return beside the federal one, with its own state's withholding, and prints it", () => {
    const input = single("ZZ", {
      slips: [
        w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "ZZ", "16": "60000", "17": "2500" }),
        { id: "i1", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "1000", "15": "ZZ", "17": "40" } },
      ],
      answers: { hasInterest: true },
    });
    const evaluation = new Evaluation(rules, input);
    const person = evaluation.result().people[0]!;
    // Federal AGI $61,000: Zephyr's 4% is $2,440; withheld $2,500 (W-2 box 17) and $40 (1099-INT box 17), both for ZZ.
    expect(Object.fromEntries(person.lines.filter((line) => line.id.startsWith("ZZ.")).map((line) => [line.id, line.value]))).toEqual({
      "ZZ.tax": "2440",
      "ZZ.payments": "2540",
      "ZZ.refund": "100",
      "ZZ.owing": "0",
    });
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Zephyr", "100", "0"],
    ]);
    expect(evaluation.line("p1", "ST.ownWages").value?.toString()).toBe("60000");
    expect(evaluation.line("p1", "ST.ownWithheld").value?.toString()).toBe("2540");
    expect(statesOf(rules, evaluation, "p1").map((state) => state.code)).toEqual(["ZZ"]);
    expect(blockers(rules, input).p1).toEqual([]);
    // A Florida resident with the same W-2 gets no Zephyr return, and none of its withholding.
    const florida = new Evaluation(rules, single("FL"));
    expect(balancesOf(rules, florida.result().people[0]!.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(florida.line("p1", "ST.ownWithheld").value?.toString()).toBe("0");
  });

  it("names a state's form by its agency while it isn't out, and prints the rest", () => {
    const evaluation = new Evaluation(rules, single("ZZ"));
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Zephyr Department of Revenue", forms: ["Form ZZ-40"] });
    expect(agencyOf("revenue.zephyr.example.test", rules)).toBe("Zephyr Department of Revenue");
    // Not for a return without Zephyr's.
    const florida = new Evaluation(rules, single("FL"));
    expect(formsNotOut(rules, florida, "p1").map((each) => each.agency)).not.toContain("Zephyr Department of Revenue");
    // Once a form of its own is printed (on its site), it isn't named.
    const federal = rulesFor("us", 2025)!.forms.get("F1040")!;
    const printing = (title: string): RuleSet => ({
      ...rules,
      forms: new Map([...rules.forms, ["ZZ", { ...federal, title, url: "https://revenue.zephyr.example.test/2026/zz.pdf" }]]),
    });
    // A schedule of its own that is out doesn't take its form's place; its form, once out, isn't named.
    const schedule = printing("Schedule ZZ-A, Zephyr additions");
    expect(formsNotOut(schedule, new Evaluation(schedule, single("ZZ")), "p1")).toContainEqual({ agency: "Zephyr Department of Revenue", forms: ["Form ZZ-40"] });
    const form = printing("Form ZZ-40, Zephyr resident return");
    expect(formsNotOut(form, new Evaluation(form, single("ZZ")), "p1").map((each) => each.agency)).not.toContain("Zephyr Department of Revenue");
  });

  it("asks whether they lived in the state all year, and refuses a part-year resident or nonresident, the person's and the spouse's", () => {
    const unanswered = single("ZZ");
    delete unanswered.answers.p1!.livedInStateAllYear;
    expect(new Evaluation(rules, unanswered).result().people[0]!.missing.map((each) => each.question)).toContain("livedInStateAllYear");

    const moved = single("ZZ", { answers: { livedInStateAllYear: false } });
    expect(unhandled(rules, moved)).toEqual(["You didn't live in Zephyr all of 2026: you file Form ZZ-40NR, which Taxi doesn't prepare"]);
    expect(blockers(rules, moved).p1).toContain("You didn't live in Zephyr all of 2026: you file Form ZZ-40NR, which Taxi doesn't prepare");

    const spouseMoved = joint(["ZZ", "ZZ"], { answers: [{}, { livedInStateAllYear: false }] });
    const message = "Your spouse didn't live in Zephyr all of 2026: you file Form ZZ-40NR, which Taxi doesn't prepare";
    expect(unhandled(rules, spouseMoved)).toEqual([message]);
    // Printing stops for both: the joint return is the person preparing's, and the spouse's Finish shows it too.
    const stopped = blockers(rules, spouseMoved);
    expect(stopped.p1).toContain(message);
    expect(stopped.p2).toContain(`Spouse: ${message}`);
    // Both lived there all year: nothing refused, and nothing stops the printing.
    expect(blockers(rules, joint(["ZZ", "ZZ"]))).toEqual({ p1: [], p2: [] });
  });

  it("refuses wages or state tax for another state, naming the credit and the state's agreements, on the person's forms and the spouse's", () => {
    const tail = "Taxi doesn't work out the credit for tax paid to another state (Schedule ZZ-CR) on your Zephyr return, or what Zephyr's reciprocity agreements with other states change";
    const own = `A form shows wages, or state tax withheld, for a state other than Zephyr, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. ${tail}`;
    const theirs = `A form of your spouse's shows wages, or state tax withheld, for a state other than Zephyr, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. ${tail}`;
    // Wisconsin wages on a second W-2.
    const wisconsin = single("ZZ", {
      slips: [
        w2("w1", "p1", { "1": "40000", "2": "4000", "4": "2480", "5": "40000", "6": "580", "15": "ZZ", "16": "40000", "17": "1600" }),
        w2("w2", "p1", { "1": "20000", "2": "2000", "4": "1240", "5": "20000", "6": "290", "15": "WI", "16": "20000" }),
      ],
    });
    expect(unhandled(rules, wisconsin)).toEqual([own]);
    expect(blockers(rules, wisconsin).p1).toContain(own);
    // SUG-4241's notice of Wisconsin's agreement shows alongside.
    expect(notesOf(rules, new Evaluation(rules, wisconsin), "p1", "finish").join("\n")).toContain("Wisconsin generally doesn't tax");
    // Another state's tax withheld on a 1099, and state tax withheld for no state named.
    const interest = single("ZZ", { answers: { hasInterest: true }, slips: [...single("ZZ").slips, { id: "i1", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "500", "15": "IL", "17": "20" } }] });
    expect(unhandled(rules, interest)).toEqual([own]);
    const unnamed = single("ZZ", { slips: [w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "16": "60000", "17": "2500" })] });
    expect(unhandled(rules, unnamed)).toEqual([own]);
    // A second state's box 15 with neither wages nor tax in it refuses nothing.
    const empty = single("ZZ", { slips: [...single("ZZ").slips, w2("w2", "p1", { "1": "100", "5": "100", "15": "WI" })] });
    expect(unhandled(rules, empty)).toEqual([]);
    // The spouse's forms, on a joint return: printing stops on both returns.
    const spouseWages = joint(["ZZ", "ZZ"], {
      slips: [
        w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "ZZ", "16": "60000", "17": "2500" }),
        w2("w2", "p2", { "1": "40000", "2": "3000", "4": "2480", "5": "40000", "6": "580", "15": "IL", "16": "40000", "17": "1900" }),
      ],
    });
    expect(unhandled(rules, spouseWages)).toEqual([theirs]);
    const stopped = blockers(rules, spouseWages);
    expect(stopped.p1).toContain(theirs);
    expect(stopped.p2).toContain(`Spouse: ${theirs}`);
  });

  it("refuses a joint return of spouses living in two states, whichever of them lives in the state, without asking about the year", () => {
    const message =
      "One of you lived in another state on December 31: with a joint federal return, your Zephyr return is then Form ZZ-40NR, or a return apart from your spouse's, which Taxi doesn't prepare";
    for (const states of [["ZZ", "FL"], ["FL", "ZZ"]] as [string, string][]) {
      const input = joint(states);
      expect(unhandled(rules, input), states.join(" and ")).toEqual([message]);
      const stopped = blockers(rules, input);
      expect(stopped.p1).toContain(message);
      expect(stopped.p2).toContain(`Spouse: ${message}`);
      // Whether they lived there all year isn't asked: the return is refused either way.
      for (const each of [0, 1]) delete input.answers[`p${each + 1}`]!.livedInStateAllYear;
      expect(new Evaluation(rules, input).result().people[0]!.missing.map((each) => each.question)).not.toContain("livedInStateAllYear");
    }
  });

  it("explains each refusal in the state's own words: How it was worked out names the state, never its placeholders", () => {
    // An explanation shows each line's formula (EstimateCard, "How it was worked out"), its unsupported() reasons written
    // as the return says them: in the words of the state of the return the line is on.
    const placeholder = new RegExp(`\\{(${STATE_WORDS.join("|")})\\}`);
    const refusals = [...rules.lines.values()].filter((line) => placeholder.test(line.text)).map((line) => line.id);
    expect(refusals).toEqual(["ST.scopeSpouse", "ST.scopeResidency", "ST.scopeOtherState", "ST.scopeCanadianWages"]);
    /** Every formula an explanation shows, through its inputs. */
    const formulas = (explanation: Explanation): string[] => [...(explanation.formula === undefined ? [] : [explanation.formula]), ...explanation.inputs.flatMap(formulas)];
    const wisconsin = single("ZZ", { slips: [...single("ZZ").slips, w2("w2", "p1", { "1": "20000", "5": "20000", "15": "WI", "16": "20000" })] });
    const cases: [string, EngineInput][] = [
      ["a part-year resident", single("ZZ", { answers: { livedInStateAllYear: false } })],
      ["a spouse who moved", joint(["ZZ", "ZZ"], { answers: [{}, { livedInStateAllYear: false }] })],
      ["another state's wages", wisconsin],
      ["spouses in two states", joint(["ZZ", "FL"])],
      ["spouses in two states, the other way round", joint(["FL", "ZZ"])],
    ];
    for (const [name, input] of cases) {
      const evaluation = new Evaluation(rules, input);
      const refused = evaluation.result().people.flatMap((person) => person.unhandled);
      expect(refused.length, name).toBeGreaterThan(0);
      for (const person of input.people) {
        // Each refusal's own line, and the state's return through every line it reads.
        for (const id of refusals) {
          const formula = evaluation.explain(person.id, `line.${id}`).formula!;
          expect(formula, `${name}, ${person.id}: ${id}`).not.toMatch(placeholder);
          expect(formula, `${name}, ${person.id}: ${id}`).toContain("Zephyr");
        }
        const shown = formulas(evaluation.explain(person.id, "line.ZZ.tax"));
        expect(shown.filter((formula) => placeholder.test(formula)), `${name}, ${person.id}`).toEqual([]);
        // The reason the return gives is the one its explanation shows.
        for (const reason of refused) expect(shown.join("\n"), `${name}, ${person.id}`).toContain(reason);
      }
    }
    // A line for each dependant is explained in the same words as its reason (none of 2026's has the state's words yet).
    const text = 'unsupported("A dependant of yours lived outside {state}, which {partYearForm} asks about")';
    const withChild: RuleSet = { ...rules, lines: new Map(rules.lines).set("ZZ.child", { id: "ZZ.child", label: "A dependant outside Zephyr", text, formula: parseFormula(text), each: "dependant" }) };
    const family: EngineInput = { ...single("ZZ"), family: { maritalStatus: "single", dependants: [{ id: "d1", name: "Sam Example", birthDate: "2016-06-01" }] } };
    const [child] = new Evaluation(withChild, family).explain("p1", "dependants.ZZ.child").inputs;
    expect(child!.formula).toBe('unsupported("A dependant of yours lived outside Zephyr, which Form ZZ-40NR asks about")');
    expect(child!.notes).toEqual(["A dependant of yours lived outside Zephyr, which Form ZZ-40NR asks about"]);
  });

  it("reads the hooks its file fills in: its filing requirement, and whether a couple's return is joint", () => {
    // Under Zephyr's $10,000 threshold: prepared all the same, and said not to be required: $400 withheld gets back $80
    // of the $320 of tax.
    const low = single("ZZ", { slips: [w2("w1", "p1", { "1": "8000", "2": "0", "4": "496", "5": "8000", "6": "116", "15": "ZZ", "16": "8000", "17": "400" })] });
    const notRequired = "Zephyr's filing requirement doesn't ask you to file Form ZZ-40 for 2026: Taxi prepared it all the same. File it to get back Zephyr tax withheld, or a refundable Zephyr credit, on it";
    expect(notesOf(rules, new Evaluation(rules, low), "p1", "finish")).toContain(notRequired);
    expect(notesOf(rules, new Evaluation(rules, low), "p1", "worksheet")).toContain(notRequired);
    expect(notesOf(rules, new Evaluation(rules, single("ZZ")), "p1", "finish")).not.toContain(notRequired);
    // With $300 withheld, $20 of its tax is due: the return is filed and the tax paid, whatever the filing requirement
    // says (SUG-11124). Its owing line's id has no number, so no line is named.
    const owing = single("ZZ", { slips: [w2("w1", "p1", { "1": "8000", "2": "0", "4": "496", "5": "8000", "6": "116", "15": "ZZ", "16": "8000", "17": "300" })] });
    const due =
      "Zephyr's filing requirement doesn't ask you to file Form ZZ-40 for 2026, but your return shows $20.00 of Zephyr tax due, which you owe all the same: file Form ZZ-40 and pay it by its due date, as filing alone doesn't pay it";
    expect(notesOf(rules, new Evaluation(rules, owing), "p1", "finish")).toContain(due);
    expect(notesOf(rules, new Evaluation(rules, owing), "p1", "finish")).not.toContain(notRequired);
    // Its own line says whether the couple's return is joint, and the worksheet's words follow it.
    const couple = new Evaluation(rules, joint(["ZZ", "ZZ"]));
    const line = (id: string) => couple.line("p1", id).value;
    expect(stateJoint(zephyr, false, line)).toBe(true);
    expect(stateToDo(zephyr, stateJoint(zephyr, false, line), line)).toEqual([zephyr.toDo.joint]);
    const alone = new Evaluation(rules, single("ZZ"));
    expect(stateJoint(zephyr, true, (id) => alone.line("p1", id).value)).toBe(false);
  });
});

describe("Washington's capital gains excise tax (2026)", () => {
  // SUG-7124's cases (test/golden/us-2026/wa-cgt-*.json), under the return Taxi works out since SUG-12268 (Figures:
  // SUG-11032): what Finish and the worksheet say of it, alike, after the worksheet's "Washington has no state income
  // tax return for wages and interest". On a joint return, only your side says it. The return's own cases, the order of
  // its questions and its list for My DOR are in test/engine/washington.test.ts.
  const rules = rulesFor("us", 2026)!;
  const notes = (name: string, personId = "p1") => {
    const golden = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
    const evaluation = new Evaluation(rules, golden.input);
    const washington = (note: string) => note.includes("Washington");
    const [finish, worksheet] = [notesOf(rules, evaluation, personId, "finish").filter(washington), notesOf(rules, evaluation, personId, "worksheet").filter(washington)];
    expect(worksheet).toEqual(finish);
    return finish;
  };
  const directions =
    "File it online in the Washington Department of Revenue's My DOR (dor.wa.gov), with a copy of this federal return, and pay the tax by April 15, 2027, even if you get an extension to file. If you paid some of this tax ahead (from October 15, 2026), My DOR subtracts it when you file (Return totals). If you asked for an extension, file by the extended date, but the tax is still due by April 15, 2027. The tax is 7% of the first $1 million of your taxable Washington capital gains, and 9.9% of the part over $1 million. What to enter in My DOR follows, page by page, in its own words";
  const anyway = "If you asked the Department of Revenue for an extension or made a payment, you file a return anyway";

  it("says the return is due, with its tax, then lists My DOR's entries, for one person or a couple", () => {
    const due = (tax: string, taxable: string, gains: string) =>
      `Washington capital gains excise tax: a Washington capital gains excise tax return is due by April 15, 2027, with a tax of ${tax}. Your Washington capital gains are ${taxable}: long-term capital gains of ${gains}, less Washington's 2026 standard deduction of $290,000. Taxi counts every long-term sale on your Forms 1099-B and every capital gain distribution as Washington's, made while Washington was your home, and your carryover as you answered. My DOR works the tax out itself: check that it shows the same amounts. ${directions}`;
    // $1 over the deduction: $0.07 of tax.
    const single = notes("wa-cgt-single-above");
    expect(single[0]).toBe(due("$0.07", "$1.00", "$290,001.00"));
    expect(single.slice(1).map((note) => note.split(":")[0])).toEqual([
      "Washington capital gains excise tax in My DOR, first",
      "Washington capital gains excise tax in My DOR, Enter total capital gains",
      "Washington capital gains excise tax in My DOR, Gains/losses allocated to WA",
      "Washington capital gains excise tax in My DOR, Charitable donation deduction, Qualified family-owned small business deduction, Other deductions, Taxes paid to other jurisdictions and Credit for B&O tax paid",
      "Washington capital gains excise tax in My DOR, Summary",
      "Washington capital gains excise tax in My DOR, Upload attachments",
    ]);
    // Each spouse's gains under $290,000, but one deduction for the two: a joint return, on your side only.
    expect(notes("wa-cgt-joint-above")[0]).toBe(due("$700.00", "$10,000.00", "$300,000.00"));
    expect(notes("wa-cgt-joint-above")[1]).toMatch(/On Taxpayer filing status, choose married filing jointly, and enter your spouse's ID type, ID number, first name and last name as the Secondary taxpayer$/);
    expect(notes("wa-cgt-joint-above", "p2")).toEqual([]);
    expect(notes("wa-cgt-short-term-loss")[0]).toBe(due("$700.00", "$10,000.00", "$300,000.00"));
    expect(notes("wa-cgt-distributions-only")[0]).toBe(due("$350.00", "$5,000.00", "$295,000.00"));
    // A carryover from sales before 2022, added back.
    expect(notes("wa-cgt-carryover-may-be-due")[0]).toBe(due("$2,100.00", "$30,000.00", "$320,000.00"));
  });

  it("says no return is due where the gains Washington counts aren't over the deduction, once Taxi asked", () => {
    // A couple's $40,000 carryover from Washington sales made in 2022 or later, which Washington subtracts too.
    expect(notes("wa-cgt-joint-both-wa-carryover")).toEqual([
      `Washington capital gains excise tax: no Washington capital gains excise tax return is due. The long-term capital gains Washington counts, $280,000.00, aren't more than its 2026 standard deduction of $290,000. ${anyway}`,
    ]);
    expect(notes("wa-cgt-joint-both-wa-carryover", "p2")).toEqual([]);
  });

  it("says why it doesn't work out the return of spouses in two states, with the filing directions and no amount", () => {
    const elsewhere = `Washington capital gains excise tax: Taxi didn't work out your Washington capital gains excise tax return. One of you lived in another state on December 31. Your joint Washington return then counts each spouse's long-term gains from sales made while Washington was their home, which Taxi can't tell apart. A Washington capital gains excise tax return is due if the tax, counted that way, is more than 0. If one is, file it online in the Washington Department of Revenue's My DOR (dor.wa.gov), with a copy of this federal return, and pay the tax by April 15, 2027, even if you get an extension to file. ${anyway}. The tax is 7% of the first $1 million of your taxable Washington capital gains, and 9.9% of the part over $1 million`;
    for (const name of ["wa-cgt-joint-spouse-elsewhere", "wa-cgt-joint-spouse-elsewhere-loss"]) {
      expect(notes(name), name).toEqual([elsewhere]);
      expect(notes(name, "p2"), name).toEqual([]);
    }
  });

  it("says what Washington counts when the gains aren't over the deduction, and nothing outside Washington", () => {
    const under = `A Washington capital gains excise tax return is due only when the long-term capital gains it counts are more than $290,000 for 2026 (one deduction for a married couple or state registered domestic partners), and those on your Schedule D aren't. Washington counts only sales made while it was your home, and doesn't subtract losses from sales made before you moved there. ${anyway}`;
    expect(notes("wa-cgt-single-at-deduction")).toEqual([under]);
    expect(notes("wa-cgt-single-below")).toEqual([under]);
    // Both spouses in Washington: one individual with one deduction (RCW 82.87.120), so her loss offsets his gain.
    expect(notes("wa-cgt-joint-both-wa-loss")).toEqual([under]);
    expect(notes("wa-cgt-joint-both-wa-loss", "p2")).toEqual([]);
    expect(notes("wa-cgt-florida-not-washington")).toEqual([]);
    // No long-term gains or losses at all: nothing about it.
    const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/wa-cgt-single-below.json"), "utf8")) as { input: EngineInput };
    const wagesOnly = { ...golden.input, answers: { p1: { ...golden.input.answers.p1, hasBrokerSales: false } }, slips: golden.input.slips.filter((slip) => slip.type === "W2") };
    expect(notesOf(rules, new Evaluation(rules, wagesOnly), "p1", "finish").filter((note) => note.includes("Washington"))).toEqual([]);
  });
});

describe("a 2026 W-2's box 20 with another locality", () => {
  it("is New York City or Yonkers to New York's return only when it says so", () => {
    const rules = rulesFor("us", 2026)!;
    const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/ny-single-albany.json"), "utf8")) as { input: EngineInput };
    const withLocality = (locality: string): EngineInput => ({
      ...golden.input,
      slips: golden.input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 18: "60000", 19: "700", 20: locality } } : slip)),
    });
    // Another place: neither city's tax, and New York says it doesn't handle it, as before.
    const elsewhere = new Evaluation(rules, withLocality("PHILADELPHIA"));
    expect(["NYS.ownNycWithheld", "NYS.ownYonkersWithheld", "NYS.ownOtherLocalTax"].map((id) => elsewhere.line("p1", id).value?.toString())).toEqual(["0", "0", "700"]);
    expect(elsewhere.result().people[0]!.unhandled).toContain(
      "A form shows local tax withheld for a place other than New York City or Yonkers, or doesn't name the place: check box 20 of each W-2 (and box 18 of each 1099-R) at Confirm",
    );
    // New York City's code: its tax, as before.
    expect(new Evaluation(rules, withLocality("NYC")).line("p1", "NYS.ownNycWithheld").value?.toString()).toBe("700");
  });

  it("reads New York City by the names a W-2 prints for it as its code, and only names as Taxi keeps them can be such names", () => {
    const w2 = rulesFor("us", 2026)!.slips.get("W2")!;
    expect(["New York City", " ny  city ", "NYC", "nyc", "Yonkers", "New York"].map((value) => slipCode(w2, "20", value))).toEqual(["NYC", "NYC", "NYC", "NYC", "YONKERS", "NEW YORK"]);
    // 2025's box 20 holds its codes only.
    expect(slipCode(rulesFor("us", 2025)!.slips.get("W2")!, "20", "New York City")).toBeNull();
    const compiled = compiledRulesFor("us", 2026)!;
    const withAliases = (aliases: Record<string, Record<string, string[]>>) => () => loadRuleSet({ ...compiled, slips: { ...compiled.slips, W2: { ...compiled.slips.W2!, aliases } } });
    expect(withAliases({ 20: { NYC: ["New York City"] } })).toThrow("isn't a name in capitals with single spaces");
    expect(withAliases({ 20: { BOSTON: ["CITY OF BOSTON"] } })).toThrow("box 20 has no code BOSTON");
    expect(withAliases({ 15: { NY: ["NEW YORK"] } })).toThrow("list it in otherNames");
  });

  it("still works out a W-2 kept with a name its rules came to read as a code, and refuses a value not kept as Taxi keeps one", () => {
    const rules = rulesFor("us", 2026)!;
    const golden = JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026/ny-single-albany.json"), "utf8")) as { input: EngineInput };
    const withLocality = (locality: string): EngineInput => ({
      ...golden.input,
      slips: golden.input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 18: "60000", 19: "700", 20: locality } } : slip)),
    });
    // Saved before NEW YORK CITY was one of NYC's names: not New York City's tax until saved again, and New York says to check box 20.
    const before = new Evaluation(rules, withLocality("NEW YORK CITY"));
    expect(before.line("p1", "NYS.ownNycWithheld").value?.toString()).toBe("0");
    expect(before.result().people[0]!.unhandled.join("\n")).toContain("check box 20 of each W-2");
    expect(() => new Evaluation(rules, withLocality("nyc"))).toThrow("box 20 holds nyc");
  });
});

describe("every 2026 state with a folder of its own", () => {
  /** Whether the state's return refuses a resident who didn't live there all year, in its own words (ST.scope). */
  const refusesPartYear = (rules: RuleSet, code: string) => {
    const state = rules.states.find((each) => each.code === code)!;
    const boxes = { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": code, "16": "60000", "17": "2500" };
    const input = single(code, { answers: { livedInStateAllYear: false }, slips: [w2("w1", "p1", boxes)] });
    return unhandled(rules, input).includes(`You didn't live in ${state.name} all of ${rules.year}: you file ${state.partYearForm}, which Taxi doesn't prepare`);
  };

  it("refuses on its return what the shared machinery refuses, and names its agency, as Zephyr does", () => {
    const zephyr = zephyrRules();
    expect(refusesPartYear(zephyr, "ZZ")).toBe(true);
    for (const year of readdirSync(join(RULES_ROOT, "us")).filter((each) => Number(each) >= 2026)) {
      const folders = join(RULES_ROOT, "us", year, "states");
      if (!existsSync(folders)) continue;
      const rules = rulesFor("us", Number(year))!;
      for (const code of readdirSync(folders).map((each) => each.toUpperCase())) {
        // Its scope line adds line.ST.scope, which its tax reads (rules/us/2026/state-returns.yaml).
        expect(refusesPartYear(rules, code), `${year} ${code}`).toBe(true);
        expect(rules.states.find((each) => each.code === code)!.agency, `${year} ${code}: its agency and site, for its forms not out yet`).toBeDefined();
      }
    }
  });
});

describe("wages from a Canadian employer on a 2026 state return", () => {
  // Someone in a state on December 31 enters a Canadian employer's wages under Income from Canada, after the gate's Yes
  // (SUG-11455; a mover too, SUG-11452): no W-2 shows them, so a return that takes its wages from box 16 of the W-2s
  // alone adds them (SUG-11454 §4), and one that starts from federal adjusted gross income has them already.
  const rules = rulesFor("us", 2026)!;
  const canadian: Answers = {
    livedAbroadPartYear: true, usHomeHalfYear: true, hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianWages: "30000",
    canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0", canadianInvestmentTax: "0",
    canadianWagesWorkInUs: "no", w2WagesWorkInCanada: "0", claimForeignExclusion: false,
    hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
  };
  const boxes = (code: string) => ({ "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": code, "16": "60000", "17": "2500" });
  /** Each state's wages line, which takes a W-2's box 16: Form 1 line 3, NJ-1040 line 15 and PA-40 line 1a. */
  const WAGES: Record<string, string> = { MA: "MA1.3", NJ: "NJ1040.15", PA: "PA40.1a" };

  it("adds them to the wages of a return whose wages come from the Forms W-2 alone (Massachusetts, New Jersey and Pennsylvania), the person's and the spouse's", () => {
    for (const code of ["MA", "NJ", "PA"]) {
      const alone = single(code, { answers: canadian, slips: [w2("w1", "p1", boxes(code))] });
      expect(new Evaluation(rules, alone).line("p1", WAGES[code]!).value?.toString(), code).toBe("90000");
      expect(unhandled(rules, alone).filter((reason) => reason.includes("Canadian employer")), code).toEqual([]);
      expect(new Evaluation(rules, single(code, { slips: [w2("w1", "p1", boxes(code))] })).line("p1", WAGES[code]!).value?.toString(), code).toBe("60000");
      const couple = joint([code, code], {
        answers: [{}, canadian],
        slips: [w2("w1", "p1", boxes(code)), w2("w2", "p2", { ...boxes(code), "1": "40000", "16": "40000" })],
      });
      expect(new Evaluation(rules, couple).line("p1", WAGES[code]!).value?.toString(), code).toBe("130000");
      expect(unhandled(rules, couple).filter((reason) => reason.includes("Canadian employer")), code).toEqual([]);
    }
  });

  it("refuses them with ST.scopeCanadianWages on a return that takes its wages from the Forms W-2 alone and doesn't add them, in its state's words (Zephyr)", () => {
    const input = single("ZZ", { answers: canadian, slips: [w2("w1", "p1", boxes("ZZ"))] });
    expect(new Evaluation(zephyrRules(), input).explain("p1", "line.ST.scopeCanadianWages").notes).toEqual([
      "Your wages from a Canadian employer, entered under Income from Canada, aren't on a Form W-2: Taxi's Zephyr return takes wages from box 16 of the Forms W-2 alone, and doesn't add them",
    ]);
  });

  it("keeps them on a return that starts from federal adjusted gross income, as Georgia's does", () => {
    const input = single("GA", { answers: canadian, slips: [w2("w1", "p1", boxes("GA"))] });
    expect(unhandled(rules, input).filter((reason) => reason.includes("wages from a Canadian employer"))).toEqual([]);
    expect(new Evaluation(rules, input).line("p1", "F1040.1z").value?.toString()).toBe("90000");
  });

  /** A golden case with one person's W-2 replaced by the same wages from a Canadian employer, entered under Income from Canada. */
  const fromCanada = (file: string, personId: string): { before: EngineInput; after: EngineInput } => {
    const before = (JSON.parse(readFileSync(join(APP_ROOT, "test/golden/us-2026", file), "utf8")) as { input: EngineInput }).input;
    const slip = before.slips.find((each) => each.person === personId && each.type === "W2")!;
    const answers = { ...before.answers, [personId]: { ...before.answers[personId], ...canadian, canadianWages: slip.boxes["1"]!, hasWages: false } };
    return { before, after: { ...before, answers, slips: before.slips.filter((each) => each !== slip) } };
  };
  const lineOf = (input: EngineInput, personId: string, id: string) => new Evaluation(rules, input).line(personId, id).value?.toString();

  it("counts them as earned income in Georgia's retirement income exclusion, as a W-2's wages", () => {
    const { before, after } = fromCanada("ga-age-63-side-business.json", "p1");
    expect(lineOf(after, "p1", "F1040.11a")).toBe(lineOf(before, "p1", "F1040.11a"));
    for (const id of ["GA.ownEarned", "GARIE.1", "GARIE.17", "GA500.16"]) expect(lineOf(after, "p1", id), id).toBe(lineOf(before, "p1", id));
    expect(unhandled(rules, after)).toEqual([]);
  });

  it("counts them as qualifying income for Ohio's joint filing credit, as a W-2's wages", () => {
    const { before, after } = fromCanada("oh-joint-jfc-at-75000.json", "p2");
    expect(lineOf(after, "p1", "F1040.11a")).toBe(lineOf(before, "p1", "F1040.11a"));
    for (const id of ["OH.qualifyingSpouse", "OHCR.11"]) expect(lineOf(after, "p1", id), id).toBe(lineOf(before, "p1", id));
    expect(lineOf(after, "p1", "OHCR.11")).not.toBe("0");
  });
});

describe("the compile checks of the state machinery (rules.ts loadRuleSet)", () => {
  // Each refuses rules that break it, naming the entry and what is wrong; 2026's rules as compiled pass them all.
  type Note = NonNullable<CompiledRules["notes"]>[number];
  const compiled = compiledRulesFor("us", 2026)!;
  const load = (change: (rules: CompiledRules) => CompiledRules) => () => loadRuleSet(change(compiled));
  const withLine = (id: string, line: Partial<CompiledRules["lines"][string]>) => load((rules) => ({ ...rules, lines: { ...rules.lines, [id]: { ...rules.lines[id]!, ...line } } }));
  const withState = (fields: Partial<NonNullable<CompiledRules["states"]>[string]>) => load((rules) => ({ ...rules, states: { ...rules.states, CA: { ...rules.states!.CA!, ...fields } } }));
  const withNote = (id: string, change: (note: Note) => Note) => load((rules) => ({ ...rules, notes: rules.notes!.map((note) => (note.id === id ? change(note) : note)) }));

  it("loads 2026's rules as compiled", () => {
    expect(load((rules) => rules)).not.toThrow();
  });

  it("takes the state's words only in an unsupported() reason, and a note's date only in a note", () => {
    // A reason names the state of its return; nothing writes the state's words into a label, a note or a form to add.
    expect(withLine("ST.scopeSpouse", { formula: 'unsupported("Your {stateForm} is for {state}")' })).not.toThrow();
    expect(withLine("ST.scopeSpouse", { label: "Spouses in two states, for {state}" })).toThrow("lines.ST.scopeSpouse: {state} isn't a year");
    expect(withNote("WACGTNONE", (note) => ({ ...note, text: `${note.text} on your {stateForm}` }))).toThrow("notes.WACGTNONE: {stateForm} isn't a year");
    // {due} is a note's, and only a note's.
    expect(withNote("WACGTNONE", (note) => ({ ...note, text: `${note.text}, by {due}` }))).not.toThrow();
    expect(withLine("ST.scopeSpouse", { formula: 'unsupported("File it by {due}")' })).toThrow("lines.ST.scopeSpouse: {due} isn't a year");
    const [form] = compiled.formsToAdd;
    expect(load((rules) => ({ ...rules, formsToAdd: [{ ...form!, why: `${form!.why} by {due}` }, ...rules.formsToAdd.slice(1)] }))).toThrow(`formsToAdd.${form!.id}: {due} isn't a year`);
  });

  it("refuses a box that holds other names too but isn't a code box", () => {
    const otherNames = (boxes: string[]) => load((rules) => ({ ...rules, slips: { ...rules.slips, W2: { ...rules.slips.W2!, otherNames: boxes } } }));
    expect(otherNames(["20"])).not.toThrow();
    expect(otherNames(["20", "1"])).toThrow("slips.W2: box 1 holds other names too, so it is a code box: give it its codes");
  });

  it("refuses a state's hooks that name no line, its agency or its site alone, and a site that isn't a host name", () => {
    expect(withState({ joint: "US.joint", required: "CAL.files" })).not.toThrow();
    expect(withState({ joint: "CA.typo" })).toThrow("states.CA: No line CA.typo");
    expect(withState({ required: "CA.typo" })).toThrow("states.CA: No line CA.typo");
    expect(withState({ agency: "Franchise Tax Board", site: "ftb.ca.gov" })).not.toThrow();
    // California's 2026 entry (states/ca/) names both, so each leaves the other out.
    expect(withState({ agency: "Franchise Tax Board", site: undefined })).toThrow("states.CA: Name its agency and its site together");
    expect(withState({ agency: undefined, site: "ftb.ca.gov" })).toThrow("states.CA: Name its agency and its site together");
    expect(withState({ agency: "Franchise Tax Board", site: "https://www.ftb.ca.gov/" })).toThrow("states.CA: Its site is a host name, such as tax.illinois.gov, not https://www.ftb.ca.gov/");
  });

  it("refuses a note's sentence whose when isn't yes or no, and an amount it names of no line or of a line for each dependant", () => {
    const more = (part: { when: string; text: string }) => withNote("WACGTNOTWORKEDOUT", (note) => ({ ...note, more: [...note.more!, part] }));
    expect(more({ when: "line.WA.partYear == 1", text: "Gains of {line.WA.longTermGain}" })).not.toThrow();
    expect(more({ when: "line.WA.longTermGain", text: "More" })).toThrow("notes.WACGTNOTWORKEDOUT: A sentence's when must be a yes/no value");
    expect(more({ when: "true", text: "Gains of {line.WA.typo}" })).toThrow("notes.WACGTNOTWORKEDOUT: {line.WA.typo}: no line WA.typo");
    expect(withNote("WACGTNOTWORKEDOUT", (note) => ({ ...note, text: `${note.text}, {line.WA.typo}` }))).toThrow("notes.WACGTNOTWORKEDOUT: {line.WA.typo}: no line WA.typo");
    expect(withNote("WACGTNOTWORKEDOUT", (note) => ({ ...note, text: `${note.text}, {line.DEP.livedWithYou}` }))).toThrow(
      "notes.WACGTNOTWORKEDOUT: {line.DEP.livedWithYou}: a line for each dependant has no amount on the return",
    );
  });

  it("takes a text fact as a code in sumWhere, beside codes in quotes it checks, and nothing else", () => {
    const formula = (text: string) => withLine("ST.ownWages", { formula: text });
    expect(formula("sumWhere(W2.box16, W2.box15, spouse.person.province)")).not.toThrow();
    expect(formula('sumWhere(W2.box16, W2.box15, person.province, "PA")')).not.toThrow();
    expect(formula('sumWhere(W2.box16, W2.box15, person.province, "ZZ")')).toThrow("sumWhere: W2 box 15 holds AL, AK");
    expect(formula("sumWhere(W2.box16, W2.box15, line.F1040.11a)")).toThrow(
      "sumWhere takes a slip box of amounts, a code box of the same slip type, then the codes in quotes or as text facts (person.province)",
    );
  });
});
