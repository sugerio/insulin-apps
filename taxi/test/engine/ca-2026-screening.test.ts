import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What the 2025 Canadian return can't do (SUG-4242: a death, a disposition of crypto-assets; SUG-8380: Quebec's measures
// for forest producers; SUG-11375 and SUG-11756: a provincial or territorial tuition transfer to a spouse Taxi doesn't
// take, and tuition from a student who resided in another province or territory, on line 58600; SUG-11552: a pension
// split when either spouse wasn't a resident of Canada on December 31, or with a late spouse's final return), on a 2026
// return: its golden cases (test/golden/ca-2026/, those with `refused`) give each refusal's message, and none of them
// prints.

const rules = rulesFor("ca", 2026)!;
const ROOT = resolve(import.meta.dirname, "../golden/ca-2026");
const refusals = readdirSync(ROOT)
  .filter((name) => name.endsWith(".json"))
  .map((file) => ({ file, golden: JSON.parse(readFileSync(join(ROOT, file), "utf8")) as { input: EngineInput; refused?: Record<string, string[]> } }))
  .filter(({ golden }) => golden.refused !== undefined);

describe("the 2026 Canadian return's screening refusals", () => {
  it("are the six of SUG-4242 and the forest producer of SUG-8380, carried to 2026, SUG-11375's and SUG-11756's tuition transfers, and SUG-11552's pension splits", () => {
    expect(refusals.map(({ file }) => file).sort()).toEqual(
      [
        "bc-tuition-from-child-resided-elsewhere-refused",
        "bc-tuition-to-spouse-provincial-only-refused",
        "crypto-disposed-on",
        "crypto-disposed-qc",
        "died-after-year-on",
        "died-after-year-qc",
        "died-in-year-on",
        "died-in-year-qc",
        "forest-producer-qc",
        "mb-tuition-to-spouse-in-bc-refused",
        "nt-tuition-to-spouse-in-nunavut-most-refused",
        "nu-tuition-to-spouse-other-refused",
        "pension-split-left-canada-refused-on",
        "pension-split-spouse-left-canada-refused-on",
        "pension-split-with-late-spouse-refused-on",
      ].map((name) => `${name}.json`),
    );
  });

  for (const { file, golden } of refusals) {
    it(`${file}: shows its message, naming 2026 where it names the year, and blocks printing`, () => {
      const evaluation = new Evaluation(rules, golden.input);
      for (const [personId, messages] of Object.entries(golden.refused!)) {
        const person = evaluation.result().people.find((each) => each.personId === personId)!;
        const blockers = printBlockers({ rules, issues: [], answers: golden.input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, person).map((each) => each.text);
        for (const message of messages) {
          expect(blockers).toContain(message);
          expect(message).not.toMatch(/2025/);
        }
        // A line of the year's returns isn't worked out: the refused return's own, or, for tuition transferred to a
        // spouse, the spouse's (their Schedule (S2) reads the refused line; the student's own lines don't).
        expect(evaluation.result().people.some((each) => each.lines.some((line) => line.status !== "complete"))).toBe(true);
      }
    });
  }
});
