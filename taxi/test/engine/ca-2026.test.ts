import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formsNotOut, printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { isOpen, openYears, rulesFor } from "../../src/app/shared/rules/index.ts";

// Canada's 2026 rules (rules/ca/2026/, extending 2025): compiled but not open, the Canada workers benefit refused where
// a province's 2026 amounts aren't published, the personal support workers credit refused, and Prince Edward Island's
// return worked out with no 2026 PE428 to print it on. The golden cases (test/golden/ca-2026/) check the figures.

const rules = rulesFor("ca", 2026)!;
const GUARD = resolve(import.meta.dirname, "ca-2026-cwb-guard");
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;

const SCHEDULE: Record<string, string> = { QC: "Quebec uses amounts the CRA hasn't published for 2026 yet (Schedule 5005-S6)", AB: "Alberta uses amounts the CRA hasn't published for 2026 yet (Schedule 5009-S6)", NU: "Nunavut uses amounts the CRA hasn't published for 2026 yet (Schedule 5014-S6)" };

/** The line can't be worked out, and the return says why. */
function refused(evaluation: Evaluation, personId: string, line: string, why: string) {
  expect(evaluation.line(personId, line), line).toEqual({ value: null, status: "missing" });
  expect(evaluation.result().people.find((each) => each.personId === personId)!.unhandled.join(" "), line).toContain(why);
}

