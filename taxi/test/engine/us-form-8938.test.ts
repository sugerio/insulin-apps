import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Form 8938 (SUG-11456; the audit SUG-9517's M5 and O2), in the rules 2026 shares with 2025: every adult is asked, by the
// threshold that applies (Instructions for Form 8938 (Rev. 12-2026), p. 4): living in the United States, $50,000 or
// $75,000 ($100,000 or $150,000 filing jointly, the couple's total, asked once); abroad, $200,000 or $300,000 ($400,000 or
// $600,000 jointly) only with the presence-abroad test met (Treas. Reg. 1.6038D-2(a)(3), (4)). The amounts are in the
// golden cases of test/golden/us-2026/ this file starts from.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input;
const result = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((person) => person.personId === personId)!;
const value = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const answered = (input: EngineInput, personId: string, answers: Record<string, string | boolean>) => {
  input.answers[personId] = { ...input.answers[personId], ...answers };
  return input;
};
const without = (input: EngineInput, personId: string, ...ids: string[]) => {
  for (const id of ids) delete input.answers[personId]![id];
  return input;
};
const QUESTIONS = ["hasForeignAssets8938", "hasForeignAssets8938Us", "hasForeignAssets8938JointUs", "hasForeignAssets8938JointAbroad", "presenceAbroad8938", "livedInUsPartYear"];
const asked = (input: EngineInput, personId = "p1") => result(input, personId).questions.filter((question) => QUESTIONS.includes(question));
const named = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).filter((each) => each.form.startsWith("Form 8938")).length;

describe("Form 8938 of someone living in the United States (M5)", () => {
  it("asks every adult in a state about the U.S. thresholds, without a Yes to foreign accounts, and names the form on a Yes", () => {
    const resident = () => golden("form-8938-us-resident-over-50000");
    expect(asked(resident())).toEqual(["hasForeignAssets8938Us"]);
    expect([value(resident(), "US.foreignAssets8938"), named(resident())]).toEqual(["1", 1]);
    // No accounts abroad: still asked, as foreign shares or an interest in a foreign entity held outside an account count.
    const noAccounts = answered(resident(), "p1", { hasForeignAccounts: false });
    expect(asked(noAccounts)).toEqual(["hasForeignAssets8938Us"]);
    // Under $50,000: not named, and the living-abroad question, answered before, changes nothing.
    const under = answered(resident(), "p1", { hasForeignAssets8938Us: false, hasForeignAssets8938: true });
    expect([value(under, "US.foreignAssets8938"), named(under), result(under).unhandled]).toEqual(["0", 0, []]);
  });

  it("asks a mover to the United States the same, after Fix A's question (the audit's moved-to-us-form-8938)", () => {
    const mover = golden("moved-to-us-form-8938");
    expect(asked(mover)).toEqual(["hasForeignAssets8938Us"]);
    expect([value(mover, "US.foreignAssets8938"), named(mover)]).toEqual(["1", 1]);
  });

  it("asks a couple filing jointly once, about their total, on the return of the person preparing", () => {
    const couple = () => golden("form-8938-joint-couple-total");
    expect([asked(couple(), "p1"), asked(couple(), "p2")]).toEqual([["hasForeignAssets8938JointUs"], []]);
    // $60,000 each, $120,000 together: one Form 8938, from either side.
    expect(["p1", "p2"].map((id) => value(couple(), "US.foreignAssets8938", id))).toEqual(["1", "1"]);
    expect(named(couple())).toBe(1);
    // Under $100,000 together: none, and the spouse's own Yes to the single thresholds, left from before, changes nothing.
    const under = answered(answered(couple(), "p1", { hasForeignAssets8938JointUs: false }), "p2", { hasForeignAssets8938Us: true, hasForeignAssets8938: true });
    expect(["p1", "p2"].map((id) => value(under, "US.foreignAssets8938", id))).toEqual(["0", "0"]);
    expect(named(under)).toBe(0);
    // Unanswered, the couple's question waits on the return of the person preparing.
    expect(result(without(couple(), "p1", "hasForeignAssets8938JointUs")).estimates.map((item) => item.question)).toEqual(["hasForeignAssets8938JointUs"]);
  });

  it("asks each spouse of separate returns about their own, by the single thresholds", () => {
    const separate = answered(answered(golden("form-8938-joint-couple-total"), "p1", { hasForeignAssets8938Us: false }), "p2", { hasForeignAssets8938Us: true });
    separate.family = { ...separate.family, filingStatus: "separate" };
    expect([asked(separate, "p1"), asked(separate, "p2")]).toEqual([["hasForeignAssets8938Us"], ["hasForeignAssets8938Us"]]);
    expect(["p1", "p2"].map((id) => value(separate, "US.foreignAssets8938", id))).toEqual(["0", "1"]);
  });
});

