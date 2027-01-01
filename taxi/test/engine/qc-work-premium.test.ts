import { describe, expect, it } from "vitest";
import { whatIfInput } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Quebec's work premium (Schedule P, TP-1 line 456) goes only to an eligible individual (Taxation Act 1029.8.116.1 and
// 1029.8.116.2) and takes a child's rate only for the designated dependent child of line 50 (1029.8.116.8); the senior
// assistance credit (line 463) asks its status condition (1029.8.61.103, paragraph b). Each question is asked only where
// the figures say (Taxi Tax Analyst, SUG-11580 and SUG-11947; SUG-11606), and an unanswered one leaves the line missing.
// The amounts are the golden cases' (test/golden/ca-2026/qc-work-premium-*.json, qc-senior-assistance-*.json).
// Fictional people.

const rules = rulesFor("ca", 2026)!;

const CHILD = "qcWorkPremiumChild";
const STUDENT = "qcWorkPremiumStudent";
const MINOR = "qcMinorParentOrEmancipated";
const COUNTED = "qcCountedAsChild";
const STATUS = "qcWorkPremiumStatus";
const SENIOR = "qcSeniorAssistanceStatus";

const STATUS_REFUSAL =
  "Quebec's work premium (line 456) is only for someone who, on December 31, 2026, was a Canadian citizen, an Indian registered under the Indian Act, a permanent resident, or a person on whom Canada conferred refugee protection (TP-1 guide, line 456). This line can't be worked out until you answer Yes or No: Yes if you were one of these, No to prepare your return without the work premium";
const OTHER_SPOUSE_REFUSAL =
  "Quebec's work premium (line 456) is only for someone who, on December 31, 2026, was a Canadian citizen, an Indian registered under the Indian Act, a permanent resident, or a person on whom Canada conferred refugee protection (TP-1 guide, line 456). For a couple, it is worked out on your spouse's return first: this line can't be worked out until the question there is answered Yes or No";
const SENIOR_REFUSAL =
  "Quebec's senior assistance tax credit (line 463) needs you or your spouse to have been, on December 31, 2026 (for a spouse who died in 2026, on the date of their death), a Canadian citizen, a permanent resident, a protected person, or a temporary resident or the holder of a temporary resident permit who had been living in Canada for the last 18 months (TP-1 guide, line 463). This line can't be worked out until you answer Yes or No: Yes if one of you was, No to prepare your return without this credit";

/** The refusals of a return that name the work premium (a low income in Quebec also has the 2026 CWB guard's). */
const PREMIUM = (messages: string[]) => messages.filter((message) => message.startsWith("Quebec's work premium"));

/** A 2026 golden case's input, changed. */
function caseOf(name: string, change: (input: EngineInput) => void = () => {}): EngineInput {
  const input = structuredClone(goldenInput(`ca-2026/${name}`));
  change(input);
  return input;
}

