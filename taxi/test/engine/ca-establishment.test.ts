import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formsNotOut, printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// A business with a permanent establishment outside the province or territory of residence, or outside Canada, on the
// 2025 and 2026 Canadian returns (federal.yaml SCOPE.establishment, qc.yaml QC.scope, questions.yaml
// businessOutsideProvince): its income may have to be allocated on Form T2203, which replaces Form 428 and changes
// lines 42800 and 44000, and Quebec's tax on form TP-22-V or TP-25-V. One yes/no question, asked on every return with
// self-employment, in any province or territory, with no default; a yes refuses the T1, and for a resident of Quebec
// the TP-1 too. Taxi Tax Analyst's figures for SUG-8384, sections 3e (the question and the message) and 4 (cases X1 to
// X13). People and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const QUESTION = "businessOutsideProvince";
const ASK = "A place of business outside your province or territory, or outside Canada";
const HELP = (year: Year) =>
  [
    `Answer Yes if, at any time in ${year}, a business of yours that made a profit for ${year} as a whole had a permanent establishment outside the province or territory where you lived on December 31, ${year} (or on the day you left Canada): in another province or territory, or in another country. A permanent establishment is a fixed place of business of yours, such as an office, a branch, a shop, a mine, an oil well, a farm, a timberland (a woodlot you cut or sell timber from), a factory, a workshop or a warehouse. You also have one in a place where:`,
    "- an employee or agent of yours, based there, can sign contracts for you, or keeps a stock of your goods to fill orders from; or",
    `- you used substantial machinery or equipment, owned or rented, at any time in ${year}, such as heavy equipment on a job site.`,
    `If you moved in ${year} and carried on the business from a place in the province or territory you left, an office in your home there included, that counts.`,
    `Answer No if every place of business you had in ${year} was in the province or territory where you lived on December 31, or if each business with a place elsewhere had a net loss for ${year} as a whole. On their own, these don't make it Yes: working for clients elsewhere from your own place of business; selling online or by mail to customers elsewhere; visiting clients where you have no place of business and use no substantial machinery or equipment; selling through an independent agent, broker or commission agent; an office used only to buy goods.`,
  ].join("\n");
const MESSAGE = (year: Year) =>
  `A business with a permanent establishment outside the province or territory where you lived at the end of ${year} (or when you left Canada), or outside Canada, isn't handled by this app yet. Its income may have to be allocated on Form T2203, Provincial and Territorial Taxes for Multiple Jurisdictions, which replaces Form 428 and can add a federal surtax on income earned outside Canada or change the Quebec abatement. If you lived in Quebec and the establishment was elsewhere in Canada, Quebec's tax is worked out on form TP-22-V; if you lived elsewhere and it was in Quebec, you may also have to file a Quebec return, with form TP-25-V`;
const CRYPTO = "Selling, trading, spending or giving away crypto-assets may result in a disposition";
const DIED = "isn't prepared by this app yet";
const RENTAL = "Rental income on the Quebec return (form TP-128-V) isn't handled by this app yet";
const FARMING = "For 2026 and 2027, Québec announced that net income from farming, fishing, forestry and logging, sawmills (other than shingle and shake mills) and pulp mills";
const PROVINCES = ["NL", "PE", "NS", "NB", "QC", "ON", "MB", "SK", "AB", "BC", "YT", "NT", "NU"] as const;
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

/** A golden case with self-employment, its person living in `province` on December 31, with this rule's answer (null: not answered yet). */
function business(year: Year, name: string, outside: boolean | null, answers: Record<string, string | boolean | null> = {}, province?: string): EngineInput {
  const input = answer(golden(year, name), "p1", { ...answers, [QUESTION]: outside });
  if (province) input.people[0]!.province = province;
  return input;
}
/** A self-employment of a kind, with its amounts, added to a return that has none (a Quebec employee's, a couple's). */
const SELF_EMPLOYED = (kind: string) => ({ hasSelfEmployment: true, selfEmploymentKind: kind, selfEmploymentGross: "45000", selfEmploymentExpenses: "2500", businessCcaClass: "none" });
/** No self-employment: its parts as a page that took it off leaves them. */
const NO_BUSINESS = { hasSelfEmployment: false };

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

