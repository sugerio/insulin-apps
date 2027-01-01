import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints, type FoundHint } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Pension income splitting (Form T1032) in a year the couple weren't married or common-law partners all year, when
// either wasn't a resident of Canada on December 31, and with a late spouse's final return (SUG-11552; figures,
// SUG-11525). The golden cases of ca-2026 hold the amounts; this file checks who is asked what, the refusals, and that
// 2025, which 2026 extends, takes the same rule. Fictional people.

const SPLIT_QUESTIONS = ["pensionSplitPartYear", "pensionSplitMonths", "pensionSplitLeftCanada"];
const LATE_SPOUSE = "pensionSplitLateSpouse";

function evaluate(name: string, change: (input: EngineInput) => void = () => {}, year = 2026) {
  const input = structuredClone(goldenInput(name));
  input.year = year;
  change(input);
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const result = evaluation.result();
  const person = (personId: string) => result.people.find((each) => each.personId === personId)!;
  const asked = (personId: string) => person(personId).questions;
  const line = (personId: string, id: string) => evaluation.line(personId, id);
  const value = (personId: string, id: string) => line(personId, id).value?.toString() ?? null;
  return { input, evaluation, result, person, asked, line, value };
}

/** Morgan, 68, and Jamie, 63, in Ontario, married on July 11, 2026 (G1 of the figures): Morgan splits $39,400. */
const married = "ca-2026/pension-split-married-in-year-on";
/** The same couple of Rowan and Ellis, Ellis moved to Canada on April 1, 2026: Rowan splits $30,000. */
const arrived = "ca-2026/pension-split-spouse-arrived-on";
/** Pat, 72, in Ontario, widowed in 2026 (G5). */
const widowed = "ca-2026/pension-split-with-late-spouse-refused-on";

const withoutSplitAnswers = (input: EngineInput) => {
  for (const answers of Object.values(input.answers)) for (const id of [...SPLIT_QUESTIONS, LATE_SPOUSE]) delete answers[id];
};
const noSplit = (input: EngineInput) => {
  withoutSplitAnswers(input);
  delete input.answers.p1!.pensionSplit;
};

