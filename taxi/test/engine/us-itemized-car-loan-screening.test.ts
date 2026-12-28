import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { partApplies } from "../../src/app/shared/progress.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The Schedule A items and the car loan conditions the US return neither asked nor named (SUG-8981, from the audit's
// gaps, SUG-8913): the items of Schedule A no question takes (sa6251-G7), and what the car loan interest leaves out, a
// second car of the same person and the VIN (s1a23-G10). The golden cases (us-2026: itemized-not-taken-*.json,
// joint-spouse-itemized-not-taken-refused.json, disaster-loss-standard-deduction-refused.json,
// car-loan-second-car-refused.json, joint-spouse-car-loan-second-car-refused.json) give each refusal's words and the
// lines. This checks the owner's conditions on each new question (SUG-4212): it is asked only where its answer changes
// the return, and an answer to it where it isn't asked changes no line, message, form to add or note.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string, year = 2026) =>
  structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-${year}`, `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withoutAnswer = (input: EngineInput, id: string, personId = "p1"): EngineInput => {
  const changed = structuredClone(input);
  delete changed.answers[personId]![id];
  return changed;
};
const withBoxes = (input: EngineInput, boxes: Record<string, string>, slip = 0): EngineInput => {
  const changed = structuredClone(input);
  changed.slips[slip]!.boxes = { ...changed.slips[slip]!.boxes, ...boxes };
  return changed;
};
const person = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).questions;
const unhandled = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).unhandled;
const value = (input: EngineInput, line: string, personId = "p1", rules = rules2026) => new Evaluation(rules, input).line(personId, line).value?.toString() ?? null;
/** Each of the rules' lines for one person (not those for each dependant), worked out or null. */
const lines = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules2026, input);
  const own = [...rules2026.lines.values()].filter((line) => (line.each ?? "person") === "person").map((line) => line.id);
  return Object.fromEntries(own.map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null]));
};
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput) => {
  const evaluation = new Evaluation(rules2026, input);
  return evaluation.result().people.map(({ personId, lines, missing, estimates, unhandled }) => ({
    personId,
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules2026, evaluation, personId),
    finish: notesOf(rules2026, evaluation, personId, "finish"),
    worksheet: notesOf(rules2026, evaluation, personId, "worksheet"),
    mail: mailOf(rules2026, evaluation, personId),
  }));
};
const help = (id: string, rules = rules2026) => (rules.questions.get(id)!.help ?? "").replace(/\s+/g, " ");
const notes = (input: EngineInput, where: "finish" | "worksheet", personId = "p1", rules = rules2026) => notesOf(rules, new Evaluation(rules, input), personId, where);

const ITEMS = /^A Schedule A item this app doesn't work out yet: general sales taxes instead of income taxes \(line 5a\), points not on a Form 1098 \(line 8c\), investment interest \(line 9, Form 4952\), gifts to charity carried over from an earlier year \(line 14\), a casualty or theft loss \(line 16, Form 4684\), or another itemized deduction \(line 17\), a net qualified disaster loss with the standard deduction included \(lines 17b and 17c\)$/;
const ITEMS_SPOUSE = /^Your spouse has a Schedule A item this app doesn't work out yet: general sales taxes /;
const ITEMS_2025 = /^A Schedule A item this app doesn't work out yet: general sales taxes instead of income taxes \(line 5a\), points not on a Form 1098 \(line 8c\), investment interest \(line 9, Form 4952\), gifts to charity carried over from an earlier year \(line 13\), a casualty or theft loss \(line 15, Form 4684\), or another itemized deduction \(line 16\), a net qualified disaster loss added to the standard deduction included$/;
const CAR = "Interest on loans for more than one car that qualifies: Schedule 1-A, Part IV, takes each car's interest on its own row, with its VIN, which this app doesn't work out yet";
const CAR_SPOUSE = "Your spouse's interest on loans for more than one car that qualifies: Schedule 1-A, Part IV, takes each car's interest on its own row, with its VIN, which this app doesn't work out yet";
const VIN =
  "Schedule 1-A, line 28: write the vehicle identification number (VIN) of each car whose loan interest is deducted in column (i), on the row with that car's interest, and check Yes under it for (1), its original use, and (2), its final assembly in the United States. Taxi doesn't ask for the VIN";
