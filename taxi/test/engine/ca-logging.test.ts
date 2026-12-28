import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formsNotOut, printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The logging tax credits on the 2025 and 2026 Canadian returns of a resident of British Columbia or Quebec
// (federal.yaml SCOPE.logging, qc.yaml QC.scope, questions.yaml loggingTax): the federal logging tax credit (T1 row 133,
// 5005-R row 137), British Columbia's logging tax credit (BC428 line 81) and Quebec's deduction for logging tax
// (Schedule E line 17, carried to TP-1 line 432) aren't worked out. One yes/no question, asked of a resident of British
// Columbia or Quebec on December 31 whose return has self-employment or a property sale, with no default; a yes
// refuses the T1, with the province's words, and for a resident of Quebec the TP-1 too. Taxi Tax Analyst's figures for
// SUG-8384, sections 1e (the question and the messages) and 4 (cases L1 to L9). People and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const QUESTION = "loggingTax";
const ASK = "Logging tax to British Columbia or Quebec";
const HELP = (year: Year) =>
  [
    "Answer Yes if any of these applies to you:",
    `- British Columbia's logging tax (Logging Tax Act; return FIN 542S, or FIN 542P for processors) is payable by you for ${year}. It is due on income from logging operations in British Columbia, however small: selling logs cut or bought from standing timber there (trees or wood from your own land included), selling standing timber or the right to cut it, or exporting or processing such logs, including your share of a partnership's.`,
    `- Quebec's logging tax (Logging Operations Return, form TPZ-1179-V) is payable by you for ${year}. It applies to income from logging operations in Quebec (cutting standing timber there, or buying forest products from it, when they are sold; selling woodland, timber limits or cutting rights in Quebec) of more than $65,000; or to your share of a partnership's, when the partnership's is more than $65,000. The $65,000 is less for a fiscal period shorter than 12 months (yours, or the partnership's).`,
    "- An excess of Quebec logging tax from an earlier year is still to be deducted from your Quebec income tax.",
    `Answer No if none of these applies: for example, you had no such income, or your logging tax return shows no tax for ${year} (a loss, say) and no earlier Quebec excess is left to deduct.`,
  ].join("\n");
const MESSAGE = {
  BC: "The logging tax credits aren't handled by this app yet: the federal logging tax credit (Step 5, Part C of your return), for logging tax paid to British Columbia or Quebec, and British Columbia's logging tax credit (line 81 of Form BC428)",
  QC: "The logging tax credits aren't handled by this app yet: the federal logging tax credit (Step 5, Part C of your return), for logging tax paid to Quebec or British Columbia, and Quebec's deduction for logging tax (line 17 of Schedule E of the TP-1, carried to line 432)",
} as const;
type Province = keyof typeof MESSAGE;
/** SUG-8423's refusal (SCOPE.establishment), which a person may meet with this one. */
const ESTABLISHMENT = (year: Year) =>
  `A business with a permanent establishment outside the province or territory where you lived at the end of ${year} (or when you left Canada), or outside Canada, isn't handled by this app yet.`;
const CRYPTO = "Selling, trading, spending or giving away crypto-assets may result in a disposition";
const DIED = "isn't prepared by this app yet";
const RENTAL = "Rental income on the Quebec return (form TP-128-V) isn't handled by this app yet";
const FOREST = "Quebec's measures for forest producers aren't handled on the Quebec return by this app yet";
const FARMING = "For 2026 and 2027, Québec announced that net income from farming, fishing, forestry and logging, sawmills (other than shingle and shake mills) and pulp mills";
/** Every province and territory but the two with a logging tax. */
const OTHERS = ["NL", "PE", "NS", "NB", "ON", "MB", "SK", "AB", "YT", "NT", "NU"] as const;
/** The T1's total income and what is worked out from it: none of it is worked out on a refused return. */
const T1_RESULTS = ["T1.15000", "T1.23600", "T1.26000", "T1.43500", "T1.48400", "T1.48500"];

