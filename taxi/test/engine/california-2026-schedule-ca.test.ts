import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Schedule CA (540) items the 2026 California return asks as a yes/no and refuses on a Yes (rules/us/2026/states/ca/
// schedule-ca.yaml, SUG-9214; Figures SUG-9209 §3): each is asked only where it can change the return, of the person
// preparing on a joint return (for both spouses), and a No changes nothing. The refused golden cases
// (test/golden/us-2026/ca-*-refused.json) give each refusal's words; these are where each question is asked. People and
// amounts are fictional.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput; expected: Record<string, Record<string, string | null>> };

const QUESTIONS = ["caOnlyItemized", "caMovingOrAlimony", "caUsObligations", "caWageDifferences", "caBasisDifferences"] as const;

/** The refused case of each question, and its words. */
const REFUSED = {
  caOnlyItemized: "ca-only-itemized-deductions-refused",
  caMovingOrAlimony: "ca-moving-expenses-refused",
  caUsObligations: "ca-us-obligation-fund-dividends-refused",
  caWageDifferences: "ca-ihss-wages-refused",
  caBasisDifferences: "ca-ira-basis-difference-refused",
} as const;

/** The questions of QUESTIONS a person is asked. */
const asked = (input: EngineInput, personId = "p1") =>
  new Evaluation(rules, input).result().people.find((person) => person.personId === personId)!.questions.filter((id) => (QUESTIONS as readonly string[]).includes(id));

/** A golden case's input with p1's answers changed. */
const withAnswers = (name: string, answers: Record<string, string | boolean>, change: (input: EngineInput) => void = () => {}) => {
  const { input } = structuredClone(golden(name));
  input.answers.p1 = { ...input.answers.p1, ...answers };
  change(input);
  return input;
};

describe("Schedule CA's items the 2026 California return asks about", () => {
  it("are 2026's, and 2025's return keeps its gaps (2026 first)", () => {
    for (const id of QUESTIONS) {
      expect(rules.questions.get(id)?.type, id).toBe("boolean");
      expect(rules2025.questions.has(id), id).toBe(false);
    }
  });

  it("refuse on a Yes, and a No works the California return out to the same lines", () => {
    for (const [id, name] of Object.entries(REFUSED)) {
      const { expected } = golden(name);
      const yes = new Evaluation(rules, withAnswers(name, {}));
      expect(yes.line("p1", "F540.64").status, name).toBe("missing");
      expect(yes.result().people[0]!.unhandled, name).toHaveLength(1);
      const no = new Evaluation(rules, withAnswers(name, { [id]: false }));
      expect(no.result().people[0]!.unhandled, name).toEqual([]);
      for (const line of ["F540.13", "F540.17", "F540.19", "F540.31", "F540.35", "F540.48"]) {
        expect(no.line("p1", line).value?.toString(), `${name} ${line}`).toBe(expected.p1![line]);
      }
      // Nothing else on these returns: line 64 is line 48 (no other taxes, no credits after line 48).
      expect(no.line("p1", "F540.64").status, name).toBe("complete");
      expect(no.line("p1", "F540.64").value?.toString(), name).toBe(expected.p1!["F540.48"]);
    }
  });

  it("ask about California-only itemized deductions wherever line 19 is above 0, itemizing or not", () => {
    expect(asked(withAnswers("ca-moving-expenses-refused", { caMovingOrAlimony: false }))).toContain("caOnlyItemized");
    // A low income, with no taxable income after California's standard deduction: never asked, and a Yes changes nothing.
    const low = withAnswers("ca-moving-expenses-refused", { caMovingOrAlimony: false, caOnlyItemized: true }, (input) => {
      input.slips[0]!.boxes = { ...input.slips[0]!.boxes, 1: "5000", 2: "0", 4: "310", 5: "5000", 6: "72.5", 16: "5000", 17: "0" };
    });
    const evaluation = new Evaluation(rules, low);
    expect(evaluation.line("p1", "F540.19").value?.toString()).toBe("0");
    expect(asked(low)).not.toContain("caOnlyItemized");
    expect(evaluation.result().people[0]!.unhandled).toEqual([]);
  });

  it("ask every California return about moving expenses and alimony, and no other state's", () => {
    expect(asked(withAnswers("ca-ihss-wages-refused", { caWageDifferences: false }))).toContain("caMovingOrAlimony");
    const florida = withAnswers("ca-moving-expenses-refused", {}, (input) => {
      input.people[0]!.province = "FL";
      input.slips[0]!.boxes = { 1: "65000", 2: "6500", 4: "4030", 5: "65000", 6: "942.5" };
    });
    expect(asked(florida)).toEqual([]);
    expect(new Evaluation(rules, florida).result().people[0]!.unhandled).toEqual([]);
  });

  it("ask about U.S. obligations with a 1099-DIV's box 1a or a 1099-INT's box 1, and not without", () => {
    expect(asked(withAnswers("ca-us-obligation-fund-dividends-refused", { caUsObligations: false }))).toContain("caUsObligations");
    const interest = withAnswers("ca-moving-expenses-refused", { caMovingOrAlimony: false, hasInterest: true }, (input) => {
      input.slips.push({ id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Credit Union", boxes: { 1: "120" } });
    });
    expect(asked(interest)).toContain("caUsObligations");
    // Wages alone: never asked, and a Yes changes nothing.
    const wages = withAnswers("ca-moving-expenses-refused", { caMovingOrAlimony: false, caUsObligations: true });
    expect(asked(wages)).not.toContain("caUsObligations");
    expect(new Evaluation(rules, wages).result().people[0]!.unhandled).toEqual([]);
  });

  it("ask about wage and business items with a W-2 or a business, and not on a return with neither", () => {
    expect(asked(withAnswers("ca-moving-expenses-refused", { caMovingOrAlimony: false }))).toContain("caWageDifferences");
    expect(asked(golden("ca-self-employed-parent").input)).toContain("caWageDifferences");
    // Retirees with a pension, social security and interest: no W-2 and no business.
    expect(asked(golden("ca-retirees-joint").input)).not.toContain("caWageDifferences");
  });

  it("ask about a California basis or carryover with a 1099-R, a 1099-B, a capital gain or a carryover, and not with wages alone", () => {
    expect(asked(withAnswers("ca-ira-basis-difference-refused", { caBasisDifferences: false }))).toContain("caBasisDifferences");
    expect(asked(golden("ca-retirees-joint").input)).toContain("caBasisDifferences");
    const base = { caMovingOrAlimony: false, caOnlyItemized: false, caWageDifferences: false };
    expect(asked(withAnswers("ca-moving-expenses-refused", base))).not.toContain("caBasisDifferences");
    // A capital gain distribution (1099-DIV box 2a) puts a gain on line 7a without a sale.
    const distribution = withAnswers("ca-moving-expenses-refused", { ...base, hasDividends: true, caUsObligations: false, nomineeAmounts: false }, (input) => {
      input.slips.push({ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Coast Index Fund", boxes: { "1A": "200", "2A": "300" } });
    });
    expect(new Evaluation(rules, distribution).line("p1", "F1040.7a").value?.toString()).toBe("300");
    expect(asked(distribution)).toContain("caBasisDifferences");
    expect(asked(withAnswers("ca-moving-expenses-refused", { ...base, hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "1000" }))).toContain("caBasisDifferences");
    // A 1099-R with nothing taxable (a direct rollover, code G), and a 1099-B with no gain or loss: still asked.
    const rollover = withAnswers("ca-ira-basis-difference-refused", { caBasisDifferences: false }, (input) => {
      input.slips[1]!.boxes = { 1: "12000", "2A": "0", 4: "0", "7A": "G" };
    });
    expect(new Evaluation(rules, rollover).line("p1", "F1040.4b").value?.toString()).toBe("0");
    expect(asked(rollover)).toContain("caBasisDifferences");
    const evenSale = withAnswers("ca-moving-expenses-refused", { ...base, hasBrokerSales: true }, (input) => {
      input.slips.push({ id: "p1-b-0", person: "p1", type: "B", issuer: "Cedar Brokerage", boxes: { CAT: "A", "1D": "5000", "1E": "5000" } });
    });
    expect(new Evaluation(rules, evenSale).line("p1", "F1040.7a").value?.toString()).toBe("0");
    expect(asked(evenSale)).toContain("caBasisDifferences");
  });

  it("ask the person preparing a joint return, for both spouses: a spouse's own forms count, and the spouse isn't asked", () => {
    const joint = golden("ca-retirees-joint").input;
    expect(asked(joint, "p2")).toEqual([]);
    // The spouse's 1099-INT, the person preparing's own moved to the spouse: still asked of the person preparing.
    const spouseInterest = structuredClone(joint);
    for (const slip of spouseInterest.slips) if (slip.type === "INT") slip.person = "p2";
    expect(asked(spouseInterest)).toContain("caUsObligations");
    expect(asked(spouseInterest, "p2")).toEqual([]);
    // A spouse's W-2 asks the person preparing about wage items.
    const spouseWages = structuredClone(joint);
    spouseWages.answers.p2 = { ...spouseWages.answers.p2, hasWages: true, inmateWages: false };
    spouseWages.slips.push({ id: "p2-w2-0", person: "p2", type: "W2", issuer: "Bay Library", boxes: { 1: "8000", 2: "0", 4: "496", 5: "8000", 6: "116", 15: "CA", 16: "8000", 17: "0" } });
    expect(asked(spouseWages)).toContain("caWageDifferences");
    expect(asked(spouseWages, "p2")).toEqual([]);
    // The spouse's own Yes, which the joint return never asks, changes nothing; the person preparing's Yes refuses it.
    spouseWages.answers.p2 = { ...spouseWages.answers.p2, caWageDifferences: true, caMovingOrAlimony: true };
    expect(new Evaluation(rules, spouseWages).result().people.flatMap((person) => person.unhandled)).toEqual([]);
    spouseWages.answers.p1 = { ...spouseWages.answers.p1, caWageDifferences: true };
    expect(new Evaluation(rules, spouseWages).result().people[0]!.unhandled).toEqual([
      "Wage and business items California taxes differently from the federal return (Schedule CA (540), lines 1a to 1h, 3 and 8c) aren't worked out by this app",
    ]);
  });

  it("ask each spouse filing separately about their own return, from their own forms only", () => {
    const separate = structuredClone(golden("ca-retirees-joint").input);
    separate.family = { ...separate.family, filingStatus: "separate" };
    // Each California return is asked about moving expenses or alimony; only p1 has a 1099-INT and a 1099-R.
    expect(asked(separate, "p1")).toEqual(expect.arrayContaining(["caMovingOrAlimony", "caUsObligations", "caBasisDifferences"]));
    expect(asked(separate, "p2")).toContain("caMovingOrAlimony");
    expect(asked(separate, "p2")).not.toContain("caUsObligations");
    expect(asked(separate, "p2")).not.toContain("caBasisDifferences");
    // The 1099-INT moved to p2: p2 is asked about U.S. obligations, and p1 isn't.
    for (const slip of separate.slips) if (slip.type === "INT") slip.person = "p2";
    expect(asked(separate, "p2")).toContain("caUsObligations");
    expect(asked(separate, "p1")).not.toContain("caUsObligations");
  });
});