/** This rule's refusal for that person: the message; the T1's total income and its results not worked out; for a resident of Quebec, the TP-1's too. */
function refused(year: Year, input: EngineInput, personId = "p1") {
  const rules = rulesFor("ca", year)!;
  const evaluation = new Evaluation(rules, input);
  const person = personOf(evaluation, personId);
  expect(person.unhandled).toContain(MESSAGE(year));
  for (const id of T1_RESULTS) expect(evaluation.line(personId, id).value, id).toBeNull();
  if (input.people.find((each) => each.id === personId)!.province === "QC") {
    expect([evaluation.line(personId, "TP1.199").value, evaluation.line(personId, "TP1.478").value]).toEqual([null, null]);
  }
  expect(blockersOf(year, input, evaluation, personId)).toContain(MESSAGE(year));
  // Answered No, the same return isn't refused by this rule.
  const no = new Evaluation(rules, answer(structuredClone(input), personId, { [QUESTION]: false }));
  expect(personOf(no, personId).unhandled).not.toContain(MESSAGE(year));
}

/** No refusal from this rule: the question is answered, its message isn't there, and nothing waits on it. */
function notRefused(year: Year, input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const person = personOf(evaluation, personId);
  expect(person.unhandled).not.toContain(MESSAGE(year));
  expect(person.missing.map((each) => each.question)).not.toContain(QUESTION);
  return evaluation;
}

describe("the permanent establishment question", () => {
  for (const year of YEARS) {
    it(`is a yes/no question of ${year}'s income, with no default, the ruling's words and the year's`, () => {
      const question = rulesFor("ca", year)!.questions.get(QUESTION)!;
      expect(question).toMatchObject({ type: "boolean", module: "income", ask: ASK });
      expect(question.default).toBeUndefined();
      expect(question.parent).toBeUndefined();
      expect(question.slip).toBeUndefined();
      expect(question.identifier).toBeUndefined();
      expect(question.help).toBe(HELP(year));
      // 2026 inherits it through `extends: 2025`, and says 2026 throughout.
      if (year === 2026) {
        expect(question.help).not.toContain("2025");
        expect(rulesFor("ca", 2026)!.lines.get("SCOPE.establishment")!.text).not.toContain("2025");
      }
    });

    it(`is asked on every ${year} return with self-employment, in every province and territory and of every kind`, () => {
      for (const province of PROVINCES) {
        const person = personOf(new Evaluation(rulesFor("ca", year)!, business(year, "shop-owner-bc", null, {}, province)));
        expect(person.questions, province).toContain(QUESTION);
        expect(person.missing, province).toContainEqual({ question: QUESTION, ask: ASK });
      }
      for (const kind of ["business", "professional", "commission", "farming", "fishing"]) {
        expect(personOf(new Evaluation(rulesFor("ca", year)!, business(year, "shop-owner-bc", null, { selfEmploymentKind: kind }))).questions, kind).toContain(QUESTION);
      }
    });

    it(`isn't asked on a ${year} return without self-employment (X10), a flipped property's profit included`, () => {
      for (const input of [golden(year, "single-employee-on"), golden(year, "single-employee-qc"), answer(golden(year, "flip-and-child-care-couple-bc"), "p1", NO_BUSINESS)]) {
        const evaluation = new Evaluation(rulesFor("ca", year)!, input);
        for (const person of evaluation.result().people) {
          expect(person.questions, person.personId).not.toContain(QUESTION);
          expect(person.missing.map((each) => each.question), person.personId).not.toContain(QUESTION);
        }
      }
      // The flipped property is business income without self-employment (SE.flip), and isn't asked about (O6).
      const flip = new Evaluation(rulesFor("ca", year)!, answer(golden(year, "flip-and-child-care-couple-bc"), "p1", NO_BUSINESS));
      expect(flip.line("p1", "T1.13500").value?.isZero()).toBe(false);
    });
  }
});

