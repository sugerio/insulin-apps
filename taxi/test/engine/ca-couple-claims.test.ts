import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Two credits a couple claimed too high (SUG-11563; incident SUG-11519, rows F and +; figures, SUG-11526):
// - Medical expenses move to the spouse's return (line 33099) only if none is from before they were married or living
//   common-law (Income Tax Folio S1-F1-C1, ¶1.10). medicalBeforeUnion is asked of the return whose expenses move, and
//   only then; a yes keeps them all on that return.
// - Nova Scotia's children's sports and arts credit (NS479 line 2) and Prince Edward Island's children's wellness credit
//   (PE428 line 28) give a couple one limit per child, shared in proportion to each spouse's fees (NS Income Tax Act
//   38C(3)(a); PEI Income Tax Act 11.1(2)), as Yukon's credits do. A spouse in another province doesn't share it.
// The golden cases of ca-2026 (ab-medical-spouse-before-marriage, ns-couple-activity-fees-shared-cap,
// pe-couple-wellness-shared-cap) hold the amounts; this file checks who is asked, the other ways in, and both years.
// Fictional people.

/** Kai ($3,000 of medical expenses, from before the marriage) and Lee, who claims them. */
const medical = "ca-2026/ab-medical-spouse-before-marriage";
/** Quinn and Ari, Nova Scotia, $400 of a child's fees each. */
const novaScotia = "ca-2026/ns-couple-activity-fees-shared-cap";
/** Dale and Kim, Prince Edward Island, $700 of a child's fees each. */
const island = "ca-2026/pe-couple-wellness-shared-cap";

function evaluate(name: string, change: (input: EngineInput) => void = () => {}, year: 2025 | 2026 = 2026) {
  const input = structuredClone(goldenInput(name));
  input.year = year;
  change(input);
  const rules = rulesFor("ca", year)!;
  const evaluation = new Evaluation(rules, input);
  const result = evaluation.result();
  const person = (personId: string) => result.people.find((each) => each.personId === personId)!;
  const asked = (personId: string) => person(personId).questions;
  const estimated = (personId: string) => person(personId).estimates.map((each) => each.question);
  const value = (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null;
  /** What stops a return from printing, as Finish lists it, with the other return of the couple. */
  const blockers = (personId: string) => {
    const other = result.people.find((each) => each.personId !== personId);
    const year = { rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] };
    return printBlockers(year, person(personId), other ? { name: "Spouse", result: other } : undefined).map((blocker) => blocker.text);
  };
  return { rules, input, evaluation, asked, estimated, value, blockers };
}

/** The year's answers without these questions answered. */
const unanswer = (input: EngineInput, personId: string, ...ids: string[]) => {
  for (const id of ids) delete input.answers[personId]![id];
};

