import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Line 30500, the Canada caregiver amount for infirm children under 18 (ITA 118(1)(b.1), 118(4)(b.1); Schedule 5, line
// 30500), is claimed for each child, on one return (SUG-12194; figures, SUG-11564). Either spouse's yes to
// hasInfirmChildren asks about each dependant under 18 on Personal info, once for the couple: whether they have an
// impairment, who may claim it when neither spouse names them for line 30400, and whether whoever claims it is required to
// pay support for them. The golden cases of ca-2026 (ab-infirm-*, on-infirm-*) hold the amounts; this file checks which
// questions are asked, who claims, the refusal, the message and the printed count. Fictional people.

/** Ari and Blake, married all year; Nico (11), with an impairment, lived with both: either may claim (C2). */
const either = "ca-2026/ab-infirm-child-either-spouse-higher-income-claims";
/** Kai and Lee, married in the year: each names their own child for line 30400 (C1). */
const named = "ca-2026/ab-infirm-children-each-spouse-own-child";
/** Morgan, a single parent: Wren named for line 30400, Ash claimed as one Morgan could have named (C4). */
const single = "ca-2026/ab-single-parent-two-infirm-children";

const PER_CHILD = ["childImpairment", "childImpairmentClaim", "childImpairmentSupport"];
const AMOUNT = { 2025: "2687", 2026: "2740" } as const;

function evaluate(name: string, change: (input: EngineInput) => void = () => {}, year: 2025 | 2026 = 2026) {
  const input = structuredClone(goldenInput(name));
  input.year = year;
  change(input);
  const rules = rulesFor("ca", year)!;
  const evaluation = new Evaluation(rules, input);
  const result = evaluation.result();
  const asked = (personId: string) => result.people.find((person) => person.personId === personId)!.questions;
  const askedOf = (dependantId: string) => result.dependants.find((each) => each.dependantId === dependantId)?.questions ?? [];
  const missingOf = (dependantId: string) => result.dependants.find((each) => each.dependantId === dependantId)?.missing.map((each) => each.question) ?? [];
  const value = (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null;
  const notes = (personId: string) => result.people.find((person) => person.personId === personId)!.unhandled;
  return { rules, evaluation, result, asked, askedOf, missingOf, value, notes };
}

const dependant = (input: EngineInput, id: string) => input.family.dependants.find((each) => each.id === id)!;
const answer = (input: EngineInput, id: string, answers: Record<string, string | boolean>) => {
  const each = dependant(input, id);
  each.answers = { ...each.answers, ...answers };
};
/** The person's T4 with another's boxes: the same pay, contributions and premiums. */
const sameSlip = (input: EngineInput, personId: string, from: string) => {
  input.slips.find((slip) => slip.person === personId)!.boxes = { ...input.slips.find((slip) => slip.person === from)!.boxes };
};
const wages = (input: EngineInput, personId: string, amount: string) => {
  input.slips.find((slip) => slip.person === personId)!.boxes["14"] = amount;
};
/** Support payments made, with their amounts, so the return is worked out. */
const supportPaid = (input: EngineInput, personId: string) => Object.assign(input.answers[personId]!, { hasSupportPaid: true, supportPaid: "6000", childSupportPaid: "6000" });

describe("line 30500: who is asked", () => {
  for (const year of [2025, 2026] as const) {
    it(`asks nothing about the children while neither spouse says one has an impairment (${year})`, () => {
      const { askedOf, value, evaluation } = evaluate(either, (input) => (input.answers.p1!.hasInfirmChildren = false), year);
      for (const id of PER_CHILD) expect(askedOf("d1"), id).not.toContain(id);
      for (const personId of ["p1", "p2"]) {
        expect(value(personId, "T1.30500"), personId).toBe("0");
        expect(evaluation.line(personId, "T1.30500").status, personId).toBe("complete");
      }
    });

    it(`asks about each dependant under 18 at the end of the year once either spouse says yes (${year})`, () => {
      const spouseSays = evaluate(
        either,
        (input) => {
          input.answers.p1!.hasInfirmChildren = false;
          input.answers.p2!.hasInfirmChildren = true;
          input.family.dependants.push({ id: "d2", name: "Robin Novak", birthDate: `${year - 18}-02-02` });
          input.family.dependants.push({ id: "d3", name: "Sam Novak", birthDate: `${year - 17}-12-31` });
        },
        year,
      );
      expect(spouseSays.askedOf("d1")).toContain("childImpairment");
      expect(spouseSays.askedOf("d3")).toContain("childImpairment");
      // 18 at the end of the year: no line 30500 (Ontario's line 76 for them is reported, not fixed).
      expect(spouseSays.askedOf("d2")).not.toContain("childImpairment");
      // Sam isn't answered yet: no default, so line 30500 waits for it on both returns.
      expect(spouseSays.missingOf("d3")).toEqual(["childImpairment"]);
      for (const personId of ["p1", "p2"]) expect(spouseSays.evaluation.line(personId, "T1.30500").status, personId).toBe("missing");
      // The gate stays on each return.
      expect(spouseSays.asked("p1")).toContain("hasInfirmChildren");
      expect(spouseSays.asked("p2")).toContain("hasInfirmChildren");
    });

    it(`asks who may claim only of a child with an impairment that neither spouse names for line 30400 (${year})`, () => {
      const both = evaluate(named, () => {}, year);
      expect(both.askedOf("d1")).not.toContain("childImpairmentClaim");
      expect(both.askedOf("d2")).not.toContain("childImpairmentClaim");
      expect(evaluate(either, () => {}, year).askedOf("d1")).toContain("childImpairmentClaim");
      const none = evaluate(either, (input) => answer(input, "d1", { childImpairment: false }), year);
      expect(none.askedOf("d1")).not.toContain("childImpairmentClaim");
      expect(none.value("p2", "T1.30500")).toBe("0");
    });

    it(`reopens a year saved with only the count: the questions about each child are unanswered, not a complete $0 (${year})`, () => {
      const before = (input: EngineInput) => {
        input.answers.p1!.infirmChildren = "2";
        dependant(input, "d1").answers = {};
      };
      const { evaluation, missingOf, notes } = evaluate(either, before, year);
      expect(missingOf("d1")).toEqual(["childImpairment"]);
      for (const personId of ["p1", "p2"]) {
        expect(evaluation.line(personId, "T1.30500").status, personId).toBe("missing");
        expect(evaluation.line(personId, "T1.30500").value, personId).toBeNull();
      }
      // The old count is kept, unread, and refuses nothing.
      expect(notes("p1")).toEqual([]);
      const impaired = evaluate(either, (input) => (before(input), answer(input, "d1", { childImpairment: true })), year);
      expect(impaired.missingOf("d1")).toEqual(["childImpairmentClaim"]);
      expect(impaired.evaluation.line("p2", "T1.30500").status).toBe("missing");
    });
  }
});

describe("line 30500: whose return claims it", () => {
  for (const year of [2025, 2026] as const) {
    it(`claims a child either spouse may claim once, on one return, though both say yes (${year})`, () => {
      // The double count of SUG-11519: each spouse answering the question on their own return.
      const { value } = evaluate(either, (input) => (input.answers.p2!.hasInfirmChildren = true), year);
      expect([value("p1", "T1.30500"), value("p2", "T1.30500")]).toEqual(["0", AMOUNT[year]]);
      // In Yukon, line 58189 follows line 30500.
      const yukon = evaluate(
        either,
        (input) => {
          for (const person of input.people) person.province = "YT";
          input.answers.p2!.hasInfirmChildren = true;
        },
        year,
      );
      expect([yukon.value("p1", "YT428.15"), yukon.value("p2", "YT428.15")]).toEqual(["0", AMOUNT[year]]);
    });

    it(`gives a child either may claim to the spouse resident in Canada longer, then the higher net income, then the person preparing (${year})`, () => {
      // Blake has the higher net income: Blake's return.
      const higher = evaluate(either, () => {}, year);
      expect([higher.value("p1", "IC.eitherClaimant"), higher.value("p2", "IC.eitherClaimant")]).toEqual(["2", "2"]);
      expect([higher.value("p1", "T1.30500"), higher.value("p2", "T1.30500")]).toEqual(["0", AMOUNT[year]]);
      // Blake, the higher income, moved to Canada in the year; Ari lived here all year: Ari's return.
      const longer = evaluate(
        either,
        (input) => {
          input.people[1]!.residentAllYear = false;
          Object.assign(input.answers.p2!, { daysResident: "200", nonResidentIncome: "0", nonResidentCanadianIncome: "0" });
        },
        year,
      );
      expect(longer.value("p1", "IC.eitherClaimant")).toBe("1");
      expect(longer.value("p1", "T1.30500")).toBe(AMOUNT[year]);
      expect(longer.value("p2", "IC.count")).toBe("0");
      // Ari, now the higher income, moved to Canada in the year; Blake lived here all year: Blake's, read the same on both
      // returns (1 the person preparing, 2 their spouse or partner).
      const spouseLonger = evaluate(
        either,
        (input) => {
          wages(input, "p1", "70000.00");
          input.people[0]!.residentAllYear = false;
          Object.assign(input.answers.p1!, { daysResident: "200", nonResidentIncome: "0", nonResidentCanadianIncome: "0" });
        },
        year,
      );
      expect([spouseLonger.value("p1", "IC.eitherClaimant"), spouseLonger.value("p2", "IC.eitherClaimant")]).toEqual(["2", "2"]);
      expect([spouseLonger.value("p1", "T1.30500"), spouseLonger.value("p2", "T1.30500")]).toEqual(["0", AMOUNT[year]]);
      // A part-year resident who can claim the full amounts (90% of their income while not resident was from Canada) has
      // an amount as large as a full-year resident's: then the higher net income decides, Blake's.
      const fullAmounts = evaluate(
        either,
        (input) => {
          input.people[1]!.residentAllYear = false;
          Object.assign(input.answers.p2!, { daysResident: "200", nonResidentIncome: "1000", nonResidentCanadianIncome: "1000" });
        },
        year,
      );
      expect(fullAmounts.value("p2", "RES.factor")).toBe("1");
      expect([fullAmounts.value("p1", "T1.30500"), fullAmounts.value("p2", "T1.30500")]).toEqual(["0", AMOUNT[year]]);
      // Equal incomes, both resident all year: the person preparing's.
      const equal = evaluate(either, (input) => sameSlip(input, "p1", "p2"), year);
      expect(equal.value("p1", "T1.23600")).toBe(equal.value("p2", "T1.23600"));
      expect([equal.value("p1", "T1.30500"), equal.value("p2", "T1.30500")]).toEqual([AMOUNT[year], "0"]);
      // With the person preparing's the higher income, theirs.
      const ari = evaluate(either, (input) => wages(input, "p1", "70000.00"), year);
      expect([ari.value("p1", "T1.30500"), ari.value("p2", "T1.30500")]).toEqual([AMOUNT[year], "0"]);
    });

    it(`claims a child on the return the answer names, and on none for Neither (${year})`, () => {
      const self = evaluate(either, (input) => answer(input, "d1", { childImpairmentClaim: "self", childImpairmentSupport: false }), year);
      expect([self.value("p1", "T1.30500"), self.value("p2", "T1.30500")]).toEqual([AMOUNT[year], "0"]);
      const spouse = evaluate(either, (input) => answer(input, "d1", { childImpairmentClaim: "spouse", childImpairmentSupport: false }), year);
      expect([spouse.value("p1", "T1.30500"), spouse.value("p2", "T1.30500")]).toEqual(["0", AMOUNT[year]]);
      const neither = evaluate(either, (input) => answer(input, "d1", { childImpairmentClaim: "neither" }), year);
      expect([neither.value("p1", "T1.30500"), neither.value("p2", "T1.30500")]).toEqual(["0", "0"]);
      expect(neither.askedOf("d1")).not.toContain("childImpairmentSupport");
    });

    it(`gives nothing on this return for a child the spouse or partner may claim when their return isn't prepared here (${year})`, () => {
      // Morgan, single: Ash's claim is the spouse's, and there is no spouse's return. Wren's stays.
      const alone = evaluate(single, (input) => answer(input, "d2", { childImpairmentClaim: "spouse" }), year);
      expect(alone.value("p1", "IC.count")).toBe("1");
      expect(alone.value("p1", "T1.30500")).toBe(AMOUNT[year]);
      expect(alone.notes("p1")).toEqual([]);
      // A married person whose spouse's return isn't prepared here: Spouse gives nothing, Either claims it here.
      const couple = (claim: string) =>
        evaluate(
          "ca-2026/bc-couple-one-return",
          (input) => {
            input.answers.p1!.hasInfirmChildren = true;
            input.family.dependants = [{ id: "d1", name: "Ira Example", birthDate: `${year - 9}-04-04`, answers: { childImpairment: true, childImpairmentClaim: claim } }];
          },
          year,
        );
      expect(couple("spouse").value("p1", "T1.30500")).toBe("0");
      expect(couple("either").value("p1", "T1.30500")).toBe(AMOUNT[year]);
    });

    it(`gives a grandchild named for line 30400 no line 30500, unless they are your child in your custody and control (${year})`, () => {
      const raised = (relation: string) =>
        evaluate(
          single,
          (input) => {
            input.family.dependants = [
              {
                id: "d1",
                name: "Wren Tremblay",
                birthDate: `${year - 10}-01-25`,
                relationship: "other_dependant",
                answers: { eligibleDependantRelation: relation, eligibleDependantInfirm: true, childImpairment: true },
              },
            ];
          },
          year,
        );
      const grandchild = raised("relative");
      expect(grandchild.value("p1", "T1.30500")).toBe("0");
      expect(grandchild.askedOf("d1")).not.toContain("childImpairmentClaim");
      // The infirmity addition goes on line 30400 instead (ITA 118(1)(b), D(A)(II)).
      expect(grandchild.value("d1", "EDD.addition")).toBe("1");
      const child = raised("child");
      expect(child.value("p1", "T1.30500")).toBe(AMOUNT[year]);
      expect(child.value("d1", "EDD.addition")).toBe("0");
    });
  }
});

describe("line 30500: support", () => {
  for (const year of [2025, 2026] as const) {
    it(`asks whether whoever claims is required to pay support for a child claimed without line 30400 for them (${year})`, () => {
      // Self or Spouse: through 118(1)(b.1)(ii), always.
      const self = evaluate(either, (input) => answer(input, "d1", { childImpairmentClaim: "self" }), year);
      expect(self.askedOf("d1")).toContain("childImpairmentSupport");
      expect(self.missingOf("d1")).toEqual(["childImpairmentSupport"]);
      expect(self.evaluation.line("p1", "T1.30500").status).toBe("missing");
      expect(evaluate(either, (input) => answer(input, "d1", { childImpairmentClaim: "spouse" }), year).askedOf("d1")).toContain("childImpairmentSupport");
      // Named for line 30400 by a spouse who takes line 30300 instead: asked.
      const spouseAmount = evaluate(named, (input) => (input.answers.p1!.spouseOrDependant = "spouse"), year);
      expect(spouseAmount.value("p1", "ED.claimed")).toBe("0");
      expect(spouseAmount.askedOf("d1")).toContain("childImpairmentSupport");
      expect(spouseAmount.askedOf("d2")).not.toContain("childImpairmentSupport");
      // The same for the spouse who names a child and takes line 30300 instead.
      const spouseSide = evaluate(named, (input) => (input.answers.p2!.spouseOrDependant = "spouse"), year);
      expect(spouseSide.value("p2", "ED.claimed")).toBe("0");
      expect(spouseSide.askedOf("d2")).toContain("childImpairmentSupport");
      expect(spouseSide.askedOf("d1")).not.toContain("childImpairmentSupport");
      const spouseRefused = evaluate(named, (input) => ((input.answers.p2!.spouseOrDependant = "spouse"), answer(input, "d2", { childImpairmentSupport: true })), year);
      expect(spouseRefused.notes("p2").join("\n")).toContain("Line 30500 for a child you are required to pay support for");
      expect(spouseRefused.notes("p1")).toEqual([]);
      // Claimed on line 30400: not here, where the amount for an eligible dependant asks (ED.scope).
      const claimed = evaluate(single, () => {}, year);
      expect(claimed.askedOf("d1")).not.toContain("childImpairmentSupport");
      expect(claimed.askedOf("d2")).toContain("childImpairmentSupport");
    });

    it(`asks it of a child who lived with both parents only when the spouse whose return claims made support payments (${year})`, () => {
      expect(evaluate(either, () => {}, year).askedOf("d1")).not.toContain("childImpairmentSupport");
      // Ari made support payments, but Blake's return claims: not asked.
      const ari = evaluate(either, (input) => supportPaid(input, "p1"), year);
      expect(ari.askedOf("d1")).not.toContain("childImpairmentSupport");
      const blake = evaluate(either, (input) => supportPaid(input, "p2"), year);
      expect(blake.askedOf("d1")).toContain("childImpairmentSupport");
    });

    it(`refuses the return that would claim it for a child its claimant is required to pay support for, and only that one (${year})`, () => {
      const refusal = "Line 30500 for a child you are required to pay support for depends on exceptions this app doesn't work out yet";
      const self = evaluate(single, (input) => answer(input, "d2", { childImpairmentSupport: true }), year);
      expect(self.evaluation.line("p1", "T1.30500").status).toBe("missing");
      expect(self.notes("p1").join("\n")).toContain(refusal);
      const spouse = evaluate(either, (input) => answer(input, "d1", { childImpairmentClaim: "spouse", childImpairmentSupport: true }), year);
      expect(spouse.notes("p2").join("\n")).toContain(refusal);
      expect(spouse.notes("p1").join("\n")).not.toContain(refusal);
      expect(spouse.value("p1", "T1.30500")).toBe("0");
      const no = evaluate(single, (input) => answer(input, "d2", { childImpairmentSupport: false }), year);
      expect(no.notes("p1")).toEqual([]);
      expect(no.value("p1", "T1.30500")).toBe(year === 2026 ? "5480" : "5374");
    });
  }
});

describe("line 30500: Ontario's tax reduction for children with an impairment", () => {
  it("counts the couple's children with an impairment on the return that claims line 76, whoever claims line 30500 for them", () => {
    // C5 with Lee's income the higher: Lee claims lines 75 and 76 for both children, Wren on Kai's line 30500 and Ash on
    // Lee's.
    const lee = evaluate("ca-2026/on-infirm-children-blended-family-tax-reduction", (input) => {
      const kai = input.slips.find((slip) => slip.person === "p1")!;
      const lees = input.slips.find((slip) => slip.person === "p2")!;
      [kai.boxes, lees.boxes] = [lees.boxes, kai.boxes];
    });
    expect([lee.value("p1", "T1.30500"), lee.value("p2", "T1.30500")]).toEqual(["2740", "2740"]);
    expect([lee.value("p1", "IC.impaired"), lee.value("p2", "IC.impaired")]).toEqual(["2", "2"]);
    expect([lee.value("p1", "ON428.76"), lee.value("p2", "ON428.76")]).toEqual(["0", "1108"]);
    expect([lee.value("p1", "ON428.75"), lee.value("p2", "ON428.75")]).toEqual(["0", "1108"]);
  });
});

describe("line 30500: the message and the printed count", () => {
  it("says on Finish, not on the worksheet, to add the child to the year when no dependant under 18 is in it", () => {
    const words = "Add your child under 18 with an impairment to this year on Profile";
    for (const year of [2025, 2026] as const) {
      const none = evaluate(single, (input) => (input.family.dependants = []), year);
      expect(none.value("p1", "T1.30500")).toBe("0");
      expect(none.evaluation.line("p1", "T1.30500").status).toBe("complete");
      expect(notesOf(none.rules, none.evaluation, "p1", "finish").join("\n")).toContain(words);
      expect(notesOf(none.rules, none.evaluation, "p1", "worksheet").join("\n")).not.toContain(words);
      // Only an adult dependant: the same.
      const adult = evaluate(single, (input) => (input.family.dependants = [{ id: "d1", name: "Wren Tremblay", birthDate: `${year - 20}-01-25` }]), year);
      expect(notesOf(adult.rules, adult.evaluation, "p1", "finish").join("\n")).toContain(words);
      // With a child under 18, nothing to say; nor to someone who answered no.
      const child = evaluate(single, () => {}, year);
      expect(notesOf(child.rules, child.evaluation, "p1", "finish").join("\n")).not.toContain(words);
      const no = evaluate(single, (input) => ((input.family.dependants = []), (input.answers.p1!.hasInfirmChildren = false)), year);
      expect(notesOf(no.rules, no.evaluation, "p1", "finish").join("\n")).not.toContain(words);
    }
  });

  it("prints the number of children on T1 line 30499, beside line 30500, and nothing there without one", () => {
    // 2025 is the year whose CRA forms are out (2026's aren't yet).
    const printed = (change: (input: EngineInput) => void) => {
      const { rules, evaluation } = evaluate(single, change, 2025);
      const t1 = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "T1")!;
      const count = t1.marks.find((mark) => mark.key === "30499");
      return [count?.kind === "count" ? count.text : null, t1.amounts.find((amount) => amount.key === "83")?.value.toString() ?? null];
    };
    expect(printed(() => {})).toEqual(["2", "5374"]);
    expect(printed((input) => answer(input, "d2", { childImpairment: false }))).toEqual(["1", "2687"]);
    expect(printed((input) => (input.answers.p1!.hasInfirmChildren = false))).toEqual([null, null]);
    // A resident of Quebec's T1 (5005-R) too.
    const { rules, evaluation } = evaluate(single, (input) => (input.people[0]!.province = "QC"), 2025);
    const qc = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "T1QC")!;
    expect(qc.marks.find((mark) => mark.key === "30499")).toMatchObject({ kind: "count", text: "2" });
  });
});