const VIN_2025 = "Schedule 1-A, line 22: write the vehicle identification number (VIN) of each car whose loan interest is deducted in column (i), on the row with that car's interest. Taxi doesn't ask for it";

describe("the Schedule A items the US return doesn't take (sa6251-G7)", () => {
  it("asks each person who opens the itemized card, with the items in each year's own line numbers", () => {
    for (const rules of [rules2025, rules2026]) {
      const question = rules.questions.get("itemizedNotTaken")!;
      expect([question.parent, question.askedWhen, question.options, question.default]).toEqual(["hasItemized", undefined, ["no", "yes"], "no"]);
      expect(question.ask).toBe("You have another Schedule A item, listed below, that Taxi doesn't take");
    }
    expect(help("itemizedNotTaken")).toBe(
      "General sales taxes instead of state and local income taxes (Schedule A, line 5a); points on a home loan not shown on a Form 1098 (line 8c); investment interest (line 9, Form 4952); gifts to charity carried over from an earlier year (line 14); a casualty or theft loss in a federally or state-declared disaster (line 16, Form 4684); and other itemized deductions (line 17), such as gambling losses, or a net qualified disaster loss (line 17b), which is added to the standard deduction there if you don't itemize (line 17c). If you have one of them, answer Yes: Taxi can't prepare your return with it yet, and the return says so.",
    );
    expect(help("itemizedNotTaken", rules2025)).toContain("carried over from an earlier year (line 13); a casualty or theft loss in a federally declared disaster (line 15, Form 4684); and other itemized deductions (line 16)");
    // Itemizing's own help names every item the card asks about, and sends someone with a disaster loss there even if
    // they don't itemize.
    expect(help("hasItemized")).toMatch(/Taxi doesn't take Schedule A's other items: general sales taxes instead of income taxes, points not on a Form 1098, investment interest, gifts to charity carried over from an earlier year, a casualty or theft loss in a federally or state-declared disaster, and other itemized deductions, such as gambling losses\. The card asks about them\. Answer Yes for a net qualified disaster loss too, even if you take the standard deduction\.$/);
    expect(help("hasItemized", rules2025)).toMatch(/Taxi doesn't take Schedule A's other items: general sales taxes instead of income taxes, points not on a Form 1098, investment interest, gifts to charity carried over from an earlier year, a casualty or theft loss in a federally declared disaster, and other itemized deductions, such as gambling losses\. The card asks about them\. Answer Yes for a net qualified disaster loss too/);
    // Asked of someone with the card open, and not of someone without it, nor of a joint return's spouse who said No to it.
    expect(asked(golden("itemized-not-taken-no"))).toContain("itemizedNotTaken");
    expect(asked(golden("car-loan-single"))).not.toContain("itemizedNotTaken");
    const joint = golden("itemized-joint");
    expect([asked(joint), asked(joint, "p2")].map((each) => each.includes("itemizedNotTaken"))).toEqual([true, false]);
    // The spouse who opens their own card is asked too: their items are on the joint return.
    expect(asked(golden("joint-spouse-itemized-not-taken-refused"), "p2")).toContain("itemizedNotTaken");
  });

  it("refuses a Yes in the person's own words or the spouse's, whether or not the return itemizes, and a No leaves the lines as they were", () => {
    expect(unhandled(golden("itemized-not-taken-refused"))).toEqual([expect.stringMatching(ITEMS)]);
    expect(unhandled(golden("joint-spouse-itemized-not-taken-refused"))).toEqual([expect.stringMatching(ITEMS_SPOUSE)]);
    // Someone who doesn't itemize, with a net qualified disaster loss for line 17c: refused all the same.
    const disaster = golden("disaster-loss-standard-deduction-refused");
    expect(unhandled(disaster)).toEqual([expect.stringMatching(ITEMS)]);
    const disasterNo = withAnswers(disaster, { itemizedNotTaken: "no" });
    expect([unhandled(disasterNo), value(disasterNo, "SA.17"), value(disasterNo, "F1040.12e")]).toEqual([[], "0", "16100"]);
    // A No reads the same lines as the answer unanswered (an estimate of No), and the case's lines are hand-worked.
    const no = golden("itemized-not-taken-no");
    expect(lines(no)).toEqual(lines(withoutAnswer(no, "itemizedNotTaken")));
    expect([value(no, "F1040.12e"), value(no, "F1040.24"), unhandled(no)]).toEqual(["18200", "4771", []]);
    expect(lines(withAnswers(golden("joint-spouse-itemized-not-taken-refused"), { itemizedNotTaken: "no" }, "p2"))).toMatchObject({ "SA.17": "20000", "F1040.12e": "32200" });
  });

  it("refuses a Yes on a separate return whose couple's choice of the standard deduction is made, which reads no total", () => {
    // Both returns here, filed separately: the choice to itemize is the couple's (itemizeTogether). Once it is the
    // standard deduction, line 12e doesn't take the Schedule A total, yet a net qualified disaster loss goes with that
    // standard deduction (line 17c): SCOPE.return reads the item too, whatever else reads the total.
    const separate = withAnswers(golden("itemized-separate-salt"), { itemizeTogether: "standard" });
    expect([unhandled(separate), value(separate, "F1040.12e")]).toEqual([[], "16100"]);
    expect(unhandled(withAnswers(separate, { itemizedNotTaken: "yes" }))).toEqual([expect.stringMatching(ITEMS)]);
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const standard = golden("car-loan-single");
    expect(shown(withAnswers(standard, { itemizedNotTaken: "yes" }))).toEqual(shown(standard));
    const joint = golden("itemized-joint");
    expect(shown(withAnswers(joint, { itemizedNotTaken: "yes" }, "p2"))).toEqual(shown(joint));
  });

  it("is 2025's too, in 2025's line numbers", () => {
    const joint = golden("itemized-joint", 2025);
    expect(asked(joint, "p1", rules2025)).toContain("itemizedNotTaken");
    expect(unhandled(withAnswers(joint, { itemizedNotTaken: "yes" }), "p1", rules2025)).toEqual([expect.stringMatching(ITEMS_2025)]);
    expect(unhandled(joint, "p1", rules2025)).toEqual([]);
  });
});