describe("medical expenses moved to the spouse's return (line 33099)", () => {
  for (const year of [2025, 2026] as const) {
    it(`asks nothing of a couple who each claim their own (${year})`, () => {
      const own = evaluate(
        medical,
        (input) => {
          unanswer(input, "p1", "medicalBeforeUnion");
          unanswer(input, "p2", "claimSpouseMedical");
        },
        year,
      );
      for (const personId of ["p1", "p2"]) expect(own.asked(personId), personId).not.toContain("medicalBeforeUnion");
      expect([own.value("p1", "T1.33099"), own.value("p2", "T1.33099")]).toEqual(["3000", "0"]);
      // Answered all the same (a year saved before), it changes nothing while nothing moves.
      const answered = evaluate(medical, (input) => unanswer(input, "p2", "claimSpouseMedical"), year);
      expect([answered.value("p1", "T1.33099"), answered.value("p2", "T1.33099")]).toEqual(["3000", "0"]);
      expect(answered.asked("p1")).not.toContain("medicalBeforeUnion");
    });

    it(`asks the return whose expenses move, not the one that claims them, and counts No until it is answered (${year})`, () => {
      const moved = evaluate(medical, (input) => unanswer(input, "p1", "medicalBeforeUnion"), year);
      expect(moved.asked("p1")).toContain("medicalBeforeUnion");
      expect(moved.asked("p2")).not.toContain("medicalBeforeUnion");
      expect(moved.estimated("p1")).toContain("medicalBeforeUnion");
      expect([moved.value("p1", "T1.33099"), moved.value("p2", "T1.33099")]).toEqual(["0", "3000"]);
      // Both returns wait for it: the claim is an estimate on each until it is answered.
      for (const personId of ["p1", "p2"]) expect(moved.evaluation.line(personId, "T1.33099").status, personId).toBe("estimate");
      const no = evaluate(medical, (input) => (input.answers.p1!.medicalBeforeUnion = false), year);
      expect([no.value("p1", "T1.33099"), no.value("p2", "T1.33099")]).toEqual(["0", "3000"]);
      for (const personId of ["p1", "p2"]) expect(no.evaluation.line(personId, "T1.33099").status, personId).toBe("complete");
    });

    it(`prints neither return until it is answered, and both once it is (${year})`, () => {
      const ask = rulesFor("ca", year)!.questions.get("medicalBeforeUnion")!.ask;
      const moved = evaluate(medical, (input) => unanswer(input, "p1", "medicalBeforeUnion"), year);
      expect(moved.blockers("p1")).toEqual([`Not answered yet: ${ask}.`]);
      expect(moved.blockers("p2")).toEqual([`Spouse's return: not answered yet: ${ask}.`]);
      for (const answer of [true, false]) {
        const answered = evaluate(medical, (input) => (input.answers.p1!.medicalBeforeUnion = answer), year);
        for (const personId of ["p1", "p2"]) expect(answered.blockers(personId), `${personId}, ${answer}`).toEqual([]);
      }
    });

    it(`asks it of a return whose expenses are on uploaded receipts only (${year})`, () => {
      const receipts = evaluate(
        medical,
        (input) => {
          unanswer(input, "p1", "medicalBeforeUnion");
          input.answers.p1!.medicalExpenses = "0";
          input.slips.push({ id: "m1", person: "p1", type: "MEDICAL", issuer: "Chinook Physiotherapy", boxes: { 1: "3000" } });
        },
        year,
      );
      expect(receipts.asked("p1")).toContain("medicalBeforeUnion");
      expect([receipts.value("p1", "T1.33099"), receipts.value("p2", "T1.33099")]).toEqual(["0", "3000"]);
    });

    it(`never counts an expense twice or drops one when each return claims the other's (${year})`, () => {
      // Kai $3,000, Lee $500, each return claiming the other's: each answer keeps its own return's expenses there.
      const expected = { "false,false": ["500", "3000"], "true,false": ["3500", "0"], "false,true": ["0", "3500"], "true,true": ["3000", "500"] } as const;
      for (const [answers, amounts] of Object.entries(expected)) {
        const [kai, lee] = answers.split(",").map((each) => each === "true");
        const both = evaluate(
          medical,
          (input) => {
            Object.assign(input.answers.p1!, { claimSpouseMedical: true, medicalBeforeUnion: kai });
            Object.assign(input.answers.p2!, { medicalExpenses: "500", medicalBeforeUnion: lee });
          },
          year,
        );
        expect([both.value("p1", "T1.33099"), both.value("p2", "T1.33099")], answers).toEqual(amounts);
        for (const personId of ["p1", "p2"]) expect(both.asked(personId), `${answers} ${personId}`).toContain("medicalBeforeUnion");
      }
    });

    it(`moves nothing and asks nothing of a separated couple, whatever was claimed before (${year})`, () => {
      const separated = evaluate(
        medical,
        (input) => {
          unanswer(input, "p1", "medicalBeforeUnion");
          input.family.maritalStatus = "separated";
        },
        year,
      );
      expect(separated.asked("p1")).not.toContain("medicalBeforeUnion");
      expect([separated.value("p1", "T1.33099"), separated.value("p2", "T1.33099")]).toEqual(["3000", "0"]);
    });

    it(`keeps every expense on the return they were entered on after a Yes (${year})`, () => {
      const kept = evaluate(medical, () => {}, year);
      expect([kept.value("p1", "T1.33099"), kept.value("p2", "T1.33099")]).toEqual(["3000", "0"]);
      // All or nothing: the claimant's own expenses stay on the claimant's return.
      const both = evaluate(medical, (input) => (input.answers.p2!.medicalExpenses = "500"), year);
      expect([both.value("p1", "T1.33099"), both.value("p2", "T1.33099")]).toEqual(["3000", "500"]);
    });

    it(`doesn't ask a return with no medical expenses of its own, or when the spouse's return isn't prepared here (${year})`, () => {
      const none = evaluate(medical, (input) => (unanswer(input, "p1", "medicalBeforeUnion"), (input.answers.p1!.medicalExpenses = "0")), year);
      expect(none.asked("p1")).not.toContain("medicalBeforeUnion");
      expect([none.value("p1", "T1.33099"), none.value("p2", "T1.33099")]).toEqual(["0", "0"]);
      const alone = evaluate(
        medical,
        (input) => {
          unanswer(input, "p1", "medicalBeforeUnion");
          input.people = input.people.filter((each) => each.id === "p1");
          input.slips = input.slips.filter((each) => each.person === "p1");
          delete input.answers.p2;
        },
        year,
      );
      expect(alone.asked("p1")).not.toContain("medicalBeforeUnion");
      expect(alone.value("p1", "T1.33099")).toBe("3000");
    });

    it(`offers the hint to move the expenses only until the return that has them says some are from before (${year})`, () => {
      const offered = (change: (input: EngineInput) => void) => {
        const { rules, input } = evaluate(medical, (each) => (unanswer(each, "p2", "claimSpouseMedical"), change(each)), year);
        return findHints(rules, input).filter((hint) => hint.id === "medicalOnOneReturn").map((hint) => hint.personId);
      };
      expect(offered((input) => unanswer(input, "p1", "medicalBeforeUnion"))).toEqual(["p2"]);
      expect(offered((input) => (input.answers.p1!.medicalBeforeUnion = false))).toEqual(["p2"]);
      expect(offered(() => {})).toEqual([]);
    });

    it(`says a spouse's expenses entered on this return count only if incurred during the marriage or the partnership (${year})`, () => {
      // Typed in on the claimant's own return, they never move, so medicalBeforeUnion is never asked of them. Folio
      // S1-F1-C1 ¶1.10 tests when the expense was incurred, and a spouse's child from another relationship is the
      // claimant's child only through the spouse (ITA 252(1)(c)); tax check SUG-13463, M2.
      const help = rulesFor("ca", year)!.questions.get("medicalExpenses")!.help!;
      expect(help).toContain(
        "Your spouse's or partner's expenses, and those of their children from another relationship, count only if incurred while you were married or living common-law (Income Tax Folio S1-F1-C1, ¶1.10)",
      );
      expect(help).toContain("when their return is prepared here too, enter them on it");
      expect(help).not.toContain("from when you were married");
    });

    it(`gives the 24 months around a death to the expenses of the person who died, on any return that claims them (${year})`, () => {
      // ITA 118.2(1) B(d): expenses "in respect of a person (including the individual) who died in the taxation year",
      // so a surviving spouse's or parent's return gets them for a spouse or child who died, not only the final return
      // (tax check SUG-13463, M1).
      const help = rulesFor("ca", year)!.questions.get("medicalExpenses")!.help!;
      expect(help).toContain(
        `If your spouse, partner or child died in ${year}, you can claim their expenses paid in any 24-month period that includes the day of death, unless claimed for another year or on another return, such as their final return (Income Tax Act 118.2(1)).`,
      );
      expect(help).not.toContain("The final return of a spouse or partner who died");
    });

    it(`says whose expenses line 33099 takes and that no one else may have claimed them (${year})`, () => {
      // ITA 118.2(1) B: children under 18 at the end of the year (adults are line 33199's, otherDependantMedical);
      // B(c): not claimed by any other taxpayer for any year (tax check SUG-13463, O1 and O2).
      const help = rulesFor("ca", year)!.questions.get("medicalExpenses")!.help!;
      expect(help).toContain(`For you, your spouse or your children under 18 at the end of ${year}, paid in any 12-month period that ends in ${year}`);
      expect(help).toContain("not claimed for an earlier year or by anyone else");
    });
  }
});