describe("a yes is refused (SUG-8384 X1 to X7b)", () => {
  for (const year of YEARS) {
    it(`${year}: X1, a Quebec resident employed in Quebec with a woodlot business in New Brunswick: the T1 and the TP-1`, () => {
      const input = answer(golden(year, "single-employee-qc"), "p1", { ...SELF_EMPLOYED("business"), [QUESTION]: true });
      refused(year, input);
      // The TP-1 says it too, with the same words, and the return says it once.
      expect(personOf(new Evaluation(rulesFor("ca", year)!, input)).unhandled.filter((each) => each === MESSAGE(year))).toHaveLength(1);
      // The other Quebec resident, self-employed only (self-employed-qc), is refused the same way.
      refused(year, business(year, "self-employed-qc", true));
    });

    it(`${year}: X2, X3 and X6, a New Brunswick resident with a shop in Quebec, an office in Maine or an excavator used in Nova Scotia`, () => {
      refused(year, business(year, "shop-owner-bc", true, {}, "NB"));
      refused(year, business(year, "shop-owner-bc", true, { selfEmploymentKind: "professional" }, "NB"));
    });

    it(`${year}: X4, an Alberta resident with a shop in New Brunswick, and X5, an Ontario resident with a woodlot there`, () => {
      refused(year, business(year, "consultant-ab", true, { selfEmploymentKind: "business" }));
      refused(year, business(year, "sales-rep-on", true, { selfEmploymentKind: "business" }));
    });

    it(`${year}: X7 and X7b, a person who moved in the year and carried on the business in both provinces`, () => {
      // X7: from New Brunswick to Quebec, a shop in each; X7b: from Ontario to British Columbia, an office at home in each.
      refused(year, business(year, "self-employed-qc", true, { selfEmploymentKind: "business" }));
      refused(year, business(year, "shop-owner-bc", true, { selfEmploymentKind: "professional" }));
    });

    it(`${year}: a farm or a fishing business, whatever the kind of self-employment`, () => {
      refused(year, business(year, "farm-and-fishing-couple-sk", true));
    });

    it(`${year}: in every province and territory`, () => {
      for (const province of PROVINCES) refused(year, business(year, "shop-owner-bc", true, {}, province));
    });
  }
});