describe("car loan interest (s1a23-G10)", () => {
  it("says what the interest and the car leave out, in both years", () => {
    for (const rules of [rules2025, rules2026]) {
      expect(help("hasCarLoan", rules)).toContain("pickup truck or motorcycle with a gross vehicle weight rating under 14,000 pounds (Schedule 1-A, Part IV)");
      expect(help("carLoanInterest", rules)).toBe(
        "The interest only, not the payments of the loan itself. Your lender's statement shows it. Leave out interest you deduct as a business or rental expense (on Schedule C, E or F), and the interest on any part of the loan that paid for liability insurance, a trailer, or what you still owed on a car you traded in (negative equity). Filing jointly, enter a loan you both pay for one of you only.",
      );
      expect(help("carLoanQualifies", rules)).toContain("its gross vehicle weight rating is under 14,000 pounds;");
      expect(help("carLoanQualifies", rules)).toMatch(/Finish reminds you to write the car's VIN on Schedule 1-A\.$/);
    }
  });

  it("asks about another car that qualifies only while its interest could raise the deduction, and refuses a Yes in the person's own words or the spouse's", () => {
    const question = rules2026.questions.get("carLoanSecondCar")!;
    expect([question.parent, question.askedWhen, question.default]).toEqual(["hasCarLoan", { line: "US.carLoanMoreCars" }, "no"]);
    expect(question.ask).toBe("You also paid interest on a loan for another car that qualifies");
    // A second car with part of its interest on Schedule C, E or F still takes a row for the rest (the tax check SUG-11599,
    // T1: column (ii) is the part deducted there, column (iii) the rest).
    expect(help("carLoanSecondCar")).toMatch(/^Another new car that meets every condition above, with interest you don't deduct on Schedule C, E or F\./);
    // The sources name Part IV, not 2025's line numbers, which 2026 numbers differently (the tax check SUG-11599, M1).
    for (const rules of [rules2025, rules2026]) {
      expect(rules.lines.get("US.carLoanMoreCars")!.source).toBe("Schedule 1-A, Part IV: the interest of every car together, at most $10,000, less the phase-out");
      expect((rules.lines.get("S1A.23")!.source ?? "").replace(/\s+/g, " ")).toContain("Instructions, Schedule 1-A, Part IV: \"for each entered VIN, enter the QPVLI");
    }
    // One car's $6,000 at $60,000 of wages: asked. Not asked with interest that doesn't count (a car that doesn't
    // qualify, or none), with $10,000 of it already (the most, S1A.24), or where the phase-out takes it all ($150,000 of
    // modified AGI: $10,000 off); at $145,000 the phase-out leaves $1,000, and it is asked (the second opinion's finding).
    const single = withAnswers(golden("car-loan-second-car-refused"), { carLoanSecondCar: "no" });
    const cases = [
      [single, true],
      [withAnswers(single, { carLoanQualifies: "no" }), false],
      [withAnswers(single, { carLoanInterest: "0" }), false],
      [withAnswers(single, { carLoanInterest: "10000" }), false],
      [withAnswers(single, { carLoanInterest: "9999.99" }), true],
      [withBoxes(single, { 1: "150000", 5: "150000" }), false],
      [withBoxes(single, { 1: "145000", 5: "145000" }), true],
      [golden("tips-overtime-joint-phase-out"), false],
    ] as const;
    for (const [index, [input, applies]] of cases.entries()) {
      expect(partApplies(rules2026, question, () => "", (line) => value(input, line) !== "0"), `case ${index}`).toBe(applies);
      expect(asked(input).includes("carLoanSecondCar"), `case ${index}`).toBe(applies);
    }
    expect(unhandled(golden("car-loan-second-car-refused"))).toEqual([CAR]);
    const joint = golden("joint-spouse-car-loan-second-car-refused");
    expect(unhandled(joint)).toEqual([CAR_SPOUSE]);
    // The spouse with the car is asked, on their side; the person preparing, with none, isn't. With the person
    // preparing's $4,000 too, the return's $10,000 reaches the most, and the spouse isn't asked either.
    expect([asked(joint).includes("carLoanSecondCar"), asked(joint, "p2").includes("carLoanSecondCar")]).toEqual([false, true]);
    const both = withAnswers(joint, { hasCarLoan: true, carLoanInterest: "4000", carLoanQualifies: "yes" });
    expect([asked(both).includes("carLoanSecondCar"), asked(both, "p2").includes("carLoanSecondCar"), unhandled(both)]).toEqual([false, false, []]);
    // The joint return's phase-out, with unequal incomes, read the same from both sides: at $250,000 of modified AGI
    // ($210,000 and $40,000) it takes $10,000, so the spouse isn't asked and their Yes is ignored; at $245,000 it takes
    // $9,000, and they are asked and refused (the second opinion's second pass).
    const phasedOut = withBoxes(joint, { 1: "210000", 5: "210000" });
    expect([value(phasedOut, "S1A.29"), value(phasedOut, "S1A.29", "p2"), asked(phasedOut, "p2").includes("carLoanSecondCar"), unhandled(phasedOut)]).toEqual(["10000", "10000", false, []]);
    const leftSome = withBoxes(joint, { 1: "205000", 5: "205000" });
    expect([value(leftSome, "S1A.29", "p2"), asked(leftSome, "p2").includes("carLoanSecondCar"), unhandled(leftSome)]).toEqual(["9000", true, [CAR_SPOUSE]]);
    for (const [input, applies] of [[phasedOut, false], [leftSome, true]] as const) {
      expect(partApplies(rules2026, question, () => "", (line) => value(input, line, "p2") !== "0")).toBe(applies);
    }
    // A No leaves the lines as they were: the $6,000 deducted, or the spouse's $6,000.
    expect([unhandled(single), value(single, "S1A.30")]).toEqual([[], "6000"]);
    expect(lines(single)).toEqual(lines(withoutAnswer(single, "carLoanSecondCar")));
    const jointNo = withAnswers(joint, { carLoanSecondCar: "no" }, "p2");
    expect([unhandled(jointNo), value(jointNo, "S1A.23"), value(jointNo, "S1A.30")]).toEqual([[], "6000", "6000"]);
    // 2025 shares it.
    const single2025 = withAnswers(golden("car-loan-single", 2025), { carLoanInterest: "6000" });
    expect(asked(single2025, "p1", rules2025)).toContain("carLoanSecondCar");
    expect(unhandled(withAnswers(single2025, { carLoanSecondCar: "yes" }), "p1", rules2025)).toEqual([CAR]);
  });

  it("asks the spouse on a joint return exactly where the return reads their answer, though their side works out another modified AGI", () => {
    // Dependent care benefits are excluded on the joint return's side, the person preparing's, whose dependants they
    // follow; the spouse's side counts box 10 as wages. At the return's $245,000 of modified AGI ($250,000 from the
    // spouse's side), the phase-out of $9,000 leaves some of the spouse's $6,000: their card asks, and a Yes refuses.
    for (const [year, rules] of [[2026, rules2026], [2025, rules2025]] as const) {
      const question = rules.questions.get("carLoanSecondCar")!;
      const care = withAnswers(withBoxes(golden("care-benefits-and-credit", year), { 1: "215000", 5: "220000" }), { hasCarLoan: true, carLoanInterest: "6000", carLoanQualifies: "yes" }, "p2");
      expect([value(care, "S1A.29", "p1", rules), value(care, "S1A.29", "p2", rules)], `${year}`).toEqual(["9000", "10000"]);
      expect(partApplies(rules, question, () => "", (line) => value(care, line, "p2", rules) !== "0"), `${year}`).toBe(true);
      expect(asked(care, "p2", rules), `${year}`).toContain("carLoanSecondCar");
      expect(unhandled(withAnswers(care, { carLoanSecondCar: "yes" }, "p2"), "p1", rules), `${year}`).toEqual([CAR_SPOUSE]);
      expect(unhandled(withAnswers(care, { carLoanSecondCar: "no" }, "p2"), "p1", rules), `${year}`).toEqual([]);
    }
  });

  it("changes nothing with a Yes where it isn't asked", () => {
    const single = withAnswers(golden("car-loan-second-car-refused"), { carLoanSecondCar: "no" });
    for (const input of [
      withAnswers(single, { carLoanQualifies: "no" }),
      golden("car-loan-single"),
      withBoxes(single, { 1: "150000", 5: "150000" }),
    ]) {
      expect(shown(withAnswers(input, { carLoanSecondCar: "yes" }))).toEqual(shown(input));
    }
    const joint = withAnswers(golden("joint-spouse-car-loan-second-car-refused"), { carLoanSecondCar: "no" }, "p2");
    expect(shown(withAnswers(joint, { carLoanSecondCar: "yes" }))).toEqual(shown(joint));
    const both = withAnswers(joint, { hasCarLoan: true, carLoanInterest: "4000", carLoanQualifies: "yes" });
    expect(shown(withAnswers(both, { carLoanSecondCar: "yes" }, "p2"))).toEqual(shown(both));
  });

  it("reminds Finish and the worksheet to write each car's VIN, on line 28 for 2026, whenever the deduction is more than 0", () => {
    const single = golden("car-loan-single");
    for (const where of ["finish", "worksheet"] as const) {
      expect(notes(single, where), where).toContain(VIN);
      // The spouse's car on a joint return.
      expect(notes(withAnswers(golden("joint-spouse-car-loan-second-car-refused"), { carLoanSecondCar: "no" }, "p2"), where), where).toContain(VIN);
      // No car, a car that doesn't qualify, or a deduction phased out to 0 (modified AGI of $160,000: $12,000 off).
      expect(notes(withAnswers(single, { hasCarLoan: false }), where), where).not.toContain(VIN);
      expect(notes(withAnswers(single, { carLoanQualifies: "no" }), where), where).not.toContain(VIN);
      const phasedOut = withBoxes(single, { 1: "160000", 5: "160000" });
      expect([value(phasedOut, "S1A.23"), value(phasedOut, "S1A.30")]).toEqual(["12000", "0"]);
      expect(notes(phasedOut, where), where).not.toContain(VIN);
      // 2025's names its form's line 22.
      expect(notes(golden("car-loan-single", 2025), where, "p1", rules2025), where).toContain(VIN_2025);
    }
  });
});
