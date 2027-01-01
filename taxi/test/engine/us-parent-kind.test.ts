import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Which of the people "Parent, grandparent or stepparent" holds the Code lists as relatives who don't have to live with
// you (26 USC §152(d)(2)(C) and (D); incident SUG-8991, H2 on `parent`; figures SUG-13924, fix SUG-13926): a
// step-grandparent and a foster parent aren't, so they are a qualifying relative only after living with you all year
// ((H)), and never a head of household qualifying person (§2(b)(3)(B)(i)).
const rules = { 2025: rulesFor("us", 2025)!, 2026: rulesFor("us", 2026)! };
const golden = (name: string) => goldenInput(name);
const evaluate = (input: EngineInput) => new Evaluation(rules[input.year as 2025 | 2026], input);
const line = (input: EngineInput, id: string, who = "p1") => evaluate(input).line(who, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], who = "p1") => ids.map((id) => line(input, id, who));
const asked = (input: EngineInput) => evaluate(input).result().dependants.flatMap((each) => each.questions);
const missing = (input: EngineInput) => {
  const result = evaluate(input).result();
  return [...result.people.flatMap((each) => each.missing), ...result.dependants.flatMap((each) => each.missing)].map((item) => item.question);
};
const withDependant = (input: EngineInput, answers: Record<string, string | boolean>, without: string[] = []) => {
  const changed = structuredClone(input);
  const dependant = changed.family.dependants[0]!;
  dependant.answers = { ...dependant.answers, ...answers };
  for (const id of without) delete dependant.answers[id];
  return changed;
};