function evaluate(input: EngineInput, year = 2026) {
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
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

const without =
  (question: string, personId = "p1") =>
  (input: EngineInput) => {
    delete input.answers[personId]![question];
  };
const answering =
  (answers: Record<string, string | boolean>, personId = "p1") =>
  (input: EngineInput) => {
    Object.assign(input.answers[personId]!, answers);
  };

describe("Quebec's work premium: who is asked (SUG-11580)", () => {
  it("asks for a designated dependent child only where a child's rate would give a premium, once for a couple prepared together", () => {
    // $12,000 of work: 30% of $9,600 is more than the reduction, so the question is asked, even of a student.
    expect(evaluate(caseOf("qc-work-premium-full-time-student")).asked("p1")).toContain(CHILD);
    // $150,000: even a child's rate leaves nothing after the reduction.
    const high = evaluate(caseOf("high-income-couple-qc"));
    for (const personId of ["p1", "p2"]) expect(high.asked(personId)).not.toContain(CHILD);
    expect(high.value("p1", "QCP.child")).toBe("0");
    // A couple prepared together answers it on the return of the person preparing; the spouse's return reads it there.
    const couple = evaluate(caseOf("qc-work-premium-couple-preferred-yes", answering({ [CHILD]: true })));
    expect(couple.asked("p1")).toContain(CHILD);
    expect(couple.asked("p2")).not.toContain(CHILD);
    expect([couple.value("p1", "QCP.child"), couple.value("p2", "QCP.child")]).toEqual(["1", "1"]);
    // 25% of $16,228 for the couple, with no reduction.
    expect([couple.value("p1", "QCP.76"), couple.value("p2", "QCP.76")]).toEqual(["4057", "4057"]);
    const unanswered = evaluate(caseOf("qc-work-premium-couple-preferred-yes", without(CHILD)));
    expect(unanswered.missing("p1")).toContain(CHILD);
    expect(unanswered.missing("p2")).not.toContain(CHILD);
    expect(unanswered.status("p2", "QCP.child")).toBe("missing");
  });

  it("asks whether a full-time student of each return whose premium is above 0, both spouses of a couple", () => {
    const couple = evaluate(caseOf("qc-work-premium-couple-student-spouse"));
    expect(couple.asked("p1")).toContain(STUDENT);
    expect(couple.asked("p2")).toContain(STUDENT);
    // No premium at all: not asked.
    const high = evaluate(caseOf("high-income-couple-qc"));
    for (const personId of ["p1", "p2"]) expect(high.asked(personId)).not.toContain(STUDENT);
    // Under 18 without a spouse, neither a parent nor emancipated: not an eligible individual, so not asked.
    expect(evaluate(caseOf("qc-work-premium-under-18")).asked("p1")).not.toContain(STUDENT);
  });

  it("asks someone under 18 without a spouse whether a parent or emancipated, and no one else", () => {
    expect(evaluate(caseOf("qc-work-premium-under-18")).asked("p1")).toContain(MINOR);
    for (const name of ["qc-work-premium-full-time-student", "qc-work-premium-turned-18-in-december", "qc-work-premium-adult-student-child"]) {
      expect(evaluate(caseOf(name)).asked("p1"), name).not.toContain(MINOR);
    }
  });

  it("asks whether someone counts them as their child only under 18, 18 and born in December, or a student parent", () => {
    expect(evaluate(caseOf("qc-work-premium-turned-18-in-december")).asked("p1")).toContain(COUNTED);
    expect(evaluate(caseOf("qc-work-premium-student-parent")).asked("p1")).toContain(COUNTED);
    const parentOf16 = evaluate(caseOf("qc-work-premium-under-18", answering({ [MINOR]: true, [STUDENT]: "no", [COUNTED]: false, [STATUS]: "yes" })));
    expect(parentOf16.asked("p1")).toContain(COUNTED);
    expect(parentOf16.value("p1", "TP1.456")).toBe("649.6");
    // A student who isn't a parent fails first; at 48, or at 18 born in November, no one can count them.
    expect(evaluate(caseOf("qc-work-premium-full-time-student")).asked("p1")).not.toContain(COUNTED);
    expect(evaluate(caseOf("qc-work-premium-adult-student-child")).asked("p1")).not.toContain(COUNTED);
    const november = evaluate(caseOf("qc-work-premium-turned-18-in-december", (input) => {
      input.people[0]!.birthDate = "2008-11-09";
      without(COUNTED)(input);
      answering({ [STATUS]: "yes" })(input);
    }));
    expect(november.asked("p1")).not.toContain(COUNTED);
    expect(november.value("p1", "TP1.456")).toBe("881.6");
  });

  it("leaves line 456 missing while a question it reaches is unanswered, never assumed", () => {
    for (const [name, question] of [
      ["qc-work-premium-adult-student-child", CHILD],
      ["qc-work-premium-full-time-student", STUDENT],
      ["qc-work-premium-under-18", MINOR],
      ["qc-work-premium-turned-18-in-december", COUNTED],
    ] as const) {
      const { missing, status } = evaluate(caseOf(name, without(question)));
      expect(missing("p1"), name).toContain(question);
      expect(status("p1", "TP1.456"), name).toBe("missing");
    }
  });

  it("counts an RL-8 with an amount in box A as a full-time student, even answered No", () => {
    const { value } = evaluate(caseOf("qc-work-premium-full-time-student", answering({ [STUDENT]: "no" })));
    expect([value("p1", "QCP.student"), value("p1", "QCP.eligible"), value("p1", "QCP.87"), value("p1", "TP1.456")]).toEqual(["1", "0", "1113.6", "0"]);
    // Without the slips, No is not a student.
    const noSlip = evaluate(caseOf("qc-work-premium-full-time-student", (input) => {
      input.slips = input.slips.filter((slip) => slip.type !== "RL8" && slip.type !== "T2202");
      answering({ [STUDENT]: "no", [STATUS]: "yes" })(input);
    }));
    expect([noSlip.value("p1", "QCP.student"), noSlip.value("p1", "TP1.456")]).toEqual(["0", "1113.6"]);
  });

  it("gives column 2 to an eligible individual under 18 with the impairment, or whose eligible spouse under 18 has it", () => {
    // Column 2 has no age test of its own (Taxation Act s. 1029.8.116.5.0.1, second paragraph, c): an emancipated
    // 16-year-old with line 376's impairment gets 13.6% of $8,000 less $1,200, with no reduction, not column 1's $649.60.
    const emancipated = evaluate(caseOf("qc-work-premium-under-18", answering({ hasDisability: true, [MINOR]: true, [STUDENT]: "no", [COUNTED]: false, [STATUS]: "yes" })));
    expect([emancipated.value("p1", "QCP.adapted"), emancipated.value("p1", "TP1.456")]).toEqual(["1", "924.8"]);
    // The spouse with the impairment is 17 (asked whether someone counts them as their child): the one who works claims
    // the same column 2 as with an adult spouse.
    const adult = evaluate(caseOf("qc-couple-adapted-work-premium")).value("p1", "TP1.456");
    const minor = evaluate(caseOf("qc-couple-adapted-work-premium", (input) => {
      input.people[1]!.birthDate = "2009-03-28";
      answering({ [COUNTED]: false }, "p2")(input);
    }));
    expect([minor.value("p1", "QCP.adapted"), minor.value("p2", "QCP.adapted")]).toEqual(["1", "1"]);
    expect(minor.value("p1", "TP1.456")).toBe(adult);
    expect(Number(adult)).toBeGreaterThan(0);
  });
});

describe("Quebec's work premium: the status condition (SUG-11947)", () => {
  it("refuses line 456 on Not sure, with the guide's conditions and no answer in the words, never 0", () => {
    const single = evaluate(caseOf("qc-work-premium-status-no", answering({ [STATUS]: "unsure" })));
    expect(single.value("p1", "TP1.456")).toBeNull();
    expect(PREMIUM(single.unhandled("p1"))).toEqual([STATUS_REFUSAL]);
    // The couple's preferred claimant unsure, even with the other spouse's answer stored as Yes: both lines refused, and the
    // premium doesn't move.
    const couple = evaluate(caseOf("qc-work-premium-couple-preferred-yes", (input) => {
      answering({ [STATUS]: "unsure" })(input);
      answering({ [STATUS]: "yes" }, "p2")(input);
    }));
    expect([couple.value("p1", "TP1.456"), couple.value("p2", "TP1.456")]).toEqual([null, null]);
    expect(PREMIUM(couple.unhandled("p1"))).toEqual([STATUS_REFUSAL]);
    expect(PREMIUM(couple.unhandled("p2"))).toEqual([OTHER_SPOUSE_REFUSAL]);
    expect(couple.asked("p2")).not.toContain(STATUS);
    // After the first claimant's No, the other spouse unsure: 0 and refused.
    const after = evaluate(caseOf("qc-work-premium-couple-preferred-no", answering({ [STATUS]: "unsure" }, "p2")));
    expect(after.value("p1", "TP1.456")).toBe("0");
    expect(after.value("p2", "TP1.456")).toBeNull();
    expect(PREMIUM(after.unhandled("p2"))).toEqual([STATUS_REFUSAL]);
    for (const words of [STATUS_REFUSAL, OTHER_SPOUSE_REFUSAL, SENIOR_REFUSAL]) expect(words).not.toMatch(/not sure|unsure/i);
  });

  it("refuses line 463 on Not sure", () => {
    const { value, unhandled } = evaluate(caseOf("qc-senior-assistance-couple-yes", answering({ [SENIOR]: "unsure" })));
    expect(value("p1", "TP1.463")).toBeNull();
    expect(unhandled("p1")).toEqual([SENIOR_REFUSAL]);
  });

  it("leaves the line missing without an answer, and asks it where it is to be given", () => {
    const single = evaluate(caseOf("qc-work-premium-status-no", without(STATUS)));
    expect(single.missing("p1")).toContain(STATUS);
    expect(single.status("p1", "TP1.456")).toBe("missing");
    const first = evaluate(caseOf("qc-work-premium-couple-preferred-yes", without(STATUS)));
    expect([first.status("p1", "TP1.456"), first.status("p2", "TP1.456")]).toEqual(["missing", "missing"]);
    expect(first.missing("p1")).toContain(STATUS);
    expect(first.asked("p2")).not.toContain(STATUS);
    expect([PREMIUM(first.unhandled("p1")), PREMIUM(first.unhandled("p2"))]).toEqual([[], []]);
    const second = evaluate(caseOf("qc-work-premium-couple-preferred-no", without(STATUS, "p2")));
    expect(second.value("p1", "TP1.456")).toBe("0");
    expect(second.status("p2", "TP1.456")).toBe("missing");
    expect(second.missing("p2")).toContain(STATUS);
    const senior = evaluate(caseOf("qc-senior-assistance-single-no", without(SENIOR)));
    expect(senior.missing("p1")).toContain(SENIOR);
    expect(senior.status("p1", "TP1.463")).toBe("missing");
  });

  it("asks neither question where its credit is 0", () => {
    // No premium at 11.6%, or at any rate.
    for (const name of ["high-income-couple-qc", "ei-repaid-qc"]) {
      const { asked } = evaluate(caseOf(name));
      for (const personId of name === "ei-repaid-qc" ? ["p1"] : ["p1", "p2"]) expect(asked(personId), `${name} ${personId}`).not.toContain(STATUS);
    }
    // Not an eligible individual.
    for (const name of ["qc-work-premium-full-time-student", "qc-adapted-work-premium-full-time-student", "qc-work-premium-under-18", "qc-work-premium-turned-18-in-december"]) {
      expect(evaluate(caseOf(name)).asked("p1"), name).not.toContain(STATUS);
    }
    expect(evaluate(caseOf("qc-work-premium-couple-student-spouse")).asked("p1")).not.toContain(STATUS);
    expect(evaluate(caseOf("qc-work-premium-couple-no-other-student")).asked("p2")).not.toContain(STATUS);
    expect(evaluate(caseOf("qc-work-premium-status-no", answering({ [STUDENT]: "yes" }))).asked("p1")).not.toContain(STATUS);
    // The senior credit: not on the spouse's return of a couple prepared together, not under 70 without a spouse of 70 here,
    // and not at a family income above the credit's maximum.
    expect(evaluate(caseOf("qc-senior-assistance-couple-yes")).asked("p2")).not.toContain(SENIOR);
    const younger = evaluate(caseOf("qc-senior-assistance-single-no", (input) => {
      input.people[0]!.birthDate = "1958-11-03";
      without(SENIOR)(input);
    }));
    expect(younger.asked("p1")).not.toContain(SENIOR);
    expect(younger.value("p1", "TP1.463")).toBe("0");
    const richer = evaluate(caseOf("qc-senior-assistance-single-no", (input) => {
      for (const slip of input.slips) {
        if (slip.type === "T4AP") slip.boxes = { ...slip.boxes, 14: "60000.00", 20: "60000.00" };
        if (slip.type === "RL2") slip.boxes = { ...slip.boxes, C_QPP: "60000.00" };
      }
      without(SENIOR)(input);
    }));
    expect(richer.value("p1", "QC.family")).toBe("68800");
    expect(richer.value("p1", "QC.seniorAmount")).toBe("0");
    expect(richer.asked("p1")).not.toContain(SENIOR);
  });

  it("asks the spouse who claims first, and the other only after a No and only if an eligible individual", () => {
    const yes = evaluate(caseOf("qc-work-premium-couple-preferred-yes"));
    expect([yes.asked("p1").includes(STATUS), yes.asked("p2").includes(STATUS)]).toEqual([true, false]);
    const no = evaluate(caseOf("qc-work-premium-couple-preferred-no"));
    expect([no.asked("p1").includes(STATUS), no.asked("p2").includes(STATUS)]).toEqual([true, true]);
    expect([no.value("p1", "TP1.456"), no.value("p2", "TP1.456")]).toEqual(["0", "1882.45"]);
    // The other spouse a full-time student: the one who isn't claims first, and the student is never asked.
    const student = evaluate(caseOf("qc-work-premium-couple-no-other-student"));
    expect([student.asked("p1").includes(STATUS), student.asked("p2").includes(STATUS)]).toEqual([true, false]);
    // Equal work income: the person preparing is asked first, whoever that is.
    for (const name of ["qc-work-premium-couple-equal-income", "qc-work-premium-couple-equal-income-roles-reversed"]) {
      const equal = evaluate(caseOf(name));
      expect([equal.asked("p1").includes(STATUS), equal.asked("p2").includes(STATUS)], name).toEqual([true, false]);
      expect([equal.value("p1", "QCP.first"), equal.value("p2", "QCP.first")], name).toEqual(["1", "0"]);
    }
  });

  it("gives the other spouse the same premium after a No, column 2 included when only the lower earner has line 376", () => {
    const { value } = evaluate(caseOf("qc-work-premium-couple-preferred-no", answering({ hasDisability: true }, "p2")));
    expect([value("p1", "QCP.adapted"), value("p2", "QCP.adapted")]).toEqual(["1", "1"]);
    // Column 2 for the couple: 13.6% of $20,000 less $1,200, with no reduction (family income $18,670).
    expect([value("p1", "QCP.87"), value("p2", "QCP.87")]).toEqual(["2556.8", "2556.8"]);
    expect([value("p1", "TP1.456"), value("p2", "TP1.456")]).toEqual(["0", "2556.8"]);
  });

  it("gates the senior assistance credit in both years", () => {
    const y2026 = evaluate(caseOf("qc-senior-assistance-couple-yes", answering({ [SENIOR]: "no" })));
    expect([y2026.value("p1", "QC.seniorAmount"), y2026.value("p1", "TP1.463")]).toEqual(["3923.42", "0"]);
    const input2025 = structuredClone(goldenInput("ca-2025/senior-couple-qc"));
    const yes2025 = evaluate(input2025, 2025);
    expect(Number(yes2025.value("p1", "TP1.463"))).toBeGreaterThan(0);
    input2025.answers.p1![SENIOR] = "no";
    const no2025 = evaluate(input2025, 2025);
    expect(no2025.value("p1", "TP1.463")).toBe("0");
    expect(no2025.value("p1", "QC.seniorAmount")).toBe(yes2025.value("p1", "TP1.463"));
  });

  it("counts an unanswered status answer as No in a what-if, and as Yes at best, so no saving rests on it", () => {
    for (const [name, question, line, credit] of [
      ["qc-work-premium-status-no", STATUS, "TP1.456", "1089.63"],
      ["qc-senior-assistance-single-no", SENIOR, "TP1.463", "2000"],
    ] as const) {
      const input = caseOf(name, without(question));
      expect(rules.questions.get(question)!.whatIf).toEqual({ counts: "no", atBest: "yes" });
      const counted = new Evaluation(rules, whatIfInput(rules, input));
      expect([counted.line("p1", line).value?.toString(), counted.line("p1", line).status], name).toEqual(["0", "complete"]);
      const atBest = new Evaluation(rules, whatIfInput(rules, input, "atBest"));
      expect(atBest.line("p1", line).value?.toString(), name).toBe(credit);
      // Never kept: the input itself still has no answer.
      expect(input.answers.p1![question]).toBeUndefined();
    }
  });
});
