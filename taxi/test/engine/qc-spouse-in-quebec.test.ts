import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Quebec's work premium counts a spouse only when they were resident in Quebec at the end of December 31 (Taxation Act
// s. 1029.8.116.1, eligible spouse; TP-1 guide, line 456), and the amounts for a person living alone follow their own
// schedule's test: Schedule B line 20 for each spouse who lived alone, whatever the marital status (s. 752.0.7.4; guide,
// line 361), and Schedule D line 12 by its own question (s. 1029.8.116.16). Rules 2026 shares with 2025. Taxi Tax
// Analyst's figures for SUG-11527, sections + and K; Taxi Lead's decisions on SUG-11579. The amounts are the golden
// cases' (test/golden/ca-2026/qc-work-premium-spouse-*.json, qc-living-alone-*.json), or worked out below from the
// figures' parameters. Fictional people.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];

const IN_QUEBEC = "qcSpouseInQuebec";
const WORK = "qcSpouseWorkIncome";
const IMPAIRMENT = "qcSpouseImpairment";
const ALONE = "qcLivedAlone";
const SCHEDULE_D = "qcScheduleDLivedAlone";
const CHILD = "qcWorkPremiumChild";
const STUDENT = "qcWorkPremiumStudent";
const STATUS = "qcWorkPremiumStatus";

const WORK_REFUSAL = "The work premium for a couple needs your spouse's work income: prepare their return here too";
const IMPAIRMENT_REFUSAL =
  "The adapted work premium with a spouse whose return isn't prepared here isn't handled by this app yet: prepare their return here too";

/** A 2026 golden case's input, moved to the year: its birth dates with it, and answers the year doesn't ask dropped. */
function inputOf(name: string, year: Year = 2026): EngineInput {
  const input = structuredClone(goldenInput(`ca-2026/${name}`));
  if (year === 2026) return input;
  const rules = rulesFor("ca", year)!;
  const shift = (date: string) => `${Number(date.slice(0, 4)) - (2026 - year)}${date.slice(4)}`;
  input.year = year;
  for (const person of input.people) person.birthDate = shift(person.birthDate);
  for (const dependant of input.family.dependants) dependant.birthDate = shift(dependant.birthDate);
  for (const answers of Object.values(input.answers)) for (const id of Object.keys(answers)) if (!rules.questions.has(id)) delete answers[id];
  return input;
}

