import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formsNotOut, printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Quebec's 2026 TP-1 (rules/ca/2026/qc.yaml and qc-credits.yaml, extending 2025's): what changes beyond its figures,
// which the golden cases (test/golden/ca-2026/) check to the cent. Taxi Tax Analyst's figures for SUG-4233, section 2.

const rules = rulesFor("ca", 2026)!;
const previous = rulesFor("ca", 2025)!;
const GUARD = resolve(import.meta.dirname, "ca-2026-cwb-guard");
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-2026/${name}.json`), "utf8")) as { input: EngineInput }).input);

/** What keeps a return from printing. */
function blockers(evaluation: Evaluation, input: EngineInput, personId: string): string[] {
  const person = evaluation.result().people.find((each) => each.personId === personId)!;
  return printBlockers({ rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, person).map((each) => each.text);
}

/** The TP-1 isn't worked out, the return says why, and it doesn't print; the federal return still is. */
function refusesTheTp1(input: EngineInput, personId: string, why: string) {
  const evaluation = new Evaluation(rules, input);
  expect(evaluation.line(personId, "TP1.199").status).toBe("missing");
  expect(evaluation.line(personId, "TP1.478").status).toBe("missing");
  expect(evaluation.result().people.find((each) => each.personId === personId)!.unhandled.join(" ")).toContain(why);
  expect(blockers(evaluation, input, personId).join(" ")).toContain(why);
  expect(evaluation.line(personId, "T1.48400").status).toBe("complete");
}

const FARMING = "For 2026 and 2027, Quebec deducts net income from a farming or fishing business";
const HOME = "Quebec's refundable tax credit for the transfer duties on a first home";

describe("Quebec's 2026 TP-1", () => {
  it("has no line 414: the municipal political contribution credit is abolished from 2026 (Taxation Act s. 776)", () => {
    expect(rules.lines.has("TP1.414")).toBe(false);
    expect(rules.questions.has("qcMunicipalPoliticalContributions")).toBe(false);
    expect(rules.params.has("qcPoliticalMax")).toBe(false);
    expect(rules.lines.get("TP1.425")!.text).toBe("line.TP1.415");
    // 2025 keeps it.
    expect(previous.lines.has("TP1.414")).toBe(true);
    expect(previous.questions.has("qcMunicipalPoliticalContributions")).toBe(true);
  });

  it("counts a child under 14 at some time in the year for childcare (born after 2011), where 2025 counted one under 16", () => {
    const input = golden("qc-childcare-under-14");
    // Children born 2020 and 2011: only the first counts in 2026.
    expect(new Evaluation(rules, input).line("p1", "QCC.50").value?.toString()).toBe("12525");
    // The same family a year earlier (born 2019 and 2010): both counted, at 2025's limits.
    const earlier = structuredClone(input);
    earlier.year = 2025;
    for (const dependant of earlier.family.dependants) dependant.birthDate = `${Number(dependant.birthDate.slice(0, 4)) - 1}${dependant.birthDate.slice(4)}`;
    for (const person of earlier.people) person.birthDate = `${Number(person.birthDate.slice(0, 4)) - 1}${person.birthDate.slice(4)}`;
    for (const answers of Object.values(earlier.answers)) for (const id of Object.keys(answers)) if (!previous.questions.has(id)) delete answers[id];
    expect(new Evaluation(previous, earlier).line("p1", "QCC.50").value?.toString()).toBe(String(12275 + 6180));
  });

  it("refuses farming or fishing self-employment, whose net income Quebec deducts from the health services fund's for 2026 and 2027", () => {
    for (const kind of ["farming", "fishing"]) {
      const input = golden("self-employed-qc");
      input.answers.p1 = { ...input.answers.p1, selfEmploymentKind: kind };
      refusesTheTp1(input, "p1", FARMING);
    }
    // A professional's isn't refused (self-employed-qc's own answer).
    const professional = new Evaluation(rules, golden("self-employed-qc"));
    expect(professional.line("p1", "QC.newMeasures")).toMatchObject({ status: "complete" });
    expect(professional.line("p1", "QC.newMeasures").value?.toString()).toBe("0");
  });

  it("refuses a home bought with the federal home buyers' amount, by either spouse: the new transfer duties credit and line 396 aren't handled", () => {
    const single = golden("single-employee-qc");
    single.answers.p1 = { ...single.answers.p1, homeBuyers: "10000" };
    refusesTheTp1(single, "p1", HOME);

    // The spouse claims it: both TP-1s wait, as the credit can be either's.
    const couple = golden("couple-kids-qc");
    couple.answers.p2 = { ...couple.answers.p2, homeBuyers: "10000" };
    refusesTheTp1(couple, "p1", HOME);
    refusesTheTp1(couple, "p2", HOME);

    // Ontario's return reads none of it.
    const ontario = golden("single-employee-on");
    ontario.answers.p1 = { ...ontario.answers.p1, homeBuyers: "10000" };
    const evaluation = new Evaluation(rules, ontario);
    expect(evaluation.line("p1", "T1.48400").status).toBe("complete");
    expect(blockers(evaluation, ontario, "p1").join(" ")).not.toContain(HOME);
  });
});

describe("a business with a permanent establishment outside Quebec on the 2026 TP-1 (SUG-8384 X1)", () => {
  // Inherited from 2025's QC.scope and SCOPE.establishment: test/engine/ca-establishment.test.ts has every case.
  const ASK = "A place of business outside your province or territory, or outside Canada";
  const MESSAGE = "A business with a permanent establishment outside the province or territory where you lived at the end of 2026 (or when you left Canada), or outside Canada, isn't handled by this app yet.";
  const withAnswer = (outside: boolean | null) => {
    const input = golden("self-employed-qc");
    if (outside === null) delete input.answers.p1!.businessOutsideProvince;
    else input.answers.p1!.businessOutsideProvince = outside;
    return input;
  };

  it("refuses a yes on the federal return and the TP-1, with 2026's words, apart from the forms not being out yet", () => {
    const input = withAnswer(true);
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "T1.15000").value).toBeNull();
    expect(evaluation.line("p1", "TP1.199").value).toBeNull();
    expect(evaluation.line("p1", "TP1.478").value).toBeNull();
    expect(blockers(evaluation, input, "p1").join(" ")).toContain(MESSAGE);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
  });

  it("leaves a return with it unanswered waiting on it, and the forms still named as not out", () => {
    const input = withAnswer(null);
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "TP1.199").status).toBe("missing");
    expect(blockers(evaluation, input, "p1")).toContain(`Needed: ${ASK}.`);
    expect(blockers(evaluation, input, "p1").join(" ")).not.toContain(MESSAGE);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
    // Answered No, the TP-1 is worked out, as its golden case expects.
    expect(new Evaluation(rules, withAnswer(false)).line("p1", "TP1.479").status).toBe("complete");
  });
});

describe("the logging tax credits on the 2026 TP-1 (SUG-8384 L2)", () => {
  // Inherited from 2025's QC.scope and SCOPE.logging: test/engine/ca-logging.test.ts has every case.
  const ASK = "Logging tax to British Columbia or Quebec";
  const MESSAGE = "The logging tax credits aren't handled by this app yet: the federal logging tax credit (Step 5, Part C of your return), for logging tax paid to Quebec or British Columbia, and Quebec's deduction for logging tax (line 17 of Schedule E of the TP-1, carried to line 432)";
  const withAnswer = (logging: boolean | null) => {
    const input = golden("self-employed-qc");
    if (logging === null) delete input.answers.p1!.loggingTax;
    else input.answers.p1!.loggingTax = logging;
    return input;
  };

  it("is asked on a 2026 Quebec return with self-employment, with no default, and says 2026 throughout its help", () => {
    const question = rules.questions.get("loggingTax")!;
    expect(question.default).toBeUndefined();
    expect(question.help).not.toContain("2025");
    expect(question.help).toContain("is payable by you for 2026");
    const person = new Evaluation(rules, withAnswer(null)).result().people[0]!;
    expect(person.questions).toContain("loggingTax");
    expect(person.missing).toEqual([{ question: "loggingTax", ask: ASK }]);
  });

  it("refuses a yes on the federal return and the TP-1, with Quebec's words, apart from the forms not being out yet", () => {
    const input = withAnswer(true);
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "T1.15000").value).toBeNull();
    expect(evaluation.line("p1", "TP1.199").value).toBeNull();
    expect(evaluation.line("p1", "TP1.478").value).toBeNull();
    expect(evaluation.result().people[0]!.unhandled).toEqual([MESSAGE]);
    expect(blockers(evaluation, input, "p1")).toContain(MESSAGE);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
  });

  it("leaves a return with it unanswered waiting on it, and the forms still named as not out", () => {
    const input = withAnswer(null);
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "TP1.199").status).toBe("missing");
    expect(blockers(evaluation, input, "p1")).toContain(`Needed: ${ASK}.`);
    expect(blockers(evaluation, input, "p1").join(" ")).not.toContain(MESSAGE);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
    // Answered No, the TP-1 is worked out, as its golden case expects.
    expect(new Evaluation(rules, withAnswer(false)).line("p1", "TP1.479").status).toBe("complete");
  });

  it("is still refused with farming or fishing, which QC.newMeasures refuses too", () => {
    for (const kind of ["farming", "fishing"]) {
      const input = withAnswer(true);
      input.answers.p1!.selfEmploymentKind = kind;
      const unhandled = new Evaluation(rules, input).result().people[0]!.unhandled;
      expect(unhandled, kind).toEqual(expect.arrayContaining([MESSAGE, expect.stringContaining(FARMING)]));
    }
  });
});

describe("the TP-1 of the three Quebec scenarios the 2026 CWB guard refuses", () => {
  // Their federal return waits for the 2026 Schedule 5005-S6 (ca-2026.test.ts); their TP-1 is worked out all the same,
  // to the cent (SUG-4233's golden cases).
  for (const file of readdirSync(GUARD).filter((name) => name.endsWith(".json"))) {
    const scenario = JSON.parse(readFileSync(join(GUARD, file), "utf8")) as { input: EngineInput; expected?: Record<string, Record<string, string>> };
    if (!scenario.expected) continue;
    it(file, () => {
      const evaluation = new Evaluation(rules, scenario.input);
      for (const [personId, lines] of Object.entries(scenario.expected!)) {
        expect(Object.fromEntries(Object.keys(lines).map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null]))).toEqual(lines);
        for (const id of Object.keys(lines)) expect(evaluation.line(personId, id).status, id).toBe("complete");
      }
    });
  }
});
