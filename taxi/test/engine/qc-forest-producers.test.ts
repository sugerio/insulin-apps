import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formsNotOut, printBlockers } from "#shared";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Quebec's measures for forest producers on the 2025 and 2026 TP-1 (qc.yaml QC.scope, questions.yaml qcForestProducer):
// income averaging (Taxation Act ss. 726.42 to 726.43.2, form TP-726.30-V: line 297, point 21, and line 276, point 8)
// and the property tax refund for forest producers (line 462, point 05, Schedule E, Part C). One yes/no question, asked
// on every Quebec return no earlier QC.scope branch refuses, with no default; a yes is refused. Taxi Tax Analyst's
// figures for SUG-8352 (section 4, cases F1 to F10) and SUG-8384 (section 2e, the question and the message). People
// and amounts are fictional.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
const QUESTION = "qcForestProducer";
const ASK = "Forest producers (Quebec)";
const MESSAGE =
  "Quebec's measures for forest producers aren't handled on the Quebec return by this app yet: income averaging for forest producers (form TP-726.30-V: the deduction from taxable income on line 297, point 21, the amounts deducted in earlier years that must be added back on line 276, point 8, and their effect on the health services fund contribution, Schedule F) and the property tax refund for forest producers (line 462, point 05, Schedule E, Part C)";
const HELP = (year: Year) =>
  [
    "Answer Yes if any of these applies to you:",
    `- An earlier deduction still coming back. You deducted an amount for income averaging for forest producers on a Quebec return for an earlier year (line 297, point 21, with form TP-726.30-V), and some of it was still to be added back to your taxable income at the start of ${year} (line 276, point 8), after what you added back for earlier years. It comes back over up to 7 or 10 years; selling or giving away the forest, or leaving the partnership, brings back some or all of it at once. Answer Yes even if you sold the forest in ${year}, no longer hold a certificate or no longer run a business.`,
    `- A deduction you could claim for ${year}. At the end of ${year}, you were a certified forest producer for a private forest in Quebec, or a member (directly or through another partnership) of a partnership that was one at the end of its fiscal period ending in ${year}. The certificate is the one issued under Quebec's Sustainable Forest Development Act, in your name or the partnership's. And your income for ${year} from selling timber from such forests, other than at retail, to buyers with an establishment in Quebec (with your share of the partnership's, for that fiscal period) was more than your losses from such sales. The sale itself may have been in an earlier year.`,
    `- A property tax refund for forest producers that you are claiming for ${year} (line 462, point 05; Schedule E, Part C). It is open to you if, in ${year}, you held a valid forest producer's certificate in your name and were actively developing your woodlots, paid municipal or school taxes on assessment units whose forest area is registered on it, and have a forest engineer's report of your eligible development expenses for ${year}, or unused expenses from earlier years. It is 85% of the lesser of those expenses and the taxes on the land's share of those units. If you aren't claiming it, this point doesn't apply.`,
    `Answer No if none applies. On their own, these don't make it Yes: a woodlot with no forest producer's certificate; a certificate with no such income in ${year} and no refund claimed for ${year}; firewood sold only to individuals; a sawmill that saws logs it buys or its customers' logs; a woodlot outside Quebec. None of these overrides a Yes above.`,
  ].join("\n");
const FARMING = "For 2026 and 2027, Québec announced that net income from farming, fishing, forestry and logging, sawmills (other than shingle and shake mills) and pulp mills";
const CRYPTO = "Selling, trading, spending or giving away crypto-assets may result in a disposition";
const RL1_MISSING = "More employers gave you a T4 with employment income (box 14) than gave you an RL-1 with box A.";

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

/**
 * SUG-8352's base: one Quebec resident on December 31, single, self-employed (self-employed-qc, a T2125 business), with
 * the forest producers' answer given (null: not answered yet) and these other answers.
 */
const producer = (year: Year, forest: boolean | null, answers: Record<string, string | boolean | null> = {}) =>
  answer(golden(year, "self-employed-qc"), "p1", { selfEmploymentKind: "business", ...answers, [QUESTION]: forest });

/** F1b's: no self-employment at all (the woodlot is still owned, nothing was sold). */
const NO_BUSINESS = { hasSelfEmployment: false, selfEmploymentKind: null, selfEmploymentGross: null, selfEmploymentExpenses: null, businessCcaClass: null };
/** F1c's: the woodlot sold in the year (a property sale, whatever soldProperty's help names). */
const SOLD = { soldProperty: true, propertyUse: "personal_use", propertyProceeds: "150000", propertyCost: "90000", propertyOutlays: "5000" };

