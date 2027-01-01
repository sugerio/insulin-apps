import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formsNotOut, notesOf, printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { isOpen, openYears, rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Canada's 2026 rules (rules/ca/2026/, extending 2025): compiled and open, the Canada workers benefit refused where
// a province's 2026 amounts aren't published, the personal support workers credit refused, and Prince Edward Island's
// return worked out with no 2026 PE428 to print it on. The golden cases (test/golden/ca-2026/) check the figures.

const rules = rulesFor("ca", 2026)!;
const GUARD = resolve(import.meta.dirname, "ca-2026-cwb-guard");
const golden = (name: string) => goldenInput(`ca-2026/${name}`);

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
  it("are compiled for 2026, and offered beside 2025, as the United States' 2026 is", () => {
    expect(rules.year).toBe(2026);
    expect(rules.country).toBe("ca");
    expect(isOpen("ca", 2026)).toBe(true);
    expect(openYears("ca")).toEqual([2025, 2026]);
    expect(isOpen("ca", 2025)).toBe(true);
    expect(isOpen("us", 2026)).toBe(true);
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

  /**
   * A single employee with every question answered (single-employee-qc's answers), in `province`, earning `wages`. In
   * Nunavut, over $60,000, that includes not being a single parent at any time in the year (NU479, SUG-11376). In Quebec,
   * that includes the work premium's questions (no designated child, not a student, the status condition met; SUG-11606),
   * which a child's rate or the adapted premium reaches at these incomes.
   */
  const single = (province: string, wages: number, answers: Record<string, string | boolean> = {}) => {
    const input = structuredClone(golden("single-employee-qc"));
    input.people[0]!.province = province;
    const quebec: Record<string, string | boolean> = province === "QC" ? { qcWorkPremiumChild: false, qcWorkPremiumStudent: "no", qcWorkPremiumStatus: "yes" } : {};
    input.answers.p1 = { ...input.answers.p1, ...(province === "NU" ? { nuSingleParent: false } : {}), ...quebec, ...answers };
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

    it(`${province}: refuses advance payments of the disability supplement (RC210 box 11), and a spouse's that this return reports`, () => {
      // Above every income of the guard, so only the advance payments can refuse line 41500.
      const own = single(province, 100000).input;
      own.slips.push({ id: "s9", person: "p1", type: "RC210", issuer: "Canada Revenue Agency", boxes: { 11: "100" } });
      const alone = new Evaluation(rules, own);
      expect(alone.line("p1", "CWB.basic")).toMatchObject({ status: "complete" });
      refused(alone, "p1", "T1.41500", SCHEDULE[province]!);

      // The spouse earns nothing, so this return claims the couple's basic benefit and reports the spouse's box 10.
      const spouses = family(province, 100000, { spouse: true }).input;
      spouses.slips.push({ id: "s9", person: "p2", type: "RC210", issuer: "Canada Revenue Agency", boxes: { 10: "100" } });
      const evaluation = new Evaluation(rules, spouses);
      expect(evaluation.line("p1", "CWB.reportsAdvance").value?.toString()).toBe("1");
      expect(evaluation.line("p1", "CWB.basic")).toMatchObject({ status: "complete" });
      refused(evaluation, "p1", "T1.41500", SCHEDULE[province]!);
    });
  }

  /**
   * `single`, with a spouse who earns nothing (so the adjusted family net income is still the wages) and a child as
   * asked: the family types of the province's schedule.
   */
  const family = (province: string, wages: number, { spouse = false, dependant = false, answers = {} }: { spouse?: boolean; dependant?: boolean; answers?: Record<string, string | boolean> } = {}) => {
    const { input } = single(province, wages, answers);
    if (dependant) input.family.dependants = [{ id: "d1", name: "Robin Example", birthDate: "2018-04-01" }];
    if (spouse) {
      input.family.maritalStatus = "married";
      input.people.push({ ...input.people[0]!, id: "p2", name: "Sam Example", role: "spouse", birthDate: "1993-05-05" });
      input.answers.p2 = { ...input.answers.p1, hasDisability: false };
    }
    return { input, evaluation: new Evaluation(rules, input) };
  };

  // The guard's incomes for each family type (figures §3.2), written out so that a wrong param or a wrong choice fails:
  // [province, spouse, dependant, basic, with the disability tax credit]. Alberta and Nunavut have one couple type.
  const FAMILIES: [string, boolean, boolean, number, number][] = [
    ["QC", false, true, 28000, 32000],
    ["QC", true, false, 57000, 67000],
    ["QC", true, true, 46000, 55000],
    ["AB", false, true, 56000, 62000],
    ["AB", true, false, 56000, 68000],
    ["AB", true, true, 56000, 68000],
    ["NU", false, true, 75000, 83000],
    ["NU", true, false, 75000, 92000],
    ["NU", true, true, 75000, 92000],
  ];
  for (const [province, spouse, dependant, basic, disability] of FAMILIES) {
    const type = `${spouse ? "a couple" : "a single parent"}${spouse && dependant ? " with a dependant" : ""}`;
    it(`${province}, ${type}: refuses just below ${basic} and ${disability} (the disability supplement), and is 0 just above`, () => {
      const below = family(province, basic - 100, { spouse, dependant });
      expect(below.evaluation.line("p1", "CWB.familyIncome").value?.toString()).toBe(String(basic - 100));
      refused(below.evaluation, "p1", "CWB.basic", SCHEDULE[province]!);
      const above = family(province, basic + 100, { spouse, dependant });
      expect(above.evaluation.line("p1", "CWB.basic")).toMatchObject({ status: "complete" });
      expect(above.evaluation.line("p1", "CWB.basic").value?.toString()).toBe("0");

      const disabledBelow = family(province, disability - 100, { spouse, dependant, answers: { hasDisability: true } });
      refused(disabledBelow.evaluation, "p1", "CWB.disability", SCHEDULE[province]!);
      const disabledAbove = family(province, disability + 100, { spouse, dependant, answers: { hasDisability: true } });
      expect(disabledAbove.evaluation.line("p1", "CWB.disability")).toMatchObject({ status: "complete" });
      expect(disabledAbove.evaluation.line("p1", "CWB.disability").value?.toString()).toBe("0");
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

describe("the 2026 texts a person reads", () => {
  // Texts inherited from 2025 that name a 2025 figure or date, which `{year}` can't move: each says 2026's.
  it("name 2026's figures and dates, not 2025's", () => {
    const help = (id: string) => rules.questions.get(id)!.help ?? "";
    expect(help("hasForeignIncome")).not.toContain("1.3978");
    expect(help("hasForeignIncome")).toContain("the Bank of Canada's 2026 average");
    expect(help("rrspDeduction")).toContain("from March 3, 2026 to March 1, 2027");
    expect(rules.questions.get("rrspDeduction")!.ask).toBe("RRSP contributions to deduct for 2026");
    expect(help("hasInfirmDependant")).toContain(`$${Number(rules.params.get("caregiverBase")!.value).toLocaleString("en-US")}`);
    expect(rules.hints.get("medicalOnOneReturn")!.text).toContain(`$${Number(rules.params.get("medicalThresholdMax")!.value).toLocaleString("en-US")}`);
    expect(rules.params.get("topUpThreshold")!.label).toContain("14%");
    // Saskatchewan's home renovation credit took the expenses incurred from October 1, 2024 to December 31, 2025 on the
    // 2025 return only; a later return takes those incurred in its year.
    expect(help("homeRenovationExpenses")).not.toMatch(/2024|2025/);
    expect(help("homeRenovationExpenses")).toContain("incurred in 2026");
  });

  it("ask about children with a disability or an infirmity by the birth years of the year's child care limits", () => {
    // Form T778's bands come from the dependants' ages at the end of the year (family.childrenUnder7, childrenUnder17):
    // a child born in 2019 is 7 at the end of 2026, so isn't counted as under 7.
    const ask = (id: string) => rules.questions.get(id)!.ask;
    expect(ask("childCareDisabledUnder7")).toContain(`born in ${2026 - 6} or later`);
    expect(ask("childCareDisabled7to16")).toContain(`born from ${2026 - 16} to ${2026 - 7}`);
    expect(ask("childCareDisabledOlder")).toContain(`born in ${2026 - 17} or earlier`);
    expect(ask("childCareInfirmOlder")).toContain(`born in ${2026 - 17} or earlier`);
  });
});

describe("a business with a permanent establishment outside the province or territory, inherited from 2025 (SUG-8384)", () => {
  // rules/ca/2026/questions.yaml overrides only the questions whose words change: this one comes through `extends`.
  // test/engine/ca-establishment.test.ts has every case for both years.
  const ASK = "A place of business outside your province or territory, or outside Canada";
  const MESSAGE = "A business with a permanent establishment outside the province or territory where you lived at the end of 2026 (or when you left Canada), or outside Canada, isn't handled by this app yet.";
  const withAnswer = (outside: boolean | null) => {
    const input = structuredClone(golden("shop-owner-bc"));
    if (outside === null) delete input.answers.p1!.businessOutsideProvince;
    else input.answers.p1!.businessOutsideProvince = outside;
    return input;
  };

  it("is asked on a 2026 return with self-employment, with no default, and says 2026 throughout its help", () => {
    const question = rules.questions.get("businessOutsideProvince")!;
    expect(question).toMatchObject({ type: "boolean", module: "income", ask: ASK });
    expect(question.default).toBeUndefined();
    expect(question.help).toContain("at any time in 2026");
    expect(question.help).toContain("December 31, 2026");
    expect(question.help).not.toContain("2025");
    const person = new Evaluation(rules, withAnswer(null)).result().people[0]!;
    expect(person.questions).toContain("businessOutsideProvince");
    expect(person.missing).toEqual([{ question: "businessOutsideProvince", ask: ASK }]);
  });

  it("refuses a yes with 2026's words, apart from the 2026 forms not being out yet", () => {
    const input = withAnswer(true);
    const evaluation = new Evaluation(rules, input);
    refused(evaluation, "p1", "T1.15000", MESSAGE);
    expect(blockers(evaluation, input, "p1").join(" ")).toContain(MESSAGE);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toContain("CRA");
    // Unanswered, the return waits on the question, and the forms are still named as not out.
    const unanswered = new Evaluation(rules, withAnswer(null));
    expect(blockers(unanswered, withAnswer(null), "p1")).toContain(`Needed: ${ASK}.`);
    expect(formsNotOut(rules, unanswered, "p1").map((group) => group.agency)).toContain("CRA");
    // Answered No, the return is its golden case's (ca-2026/shop-owner-bc).
    expect(new Evaluation(rules, withAnswer(false)).line("p1", "T1.48500").status).toBe("complete");
  });
});

describe("the logging tax credits, inherited from 2025 (SUG-8384)", () => {
  // rules/ca/2026/questions.yaml overrides only the questions whose words change: this one comes through `extends`.
  // test/engine/ca-logging.test.ts has every case for both years, and qc-2026.test.ts the 2026 TP-1.
  const ASK = "Logging tax to British Columbia or Quebec";
  const MESSAGE = "The logging tax credits aren't handled by this app yet: the federal logging tax credit (Step 5, Part C of your return), for logging tax paid to British Columbia or Quebec, and British Columbia's logging tax credit (line 81 of Form BC428)";
  const withAnswer = (name: string, logging: boolean | null) => {
    const input = structuredClone(golden(name));
    if (logging === null) delete input.answers.p1!.loggingTax;
    else input.answers.p1!.loggingTax = logging;
    return input;
  };

  it("is asked on a 2026 British Columbia and Quebec return with self-employment, with no default, and says 2026 throughout its help", () => {
    const question = rules.questions.get("loggingTax")!;
    expect(question).toMatchObject({ type: "boolean", module: "income", ask: ASK });
    expect(question.default).toBeUndefined();
    expect(question.help).toContain("is payable by you for 2026");
    expect(question.help).toContain("your logging tax return shows no tax for 2026");
    expect(question.help).not.toContain("2025");
    for (const name of ["shop-owner-bc", "self-employed-qc"]) {
      const person = new Evaluation(rules, withAnswer(name, null)).result().people[0]!;
      expect(person.questions, name).toContain("loggingTax");
      expect(person.missing, name).toEqual([{ question: "loggingTax", ask: ASK }]);
    }
    // Not of a resident of Ontario with a business.
    expect(new Evaluation(rules, golden("sales-rep-on")).result().people[0]!.questions).not.toContain("loggingTax");
  });

  it("refuses a yes with British Columbia's words, apart from the 2026 forms not being out yet", () => {
    const input = withAnswer("shop-owner-bc", true);
    const evaluation = new Evaluation(rules, input);
    refused(evaluation, "p1", "T1.15000", MESSAGE);
    expect(blockers(evaluation, input, "p1")).toContain(MESSAGE);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toContain("CRA");
    // Unanswered, the return waits on the question, and the forms are still named as not out.
    const unanswered = new Evaluation(rules, withAnswer("shop-owner-bc", null));
    expect(blockers(unanswered, withAnswer("shop-owner-bc", null), "p1")).toContain(`Needed: ${ASK}.`);
    expect(blockers(unanswered, withAnswer("shop-owner-bc", null), "p1").join(" ")).not.toContain(MESSAGE);
    expect(formsNotOut(rules, unanswered, "p1").map((group) => group.agency)).toContain("CRA");
    // Answered No, the return is its golden case's (ca-2026/shop-owner-bc).
    expect(new Evaluation(rules, withAnswer("shop-owner-bc", false)).line("p1", "T1.48500").status).toBe("complete");
  });

  it("explains BC428 line 80 as refused on a yes, not as line 81 left out", () => {
    const source = rules.lines.get("BC428.80")!.source!;
    expect(source).toContain("a return that answers Yes to the logging tax question is refused (SCOPE.logging)");
    expect(source).not.toContain("isn't handled");
  });
});

describe("a part-year resident's spouse amounts for 2026, each limited to a full-year resident's on its own (ITA 118.91; SUG-11634)", () => {
  // Nadia arrived in Alberta for the last 183 days of 2026, with no income before. Her spouse has an infirmity, and their
  // return isn't prepared here: $8,000 for the year, all of it on her days.
  const input: EngineInput = {
    year: 2026,
    people: [{ id: "p1", name: "Nadia Haddad", role: "self", birthDate: "1988-04-12", province: "AB", residentAllYear: false }],
    family: { maritalStatus: "married", dependants: [] },
    answers: { p1: { daysResident: "183", nonResidentIncome: "0", nonResidentCanadianIncome: "0", spouseNetIncome: "8000", spouseIncomeWhileResident: "8000", spouseInfirm: true } },
    slips: [{ id: "s1", person: "p1", type: "T4", issuer: "Chinook Survey Services", boxes: { 14: "46000", 22: "5000" } }],
  };
  const line = (evaluation: Evaluation, id: string) => evaluation.line("p1", id).value?.toString();

  it("limit line 30425 to nothing where a full-year resident's spouse amount already covers it, though the spouse earned nothing outside the days in Canada", () => {
    const evaluation = new Evaluation(rules, input);
    // Line 30300: $16,452 and $2,740 for 183 days, 9,622.29, less the $8,000, is 1,622.29, under a full-year resident's
    // 11,192, so it stays.
    expect(["S5.3", "SP.prorated", "CAP.30300", "T1.30300"].map((id) => line(evaluation, id))).toEqual(["9622.29", "1622.29", "11192", "1622.29"]);
    // Line 30425 for her days: min($8,773 → 4,398.52, $29,374 → 14,727.24 less $8,000), less 1,622.29, is 2,776.23. A
    // full-year resident's is nothing: $8,773 less their 11,192 of line 30300 (Taxi Lead's decision on SUG-11634: each
    // credit is limited on its own, as the CRA says).
    expect(["SP.careProrated", "CAP.30425", "T1.30425"].map((id) => line(evaluation, id))).toEqual(["2776.23", "0", "0"]);
    // Alberta's spouse amount, $22,769 → 11,415.69 less $8,000, is under a full-year resident's 14,769, so it stays.
    expect(["AB.spouseProrated", "AB428.20"].map((id) => line(evaluation, id))).toEqual(["3415.69", "3415.69"]);
    // Finish says why line 30425 is nothing.
    expect(notesOf(rules, evaluation, "p1", "finish").join("\n")).toContain(
      "could claim (Income Tax Act, s. 118.91), which your spouse's or partner's net world income for all of 2026 reduces. Line 30425, the Canada caregiver amount for your spouse or partner, is nothing: the spouse or common-law partner amount a full-year resident could claim would already cover it",
    );
  });

  it("say only the first sentence where the spouse's net world income for the year, not a spouse amount, takes line 30425", () => {
    // $12,000 on her days, $35,000 for the year: no spouse amount either way. Line 30425 for her days is min(4,398.52,
    // 14,727.24 less $12,000), 2,727.24; a full-year resident's is nothing, as $35,000 is more than $29,374.
    const evaluation = new Evaluation(rules, { ...input, answers: { p1: { ...input.answers.p1, spouseNetIncome: "35000", spouseIncomeWhileResident: "12000" } } });
    expect(["SP.prorated", "CAP.30300", "T1.30300", "SP.careProrated", "CAP.30425", "T1.30425"].map((id) => line(evaluation, id))).toEqual(["0", "0", "0", "2727.24", "0", "0"]);
    const notes = notesOf(rules, evaluation, "p1", "finish").join("\n");
    expect(notes).toContain("could claim (Income Tax Act, s. 118.91), which your spouse's or partner's net world income for all of 2026 reduces");
    expect(notes).not.toContain("Line 30425, the");
  });

  it("leave both lines as worked out for the days in Canada when the spouse has no infirmity", () => {
    const evaluation = new Evaluation(rules, { ...input, answers: { p1: { ...input.answers.p1, spouseInfirm: false } } });
    // $16,452 for 183 days, 8,248.54, less the $8,000; a full-year resident's is 8,452.
    expect(["SP.prorated", "CAP.30300", "T1.30300", "T1.30425"].map((id) => line(evaluation, id))).toEqual(["248.54", "8452", "248.54", "0"]);
    expect(notesOf(rules, evaluation, "p1", "finish").join("\n")).not.toContain("full-year resident");
  });
});
