import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The care credit's shared rules after incident SUG-8918 (C1, C4 and C6; SUG-8922): the number each qualifying person
// needs, a student spouse's 5 months and the under-13 test at the year's end, in what the golden cases don't show: the
// notes on Finish, New York's number to come, an answer from before to the question the month counts replace, and the
// January 1 birthday in 2025 too. The amounts are the golden cases' (test/golden/us-2026/care-*.json, ny-care-*.json and
// ca-care-*.json, from SUG-9236 and SUG-9806).

const rules2025 = rulesFor("us", 2025)!;
const rules = rulesFor("us", 2026)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const line = (input: EngineInput, id: string, owner = "p1") => new Evaluation(rules, input).line(owner, id).value?.toString() ?? null;
const finish = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish");
const worksheet = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "worksheet");
const unhandled = (input: EngineInput) => new Evaluation(rules, input).result().people.find((person) => person.personId === "p1")!.unhandled;
const withTin = (input: EngineInput, dependantTin: string) => {
  input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: false, dependantTin };
  return input;
};
/** The notes of this change: the ones that name a care credit. */
const care = (notes: string[]) => notes.filter((note) => /dependent care|IT-216|FTB 3506/.test(note));

describe("the care credit's numbers, months and ages (incident SUG-8918)", () => {
  it("say on Finish, never on the worksheet, why a qualifying person is left out or depends on an ITIN to come", () => {
    expect(care(finish(golden("care-child-no-tin")))).toEqual([
      "Ivo Quill needs a social security number, an ITIN or an ATIN written on Form 2441, whenever it was issued, to count for the credit for child and dependent care expenses: until Ivo Quill has one, Taxi leaves them off Form 2441 and out of that credit, which can then be claimed on an amended return (Form 1040-X)",
    ]);
    expect(care(finish(golden("care-child-itin-applying")))).toEqual([
      "The credit for child and dependent care expenses on this return counts Ivo Quill once the IRS issues the ITIN and enters it on the return",
    ]);
    expect(care(finish(withTin(golden("care-child-itin-applying"), "renewing")))).toEqual([
      "The credit for child and dependent care expenses on this return counts Ivo Quill, and may not be allowed unless the IRS renews their ITIN",
    ]);
    // A parent who isn't a dependent: a Form W-7 for the care credit must be for a dependent the return lists.
    expect(care(finish(golden("care-parent-not-dependent-itin-applying")))).toEqual([
      "Ama Okafor needs a social security number, an ITIN or an ATIN written on Form 2441 for the credit for child and dependent care expenses to count them. A Form W-7 sent with your return for this credit must be for a dependent the return lists (Instructions for Form W-7, Child and dependent care credit), and Ama Okafor isn't one: Ama Okafor can apply as the W-7 instructions allow, for example with their own return if they file one. Until Ama Okafor has a number, Taxi leaves them out of the credit; once they have it, the credit can be claimed on an amended return (Form 1040-X)",
    ]);
    // Her ITIN issued: no note, and the credit counts her.
    expect(care(finish(golden("care-parent-not-dependent-itin")))).toEqual([]);
    for (const name of ["care-child-no-tin", "care-child-itin-applying", "care-parent-not-dependent-itin-applying"]) expect(care(worksheet(golden(name))), name).toEqual([]);
  });

  it("ask each qualifying person's number, a dependent's or not, after what makes them one", () => {
    const parent = golden("care-parent-not-dependent-itin-applying");
    delete parent.family.dependants[0]!.answers!.dependantTin;
    delete parent.family.dependants[0]!.answers!.hasSSN;
    const asked = new Evaluation(rules, parent).result().dependants[0]!.questions;
    expect(asked).toEqual(expect.arrayContaining(["cantCareForSelf", "hasSSN"]));
    expect(asked.indexOf("cantCareForSelf")).toBeLessThan(asked.indexOf("hasSSN"));
    // A child with no number: their care isn't asked, as the credit can't count it.
    const child = golden("care-child-no-tin");
    delete child.family.dependants[0]!.answers!.careExpenses;
    expect(new Evaluation(rules, child).result().dependants[0]!.questions).not.toContain("careExpenses");
    expect(line(child, "F1040.34")).toBe("212");
  });

  it("give no New York credit, and say why, while an ITIN is to come, and none without the filers' numbers", () => {
    // ny-care-child-atin's household, with the child's ITIN: New York counts it.
    const itin = withTin(golden("ny-care-child-atin"), "itin");
    expect(line(itin, "IT216.14")).not.toBe("0");
    // Renewed with the return: issued, so the same.
    expect(line(withTin(golden("ny-care-child-atin"), "renewing"), "IT216.14")).toBe(line(itin, "IT216.14"));
    // Applied for with the return: on federal line 2, but no New York credit and no IT-216 (IT-216-I, line 3 column E).
    const applying = withTin(golden("ny-care-child-atin"), "applying");
    expect([line(applying, "F2441.2"), line(applying, "S3.2"), line(applying, "IT216.14"), line(applying, "IT201.64")]).toEqual(["1", "1110", "0", "0"]);
    expect(unhandled(applying)).toEqual([]);
    expect(care(finish(applying))).toEqual([
      "The credit for child and dependent care expenses on this return counts Ivo Quill once the IRS issues the ITIN and enters it on the return",
      "New York's credit for child and dependent care needs the social security number or ITIN of you, your spouse on a joint return and each person on Form IT-216, and an ITIN applied for with this return isn't issued yet, so Taxi leaves Form IT-216 out. If it won't come by the due date, file this New York return without it and claim the credit on an amended return once the number comes, or extend the New York return with Form IT-370 and, once it comes, answer that you have it and print the return again (IT-216-I, line 3 column E)",
    ]);
    // The filer with no number, nor one applied for: no New York credit; the federal one has no such condition.
    const filer = { ...itin, answers: { ...itin.answers, p1: { ...itin.answers.p1, hasValidSSN: false, tin: "none" } } };
    expect([line(filer, "S3.2"), line(filer, "IT216.14")]).toEqual(["1110", "0"]);
    expect(care(finish(filer))).toContain(
      "New York's credit for child and dependent care needs your social security number or ITIN, and your spouse's on a joint return (IT-216-I, line 3 column E): without one, Taxi leaves the credit out of your New York return. Once you have it, you can claim the credit on an amended New York return",
    );
    // The filer's ITIN applied for: the note on the number to come.
    const filerApplying = { ...itin, answers: { ...itin.answers, p1: { ...itin.answers.p1, hasValidSSN: false, tin: "applying" } } };
    expect(line(filerApplying, "IT216.14")).toBe("0");
    expect(care(finish(filerApplying)).some((note) => note.startsWith("New York's credit for child and dependent care needs the social security number or ITIN of you"))).toBe(true);
  });

  it("say on Finish that form FTB 3506 leaves out a dependent whose ITIN is applied for, after line 10's note", () => {
    const notes = finish(golden("ca-care-child-itin-applying")).filter((note) => note.includes("Leo Vale") && /California/.test(note));
    expect(notes).toEqual([
      "No California dependent exemption credit for Leo Vale on this return: Form 540, line 10, counts a dependent only with their SSN, ITIN or ATIN on the return (R&TC 17054(d)). Once the IRS issues the ITIN, you can claim it with an amended Form 540 (check AMENDED at the top) and Schedule X, writing the ITIN on line 10. Or wait to file your California return until the ITIN arrives: filing by October 15, 2027 avoids the late-filing penalty, but any tax you owe is due April 15, 2027",
      "Form FTB 3506 leaves Leo Vale out of the California child and dependent care credit too, though your federal Form 2441 counts them: California counts a qualifying person only with their number on the California return, and an ITIN only once it has been issued (R&TC 17052.6 and IRC 21(e)(10); instructions for form FTB 3506, line 2). Leave Leo Vale off line 2 of form FTB 3506. On the amended return, list them on it with their ITIN, if that raises the credit",
    ]);
    // With no one FTB 3506 counts, its credit is 0 wherever the care was given: not refused for care outside California.
    const outside = golden("ca-care-child-itin-applying");
    outside.answers.p1 = { ...outside.answers.p1, caCareInCalifornia: false };
    expect([line(outside, "F3506.12"), line(outside, "F540.40")]).toEqual(["0", "0"]);
    expect(unhandled(outside)).toEqual([]);
    // Renewed with the return: counted, so no such note.
    expect(finish(golden("ca-care-child-itin-renewing")).filter((note) => note.includes("FTB 3506"))).toEqual([]);
  });

  it("ask a California spouse who was a full-time student about a night school only when their months count", () => {
    const questionsOf = (name: string) => new Evaluation(rules, golden(name)).result().people.find((person) => person.personId === "p2")!.questions;
    expect(questionsOf("ca-care-student-spouse-night-school")).toContain("caCareNightSchool");
    expect(questionsOf("ca-care-student-spouse-3-months")).not.toContain("caCareNightSchool");
    expect(questionsOf("care-student-spouse-5-months")).not.toContain("caCareNightSchool");
  });

  it("leave unread an answer to the question the two month counts replace, without refusing the return", () => {
    const input = golden("care-student-spouse-3-months");
    input.answers.p2 = { ...input.answers.p2, studentOrDisabledMonths: "9" };
    expect([line(input, "F2441.5"), line(input, "S3.2"), line(input, "F1040.34")]).toEqual(["0", "0", "4810"]);
    expect(unhandled(input)).toEqual([]);
    // With only that answer, the two counts are asked: the months unable to care for oneself first, as such a spouse is a
    // qualifying person on line 2, then the student months.
    const before = golden("care-student-spouse-3-months");
    before.answers.p2 = { ...before.answers.p2, studentOrDisabledMonths: "9" };
    delete before.answers.p2!.careStudentMonths;
    delete before.answers.p2!.careDisabledMonths;
    const missing = () => new Evaluation(rules, before).result().people.find((person) => person.personId === "p2")!.missing.map((item) => item.question);
    expect(missing()).toEqual(["careDisabledMonths"]);
    expect(line(before, "F1040.34")).toBeNull();
    before.answers.p2 = { ...before.answers.p2, careDisabledMonths: "0" };
    expect(missing()).toEqual(["careStudentMonths"]);
  });

  it("refuse California's credit with dependent care benefits and a dependent applying for an ITIN, alone on federal line 2 too", () => {
    // ca-care-benefits-child-itin-applying without Ivy: Ned alone on Form 2441 line 2, none on FTB 3506's.
    const input = golden("ca-care-benefits-child-itin-applying");
    input.family.dependants = input.family.dependants.filter((dependant) => dependant.answers?.dependantTin === "applying");
    const evaluation = new Evaluation(rules, input);
    expect(["F2441.2", "F3506.2"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["1", "0"]);
    expect(evaluation.line("p1", "F3506.12").value).toBeNull();
    expect(unhandled(input).join(" ")).toMatch(/its Part IV excludes the benefits paid for everyone's care/);
  });

  it("count a child born on January 1 thirteen years before as 13 all year, in 2025 and 2026 alike", () => {
    const child = (year: number, birthDate: string) => {
      const input = golden("care-born-january-1-2013");
      input.year = year;
      input.family.dependants[1]!.birthDate = birthDate;
      return new Evaluation(year === 2025 ? rules2025 : rules, input).line("d2", "DEP.careChild").value?.toString();
    };
    expect([child(2026, "2013-01-01"), child(2026, "2013-01-02"), child(2026, "2012-12-31"), child(2026, "2014-01-01")]).toEqual(["0", "1", "0", "1"]);
    expect([child(2025, "2012-01-01"), child(2025, "2012-01-02"), child(2025, "2011-12-31"), child(2025, "2013-01-01")]).toEqual(["0", "1", "0", "1"]);
  });
});
