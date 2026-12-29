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

// The health services fund's refusal, one message for farming, fishing and a T2125 business in one of the six sectors
// (Taxi Tax Analyst's figures for SUG-8322, section 4).
const HSF =
  "For 2026 and 2027, Québec announced that net income from farming, fishing, forestry and logging, sawmills (other than shingle and shake mills) and pulp mills will be left out of the income on which the health services fund contribution is paid (Schedule F). This app doesn't work it out on the Québec return yet";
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

  it("refuses farming or fishing self-employment, whose net income Quebec announced it leaves out of the health services fund's for 2026 and 2027", () => {
    for (const kind of ["farming", "fishing"]) {
      const input = golden("self-employed-qc");
      input.answers.p1 = { ...input.answers.p1, selfEmploymentKind: kind };
      refusesTheTp1(input, "p1", HSF);
    }
    // A professional's isn't refused (self-employed-qc's own answers, No to the sectors question).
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

describe("a 2026 T2125 business in farming, fishing, forestry, a sawmill or a pulp mill (SUG-8324; SUG-8322 figures, sections 2 to 4)", () => {
  const QUESTION = "qcHsfSectorBusiness";
  const ASK = "Is any of this business's income from farming, fishing, forestry or logging, or a sawmill or pulp mill?";
  // The ruling's section 4, word for word (its bold marks dropped: help shows as plain text, its lines as they break).
  const HELP = [
    "Answer Yes if the business does any of these, even as only part of its work:",
    "- grows crops, fruit, vegetables, nursery plants or Christmas trees, makes maple syrup, or raises animals, bees or fish;",
    "- fishes commercially;",
    "- sells timber from a woodlot, standing or cut;",
    "- cuts timber, pulpwood or firewood, on its own land or under contract, or barks, sorts, grades, splits, hews or drives logs;",
    "- grows seedlings for reforestation, or gathers wild berries, mushrooms, moss, cones, bark, boughs, tree seeds or other wild forest products to sell;",
    "- saws logs into lumber, ties or firewood, or makes wood chips from logs, at a sawmill (including a portable or custom sawmill) or a chipper mill;",
    "- makes wood pulp at a pulp mill.",
    "Answer No if the business only does things like these:",
    "- plants trees, thins young stands, clears brush, fights forest fires, cruises timber, or hauls logs without also cutting them;",
    "- makes shingles or shakes, or makes things from lumber it buys (furniture, cabinets, flooring, pallets);",
    "- resells wood it bought, or trucks wood;",
    "- does landscaping, hunting or trapping, or harvests or sprays other farms' crops for a fee.",
    "If both lists describe the business, answer Yes. Count your share of a partnership's business too. On Form T2125, an industry code starting with 111, 112, 113, 1141 or 32211, or the code 321111, means Yes.",
    "For 2026 and 2027, Québec announced that net income from these activities will be left out of the income on which the health services fund contribution is paid (Schedule F).",
  ].join("\n");
  type Answer = "yes" | "no" | null;

  /** Sets answers (null removes one). */
  function answer(input: EngineInput, personId: string, answers: Record<string, string | boolean | null>): EngineInput {
    const own = (input.answers[personId] ??= {});
    for (const [id, value] of Object.entries(answers)) {
      if (value === null) delete own[id];
      else own[id] = value;
    }
    return input;
  }
  /** self-employed-qc's person as a T2125 business of `kind` with its own amounts, the sectors question answered (null: not yet). */
  const business = (sectors: Answer, kind = "business", amounts: [string, string] = ["96000", "16000"]) =>
    answer(golden("self-employed-qc"), "p1", { selfEmploymentKind: kind, selfEmploymentGross: amounts[0], selfEmploymentExpenses: amounts[1], [QUESTION]: sectors });
  const personOf = (evaluation: Evaluation, personId = "p1") => evaluation.result().people.find((each) => each.personId === personId)!;
  /** What a return shows and prints: its lines and their status, and its messages. */
  const shown = (evaluation: Evaluation, personId = "p1") => {
    const person = personOf(evaluation, personId);
    return { lines: person.lines, unhandled: person.unhandled, missing: person.missing, estimates: person.estimates };
  };
  const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).line(personId, "QC.hsfSectorAsked").value?.toString();

  /** Asked, answered Yes: the TP-1 is refused with the one message, and the forms are still named as not out. */
  function refused(input: EngineInput, personId = "p1") {
    refusesTheTp1(input, personId, HSF);
    const evaluation = new Evaluation(rules, input);
    expect(personOf(evaluation, personId).questions).toContain(QUESTION);
    expect(personOf(evaluation, personId).unhandled.filter((each) => each === HSF)).toHaveLength(1);
    expect(formsNotOut(rules, evaluation, personId).map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
  }
  /** No health services fund refusal: the TP-1 is worked out, and only its forms not being out keep it from printing. */
  function notRefused(input: EngineInput, personId = "p1") {
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line(personId, "QC.newMeasures")).toMatchObject({ status: "complete" });
    expect(evaluation.line(personId, "QC.newMeasures").value?.toString()).toBe("0");
    for (const id of ["TP1.199", "TP1.478", "TP1.479"]) expect(evaluation.line(personId, id).status, id).toBe("complete");
    expect(personOf(evaluation, personId).unhandled).not.toContain(HSF);
    expect(blockers(evaluation, input, personId)).not.toContain(HSF);
    expect(formsNotOut(rules, evaluation, personId).map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
  }

  it("is one yes or no in the self-employment card, with no default and the ruling's words, asked where QC.hsfSectorAsked is 1; 2025 has neither", () => {
    expect(rules.questions.get(QUESTION)).toMatchObject({
      type: "choice",
      module: "income",
      parent: "hasSelfEmployment",
      askedWhen: { line: "QC.hsfSectorAsked" },
      options: ["no", "yes"],
      optionLabels: { no: "No", yes: "Yes" },
      ask: ASK,
      help: HELP,
    });
    expect(rules.questions.get(QUESTION)!.default).toBeUndefined();
    expect(previous.questions.has(QUESTION)).toBe(false);
    expect(previous.lines.has("QC.hsfSectorAsked")).toBe(false);
    expect(rules.lines.get("QC.newMeasures")!.source).toContain("BUL258 pp. 9–11 (Tableau 3, notes 18 and 19)");
    expect(rules.lines.get("QC.newMeasures")!.source).not.toContain("BUL258 p. 11");
  });

  it("F3-1, F3-2, F3-3b and F3-4, a business answered Yes, and a Yes on professional or commission income: the TP-1 is refused", () => {
    for (const [facts, kind, amounts] of [
      ["F3-1: sells sawlogs and pulpwood cut from their own woodlot", "business", ["98000", "31000"]],
      ["F3-2: grows spruce seedlings sold to reforestation contractors", "business", ["121000", "49000"]],
      ["F3-3b: plants trees and thins young stands, and also fells and skids timber, on contract", "business", ["87000", "18000"]],
      ["F3-4: runs a custom sawmill that saws customers' logs into lumber", "business", ["143000", "62000"]],
      ["a logger who chose professional income", "professional", ["92000", "9000"]],
      ["a woodlot owner who sells pulpwood on commission", "commission", ["76000", "4000"]],
    ] as const) {
      const input = business("yes", kind, [...amounts]);
      expect(asked(input), facts).toBe("1");
      refused(input);
    }
  });

  it("F3-3 and F3-4c, answered No, and self-employed-qc's professional: no health services fund refusal", () => {
    for (const [facts, amounts] of [
      ["F3-3: plants trees and thins young stands under contract, cutting no timber", ["87000", "18000"]],
      ["F3-4c: a shingle mill", ["113000", "41000"]],
      ["F3-4c: a cabinetmaker working purchased lumber", ["99000", "27000"]],
    ] as const) {
      const input = business("no", "business", [...amounts]);
      expect(asked(input), facts).toBe("1");
      notRefused(input);
    }
    notRefused(golden("self-employed-qc"));
    expect(golden("self-employed-qc").answers.p1![QUESTION]).toBe("no");
  });

  it("refuses a Yes, and farming or fishing, whatever Schedule F line 70 is: under the $18,500 threshold, or with no net business income (no narrowing)", () => {
    for (const [facts, kind, sectors, amounts] of [
      ["a small woodlot, Schedule F line 70 under $18,500", "business", "yes", ["20000", "12000"]],
      ["a woodlot that broke even", "business", "yes", ["30000", "30000"]],
      ["a small farm, with the small woodlot's amounts", "farming", null, ["20000", "12000"]],
      ["a small fishing business, with the small woodlot's amounts", "fishing", null, ["20000", "12000"]],
    ] as const) {
      const input = business(sectors, kind, [...amounts]);
      const evaluation = new Evaluation(rules, input);
      expect(personOf(evaluation).unhandled.filter((each) => each === HSF), facts).toHaveLength(1);
      expect(evaluation.line("p1", "TP1.199").status, facts).toBe("missing");
      expect(blockers(evaluation, input, "p1"), facts).toContain(HSF);
    }
    // Under the threshold indeed: answered No, the small woodlot's Schedule F line 70 is under $18,500, with no
    // contribution. A farm's or a fishing business's own TP-1 is never worked out (refused by its kind), so its line 70
    // can't be shown: the same amounts stand in for it.
    const no = new Evaluation(rules, business("no", "business", ["20000", "12000"]));
    expect(Number(no.line("p1", "QCF.70").value?.toString())).toBeLessThan(18500);
    expect(no.line("p1", "TP1.446").value?.toString()).toBe("0");
  });

  it("farming and fishing are refused without being asked, and a kind not chosen yet waits on the kind, not on this question", () => {
    for (const kind of ["farming", "fishing"]) {
      const input = business(null, kind);
      expect(asked(input), kind).toBe("0");
      refusesTheTp1(input, "p1", HSF);
      const person = personOf(new Evaluation(rules, input));
      expect(person.questions, kind).not.toContain(QUESTION);
      expect(person.missing, kind).toEqual([]);
    }
    const unchosen = answer(business(null), "p1", { selfEmploymentKind: null });
    const person = personOf(new Evaluation(rules, unchosen));
    expect(person.questions).not.toContain(QUESTION);
    expect(person.missing.map((each) => each.question)).toEqual(["selfEmploymentKind"]);
  });

  it("unanswered: the TP-1 isn't worked out, the question is the reason, and the forms are still named as not out", () => {
    const input = business(null);
    const evaluation = new Evaluation(rules, input);
    expect(evaluation.line("p1", "TP1.199").status).toBe("missing");
    expect(evaluation.line("p1", "TP1.479").status).toBe("missing");
    expect(personOf(evaluation).missing).toEqual([{ question: QUESTION, ask: ASK }]);
    expect(personOf(evaluation).unhandled).toEqual([]);
    expect(blockers(evaluation, input, "p1")).toContain(`Needed: ${ASK}`);
    expect(blockers(evaluation, input, "p1")).not.toContain(HSF);
    expect(formsNotOut(rules, evaluation, "p1").map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
    // The federal return doesn't read it.
    expect(evaluation.line("p1", "T1.48400").status).toBe("complete");
  });

  it("isn't asked outside Quebec (shop-owner-bc's business, standing in for a woodlot in British Columbia), nor in 2025, and a Yes stored there changes nothing", () => {
    const outside = golden("shop-owner-bc");
    expect([outside.people[0]!.province, outside.answers.p1!.selfEmploymentKind]).toEqual(["BC", "business"]);
    const plain = new Evaluation(rules, outside);
    expect(personOf(plain).questions).not.toContain(QUESTION);
    expect(asked(outside)).toBe("0");
    const stale = new Evaluation(rules, answer(structuredClone(outside), "p1", { [QUESTION]: "yes" }));
    expect(shown(stale)).toEqual(shown(plain));

    // 2025: no such question, and self-employed-qc's business is worked out as before.
    const earlier = answer(
      structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/ca-2025/self-employed-qc.json"), "utf8")) as { input: EngineInput }).input),
      "p1",
      { selfEmploymentKind: "business" },
    );
    const evaluation = new Evaluation(previous, earlier);
    expect(personOf(evaluation).questions).not.toContain(QUESTION);
    expect(personOf(evaluation).unhandled).toEqual([]);
    expect(evaluation.line("p1", "TP1.479").status).toBe("complete");
  });

  it("asks each spouse about their own business, and never reads one's answer for the other's Schedule F", () => {
    const own = (kind: string, sectors: Answer) => ({
      hasSelfEmployment: true,
      selfEmploymentKind: kind,
      selfEmploymentGross: "45000",
      selfEmploymentExpenses: "2500",
      businessCcaClass: "none",
      businessOutsideProvince: false,
      loggingTax: false,
      [QUESTION]: sectors,
    });
    const couple = (p1: Answer, p2: Answer) => answer(answer(golden("couple-kids-qc"), "p1", own("business", p1)), "p2", own("commission", p2));

    const unanswered = new Evaluation(rules, couple(null, null));
    for (const id of ["p1", "p2"]) expect(personOf(unanswered, id).missing, id).toEqual([{ question: QUESTION, ask: ASK }]);
    // One spouse's Yes is never the other's answer.
    const one = new Evaluation(rules, couple("yes", null));
    expect(personOf(one, "p2").missing).toEqual([{ question: QUESTION, ask: ASK }]);
    expect(personOf(one, "p2").unhandled).toEqual([]);
    notRefused(couple("no", "no"), "p1");
    notRefused(couple("no", "no"), "p2");

    for (const [yes, no] of [
      ["p1", "p2"],
      ["p2", "p1"],
    ] as const) {
      const input = couple(yes === "p1" ? "yes" : "no", yes === "p2" ? "yes" : "no");
      refused(input, yes);
      const evaluation = new Evaluation(rules, input);
      expect(personOf(evaluation, no).unhandled).toEqual([]);
      expect(evaluation.line(no, "QC.newMeasures").value?.toString()).toBe("0");
      // The other's TP-1 waits on the refused spouse's income, as it does today when that spouse farms.
      const farming = new Evaluation(rules, answer(couple("no", "no"), yes, { selfEmploymentKind: "farming" }));
      expect(shown(evaluation, no)).toEqual(shown(farming, no));
      const withSpouse = printBlockers(
        { rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] },
        personOf(evaluation, no),
        { name: "Spouse", result: personOf(evaluation, yes) },
      ).map((blocker) => blocker.text);
      expect(withSpouse).toContain(`Spouse's return: ${HSF}`);
    }
  });

  it("a stale Yes changes nothing: answered No, moved out of Quebec, or no self-employment any more", () => {
    // Answered No after Yes.
    notRefused(business("no"));
    // Moved out of Quebec: not asked, and the same as the return without the answer.
    const moved = (sectors: Answer) => {
      const input = business(sectors);
      input.people[0]!.province = "ON";
      return input;
    };
    const movedYes = new Evaluation(rules, moved("yes"));
    expect(personOf(movedYes).questions).not.toContain(QUESTION);
    expect(personOf(movedYes).unhandled).not.toContain(HSF);
    expect(shown(movedYes)).toEqual(shown(new Evaluation(rules, moved(null))));
    // Self-employment taken off: its parts stay stored, unread.
    const off = (sectors: Answer) => answer(business(sectors), "p1", { hasSelfEmployment: false });
    const offYes = new Evaluation(rules, off("yes"));
    expect(personOf(offYes).questions).not.toContain(QUESTION);
    expect(asked(off("yes"))).toBe("0");
    expect(shown(offYes)).toEqual(shown(new Evaluation(rules, off(null))));
    notRefused(off("yes"));
  });

  it("changing the kind among business, professional and commission keeps the question and its answer; farming or fishing hides it, with that kind's own refusal", () => {
    for (const kind of ["business", "professional", "commission"]) {
      refused(business("yes", kind));
      notRefused(business("no", kind));
    }
    for (const kind of ["farming", "fishing"]) {
      const withYes = business("yes", kind);
      const evaluation = new Evaluation(rules, withYes);
      expect(personOf(evaluation).questions, kind).not.toContain(QUESTION);
      expect(personOf(evaluation).unhandled, kind).toEqual([HSF]);
      expect(shown(evaluation), kind).toEqual(shown(new Evaluation(rules, business("no", kind))));
    }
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
      expect(unhandled, kind).toEqual(expect.arrayContaining([MESSAGE, HSF]));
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
