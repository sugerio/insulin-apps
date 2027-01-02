import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput, type Explanation } from "../../src/app/shared/engine/evaluate.ts";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { parseFormula } from "../../src/app/shared/engine/formula.ts";
import { STATE_WORDS, loadRuleSet, slipCode, type CompiledRules, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { agencyOf, elsewhereReturns, formsNotOut, formsToAdd, notesOf, printBlockers, stateJoint, statesOf } from "../../src/app/shared/print.ts";
import { combinedOutcome, outcomeLines } from "../../src/app/shared/engine/decide.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { printedReturn, stateToDo } from "../../src/app/server/lib/forms.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { RULES_ROOT, readChain } from "../../scripts/rules-source.ts";
import { testStateRules, zephyrRules } from "../support/state-machinery.ts";
import { goldenCase, goldenInput } from "../support/golden.ts";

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
  hasIraContribution: false, hasRothContribution: false, hasSaverContributions: false,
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
  hasForeignAssets8938Us: false,
  hasForeignAssets8938JointUs: false,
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

describe("each person's state returns by kind, and the shared lines worked out for each return's state (SUG-12310)", () => {
  // Yarrow (YY, test/fixtures/state-machinery/yy/) prepares a nonresident's return as well as a resident's, beside Zephyr,
  // which prepares a resident's alone, as every real state does for now. A nonresident's state is one whose wages a W-2
  // reports (box 15, box 16) that taxes a nonresident's wages and has no agreement leaving them to the person's own state
  // (other-states.yaml): Yarrow's agreement leaves an Illinois resident's wages to Illinois.
  const rules = zephyrRules();
  const zephyrW2 = (id: string, person: string) => w2(id, person, { "1": "40000", "2": "4000", "4": "2480", "5": "40000", "6": "580", "15": "ZZ", "16": "40000", "17": "1600" });
  const yarrowW2 = (id: string, person: string) => w2(id, person, { "1": "20000", "2": "2000", "4": "1240", "5": "20000", "6": "290", "15": "YY", "16": "20000", "17": "900" });
  const zephyrRefuses =
    "A form shows wages, or state tax withheld, for a state other than Zephyr, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Schedule ZZ-CR) on your Zephyr return, or what Zephyr's reciprocity agreements with other states change";
  const stateLines = (evaluation: Evaluation, personId = "p1") =>
    Object.fromEntries(evaluation.result().people.find((each) => each.personId === personId)!.lines.filter((line) => /^(YY|YYNR|ZZ)\./.test(line.id)).map((line) => [line.id, line.value]));

  it("works out a Zephyr resident's Yarrow nonresident return beside the Zephyr one, each from its own state's boxes 16 and 17", () => {
    const input = single("ZZ", { slips: [zephyrW2("w1", "p1"), yarrowW2("w2", "p1")] });
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.stateReturns("p1")).toEqual([
      { code: "YY", kind: "nonresident" },
      { code: "ZZ", kind: "resident" },
    ]);
    // Each state's return reads its own instance of the shared lines: Zephyr's box 16 and box 17, and Yarrow's.
    const shared = (id: string) => ["ZZ", "YY"].map((code) => evaluation.line("p1", `${id}@${code}`).value?.toString());
    expect(shared("ST.ownWages")).toEqual(["40000", "20000"]);
    expect(shared("ST.ownWithheld")).toEqual(["1600", "900"]);
    expect(shared("ST.ownOtherStateWages")).toEqual(["20000", "40000"]);
    // Read anywhere else, they are for the state the person lived in on December 31.
    expect(evaluation.line("p1", "ST.ownWithheld").value?.toString()).toBe("1600");
    // Yarrow's nonresident return, Form YY-40NR, taxes the $20,000 of wages reported to it at 5%, $1,000, less its $900
    // withheld. Zephyr's return counts its own $1,600, and still refuses the Yarrow wages: its credit for tax paid to
    // another state isn't worked out yet.
    expect(stateLines(evaluation)).toEqual({
      "YYNR.tax": "1000",
      "YYNR.payments": "900",
      "YYNR.refund": "0",
      "YYNR.owing": "100",
      "ZZ.tax": null,
      "ZZ.payments": "1600",
      "ZZ.refund": null,
      "ZZ.owing": null,
    });
    expect(unhandled(rules, input)).toEqual([zephyrRefuses]);
    expect(statesOf(rules, evaluation, "p1").map((state) => state.code)).toEqual(["YY", "ZZ"]);
  });

  it("names each state's instance of a shared line in explanations and on the worksheet", () => {
    const input = single("ZZ", { slips: [zephyrW2("w1", "p1"), yarrowW2("w2", "p1")] });
    const evaluation = new Evaluation(rules, input);
    const label = "State income tax withheld for the state of the return, on this person's Forms W-2 and 1099";
    expect(evaluation.linesOf("p1").filter((id) => id.startsWith("ST.ownWithheld"))).toEqual(["ST.ownWithheld@YY", "ST.ownWithheld@ZZ"]);
    expect(evaluation.explain("p1", "line.YYNR.payments").inputs.map((each) => each.label)).toContain(`Yarrow: ${label}`);
    expect(evaluation.explain("p1", "line.ZZ.payments").inputs.map((each) => each.label)).toContain(`Zephyr: ${label}`);
    const worksheet = printedReturn(rules, evaluation, {
      year: { year: 2026, country: "us" },
      joint: false,
      personId: "p1",
      name: "Robin Example",
      facts: personalFacts(evaluation.input, "p1", { joint: false }),
      language: "en",
      slips: confirmed(input),
      people: [{ personId: "p1", name: "Robin Example", answers: input.answers.p1 ?? {} }],
      hints: [],
      now: 1_798_761_600_000,
    }).worksheet([]);
    const rows = worksheet.sections.find((section) => section.heading === "How each line is worked out")!.rows.filter((row) => row.text.startsWith("ST.ownWithheld  "));
    expect(rows.map((row) => [row.text, row.amount])).toEqual([
      [`ST.ownWithheld  Yarrow: ${label}`, "$900.00"],
      [`ST.ownWithheld  Zephyr: ${label}`, "$1,600.00"],
    ]);
  });

  it("gives no nonresident return for wages an agreement leaves to the person's own state", () => {
    // An Illinois resident's Yarrow wages: Illinois's return refuses them as it always has, and there is no Yarrow return.
    const illinois = (state: string) => w2("w1", "p1", { "1": "40000", "2": "4000", "4": "2480", "5": "40000", "6": "580", "15": state, "16": "40000", "17": "1600" });
    const input = single("IL", { slips: [illinois("IL"), yarrowW2("w2", "p1")] });
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "IL", kind: "resident" }]);
    expect(stateLines(evaluation)).toEqual({});
    expect(statesOf(rules, evaluation, "p1").map((state) => state.code)).toEqual(["IL"]);
    expect(unhandled(rules, input).filter((reason) => reason.startsWith("A form shows wages"))).toHaveLength(1);
    // A Wisconsin resident's Yarrow wages, with no agreement between them: a Yarrow nonresident return.
    expect(new Evaluation(rules, single("WI", { slips: [yarrowW2("w2", "p1")] })).stateReturns("p1")).toEqual([
      { code: "WI", kind: "resident" },
      { code: "YY", kind: "nonresident" },
    ]);
    // A W-2 that names Yarrow with no wages in box 16 reports none to it.
    const none = w2("w2", "p1", { "1": "100", "5": "100", "15": "YY" });
    expect(new Evaluation(rules, single("ZZ", { slips: [zephyrW2("w1", "p1"), none] })).stateReturns("p1")).toEqual([{ code: "ZZ", kind: "resident" }]);
  });

  it("keeps today's refusal where the other state doesn't prepare a nonresident's return", () => {
    // A Yarrow resident with Zephyr wages: Zephyr prepares a resident's return only, so there is no Zephyr return, and
    // Yarrow's resident return refuses the Zephyr wages in today's words, as Zephyr's does Connecticut's.
    const input = single("YY", { slips: [yarrowW2("w1", "p1"), zephyrW2("w2", "p1")] });
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "YY", kind: "resident" }]);
    expect(Object.keys(stateLines(evaluation))).toEqual(["YY.tax", "YY.payments", "YY.refund", "YY.owing"]);
    const refusal =
      "A form shows wages, or state tax withheld, for a state other than Yarrow, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Schedule YY-CR) on your Yarrow return";
    expect(unhandled(rules, input)).toEqual([refusal]);
    expect(blockers(rules, input).p1).toContain(refusal);
    // Its resident return, Form YY-40, counts Yarrow's withholding only; there is no nonresident return of Yarrow's.
    expect(["YY.payments", "YY.files", "YYNR.files"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["900", "1", "0"]);
    // Connecticut's, which Taxi doesn't prepare either (New Jersey's it does: SUG-12316).
    const connecticut = single("ZZ", { slips: [zephyrW2("w1", "p1"), w2("w2", "p1", { "1": "20000", "5": "20000", "15": "CT", "16": "20000", "17": "300" })] });
    expect(new Evaluation(rules, connecticut).stateReturns("p1")).toEqual([{ code: "ZZ", kind: "resident" }]);
    expect(unhandled(rules, connecticut)).toEqual([zephyrRefuses]);
  });

  it("counts a joint return's spouse for the return's state, and keeps refusing spouses who lived in two states", () => {
    // A couple in Zephyr, the spouse earning in Yarrow too: Yarrow's joint nonresident return, on the person preparing's
    // side, counts the spouse's Yarrow boxes and never their Zephyr ones; Zephyr's counts both spouses' Zephyr boxes.
    const couple = joint(["ZZ", "ZZ"], { slips: [zephyrW2("w1", "p1"), zephyrW2("w2", "p2"), yarrowW2("w3", "p2")] });
    const evaluation = new Evaluation(rules, couple);
    expect([evaluation.stateReturns("p1"), evaluation.stateReturns("p2")]).toEqual([[{ code: "ZZ", kind: "resident" }], [{ code: "YY", kind: "nonresident" }, { code: "ZZ", kind: "resident" }]]);
    expect(["YYNR.payments", "YYNR.wages", "YYNR.tax", "ZZ.payments"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["900", "20000", "1000", "3200"]);
    // The couple's Yarrow return is a nonresident's on both sides, so it refuses neither spouse's Zephyr wages; Zephyr's
    // still refuses the spouse's Yarrow wages, as today.
    expect(["p1", "p2"].map((id) => evaluation.line(id, "ST.nonresident@YY").value?.toString())).toEqual(["1", "1"]);
    expect(unhandled(rules, couple)).toEqual([
      "A form of your spouse's shows wages, or state tax withheld, for a state other than Zephyr, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Schedule ZZ-CR) on your Zephyr return, or what Zephyr's reciprocity agreements with other states change",
    ]);
    // Spouses in two states: each state's return refuses, a resident's in today's words and a nonresident's in its own.
    const resident = "One of you lived in another state on December 31: with a joint federal return, your Zephyr return is then Form ZZ-40NR, or a return apart from your spouse's, which Taxi doesn't prepare";
    const nonresident = "One of you lived in another state on December 31: with a joint federal return, Taxi doesn't work out whether you file Yarrow's nonresident return (Form YY-40NR) together or apart";
    const twoStates = joint(["ZZ", "FL"], { slips: [zephyrW2("w1", "p1"), yarrowW2("w2", "p1"), w2("w3", "p2", { "1": "30000", "5": "30000", "16": "30000" })] });
    expect(new Evaluation(rules, twoStates).stateReturns("p1")).toEqual([{ code: "YY", kind: "nonresident" }, { code: "ZZ", kind: "resident" }]);
    expect(unhandled(rules, twoStates)).toEqual([nonresident, resident]);
    const stopped = blockers(rules, twoStates);
    expect(stopped.p1).toEqual(expect.arrayContaining([resident, nonresident]));
    expect(stopped.p2).toEqual(expect.arrayContaining([`Spouse: ${resident}`, `Spouse: ${nonresident}`]));
    // Without the Yarrow wages, exactly today's single refusal.
    expect(unhandled(rules, joint(["ZZ", "FL"]))).toEqual([resident]);
  });

  it("reads no kind of return before the state someone lived in is given, and asks what it asked before", () => {
    const unknown = single("ZZ", { slips: [zephyrW2("w1", "p1"), yarrowW2("w2", "p1")] });
    unknown.people[0]!.province = null;
    const evaluation = new Evaluation(rules, unknown);
    expect(evaluation.stateReturns("p1")).toEqual([]);
    expect(evaluation.value("p1", "line.ST.ownWages")).toBeNull();
    expect(evaluation.answersRead("p1", "ST.scopeResidency").map((each) => each.question)).toEqual(["livedInStateAllYear"]);
    // An instance by its name, as linesOf gives it.
    const known = new Evaluation(rules, single("ZZ", { slips: [zephyrW2("w1", "p1"), yarrowW2("w2", "p1")] }));
    expect(known.answersRead("p1", "ST.scopeResidency@YY").map((each) => each.question)).toEqual(["livedInStateAllYear"]);
  });

  it("refuses a nonresident who didn't live all year in their own state, in the nonresident return's words, and gives none to a part-year resident of the state", () => {
    const moved = (history: Answers) => single("ZZ", { answers: { livedInStateAllYear: false, ...history }, slips: [zephyrW2("w1", "p1"), yarrowW2("w2", "p1")] });
    const zephyr = "You didn't live in Zephyr all of 2026: you file Form ZZ-40NR, which Taxi doesn't prepare";
    // Until they say where they lived, Yarrow's kind of return waits on it, never reading the answers not given as 0 days.
    const unsaid = moved({});
    expect(new Evaluation(rules, unsaid).value("p1", "state.kind@YY")).toBeNull();
    expect(unhandled(rules, unsaid)).toEqual([zephyr, zephyrRefuses]);
    // Never in Yarrow (Florida, then Zephyr): Yarrow's nonresident return, which refuses them in its own words, as before.
    const elsewhere = moved({ residence1State: "FL", residence2State: "ZZ", residence2From: "2026-06-15" });
    expect(new Evaluation(rules, elsewhere).stateReturns("p1")).toEqual([{ code: "YY", kind: "nonresident" }, { code: "ZZ", kind: "resident" }]);
    expect(unhandled(rules, elsewhere)).toEqual([
      "You didn't live all of 2026 in the state you lived in on December 31: Taxi works out Yarrow's nonresident return (Form YY-40NR) only for someone who lived all year in another state",
      "You didn't live in Zephyr all of 2026, and lived in Florida on January 1: you file Form ZZ-40NR, which Taxi doesn't prepare",
      zephyrRefuses,
    ]);
    // In Yarrow until the move: its resident for a time, not a nonresident, and Yarrow prepares no part-year resident's
    // return, so there is none of Yarrow's, and its part-year resident return is named (Taxi Lead, SUG-14401).
    const fromYarrow = moved({ residence1State: "YY", residence2State: "ZZ", residence2From: "2026-06-15" });
    const evaluation = new Evaluation(rules, fromYarrow);
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "ZZ", kind: "resident" }]);
    expect(evaluation.line("p1", "YYNR.files").value?.toString()).toBe("0");
    expect(unhandled(rules, fromYarrow).some((reason) => reason.includes("Yarrow's nonresident return"))).toBe(false);
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).toContain("YY's part-year resident return");
  });
});