describe("a no isn't refused by this rule (SUG-8384 X8, X9, X9b)", () => {
  for (const year of YEARS) {
    it(`${year}: X8, X9 and X9b: a freelancer working from home for clients elsewhere, a BC workshop selling online, an Alberta business whose shop in Saskatchewan had a loss`, () => {
      for (const [name, kind] of [
        ["sales-rep-on", "professional"],
        ["shop-owner-bc", "business"],
        ["consultant-ab", "business"],
      ] as const) {
        const evaluation = notRefused(year, business(year, name, false, { selfEmploymentKind: kind }));
        expect(personOf(evaluation).unhandled, name).toEqual([]);
      }
    });

    it(`${year}: a no gives each self-employed golden case what it expects, to the cent`, () => {
      for (const name of ["shop-owner-bc", "consultant-ab", "self-employed-qc"]) {
        const file = JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-${year}/${name}.json`), "utf8")) as { input: EngineInput; expected: { p1: Record<string, string> } };
        expect(file.input.answers.p1![QUESTION], name).toBe(false);
        const evaluation = notRefused(year, file.input);
        const ids = Object.keys(file.expected.p1);
        expect(ids, name).toEqual(expect.arrayContaining(["T1.15000", "T1.26000", "T1.43500"]));
        expect(Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null])), name).toEqual(file.expected.p1);
        for (const id of ids) expect(evaluation.line("p1", id).status, `${name} ${id}`).toBe("complete");
      }
    });
  }
});

describe("not answered yet (SUG-8384 X11)", () => {
  for (const year of YEARS) {
    it(`${year}: isn't ready to file, and this question is the reason`, () => {
      for (const [name, province] of [
        ["shop-owner-bc", "BC"],
        ["self-employed-qc", "QC"],
      ] as const) {
        const input = business(year, name, null);
        const evaluation = new Evaluation(rulesFor("ca", year)!, input);
        const person = personOf(evaluation);
        expect(person.missing, name).toEqual([{ question: QUESTION, ask: ASK }]);
        expect(person.estimates.map((each) => each.question), name).not.toContain(QUESTION);
        expect(person.unhandled, name).not.toContain(MESSAGE(year));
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

describe("an answer that no longer applies (SUG-8384 X12), and a changed answer", () => {
  for (const year of YEARS) {
    it(`${year}: a yes saved, then self-employment set to No: not asked, nothing refused, no line differs`, () => {
      for (const name of ["shop-owner-bc", "self-employed-qc"]) {
        const without = (outside: boolean | null) => new Evaluation(rulesFor("ca", year)!, business(year, name, outside, NO_BUSINESS));
        expect(personOf(without(true)).questions, name).not.toContain(QUESTION);
        expect(personOf(without(true)).unhandled, name).not.toContain(MESSAGE(year));
        expect(shown(without(true)), name).toEqual(shown(without(null)));
        expect(shown(without(true)), name).toEqual(shown(without(false)));
      }
    });

    it(`${year}: after a yes, a no clears the refusal`, () => {
      const rules = rulesFor("ca", year)!;
      for (const name of ["shop-owner-bc", "self-employed-qc"]) {
        const input = business(year, name, true);
        expect(personOf(new Evaluation(rules, input)).unhandled, name).toContain(MESSAGE(year));
        answer(input, "p1", { [QUESTION]: false });
        expect(shown(new Evaluation(rules, input)), name).toEqual(shown(new Evaluation(rules, golden(year, name))));
        expect(personOf(new Evaluation(rules, input)).unhandled, name).toEqual([]);
      }
    });
  }
});

describe("the other refusals still hold", () => {
  for (const year of YEARS) {
    it(`${year}: crypto-assets, a death and Quebec's own cases, beside a no or a yes`, () => {
      for (const name of ["shop-owner-bc", "self-employed-qc"]) {
        const crypto = personOf(new Evaluation(rulesFor("ca", year)!, business(year, name, false, { cryptoDisposed: true }))).unhandled;
        expect(crypto, name).toEqual([expect.stringContaining(CRYPTO)]);
        const died = personOf(new Evaluation(rulesFor("ca", year)!, business(year, name, false, { died: "inYear" }))).unhandled;
        expect(died, name).toEqual([expect.stringContaining(DIED)]);
        // With a yes as well, each says so.
        const both = personOf(new Evaluation(rulesFor("ca", year)!, business(year, name, true, { cryptoDisposed: true }))).unhandled;
        expect(both, name).toEqual(expect.arrayContaining([MESSAGE(year), expect.stringContaining(CRYPTO)]));
      }
      // A Quebec case QC.scope refuses before this one: the TP-1 says that one, and the T1 this one.
      const rental = personOf(new Evaluation(rulesFor("ca", year)!, business(year, "self-employed-qc", true, { hasRentalIncome: true, rentalGross: "12000", rentalExpenses: "3000" }))).unhandled;
      expect(rental).toEqual(expect.arrayContaining([MESSAGE(year), RENTAL]));
      expect(personOf(new Evaluation(rulesFor("ca", year)!, business(year, "self-employed-qc", false, { hasRentalIncome: true, rentalGross: "12000", rentalExpenses: "3000" }))).unhandled).toEqual([RENTAL]);
    });
  }

  it("2026: farming and fishing are still refused for the health services fund (QC.newMeasures), with a no or a yes", () => {
    for (const kind of ["farming", "fishing"]) {
      expect(personOf(new Evaluation(rulesFor("ca", 2026)!, business(2026, "self-employed-qc", false, { selfEmploymentKind: kind }))).unhandled).toEqual([expect.stringContaining(FARMING)]);
      const both = personOf(new Evaluation(rulesFor("ca", 2026)!, business(2026, "self-employed-qc", true, { selfEmploymentKind: kind }))).unhandled;
      expect(both).toEqual(expect.arrayContaining([MESSAGE(2026), expect.stringContaining(FARMING)]));
    }
  });
});

describe("a couple: each spouse answers for their own return (SUG-8384 X13)", () => {
  // Alberta (both self-employed), and a Quebec couple each given a business.
  const couples = (year: Year) => ({
    AB: () => answer(answer(golden(year, "computers-and-car-couple-ab"), "p1", { [QUESTION]: false }), "p2", { [QUESTION]: false }),
    QC: () => answer(answer(golden(year, "couple-kids-qc"), "p1", { ...SELF_EMPLOYED("business"), [QUESTION]: false }), "p2", { ...SELF_EMPLOYED("professional"), [QUESTION]: false }),
  });
  for (const year of YEARS) {
    for (const [where, couple] of Object.entries(couples(year))) {
      for (const [yes, no] of [
        ["p1", "p2"],
        ["p2", "p1"],
      ] as const) {
        it(`${year}, ${where}: ${yes} yes and ${no} no: only ${yes} is refused, and ${no} gets what a disposition of crypto-assets on ${yes}'s return gives today`, () => {
          const rules = rulesFor("ca", year)!;
          const input = answer(couple(), yes, { [QUESTION]: true });
          const evaluation = new Evaluation(rules, input);
          expect(personOf(evaluation, yes).unhandled).toEqual([MESSAGE(year)]);
          expect(personOf(evaluation, no).unhandled).toEqual([]);
          for (const id of T1_RESULTS) expect(evaluation.line(yes, id).value, id).toBeNull();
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
          expect(withSpouse(no, yes)).toContain(`Spouse's return: ${MESSAGE(year)}`);
          expect(withSpouse(yes, no)).toContain(MESSAGE(year));
        });
      }
    }
  }
});