describe("pension income splitting: who is asked", () => {
  for (const year of [2025, 2026]) {
    it(`asks a couple who split nothing none of the split's questions, also when one of them moved to Canada (${year})`, () => {
      for (const name of [married, arrived]) {
        const { asked } = evaluate(name, noSplit, year);
        for (const personId of ["p1", "p2"]) for (const id of [...SPLIT_QUESTIONS, LATE_SPOUSE]) expect(asked(personId), `${name} ${personId}`).not.toContain(id);
      }
    });

    it(`asks the spouse who splits whether they were married or partners all year, and the months only after a yes (${year})`, () => {
      // Unanswered: the whole half, as an estimate, and no months.
      const unanswered = evaluate(married, withoutSplitAnswers, year);
      expect(unanswered.asked("p1")).toContain("pensionSplitPartYear");
      expect(unanswered.asked("p1")).not.toContain("pensionSplitMonths");
      expect(unanswered.asked("p2")).not.toContain("pensionSplitPartYear");
      expect(unanswered.value("p1", "T1.21000")).toBe("39400");
      expect(unanswered.line("p1", "T1.21000").status).toBe("estimate");
      // No: all 12 months, no months asked.
      const no = evaluate(married, (input) => (withoutSplitAnswers(input), (input.answers.p1!.pensionSplitPartYear = false)), year);
      expect(no.asked("p1")).not.toContain("pensionSplitMonths");
      expect([no.value("p1", "PEN.splitMonths"), no.value("p1", "PEN.splitMax"), no.value("p1", "T1.21000")]).toEqual(["12", "40000", "39400"]);
      expect(no.line("p1", "T1.21000").status).toBe("complete");
      // Yes: the months are asked, and nothing is worked out with the split until they are given.
      const yes = evaluate(married, (input) => (withoutSplitAnswers(input), (input.answers.p1!.pensionSplitPartYear = true)), year);
      expect(yes.asked("p1")).toContain("pensionSplitMonths");
      expect(yes.person("p1").missing.map((each) => each.question)).toContain("pensionSplitMonths");
      expect(yes.line("p1", "T1.21000").status).toBe("missing");
      expect(yes.line("p2", "T1.11600").status).toBe("missing");
      // 6 months: $80,000 x 6/12 x 50% (Form T1032, line 18), in 2025 as in 2026.
      const six = evaluate(married, () => {}, year);
      expect([six.value("p1", "PEN.splitMax"), six.value("p1", "T1.21000"), six.value("p2", "T1.11600")]).toEqual(["20000", "20000", "20000"]);
    });

    it(`asks the spouse who splits whether either of them wasn't a resident on December 31 only when one wasn't one all year (${year})`, () => {
      // The law's test is residence on December 31 (Form T1032): a spouse who lived outside Canada all year never
      // stopped being a resident, and must still answer Yes (SUG-12824, M1).
      expect(rulesFor("ca", year)!.questions.get("pensionSplitLeftCanada")!.ask).toBe(
        `You or your spouse or partner weren't resident in Canada for income tax purposes on December 31, ${year}`,
      );
      const allYear = evaluate(married, withoutSplitAnswers, year);
      for (const personId of ["p1", "p2"]) expect(allYear.asked(personId)).not.toContain("pensionSplitLeftCanada");
      const partYear = evaluate(arrived, withoutSplitAnswers, year);
      expect(partYear.asked("p1")).toContain("pensionSplitLeftCanada");
      expect(partYear.asked("p2")).not.toContain("pensionSplitLeftCanada");
      // Moved to Canada: the split stands.
      expect(evaluate(arrived, () => {}, year).value("p1", "T1.21000")).toBe("30000");
    });

    it(`refuses the split when either spouse wasn't a resident on December 31, whichever of them it was (${year})`, () => {
      const reason = `Pension income can be split only when both of you were residents of Canada on December 31, ${year} (Form T1032). Undo the split to prepare these returns without it`;
      for (const who of ["p1", "p2"]) {
        const left = evaluate(
          arrived,
          (input) => {
            for (const person of input.people) person.residentAllYear = person.id !== who;
            input.answers.p1!.pensionSplitLeftCanada = true;
          },
          year,
        );
        expect(left.person("p1").unhandled, who).toEqual([reason]);
        expect(left.value("p1", "T1.21000"), who).toBeNull();
        expect(left.value("p2", "T1.11600"), who).toBeNull();
      }
    });

    it(`asks someone widowed on December 31, and no one else, whether they split with the late spouse's final return (${year})`, () => {
      expect(evaluate(widowed, withoutSplitAnswers, year).asked("p1")).toContain(LATE_SPOUSE);
      for (const status of ["single", "divorced", "separated"]) {
        const other = evaluate(widowed, (input) => (withoutSplitAnswers(input), (input.family.maritalStatus = status)), year);
        expect(other.asked("p1"), status).not.toContain(LATE_SPOUSE);
      }
      // A survivor who married again in the year is married on December 31: not asked.
      const remarried = evaluate(married, withoutSplitAnswers, year);
      for (const personId of ["p1", "p2"]) expect(remarried.asked(personId)).not.toContain(LATE_SPOUSE);
      // No: the return is worked out as before.
      const no = evaluate(widowed, (input) => (input.answers.p1!.pensionSplitLateSpouse = false), year);
      expect(no.person("p1").unhandled).toEqual([]);
      expect(no.line("p1", "T1.43500").status).toBe("complete");
    });
  }

  it("refuses a split with a late spouse's final return in Quebec, naming Schedule Q, and works out neither return", () => {
    const inQuebec = (split: boolean) => (input: EngineInput) => {
      input.people[0]!.province = "QC";
      // Living apart from the late spouse because of a breakdown when they died (qcSpouseDiedInYear No, SUG-11578), so the
      // TP-1 counts no spouse, and only the split refuses it.
      // At 72 with no spouse, the senior assistance credit asks its status condition (SUG-11606).
      Object.assign(input.answers.p1!, { qcForestProducer: false, cryptoHeld: false, pensionSplitLateSpouse: split, qcSpouseDiedInYear: false, qcSeniorAssistanceStatus: "yes" });
      input.slips.push({ id: "s2", person: "p1", type: "RL2", issuer: "Lakeside Municipal Pension Plan", boxes: { A: "45000", J: "6000" } });
    };
    const quebec = evaluate(widowed, inQuebec(true));
    expect(quebec.person("p1").unhandled).toEqual([
      "A split of pension income with the final return of a spouse or common-law partner who died in 2026 (Form T1032) isn't prepared by this app yet. The split goes on both returns, and this app doesn't prepare the final return, nor Revenu Québec's Schedule Q with it",
    ]);
    // The TP-1's balance reads the federal return, so it isn't worked out either; with a no, both are.
    expect([quebec.value("p1", "T1.43500"), quebec.value("p1", "TP1.478"), quebec.value("p1", "TP1.479")]).toEqual([null, null, null]);
    const no = evaluate(widowed, inQuebec(false));
    expect(no.person("p1").unhandled).toEqual([]);
    for (const id of ["T1.43500", "TP1.478", "TP1.479"]) expect(no.line("p1", id).status, id).toBe("complete");
  });
});