const golden = (year: Year, name: string) =>
  structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-${year}/${name}.json`), "utf8")) as { input: EngineInput }).input);

/** Sets answers (null removes one). */
function answer(input: EngineInput, personId: string, answers: Record<string, string | boolean | null>): EngineInput {
  const own = (input.answers[personId] ??= {});
  for (const [id, value] of Object.entries(answers)) {
    if (value === null) delete own[id];
    else own[id] = value;
  }
  return input;
}

/** A golden case with this rule's answer (null: not answered yet), other answers, and its person living in `province` on December 31. */
function withLogging(year: Year, name: string, logging: boolean | null, answers: Record<string, string | boolean | null> = {}, province?: string): EngineInput {
  const input = answer(golden(year, name), "p1", { ...answers, [QUESTION]: logging });
  if (province) input.people[0]!.province = province;
  return input;
}
/** A self-employment of a kind, with its amounts and SUG-8423's question answered no, added to a return that has none. */
const SELF_EMPLOYED = (kind: string) => ({
  hasSelfEmployment: true,
  selfEmploymentKind: kind,
  selfEmploymentGross: "45000",
  selfEmploymentExpenses: "2500",
  businessCcaClass: "none",
  businessOutsideProvince: false,
});
/** A sale of a cottage, added to a return that has none: L4's sale of standing timber is, in Taxi's terms, a property sale. */
const SOLD = { soldProperty: true, propertyUse: "personal_use", propertyProceeds: "90000", propertyCost: "60000", propertyOutlays: "4000" };
/** Neither gate: no self-employment and no property sale, as a page that took them off leaves their parts. */
const NO_GATE = { hasSelfEmployment: false, soldProperty: false };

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
const provinceOf = (input: EngineInput, personId: string) => input.people.find((each) => each.id === personId)!.province as Province;

/**
 * This rule's refusal for that person: the message of their province, said once; the T1's total income and its results
 * not worked out; for a resident of Quebec, the TP-1's too. Answered No, the same return isn't refused by this rule.
 */
function refused(year: Year, input: EngineInput, personId = "p1") {
  const rules = rulesFor("ca", year)!;
  const province = provinceOf(input, personId);
  const evaluation = new Evaluation(rules, input);
  const person = personOf(evaluation, personId);
  expect(person.questions).toContain(QUESTION);
  expect(person.unhandled.filter((each) => each === MESSAGE[province])).toHaveLength(1);
  expect(person.unhandled).not.toContain(MESSAGE[province === "BC" ? "QC" : "BC"]);
  for (const id of T1_RESULTS) expect(evaluation.line(personId, id).value, id).toBeNull();
  if (province === "QC") expect([evaluation.line(personId, "TP1.199").value, evaluation.line(personId, "TP1.478").value]).toEqual([null, null]);
  expect(blockersOf(year, input, evaluation, personId)).toContain(MESSAGE[province]);
  const no = new Evaluation(rules, answer(structuredClone(input), personId, { [QUESTION]: false }));
  expect(personOf(no, personId).unhandled).not.toContain(MESSAGE[province]);
}

/** Not asked: the question isn't read, nothing waits on it, and neither message is said. */
function notAsked(year: Year, input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const person = personOf(evaluation, personId);
  expect(person.questions).not.toContain(QUESTION);
  expect(person.missing.map((each) => each.question)).not.toContain(QUESTION);
  expect(person.unhandled).not.toEqual(expect.arrayContaining([expect.stringContaining("logging tax credits")]));
  return evaluation;
}

describe("the logging tax question", () => {
  for (const year of YEARS) {
    it(`is a yes/no question of ${year}'s income, with no default, the ruling's words and the year's`, () => {
      const rules = rulesFor("ca", year)!;
      const question = rules.questions.get(QUESTION)!;
      expect(question).toMatchObject({ type: "boolean", module: "income", ask: ASK });
      expect(question.default).toBeUndefined();
      expect(question.parent).toBeUndefined();
      expect(question.slip).toBeUndefined();
      expect(question.identifier).toBeUndefined();
      expect(question.help).toBe(HELP(year));
      // 2026 inherits it through `extends: 2025`, and says 2026 throughout.
      if (year === 2026) {
        expect(question.help).not.toContain("2025");
        expect(question.help).toContain("payable by you for 2026");
        expect(question.help).toContain("shows no tax for 2026");
      }
    });

    it(`${year}: is asked of a resident of British Columbia or Quebec with self-employment, of every kind`, () => {
      for (const [name, province] of [
        ["shop-owner-bc", "BC"],
        ["self-employed-qc", "QC"],
      ] as const) {
        for (const kind of ["business", "professional", "commission", "farming", "fishing"]) {
          const person = personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, name, null, { selfEmploymentKind: kind })));
          expect(person.questions, `${province} ${kind}`).toContain(QUESTION);
          expect(person.missing, `${province} ${kind}`).toContainEqual({ question: QUESTION, ask: ASK });
        }
      }
    });

    it(`${year}: each gate on its own asks it: self-employment alone, or a property sale alone (L4)`, () => {
      const cases = {
        "BC, self-employment alone": withLogging(year, "shop-owner-bc", null, { soldProperty: false }),
        "BC, a property sale alone": withLogging(year, "oas-clawback-bc", null),
        "QC, self-employment alone": withLogging(year, "self-employed-qc", null),
        "QC, a property sale alone": withLogging(year, "single-employee-qc", null, SOLD),
      };
      expect(golden(year, "oas-clawback-bc").answers.p1).toMatchObject({ hasSelfEmployment: false, soldProperty: true });
      for (const [what, input] of Object.entries(cases)) {
        const person = personOf(new Evaluation(rulesFor("ca", year)!, input));
        expect(person.questions, what).toContain(QUESTION);
        expect(person.missing, what).toEqual([{ question: QUESTION, ask: ASK }]);
      }
    });

    it(`${year}: isn't asked of a resident of British Columbia or Quebec with neither (L5), nor of a resident elsewhere (L6)`, () => {
      // L5: a resident of British Columbia, or Quebec, with no self-employment and no property sale.
      notAsked(year, withLogging(year, "oas-clawback-bc", null, { soldProperty: false }));
      notAsked(year, golden(year, "bc-employee"));
      notAsked(year, golden(year, "single-employee-qc"));
      notAsked(year, golden(year, "couple-kids-qc"), "p2");
      // L6: a resident of Ontario with a business; and of every other province or territory, with a business and a sale.
      notAsked(year, withLogging(year, "sales-rep-on", null, { selfEmploymentKind: "business" }));
      for (const province of OTHERS) notAsked(year, withLogging(year, "shop-owner-bc", null, {}, province));
    });

    it(`${year}: isn't asked while the province isn't given yet, with self-employment and a sale`, () => {
      const input = withLogging(year, "shop-owner-bc", null);
      input.people[0]!.province = null;
      const person = personOf(new Evaluation(rulesFor("ca", year)!, input));
      expect(person.missing.map((each) => each.question)).toContain("person.province");
      expect(person.questions).not.toContain(QUESTION);
      expect(person.missing.map((each) => each.question)).not.toContain(QUESTION);
    });
  }
});

