import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Two deductions that tested a spouse on December 31 where the law tests the home and the time in the year (SUG-11566;
// incident SUG-11519, rows G and E; figures, SUG-11526 sections G and E):
// - The northern residents deduction's additional amount (Form T2222, Step 2) is for the days no one else living in the
//   home claims the basic amount (ITA 110.7(1)(b)(ii)(B); T2222, "Claim per household"). A couple both in the North is
//   asked where they lived (northernSpouseHome, on the return that would claim both amounts), and northernHome is read
//   for them too.
// - Child care's supporting person (ITA 63(3); Form T778, page 1) is a spouse or partner who lived with the taxpayer at
//   some time in the year and in the 60 days after it (childCareLivedTogether, asked on each return that entered child
//   care); any other supporting person (childCareOtherSupporter) is refused. Ontario's CARE credit counts the supporting
//   person's income only when they were resident in Ontario on December 31 (Taxation Act, 2007, 103.0.2(1)).
// The golden cases of ca-2026 (nt-couple-northern-adult-child, on-child-care-separated-no-supporting-person) hold the
// amounts; this file checks the refusals, who is asked, the defaults and both years. Fictional people.

/** Ash ($68,000) and Bay ($30,000), Yellowknife, 365 days each in one home where their adult child claims (C5). */
const northern = "ca-2026/nt-couple-northern-adult-child";
/** Alex ($6,000 of child care) and Sam ($2,000), Ontario, married on December 31 but apart, not together again (C6). */
const apart = "ca-2026/on-child-care-separated-no-supporting-person";
/** Alex and Sam, Newfoundland and Labrador: only Sam's return enters child care ($2,000). */
const oneReturn = "ca-2026/nl-young-family";
/** A single parent in New Brunswick with $3,000 of child care. */
const single = "ca-2026/nb-single-parent";
/** An Ontario couple: Sam (p2), with the lower income, claims the child care and the CARE credit. */
const ontario = "ca-2026/young-family-on";

const NORTH_REFUSAL = "Northern residents deductions for spouses who lived together on only some of their days in the North aren't worked out by this app yet (Form T2222)";
const CARE_REFUSAL = "Child care shared with another supporting person of the child isn't worked out by this app yet (Form T778, page 1 and Part C)";
const NEW_QUESTIONS = ["northernSpouseHome", "childCareLivedTogether", "childCareOtherSupporter"];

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
  const missing = (personId: string) => person(personId).missing.map((each) => each.question);
  const notes = (personId: string) => person(personId).unhandled;
  const value = (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null;
  /** Each new question a return asks is one its card shows: its askedWhen line isn't zero there (ModuleStep's partApplies). */
  const cardAgrees = (personId: string) => {
    for (const id of NEW_QUESTIONS) {
      const when = rules.questions.get(id)!.askedWhen as { line: string };
      const shown = evaluation.line(personId, when.line).value?.toString() !== "0";
      if (asked(personId).includes(id)) expect(shown, `${personId} ${id}`).toBe(true);
    }
  };
  /** What stops a return from printing, as Finish lists it, with the other return of the couple. */
  const blockers = (personId: string) => {
    const other = result.people.find((each) => each.personId !== personId);
    const year = { rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] };
    return printBlockers(year, person(personId), other ? { name: "Spouse", result: other } : undefined).map((blocker) => blocker.text);
  };
  return { rules, input, evaluation, asked, estimated, missing, notes, value, blockers, cardAgrees };
}

const answer = (input: EngineInput, personId: string, answers: Record<string, string | boolean>) => Object.assign(input.answers[personId]!, answers);
const unanswer = (input: EngineInput, personId: string, ...ids: string[]) => {
  for (const id of ids) delete input.answers[personId]![id];
};
const wages = (input: EngineInput, personId: string, amount: string) => {
  input.slips.find((slip) => slip.person === personId)!.boxes["14"] = amount;
};
/** The year with the person preparing alone, their spouse's return not prepared here. */
const spouseNotPrepared = (input: EngineInput, spouseNetIncome: string) => {
  input.people = input.people.filter((each) => each.id === "p1");
  delete input.answers.p2;
  input.slips = input.slips.filter((slip) => slip.person === "p1");
  input.answers.p1!.spouseNetIncome = spouseNetIncome;
};