describe("pension income splitting: the hint", () => {
  it("offers the whole half before the months are asked, and says the split is limited to them", () => {
    const input = structuredClone(goldenInput(married));
    noSplit(input);
    const hint = findHints(rulesFor("ca", 2026)!, input).find((each) => each.id === "pensionSplit" && each.personId === "p1");
    // Net incomes $88,800 and $10,000: half the difference, $39,400, under the $40,000 half.
    expect(hint).toMatchObject({ amount: { value: "39400" } });
    expect(hint!.text).toContain("If you married or became common-law partners in 2026, the split is limited to the months you were.");
  });

  // An undo of the split sets its answer back as it was (server/lib/hints.ts, undo): unset, or 0.
  const undone = (months: string | undefined, before: string | undefined) => (input: EngineInput) => {
    if (months === undefined) delete input.answers.p1!.pensionSplitMonths;
    else input.answers.p1!.pensionSplitMonths = months;
    if (before === undefined) delete input.answers.p1!.pensionSplit;
    else input.answers.p1!.pensionSplit = before;
  };
  const offered = (input: EngineInput) => findHints(rulesFor("ca", 2026)!, input).find((each) => each.id === "pensionSplit" && each.personId === "p1");
  const accepted = (input: EngineInput, hint: FoundHint) => {
    for (const change of hint.change) input.answers[change.personId]![change.question] = change.value;
  };

  it("is offered again after an undo when the months weren't given, its saving the least any of the months gives (SUG-12850)", () => {
    for (const before of [undefined, "0"]) {
      const { input } = evaluate(married, undone(undefined, before));
      // A Yes to pensionSplitPartYear, no months: the whole half, its saving the least that any of 1 to 12 months gives
      // (here one month's).
      const hint = offered(input);
      expect(hint, String(before)).toMatchObject({ amount: { value: "39400" }, effect: "862.56", change: [{ personId: "p1", question: "pensionSplit", value: "39400" }] });
      // Accepted: the gate and the months are asked again, and nothing is worked out with the split until they are
      // given.
      accepted(input, hint!);
      const evaluation = new Evaluation(rulesFor("ca", 2026)!, input);
      const p1 = evaluation.result().people.find((each) => each.personId === "p1")!;
      expect(p1.questions).toEqual(expect.arrayContaining(["pensionSplitPartYear", "pensionSplitMonths"]));
      expect(p1.missing.map((each) => each.question)).toContain("pensionSplitMonths");
      expect(evaluation.line("p1", "T1.21000").status).toBe("missing");
    }
  });

  it("offers no saving with the months blank that some of the months would turn into a cost", () => {
    // Alex and Sam (on-senior-care-couple), Alex's pension $30,000: split for 1 to 5 months, the $15,000 election saves
    // $100; from 7 months, the larger split costs the couple an income-tested credit, more than it saves.
    const care = (months: string | undefined) => (input: EngineInput) => {
      input.slips.find((slip) => slip.id === "s3")!.boxes["016"] = "30000";
      for (const id of ["pensionSplit", ...SPLIT_QUESTIONS]) delete input.answers.p1![id];
      input.answers.p1!.pensionSplitPartYear = true;
      if (months !== undefined) input.answers.p1!.pensionSplitMonths = months;
    };
    const careHint = (months: string | undefined) =>
      findHints(rulesFor("ca", 2026)!, evaluate("ca-2026/on-senior-care-couple", care(months)).input).find((each) => each.id === "pensionSplit" && each.personId === "p1");
    expect(careHint(undefined)).toBeUndefined();
    expect(careHint("4")).toMatchObject({ amount: { value: "15000" }, effect: "100" });
    expect(careHint("8")).toBeUndefined();
  });

  it("works the saving out with the months given after an undo, and deducts only their share once accepted", () => {
    const { input } = evaluate(married, undone("6", undefined));
    const hint = offered(input);
    // The whole half is offered; the saving is the split's at 6 months, $80,000 x 6/12 x 50%.
    expect(hint).toMatchObject({ amount: { value: "39400" }, effect: "2955.47" });
    accepted(input, hint!);
    const evaluation = new Evaluation(rulesFor("ca", 2026)!, input);
    expect(evaluation.line("p1", "T1.21000").value?.toString()).toBe("20000");
    expect(evaluation.line("p1", "T1.21000").status).toBe("complete");
  });
});