describe("a yes is refused (SUG-8384 L1, L2, L3b, L3c and L4)", () => {
  for (const year of YEARS) {
    it(`${year}: L1, a resident of British Columbia who sells logs from their own woodlot: the T1 and Form BC428, with British Columbia's words`, () => {
      refused(year, withLogging(year, "shop-owner-bc", true));
      refused(year, withLogging(year, "shop-owner-bc", true, { soldProperty: false }));
      refused(year, withLogging(year, "cpp-turned-70-self-employed-bc", true));
    });

    it(`${year}: L4, a resident of British Columbia with no self-employment who sold the standing timber on their land: asked because of the sale`, () => {
      refused(year, withLogging(year, "oas-clawback-bc", true));
      refused(year, withLogging(year, "bc-employee", true, SOLD));
    });

    it(`${year}: L2, L3b and L3c, a resident of Quebec: the T1 and the TP-1, with Quebec's words, said once`, () => {
      // L2: logging income of $80,000; L3b: $40,000 in a fiscal period of 122 days; L3c: no logging tax for the year,
      // but an excess from an earlier year still to deduct. Each answers Yes, and each return is the same to the app.
      refused(year, withLogging(year, "self-employed-qc", true));
      refused(year, withLogging(year, "qc-fed-self-employed", true));
      refused(year, answer(golden(year, "single-employee-qc"), "p1", { ...SELF_EMPLOYED("business"), [QUESTION]: true }));
      // A resident of Quebec asked because of a property sale alone.
      refused(year, withLogging(year, "single-employee-qc", true, SOLD));
    });

    it(`${year}: whatever the kind of self-employment`, () => {
      for (const kind of ["business", "professional", "commission", "farming", "fishing"]) {
        refused(year, withLogging(year, "shop-owner-bc", true, { selfEmploymentKind: kind }));
        refused(year, withLogging(year, "self-employed-qc", true, { selfEmploymentKind: kind }));
      }
    });
  }
});