describe("the northern residents deduction in a couple's home (Form T2222)", () => {
  for (const year of [2025, 2026] as const) {
    it(`gives neither spouse the additional amount when someone else in their one home claims the basic amount (${year})`, () => {
      const home = evaluate(northern, () => {}, year);
      for (const personId of ["p1", "p2"]) {
        expect([home.value(personId, "T2222.1"), home.value(personId, "T2222.2")], personId).toEqual(["4015", "0"]);
        expect(home.notes(personId), personId).toEqual([]);
      }
      // No one else claims: one spouse claims both amounts for the home, as before.
      const alone = evaluate(northern, (input) => ["p1", "p2"].forEach((id) => answer(input, id, { northernHome: "alone" })), year);
      expect([alone.value("p1", "T2222.1"), alone.value("p1", "T2222.2"), alone.value("p1", "T1.25500")]).toEqual(["4015", "4015", "8030"]);
      expect([alone.value("p2", "T2222.1"), alone.value("p2", "T2222.2"), alone.value("p2", "T1.25500")]).toEqual(["0", "0", "0"]);
      // Either spouse saying someone else claims takes it from both.
      const spouseSays = evaluate(northern, (input) => answer(input, "p1", { northernHome: "alone" }), year);
      for (const personId of ["p1", "p2"]) expect(spouseSays.value(personId, "T2222.2"), personId).toBe("0");
    });

    it(`gives each spouse both amounts for their own home when they lived in separate homes (${year})`, () => {
      const separate = evaluate(northern, (input) => ["p1", "p2"].forEach((id) => answer(input, id, { northernSpouseHome: "separate", northernHome: "alone" })), year);
      expect([separate.value("p1", "T2222.1"), separate.value("p1", "T2222.2"), separate.value("p1", "T1.25500")]).toEqual(["4015", "4015", "8030"]);
      // Bay's deduction is held to 20% of net income.
      expect([separate.value("p2", "T2222.1"), separate.value("p2", "T2222.2"), separate.value("p2", "T1.25500")]).toEqual(["4015", "4015", "5947"]);
      expect(separate.value("p1", "NRD.shared")).toBe("0");
      // Each home on its own: Bay's says someone else claims, so only Bay's additional amount goes.
      const shared = evaluate(northern, (input) => {
        answer(input, "p1", { northernSpouseHome: "separate", northernHome: "alone" });
        answer(input, "p2", { northernHome: "shared" });
      }, year);
      expect([shared.value("p1", "T2222.2"), shared.value("p2", "T2222.1"), shared.value("p2", "T2222.2")]).toEqual(["4015", "4015", "0"]);
      // Separate homes with different days: each claims for their own days.
      const days = evaluate(northern, (input) => {
        answer(input, "p1", { northernSpouseHome: "separate", northernHome: "alone" });
        answer(input, "p2", { northernHome: "alone", northernDays: "200" });
      }, year);
      expect([days.value("p2", "T2222.1"), days.value("p2", "T2222.2")]).toEqual(["2200", "2200"]);
    });

    it(`refuses both returns for some days together and some apart (${year})`, () => {
      const some = evaluate(northern, (input) => answer(input, "p1", { northernSpouseHome: "some" }), year);
      for (const personId of ["p1", "p2"]) {
        expect(some.blockers(personId), personId).toContain(NORTH_REFUSAL);
        expect(some.notes(personId), personId).toContain(NORTH_REFUSAL);
        expect(some.value(personId, "T1.25500"), personId).toBeNull();
      }
    });

    it(`refuses both returns for one home on days that differ (${year})`, () => {
      const days = evaluate(northern, (input) => answer(input, "p2", { northernDays: "200" }), year);
      for (const personId of ["p1", "p2"]) {
        expect(days.notes(personId), personId).toContain(NORTH_REFUSAL);
        expect(days.value(personId, "T1.25500"), personId).toBeNull();
      }
      // The same days, not just as many: equal counts are taken as the same days, as the answer says.
      expect(evaluate(northern, () => {}, year).notes("p1")).toEqual([]);
    });
  }

  it("asks where they lived on the return that would claim both amounts, for both, with no default", () => {
    const unanswered = evaluate(northern, (input) => ["p1", "p2"].forEach((id) => unanswer(input, id, "northernSpouseHome")));
    expect(unanswered.asked("p1")).toContain("northernSpouseHome");
    expect(unanswered.asked("p2")).not.toContain("northernSpouseHome");
    expect(unanswered.missing("p1")).toContain("northernSpouseHome");
    for (const personId of ["p1", "p2"]) expect(unanswered.value(personId, "T1.25500"), personId).toBeNull();
    expect([unanswered.value("p1", "NRD.spouseHomeAsked"), unanswered.value("p2", "NRD.spouseHomeAsked")]).toEqual(["1", "0"]);
    unanswered.cardAgrees("p1");
    // Bay's answer is the one read once Bay has the higher net income.
    const bay = evaluate(northern, (input) => {
      wages(input, "p2", "90000.00");
      unanswer(input, "p1", "northernSpouseHome");
    });
    expect(bay.asked("p2")).toContain("northernSpouseHome");
    expect(bay.asked("p1")).not.toContain("northernSpouseHome");
    expect([bay.value("p1", "T2222.1"), bay.value("p2", "T2222.1")]).toEqual(["4015", "4015"]);
  });

  it("reads the person preparing's answer when the net incomes are equal, and the higher income's otherwise", () => {
    // Equal incomes: Ash, the person preparing, would claim both amounts; Bay's answer, if any, isn't read.
    const equal = evaluate(northern, (input) => {
      input.slips.find((slip) => slip.person === "p2")!.boxes = { ...input.slips.find((slip) => slip.person === "p1")!.boxes };
      answer(input, "p2", { northernSpouseHome: "some" });
    });
    expect(equal.value("p1", "T1.23600")).toBe(equal.value("p2", "T1.23600"));
    expect(equal.asked("p1")).toContain("northernSpouseHome");
    expect(equal.asked("p2")).not.toContain("northernSpouseHome");
    for (const personId of ["p1", "p2"]) expect(equal.notes(personId), personId).toEqual([]);
    // Bay with the higher income, in separate homes by Bay's answer: each claims for their own home.
    const separate = evaluate(northern, (input) => {
      wages(input, "p2", "90000.00");
      answer(input, "p1", { northernSpouseHome: "some", northernHome: "alone" });
      answer(input, "p2", { northernSpouseHome: "separate", northernHome: "alone" });
    });
    for (const personId of ["p1", "p2"]) expect([separate.value(personId, "T2222.1"), separate.value(personId, "T2222.2")], personId).toEqual(["4015", "4015"]);
  });

  it("asks nothing new when only one spouse lived in the North, or of someone alone", () => {
    const one = evaluate(northern, (input) => answer(input, "p2", { hasNorthernResidence: false }));
    for (const personId of ["p1", "p2"]) expect(one.asked(personId), personId).not.toContain("northernSpouseHome");
    expect(one.asked("p1")).toContain("northernHome");
    expect([one.value("p1", "T2222.1"), one.value("p1", "T2222.2")]).toEqual(["4015", "0"]);
    expect(one.value("p1", "NRD.spouseHomeAsked")).toBe("0");
    // A spouse whose return isn't prepared here: the person's own home, as before.
    const elsewhere = evaluate(northern, (input) => spouseNotPrepared(input, "29735"));
    expect(elsewhere.asked("p1")).not.toContain("northernSpouseHome");
    expect([elsewhere.value("p1", "T2222.1"), elsewhere.value("p1", "T2222.2")]).toEqual(["4015", "0"]);
    const singleParent = evaluate("ca-2026/nt-single-parent");
    expect(singleParent.asked("p1")).not.toContain("northernSpouseHome");
  });

  it("asks each spouse about others in the home once the first says no one else claims", () => {
    const first = evaluate(northern, (input) => answer(input, "p1", { northernHome: "alone" }));
    expect(first.asked("p1")).toContain("northernHome");
    expect(first.asked("p2")).toContain("northernHome");
    // The first saying someone else claims settles it: the other isn't asked.
    expect(evaluate(northern).asked("p2")).not.toContain("northernHome");
  });

  it("has the couple check the others in the home on both returns, where an answer saved before may have counted each other", () => {
    // northernHome wasn't read for a couple both prepared here before, and its help didn't say not to count each other:
    // the question asked anew for the couple sends them back to it, on both returns.
    for (const year of [2025, 2026] as const) {
      const help = rulesFor("ca", year)!.questions.get("northernSpouseHome")!.help!;
      expect(help, String(year)).toContain(`check "Others in your home claiming it" on both of your returns`);
    }
  });
});

