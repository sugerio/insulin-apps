import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The class 1 buildings the Canadian return can't depreciate (questions.yaml businessBuildingSeparateClass,
// businessManufacturingBuilding, rentalBuildingSeparateClass, rentalManufacturingBuilding and rentalPurposeBuilt;
// federal.yaml T2125.9936 and T776.9936), on the 2025 and 2026 returns: a building in a separate class elected under
// Income Tax Regulations 1101(5b.1), an eligible manufacturing building bought or built in the year (Bill C-31,
// S.C. 2026, c. 33, in force November 4, 2025), and on Form T776 a new purpose-built residential rental (Bill C-15,
// S.C. 2026, c. 3). Each is a yes/no asked under class 1 only, and a yes refuses the capital cost allowance; a no keeps
// 4%. Taxi Tax Analyst's figures for SUG-5848: SUG-5847 (`figures`, section 1 for the questions and the messages,
// section 2 and the appendix for cases (b) to (f)) and SUG-10105 (cases (a) and (d) for 2026, golden cases in
// test/golden/ca-2026/). The refused cases are in ./ca-buildings/, as SUG-5847 gives them; the golden runner asserts
// complete lines only. People and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];

const SEPARATE_ASK = "The building is in a separate class you chose for it";
const MANUFACTURING_ASK = (year: Year) => `A building for manufacturing or processing, bought or built in ${year}`;
const PURPOSE_BUILT_ASK = "A new purpose-built rental building";
const HELP = {
  businessBuildingSeparateClass: (year: Year) =>
    `Answer yes if, in the return for the year you bought the building, you chose with a letter to put it in a class of its own (Income Tax Regulations 1101(5b.1)). That class gets an extra 6% for a year at the end of which at least 90% of the floor space is used to manufacture or process goods in Canada for sale or lease; otherwise an extra 2% for a year at the end of which at least 90% is used for non-residential purposes in Canada; or, for a manufacturing building bought after November 3, 2025, up to 100% in the first year at the end of which it meets that 90% manufacturing test. If you bought the building in ${year}, answer yes too if you want to make that choice on this return. Without that choice, the 4% rate applies.`,
  rentalBuildingSeparateClass: (year: Year) =>
    `Answer yes if, in the return for the year you bought it, you chose with a letter to put a non-residential building you rent out, such as a store, an office or a plant, in a class of its own (Income Tax Regulations 1101(5b.1)). That class gets an extra 6% for a year at the end of which your tenant uses at least 90% of the floor space to manufacture or process goods in Canada for sale or lease; otherwise an extra 2% for a year at the end of which at least 90% is used for non-residential purposes in Canada; or, for a manufacturing building bought after November 3, 2025, up to 100% in the first year at the end of which it meets that 90% manufacturing test. If you bought the building in ${year}, answer yes too if you want to make that choice on this return. Answer no if the only separate class is the one every rental building that cost $50,000 or more is in (1101(1ac)): that class alone doesn't change the 4%.`,
  businessManufacturingBuilding: (year: Year) =>
    `Answer yes if, in ${year} and after November 3, 2025, you bought or built a building in Canada, or an addition or alteration to one, even if it isn't in use yet, and at least 90% of the floor space is, or is expected to be, used to manufacture or process goods in Canada for sale or lease (Income Tax Regulations 1104(2)). For an addition or alteration, count the floor space of the whole building with it. A building that was being built on November 4, 2025 can count, including what it cost before that day and hasn't been deducted, unless you choose otherwise. Farming, fishing, logging, construction, extracting minerals, oil or gas, and producing electricity or steam for sale aren't manufacturing or processing (1104(9) gives the full list).`,
  rentalManufacturingBuilding: (year: Year) =>
    `Answer yes if, in ${year} and after November 3, 2025, you bought or built a building in Canada, or an addition or alteration to one, even if it isn't in use yet, and at least 90% of the floor space is, or is expected to be, used by your tenant to manufacture or process goods in Canada for sale or lease (Income Tax Regulations 1104(2)). For an addition or alteration, count the floor space of the whole building with it. A building that was being built on November 4, 2025 can count, including what it cost before that day and hasn't been deducted, unless you choose otherwise. Farming, fishing, logging, construction, extracting minerals, oil or gas, and producing electricity or steam for sale aren't manufacturing or processing (1104(9) gives the full list).`,
  rentalPurposeBuilt: () =>
    "Answer yes if the building, or the part you rent out, is in Canada and has 4 or more homes for rent with their own kitchen, bathroom and living area (or 10 or more homes for rent), not for travellers or vacationers, almost all rented or offered for rent for 28 days or more at a time; its construction, or the substantial renovation that turned a commercial building into one, began after April 15, 2024 and before 2031; and it is ready for use before 2036 (Income Tax Regulations 1104(2)). Such a building has a class of its own automatically, with an extra 6% for each year it qualifies from start to end (1101(1ac.1), 1100(1)(a.4)).",
} as const;
type Question = keyof typeof HELP;
const BUSINESS = ["businessBuildingSeparateClass", "businessManufacturingBuilding"] as const;
const RENTAL = ["rentalBuildingSeparateClass", "rentalManufacturingBuilding", "rentalPurposeBuilt"] as const;
const ASK: Record<Question, (year: Year) => string> = {
  businessBuildingSeparateClass: () => SEPARATE_ASK,
  businessManufacturingBuilding: MANUFACTURING_ASK,
  rentalBuildingSeparateClass: () => SEPARATE_ASK,
  rentalManufacturingBuilding: MANUFACTURING_ASK,
  rentalPurposeBuilt: () => PURPOSE_BUILT_ASK,
};