describe("a no isn't refused by this rule (SUG-8384 L1n and L3)", () => {
  for (const year of YEARS) {
    it(`${year}: L1n, a British Columbia woodlot whose FIN 542S shows no tax, and L3, a Quebec one under $65,000: nothing refused`, () => {
      for (const name of ["shop-owner-bc", "self-employed-qc", "oas-clawback-bc"]) {
        const evaluation = new Evaluation(rulesFor("ca", year)!, withLogging(year, name, false));
        expect(personOf(evaluation).questions, name).toContain(QUESTION);
        expect(personOf(evaluation).missing, name).toEqual([]);
        expect(personOf(evaluation).unhandled, name).toEqual([]);
      }
    });

    it(`${year}: a no gives each golden case that is asked what it expects, to the cent`, () => {
      for (const name of ["shop-owner-bc", "oas-clawback-bc", "cpp-turned-70-self-employed-bc", "self-employed-qc", "qc-fed-self-employed", "forest-producer-qc"]) {
        const file = JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-${year}/${name}.json`), "utf8")) as { input: EngineInput; expected: { p1: Record<string, string> } };
        expect(file.input.answers.p1![QUESTION], name).toBe(false);
        const evaluation = new Evaluation(rulesFor("ca", year)!, file.input);
        expect(personOf(evaluation).questions, name).toContain(QUESTION);
        // forest-producer-qc's TP-1 is refused by SUG-8380's question, before this one; its T1 is worked out.
        expect(personOf(evaluation).unhandled, name).not.toContain(MESSAGE.BC);
        expect(personOf(evaluation).unhandled, name).not.toContain(MESSAGE.QC);
        const ids = Object.keys(file.expected.p1);
        expect(ids, name).toEqual(expect.arrayContaining(["T1.15000", "T1.26000"]));
        expect(Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null])), name).toEqual(file.expected.p1);
      }
    });
  }
});

describe("not answered yet (SUG-8384 L7)", () => {
  for (const year of YEARS) {
    it(`${year}: isn't ready to file, and this question is the reason`, () => {
      for (const [name, province] of [
        ["shop-owner-bc", "BC"],
        ["oas-clawback-bc", "BC"],
        ["self-employed-qc", "QC"],
      ] as const) {
        const input = withLogging(year, name, null);
        const evaluation = new Evaluation(rulesFor("ca", year)!, input);
        const person = personOf(evaluation);
        expect(person.missing, name).toEqual([{ question: QUESTION, ask: ASK }]);
        expect(person.estimates.map((each) => each.question), name).not.toContain(QUESTION);
        expect(person.unhandled, name).toEqual([]);
        for (const id of T1_RESULTS) expect(evaluation.line("p1", id).status, `${name} ${id}`).toBe("missing");
        if (province === "QC") expect([evaluation.line("p1", "TP1.199").status, evaluation.line("p1", "TP1.478").status], name).toEqual(["missing", "missing"]);
        expect(blockersOf(year, input, evaluation), name).toContain(`Needed: ${ASK}.`);
        if (year === 2026) {
          // And, apart from it, the 2026 forms aren't out yet: both reasons, not readiness alone.
          const notOut = formsNotOut(rulesFor("ca", year)!, evaluation, "p1").map((group) => group.agency);
          expect(notOut, name).toEqual(expect.arrayContaining(province === "QC" ? ["CRA", "Revenu Québec"] : ["CRA"]));
        }
      }
    });
  }
});

describe("an answer that no longer applies (SUG-8384 L8), a gate turned off, and a changed answer", () => {
  for (const year of YEARS) {
    it(`${year}: L8, a yes saved as a resident of British Columbia, then the province changed to Ontario: not asked, nothing refused, no line differs`, () => {
      for (const name of ["shop-owner-bc", "oas-clawback-bc"]) {
        const moved = (logging: boolean | null) => new Evaluation(rulesFor("ca", year)!, withLogging(year, name, logging, {}, "ON"));
        expect(personOf(moved(true)).questions, name).not.toContain(QUESTION);
        expect(shown(moved(true)), name).toEqual(shown(moved(null)));
        expect(shown(moved(true)), name).toEqual(shown(moved(false)));
      }
      // A resident of Quebec moved to Ontario: the same.
      const moved = (logging: boolean | null) => new Evaluation(rulesFor("ca", year)!, withLogging(year, "self-employed-qc", logging, {}, "ON"));
      expect(personOf(moved(true)).questions).not.toContain(QUESTION);
      expect(shown(moved(true))).toEqual(shown(moved(null)));
    });

    it(`${year}: a yes saved, then both gates turned off: not asked, nothing refused, no line differs`, () => {
      for (const name of ["shop-owner-bc", "self-employed-qc", "oas-clawback-bc"]) {
        const without = (logging: boolean | null) => new Evaluation(rulesFor("ca", year)!, withLogging(year, name, logging, NO_GATE));
        expect(personOf(without(true)).questions, name).not.toContain(QUESTION);
        expect(personOf(without(true)).unhandled, name).not.toEqual(expect.arrayContaining([expect.stringContaining("logging tax credits")]));
        expect(shown(without(true)), name).toEqual(shown(without(null)));
        expect(shown(without(true)), name).toEqual(shown(without(false)));
      }
    });

    it(`${year}: after a yes, one gate turned off while the other stays yes: still asked, still refused`, () => {
      // shop-owner-bc has both a business and a property sale.
      refused(year, withLogging(year, "shop-owner-bc", true, { hasSelfEmployment: false }));
      refused(year, withLogging(year, "shop-owner-bc", true, { soldProperty: false }));
      refused(year, withLogging(year, "self-employed-qc", true, { ...SOLD, hasSelfEmployment: false }));
      refused(year, withLogging(year, "self-employed-qc", true, SOLD));
    });

    it(`${year}: after a yes, a no clears the refusal`, () => {
      const rules = rulesFor("ca", year)!;
      for (const name of ["shop-owner-bc", "self-employed-qc", "oas-clawback-bc"]) {
        const input = withLogging(year, name, true);
        expect(personOf(new Evaluation(rules, input)).unhandled, name).toContain(MESSAGE[provinceOf(input, "p1")]);
        answer(input, "p1", { [QUESTION]: false });
        expect(shown(new Evaluation(rules, input)), name).toEqual(shown(new Evaluation(rules, golden(year, name))));
        expect(personOf(new Evaluation(rules, input)).unhandled, name).toEqual([]);
      }
    });
  }
});

describe("with a business outside the province (SUG-8423) as well", () => {
  for (const year of YEARS) {
    it(`${year}: a yes to both is refused, with either message, and nothing is worked out`, () => {
      for (const name of ["shop-owner-bc", "self-employed-qc"]) {
        const input = withLogging(year, name, true, { businessOutsideProvince: true });
        const evaluation = new Evaluation(rulesFor("ca", year)!, input);
        const said = personOf(evaluation).unhandled;
        const either = [MESSAGE[provinceOf(input, "p1")], expect.stringContaining(ESTABLISHMENT(year))];
        expect(said.length, name).toBeGreaterThan(0);
        for (const each of said) expect(either, `${name}: ${each}`).toContainEqual(each);
        for (const id of T1_RESULTS) expect(evaluation.line("p1", id).value, `${name} ${id}`).toBeNull();
        if (provinceOf(input, "p1") === "QC") expect([evaluation.line("p1", "TP1.199").value, evaluation.line("p1", "TP1.478").value], name).toEqual([null, null]);
      }
    });
  }
});

describe("the other refusals still hold", () => {
  for (const year of YEARS) {
    it(`${year}: crypto-assets and a death, beside a no or a yes`, () => {
      for (const name of ["shop-owner-bc", "self-employed-qc"]) {
        const crypto = personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, name, false, { cryptoDisposed: true }))).unhandled;
        expect(crypto, name).toEqual([expect.stringContaining(CRYPTO)]);
        const died = personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, name, false, { died: "inYear" }))).unhandled;
        expect(died, name).toEqual([expect.stringContaining(DIED)]);
        // With a yes as well, each says so.
        const both = personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, name, true, { cryptoDisposed: true }))).unhandled;
        expect(both, name).toEqual(expect.arrayContaining([MESSAGE[name.endsWith("qc") ? "QC" : "BC"], expect.stringContaining(CRYPTO)]));
      }
    });

    it(`${year}: Quebec's own cases, which QC.scope refuses before this one: the TP-1 says that one, and the T1 this one`, () => {
      const rental = { hasRentalIncome: true, rentalGross: "12000", rentalExpenses: "3000" };
      expect(personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, "self-employed-qc", true, rental))).unhandled).toEqual(expect.arrayContaining([MESSAGE.QC, RENTAL]));
      expect(personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, "self-employed-qc", false, rental))).unhandled).toEqual([RENTAL]);
      // The forest producers' measures (SUG-8380), a yes there and a no here: only theirs.
      const forest = personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, "self-employed-qc", false, { qcForestProducer: true }))).unhandled;
      expect(forest).toEqual([expect.stringContaining(FOREST)]);
      const both = personOf(new Evaluation(rulesFor("ca", year)!, withLogging(year, "self-employed-qc", true, { qcForestProducer: true }))).unhandled;
      expect(both).toEqual(expect.arrayContaining([MESSAGE.QC, expect.stringContaining(FOREST)]));
    });
  }

  it("2026: farming and fishing are still refused for the health services fund (QC.newMeasures), with a no or a yes", () => {
    for (const kind of ["farming", "fishing"]) {
      expect(personOf(new Evaluation(rulesFor("ca", 2026)!, withLogging(2026, "self-employed-qc", false, { selfEmploymentKind: kind }))).unhandled).toEqual([expect.stringContaining(FARMING)]);
      const both = personOf(new Evaluation(rulesFor("ca", 2026)!, withLogging(2026, "self-employed-qc", true, { selfEmploymentKind: kind }))).unhandled;
      expect(both).toEqual(expect.arrayContaining([MESSAGE.QC, expect.stringContaining(FARMING)]));
    }
  });
});