describe("Nova Scotia's and Prince Edward Island's children's credits: one limit per child for a couple", () => {
  for (const year of [2025, 2026] as const) {
    it(`shares Nova Scotia's $500 a child in proportion to each spouse's fees, only past the limit (${year})`, () => {
      const fees = (first: string, second: string) =>
        evaluate(novaScotia, (input) => ((input.answers.p1!.childActivityFees = first), (input.answers.p2!.childActivityFees = second)), year);
      const shared = fees("400", "400");
      expect([shared.value("p1", "NS479.2"), shared.value("p2", "NS479.2")]).toEqual(["250", "250"]);
      // 600 × 500 / 800 and 200 × 500 / 800.
      const unequal = fees("600", "200");
      expect([unequal.value("p1", "NS479.2"), unequal.value("p2", "NS479.2")]).toEqual(["375", "125"]);
      // $450 together is under the limit, and $500 is at it: each claims their own.
      const under = fees("200", "250");
      expect([under.value("p1", "NS479.2"), under.value("p2", "NS479.2")]).toEqual(["200", "250"]);
      const at = fees("250", "250");
      expect([at.value("p1", "NS479.2"), at.value("p2", "NS479.2")]).toEqual(["250", "250"]);
      // No fees on one return: the other claims up to the limit.
      const one = fees("0", "600");
      expect([one.value("p1", "NS479.2"), one.value("p2", "NS479.2")]).toEqual(["0", "500"]);
      // Shares of 250.005 and 249.995: the person preparing's is rounded, the spouse's is the rest of the $500.
      const cents = fees("500.01", "499.99");
      expect([cents.value("p1", "NS479.2"), cents.value("p2", "NS479.2")]).toEqual(["250.01", "249.99"]);
      const swapped = fees("499.99", "500.01");
      expect([swapped.value("p1", "NS479.2"), swapped.value("p2", "NS479.2")]).toEqual(["250", "250"]);
      // Two children: $1,000 between them.
      const two = evaluate(
        novaScotia,
        (input) => {
          input.family.dependants.push({ id: "d2", name: "Lou Doucet", birthDate: `${year - 10}-06-06` });
          input.answers.p1!.childActivityFees = "900";
          input.answers.p2!.childActivityFees = "300";
        },
        year,
      );
      expect([two.value("p1", "NS479.2"), two.value("p2", "NS479.2")]).toEqual(["750", "250"]);
    });

    it(`shares Prince Edward Island's $1,000 a child the same way (${year})`, () => {
      const shared = evaluate(island, () => {}, year);
      expect([shared.value("p1", "PE428.28"), shared.value("p2", "PE428.28")]).toEqual(["500", "500"]);
      // 1,200 × 1,000 / 1,500 and 300 × 1,000 / 1,500.
      const unequal = evaluate(island, (input) => ((input.answers.p1!.childActivityFees = "1200"), (input.answers.p2!.childActivityFees = "300")), year);
      expect([unequal.value("p1", "PE428.28"), unequal.value("p2", "PE428.28")]).toEqual(["800", "200"]);
      // Shares of 333.333… and 666.666…: 333.33 and the rest of the $1,000.
      const thirds = evaluate(island, (input) => ((input.answers.p1!.childActivityFees = "500"), (input.answers.p2!.childActivityFees = "1000")), year);
      expect([thirds.value("p1", "PE428.28"), thirds.value("p2", "PE428.28")]).toEqual(["333.33", "666.67"]);
    });

    it(`doesn't share the limit with a spouse in another province, or one whose return isn't prepared here (${year})`, () => {
      // Quinn in Nova Scotia, Ari in Prince Edward Island: each province's own limit.
      const apart = evaluate(novaScotia, (input) => ((input.people[1]!.province = "PE"), (input.answers.p2!.childActivityFees = "900")), year);
      expect(apart.value("p1", "NS479.2")).toBe("400");
      expect(apart.value("p2", "PE428.28")).toBe("900");
      // Dale in Prince Edward Island, Kim in Ontario.
      const ontario = evaluate(island, (input) => (input.people[1]!.province = "ON"), year);
      expect(ontario.value("p1", "PE428.28")).toBe("700");
      expect(ontario.value("p2", "PE428.28")).toBe("0");
      // Quinn alone: nothing to share.
      const alone = evaluate(
        novaScotia,
        (input) => {
          input.people = input.people.filter((each) => each.id === "p1");
          input.slips = input.slips.filter((each) => each.person === "p1");
          delete input.answers.p2;
          input.answers.p1!.childActivityFees = "600";
        },
        year,
      );
      expect(alone.value("p1", "NS479.2")).toBe("500");
    });
  }
});