const personOf = (evaluation: Evaluation, personId = "p1") => evaluation.result().people.find((each) => each.personId === personId)!;
const federal = (evaluation: Evaluation, personId = "p1") => personOf(evaluation, personId).lines.filter((line) => !line.id.startsWith("TP1."));
const blockersOf = (year: Year, input: EngineInput, evaluation: Evaluation, personId = "p1") =>
  printBlockers({ rules: rulesFor("ca", year)!, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, personOf(evaluation, personId)).map(
    (each) => each.text,
  );
/** What a return shows and prints: its lines and their status, and its messages. */
const shown = (evaluation: Evaluation, personId = "p1") => {
  const person = personOf(evaluation, personId);
  return { lines: person.lines, unhandled: person.unhandled, missing: person.missing, estimates: person.estimates };
};

/** This rule's refusal for that person: the message, the TP-1 not worked out, and the T1 of the same case answered No. */
function refused(year: Year, input: EngineInput, personId = "p1") {
  const rules = rulesFor("ca", year)!;
  const evaluation = new Evaluation(rules, input);
  const person = personOf(evaluation, personId);
  expect(person.unhandled).toContain(MESSAGE);
  expect([evaluation.line(personId, "TP1.199").value, evaluation.line(personId, "TP1.478").value]).toEqual([null, null]);
  expect(blockersOf(year, input, evaluation, personId)).toContain(MESSAGE);
  const no = new Evaluation(rules, answer(structuredClone(input), personId, { [QUESTION]: false }));
  expect(federal(evaluation, personId)).toEqual(federal(no, personId));
  expect(federal(evaluation, personId).length).toBeGreaterThan(0);
}

/** No refusal from this rule: the question is answered, its message isn't there, and the TP-1 doesn't wait on it. */
function notRefused(year: Year, input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const person = personOf(evaluation, personId);
  expect(person.unhandled).not.toContain(MESSAGE);
  expect(person.missing.map((each) => each.question)).not.toContain(QUESTION);
  return evaluation;
}

describe("the forest producers' question", () => {
  for (const year of YEARS) {
    it(`is a yes/no question of ${year}'s deductions, with no default, the ruling's words and the year's`, () => {
      const question = rulesFor("ca", year)!.questions.get(QUESTION)!;
      expect(question).toMatchObject({ type: "boolean", module: "deductions", ask: ASK });
      expect(question.default).toBeUndefined();
      expect(question.slip).toBeUndefined();
      expect(question.help).toBe(HELP(year));
      // 2026 inherits it through `extends: 2025`, and says 2026 throughout.
      if (year === 2026) expect(question.help).not.toContain("2025");
    });

    it(`is asked on every ${year} Quebec return, with or without self-employment, and isn't asked of anyone else`, () => {
      for (const input of [producer(year, null), producer(year, null, NO_BUSINESS), golden(year, "single-employee-qc")]) {
        answer(input, "p1", { [QUESTION]: null });
        expect(personOf(new Evaluation(rulesFor("ca", year)!, input)).questions).toContain(QUESTION);
      }
      expect(personOf(new Evaluation(rulesFor("ca", year)!, golden(year, "single-employee-on"))).questions).not.toContain(QUESTION);
    });
  }
});

describe("a yes is refused (SUG-8352 F1, F1b, F5, F8; SUG-8384 P1)", () => {
  for (const year of YEARS) {
    it(`${year}: a certified producer with an earlier deduction coming back (F1), a partner (F5) or one claiming the refund (P1)`, () => {
      // One engine case: the answer is what decides, whichever bullet of the help made it Yes.
      refused(year, producer(year, true));
      // The professional of self-employed-qc, too.
      refused(year, producer(year, true, { selfEmploymentKind: "professional" }));
    });

    it(`${year}: with no self-employment at all (F1b), which is why the question isn't gated on it`, () => {
      refused(year, producer(year, true, NO_BUSINESS));
    });

    it(`${year}: whether or not a property sale is on the return`, () => {
      refused(year, producer(year, true, SOLD));
      refused(year, producer(year, true, { soldProperty: false }));
    });
  }

  it("2025: the woodlot sold in 2025 (F1c), the whole balance coming back, with soldProperty yes or no", () => {
    refused(2025, producer(2025, true, SOLD));
    refused(2025, producer(2025, true, { soldProperty: false }));
    // In 2026 nothing is left and no certificate is held: No, and this rule refuses nothing.
    notRefused(2026, producer(2026, false, SOLD));
  });

  it("2026: a new deduction for 2026 (F8), which Revenu Québec's 2026 form applies", () => {
    refused(2026, producer(2026, true));
  });
});

describe("a no isn't refused by this rule (SUG-8352 F2 to F7, SUG-8384 P3 to P5)", () => {
  for (const year of YEARS) {
    it(`${year}: a woodlot business without a certificate, a sawmill, a woodlot outside Quebec, firewood (F2, F3, F4, F7)`, () => {
      const evaluation = notRefused(year, producer(year, false));
      expect(personOf(evaluation).unhandled).toEqual([]);
      expect(personOf(evaluation).lines.every((line) => line.status === "complete")).toBe(true);
    });

    it(`${year}: a certificate with no qualifying income and no refund claimed, and no business (F6, P3, P5)`, () => {
      const evaluation = notRefused(year, producer(year, false, NO_BUSINESS));
      expect(evaluation.line("p1", "TP1.478").status).toBe("complete");
    });

    it(`${year}: a no gives the return its golden case expects, to the cent (self-employed-qc)`, () => {
      const file = JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/ca-${year}/self-employed-qc.json`), "utf8")) as { input: EngineInput; expected: { p1: Record<string, string> } };
      expect(file.input.answers.p1![QUESTION]).toBe(false);
      const evaluation = new Evaluation(rulesFor("ca", year)!, file.input);
      const ids = Object.keys(file.expected.p1);
      expect(ids).toEqual(expect.arrayContaining(["TP1.199", "TP1.299", "TP1.446", "TP1.479"]));
      expect(Object.fromEntries(ids.map((id) => [id, evaluation.line("p1", id).value?.toString() ?? null]))).toEqual(file.expected.p1);
      for (const id of ids) expect(evaluation.line("p1", id).status, id).toBe("complete");
    });
  }
});

describe("not answered yet (SUG-8352 F9)", () => {
  for (const year of YEARS) {
    it(`${year}: isn't ready to file, and this question is the reason`, () => {
      const input = producer(year, null);
      const evaluation = new Evaluation(rulesFor("ca", year)!, input);
      const person = personOf(evaluation);
      expect(person.missing).toContainEqual({ question: QUESTION, ask: ASK });
      expect(person.estimates.map((each) => each.question)).not.toContain(QUESTION);
      expect(evaluation.line("p1", "TP1.199").status).toBe("missing");
      expect(evaluation.line("p1", "TP1.478").status).toBe("missing");
      expect(person.unhandled).not.toContain(MESSAGE);
      expect(blockersOf(year, input, evaluation)).toContain(`Needed: ${ASK}.`);
      // The federal return doesn't wait on it.
      expect(federal(evaluation)).toEqual(federal(new Evaluation(rulesFor("ca", year)!, producer(year, false))));
      if (year === 2026) {
        // And, apart from it, the 2026 forms aren't out yet: both reasons, not readiness alone.
        const notOut = formsNotOut(rulesFor("ca", year)!, evaluation, "p1");
        expect(notOut.map((group) => group.agency)).toEqual(expect.arrayContaining(["CRA", "Revenu Québec"]));
      }
    });
  }
});

describe("a return outside Quebec (SUG-8352 F4b, F10)", () => {
  for (const year of YEARS) {
    it(`${year}: isn't asked, and a yes saved while the return was Quebec's changes nothing after the move`, () => {
      const ontario = (forest: boolean | null) => {
        const input = producer(year, forest);
        input.people[0]!.province = "ON";
        return new Evaluation(rulesFor("ca", year)!, input);
      };
      expect(personOf(ontario(true)).questions).not.toContain(QUESTION);
      expect(personOf(ontario(true)).unhandled).not.toContain(MESSAGE);
      expect(shown(ontario(true))).toEqual(shown(ontario(null)));
      expect(shown(ontario(true))).toEqual(shown(ontario(false)));
    });
  }
});

describe("a changed answer", () => {
  for (const year of YEARS) {
    it(`${year}: after a yes, a no clears the refusal`, () => {
      const rules = rulesFor("ca", year)!;
      const input = producer(year, true);
      expect(personOf(new Evaluation(rules, input)).unhandled).toContain(MESSAGE);
      answer(input, "p1", { [QUESTION]: false });
      expect(shown(new Evaluation(rules, input))).toEqual(shown(new Evaluation(rules, producer(year, false))));
      expect(personOf(new Evaluation(rules, input)).unhandled).toEqual([]);
    });
  }
});

describe("the other refusals still hold", () => {
  for (const year of YEARS) {
    it(`${year}: a return an earlier QC.scope branch refuses isn't asked`, () => {
      for (const earlier of [{ cryptoDisposed: true }, { hasRentalIncome: true }, { died: "inYear" }] as Record<string, string | boolean>[]) {
        const person = personOf(new Evaluation(rulesFor("ca", year)!, producer(year, null, earlier)));
        expect(person.questions, JSON.stringify(earlier)).not.toContain(QUESTION);
        expect(person.missing.map((each) => each.question), JSON.stringify(earlier)).not.toContain(QUESTION);
        expect(person.unhandled.length, JSON.stringify(earlier)).toBeGreaterThan(0);
        expect(person.unhandled, JSON.stringify(earlier)).not.toContain(MESSAGE);
      }
      // Crypto-assets still refuse the federal return and the TP-1, as before.
      expect(personOf(new Evaluation(rulesFor("ca", year)!, producer(year, false, { cryptoDisposed: true }))).unhandled).toEqual([expect.stringContaining(CRYPTO)]);
    });
  }

  it("2026: farming and fishing are still refused for the health services fund (QC.newMeasures), with a no or a yes", () => {
    for (const kind of ["farming", "fishing"]) {
      expect(personOf(new Evaluation(rulesFor("ca", 2026)!, producer(2026, false, { selfEmploymentKind: kind }))).unhandled).toEqual([expect.stringContaining(FARMING)]);
      const both = personOf(new Evaluation(rulesFor("ca", 2026)!, producer(2026, true, { selfEmploymentKind: kind }))).unhandled;
      expect(both).toContain(MESSAGE);
      expect(both).toEqual(expect.arrayContaining([expect.stringContaining(FARMING)]));
    }
    // 2025 has no such measure.
    expect(personOf(new Evaluation(rulesFor("ca", 2025)!, producer(2025, false, { selfEmploymentKind: "farming" }))).unhandled).toEqual([]);
  });
});

describe("a couple: each spouse answers for their own return", () => {
  for (const year of YEARS) {
    for (const [yes, no] of [
      ["p1", "p2"],
      ["p2", "p1"],
    ] as const) {
      it(`${year}: ${yes} yes and ${no} no: only ${yes} is refused, and ${no} gets what an existing QC.scope refusal of ${yes}'s TP-1 gives today`, () => {
        const rules = rulesFor("ca", year)!;
        const couple = () => answer(answer(golden(year, "couple-kids-qc"), "p1", { [QUESTION]: false }), "p2", { [QUESTION]: false });
        const input = answer(couple(), yes, { [QUESTION]: true });
        const evaluation = new Evaluation(rules, input);
        expect(personOf(evaluation, yes).unhandled).toContain(MESSAGE);
        expect(personOf(evaluation, no).unhandled).not.toContain(MESSAGE);
        expect(evaluation.line(yes, "TP1.199").value).toBeNull();
        // Today's refusal of the TP-1 alone: an employer's RL-1 missing beside its T4 (QC.scope's first slip branch).
        const today = couple();
        today.slips = today.slips.filter((slip) => !(slip.person === yes && slip.type === "RL1"));
        const before = new Evaluation(rules, today);
        expect(personOf(before, yes).unhandled).toEqual([expect.stringContaining(RL1_MISSING)]);
        expect(federal(evaluation, yes)).toEqual(federal(before, yes));
        expect(shown(evaluation, no)).toEqual(shown(before, no));
        // Neither return is ready to file on spouse income that is missing or made up: the No spouse's federal return is
        // worked out, and their TP-1's refund and balance wait for the refused spouse's, rather than taking none.
        const own = personOf(evaluation, no).lines;
        expect(own.filter((line) => !line.id.startsWith("TP1.")).every((line) => line.status === "complete")).toBe(true);
        expect(own.filter((line) => line.id === "TP1.478" || line.id === "TP1.479").map((line) => [line.value, line.status])).toEqual([
          [null, "missing"],
          [null, "missing"],
        ]);
        expect(printBlockers({ rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] }, personOf(evaluation, no)).length).toBeGreaterThan(0);
        const withSpouse = (each: Evaluation, personId: string, other: string) =>
          printBlockers(
            { rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] },
            personOf(each, personId),
            { name: "Spouse", result: personOf(each, other) },
          ).map((blocker) => blocker.text);
        expect(withSpouse(evaluation, no, yes)).toContain(`Spouse's return: ${MESSAGE}`);
        expect(withSpouse(evaluation, yes, no)).toContain(MESSAGE);
      });
    }
  }
});
