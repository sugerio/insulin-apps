import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsNotOut } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The amount paid with an extension request (SUG-8973, from the 2025 US federal audit's gaps, SUG-8913: f1040-G15 =
// s1a23-G4; Chengjun Yuan's approval of 2026-12-25, card 3a090758): Form 4868 or Form 2350, or a payment made to get
// the automatic extension, on Schedule 3 line 10, which line 15 carries to Form 1040 line 31. In the rules 2026 shares
// with 2025. Asked once per return, not per spouse: a joint return asks it of the person preparing, for the couple, and
// each separate return asks it for what that return claims, so changing the filing status never counts an answer twice
// (Form 4868 (2026), p. 2, How To Claim Credit for Payment Made With This Form). The golden cases (us-2026:
// extension-payment-*.json, excess-social-security-2026.json) give the lines to the cent.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean | undefined>, personId = "p1"): EngineInput => {
  const changed = structuredClone(input);
  const mine = { ...changed.answers[personId] } as Record<string, string | boolean | undefined>;
  for (const [id, value] of Object.entries(answers)) {
    if (value === undefined) delete mine[id];
    else mine[id] = value;
  }
  changed.answers[personId] = mine as Record<string, string | boolean>;
  return changed;
};
const filedSeparately = (input: EngineInput): EngineInput => ({ ...input, family: { ...input.family, filingStatus: "separate" } });
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
const line = (input: EngineInput, id: string, personId = "p1", rules = rules2026) => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

