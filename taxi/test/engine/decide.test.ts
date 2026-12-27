import { describe, expect, it } from "vitest";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { decide } from "../../src/app/shared/engine/decide.ts";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";

// The app's best decisions (decide.ts): when two of them reach one year's outcome, every combination of their options is
// tried, each decision's default included, so a mixed choice (one changed, the other kept) can win (SUG-9741 §12.1
// Q1.2, Wisconsin's retirement income subtraction beside another decision). A small rule set with made-up numbers.
const rules = loadRuleSet(
  compileRules(
    [
      {
        dir: "rules/xx/2025",
        files: [
          {
            path: "rules/xx/2025/year.yaml",
            data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"], outcome: "R.net" },
          },
          {
            path: "rules/xx/2025/a.yaml",
            data: {
              lines: {
                "R.a": { label: "First choice taken (1 for yes)", formula: "if(answer.choiceA, 1, 0)" },
                "R.b": { label: "Second choice taken (1 for yes)", formula: "if(answer.choiceB, 1, 0)" },
                // Best with the first choice only: 10, against 8 with both, 3 with the second only and 0 with neither.
                "R.net": { label: "Outcome", formula: "10 * line.R.a + 3 * line.R.b - 5 * line.R.a * line.R.b" },
              },
              questions: {
                choiceA: { type: "boolean", ask: "First choice", default: false, decision: true, best: true },
                choiceB: { type: "boolean", ask: "Second choice", default: false, decision: true, best: true },
              },
            },
          },
        ],
      },
    ],
    () => "test",
  ),
);

const input: EngineInput = {
  year: 2025,
  people: [{ id: "a", name: "Alex", role: "self", birthDate: "1980-04-02", province: "ON" }],
  family: { maritalStatus: "single", dependants: [] },
  answers: {},
  slips: [],
};

describe("decide", () => {
  it("tries each decision's default beside the other's options, so a mixed choice can win", () => {
    const decided = decide(rules, input);
    expect(decided.line("a", "R.net").value?.toString()).toBe("10");
    expect(decided.input.answers.a).toEqual({ choiceA: true, choiceB: false });
  });

  it("keeps as many defaults as it can on a tie", () => {
    // 6 with the first choice only, and 6 with both: the first choice alone, the second kept at its default.
    const tie = loadRuleSet(
      compileRules(
        [
          {
            dir: "rules/xx/2025",
            files: [
              {
                path: "rules/xx/2025/year.yaml",
                data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"], outcome: "R.net" },
              },
              {
                path: "rules/xx/2025/a.yaml",
                data: {
                  lines: { "R.net": { label: "Outcome", formula: "6 * if(answer.choiceA, 1, 0) + 0 * if(answer.choiceB, 1, 0)" } },
                  questions: {
                    choiceA: { type: "boolean", ask: "First choice", default: false, decision: true, best: true },
                    choiceB: { type: "boolean", ask: "Second choice", default: false, decision: true, best: true },
                  },
                },
              },
            ],
          },
        ],
        () => "test",
      ),
    );
    const decided = decide(tie, input);
    expect(decided.line("a", "R.net").value?.toString()).toBe("6");
    expect(decided.input.answers.a).toEqual({ choiceA: true, choiceB: false });
  });

  it("keeps every default when no combination does better", () => {
    const worse = loadRuleSet(
      compileRules(
        [
          {
            dir: "rules/xx/2025",
            files: [
              {
                path: "rules/xx/2025/year.yaml",
                data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"], outcome: "R.net" },
              },
              {
                path: "rules/xx/2025/a.yaml",
                data: {
                  lines: {
                    "R.net": { label: "Outcome", formula: "0 - if(answer.choiceA, 1, 0) - if(answer.choiceB, 1, 0)" },
                  },
                  questions: {
                    choiceA: { type: "boolean", ask: "First choice", default: false, decision: true, best: true },
                    choiceB: { type: "boolean", ask: "Second choice", default: false, decision: true, best: true },
                  },
                },
              },
            ],
          },
        ],
        () => "test",
      ),
    );
    const decided = decide(worse, input);
    expect(decided.line("a", "R.net").value?.toString()).toBe("0");
    expect(decided.input.answers.a ?? {}).toEqual({});
  });
});