describe("where each adult lived in 2026, and the part-year resident's returns it gives (SUG-12314)", () => {
  // Personal info asks where someone lived once they say they didn't live all year in their state on December 31
  // (state-returns.yaml's residence questions, checked by ST.residence): each state in order, the day each move's period
  // starts, the last the December 31 state's, at most three. Zephyr prepares a resident's return alone, as every real
  // state does today; here Yarrow prepares a part-year resident's return too, and its lines count the days and months
  // someone lived there, as a state's own lines would.
  const rules = zephyrRules("ZZ", { partYear: true });
  const HISTORY = ["residence1State", "residence2State", "residence2From"];
  /** Someone in `state` on December 31 who didn't live there all year, with where they lived as `history` says. */
  const moved = (state: string, history: Answers = {}) => single(state, { answers: { livedInStateAllYear: false, ...history } });
  const resultOf = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
  const missing = (input: EngineInput) => resultOf(input).missing.map((each) => each.question);
  /** Yarrow's days, and its months by any day, by 15 days or more, and whole, for the person preparing. */
  const yarrow = (input: EngineInput) => {
    const evaluation = new Evaluation(rules, input);
    return ["YY.daysLived", "YY.anyDayMonths", "YY.halfMonths", "YY.wholeMonths"].map((id) => evaluation.line("p1", id).value?.toString());
  };
  const zephyrMoved = (from: string) => `You didn't live in Zephyr all of 2026, and lived in ${from} on January 1: you file Form ZZ-40NR, which Taxi doesn't prepare`;
  const zephyrGeneric = "You didn't live in Zephyr all of 2026: you file Form ZZ-40NR, which Taxi doesn't prepare";

  it("asks where they lived only after a No, the third state only after a move to another state than December 31's, and refuses until then in today's words", () => {
    expect(resultOf(single("ZZ")).questions).not.toEqual(expect.arrayContaining(["residence1State"]));
    expect(missing(single("ZZ"))).toEqual([]);
    // A No asks the state on January 1, the state moved to and the day; Zephyr's return is refused as it always was.
    const no = moved("ZZ");
    expect(missing(no)).toEqual(HISTORY);
    expect(unhandled(rules, no)).toEqual([zephyrGeneric]);
    // A move straight to Zephyr: two periods, and nothing more to ask.
    const once = moved("ZZ", { residence1State: "FL", residence2State: "ZZ", residence2From: "2026-06-15" });
    expect(missing(once)).toEqual([]);
    expect(resultOf(once).questions).toEqual(expect.arrayContaining(HISTORY));
    expect(resultOf(once).questions).not.toContain("residence3State");
    // A move to another state first asks the next one and its day.
    const twice = moved("ZZ", { residence1State: "FL", residence2State: "GA", residence2From: "2026-03-01" });
    expect(missing(twice)).toEqual(["residence3State", "residence3From"]);
    // A No on a nonresident's return asks it too (Yarrow preparing no part-year return here, a Florida resident's Yarrow
    // wages give a nonresident's), though Florida has no return to ask it: the return waits on it, refusing nothing, as
    // whether they lived in Yarrow decides whether it is a nonresident's (Taxi Lead, SUG-14401). Once they say they never
    // did, its refusal stays in its own words.
    const nonresidentOnly = zephyrRules();
    const yarrowWages = [w2("w1", "p1", { "1": "20000", "5": "20000", "15": "YY", "16": "20000", "17": "900" })];
    const florida = single("FL", { answers: { livedInStateAllYear: false }, slips: yarrowWages });
    const result = new Evaluation(nonresidentOnly, florida).result().people[0]!;
    expect(result.missing.map((each) => each.question)).toEqual(HISTORY);
    expect(result.unhandled).toEqual([]);
    const fromGeorgia = single("FL", { answers: { livedInStateAllYear: false, residence1State: "GA", residence2State: "FL", residence2From: "2026-06-15" }, slips: yarrowWages });
    expect(new Evaluation(nonresidentOnly, fromGeorgia).result().people[0]!.unhandled).toEqual([
      "You didn't live all of 2026 in the state you lived in on December 31: Taxi works out Yarrow's nonresident return (Form YY-40NR) only for someone who lived all year in another state",
    ]);
  }, 60_000);

  it("counts the days and months lived in each state at January 1, December 31 and the edges of a year without February 29", () => {
    // All year in Yarrow: 365 days, every month by each rule.
    expect(yarrow(single("YY"))).toEqual(["365", "12", "12", "12"]);
    // Moved to Yarrow on January 2: 364 days, January short of a whole month.
    expect(yarrow(moved("YY", { residence1State: "ZZ", residence2State: "YY", residence2From: "2026-01-02" }))).toEqual(["364", "12", "12", "11"]);
    // Moved away from Yarrow on January 2: January 1 alone.
    expect(yarrow(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-01-02" }))).toEqual(["1", "1", "0", "0"]);
    // Moved away on December 31: January 1 to December 30.
    expect(yarrow(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-12-31" }))).toEqual(["364", "12", "12", "11"]);
    // Moved to Yarrow on December 31: that day alone.
    expect(yarrow(moved("YY", { residence1State: "ZZ", residence2State: "YY", residence2From: "2026-12-31" }))).toEqual(["1", "1", "0", "0"]);
    // Moved away on March 1: January and all 28 days of February, whole months both.
    expect(yarrow(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-03-01" }))).toEqual(["59", "2", "2", "2"]);
    // Moved away on February 15: 14 days of February, short of 15. Moved to Yarrow on February 14: 15 of them.
    expect(yarrow(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-02-15" }))).toEqual(["45", "2", "1", "1"]);
    expect(yarrow(moved("YY", { residence1State: "ZZ", residence2State: "YY", residence2From: "2026-02-14" }))).toEqual(["321", "11", "11", "10"]);
    // Left Yarrow on March 1 and came back on July 1: January and February, then July to December.
    expect(yarrow(moved("YY", { residence1State: "YY", residence2State: "FL", residence2From: "2026-03-01", residence3State: "YY", residence3From: "2026-07-01" }))).toEqual(["243", "8", "8", "8"]);
    // Never in Yarrow: none.
    expect(yarrow(moved("ZZ", { residence1State: "FL", residence2State: "ZZ", residence2From: "2026-05-01" }))).toEqual(["0", "0", "0", "0"]);
  });

  it("counts the months lived away from a state by the same rules (stateMonthsAway: New Jersey's NJ-1040NR, SUG-12316)", () => {
    const away = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return ["YY.halfMonths", "YY.halfMonthsAway", "YY.anyDayMonthsAway"].map((id) => evaluation.line("p1", id).value?.toString());
    };
    // All year in Yarrow: no month away.
    expect(away(single("YY"))).toEqual(["12", "0", "0"]);
    // Moved away on June 16: June's 15 days on each side count on both; June 17: its 16 days in Yarrow, 14 away.
    expect(away(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-06-16" }))).toEqual(["6", "7", "7"]);
    expect(away(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-06-17" }))).toEqual(["6", "6", "7"]);
    // Moved away on February 15: 14 days of February on each side, counted on neither.
    expect(away(moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-02-15" }))).toEqual(["1", "10", "11"]);
    // Never in Yarrow: every month away.
    expect(away(moved("ZZ", { residence1State: "FL", residence2State: "ZZ", residence2From: "2026-05-01" }))).toEqual(["0", "12", "12"]);
  });

  it("refuses answers that don't hold, and more than three states, by name, and stops the printing", () => {
    const refusals = (history: Answers) => unhandled(rules, moved("ZZ", history)).filter((reason) => reason !== zephyrGeneric && !reason.startsWith("You didn't live in Zephyr"));
    const twiceInARow = "Where you lived in 2026 names the same state twice in a row: on Personal info, give each state you moved to, in order, ending with the one you lived in on December 31";
    expect(refusals({ residence1State: "ZZ", residence2State: "ZZ", residence2From: "2026-06-01" })).toEqual([twiceInARow]);
    expect(refusals({ residence1State: "FL", residence2State: "GA", residence2From: "2026-03-01", residence3State: "GA", residence3From: "2026-09-01" })).toEqual([
      "You lived in more than three states in 2026, the last the one you lived in on December 31: Taxi takes three at most, and doesn't prepare your state returns",
      twiceInARow,
    ]);
    expect(refusals({ residence1State: "FL", residence2State: "ZZ", residence2From: "2026-01-01" })).toEqual([
      "You moved on January 1, 2026: the state you lived in on January 1 is then the one you moved to. Check where you lived in 2026 on Personal info",
    ]);
    const order = "The day you moved again comes before, or on, the day of your first move: check where you lived in 2026 on Personal info";
    expect(refusals({ residence1State: "FL", residence2State: "GA", residence2From: "2026-06-01", residence3State: "ZZ", residence3From: "2026-05-31" })).toEqual([order]);
    expect(refusals({ residence1State: "FL", residence2State: "GA", residence2From: "2026-06-01", residence3State: "ZZ", residence3From: "2026-06-01" })).toEqual([order]);
    // Three states are taken; a fourth (the third named isn't December 31's) is refused.
    expect(refusals({ residence1State: "FL", residence2State: "GA", residence2From: "2026-03-01", residence3State: "ZZ", residence3From: "2026-09-01" })).toEqual([]);
    const four = moved("ZZ", { residence1State: "FL", residence2State: "GA", residence2From: "2026-03-01", residence3State: "TX", residence3From: "2026-09-01" });
    const more = "You lived in more than three states in 2026, the last the one you lived in on December 31: Taxi takes three at most, and doesn't prepare your state returns";
    expect(unhandled(rules, four)).toContain(more);
    expect(blockers(rules, four).p1).toContain(more);
    // A day that isn't one of 2026's isn't an answer the engine takes (the server refuses it first).
    for (const day of ["2025-12-31", "2026-02-29", "June 1"]) {
      expect(() => new Evaluation(rules, moved("ZZ", { residence1State: "FL", residence2State: "ZZ", residence2From: day })), day).toThrow("The answer to residence2From doesn't fit a date question");
    }
  });

  it("gives a part-year resident's return in each state named that prepares one, and keeps the refusal of one that doesn't, naming the state lived in on January 1", () => {
    // From Yarrow to Zephyr: Yarrow's part-year return, and Zephyr's resident return refused, naming Yarrow.
    const toZephyr = moved("ZZ", { residence1State: "YY", residence2State: "ZZ", residence2From: "2026-06-15" });
    const evaluation = new Evaluation(rules, toZephyr);
    expect(evaluation.stateReturns("p1")).toEqual([
      { code: "YY", kind: "partYear" },
      { code: "ZZ", kind: "resident" },
    ]);
    expect(unhandled(rules, toZephyr)).toContain(zephyrMoved("Yarrow"));
    expect(blockers(rules, toZephyr).p1).toContain(zephyrMoved("Yarrow"));
    // From Zephyr to Yarrow: Yarrow, the December 31 state, prepares it, so its residency isn't refused; Zephyr's isn't one.
    const toYarrow = moved("YY", { residence1State: "ZZ", residence2State: "YY", residence2From: "2026-06-15", hasWages: false });
    const there = new Evaluation(rules, toYarrow);
    expect(there.stateReturns("p1")).toEqual([{ code: "YY", kind: "partYear" }]);
    expect(unhandled(rules, toYarrow).filter((reason) => /all of 2026/.test(reason))).toEqual([]);
    // Left Zephyr and came back: the refusal can't name a state lived in on January 1 other than Zephyr, so it says what it always did.
    const back = moved("ZZ", { residence1State: "ZZ", residence2State: "YY", residence2From: "2026-03-01", residence3State: "ZZ", residence3From: "2026-07-01" });
    expect(new Evaluation(rules, back).stateReturns("p1")).toEqual([{ code: "YY", kind: "partYear" }, { code: "ZZ", kind: "resident" }]);
    expect(unhandled(rules, back)).toContain(zephyrGeneric);
    // A state that doesn't prepare a part-year return gives none: from Florida to Zephyr, only Zephyr's.
    expect(new Evaluation(rules, moved("ZZ", { residence1State: "FL", residence2State: "ZZ", residence2From: "2026-06-15" })).stateReturns("p1")).toEqual([{ code: "ZZ", kind: "resident" }]);
    // The part-year kind reads where they lived: those answers are what Yarrow's lines read.
    expect(evaluation.answersRead("p1", "YY.daysLived").map((each) => each.question)).toEqual(expect.arrayContaining(["livedInStateAllYear", ...HISTORY]));
  });

  it("reads the spouse's part-year state on a joint return only, and counts the kinds it reads as the line's inputs", () => {
    // A couple in Zephyr on December 31; the spouse moved there from Yarrow on April 1, and files Yarrow's part-year return.
    const history = { livedInStateAllYear: false, residence1State: "YY", residence2State: "ZZ", residence2From: "2026-04-01" };
    const together = joint(["ZZ", "ZZ"], { answers: [{}, history] });
    const apart: EngineInput = { ...together, family: { ...together.family, filingStatus: "separate" } };
    for (const [name, input, withheld] of [["jointly", together, "0"], ["separately", apart, "2500"]] as const) {
      const evaluation = new Evaluation(rules, input);
      expect(evaluation.stateReturns("p2"), name).toEqual([{ code: "YY", kind: "partYear" }, { code: "ZZ", kind: "resident" }]);
      // Yarrow's line read for the person preparing, who lived all year in Zephyr: the couple's Yarrow return's withholding
      // (none of theirs is for Yarrow) filing jointly; filing separately, their own state's, Zephyr's $2,500, as before.
      expect(evaluation.line("p1", "YY.ownWithheld").value?.toString(), name).toBe(withheld);
    }
    // Filing jointly, the kinds that chose the instance are the line's inputs: the spouse's history is asked, and shown.
    const read = new Evaluation(rules, together).answersRead("p1", "YY.ownWithheld").map((each) => `${each.personId}.${each.question}`);
    expect(read).toEqual(expect.arrayContaining(["p1.livedInStateAllYear", "p2.livedInStateAllYear", ...HISTORY.map((id) => `p2.${id}`)]));
    expect(new Evaluation(rules, together).explain("p1", "line.YY.ownWithheld").inputs.map((each) => each.label)).toContain("Yarrow: the kind of return this person files there that Taxi prepares");
  });
});

describe("several state returns for one person: Finish, the worksheet, the estimate and the hints (SUG-12311)", () => {
  // Wren (WW, test/fixtures/state-machinery/ww/) takes another state's wages on its resident return without refusing
  // them, so a Wren resident who earns in Yarrow gets two state returns that print: Wren's Form WW-1, and Yarrow's
  // nonresident return, Form YY-40NR, a return of its own in Yarrow's entry (`returns`), with its own result lines,
  // balance and mailing.
  const rules = zephyrRules();
  const wrenW2 = (id: string, person: string, wages = "60000") => w2(id, person, { "1": wages, "2": "6000", "4": "3720", "5": wages, "6": "870", "15": "WW", "16": String(Number(wages) - 20000), "17": "1600" });
  // The W-2's second line of state boxes, as a W-2 of its own: its federal boxes are on the first (slips.yaml's reading).
  const yarrowW2 = (id: string, person: string) => w2(id, person, { "15": "YY", "16": "20000", "17": "900" });
  const commuter = (state = "WW") => single(state, { slips: [state === "WW" ? wrenW2("w1", "p1") : w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": state, "16": "40000", "17": "1600" }), yarrowW2("w2", "p1")] });
  const balances = (ruleSet: RuleSet, evaluation: Evaluation, personId = "p1") =>
    balancesOf(ruleSet, evaluation.result().people.find((each) => each.personId === personId)!.lines).map((each) => [each.name, each.refund.value, each.owing.value]);
  /**
   * As Finish and the worksheet are once every form of the return is out, and say how to file each: the year's rules with
   * no form named as not out, and the test states' forms with no agency to name them by.
   */
  const allOut = (from: RuleSet): RuleSet => ({ ...from, formsNotOut: [], states: from.states.map(({ agency: _agency, site: _site, ...state }) => state) });
  const worksheetOf = (ruleSet: RuleSet, input: EngineInput, personId = "p1") => {
    const evaluation = new Evaluation(ruleSet, input);
    const joint = input.family.filingStatus === "joint";
    return printedReturn(ruleSet, evaluation, {
      year: { year: 2026, country: "us" },
      joint,
      personId,
      name: "Robin Example",
      facts: personalFacts(evaluation.input, personId, { joint }),
      language: "en",
      slips: confirmed(input).filter((slip) => slip.personId === personId),
      people: [{ personId, name: "Robin Example", answers: input.answers[personId] ?? {} }],
      hints: [],
      now: 1_798_761_600_000,
    }).worksheet([]);
  };
  const yarrowNonresident = rules.states.find((state) => state.title === "Yarrow nonresident")!;
  const wren = rules.states.find((state) => state.code === "WW")!;

  it("lists a Wren resident's Yarrow nonresident return beside the Wren one on Finish, each with its own form, balance, mailing and forms not out", () => {
    const input = commuter();
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "WW", kind: "resident" }, { code: "YY", kind: "nonresident" }]);
    // Nothing is refused, so the return prints.
    expect(blockers(rules, input).p1).toEqual([]);
    // Wren taxes federal AGI less the $20,000 of Yarrow wages, $40,000 at 3%: $1,200, less its $1,600 withheld. Yarrow's
    // Form YY-40NR taxes the $20,000 at 5%: $1,000, less its $900 withheld. Each is a balance of its own, by its name.
    expect(balances(rules, evaluation)).toEqual([["Federal", "977", "0"], ["Wren", "400", "0"], ["Yarrow nonresident", "0", "100"]]);
    expect(statesOf(rules, evaluation, "p1").map((state) => [state.title, state.form])).toEqual([["Wren", "Form WW-1"], ["Yarrow nonresident", "Form YY-40NR"]]);
    // Each return's form not out yet, by its agency; and while they aren't out, what Taxi leaves out of each (Finish's
    // disclosures).
    expect(formsNotOut(rules, evaluation, "p1").filter(({ agency }) => agency !== "IRS")).toEqual([
      { agency: "Wren Revenue Office", forms: ["Form WW-1"] },
      { agency: "Yarrow Department of Taxation", forms: ["Form YY-40NR"] },
    ]);
    expect(statesOf(rules, evaluation, "p1").flatMap((state) => (state.disclosures ? [state.disclosures] : []))).toEqual([yarrowNonresident.disclosures]);
    // Once the forms are out, Finish says how to file each, and the worksheet what to fill in and where to mail each.
    const out = allOut(rules);
    expect(statesOf(out, new Evaluation(out, input), "p1").map((state) => state.finish)).toEqual([wren.finish, yarrowNonresident.finish]);
    const intro = worksheetOf(out, input).intro;
    expect(intro).toEqual(expect.arrayContaining([wren.toDo.alone, wren.mail, yarrowNonresident.toDo.alone, yarrowNonresident.mail]));
    // Yarrow's resident return, Form YY-40, isn't this person's.
    expect(intro.join(" ")).not.toContain("PO Box 400");
  });

  it("lists both on the worksheet, which the PDF prints: each return's result, its forms not out, its notes under its own name and its filing requirement", () => {
    const worksheet = worksheetOf(rules, commuter());
    const rows = (heading: string) => worksheet.sections.find((section) => section.heading === heading)?.rows.map((row) => [row.text, row.amount ?? null]);
    expect(rows("Result")!.filter(([text]) => /^(Wren|Yarrow): /.test(text!))).toEqual([
      ["Wren: Wren refund (Form WW-1, line refund)", "$400.00"],
      ["Wren: What Wren taxes, federal AGI less the wages reported to another state or to none (Form WW-1, line base)", "$40,000.00"],
      ["Wren: Wren tax (Form WW-1, line tax)", "$1,200.00"],
      ["Wren: Wren tax withheld (Form WW-1, line payments)", "$1,600.00"],
      ["Yarrow: Yarrow nonresident amount owed (Form YY-40NR, line owing)", "$100.00"],
      ["Yarrow: Wages reported to Yarrow (Form YY-40NR, line wages)", "$20,000.00"],
      ["Yarrow: Yarrow nonresident tax (Form YY-40NR, line tax)", "$1,000.00"],
      ["Yarrow: Yarrow tax withheld on the nonresident return (Form YY-40NR, line payments)", "$900.00"],
    ]);
    expect(rows("Forms not out yet")!.filter(([text]) => !text!.startsWith("IRS: "))).toEqual([
      ["Wren Revenue Office: Form WW-1", null],
      ["Yarrow Department of Taxation: Form YY-40NR", null],
    ]);
    expect(rows("Notes on the Yarrow nonresident return")).toEqual([["Yarrow: attach a copy of your federal return to Form YY-40NR.", null]]);
    // Yarrow's filing requirement asks a nonresident's return only over $25,000 of Yarrow wages: this one shows tax due,
    // which is owed all the same. Wren's return has no such line.
    const note =
      "Yarrow's filing requirement doesn't ask you to file Form YY-40NR for 2026, but your return shows $100.00 of Yarrow tax due, which you owe all the same: file Form YY-40NR and pay it by its due date, as filing alone doesn't pay it";
    expect(notesOf(rules, new Evaluation(rules, commuter()), "p1", "finish")).toContain(note);
    expect(rows("Notes on filing")!.map(([text]) => text)).toContain(note);
  });

  it("counts each return once in the year's outcome, on the return that shows it, and in a hint's saving", () => {
    const evaluation = new Evaluation(rules, commuter());
    // The federal refund, $977, and each state return's own outcome line: Wren's $400 refund and Yarrow's $100 owed.
    expect(outcomeLines(rules, evaluation, "p1")).toEqual(["RESULT.net", "WW.net", "YYNR.net"]);
    expect(combinedOutcome(rules, evaluation)?.toString()).toBe("1277");
    // A couple in Wren filing separately, the spouse earning in Yarrow too: each spouse's return counts its own Wren
    // return, and the spouse's its Yarrow one. Filed jointly, the couple's Wren and Yarrow returns are on the person
    // preparing's return, counted there only.
    const apartAnswers = { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, registeredPartnerInCommunityState: false };
    const separate = joint(["WW", "WW"], { answers: [apartAnswers, apartAnswers], slips: [wrenW2("w1", "p1"), wrenW2("w2", "p2", "40000"), yarrowW2("w3", "p2")] });
    separate.family.filingStatus = "separate";
    const apart = new Evaluation(rules, separate);
    expect(["p1", "p2"].map((id) => outcomeLines(rules, apart, id))).toEqual([["RESULT.net", "WW.net"], ["RESULT.net", "WW.net", "YYNR.net"]]);
    const together = new Evaluation(rules, { ...separate, family: { ...separate.family, filingStatus: "joint" } });
    expect(["p1", "p2"].map((id) => outcomeLines(rules, together, id))).toEqual([["RESULT.net", "WW.net", "YYNR.net"], ["RESULT.net"]]);
    // What each way comes to, from each return's balances as Finish shows them: added up, each return once.
    const total = (each: Evaluation) =>
      each.input.people.reduce((sum, person) => sum + balances(rules, each, person.id).reduce((all, [, refund, owing]) => all + Number(refund) - Number(owing), 0), 0);
    expect(combinedOutcome(rules, apart)?.toString()).toBe(String(total(apart)));
    expect(combinedOutcome(rules, together)?.toString()).toBe(String(total(together)));
    // Filing jointly saves, by the difference of the two: the hint's saving counts each return once too.
    const hint = findHints(rules, separate).find((each) => each.id === "fileJointly");
    expect(hint?.effect).toBe(String(total(together) - total(apart)));
    expect(total(together) - total(apart)).toBeGreaterThan(0);
  });

  it("shows two balances for a state whose filing holds two returns, each with its own form and mailing", () => {
    // A test variant: Yarrow's nonresident return filed by a Yarrow resident too, as New Jersey's NJ-1040NR is filed
    // beside its NJ-1040 by a part-year resident with New Jersey income after they left, once Taxi knows where each
    // adult lived (SUG-12314).
    const both = testStateRules({ ZZ: "ZZ", YY: "YY", WW: "WW" }, (state, text) =>
      state === "YY" ? text.replace(`'if(state.kind == "nonresident" or (line.US.joint == 1 and spouse.state.kind == "nonresident"), 1, 0)'`, `'if(state.kind != "none", 1, 0)'`) : text,
    );
    const input = single("YY", { slips: [w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "YY", "16": "40000", "17": "2500" })] });
    const evaluation = new Evaluation(both, input);
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "YY", kind: "resident" }]);
    // Form YY-40 taxes federal AGI, $60,000 at 5%: $3,000, less $2,500 withheld. Form YY-40NR taxes the $40,000 of Yarrow
    // wages at 5%: $2,000, less the same $2,500.
    expect(balances(both, evaluation)).toEqual([["Federal", "977", "0"], ["Yarrow", "0", "500"], ["Yarrow nonresident", "500", "0"]]);
    expect(statesOf(both, evaluation, "p1").map((state) => [state.title, state.form])).toEqual([["Yarrow", "Form YY-40"], ["Yarrow nonresident", "Form YY-40NR"]]);
    expect(outcomeLines(both, evaluation, "p1")).toEqual(["RESULT.net", "YY.net", "YYNR.net"]);
    const out = allOut(both);
    const [resident, nonresident] = out.states.filter((state) => state.code === "YY");
    expect(worksheetOf(out, input).intro).toEqual(expect.arrayContaining([resident!.mail, nonresident!.mail]));
    expect(formsNotOut(both, evaluation, "p1").find(({ agency }) => agency === "Yarrow Department of Taxation")?.forms).toEqual(["Form YY-40", "Form YY-40NR"]);
  }, 60_000);

  it("keeps an unprepared state's notes as before, and once Taxi prepares another state's return says only that it doesn't prepare the person's own", () => {
    // Maryland stands for a state Taxi doesn't prepare: these rules leave its folder out (Taxi prepares it since #263).
    const withoutMaryland = testStateRules({ ZZ: "ZZ", YY: "YY", WW: "WW" }, undefined, ["MD"]);
    const out = allOut(withoutMaryland);
    const otherState = (input: EngineInput) => worksheetOf(out, input).intro.filter((text) => /other software|no state income tax/.test(text));
    const named = (input: EngineInput) => formsToAdd(withoutMaryland, new Evaluation(withoutMaryland, input), "p1").map((each) => each.form);
    const maryland = (slips: InputSlip[]) => single("MD", { slips: [w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "MD", "16": "40000", "17": "1600" }), ...slips] });
    // Maryland's return, which Taxi doesn't prepare: as before, alone or with Connecticut's nonresident return, which
    // Taxi doesn't prepare either and which takes the note's place.
    expect(otherState(maryland([]))).toEqual(["Taxi prepares your federal return only: file your Maryland return with other software."]);
    const connecticut = maryland([w2("w2", "p1", { "15": "CT", "16": "20000", "17": "300" })]);
    expect(named(connecticut)).toContain("Connecticut's nonresident return");
    expect(otherState(connecticut)).toEqual([]);
    // With Yarrow's nonresident return, which Taxi prepares: nothing says they may need it, and Maryland's note no
    // longer says the federal return is the only one Taxi prepares.
    const yarrow = maryland([yarrowW2("w2", "p1")]);
    expect(named(yarrow)).not.toContain("Yarrow's nonresident return");
    expect(otherState(yarrow)).toEqual(["Taxi doesn't prepare your Maryland return: file it with other software."]);
    // A state with no income tax return says so, as before.
    expect(otherState(single("FL", { slips: [yarrowW2("w2", "p1")] }))).toEqual(["Florida has no state income tax return for wages and interest."]);
    // A Zephyr resident's Connecticut wages: Zephyr's refusal and Connecticut's nonresident return, as before.
    const zephyr = single("ZZ", { slips: [w2("w1", "p1", { "1": "60000", "5": "60000", "15": "ZZ", "16": "40000", "17": "1600" }), w2("w2", "p1", { "15": "CT", "16": "20000", "17": "300" })] });
    expect(named(zephyr)).toContain("Connecticut's nonresident return");
    // Only a return the person's return has takes the note's place: a variant of Yarrow's whose nonresident return isn't
    // filed under $1,000,000 of income leaves the note as it was, under Yarrow's code.
    const unfiled = testStateRules({ ZZ: "ZZ", YY: "YY", WW: "WW" }, (state, text) =>
      state === "YY" ? text.replace(`'if(state.kind == "nonresident" or (line.US.joint == 1 and spouse.state.kind == "nonresident"), 1, 0)'`, `'if(state.kind == "nonresident" and line.F1040.11a > 1000000, 1, 0)'`) : text,
    );
    const evaluation = new Evaluation(unfiled, commuter());
    expect(evaluation.stateReturns("p1")).toEqual([{ code: "WW", kind: "resident" }, { code: "YY", kind: "nonresident" }]);
    expect(statesOf(unfiled, evaluation, "p1").map((state) => state.title)).toEqual(["Wren"]);
    expect(formsToAdd(unfiled, evaluation, "p1").map((each) => each.form)).toContain("YY's nonresident return");
  }, 60_000);

  it("puts a test state by a real state's code in place of that state's own folder, and leaves out the folders `without` names (testStateRules)", () => {
    // Yarrow by Illinois's code takes Illinois's folder whole, as it takes Idaho's in the browser's tests once Taxi
    // prepares Idaho: laid over it, both would define IL.files, and the compiler would refuse them.
    const asIllinois = testStateRules({ YY: "IL" }, undefined, ["MD"]);
    expect(asIllinois.states.find((state) => state.code === "IL")).toMatchObject({ title: "Yarrow", kinds: ["resident", "nonresident"] });
    expect(asIllinois.states.some((state) => state.code === "MD")).toBe(false);
  }, 60_000);

  it("keeps the notes of a joint return of spouses in two states as before: a state one of them lives in isn't another state's return", () => {
    // Robin in Illinois and Kai in Missouri, each with a W-2 from Illinois. The joint return has Illinois's return as
    // Robin's own state's (refused, as the spouses lived in two states), which isn't Kai's nonresident return: Kai may
    // still need that, as before.
    const input = joint(["IL", "MO"], {
      slips: [
        w2("w1", "p1", { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": "IL", "16": "60000", "17": "2500" }),
        w2("w2", "p2", { "1": "40000", "2": "3000", "4": "2480", "5": "40000", "6": "580", "15": "IL", "16": "40000", "17": "1200" }),
      ],
    });
    const evaluation = new Evaluation(rules, input);
    expect(statesOf(rules, evaluation, "p1").map((state) => state.code)).toContain("IL");
    expect(formsToAdd(rules, evaluation, "p1").map((each) => each.form)).toContain("Illinois's nonresident return, for your spouse");
    expect(elsewhereReturns(rules, evaluation, "p1")).toEqual([]);
    // A Wren resident's Yarrow nonresident return is one, on a joint return the spouse's too.
    expect(elsewhereReturns(rules, new Evaluation(rules, commuter()), "p1").map((state) => state.title)).toEqual(["Yarrow nonresident"]);
    const couple = joint(["WW", "WW"], { slips: [wrenW2("w1", "p1"), wrenW2("w2", "p2", "40000"), yarrowW2("w3", "p2")] });
    expect(elsewhereReturns(rules, new Evaluation(rules, couple), "p1").map((state) => state.title)).toEqual(["Yarrow nonresident"]);
  });

  it("works out a form to add of a state's folder for that state's return, the amounts it names too (FormToAdd.state)", () => {
    // Yarrow's form to add reads the shared withholding line: Yarrow's $900, not Wren's $1,600.
    expect(rules.formsToAdd.find((each) => each.id === "YYNRW2")!.state).toBe("YY");
    expect(rulesFor("us", 2026)!.formsToAdd.find((each) => each.id === "PAWITHHELD")!.state).toBe("PA");
    expect(formsToAdd(rules, new Evaluation(rules, commuter()), "p1")).toContainEqual({
      form: "Copy 2 of each Form W-2 that reports Yarrow wages",
      why: "because your Forms W-2 show $900.00 of Yarrow tax withheld, which Form YY-40NR claims",
    });
    // And the questions it reads are asked: none here, and nothing is missing.
    expect(new Evaluation(rules, commuter()).result().people[0]!.missing).toEqual([]);
  });
});

describe("Washington's capital gains excise tax (2026)", () => {
  // SUG-7124's cases (us-2026/wa-cgt-*), under the return Taxi works out since SUG-12268 (Figures:
  // SUG-11032): what Finish and the worksheet say of it, alike, after the worksheet's "Washington has no state income
  // tax return for wages and interest". On a joint return, only your side says it. The return's own cases, the order of
  // its questions and its list for My DOR are in test/engine/washington.test.ts.
  const rules = rulesFor("us", 2026)!;
  const notes = (name: string, personId = "p1") => {
    const golden = goldenCase(`us-2026/${name}`) as { input: EngineInput };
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
    const golden = goldenCase("us-2026/wa-cgt-single-below") as { input: EngineInput };
    const wagesOnly = { ...golden.input, answers: { p1: { ...golden.input.answers.p1, hasBrokerSales: false } }, slips: golden.input.slips.filter((slip) => slip.type === "W2") };
    expect(notesOf(rules, new Evaluation(rules, wagesOnly), "p1", "finish").filter((note) => note.includes("Washington"))).toEqual([]);
  });
});

describe("a 2026 W-2's box 20 with another locality", () => {
  it("is New York City or Yonkers to New York's return only when it says so", () => {
    const rules = rulesFor("us", 2026)!;
    const golden = goldenCase("us-2026/ny-single-albany") as { input: EngineInput };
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
    const golden = goldenCase("us-2026/ny-single-albany") as { input: EngineInput };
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
  /**
   * A state that prepares a part-year resident's return (its kinds, New Jersey's) asks where they lived instead, and still
   * refuses spouses filing jointly who lived in two states on December 31, one of them not all year there (ST.scope).
   */
  const preparesPartYear = (rules: RuleSet, code: string) => {
    const state = rules.states.find((each) => each.code === code)!;
    const boxes = { "1": "60000", "2": "6000", "4": "3720", "5": "60000", "6": "870", "15": code, "16": "60000", "17": "2500" };
    const moved = single(code, { answers: { livedInStateAllYear: false }, slips: [w2("w1", "p1", boxes)] });
    const asked = new Evaluation(rules, moved).result().people[0]!.missing.some((each) => each.question === "residence1State");
    const apart = joint([code, "FL"], { answers: [{}, { livedInStateAllYear: false }], slips: [w2("w1", "p1", boxes)] });
    const refused = unhandled(rules, apart).includes(`One of you lived in another state on December 31: with a joint federal return, your ${state.name} return is then ${state.partYearForm}, or a return apart from your spouse's, which Taxi doesn't prepare`);
    return asked && refused;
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
        const partYear = rules.states.find((each) => each.code === code)!.kinds.includes("partYear");
        expect(partYear ? preparesPartYear(rules, code) : refusesPartYear(rules, code), `${year} ${code}`).toBe(true);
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
    const before = goldenInput(`us-2026/${file.replace(/\.json$/, "")}`);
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

  it("takes the kinds of return a state prepares, resident alone unless it says more, and refuses an unknown kind or one named twice", () => {
    // Every real state prepares a resident's return alone, but New Jersey, whose two returns (the NJ-1040 and the
    // NJ-1040NR) prepare all three kinds (SUG-12316), and New York, a nonresident's and a part-year resident's too (Form
    // IT-203, SUG-12313 and SUG-12315), once for each of its returns.
    const kinds = rulesFor("us", 2026)!.states;
    expect(kinds.filter((state) => state.code !== "NY" && state.kinds.join() !== "resident").map((state) => [state.title, state.kinds])).toEqual([
      ["New Jersey", ["resident", "partYear", "nonresident"]],
      ["New Jersey nonresident", ["resident", "partYear", "nonresident"]],
    ]);
    expect([...new Set(kinds.filter((state) => state.code === "NY").map((state) => state.kinds.join()))]).toEqual(["resident,partYear,nonresident"]);
    expect(zephyrRules().states.find((state) => state.code === "YY")!.kinds).toEqual(["resident", "nonresident"]);
    expect(withState({ kinds: ["resident", "partYear", "nonresident"] })).not.toThrow();
    expect(withState({ kinds: ["resident", "resident"] })).toThrow("states.CA: Its kinds name a kind twice: resident, resident");
    expect(withState({ kinds: ["visitor"] as unknown as ["resident"] })).toThrow();
    // The compiler refuses it in the state's folder, naming the file.
    const chain = readChain("us-2026");
    const file = chain.at(-1)!.files.find((each) => (each.data as { states?: Record<string, unknown> }).states?.NJ !== undefined)!;
    const states = (file.data as { states: Record<string, Record<string, unknown>> }).states;
    states.NJ = { ...states.NJ, kinds: ["resident", "visitor"] };
    expect(() => compileRules(chain, () => "test")).toThrow("visitor isn't a kind of state return: resident, partYear, nonresident");
  }, 60_000);

  it("takes where each adult lived: a date on Personal info only, days and months where state.* is read, a choice's words in a reason, and a check that reads no kind (SUG-12314)", () => {
    expect(withLine("ST.scopeOtherState", { formula: "if(state.days + stateMonths(1) + stateMonths(31) > 0, 0, 0)" })).not.toThrow();
    expect(withLine("SCOPE.return", { formula: "stateMonths(15)" })).toThrow("stateMonths: only a line or a form to add of a state's folder, or a shared state line (ST.*), reads the state of its return");
    expect(withLine("ST.scopeOtherState", { formula: "stateMonths(32)" })).toThrow("stateMonths takes a whole number of days from 1 to 31, or a param that holds one");
    expect(withLine("ST.scopeOtherState", { formula: "stateMonths(0.5)" })).toThrow("stateMonths takes a whole number of days from 1 to 31");
    // A date is an adult's, asked on Personal info, with no default.
    const question = (id: string, change: Record<string, unknown>) => load((rules) => ({ ...rules, questions: { ...rules.questions, [id]: { ...rules.questions[id]!, ...change } } }));
    expect(question("residence2From", { module: "income" })).toThrow("questions.residence2From: A date is an adult's answer on Personal info (module about)");
    expect(question("residence2From", { default: "2026-01-01" })).toThrow("questions.residence2From: A date is an adult's answer on Personal info");
    // A reason names a choice's answer in its option's words, and nothing else of an answer.
    expect(withLine("ST.scopeSpouse", { formula: 'if(given(answer.residence1State), unsupported("You lived in {answer.residence1State}"), 0)' })).not.toThrow();
    expect(withLine("ST.scopeSpouse", { formula: 'unsupported("You moved on {answer.residence2From}")' })).toThrow("{answer.residence2From}: a reason names the answer of an adult's choice");
    expect(withLine("ST.scopeSpouse", { formula: "if(given(line.ST.scope), 1, 0)" })).toThrow("given takes an answer: answer.<id> or spouse.answer.<id>");
    // A state that prepares a part-year return needs the questions and the check, which reads no kind of return.
    const partYear = (change: (rules: CompiledRules) => CompiledRules) => load((rules) => change({ ...rules, states: { ...rules.states, CA: { ...rules.states!.CA!, kinds: ["resident", "partYear"] } } }));
    expect(partYear((rules) => rules)).not.toThrow();
    expect(partYear((rules) => ({ ...rules, lines: { ...rules.lines, "ST.residence": { ...rules.lines["ST.residence"]!, formula: 'if(state.kind == "partYear", 1, 0)' } } }))).toThrow(
      // New Jersey's lines count months too (SUG-12316): whichever reader comes first names it.
      "ST.residence finds a part-year return, so it reads no kind of return, no state's days or months, no state's own line and no spouse's shared line: ST.residence does",
    );
    // Nor the first or last day lived in the state (state.from, state.to), which it gives too (SUG-14471).
    expect(partYear((rules) => ({ ...rules, lines: { ...rules.lines, "ST.residence": { ...rules.lines["ST.residence"]!, formula: "if(state.to > 0, 1, 0)" } } }))).toThrow(
      "ST.residence finds a part-year return, so it reads no kind of return",
    );
    const without = (rules: CompiledRules): CompiledRules => ({
      ...rules,
      lines: { ...rules.lines, "ST.residence": { ...rules.lines["ST.residence"]!, formula: "1" } },
      questions: Object.fromEntries(Object.entries(rules.questions).filter(([id]) => id !== "residence3From")),
    });
    // Nor through a spouse's shared line its reasons name, whose instance a kind chooses when the reason is said.
    expect(partYear((rules) => ({ ...rules, lines: { ...rules.lines, "ST.residence": { ...rules.lines["ST.residence"]!, formula: 'unsupported("Your spouse had {spouse.line.ST.ownWithheld} withheld")' } } }))).toThrow(
      "ST.residence finds a part-year return, so it reads no kind of return",
    );
    expect(partYear(without)).toThrow("Where a person lived in the year needs an adult's question residence3From, a date");
  }, 60_000);

  it("takes a state's other returns, each with a name, result lines, a balance and an outcome line of its own (SUG-12311)", () => {
    // New Jersey's entry with a second return, as its part-year build will give it (the NJ-1040NR): loading checks each.
    const nj = compiled.states!.NJ!;
    const second = (fields: Record<string, unknown>) =>
      load((rules) => {
        const { name: _name, partYearForm: _form, credit: _credit, agency: _agency, site: _site, kinds: _kinds, credits: _credits, returns: _returns, ...own } = nj;
        const lines = { result: ["NJ1040.16b", "NJ1040.20b"], resultWhen: undefined, balance: { refund: "NJ1040.16b", owing: "NJ1040.20b" } };
        return { ...rules, states: { ...rules.states, NJ: { ...nj, returns: [{ ...own, name: "New Jersey nonresident", ...lines, ...fields }] } } };
      });
    // Each is counted once in hints and decisions: by an outcome line of its own, which counts its balance alone.
    expect(second({ outcome: "NJ.net" })).toThrow("states.NJ: Its outcome line, NJ.net, counts its refund and amount owed");
    expect(second({ outcome: undefined })).toThrow("states.NJ: Give it an outcome line, its refund less the amount owed, for hints and decisions: RESULT.net doesn't count both");
    // Its balance has its name, which is no other's, and lines of its result, which are no other return's.
    expect(second({ name: "New Jersey" })).toThrow("balances.New Jersey: Two balances have this name");
    expect(second({ balance: { refund: "NJ1040.16b", owing: "NJ.itinPending" } })).toThrow("balances.New Jersey nonresident: NJ.itinPending must be a line of the result");
    expect(second({ result: ["NJ1040.16b", "NJ1040.20b", "NJ1040.80"] })).toThrow("NJ1040.80 is in the result twice");
    // The compiler refuses two returns of one name, or one result line in two returns, in the state's folder.
    const withReturn = (fields: Record<string, unknown>) => () => {
      const chain = readChain("us-2026");
      const file = chain.at(-1)!.files.find((each) => (each.data as { states?: Record<string, unknown> }).states?.NJ !== undefined)!;
      const states = (file.data as { states: Record<string, Record<string, unknown>> }).states;
      const { name: _name, partYearForm: _form, credit: _credit, agency: _agency, site: _site, kinds: _kinds, credits: _credits, returns: _returns, ...own } = states.NJ!;
      states.NJ = { ...states.NJ, returns: [{ ...own, name: "New Jersey nonresident", result: ["NJ.net"], resultWhen: undefined, balance: { refund: "NJ.net", owing: "NJ.net" }, ...fields }] };
      compileRules(chain, () => "test");
    };
    expect(withReturn({ name: "New Jersey" })).toThrow("Two of its returns are New Jersey: each return has a name of its own, which its balance has");
    expect(withReturn({ result: ["NJ1040.80"] })).toThrow("NJ1040.80 is in the result of two of its returns: a result line is one return's");
  }, 60_000);

  it("reads the state of a return only in a state's own lines and the shared state lines, and a kind by its name", () => {
    expect(withLine("ST.scopeOtherState", { formula: 'if(state.kind == "partYear" and state.code == "NJ", 1, 0)' })).not.toThrow();
    expect(withLine("ST.scopeOtherState", { formula: 'if(state.kind == "visitor", 1, 0)' })).toThrow('"visitor" isn\'t a kind of state return: resident, partYear, nonresident, none');
    expect(withLine("SCOPE.return", { formula: 'if(state.kind == "resident", 1, 0)' })).toThrow(
      "lines.SCOPE.return, column 4: state.kind: only a line or a form to add of a state's folder, or a shared state line (ST.*), reads the state of its return",
    );
    // A form to add reads it in a state's folder only, where the compiler gives it its state (FormToAdd.state).
    const year = compiled.formsToAdd.find((each) => each.each === undefined && each.state === undefined)!;
    const withFormToAdd = (fields: Partial<CompiledRules["formsToAdd"][number]>) =>
      load((rules) => ({ ...rules, formsToAdd: rules.formsToAdd.map((each) => (each.id === year.id ? { ...each, ...fields } : each)) }));
    expect(withFormToAdd({ applies: 'state.kind == "resident"', state: "NJ" })).not.toThrow();
    expect(withFormToAdd({ applies: 'state.kind == "resident"' })).toThrow(
      `formsToAdd.${year.id}, column 1: state.kind: only a line or a form to add of a state's folder, or a shared state line (ST.*), reads the state of its return`,
    );
    // It counts the days or months someone lived there as a line of the folder does, from where they lived (SUG-12314).
    expect(withFormToAdd({ applies: "state.days + stateMonths(15) > 0", state: "NJ" })).not.toThrow();
    // And the first and last day they lived there, as days of the year (state.from, state.to: a part-year form's dates).
    expect(withFormToAdd({ applies: "state.from + state.to > 0", state: "NJ" })).not.toThrow();
    expect(withFormToAdd({ applies: "state.from > 0" })).toThrow(`formsToAdd.${year.id}, column 1: state.from: only a line or a form to add of a state's folder`);
    expect(
      load((rules) => ({
        ...rules,
        questions: Object.fromEntries(Object.entries(rules.questions).filter(([id]) => id !== "residence3From")),
        lines: { ...rules.lines, "ST.residence": { ...rules.lines["ST.residence"]!, formula: "1" } },
        formsToAdd: rules.formsToAdd.map((each) => (each.id === year.id ? { ...each, applies: "stateMonths(15) > 6", state: "NJ" } : each)),
      })),
    ).toThrow("Where a person lived in the year needs an adult's question residence3From, a date");
    expect(withLine("NJ.scope", { formula: 'if(state.kind == "resident", 1, 0)', state: "NJ" })).not.toThrow();
    expect(withLine("NJ.scope", { formula: "if(state.county == 1, 1, 0)", state: "NJ" })).toThrow("state.county: the state of a return has code, kind, credits, days, from and to");
    expect(withLine("NJ.scope", { state: "ZZ" })).toThrow("lines.NJ.scope: Worked out for states.ZZ, which the year doesn't have");
    expect(withLine("ST.scope", { state: "NJ" })).toThrow("lines.ST.scope: A shared state line (ST.*) is the year's");
    // The wages that find a nonresident's return read no kind of return.
    const nonresident = (formula: string) =>
      load((rules) => ({ ...rules, states: { ...rules.states, CA: { ...rules.states!.CA!, kinds: ["resident", "nonresident"] } }, lines: { ...rules.lines, "ST.ownWages": { ...rules.lines["ST.ownWages"]!, formula } } }));
    expect(nonresident("sumWhere(W2.box16, W2.box15, state.code)")).not.toThrow();
    expect(nonresident('if(state.kind == "nonresident", 1, 0)')).toThrow(
      "states.CA: ST.ownWages finds a nonresident's return, so it reads no state.kind, no state's own line and no spouse's shared line: ST.ownWages does",
    );
    expect(nonresident("line.ST.ownWithheld + line.NJ.scope")).toThrow("no spouse's shared line: NJ.scope does");
    expect(nonresident("spouse.line.ST.ownWithheld")).toThrow("no spouse's shared line: ST.ownWages does");
    // An amount an unsupported() reason names is read too.
    expect(nonresident('if(1 == 1, 0, unsupported("Withheld for your spouse: {spouse.line.ST.ownWithheld}"))')).toThrow("no spouse's shared line: ST.ownWages does");
    // A state's folder reads the shared state lines and defines none; a line of its that reads them is its state's.
    expect(rulesFor("us", 2026)!.lines.get("NJ.scope")!.state).toBe("NJ");
    expect(rulesFor("us", 2026)!.lines.get("NJ.own55")!.state).toBe("NJ");
    expect(rulesFor("us", 2026)!.lines.get("ST.scope")!.state).toBeUndefined();
    const chain = readChain("us-2026");
    const file = chain.at(-1)!.files.find((each) => each.path.endsWith("states/nj/lines.yaml"))!;
    (file.data as { lines: Record<string, unknown> }).lines["ST.mine"] = { label: "Mine", formula: "0" };
    expect(() => compileRules(chain, () => "test")).toThrow("The shared state lines (ST.*) are the year's (state-returns.yaml)");
  }, 60_000);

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
      "sumWhere takes a slip box of amounts, a code box of the same slip type, then the codes in quotes or as texts (person.province, creditState(…))",
    );
  });
});