describe("the amount paid with an extension request (Schedule 3, line 10)", () => {
  it("is asked of everyone: a single return, the person preparing's on a joint return, and each separate return", () => {
    expect(asked(golden("extension-payment-single"))).toContain("extensionPayment");
    // Joint: once, of the person preparing, for the couple; never of the spouse.
    const joint = golden("extension-payment-joint");
    expect([asked(joint, "p1").includes("extensionPayment"), asked(joint, "p2").includes("extensionPayment")]).toEqual([true, false]);
    // Separate, both returns here: each return, for the amount it claims.
    const separate = golden("married-filing-separately");
    expect([asked(separate, "p1").includes("extensionPayment"), asked(separate, "p2").includes("extensionPayment")]).toEqual([true, true]);
    // 2025's return, which shares the rule.
    expect(asked({ ...golden("extension-payment-single"), year: 2025 }, "p1", rules2025)).toContain("extensionPayment");
    // Head of household, a qualifying surviving spouse, and married filing separately with only this return here: the
    // person's own answer, counted once.
    for (const name of ["hoh-two-children", "qualifying-surviving-spouse", "f8960-9b-section68-separate-at-limit"]) {
      const own = withAnswers(golden(name), { extensionPayment: "700" });
      expect(asked(own), name).toContain("extensionPayment");
      expect([line(own, "S3.10"), Number(line(own, "S3.15")) - Number(line(own, "S3.11")), line(own, "F1040.31") === line(own, "S3.15")], name).toEqual(["700", 700, true]);
    }
  });

  it("lowers the amount owed by the payment, through lines 10 and 15 to Form 1040 line 31, and changes no tax", () => {
    const paid = golden("extension-payment-single");
    const without = withAnswers(paid, { extensionPayment: "0" });
    expect(["S3.10", "S3.15", "F1040.31", "F1040.24", "F1040.37", "S3A.2"].map((id) => line(without, id))).toEqual(["0", "0", "0", "1663", "1663", "0"]);
    expect(["S3.10", "S3.15", "F1040.31", "F1040.24", "F1040.37", "S3A.2"].map((id) => line(paid, id))).toEqual(["1500", "1500", "1500", "1663", "163", "0"]);
    // A payment over the amount owed is refunded.
    const more = withAnswers(paid, { extensionPayment: "2000.50" });
    expect(["F1040.31", "F1040.34", "F1040.37"].map((id) => line(more, id))).toEqual(["2000.5", "337.5", "0"]);
    // 2025's lines are the same rule.
    const in2025 = { ...paid, year: 2025 };
    const before2025 = { ...without, year: 2025 };
    expect(["S3.10", "S3.15", "F1040.31"].map((id) => line(in2025, id, "p1", rules2025))).toEqual(["1500", "1500", "1500"]);
    expect(Number(line(in2025, "F1040.33", "p1", rules2025)) - Number(line(before2025, "F1040.33", "p1", rules2025))).toBe(1500);
  });

  it("adds line 11's excess social security on line 15, unchanged without a payment", () => {
    const both = golden("extension-payment-and-excess-social-security");
    expect(["S3.10", "S3.11", "S3.15", "F1040.31"].map((id) => line(both, id))).toEqual(["2000", "961", "2961", "2961"]);
    const only11 = golden("excess-social-security-2026");
    expect(["S3.10", "S3.11", "S3.15", "F1040.31"].map((id) => line(only11, id))).toEqual(["0", "961", "961", "961"]);
  });

  it("never counts an answer twice when the filing status changes", () => {
    // Filed separately first, each spouse answered for their own return; filing jointly, the joint return takes the
    // person preparing's answer alone (the help says to enter the couple's total there): the spouse's isn't added.
    const joint = withAnswers(golden("extension-payment-joint"), { extensionPayment: "500" }, "p2");
    expect(["S3.10", "S3.15", "F1040.31"].map((id) => line(joint, id))).toEqual(["1500", "1500", "1500"]);
    expect(asked(joint, "p2")).not.toContain("extensionPayment");
    // The same answers, filed separately: each return takes its own.
    const separate = filedSeparately(joint);
    expect([line(separate, "S3.10", "p1"), line(separate, "S3.10", "p2")]).toEqual(["1500", "500"]);
    // A joint answer doesn't go onto both separate returns: the spouse's return asks its own, which is none until given.
    const fromJoint = filedSeparately(golden("extension-payment-joint"));
    expect([line(fromJoint, "S3.10", "p1"), line(fromJoint, "S3.10", "p2")]).toEqual(["1500", "0"]);
    expect(asked(fromJoint, "p2")).toContain("extensionPayment");
    const estimates = new Evaluation(rules2026, fromJoint).result().people.find((each) => each.personId === "p2")!.estimates;
    expect(estimates.map((each) => each.question)).toContain("extensionPayment");
  });

  it("is carried across when a hint works the year out filed the other way, so a filing status's saving is never the payment", () => {
    const couple = (filingStatus: string, p1: string, p2: string, spouseWages: string): EngineInput => {
      const input = golden("married-filing-separately");
      input.family = { ...input.family, filingStatus };
      for (const [id, paid] of [["p1", p1], ["p2", p2]] as const) input.answers[id] = { ...input.answers[id], earlierMarriageInCommunityState: false, extensionPayment: paid };
      input.slips = input.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { 1: spouseWages, 2: "0", 4: String(Number(spouseWages) * 0.062), 5: spouseWages, 6: String(Number(spouseWages) * 0.0145) } } : slip));
      return input;
    };
    // 2025's hints are their own copy, with the same change.
    for (const rules of [rules2026, rules2025]) {
      const saving = (input: EngineInput, id: string) => findHints(rules, { ...input, year: rules.year }).find((hint) => hint.id === id)?.effect ?? null;
      // Filed separately, each return claims its own part: filed jointly, the two parts are the couple's total, whoever paid.
      const none = saving(couple("separate", "0", "0", "5000"), "fileJointly");
      expect(none, `${rules.year}`).not.toBeNull();
      for (const [p1, p2] of [["3000", "0"], ["0", "3000"], ["1500", "1500"]] as const) expect(saving(couple("separate", p1, p2, "5000"), "fileJointly"), `${rules.year}: ${p1} and ${p2}`).toBe(none);
      // Filed jointly, the person preparing's answer is the couple's total, which filing separately can put on one return:
      // a spouse's answer left from separate returns isn't added to it.
      expect(saving(couple("joint", "3000", "0", "140000"), "fileSeparately"), `${rules.year}`).toBeNull();
      expect(saving(couple("joint", "3000", "1000", "140000"), "fileSeparately"), `${rules.year}`).toBeNull();
    }
  });

  it("says what goes in it and what doesn't, and estimated tax's help points to it", () => {
    for (const rules of [rules2025, rules2026]) {
      const question = rules.questions.get("extensionPayment")!;
      expect([question.type, question.module, question.default?.toString()]).toEqual(["money", "credits", "0"]);
      expect(question.ask).toBe("Paid with an extension request (Form 4868 or Form 2350)");
      expect(question.help).toContain("Form 4868");
      expect(question.help).toContain("Form 2350");
      expect(question.help).toMatch(/fee/);
      expect(question.help).toContain("line 26");
      expect(question.help).toContain(`${rules.year}`);
      expect(rules.questions.get("estimatedPayments")!.help).toContain("Paid with an extension request");
    }
  });

  it("prints the 2026 Schedule 3 when line 10 is its only payment, with lines 10 and 15, and Form 1040 line 31 (SUG-8864)", () => {
    const paid = golden("extension-payment-single");
    const printed = (input: EngineInput) => {
      const evaluation = new Evaluation(rules2026, input);
      return fillForms(rules2026, evaluation, "p1", personalFacts(evaluation.input, "p1"));
    };
    const amounts = (input: EngineInput, id: string) =>
      Object.fromEntries((printed(input).find((each) => each.form.id === id)?.amounts ?? []).map((each) => [each.key, each.value.toString()]));
    const schedule3 = amounts(paid, "S3");
    expect(schedule3).toEqual({ "10": line(paid, "S3.10"), "15": line(paid, "S3.15") });
    expect(Number(schedule3["10"])).toBeGreaterThan(0);
    expect(amounts(paid, "F1040")["31"]).toBe(line(paid, "S3.15"));
    // The IRS's 2026 Schedule 3 is out, so it is never named as not out; without the payment it isn't printed at all.
    const named = (input: EngineInput) => formsNotOut(rules2026, new Evaluation(rules2026, input), "p1").flatMap((each) => each.forms);
    expect(named(paid).some((form) => form.startsWith("Schedule 3 (Form 1040)"))).toBe(false);
    const none = withAnswers(paid, { extensionPayment: "0" });
    expect(printed(none).map((each) => each.form.id)).not.toContain("S3");
    expect(named(none).some((form) => form.startsWith("Schedule 3 (Form 1040)"))).toBe(false);
  });
});
