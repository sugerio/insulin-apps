import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// No standard deduction when the spouse itemizes on their own U.S. return (IRC 63(c)(6)(A) with 63(g); Chengjun Yuan's
// CQ1 answer on SUG-10278; figures SUG-10890; SUG-10891): asked of every married filer not filing jointly whose spouse's
// return isn't prepared here and who isn't unmarried under 7703(b), a nonresident-alien spouse's Form 1040-NR included.
// The return still chooses whether to itemize: in 2026 it takes line 12f without itemizing (golden cases
// itemize-spouse-*.json). Fictional people and amounts.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const questions = (input: EngineInput, ruleSet = rules) => new Evaluation(ruleSet, input).result().people[0]!.questions;
const lines = (evaluation: Evaluation, ids: string[]) => ids.map((id) => evaluation.line("p1", id).value?.toString() ?? null);
/** The case a year back (SUG-10890 §8, E1 to E3): its 2025 input, without 2026's question on line 12f's gifts. */
function in2025(name: string): EngineInput {
  const input = { ...golden(name), year: 2025 };
  delete input.answers.p1!.cashGiftsNot12f;
  return input;
}
/** The line 12b box on the printed 2025 Form 1040: "X" ticked, undefined blank. */
function box12b(evaluation: Evaluation): string | undefined {
  const forms = fillForms(rules2025, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: false }));
  return forms.find((each) => each.form.id === "F1040")!.marks.find((each) => each.key === "spouseItemizes")?.kind === "tick" ? "X" : undefined;
}

describe("a married filer not filing jointly whose spouse itemizes on their own U.S. return", () => {
  it("is asked whether the spouse itemizes on routes (i) and (iv) and filing separately with a nonresident-alien spouse", () => {
    for (const name of ["itemize-spouse-hoh-nra-spouse-zero", "itemize-spouse-abroad-hoh-nra-spouse", "itemize-spouse-abroad-separate-nra-spouse", "itemize-spouse-separate-us-spouse-small"]) {
      expect(questions(golden(name)), name).toContain("spouseItemizes");
    }
  });

  it("isn't asked on routes (ii) and (iii), on a joint return, or when the spouse's return is prepared here", () => {
    for (const name of ["itemize-spouse-hoh-apart-control", "itemize-spouse-hoh-nra-spouse-apart-control", "joint-high-earners", "separate-spouse-hoh-apart-itemizes"]) {
      expect(questions(golden(name)), name).not.toContain("spouseItemizes");
    }
    // Route (ii)'s answer Yes is read by nothing: the standard deduction stands.
    expect(lines(new Evaluation(rules, golden("itemize-spouse-hoh-apart-control")), ["US.noStandard", "US.standard"])).toEqual(["0", "24150"]);
  });

  it("must itemize with Schedule A below the standard deduction, and line 12f is 0 then (2026)", () => {
    // Route (i) with Schedule A of 3,500 and route (iv) and the separate filer with none: line 12e is Schedule A.
    const ids = ["US.noStandard", "US.standard", "US.itemizes", "F1040.12e", "F1040.12f"];
    expect(lines(new Evaluation(rules, golden("itemize-spouse-hoh-nra-spouse-small")), ids)).toEqual(["1", "0", "1", "3500", "0"]);
    expect(lines(new Evaluation(rules, golden("itemize-spouse-abroad-hoh-nra-spouse")), ids)).toEqual(["1", "0", "0", "0", "0"]);
    expect(lines(new Evaluation(rules, golden("itemize-spouse-abroad-separate-nra-spouse")), ids)).toEqual(["1", "0", "0", "0", "0"]);
    // The spouse who files no U.S. return doesn't take it away.
    const none = golden("itemize-spouse-hoh-nra-spouse-small");
    none.answers.p1!.spouseItemizes = false;
    expect(lines(new Evaluation(rules, none), ids)).toEqual(["0", "24150", "0", "24150", "800"]);
  });

  it("isn't asked about the spouse's boxes on line 12d when the spouse itemizes, as that spouse files a return", () => {
    const separate = golden("itemize-spouse-abroad-separate-nra-spouse");
    expect(questions(separate)).not.toContain("separateSpouseBoxes");
    separate.answers.p1!.spouseItemizes = false;
    expect(questions(separate)).toContain("separateSpouseBoxes");
  });

  it("works out the 2025 returns through the rules 2026 shares, and ticks line 12b on the separate return only (SUG-10890 §8)", () => {
    const ids = ["US.noStandard", "US.standard", "US.itemizes", "F1040.12e", "F1040.15", "F1040.16", "F1040.24", "F1040.37"];
    // E1, route (i): 60,025 at head of household's 12%, 1,700 + 12% of 43,025 = 6,863, less 500.
    const e1 = new Evaluation(rules2025, in2025("itemize-spouse-hoh-nra-spouse-zero"));
    expect(lines(e1, ids)).toEqual(["1", "0", "0", "0", "60000", "6863", "6363", "1363"]);
    expect(box12b(e1)).toBeUndefined();
    // E2: Schedule A 3,800 (no floor in 2025), line 15 56,200, tax 6,407, AMT line 2a the taxes, 3,000.
    const e2 = new Evaluation(rules2025, in2025("itemize-spouse-hoh-nra-spouse-small"));
    expect(lines(e2, [...ids, "F6251.2a"])).toEqual(["1", "0", "1", "3800", "56200", "6407", "5907", "907", "3000"]);
    expect(box12b(e2)).toBeUndefined();
    // E3, married filing separately abroad: 5,578.50 + 22% of 1,550 = 5,919.50, and line 12b ticked.
    const e3 = new Evaluation(rules2025, in2025("itemize-spouse-abroad-separate-nra-spouse"));
    expect(lines(e3, ids)).toEqual(["1", "0", "0", "0", "50000", "5920", "5920", "920"]);
    expect(box12b(e3)).toBe("X");
    for (const evaluation of [e1, e2, e3]) expect(evaluation.result().people[0]!.missing).toEqual([]);
  });
});