const R1 =
  "A building in a class of its own under Income Tax Regulations 1101(5b.1) isn't handled by this app yet: its extra 6% or 2% allowance, the first-year deduction for a manufacturing building and the recapture when its use changes aren't worked out";
const R1_RENTAL =
  "A rental building in a class of its own under Income Tax Regulations 1101(5b.1) isn't handled by this app yet: its extra 6% or 2% allowance, the first-year deduction for a manufacturing building and the recapture when its use changes aren't worked out";
const R2 = (year: Year) =>
  `A manufacturing or processing building bought or built in ${year} isn't handled by this app yet: any choice of a separate class for it must be made on this return (Income Tax Regulations 1101(5b.1)), and its first-year deduction of up to 100% (1100(1)(a.1)(i)) isn't worked out`;
const R3 = "A new purpose-built rental building isn't handled by this app yet: its class of its own (Income Tax Regulations 1101(1ac.1)) and its extra 6% allowance (1100(1)(a.4)) aren't worked out";
const SEVERAL_BUSINESS = "Capital cost allowance for more than one class of business property isn't handled by this app yet";
const MESSAGES = (year: Year) => [R1, R1_RENTAL, R2(year), R3];

/** What a refused capital cost allowance leaves: the allowance and what is worked out from it, not worked out. */
const BUSINESS_RESULTS = ["T2125.9936", "SE.own", "T1.15000", "T1.26000", "T1.48500"];
const RENTAL_RESULTS = ["T776.9936", "T1.12600", "T1.15000", "T1.26000", "T1.48500"];
/** The lines a refused class leaves at 0, as for more than one class. */
const BUSINESS_ZERO = ["T2125.8230", "T2125A.22"];
const RENTAL_ZERO = ["T776.9947", "T776A.24"];

type Case = { about: string; input: EngineInput; refused: { p1: Record<string, string> } };
const CASES = {
  b: "building-new-workshop-refused-on",
  c: "building-separate-class-rental-refused-ab",
  e: "building-after-first-year-refused-on",
  e2: "building-bought-for-processor-refused-ns",
  f: "building-purpose-built-rental-refused-mb",
} as const;
const refusedCase = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `ca-buildings/${name}.json`), "utf8")) as Case;
/** A refused case on a year's return: the same answers, as the questions and the refusals are shared by both years. */
const caseIn = (year: Year, name: string) => {
  const input = structuredClone(refusedCase(name).input);
  input.year = year;
  return input;
};
const golden = (year: Year, name: string) => goldenInput(`ca-${year}/${name}`);

/** Sets answers (null removes one). */
function answer(input: EngineInput, personId: string, answers: Record<string, string | boolean | null>): EngineInput {
  const own = (input.answers[personId] ??= {});
  for (const [id, value] of Object.entries(answers)) {
    if (value === null) delete own[id];
    else own[id] = value;
  }
  return input;
}
const allNo = (questions: readonly Question[]) => Object.fromEntries(questions.map((id) => [id, "no"]));