function evaluate(input: EngineInput) {
  const evaluation = new Evaluation(rulesFor("ca", input.year)!, input);
  const result = evaluation.result();
  const person = (personId: string) => result.people.find((each) => each.personId === personId)!;
  return {
    asked: (personId: string) => person(personId).questions,
    missing: (personId: string) => person(personId).missing.map((each) => each.question),
    unhandled: (personId: string) => person(personId).unhandled,
    value: (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null,
    status: (personId: string, id: string) => evaluation.line(personId, id).status,
  };
}

const answering =
  (answers: Record<string, string | boolean>, personId = "p1") =>
  (input: EngineInput) => {
    Object.assign(input.answers[personId]!, answers);
  };
const without =
  (question: string, personId = "p1") =>
  (input: EngineInput) => {
    delete input.answers[personId]![question];
  };
const withChanges = (input: EngineInput, ...changes: ((input: EngineInput) => void)[]) => {
  for (const change of changes) change(input);
  return input;
};
/** The spouse's return taken out of the year: their net income answered instead, as Personal info asks it. */
const spouseNotHere = (netIncome: string) => (input: EngineInput) => {
  input.people = input.people.filter((person) => person.role !== "spouse");
  delete input.answers.p2;
  input.slips = input.slips.filter((slip) => slip.person !== "p2");
  input.answers.p1!.spouseNetIncome = netIncome;
};
/** Charlie's pay on the T4 and the RL-1 set to `amount`. */
const earning = (amount: string) => (input: EngineInput) => {
  for (const slip of input.slips.filter((each) => each.person === "p1")) {
    for (const box of ["14", "24", "26", "56", "A", "G", "I"]) if (box in slip.boxes) slip.boxes[box] = amount;
  }
};
/** Charlie's work taken out: no T4 and no RL-1. */
const noWork = (input: EngineInput) => {
  input.slips = input.slips.filter((slip) => slip.person !== "p1");
};

describe("Quebec's work premium: a spouse counts only when resident in Quebec on December 31 (SUG-11527 +)", () => {
  for (const year of YEARS) {
    it(`works out the premium without a spouse when the spouse lived in Ontario, both returns prepared here (${year})`, () => {
      const { value, asked } = evaluate(inputOf("qc-work-premium-spouse-in-ontario", year));
      // 11.6% of $9,000 less $2,400: $765.60 both years (2025's $12,620 cap and 2026's $12,808 are both over $9,000).
      expect(["QCP.couple", "QCP.49", "QCP.64", "QCP.72", "QCP.76", "QCP.90", "TP1.456"].map((id) => value("p1", id))).toEqual([
        "0",
        "0",
        "9000",
        "6600",
        "765.6",
        "765.6",
        "765.6",
      ]);
      // The spouse's return is prepared here, so nobody is asked where they lived: their province says it.
      expect(asked("p1")).not.toContain(IN_QUEBEC);
      expect(asked("p2")).not.toContain(IN_QUEBEC);
    });

    it(`asks where a spouse whose return isn't prepared here lived, and waits for the answer (${year})`, () => {
      const input = withChanges(inputOf("qc-work-premium-spouse-not-here-outside-quebec", year), without(IN_QUEBEC));
      const { asked, missing, status } = evaluate(input);
      expect(asked("p1")).toContain(IN_QUEBEC);
      expect(missing("p1")).toContain(IN_QUEBEC);
      expect(status("p1", "TP1.456")).toBe("missing");
      // No: Schedule P is a person's without a spouse, on Charlie's own family income.
      const no = evaluate(inputOf("qc-work-premium-spouse-not-here-outside-quebec", year));
      expect(["QCP.couple", "QCP.49", "QCP.72", "TP1.456"].map((id) => no.value("p1", id))).toEqual(["0", "0", "6600", "765.6"]);
      expect(no.value("p1", "QCP.family")).toBe(no.value("p1", "TP1.275"));
      expect(no.asked("p1")).not.toContain(WORK);
    });

    it(`counts the couple's family income when the spouse lived in Quebec: over the most a couple gets it at, no premium and no refusal (${year})`, () => {
      const yes = evaluate(withChanges(inputOf("qc-work-premium-spouse-not-here-outside-quebec", year), answering({ [IN_QUEBEC]: true })));
      expect(["QCP.couple", "QCP.49", "QCP.72", "QCP.84", "TP1.456"].map((id) => yes.value("p1", id))).toEqual(["1", "0", "5400", "0", "0"]);
      expect(Number(yes.value("p1", "QCP.family"))).toBe(Number(yes.value("p1", "TP1.275")) + 70000);
      expect(yes.asked("p1")).not.toContain(WORK);
      expect(yes.unhandled("p1")).not.toContain(WORK_REFUSAL);
    });

    it(`doesn't ask where no premium could be payable, with or without the spouse (${year})`, () => {
      // $150,000 of employment and a spouse with $70,000: no rate leaves a premium after the reduction, either way.
      const input = withChanges(inputOf("high-income-couple-qc", year), spouseNotHere("70000"));
      const { asked, value } = evaluate(input);
      expect(asked("p1")).not.toContain(IN_QUEBEC);
      expect(value("p1", "QCP.couple")).toBe("0");
      expect(value("p1", "TP1.456")).toBe("0");
      // Nor anyone single, or of a couple whose returns are both prepared here.
      expect(evaluate(inputOf("qc-living-alone-with-adult-student-child", year)).asked("p1")).not.toContain(IN_QUEBEC);
      const couple = evaluate(inputOf("qc-work-premium-couple-student-spouse", year));
      for (const personId of ["p1", "p2"]) expect(couple.asked(personId)).not.toContain(IN_QUEBEC);
    });

    it(`asks at the most family income a couple gets the premium at only through this return's own premium (${year})`, () => {
      // Mathis of qc-couple-adapted-work-premium, with no impairment and a spouse whose return isn't prepared here: his own
      // premium is 0 at any rate ($57,985 of net income), so only the couple's family income can ask.
      const rules = rulesFor("ca", year)!;
      const cents = (amount: unknown) => Math.round(Number(amount) * 100);
      const most = cents(rules.params.get("workPremiumMaxFamilyCouple")!.value);
      const base = withChanges(inputOf("qc-couple-adapted-work-premium", year), spouseNotHere("0"));
      const own = cents(evaluate(base).value("p1", "TP1.275"));
      // The spouse's net income that brings the family income to the most, and a cent under it.
      const at = (spouse: number) => evaluate(withChanges(structuredClone(base), answering({ spouseNetIncome: (spouse / 100).toFixed(2) })));
      expect(at(most - own).value("p1", "QCP.possible")).toBe("0");
      expect(at(most - own).asked("p1")).not.toContain(IN_QUEBEC);
      expect(at(most - own - 1).value("p1", "QCP.possible")).toBe("1");
      expect(at(most - own - 1).asked("p1")).toContain(IN_QUEBEC);
    });

    it(`asks over that most when only a designated child's rate, or column 2, gives a premium on this return (${year})`, () => {
      // The single parent of qc-single-parent-work-premium, married to a spouse whose return isn't prepared here with
      // $40,000: 11.6% leaves nothing after the reduction, 30% for the designated child does.
      const parent = withChanges(inputOf("qc-single-parent-work-premium", year), (input) => {
        input.family.maritalStatus = "married";
      }, answering({ spouseNetIncome: "40000" }));
      expect(evaluate(parent).value("p1", "QCP.possible")).toBe("1");
      expect(evaluate(parent).asked("p1")).toContain(IN_QUEBEC);
      // Mathis with the impairment himself and a spouse with $10,000: only column 2 without a spouse gives a premium.
      const impaired = withChanges(inputOf("qc-couple-adapted-work-premium", year), spouseNotHere("10000"), answering({ hasDisability: true }));
      expect(evaluate(impaired).value("p1", "QCP.possible")).toBe("1");
      expect(evaluate(impaired).asked("p1")).toContain(IN_QUEBEC);
      // The earner of one-earner-couple-student-qc with the impairment himself, a spouse with no income: only column 2 with
      // the spouse does.
      const earner = withChanges(inputOf("one-earner-couple-student-qc", year), spouseNotHere("0"), answering({ hasDisability: true }));
      expect(evaluate(earner).value("p1", "QCP.possible")).toBe("1");
      expect(evaluate(earner).asked("p1")).toContain(IN_QUEBEC);
    });

    it(`asks nothing of the work premium's spouse, or Schedule B and D, on a return outside Quebec (${year})`, () => {
      // W2's Charlie living in Ontario: no TP-1.
      const input = withChanges(inputOf("qc-work-premium-spouse-not-here-outside-quebec", year), (each) => {
        each.people[0]!.province = "ON";
      }, answering({ spouseNetIncome: "10000" }));
      const { asked } = evaluate(input);
      for (const question of [IN_QUEBEC, WORK, IMPAIRMENT, ALONE, SCHEDULE_D, STATUS]) expect(asked("p1"), question).not.toContain(question);
    });

    it(`asks the status condition of the one in Quebec only, whatever the answer, with a spouse in Ontario or not prepared here (${year})`, () => {
      for (const answer of ["yes", "no", "unsure"]) {
        const ontario = evaluate(withChanges(inputOf("qc-work-premium-spouse-in-ontario", year), answering({ [STATUS]: answer })));
        expect(ontario.asked("p1")).toContain(STATUS);
        expect(ontario.asked("p2")).not.toContain(STATUS);
      }
      expect(evaluate(withChanges(inputOf("qc-work-premium-spouse-in-ontario", year), answering({ [STATUS]: "no" }))).value("p1", "TP1.456")).toBe("0");
      expect(evaluate(inputOf("qc-work-premium-spouse-not-here-outside-quebec", year)).asked("p1")).toContain(STATUS);
    });

    it(`keeps the order of a couple both in Quebec: the first claimant asked, the other only after a No (${year})`, () => {
      // qc-work-premium-couple-preferred-yes (SUG-11606): QCP.couple is 1 on both returns, and the claimant is chosen as before.
      for (const [answer, other] of [["yes", false], ["unsure", false], ["no", true]] as const) {
        const couple = evaluate(withChanges(inputOf("qc-work-premium-couple-preferred-yes", year), answering({ [STATUS]: answer })));
        expect([couple.value("p1", "QCP.couple"), couple.value("p2", "QCP.couple")]).toEqual(["1", "1"]);
        expect(couple.asked("p1")).toContain(STATUS);
        expect(couple.asked("p2").includes(STATUS), answer).toBe(other);
      }
    });

    it(`takes a designated child's rate without a spouse when the spouse lived outside Quebec (${year})`, () => {
      // 30% of $6,600, not the couple's 25% of $5,400 (QCP.child's rates follow QCP.couple).
      const { value, asked } = evaluate(withChanges(inputOf("qc-work-premium-spouse-in-ontario", year), answering({ [CHILD]: true })));
      expect(asked("p1")).toContain(CHILD);
      expect(["QCP.child", "QCP.76", "TP1.456"].map((id) => value("p1", id))).toEqual(["1", "1980", "1980"]);
    });
  }
});

describe("Quebec's work premium: a spouse resident in Quebec whose return isn't prepared here, under the most family income (SUG-11581 Also found 1)", () => {
  /** W2's Charlie, whose spouse lived in Quebec and has $10,000 of net income: family income $18,405. */
  const inQuebec = (year: Year, ...changes: ((input: EngineInput) => void)[]) =>
    withChanges(
      inputOf("qc-work-premium-spouse-not-here-outside-quebec", year),
      answering({ [IN_QUEBEC]: true, spouseNetIncome: "10000" }),
      ...changes,
    );

  for (const year of YEARS) {
    it(`asks whether the spouse had work income, and waits for the answer (${year})`, () => {
      const { asked, missing, status } = evaluate(inQuebec(year));
      expect(asked("p1")).toContain(WORK);
      expect(missing("p1")).toContain(WORK);
      expect(asked("p1")).not.toContain(IMPAIRMENT);
      expect(status("p1", "TP1.456")).toBe("missing");
    });

    it(`works out the premium on your work income alone when the spouse had none, such as a pension only (${year})`, () => {
      const { asked, unhandled, value } = evaluate(inQuebec(year, answering({ [WORK]: false, [IMPAIRMENT]: false })));
      expect(asked("p1")).toContain(IMPAIRMENT);
      expect(unhandled("p1")).toEqual(expect.not.arrayContaining([WORK_REFUSAL, IMPAIRMENT_REFUSAL]));
      // A couple's section: 11.6% of $9,000 less $3,600, with no reduction under the couple's $19,534 (2025) or $19,828.
      expect(Number(value("p1", "QCP.family"))).toBe(Number(value("p1", "TP1.275")) + 10000);
      expect(["QCP.couple", "QCP.49", "QCP.64", "QCP.72", "QCP.76", "QCP.83", "TP1.456"].map((id) => value("p1", id))).toEqual([
        "1",
        "0",
        "9000",
        "5400",
        "626.4",
        "0",
        "626.4",
      ]);
    });

    it(`gives no premium and no refusal when neither of you worked (${year})`, () => {
      const { asked, unhandled, value } = evaluate(inQuebec(year, noWork, answering({ [WORK]: false, [IMPAIRMENT]: false })));
      expect(asked("p1")).toEqual(expect.arrayContaining([IN_QUEBEC, WORK]));
      // With no work income of your own, the spouse's impairment can't change the premium, so it isn't asked.
      expect(asked("p1")).not.toContain(IMPAIRMENT);
      expect(unhandled("p1")).toEqual(expect.not.arrayContaining([WORK_REFUSAL, IMPAIRMENT_REFUSAL]));
      expect(["QCP.49", "QCP.64", "QCP.87", "TP1.456"].map((id) => value("p1", id))).toEqual(["0", "0", "0", "0"]);
    });

    it(`refuses when the spouse had work income, as before (${year})`, () => {
      const { asked, unhandled, value } = evaluate(inQuebec(year, answering({ [WORK]: true })));
      expect(unhandled("p1")).toContain(WORK_REFUSAL);
      expect(asked("p1")).not.toContain(IMPAIRMENT);
      expect(value("p1", "TP1.456")).toBeNull();
    });

    it(`refuses when the spouse had no work income but was entitled to line 376: the adapted work premium needs their return (${year})`, () => {
      const { unhandled, value } = evaluate(inQuebec(year, answering({ [WORK]: false, [IMPAIRMENT]: true })));
      expect(unhandled("p1")).toContain(IMPAIRMENT_REFUSAL);
      expect(unhandled("p1")).not.toContain(WORK_REFUSAL);
      expect(value("p1", "TP1.456")).toBeNull();
    });

    it(`doesn't ask about the spouse's impairment where it can't change the premium: a pension only, or your own impairment (${year})`, () => {
      // A pension only: no work income of your own, so no premium in either column, whatever the spouse's impairment.
      const pension = evaluate(inQuebec(year, noWork, answering({ [WORK]: false, [IMPAIRMENT]: true })));
      expect(pension.asked("p1")).not.toContain(IMPAIRMENT);
      for (const refusal of [WORK_REFUSAL, IMPAIRMENT_REFUSAL]) expect(pension.unhandled("p1")).not.toContain(refusal);
      expect(["QCP.49", "QCP.87", "TP1.456"].map((id) => pension.value("p1", id))).toEqual(["0", "0", "0"]);
      // Column 2 gives nothing even with the spouse's impairment: 20% of $9,000 less $1,200, $1,560, is no more than 10% of
      // a family income of about $58,900 over the couple's $26,946 (2025) or $27,370.
      const reduced = evaluate(inQuebec(year, answering({ [WORK]: false, [IMPAIRMENT]: true, spouseNetIncome: "50500" })));
      expect(reduced.asked("p1")).toContain(WORK);
      expect(reduced.asked("p1")).not.toContain(IMPAIRMENT);
      expect(reduced.unhandled("p1")).not.toContain(IMPAIRMENT_REFUSAL);
      expect(reduced.value("p1", "QCP.49")).toBe("0");
      // Your own impairment opens column 2 already, at the couple's rate, so the spouse's changes nothing: 13.6% of $9,000
      // less $1,200, $1,060.80, with no reduction under the couple's $26,946 (2025) or $27,370.
      const own = evaluate(inQuebec(year, answering({ [WORK]: false, [IMPAIRMENT]: true, hasDisability: true })));
      expect(own.asked("p1")).not.toContain(IMPAIRMENT);
      expect(own.unhandled("p1")).not.toContain(IMPAIRMENT_REFUSAL);
      expect(["QCP.couple", "QCP.adapted", "QCP.72_2", "QCP.83_2", "QCP.84_2", "TP1.456"].map((id) => own.value("p1", id))).toEqual([
        "1",
        "1",
        "7800",
        "0",
        "1060.8",
        "1060.8",
      ]);
    });

    it(`doesn't ask about the spouse's work income with your own impairment over column 2's couple cap: it can't change the premium (${year})`, () => {
      // With your own impairment, both columns count the couple's cap once your work income reaches column 2's, $26,946
      // (2025) or $27,370, whatever the spouse earned: at the cap neither question is asked, and even a Yes doesn't refuse.
      const cap = year === 2025 ? 26946 : 27370;
      const at = evaluate(inQuebec(year, earning(String(cap)), answering({ hasDisability: true, [WORK]: true, [IMPAIRMENT]: true })));
      for (const question of [WORK, IMPAIRMENT]) expect(at.asked("p1")).not.toContain(question);
      for (const refusal of [WORK_REFUSAL, IMPAIRMENT_REFUSAL]) expect(at.unhandled("p1")).not.toContain(refusal);
      // 13.6% of the cap less $1,200, less 10% of the family income over the cap.
      expect(["QCP.couple", "QCP.49", "QCP.72_2", "QCP.76_2"].map((id) => at.value("p1", id))).toEqual([
        "1",
        "0",
        String(cap - 1200),
        year === 2025 ? "3501.46" : "3559.12",
      ]);
      const family = Number(at.value("p1", "QCP.family"));
      expect(family).toBe(Number(at.value("p1", "TP1.275")) + 10000);
      expect(Number(at.value("p1", "QCP.83_2"))).toBeCloseTo((family - cap) / 10, 1);
      // A dollar under it, the spouse's work income could still count in column 2: asked, and its Yes refuses.
      const under = evaluate(inQuebec(year, earning(String(cap - 1)), answering({ hasDisability: true, [WORK]: true })));
      expect(under.asked("p1")).toContain(WORK);
      expect(under.unhandled("p1")).toContain(WORK_REFUSAL);
      // Without your own impairment, the spouse's could open column 2, and it is asked only after a No about their work
      // income: so that is still asked at the cap.
      const unimpaired = evaluate(inQuebec(year, earning(String(cap)), answering({ [WORK]: false, [IMPAIRMENT]: false })));
      expect(unimpaired.asked("p1")).toEqual(expect.arrayContaining([WORK, IMPAIRMENT]));
      for (const refusal of [WORK_REFUSAL, IMPAIRMENT_REFUSAL]) expect(unimpaired.unhandled("p1")).not.toContain(refusal);
    });

    it(`doesn't ask about the spouse's work income over the most a couple gets the premium at, or of a couple prepared together (${year})`, () => {
      // W2's spouse with $70,000 of net income, resident in Quebec: family income $78,405.
      const over = evaluate(withChanges(inputOf("qc-work-premium-spouse-not-here-outside-quebec", year), answering({ [IN_QUEBEC]: true })));
      expect(over.asked("p1")).not.toContain(WORK);
      expect(over.asked("p1")).not.toContain(IMPAIRMENT);
      const couple = evaluate(inputOf("qc-work-premium-couple-student-spouse", year));
      for (const personId of ["p1", "p2"]) for (const question of [WORK, IMPAIRMENT]) expect(couple.asked(personId)).not.toContain(question);
    });
  }
});

describe("Quebec's work premium over the most family income, with a spouse whose return isn't prepared here (2026)", () => {
  it("gives the designated child's rate without a spouse outside Quebec, and nothing with one in Quebec", () => {
    // qc-single-parent-work-premium's parent, married to a spouse with $40,000: without the spouse, 30% of $12,808 less
    // $2,400, $3,122.40, less 10% of $34,045 over $12,808, $2,123.70: $998.70. With them, the family income of $74,045 is
    // over the couple's $60,398.
    const input = withChanges(inputOf("qc-single-parent-work-premium"), (each) => {
      each.family.maritalStatus = "married";
    }, answering({ spouseNetIncome: "40000" }));
    const no = evaluate(withChanges(structuredClone(input), answering({ [IN_QUEBEC]: false })));
    expect(["QCP.couple", "QCP.child", "QCP.76", "QCP.83", "TP1.456"].map((id) => no.value("p1", id))).toEqual(["0", "1", "3122.4", "2123.7", "998.7"]);
    const yes = evaluate(withChanges(structuredClone(input), answering({ [IN_QUEBEC]: true })));
    expect(["QCP.couple", "QCP.49", "QCP.84", "TP1.456"].map((id) => yes.value("p1", id))).toEqual(["1", "0", "0", "0"]);
  });

  it("gives column 2 for your own impairment either way, each on its own section", () => {
    // Mathis of qc-couple-adapted-work-premium with the impairment himself and a designated child, a spouse with $10,000:
    // without the spouse, 25% of $18,072 less $1,200, $4,218.00, less 10% of $57,985 over $18,072, $3,991.30: $226.70.
    // With them, 20% of $27,370 less $1,200, $5,234.00, less 10% of $67,985 over $27,370, $4,061.50: $1,172.50.
    const input = withChanges(inputOf("qc-couple-adapted-work-premium"), spouseNotHere("10000"), answering({ hasDisability: true, [CHILD]: true }));
    const no = evaluate(withChanges(structuredClone(input), answering({ [IN_QUEBEC]: false })));
    expect(["QCP.couple", "QCP.76_2", "QCP.83_2", "QCP.84", "QCP.84_2", "TP1.456"].map((id) => no.value("p1", id))).toEqual([
      "0",
      "4218",
      "3991.3",
      "0",
      "226.7",
      "226.7",
    ]);
    const yes = evaluate(withChanges(structuredClone(input), answering({ [IN_QUEBEC]: true })));
    expect(["QCP.couple", "QCP.49", "QCP.76_2", "QCP.83_2", "QCP.84_2", "TP1.456"].map((id) => yes.value("p1", id))).toEqual([
      "1",
      "0",
      "5234",
      "4061.5",
      "1172.5",
      "1172.5",
    ]);
  });

  it("gives column 2 with a spouse in Quebec whose return isn't prepared here, on this return's work income alone", () => {
    // One-earner-couple-student-qc's earner with the impairment himself: 20% (the designated child) of $27,370 less $1,200,
    // $5,234.00, less 10% of $66,865 over $27,370, $3,949.50: $1,284.50, as the case's own. Without the spouse, nothing.
    const input = withChanges(inputOf("one-earner-couple-student-qc"), spouseNotHere("0"), answering({ hasDisability: true }));
    const yes = evaluate(withChanges(structuredClone(input), answering({ [IN_QUEBEC]: true })));
    expect(["QCP.couple", "QCP.49", "QCP.72_2", "QCP.83_2", "QCP.84_2", "TP1.456"].map((id) => yes.value("p1", id))).toEqual([
      "1",
      "0",
      "26170",
      "3949.5",
      "1284.5",
      "1284.5",
    ]);
    expect(yes.asked("p1")).not.toContain(WORK);
    const no = evaluate(withChanges(structuredClone(input), answering({ [IN_QUEBEC]: false })));
    expect(["QCP.couple", "QCP.84", "QCP.84_2", "TP1.456"].map((id) => no.value("p1", id))).toEqual(["0", "0", "0", "0"]);
  });
});

describe("Quebec's work premium: who claims it, and column 2, with a spouse outside Quebec", () => {
  for (const year of YEARS) {
    it(`gives column 2 for your own impairment, without a spouse, and not for a spouse's who lived in Ontario (${year})`, () => {
      // Charlie with the certified impairment: 13.6% of $9,000 less $1,200, $1,060.80, with no reduction.
      const own = evaluate(withChanges(inputOf("qc-work-premium-spouse-in-ontario", year), answering({ hasDisability: true })));
      expect(["QCP.adapted", "QCP.72_2", "QCP.84_2", "QCP.87", "TP1.456"].map((id) => own.value("p1", id))).toEqual([
        "1",
        "7800",
        "1060.8",
        "1060.8",
        "1060.8",
      ]);
      // Robin's impairment in Ontario: Robin isn't an eligible spouse, so column 1 only.
      const spouses = evaluate(withChanges(inputOf("qc-work-premium-spouse-in-ontario", year), answering({ hasDisability: true }, "p2")));
      expect(["QCP.adapted", "QCP.87", "TP1.456"].map((id) => spouses.value("p1", id))).toEqual(["0", "765.6", "765.6"]);
    });

    it(`doesn't give the premium to a spouse in Ontario when the one in Quebec is a student who can't claim it (${year})`, () => {
      // Antoine, the student of qc-work-premium-couple-student-spouse, with Maude in Ontario: the premium is his alone, on
      // his own work income, and he isn't an eligible individual. Maude has no Quebec return to claim it on.
      const input = withChanges(inputOf("qc-work-premium-couple-student-spouse", year), (each) => {
        each.people.find((person) => person.id === "p2")!.province = "ON";
      });
      const { asked, value } = evaluate(input);
      expect(["QCP.couple", "QCP.49", "QCP.64", "QCP.first", "QCP.eligible", "QCP.90", "TP1.456"].map((id) => value("p1", id))).toEqual([
        "0",
        "0",
        "14000",
        "1",
        "0",
        "0",
        "0",
      ]);
      expect(asked("p1")).toContain(STUDENT);
      expect(asked("p2")).not.toContain(STUDENT);
      expect(value("p2", "TP1.456")).toBeNull();
    });

    it(`gives the premium to the one in Quebec when the student spouse lived in Ontario (${year})`, () => {
      // Maude in Quebec, Antoine the student in Ontario: her premium without a spouse, 11.6% of $6,000 less $2,400.
      const input = withChanges(inputOf("qc-work-premium-couple-student-spouse", year), (each) => {
        each.people.find((person) => person.id === "p1")!.province = "ON";
      });
      // Without a couple prepared together in Quebec, she answers the designated child on her own return.
      const unanswered = evaluate(input);
      expect(unanswered.missing("p2")).toContain(CHILD);
      const { value } = evaluate(withChanges(input, answering({ [CHILD]: false }, "p2")));
      expect(["QCP.couple", "QCP.49", "QCP.72", "QCP.first", "QCP.eligible", "QCP.90", "TP1.456"].map((id) => value("p2", id))).toEqual([
        "0",
        "0",
        "3600",
        "1",
        "1",
        "417.6",
        "417.6",
      ]);
    });
  }
});

describe("Quebec: the amount for a person living alone (Schedule B line 20) and Schedule D line 12 (SUG-11527 K)", () => {
  for (const year of YEARS) {
    it(`gives line 20 to a spouse who lived alone all year, apart for a reason other than a breakdown (${year})`, () => {
      const { value, asked } = evaluate(inputOf("qc-living-alone-spouse-in-care-centre", year));
      expect(value("p1", "QCB.20")).toBe(year === 2026 ? "2172" : "2128");
      for (const personId of ["p1", "p2"]) expect(asked(personId)).toContain(ALONE);
      // Both apart and each alone: the couple's line 20 is both amounts, on the return of the person preparing.
      const both = evaluate(withChanges(inputOf("qc-living-alone-spouse-in-care-centre", year), answering({ [ALONE]: true }, "p2")));
      expect(both.value("p1", "QCB.20")).toBe(year === 2026 ? "4344" : "4256");
      // The spouse's Yes alone counts there too, read from their return.
      const spouses = evaluate(withChanges(inputOf("qc-living-alone-spouse-in-care-centre", year), answering({ [ALONE]: false }), answering({ [ALONE]: true }, "p2")));
      expect(spouses.value("p1", "QCB.20")).toBe(year === 2026 ? "2172" : "2128");
    });

    it(`adds nothing to line 20 for a spouse whose return isn't prepared here (${year})`, () => {
      const input = withChanges(inputOf("qc-living-alone-spouse-in-care-centre", year), spouseNotHere("15800"));
      const { value, asked } = evaluate(input);
      expect(asked("p1")).toContain(ALONE);
      expect(value("p1", "QCB.20")).toBe(year === 2026 ? "2172" : "2128");
    });

    it(`asks Schedule D line 12's own question on each Quebec return, and follows it with no spouse condition (${year})`, () => {
      const care = evaluate(inputOf("qc-living-alone-spouse-in-care-centre", year));
      for (const personId of ["p1", "p2"]) expect(care.asked(personId)).toContain(SCHEDULE_D);
      expect([care.value("p1", "QCD.12"), care.value("p2", "QCD.12")]).toEqual(["1", "0"]);
      // Line 20 with an adult grandchild who studies, but not line 12: only people under 18 count as living alone there.
      const student = evaluate(inputOf("qc-living-alone-with-adult-student-child", year));
      expect(student.value("p1", "QCB.20")).toBe(year === 2026 ? "2172" : "2128");
      expect(student.value("p1", "QCD.12")).toBe("0");
      // Unanswered, it is an estimate of No, which never claims the single-person part.
      const unanswered = evaluate(withChanges(inputOf("qc-living-alone-spouse-in-care-centre", year), without(SCHEDULE_D)));
      expect(unanswered.missing("p1")).not.toContain(SCHEDULE_D);
      expect([unanswered.value("p1", "QCD.12"), unanswered.status("p1", "QCD.12")]).toEqual(["0", "estimate"]);
      // The TP-1's amounts don't wait for it.
      expect(unanswered.status("p1", "TP1.478")).toBe(care.status("p1", "TP1.478"));
    });

    it(`says on Schedule D which box to tick on line 12: Yes for a Yes, No for a No (${year})`, () => {
      const rules = rulesFor("ca", year)!;
      const input = inputOf("qc-living-alone-spouse-in-care-centre", year);
      const scheduleD = (personId: string) =>
        formsToAdd(rules, new Evaluation(rules, input), personId).filter((each) => each.form.startsWith("Schedule D,")).map((each) => each.why);
      // Réjean lived alone at home (Yes); Monique, in a CHSLD, didn't (No).
      const [yes, ...moreYes] = scheduleD("p1");
      expect(moreYes).toEqual([]);
      expect(yes).toContain(`On line 12, tick Yes: you lived alone in a dwelling throughout ${year} (or only with people under 18)`);
      expect(yes).not.toContain("tick No");
      const [no, ...moreNo] = scheduleD("p2");
      expect(moreNo).toEqual([]);
      expect(no).toContain(`On line 12, tick No: you didn't live alone in a dwelling throughout ${year}`);
      expect(no).not.toContain("tick Yes");
    });

    it(`doesn't ask Schedule D's question on a return that has no Schedule D (${year})`, () => {
      const { asked } = evaluate(inputOf("qc-work-premium-spouse-in-ontario", year));
      expect(asked("p1")).toContain(SCHEDULE_D);
      expect(asked("p2")).not.toContain(SCHEDULE_D);
      expect(asked("p2")).not.toContain(ALONE);
    });
  }
});