/** The engine's result for a person, and what keeps their return from printing. */
function blockers(evaluation: Evaluation, input: EngineInput, personId: string): string[] {
  const person = evaluation.result().people.find((each) => each.personId === personId)!;
  return printBlockers({ rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, person).map((each) => each.text);
}

describe("Canada's 2026 rules", () => {
  it("are compiled for 2026, and not offered: 2025 is Canada's only open year", () => {
    expect(rules.year).toBe(2026);
    expect(rules.country).toBe("ca");
    expect(isOpen("ca", 2026)).toBe(false);
    expect(openYears("ca")).toEqual([2025]);
  });

  it("print on no form of their own: the 2025 forms are named as not out yet", () => {
    expect(rules.forms.size).toBe(0);
    expect(rules.formsNotOut.map((form) => form.id)).toEqual(expect.arrayContaining(["T1", "ON428", "PE428"]));
  });
});

describe("the Canada workers benefit in Quebec, Alberta and Nunavut for 2026 (their 2026 schedules aren't published)", () => {
  for (const file of readdirSync(GUARD).filter((name) => name.endsWith(".json"))) {
    const scenario = JSON.parse(readFileSync(join(GUARD, file), "utf8")) as { about: string; input: EngineInput; refused: Record<string, string[]> };
    it(`refuses ${file}: ${scenario.about.slice(0, 80)}…`, () => {
      const evaluation = new Evaluation(rules, scenario.input);
      for (const [personId, lines] of Object.entries(scenario.refused)) {
        const province = scenario.input.people.find((person) => person.id === personId)!.province!;
        for (const line of lines) refused(evaluation, personId, line, SCHEDULE[province]!);
        // The return doesn't print.
        expect(blockers(evaluation, scenario.input, personId).join(" ")).toContain(SCHEDULE[province]);
        expect(evaluation.line(personId, "T1.48400").status).toBe("missing");
      }
    });
  }

  /** A single employee with every question answered (single-employee-qc's answers), in `province`, earning `wages`. */
  const single = (province: string, wages: number, answers: Record<string, string | boolean> = {}) => {
    const input = structuredClone(golden("single-employee-qc"));
    input.people[0]!.province = province;
    input.answers.p1 = { ...input.answers.p1, ...answers };
    const amount = String(wages);
    input.slips = [
      { id: "s1", person: "p1", type: "T4", issuer: "Example Employer", boxes: { 14: amount, 24: amount, 26: amount, ...(province === "QC" ? { 56: amount } : {}) } },
      ...(province === "QC" ? [{ id: "s2", person: "p1", type: "RL1", issuer: "Example Employer", boxes: { A: amount, G: amount, I: amount } }] : []),
    ];
    return { input, evaluation: new Evaluation(rules, input) };
  };

  // The guard's incomes for a person with no spouse or dependant: the basic benefit's, then the disability supplement's.
  const GUARDS: [string, number, number][] = [
    ["QC", 37000, 42000],
    ["AB", 42000, 48000],
    ["NU", 75000, 83000],
  ];
  for (const [province, basic, disability] of GUARDS) {
    it(`${province}: refuses a basic benefit just below ${basic} of adjusted family net income, and is 0 just above`, () => {
      const below = single(province, basic - 100);
      expect(below.evaluation.line("p1", "CWB.familyIncome").value?.toString()).toBe(String(basic - 100));
      refused(below.evaluation, "p1", "CWB.basic", SCHEDULE[province]!);
      refused(below.evaluation, "p1", "T1.45300", SCHEDULE[province]!);
      expect(blockers(below.evaluation, below.input, "p1").join(" ")).toContain(SCHEDULE[province]);
      // No advance payments: line 41500 is 0 all the same.
      expect(below.evaluation.line("p1", "T1.41500").status).toBe("complete");
      expect(below.evaluation.line("p1", "T1.41500").value?.toString()).toBe("0");

      const above = single(province, basic + 100);
      for (const line of ["CWB.basic", "CWB.disability", "T1.45300", "T1.41500"]) {
        expect(above.evaluation.line("p1", line).status, line).toBe("complete");
        expect(above.evaluation.line("p1", line).value?.toString(), line).toBe("0");
      }
      expect(blockers(above.evaluation, above.input, "p1")).toEqual([]);
    });

    it(`${province}: refuses a disability supplement just below ${disability}, and is 0 just above`, () => {
      const below = single(province, disability - 100, { hasDisability: true });
      refused(below.evaluation, "p1", "CWB.disability", SCHEDULE[province]!);
      // Above the basic benefit's income: only the supplement is refused.
      expect(below.evaluation.line("p1", "CWB.basic").value?.toString()).toBe("0");
      expect(blockers(below.evaluation, below.input, "p1").join(" ")).toContain(SCHEDULE[province]);

      const above = single(province, disability + 100, { hasDisability: true });
      expect(above.evaluation.line("p1", "CWB.disability")).toMatchObject({ status: "complete" });
      expect(above.evaluation.line("p1", "T1.45300").value?.toString()).toBe("0");
      expect(blockers(above.evaluation, above.input, "p1")).toEqual([]);
    });

    it(`${province}: refuses advance payments of the benefit (RC210) at any income`, () => {
      const { input } = single(province, disability + 10000);
      input.slips.push({ id: "s9", person: "p1", type: "RC210", issuer: "Canada Revenue Agency", boxes: { 10: "100" } });
      const evaluation = new Evaluation(rules, input);
      refused(evaluation, "p1", "T1.41500", SCHEDULE[province]!);
      expect(evaluation.line("p1", "CWB.basic").value?.toString()).toBe("0");
    });
  }

  it("works out the federal benefit elsewhere, with the 2026 amounts", () => {
    // Ontario, $20,000 of wages: 27% of 17,000, up to $1,665 (single); the income is under $27,392.
    const { evaluation } = single("ON", 20000);
    expect(evaluation.line("p1", "CWB.basic").value?.toString()).toBe("1665");
    expect(evaluation.line("p1", "CWB.unpublished").value?.toString()).toBe("0");
  });
});

describe("the personal support workers tax credit (line 46910, 2026)", () => {
  it("refuses a T4 with code 96 until the 2026 T1 is out, and the return doesn't print", () => {
    const input = structuredClone(golden("single-employee-on"));
    const t4 = input.slips.find((slip) => slip.type === "T4")!;
    t4.boxes = { ...t4.boxes, 14: "42000.00", 96: "42000.00" };
    const evaluation = new Evaluation(rules, input);
    refused(evaluation, "p1", "T1.46910", "The personal support workers tax credit (line 46910) isn't handled by this app yet");
    expect(evaluation.line("p1", "T1.48400").status).toBe("missing");
    expect(blockers(evaluation, input, "p1").join(" ")).toContain("line 46910");
  });

  it("is 0 without code 96", () => {
    expect(new Evaluation(rules, golden("single-employee-on")).line("p1", "T1.46910")).toMatchObject({ status: "complete" });
  });
});

describe("Prince Edward Island for 2026", () => {
  it("works out the return without the repealed amount for young children, and names the 2026 PE428 as not out", () => {
    const input = golden("pe-single-parent-preschooler");
    const evaluation = new Evaluation(rules, input);
    expect(rules.lines.has("PE428.18")).toBe(false);
    expect(rules.lines.has("PE428.58229")).toBe(false);
    expect(rules.params.has("peYoungChildAmount")).toBe(false);
    expect(evaluation.line("p1", "T1.42800").status).toBe("complete");
    // The 2025 PE428 has five bracket columns and 2026 six: it isn't printed, and Finish names it as not out yet.
    expect(rules.forms.has("PE428")).toBe(false);
    const notOut = formsNotOut(rules, evaluation, "p1").flatMap((group) => group.forms);
    expect(notOut.some((title) => title.includes("PE428"))).toBe(true);
  });

  it("taxes income over $200,000 at 20%", () => {
    const brackets = rules.params.get("peTaxBrackets")!.value as { upTo?: { toString(): string }; rate: { toString(): string } }[];
    expect(brackets).toHaveLength(6);
    expect(brackets.at(-1)!.rate.toString()).toBe("0.2");
    expect(brackets.at(-2)!.upTo!.toString()).toBe("200000");
  });
});

describe("the Bank of Canada's 2026 exchange rate", () => {
  it("isn't inherited from 2025", () => {
    expect(rulesFor("ca", 2025)!.params.get("bocCadPerUsd")).toBeDefined();
    expect(rules.params.has("bocCadPerUsd")).toBe(false);
  });
});