describe("child care's supporting person (Form T778, page 1)", () => {
  for (const year of [2025, 2026] as const) {
    it(`gives each spouse what they paid when they didn't live together in the year and the 60 days after (${year})`, () => {
      const apartCase = evaluate(apart, () => {}, year);
      expect([apartCase.value("p1", "CC.supporting"), apartCase.value("p2", "CC.supporting")]).toEqual(["0", "0"]);
      expect([apartCase.value("p1", "T1.21400"), apartCase.value("p2", "T1.21400")]).toEqual(["6000", "2000"]);
      // Living together, the lower income claims what both paid, as before.
      const together = evaluate(apart, (input) => ["p1", "p2"].forEach((id) => answer(input, id, { childCareLivedTogether: "yes" })), year);
      expect([together.value("p1", "T1.21400"), together.value("p2", "T1.21400")]).toEqual(["0", "8000"]);
      expect(together.value("p2", "ON479A.supporting")).toBe(together.value("p1", "ON479A.4"));
    });

    it(`refuses both returns when the two returns' answers differ, until they agree (${year})`, () => {
      // One of the two answers is wrong, and either way of reading them can give a deduction the truth denies: taking no
      // supporting person lets the higher income deduct what it paid, taking one lets the lower income deduct both.
      const refusal = `Your two returns answer differently whether you and your spouse or partner lived together at some time in ${year} and again in the first 60 days of ${year + 1} (Form T778, page 1). Give the same answer on both`;
      for (const [alex, sam] of [["yes", "no"], ["no", "yes"]]) {
        const differ = evaluate(apart, (input) => {
          answer(input, "p1", { childCareLivedTogether: alex! });
          answer(input, "p2", { childCareLivedTogether: sam! });
        }, year);
        for (const personId of ["p1", "p2"]) {
          expect(differ.notes(personId), `${alex}, ${sam}: ${personId}`).toContain(refusal);
          expect(differ.value(personId, "T1.21400"), `${alex}, ${sam}: ${personId}`).toBeNull();
        }
      }
      // A return not answered yet takes Yes as an estimate, so against the other's No it is refused until it is answered.
      const unanswered = evaluate(apart, (input) => unanswer(input, "p1", "childCareLivedTogether"), year);
      expect(unanswered.estimated("p1")).toContain("childCareLivedTogether");
      expect(unanswered.notes("p1")).toContain(refusal);
      expect(unanswered.notes("p2")).toContain(refusal);
    });

    it(`keeps the sharing when child care is entered on one return only, which alone is asked (${year})`, () => {
      const today = evaluate(oneReturn, () => {}, year);
      const unanswered = evaluate(oneReturn, (input) => unanswer(input, "p2", "childCareLivedTogether", "childCareOtherSupporter"), year);
      for (const id of ["childCareLivedTogether", "childCareOtherSupporter"]) {
        expect(unanswered.asked("p2"), id).toContain(id);
        expect(unanswered.asked("p1"), id).not.toContain(id);
        expect(unanswered.estimated("p2"), id).toContain(id);
      }
      unanswered.cardAgrees("p2");
      for (const personId of ["p1", "p2"]) {
        expect(unanswered.value(personId, "CC.supporting"), personId).toBe("1");
        expect(unanswered.value(personId, "T1.21400"), personId).toBe(today.value(personId, "T1.21400"));
        expect(unanswered.evaluation.line(personId, "T1.21400").status, personId).toBe("estimate");
      }
      expect(today.value("p2", "T1.21400")).not.toBe("0");
      // Sam saying they didn't live together: Sam claims only what Sam paid, Alex nothing.
      const no = evaluate(oneReturn, (input) => answer(input, "p2", { childCareLivedTogether: "no" }), year);
      expect([no.value("p1", "CC.supporting"), no.value("p2", "CC.supporting")]).toEqual(["0", "0"]);
      expect([no.value("p1", "T1.21400"), no.value("p2", "CC.expenses")]).toEqual(["0", "2000"]);
    });

    it(`counts the spouse's children with the disability tax credit only when the spouse is a supporting person (${year})`, () => {
      // Sam's return entered child care and says Jamie (under 7) has the disability tax credit: $11,000, not $8,000.
      const shared = evaluate(oneReturn, (input) => answer(input, "p2", { childCareDisabledUnder7: "1" }), year);
      for (const personId of ["p1", "p2"]) expect([shared.value(personId, "T778.1"), shared.value(personId, "T778.2")], personId).toEqual(["0", "11000"]);
      // Not a supporting person: Alex's return, which entered none, keeps its own limits.
      const apartCase = evaluate(oneReturn, (input) => answer(input, "p2", { childCareDisabledUnder7: "1", childCareLivedTogether: "no" }), year);
      expect([apartCase.value("p1", "T778.1"), apartCase.value("p1", "T778.2")]).toEqual(["8000", "0"]);
      expect([apartCase.value("p2", "T778.1"), apartCase.value("p2", "T778.2")]).toEqual(["0", "11000"]);
    });

    it(`refuses child care shared with another supporting person, with a spouse or without (${year})`, () => {
      // With a supporting spouse, both returns: the couple's claim reads what each return entered, so the other return
      // isn't worked out either, and names the refusal on the spouse's return.
      const couple = evaluate(oneReturn, (input) => answer(input, "p2", { childCareOtherSupporter: "yes" }), year);
      expect(couple.notes("p2")).toContain(CARE_REFUSAL);
      expect(couple.blockers("p1")).toContain(`Spouse's return: ${CARE_REFUSAL}`);
      for (const personId of ["p1", "p2"]) expect(couple.value(personId, "T1.21400"), personId).toBeNull();
      // Spouses who aren't each other's supporting person: only the return that says so.
      const apartCase = evaluate(apart, (input) => answer(input, "p1", { childCareOtherSupporter: "yes" }), year);
      expect(apartCase.notes("p1")).toContain(CARE_REFUSAL);
      expect(apartCase.notes("p2")).not.toContain(CARE_REFUSAL);
      expect(apartCase.value("p2", "T1.21400")).toBe("2000");
      // A single parent.
      const alone = evaluate(single, (input) => answer(input, "p1", { childCareOtherSupporter: "yes" }), year);
      expect(alone.notes("p1")).toContain(CARE_REFUSAL);
      expect(alone.value("p1", "T1.21400")).toBeNull();
    });
  }

  it("asks about another supporting person only with child care over $0, and about living together only of a spouse on December 31", () => {
    const alone = evaluate(single, (input) => unanswer(input, "p1", "childCareOtherSupporter"));
    expect(alone.asked("p1")).toContain("childCareOtherSupporter");
    expect(alone.asked("p1")).not.toContain("childCareLivedTogether");
    expect(alone.estimated("p1")).toContain("childCareOtherSupporter");
    expect(alone.value("p1", "HH.partner")).toBe("0");
    alone.cardAgrees("p1");
    const nothingPaid = evaluate(single, (input) => {
      unanswer(input, "p1", "childCareOtherSupporter");
      answer(input, "p1", { childCareExpenses: "0" });
      input.slips = input.slips.filter((slip) => slip.type !== "CHILDCARE");
    });
    expect(nothingPaid.asked("p1")).not.toContain("childCareOtherSupporter");
    expect(nothingPaid.value("p1", "CC.paid")).toBe("0");
    // No child care on the return: neither is asked, of a single person or of a spouse.
    const none = evaluate(single, (input) => answer(input, "p1", { hasChildCare: false }));
    for (const id of ["childCareLivedTogether", "childCareOtherSupporter"]) expect(none.asked("p1"), id).not.toContain(id);
    const couple = evaluate(oneReturn, (input) => answer(input, "p2", { hasChildCare: false }));
    for (const personId of ["p1", "p2"]) {
      for (const id of ["childCareLivedTogether", "childCareOtherSupporter"]) expect(couple.asked(personId), `${personId} ${id}`).not.toContain(id);
    }
  });

  it("takes a spouse whose return isn't prepared here as the supporting person only if they lived together", () => {
    const yes = evaluate(apart, (input) => {
      spouseNotPrepared(input, "36000");
      answer(input, "p1", { childCareLivedTogether: "yes" });
    });
    // Alex has the higher income: the spouse claims, and Alex only Part C (none here).
    expect([yes.value("p1", "CC.supporting"), yes.value("p1", "T1.21400"), yes.value("p1", "ON479A.supporting")]).toEqual(["1", "0", "36000"]);
    const no = evaluate(apart, (input) => spouseNotPrepared(input, "36000"));
    expect([no.value("p1", "CC.supporting"), no.value("p1", "T1.21400"), no.value("p1", "ON479A.supporting")]).toEqual(["0", "6000", "0"]);
    expect(no.value("p1", "ON479A.8")).toBe("2820");
  });

  it("leaves a supporting person resident outside Ontario on December 31 out of the CARE credit's family income", () => {
    const today = evaluate(ontario);
    expect(today.value("p2", "ON479A.supporting")).not.toBe("0");
    const elsewhere = evaluate(ontario, (input) => (input.people.find((each) => each.id === "p1")!.province = "NB"));
    expect(elsewhere.value("p2", "CC.supporting")).toBe("1");
    expect(elsewhere.value("p2", "ON479A.supporting")).toBe("0");
    expect(elsewhere.value("p2", "ON479A.5")).toBe(elsewhere.value("p2", "ON479A.4"));
  });

  it("doesn't offer Part C's weeks to a couple apart at the end of the year who got back together: they were separated, and refused", () => {
    for (const year of [2025, 2026] as const) {
      const rules = rulesFor("ca", year)!;
      expect(rules.questions.get("childCareSpouseWeeks")!.ask, String(year)).toBe("Weeks they were a full-time student, infirm or in prison");
      expect(rules.questions.get("childCareSpouseUnable")!.help, String(year)).toContain(`you were separated on December 31, even if you got back together in ${year + 1}`);
      expect(rules.questions.get("childCareOtherSupporter")!.help, String(year)).toContain("This includes a spouse or partner you had separated from and lived with again.");
    }
  });

  it("says in the spouse's net income help that a spouse not prepared here is taken as resident in Ontario for CARE", () => {
    for (const year of [2025, 2026] as const) {
      const help = rulesFor("ca", year)!.questions.get("spouseNetIncome")!.help!;
      expect(help, String(year)).toContain("childcare access and relief from expenses (CARE) credit, they are taken as resident in Ontario");
      expect(help, String(year)).toContain(`if they lived elsewhere on December 31, ${year}, your CARE credit may be too low`);
    }
  });
});