describe("a parent, grandparent or stepparent", () => {
  it("gives a step-grandparent or foster parent no dependent before 12 months, and never head of household", () => {
    const status = ["US.single", "US.hoh", "F1040.19", "F1040.34"];
    // 8 months: single, no credit for other dependents, a $377 refund (Taxi gave head of household and $1,912).
    const stepgrandparent = golden("us-2026/stepgrandparent-8-months");
    expect([...lines(stepgrandparent, status), line(stepgrandparent, "DEP.dependent", "d1")]).toEqual(["1", "0", "0", "377", "0"]);
    expect(line(stepgrandparent, "DEP.relatedListed", "d1")).toBe("0");
    expect(lines(withDependant(stepgrandparent, { monthsWithYou: "11" }), status)).toEqual(["1", "0", "0", "377"]);
    expect(lines(golden("us-2026/foster-parent-8-months"), status)).toEqual(["1", "0", "0", "377"]);
    // 12 months: a dependent under (H), with the $500 credit, but still single.
    const allYear = withDependant(stepgrandparent, { monthsWithYou: "12" });
    expect([...lines(allYear, status), line(allYear, "DEP.dependent", "d1")]).toEqual(["1", "0", "500", "877", "1"]);
    // The same person as a grandparent, a stepparent or a father or mother: head of household after 8 months.
    for (const parentKind of ["ancestor", "stepparent", "fatherMother"]) {
      expect(lines(withDependant(stepgrandparent, { parentKind }), status), parentKind).toEqual(["0", "1", "500", "1912"]);
    }
  });

  it("makes you head of household through one living elsewhere only when they are your father or mother", () => {
    // Test 1 (26 USC §2(b)(1)(B)): a stepparent elsewhere is a dependent, but not your father or mother.
    expect(lines(golden("us-2026/stepparent-elsewhere"), ["US.hoh", "F1040.19"])).toEqual(["0", "500"]);
    expect(lines(golden("us-2026/adoptive-parent-elsewhere"), ["US.hoh", "F1040.19"])).toEqual(["1", "500"]);
    // A step-grandparent elsewhere is no dependent at all; whether you paid over half of their home is never asked.
    const elsewhere = golden("us-2026/stepgrandparent-elsewhere");
    expect(lines(elsewhere, ["US.hoh", "F1040.19"])).toEqual(["0", "0"]);
    expect(missing(withDependant(elsewhere, {}, ["paidHalfOfParentHome"]))).toEqual([]);
  });

  it("asks how they are related where it decides, and never reads an unanswered answer as related as listed", () => {
    // Unanswered (a `parent` stored before the follow-up, too): missing, and the return isn't worked out.
    const unanswered = withDependant(golden("us-2026/stepgrandparent-8-months"), {}, ["parentKind"]);
    expect(evaluate(unanswered).result().dependants[0]!.missing.map((item) => item.question)).toEqual(["parentKind"]);
    expect(line(unanswered, "DEP.relatedListed", "d1")).toBeNull();
    expect(lines(unanswered, ["US.hoh", "F1040.12e", "F1040.15", "F1040.16", "F1040.19", "F1040.24", "F1040.34"])).toEqual(Array(7).fill(null));
    const stored = withDependant(golden("us-2026/hoh-grandparent-with-you"), {}, ["parentKind"]);
    expect(missing(stored)).toEqual(["parentKind"]);
    expect([line(stored, "DEP.relatedListed", "d1"), line(stored, "US.hoh")]).toEqual([null, null]);
    // On the care credit's support path and under a multiple support agreement, which keep the relationship test.
    expect(missing(withDependant(golden("us-2026/care-stepgrandparent-8-months"), {}, ["parentKind"]))).toContain("parentKind");
    expect(missing(withDependant(golden("us-2026/multiple-support-stepgrandparent"), {}, ["parentKind"]))).toContain("parentKind");
    // Test 1 asks it first, then the cost of their home.
    const parentElsewhere = withDependant(golden("us-2026/hoh-parent-elsewhere"), {}, ["parentKind", "paidHalfOfParentHome"]);
    expect(missing(parentElsewhere)).toEqual(["parentKind"]);
    expect(missing(withDependant(parentElsewhere, { parentKind: "fatherMother" }))).toEqual(["paidHalfOfParentHome"]);
    expect(missing(withDependant(parentElsewhere, { parentKind: "ancestor" }))).toEqual([]);
  });

  it("isn't asked where another test decides first", () => {
    // Over the income limit; all year on a joint return, which reads no head of household; all year on the care
    // credit's path, through (H); and a qualifying child, never a `parent`.
    for (const name of ["parent-over-income-limit", "joint-parent-all-year", "care-stepgrandparent-all-year", "hoh-sibling-grandchild"]) {
      const input = golden(`us-2026/${name}`);
      expect(asked(input), name).not.toContain("parentKind");
      expect(missing(input), name).toEqual([]);
    }
    // The yes/no it replaces is asked no more.
    for (const each of [2025, 2026] as const) expect(rules[each].questions.has("fatherOrMother"), String(each)).toBe(false);
  });

  it("asks someone who legally adopted you, a grandparent or stepparent included, to be answered as your father or mother", () => {
    // Reg. §1.2-2(b)(4): only that answer passes Test 1, so an adoptive grandmother living elsewhere answered as a
    // grandparent would lose head of household.
    for (const each of [2025, 2026] as const) {
      expect(rules[each].questions.get("parentKind")!.help, String(each)).toContain(
        "choose one of the first three that fits, your father or mother before the others (anyone who legally adopted you is your father or mother, even a grandparent or stepparent)",
      );
      // An in-law who is also your own father or mother keeps Test 1 (tax check SUG-14251 T1).
      expect(rules[each].questions.get("parentKind")!.help, String(each)).toContain(
        "if they are your in-law but not your own father or mother, choose Another relative for their relationship to you instead",
      );
    }
    const adoptive = golden("us-2026/adoptive-parent-elsewhere");
    expect(lines(adoptive, ["US.hoh", "F1040.34"])).toEqual(["1", "1912"]);
    expect(lines(withDependant(adoptive, { parentKind: "ancestor" }), ["US.hoh", "F1040.34"])).toEqual(["0", "877"]);
  });
});
