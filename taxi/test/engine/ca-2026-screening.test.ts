import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What the 2025 Canadian return can't do (SUG-4242: a death, a disposition of crypto-assets; SUG-8380: Quebec's measures
// for forest producers), on a 2026 return: its golden cases (test/golden/ca-2026/, those with `refused`) give each
// refusal's message, and none of them prints.

const rules = rulesFor("ca", 2026)!;
const ROOT = resolve(import.meta.dirname, "../golden/ca-2026");
const refusals = readdirSync(ROOT)
  .filter((name) => name.endsWith(".json"))
  .map((file) => ({ file, golden: JSON.parse(readFileSync(join(ROOT, file), "utf8")) as { input: EngineInput; refused?: Record<string, string[]> } }))
  .filter(({ golden }) => golden.refused !== undefined);

describe("the 2026 Canadian return's screening refusals", () => {
  it("are the six of SUG-4242 and the forest producer of SUG-8380, carried to 2026", () => {
    expect(refusals.map(({ file }) => file).sort()).toEqual(
      ["crypto-disposed-on", "crypto-disposed-qc", "died-after-year-on", "died-after-year-qc", "died-in-year-on", "died-in-year-qc", "forest-producer-qc"].map(
        (name) => `${name}.json`,
      ),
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
        expect(person.lines.some((line) => line.status !== "complete")).toBe(true);
      }
    });
  }
});