const personOf = (evaluation: Evaluation, personId = "p1") => evaluation.result().people.find((each) => each.personId === personId)!;
const blockersOf = (year: Year, input: EngineInput, evaluation: Evaluation, personId = "p1") =>
  printBlockers({ rules: rulesFor("ca", year)!, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, personOf(evaluation, personId)).map(
    (each) => each.text,
  );
/** What a return shows and prints: its lines and their status, and its messages. */
const shown = (evaluation: Evaluation, personId = "p1") => {
  const person = personOf(evaluation, personId);
  return { lines: person.lines, unhandled: person.unhandled, missing: person.missing, estimates: person.estimates };
};

/** Refused on `line` with `message`, said once and nothing else; the results not worked out; printing blocked. */
function refused(year: Year, input: EngineInput, line: "T2125.9936" | "T776.9936", message: string) {
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const person = personOf(evaluation);
  expect(person.unhandled).toEqual([message]);
  expect(person.missing).toEqual([]);
  expect(evaluation.line("p1", line)).toMatchObject({ value: null, status: "missing" });
  expect(evaluation.explain("p1", `line.${line}`).notes).toEqual([message]);
  const business = line === "T2125.9936";
  for (const id of business ? BUSINESS_RESULTS : RENTAL_RESULTS) expect(evaluation.line("p1", id).value, id).toBeNull();
  for (const id of business ? BUSINESS_ZERO : RENTAL_ZERO) expect(evaluation.line("p1", id).value?.toString(), id).toBe("0");
  expect(blockersOf(year, input, evaluation)).toContain(message);
  return evaluation;
}

describe("the five questions", () => {
  for (const year of YEARS) {
    it(`${year}: are yes/no choices under class 1, defaulting to no, with SUG-5847's words and the year's`, () => {
      const rules = rulesFor("ca", year)!;
      for (const id of [...BUSINESS, ...RENTAL]) {
        const question = rules.questions.get(id)!;
        const business = id.startsWith("business");
        expect(question, id).toMatchObject({
          type: "choice",
          module: "income",
          parent: business ? "hasSelfEmployment" : "hasRentalIncome",
          askedWhen: { question: business ? "businessCcaClass" : "rentalCcaClass", options: ["class1"] },
          options: ["no", "yes"],
          optionLabels: { no: "No", yes: "Yes" },
          default: "no",
          ask: ASK[id](year),
          help: HELP[id](year),
        });
      }
      // 2026 inherits them through `extends: 2025`, and says 2026 where the year is the return's.
      if (year === 2026) {
        expect(rules.questions.get("businessManufacturingBuilding")!.help).toContain("in 2026 and after November 3, 2025");
        expect(rules.questions.get("businessBuildingSeparateClass")!.help).toContain("If you bought the building in 2026");
      }
    });

    it(`${year}: are asked under class 1 only, for a business and for a rental`, () => {
      const rules = rulesFor("ca", year)!;
      // Answered no, each is read; a yes refuses before the ones after it are read (the page asks them all).
      const business = new Evaluation(rules, answer(caseIn(year, CASES.e), "p1", allNo(BUSINESS)));
      expect(personOf(business).questions).toEqual(expect.arrayContaining([...BUSINESS]));
      for (const id of RENTAL) expect(personOf(business).questions, id).not.toContain(id);
      const rental = new Evaluation(rules, answer(caseIn(year, CASES.c), "p1", allNo(RENTAL)));
      expect(personOf(rental).questions).toEqual(expect.arrayContaining([...RENTAL]));
      for (const id of BUSINESS) expect(personOf(rental).questions, id).not.toContain(id);
      for (const other of ["none", "class8", "class10", "class10_1", "class50", "several"]) {
        const input = answer(caseIn(year, CASES.e), "p1", { businessCcaClass: other });
        for (const id of BUSINESS) expect(personOf(new Evaluation(rules, input)).questions, `${other} ${id}`).not.toContain(id);
      }
      for (const other of ["none", "class3", "class8", "several"]) {
        const input = answer(caseIn(year, CASES.c), "p1", { rentalCcaClass: other });
        for (const id of RENTAL) expect(personOf(new Evaluation(rules, input)).questions, `${other} ${id}`).not.toContain(id);
      }
    });

    it(`${year}: unanswered, each is assumed no: the allowance is an estimate, at 4%, until answered`, () => {
      const rules = rulesFor("ca", year)!;
      for (const [name, questions, line] of [
        [CASES.e, BUSINESS, "T2125.9936"],
        [CASES.c, RENTAL, "T776.9936"],
      ] as const) {
        const input = answer(caseIn(year, name), "p1", Object.fromEntries(questions.map((id) => [id, null])));
        const evaluation = new Evaluation(rules, input);
        expect(personOf(evaluation).estimates.map((each) => each.question), name).toEqual(expect.arrayContaining([...questions]));
        expect(personOf(evaluation).unhandled, name).toEqual([]);
        expect(evaluation.line("p1", line).status, name).toBe("estimate");
        const no = new Evaluation(rules, answer(caseIn(year, name), "p1", allNo(questions)));
        expect(no.line("p1", line).status, name).toBe("complete");
        expect(no.line("p1", line.replace(".9936", "A.20")).value?.toString(), name).toBe("0.04");
        expect(evaluation.line("p1", line).value, name).not.toBeNull();
        expect(evaluation.line("p1", line).value!.toString(), name).toBe(no.line("p1", line).value!.toString());
      }
    });
  }
});

describe("a yes is refused (SUG-5847 cases (b) to (f))", () => {
  for (const year of YEARS) {
    it(`${year}: (b) a manufacturing building bought in the year, on Form T2125: R2`, () => {
      refused(year, caseIn(year, CASES.b), "T2125.9936", R2(year));
    });

    it(`${year}: (b2) the same, also in a separate class: still R2, which comes first`, () => {
      refused(year, answer(caseIn(year, CASES.b), "p1", { businessBuildingSeparateClass: "yes" }), "T2125.9936", R2(year));
    });

    it(`${year}: (e) a building in a separate class, after its first-year deduction, on Form T2125: R1`, () => {
      refused(year, caseIn(year, CASES.e), "T2125.9936", R1);
    });

    it(`${year}: (c) a rental building in a separate class, leased to a manufacturer, on Form T776: R1 for a rental`, () => {
      refused(year, caseIn(year, CASES.c), "T776.9936", R1_RENTAL);
    });

    it(`${year}: (e2) a manufacturing building bought in the year and leased to a processor, on Form T776: R2`, () => {
      refused(year, caseIn(year, CASES.e2), "T776.9936", R2(year));
    });

    it(`${year}: (f) a new purpose-built rental, on Form T776: R3`, () => {
      refused(year, caseIn(year, CASES.f), "T776.9936", R3);
    });

    it(`${year}: on Form T776, R2 comes before R1 for a rental, and R1 for a rental before R3`, () => {
      refused(year, answer(caseIn(year, CASES.c), "p1", { rentalManufacturingBuilding: "yes", rentalPurposeBuilt: "yes" }), "T776.9936", R2(year));
      refused(year, answer(caseIn(year, CASES.c), "p1", { rentalPurposeBuilt: "yes" }), "T776.9936", R1_RENTAL);
      refused(year, answer(caseIn(year, CASES.f), "p1", { rentalManufacturingBuilding: "yes" }), "T776.9936", R2(year));
    });

    it(`${year}: each refused case says only its own message, its expected one`, () => {
      for (const name of Object.values(CASES)) {
        const file = refusedCase(name);
        const [[line, message]] = Object.entries(file.refused.p1) as [["T2125.9936" | "T776.9936", string]];
        // The figures give each case's message on its own year's return; R2 names the return's year.
        const words = message === R2(file.input.year as Year) ? R2(year) : message;
        expect(MESSAGES(year), name).toContain(words);
        refused(year, caseIn(year, name), line, words);
      }
    });

    it(`${year}: a recapture the 4% return adds is 0 once a yes refuses the class, as for more than one class`, () => {
      const rules = rulesFor("ca", year)!;
      // Sold for more than the class's balance: column 7 is negative, so at 4% it is income on line 8230 or 9947.
      const business = answer(caseIn(year, CASES.e), "p1", { ...allNo(BUSINESS), businessCcaDispositions: "200000" });
      expect(new Evaluation(rules, business).line("p1", "T2125.8230").value?.toString()).toBe("40000");
      refused(year, answer(structuredClone(business), "p1", { businessBuildingSeparateClass: "yes" }), "T2125.9936", R1);
      refused(year, answer(structuredClone(business), "p1", { businessManufacturingBuilding: "yes" }), "T2125.9936", R2(year));
      const rental = answer(caseIn(year, CASES.c), "p1", { ...allNo(RENTAL), rentalCcaDispositions: "600000" });
      expect(new Evaluation(rules, rental).line("p1", "T776.9947").value?.toString()).toBe("80000");
      refused(year, answer(structuredClone(rental), "p1", { rentalBuildingSeparateClass: "yes" }), "T776.9936", R1_RENTAL);
      refused(year, answer(structuredClone(rental), "p1", { rentalManufacturingBuilding: "yes" }), "T776.9936", R2(year));
      refused(year, answer(structuredClone(rental), "p1", { rentalPurposeBuilt: "yes" }), "T776.9936", R3);
    });

    it(`${year}: whatever the kind of self-employment, Forms T2042 and T2121 included`, () => {
      for (const kind of ["business", "professional", "commission", "farming", "fishing"]) {
        refused(year, answer(caseIn(year, CASES.e), "p1", { selfEmploymentKind: kind }), "T2125.9936", R1);
        refused(year, answer(caseIn(year, CASES.b), "p1", { selfEmploymentKind: kind }), "T2125.9936", R2(year));
      }
    });
  }
});

describe("a no keeps 4% (SUG-5847 cases (a) and (d), SUG-10105 for 2026)", () => {
  for (const year of YEARS) {
    it(`${year}: each refused case answered no is worked out at 4%, with nothing refused or missing`, () => {
      const rules = rulesFor("ca", year)!;
      for (const name of Object.values(CASES)) {
        const input = answer(caseIn(year, name), "p1", allNo([...BUSINESS, ...RENTAL]));
        const evaluation = new Evaluation(rules, input);
        expect(personOf(evaluation).unhandled, name).toEqual([]);
        expect(personOf(evaluation).missing, name).toEqual([]);
        const rental = name === CASES.c || name === CASES.e2 || name === CASES.f;
        expect(evaluation.line("p1", rental ? "T776A.20" : "T2125A.20").value?.toString(), name).toBe("0.04");
        expect(evaluation.line("p1", rental ? "T776.9936" : "T2125.9936").status, name).toBe("complete");
      }
    });

    it(`${year}: a yes saved, then another class chosen: not asked, nothing refused, no line differs`, () => {
      const rules = rulesFor("ca", year)!;
      const business = (yes: boolean) =>
        new Evaluation(rules, answer(caseIn(year, CASES.b), "p1", { businessCcaClass: "class8", ...(yes ? { businessBuildingSeparateClass: "yes" } : allNo(BUSINESS)) }));
      expect(shown(business(true))).toEqual(shown(business(false)));
      expect(personOf(business(true)).unhandled).toEqual([]);
      const rental = (yes: boolean) => new Evaluation(rules, answer(caseIn(year, CASES.f), "p1", { rentalCcaClass: "class8", ...(yes ? {} : allNo(RENTAL)) }));
      expect(shown(rental(true))).toEqual(shown(rental(false)));
      expect(personOf(rental(true)).unhandled).toEqual([]);
    });

    it(`${year}: more than one class is still its own refusal, the new answers apart`, () => {
      const input = answer(caseIn(year, CASES.e), "p1", { businessCcaClass: "several" });
      expect(personOf(new Evaluation(rulesFor("ca", year)!, input)).unhandled).toEqual([SEVERAL_BUSINESS]);
    });
  }

  it("2026: the golden cases (a) and (d) answer every new question no, and are asked them", () => {
    const rules = rulesFor("ca", 2026)!;
    for (const name of ["building-clinic-class1-on", "building-older-workshops-couple-bc"]) {
      const input = golden(2026, name);
      const evaluation = new Evaluation(rules, input);
      for (const person of evaluation.result().people) {
        expect(person.questions, `${name} ${person.personId}`).toEqual(expect.arrayContaining([...BUSINESS]));
        for (const id of BUSINESS) expect(input.answers[person.personId]![id], `${name} ${person.personId} ${id}`).toBe("no");
        expect(person.unhandled, `${name} ${person.personId}`).toEqual([]);
      }
    }
  });

  for (const year of YEARS) {
    it(`${year}: the class 1 rental condo, in the automatic $50,000 class, answers no and keeps 4%`, () => {
      const input = golden(year, "home-some-years-rental-on");
      const evaluation = new Evaluation(rulesFor("ca", year)!, input);
      expect(personOf(evaluation).questions).toEqual(expect.arrayContaining([...RENTAL]));
      for (const id of RENTAL) expect(input.answers.p1![id], id).toBe("no");
      expect(evaluation.line("p1", "T776A.20").value?.toString()).toBe("0.04");
      expect(personOf(evaluation).unhandled).toEqual([]);
    });
  }
});

describe("a couple: each spouse answers for their own building", () => {
  it("2026: p1's yes refuses only p1's allowance; p2's print shop keeps 4%", () => {
    const input = answer(golden(2026, "building-older-workshops-couple-bc"), "p1", { businessBuildingSeparateClass: "yes" });
    const evaluation = new Evaluation(rulesFor("ca", 2026)!, input);
    expect(personOf(evaluation, "p1").unhandled).toEqual([R1]);
    expect(evaluation.line("p1", "T2125.9936").value).toBeNull();
    expect(personOf(evaluation, "p2").unhandled).toEqual([]);
    expect(evaluation.line("p2", "T2125.9936")).toMatchObject({ status: "complete" });
    expect(evaluation.line("p2", "T2125.9936").value?.toString()).toBe("6912");
  });
});