describe("a couple: each spouse answers for their own return (SUG-8384 L9)", () => {
  // A Quebec couple, each given a business, and a British Columbia couple: one with a business and a property sale, the
  // other given a business.
  const couples = (year: Year) => ({
    QC: () => answer(answer(golden(year, "couple-kids-qc"), "p1", { ...SELF_EMPLOYED("business"), [QUESTION]: false }), "p2", { ...SELF_EMPLOYED("professional"), [QUESTION]: false }),
    BC: () => answer(answer(golden(year, "flip-and-child-care-couple-bc"), "p1", { [QUESTION]: false }), "p2", { ...SELF_EMPLOYED("business"), [QUESTION]: false }),
  });
  for (const year of YEARS) {
    for (const [where, couple] of Object.entries(couples(year)) as [Province, () => EngineInput][]) {
      it(`${year}, ${where}: each spouse is asked for their own return`, () => {
        const unanswered = answer(answer(couple(), "p1", { [QUESTION]: null }), "p2", { [QUESTION]: null });
        const evaluation = new Evaluation(rulesFor("ca", year)!, unanswered);
        for (const id of ["p1", "p2"]) expect(personOf(evaluation, id).missing, id).toContainEqual({ question: QUESTION, ask: ASK });
        // Both answered no: nothing refused.
        const no = new Evaluation(rulesFor("ca", year)!, couple());
        for (const id of ["p1", "p2"]) expect(personOf(no, id).unhandled, id).toEqual([]);
      });

      for (const [yes, no] of [
        ["p1", "p2"],
        ["p2", "p1"],
      ] as const) {
        it(`${year}, ${where}: ${yes} yes and ${no} no: only ${yes} is refused, and ${no} gets what a disposition of crypto-assets on ${yes}'s return gives today`, () => {
          const rules = rulesFor("ca", year)!;
          const input = answer(couple(), yes, { [QUESTION]: true });
          const evaluation = new Evaluation(rules, input);
          expect(personOf(evaluation, yes).unhandled).toEqual([MESSAGE[where]]);
          expect(personOf(evaluation, no).unhandled).toEqual([]);
          for (const id of T1_RESULTS) expect(evaluation.line(yes, id).value, id).toBeNull();
          if (where === "QC") expect([evaluation.line(yes, "TP1.199").value, evaluation.line(yes, "TP1.478").value]).toEqual([null, null]);
          // Today's refusal of that spouse's return by an existing branch: crypto-assets disposed of (SCOPE.crypto).
          const before = new Evaluation(rules, answer(couple(), yes, { cryptoDisposed: true }));
          expect(personOf(before, yes).unhandled).toEqual([expect.stringContaining(CRYPTO)]);
          expect(personOf(evaluation, yes).lines).toEqual(personOf(before, yes).lines);
          expect(shown(evaluation, no)).toEqual(shown(before, no));
          // Neither return is ready to file on spouse income that is missing or made up: what reads the refused
          // spouse's income waits for it, and the other's return says why.
          expect(personOf(evaluation, no).lines.some((line) => line.status === "missing")).toBe(true);
          const withSpouse = (personId: string, other: string) =>
            printBlockers({ rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, personOf(evaluation, personId), {
              name: "Spouse",
              result: personOf(evaluation, other),
            }).map((blocker) => blocker.text);
          expect(withSpouse(no, yes)).toContain(`Spouse's return: ${MESSAGE[where]}`);
          expect(withSpouse(yes, no)).toContain(MESSAGE[where]);
        });
      }
    }
  }
});