describe("Form 8938 of someone abroad on December 31 (O2)", () => {
  it("gives someone who moved abroad in the year the U.S. thresholds unless they meet the presence-abroad test", () => {
    const moved = () => golden("form-8938-moved-abroad-september");
    // $150,000: over $50,000, under $200,000, so whether they meet the test decides, and is asked.
    expect(asked(moved())).toEqual(["hasForeignAssets8938Us", "hasForeignAssets8938", "livedInUsPartYear", "presenceAbroad8938"]);
    expect([value(moved(), "US.ownLivesAbroad8938"), value(moved(), "US.foreignAssets8938"), named(moved())]).toEqual(["0", "1", 1]);
    // With the test met (330 full days in 12 months ending in the year), the abroad thresholds: not named.
    const met = answered(moved(), "p1", { presenceAbroad8938: true });
    expect([value(met, "US.ownLivesAbroad8938"), value(met, "US.foreignAssets8938"), named(met)]).toEqual(["1", "0", 0]);
  });

  it("asks someone abroad whether they lived in the United States, and the test, only between the two thresholds", () => {
    const moved = () => golden("form-8938-moved-abroad-september");
    // Under $50,000: under every threshold, nothing more is asked.
    const under = answered(moved(), "p1", { hasForeignAssets8938Us: false });
    expect(asked(under)).toEqual(["hasForeignAssets8938Us"]);
    expect([value(under, "US.foreignAssets8938"), named(under)]).toEqual(["0", 0]);
    // Over $200,000: over both, named without the test.
    const over = answered(moved(), "p1", { hasForeignAssets8938: true });
    expect(asked(over)).toEqual(["hasForeignAssets8938Us", "hasForeignAssets8938"]);
    expect([value(over, "US.foreignAssets8938"), named(over)]).toEqual(["1", 1]);
  });

  it("keeps the abroad thresholds for someone abroad all year, asking no test", () => {
    const allYear = answered(golden("form-8938-moved-abroad-september"), "p1", { livedInUsPartYear: false });
    expect(asked(allYear)).toEqual(["hasForeignAssets8938Us", "hasForeignAssets8938", "livedInUsPartYear"]);
    expect([value(allYear, "US.ownLivesAbroad8938"), value(allYear, "US.foreignAssets8938"), named(allYear)]).toEqual(["1", "0", 0]);
  });

  it("gives a couple filing jointly the abroad thresholds when either spouse meets the test", () => {
    // Alex in Florida, Jordan in Canada all year: Jordan meets it, so $120,000 together is under $400,000.
    const couple = () => {
      const input = answered(golden("form-8938-joint-couple-total"), "p2", { livedInUsPartYear: false });
      input.people = input.people.map((person) => (person.id === "p2" ? { ...person, province: "ABROAD" } : person));
      return answered(input, "p1", { hasForeignAssets8938JointAbroad: false });
    };
    expect([asked(couple(), "p1"), asked(couple(), "p2")]).toEqual([["hasForeignAssets8938JointUs", "hasForeignAssets8938JointAbroad"], ["livedInUsPartYear"]]);
    expect(["p1", "p2"].map((id) => value(couple(), "US.livesAbroad8938", id))).toEqual(["1", "1"]);
    expect(["p1", "p2"].map((id) => value(couple(), "US.foreignAssets8938", id))).toEqual(["0", "0"]);
    // Jordan moved abroad in the year without meeting the test: the couple's U.S. thresholds, $120,000 over $100,000.
    const moved = answered(couple(), "p2", { livedInUsPartYear: true, presenceAbroad8938: false });
    expect([asked(moved, "p1"), asked(moved, "p2")]).toEqual([["hasForeignAssets8938JointUs", "hasForeignAssets8938JointAbroad"], ["livedInUsPartYear", "presenceAbroad8938"]]);
    expect([value(moved, "US.foreignAssets8938"), named(moved)]).toEqual(["1", 1]);
    // Both in Florida: the couple's Yes names it, with no abroad question.
    expect(asked(golden("form-8938-joint-couple-total"), "p1")).toEqual(["hasForeignAssets8938JointUs"]);
  });

  it("asks the spouse of a couple both abroad about the test only when the person preparing doesn't meet it", () => {
    // Both in Canada on December 31, $120,000 together: between the joint thresholds.
    const bothAbroad = (alex: Record<string, string | boolean>, jordan: Record<string, string | boolean>) => {
      const input = golden("form-8938-joint-couple-total");
      input.people = input.people.map((person) => ({ ...person, province: "ABROAD" }));
      return answered(answered(answered(input, "p1", { hasForeignAssets8938JointAbroad: false }), "p1", alex), "p2", jordan);
    };
    const mover = { livedInUsPartYear: true, presenceAbroad8938: false };
    const allYear = { livedInUsPartYear: false };
    // Alex abroad all year meets it: Jordan, a mover, is asked nothing, from either side.
    const alexMeets = bothAbroad(allYear, mover);
    expect([asked(alexMeets, "p1"), asked(alexMeets, "p2")]).toEqual([["hasForeignAssets8938JointUs", "hasForeignAssets8938JointAbroad", "livedInUsPartYear"], []]);
    expect(["p1", "p2"].map((id) => value(alexMeets, "US.foreignAssets8938", id))).toEqual(["0", "0"]);
    // Alex, a mover, doesn't: Jordan's own answers decide, abroad all year (not named) or a mover too (named).
    const jordanMeets = bothAbroad(mover, allYear);
    expect([asked(jordanMeets, "p1"), asked(jordanMeets, "p2")]).toEqual([["hasForeignAssets8938JointUs", "hasForeignAssets8938JointAbroad", "livedInUsPartYear", "presenceAbroad8938"], ["livedInUsPartYear"]]);
    expect(["p1", "p2"].map((id) => value(jordanMeets, "US.foreignAssets8938", id))).toEqual(["0", "0"]);
    const neither = bothAbroad(mover, mover);
    expect(asked(neither, "p2")).toEqual(["livedInUsPartYear", "presenceAbroad8938"]);
    expect(["p1", "p2"].map((id) => value(neither, "US.foreignAssets8938", id))).toEqual(["1", "1"]);
    expect(named(neither)).toBe(1);
    // Under $100,000 together, or over $400,000: no residence question at all.
    const under = bothAbroad({ ...mover, hasForeignAssets8938JointUs: false }, mover);
    expect([asked(under, "p1"), asked(under, "p2")]).toEqual([["hasForeignAssets8938JointUs"], []]);
    expect(value(under, "US.foreignAssets8938")).toBe("0");
    const over = bothAbroad({ ...mover, hasForeignAssets8938JointAbroad: true }, mover);
    expect([asked(over, "p1"), asked(over, "p2")]).toEqual([["hasForeignAssets8938JointUs", "hasForeignAssets8938JointAbroad"], []]);
    expect(["p1", "p2"].map((id) => value(over, "US.foreignAssets8938", id))).toEqual(["1", "1"]);
  });
});
