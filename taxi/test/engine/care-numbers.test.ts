import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The care credit's shared rules after incident SUG-8918 (C1, C4 and C6; SUG-8922): the number each qualifying person
// needs, a student spouse's 5 months and the under-13 test at the year's end, in what the golden cases don't show: the
// notes on Finish, New York's number to come, an answer from before to the question the month counts replace, and the
// January 1 birthday in 2025 too. The amounts are the golden cases' (test/golden/us-2026/care-*.json, ny-care-*.json,
// ny-nyc-hoh-care-*.json and ca-care-*.json, from SUG-9236, SUG-9806 and SUG-10862).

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
      "Ivo Quill has no social security number, ITIN or ATIN, so Form 2441 can't list them, and Taxi leaves them out of the credit for child and dependent care expenses: their care doesn't count, and they don't count toward the limit of $6,000 for two or more qualifying persons. If Ivo Quill can get a social security number, apply for one; once it comes, the credit can count them on an amended return (Form 1040-X). If they aren't eligible for one, you can apply for an ITIN for them with Form W-7 sent with this return: answer that you're applying, and the credit counts them once the IRS issues it. A child placed with you for adoption can get an ATIN instead (Form W-7A)",
    ]);
    // With a student spouse's months, nor toward the $500 a month.
    expect(care(finish(golden("care-student-spouse-child-no-tin")))[0]).toMatch(/Form W-7A\)\. Nor do they count toward the \$500 a month a student or disabled spouse is treated as earning$/);
    // With no one on line 2, lines 4 and 5 aren't worked out: the note doesn't ask the student months for its sentence.
    const alone = golden("care-student-spouse-child-no-tin");
    alone.family.dependants = alone.family.dependants.filter((dependant) => dependant.answers?.dependantTin === "none");
    for (const id of ["p1", "p2"]) delete alone.answers[id]!.careStudentMonths;
    expect(new Evaluation(rules, alone).result().people.flatMap((person) => person.missing.map((item) => item.question))).not.toContain("careStudentMonths");
    // A child born in the year with no number and no care: one born and died in it counts with "Died", which Taxi doesn't
    // prepare, so Finish names it.
    const newborn = golden("care-newborn-no-tin");
    newborn.family.dependants[1]!.answers = { ...newborn.family.dependants[1]!.answers, careExpenses: "0" };
    expect(finish(newborn)).toContain(
      "If Bo Mercer was born and died in 2026, Form 2441 counts them with \"Died\" for the number and a copy of the birth certificate, death certificate or hospital records attached, which this app doesn't prepare",
    );
    expect(finish(golden("care-child-no-tin")).some((note) => note.includes("Died"))).toBe(false);
    expect(care(finish(golden("care-child-itin-applying")))).toEqual([
      "The credit for child and dependent care expenses on this return counts Ivo Quill once the IRS issues the ITIN and enters it on the return",
    ]);
    expect(care(finish(withTin(golden("care-child-itin-applying"), "renewing")))).toEqual([
      "The credit for child and dependent care expenses on this return counts Ivo Quill, and may not be allowed unless the IRS renews their ITIN",
    ]);
    // A parent who isn't a dependent: a Form W-7 for the care credit must be for a dependent the return lists.
    expect(care(finish(golden("care-parent-not-dependent-itin-applying")))).toEqual([
      "Ama Okafor needs a social security number, an ITIN or an ATIN on Form 2441 for the credit for child and dependent care expenses to count them. They aren't a dependent on this return, so a Form W-7 for this credit can't be sent with it (Instructions for Form W-7, Child and dependent care credit): they can apply as those instructions allow, for example with their own return if they file one. Until then Taxi leaves them out of the credit: their care doesn't count, and they don't count toward the limit of $6,000 for two or more qualifying persons. Once they have a number, or their ITIN is renewed, the credit can count them on an amended return (Form 1040-X)",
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

  it("give New York's 2026 credit whatever your and your spouse's numbers, and none, saying why, while a qualifying individual's ITIN is to come", () => {
    const newYork = (notes: string[]) => care(notes).filter((note) => note.startsWith("New York's"));
    const PENDING =
      "New York's credit for child and dependent care needs the social security number or ITIN of each qualifying individual on Form IT-216, and an ITIN applied for with this return isn't issued yet, so Taxi leaves Form IT-216 out. If it won't come by the due date, file this New York return without it and claim the credit on an amended return once the number comes, or extend the New York return with Form IT-370 and, once it comes, answer that you have it and print the return again (Tax Law 606(c-2)(4); Form IT-216, line 1, column E)";
    // ny-care-child-atin's household, with the child's ITIN: New York counts it.
    const itin = withTin(golden("ny-care-child-atin"), "itin");
    expect(line(itin, "IT216.14")).not.toBeNull();
    expect(line(itin, "IT216.14")).not.toBe("0");
    expect(unhandled(itin)).toEqual([]);
    // Renewed with the return: issued, so the same.
    const renewing = withTin(golden("ny-care-child-atin"), "renewing");
    expect(line(renewing, "IT216.14")).toBe(line(itin, "IT216.14"));
    expect(unhandled(renewing)).toEqual([]);
    // Applied for with the return: on federal line 2, but no New York credit and no IT-216 (Tax Law 606(c-2)(4)).
    const applying = withTin(golden("ny-care-child-atin"), "applying");
    expect([line(applying, "F2441.2"), line(applying, "S3.2"), line(applying, "IT216.14"), line(applying, "IT201.64")]).toEqual(["1", "1110", "0", "0"]);
    expect(unhandled(applying)).toEqual([]);
    expect(care(finish(applying))).toEqual([
      "The credit for child and dependent care expenses on this return counts Ivo Quill once the IRS issues the ITIN and enters it on the return",
      PENDING,
    ]);
    // An ATIN: refused, with no note on a number to come.
    expect(line(golden("ny-care-child-atin"), "IT216.14")).toBeNull();
    expect(newYork(finish(golden("ny-care-child-atin")))).toEqual([]);
    // From 2026 the filer's and the joint spouse's own numbers don't change the credit, and no New York note names them
    // (Chengjun Yuan's answer on SUG-10487): the golden cases' amounts, with or without a number.
    for (const [name, base] of [
      ["ny-nyc-hoh-care-filer-itin-applying", "ny-nyc-hoh-care"],
      ["ny-nyc-hoh-care-filer-no-tin", "ny-nyc-hoh-care"],
      ["ny-care-credit-2026-joint-spouse-itin-applying", "ny-care-credit-2026-joint"],
      ["ny-care-credit-2026-joint-spouse-no-tin", "ny-care-credit-2026-joint"],
    ] as const) {
      expect(["IT216.14", "IT216.24", "IT201.64"].map((id) => line(golden(name), id)), name).toEqual(["IT216.14", "IT216.24", "IT201.64"].map((id) => line(golden(base), id)));
      expect(newYork(finish(golden(name))), name).toEqual([]);
      expect(unhandled(golden(name)), name).toEqual([]);
    }
    // A child's ITIN applied for still gives 0, with the note, beside a filer with no number too.
    const both = golden("ny-nyc-hoh-care-filer-no-tin-child-itin-applying");
    expect([line(both, "IT216.14"), line(both, "IT216.24"), line(both, "IT201.64")]).toEqual(["0", "0", "0"]);
    expect(newYork(finish(both))).toEqual([PENDING]);
    // Line 1 lists each qualifying individual, care paid or not: a child with no care and an ITIN applied for still gives 0.
    const noCare = golden("ny-care-credit-2026-joint");
    noCare.family.dependants[1]!.answers = { ...noCare.family.dependants[1]!.answers, hasSSN: false, dependantTin: "applying", careExpenses: "0", careAccountPaid: "0" };
    expect([line(noCare, "IT216.1"), line(noCare, "IT216.14")]).toEqual(["2", "0"]);
    expect(newYork(finish(noCare))).toEqual([PENDING]);
    // Only where the number is all the credit waits for (SUG-10540's L2, SUG-10862): with it, the credit would be $80 here...
    expect(newYork(finish(golden("ny-care-credit-over-750000-child-itin-applying")))).toEqual([PENDING]);
    // ...but not where it would be 0 with the number too: line 15's reduction takes all of line 11's $120 at $756,000,
    const reduced = withTin(golden("ny-care-credit-reduced-to-zero"), "applying");
    expect([line(reduced, "NYS.careWithNumbers"), line(reduced, "IT216.14")]).toEqual(["0", "0"]);
    expect(newYork(finish(reduced))).toEqual([]);
    // a spouse who earned nothing leaves line 5 at 0 ("stop", IT-216-I (2026), Line 5),
    const student = withTin(golden("ny-care-student-spouse-3-months"), "applying");
    expect([line(student, "NYS.careEarned"), line(student, "IT216.14")]).toEqual(["0", "0"]);
    expect(newYork(finish(student))).toEqual([]);
    // beside an ATIN's refusal, where nothing of New York's prints,
    const atin = withTin(golden("ny-care-credit-2026-joint"), "atin");
    atin.family.dependants[1]!.answers = { ...atin.family.dependants[1]!.answers, hasSSN: false, dependantTin: "applying" };
    expect(unhandled(atin)).toHaveLength(1);
    expect(newYork(finish(atin))).toEqual([]);
    // nor where something else stops the New York return (NYSCOPE.return): here a qualifying relative under 13.
    const refused = golden("ny-care-qualifying-relative-under-13-refused");
    refused.family.dependants.push({ ...golden("ny-care-credit-over-750000").family.dependants[0]!, id: "d2" });
    refused.family.dependants[1]!.answers = { ...refused.family.dependants[1]!.answers, hasSSN: false, dependantTin: "applying" };
    expect(unhandled(refused)).toHaveLength(1);
    expect(newYork(finish(refused))).toEqual([]);
  });

  it("give no New York credit for 2025 either while an ITIN is to come, nor without the filers' numbers, on 2025's IT-216", () => {
    // 2026 writes New York's numbers again for its line 1 (states/ny/), so 2025's own lines are taken a year back here.
    const back = (dependantTin: string) =>
      withTin({ ...(JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/ny-care-child-atin.json"), "utf8").replaceAll('"livedInStateAllYear"', '"livedInNewYorkAllYear"')) as { input: EngineInput }).input, year: 2025 }, dependantTin);
    const line2025 = (input: EngineInput, id: string) => new Evaluation(rules2025, input).line("p1", id).value?.toString() ?? null;
    const finish2025 = (input: EngineInput) => care(notesOf(rules2025, new Evaluation(rules2025, input), "p1", "finish"));
    const unhandled2025 = (input: EngineInput) => new Evaluation(rules2025, input).result().people.find((person) => person.personId === "p1")!.unhandled;
    const itin = back("itin");
    expect(line2025(itin, "F2441.2")).toBe("1");
    expect(line2025(itin, "IT216.14")).not.toBe("0");
    expect(line2025(back("renewing"), "IT216.14")).toBe(line2025(itin, "IT216.14"));
    const applying = back("applying");
    expect(["F2441.2", "IT216.14", "IT201.64"].map((id) => line2025(applying, id))).toEqual(["1", "0", "0"]);
    expect(unhandled2025(applying)).toEqual([]);
    expect(finish2025(applying)).toContain(
      "New York's credit for child and dependent care needs the social security number or ITIN of you, your spouse on a joint return and each person on Form IT-216, and an ITIN applied for with this return isn't issued yet, so Taxi leaves Form IT-216 out. If it won't come by the due date, file this New York return without it and claim the credit on an amended return once the number comes, or extend the New York return with Form IT-370 and, once it comes, answer that you have it and print the return again (IT-216-I, line 3 column E)",
    );
    const atin = back("atin");
    expect(line2025(atin, "IT216.14")).toBeNull();
    expect(unhandled2025(atin)).toEqual([
      "A qualifying person for the care credit has an adoption taxpayer identification number (ATIN). New York's Form IT-216 takes a social security number or an ITIN for each qualifying person and doesn't name the ATIN: this app doesn't prepare New York's credit then",
    ]);
    const filer = { ...itin, answers: { ...itin.answers, p1: { ...itin.answers.p1, hasValidSSN: false, tin: "none" } } };
    expect(line2025(filer, "IT216.14")).toBe("0");
    expect(finish2025(filer)).toContain(
      "New York's credit for child and dependent care needs your social security number or ITIN, and your spouse's on a joint return (IT-216-I, line 3 column E): without one, Taxi leaves the credit out of your New York return. Once you have it, you can claim the credit on an amended New York return",
    );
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

  it("ask a spouse filing jointly nothing for the care notes, with dependent care benefits on a W-2", () => {
    // Box 10 counts on both sides of a joint return (F2441.12), so the spouse's side may have care: the notes are said from
    // the person preparing's, and don't ask the spouse whether they paid for care, which would hold the print.
    const spouseAsked = (input: EngineInput, ruleSet = rules) => {
      delete input.answers.p2!.paidForCare;
      return new Evaluation(ruleSet, input).result().people.find((person) => person.personId === "p2")!.questions;
    };
    expect(spouseAsked(golden("care-benefits-and-credit"))).not.toContain("paidForCare");
    const newYork = structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025/ny-joint-care-taxable-benefits.json"), "utf8")) as { input: EngineInput }).input);
    expect(spouseAsked(newYork, rules2025)).not.toContain("paidForCare");
  });

  it("work Part III with a qualifying person who has no number and no care, but not with a student spouse's months", () => {
    // care-benefits-child-no-tin with no care for Ned, who has no number: line 16 is Ivy's care, as both counts agree.
    const input = golden("care-benefits-child-no-tin");
    input.family.dependants[1]!.answers = { ...input.family.dependants[1]!.answers, careExpenses: "0", careAccountPaid: "0" };
    expect([line(input, "F2441.2"), line(input, "F2441.16")]).toEqual(["1", "5000"]);
    expect(unhandled(input)).toEqual([]);
    // Ida a full-time student all year, with no wages: Part III's deemed income would count both children, the credit's one.
    const student = structuredClone(input);
    student.answers.p2 = { ...student.answers.p2, hasWages: false, careStudentMonths: "12" };
    student.slips = student.slips.filter((slip) => slip.person !== "p2");
    expect(line(student, "F2441.16")).toBeNull();
    expect(unhandled(student).join(" ")).toMatch(/can still be excluded on Form 2441, Part III/);
    // With no care on line 16 either, lines 18 and 19 change nothing: worked.
    const noCare = structuredClone(student);
    noCare.family.dependants[0]!.answers = { ...noCare.family.dependants[0]!.answers, careExpenses: "0", careAccountPaid: "0" };
    expect(line(noCare, "F2441.16")).toBe("0");
    expect(unhandled(noCare)).toEqual([]);
  });

  it("ask nothing for the numbers' notes and tests that no figure on the return needs", () => {
    // California with no one form FTB 3506 counts and no dependant applying for an ITIN: where the care was given changes
    // nothing, and the note on an applying dependant doesn't apply.
    const california = golden("ca-care-child-no-tin");
    delete california.answers.p1!.caCareInCalifornia;
    const filer = new Evaluation(rules, california).result().people.find((person) => person.personId === "p1")!;
    expect(filer.missing.map((item) => item.question)).not.toContain("caCareInCalifornia");
    expect(line(california, "F3506.12")).toBe("0");
    // A filer who can be claimed claims no dependants: whether their child was released to the other parent isn't asked,
    // and an ITIN applied for doesn't wait on it.
    const claimable = golden("care-claimable-disabled-child-no-tin");
    delete claimable.family.dependants[0]!.answers!.releasedToOther;
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().dependants.flatMap((dependant) => dependant.missing.map((item) => item.question));
    expect(asked(claimable)).not.toContain("releasedToOther");
    const applying = withTin(structuredClone(claimable), "applying");
    expect(asked(applying)).not.toContain("releasedToOther");
    expect(line(applying, "F2441.2")).toBe("0");
  });

  it("carry the numbers into California's and New York's own 2026 rules, on 2026's IT-216 (states/ca/, states/ny/)", () => {
    // The tax check's probes of #113 (SUG-10478, F1). ca-hoh-care's child applying for an ITIN: the federal credit counts
    // them, form FTB 3506 no one, so no California credit, with the note on amending.
    const caApplying = withTin(golden("ca-hoh-care"), "applying");
    expect(["S3.2", "F3506.2", "F3506.3", "F3506.12"].map((id) => line(caApplying, id))).toEqual(["1050", "0", "0", "0"]);
    expect(unhandled(caApplying)).toEqual([]);
    expect(finish(caApplying).some((note) => note.startsWith("Form FTB 3506 leaves Leo Vale out"))).toBe(true);
    // An ATIN counts for California: the credit of ca-hoh-care.
    expect(line(withTin(golden("ca-hoh-care"), "atin"), "F3506.12")).toBe("452");
    // ny-nyc-hoh-care's child applying: no New York credit, nor the city's, which is a share of it, and the note.
    const nyApplying = withTin(golden("ny-nyc-hoh-care"), "applying");
    expect(["IT216.1", "IT216.14", "IT216.24", "IT201.64"].map((id) => line(nyApplying, id))).toEqual(["1", "0", "0", "0"]);
    expect(unhandled(nyApplying)).toEqual([]);
    expect(care(finish(nyApplying)).filter((note) => note.startsWith("New York's"))).toHaveLength(1);
    // Renewed with the return: issued, so the credits of ny-nyc-hoh-care. An ATIN: refused.
    expect(["IT216.14", "IT216.24"].map((id) => line(withTin(golden("ny-nyc-hoh-care"), "renewing"), id))).toEqual(["1598", "1199"]);
    const nyAtin = withTin(golden("ny-nyc-hoh-care"), "atin");
    expect(line(nyAtin, "IT216.14")).toBeNull();
    expect(unhandled(nyAtin)).toEqual([
      "A qualifying person for the care credit has an adoption taxpayer identification number (ATIN). New York's Form IT-216 takes a social security number or an ITIN for each qualifying person and doesn't name the ATIN: this app doesn't prepare New York's credit then",
    ]);
    // Line 1's qualifying individuals, not federal line 2's: Max, 13 at the close of 2026, is on Form 2441 but not on
    // IT-216, so his ITIN to come doesn't hold New York's credit back, as federal line 2's count would.
    const older = golden("ny-care-children-12-and-13-at-year-end");
    older.family.dependants[1]!.answers = { ...older.family.dependants[1]!.answers, hasSSN: false, dependantTin: "applying" };
    expect(["F2441.2", "IT216.1", "IT216.14"].map((id) => line(older, id))).toEqual(["2", "1", "1447"]);
    expect(care(finish(older)).filter((note) => note.startsWith("New York's"))).toEqual([]);
    // Unable to care for himself, he is on line 1 at any age, so his ITIN to come holds it back.
    const disabled = structuredClone(older);
    disabled.family.dependants[1]!.answers = { ...disabled.family.dependants[1]!.answers, cantCareForSelf: true };
    expect(["IT216.1", "IT216.14"].map((id) => line(disabled, id))).toEqual(["2", "0"]);
    expect(care(finish(disabled)).filter((note) => note.startsWith("New York's"))).toHaveLength(1);
    // Each one on line 1, care paid or not (IT-216-I (2026), Line 1): a second child under 13 with no care and an ITIN to
    // come holds the credit back.
    const second = golden("ny-nyc-hoh-care");
    const ava = second.family.dependants[0]!;
    second.family.dependants.push({ ...structuredClone(ava), id: "d2", name: "Eli Ruiz", answers: { ...ava.answers, careExpenses: "0", hasSSN: false, dependantTin: "applying" } });
    expect(["IT216.1", "IT216.14", "IT216.24"].map((id) => line(second, id))).toEqual(["2", "0", "0"]);
    expect(care(finish(second)).filter((note) => note.startsWith("New York's"))).toHaveLength(1);
  });

  it("refuse New York's 2026 credit for someone in care who isn't your dependent while their ITIN is applied for or renewed", () => {
    // ny-care-disabled-child-released-to-other-parent's daughter, released to her other parent on Form 8332: a qualifying
    // individual for you on Form 2441 and on IT-216's line 1, but not your dependent, so Form 2441 leaves her out while her
    // ITIN is to come (care.yaml's DEP.careTin), and New York's line 1, built on it, would too.
    const released = (dependantTin: string) => withTin(golden("ny-care-disabled-child-released-to-other-parent"), dependantTin);
    expect(["IT216.1", "IT216.14"].map((id) => line(released("itin"), id))).toEqual(["1", "1388"]);
    expect(unhandled(released("itin"))).toEqual([]);
    for (const tin of ["applying", "renewing"]) {
      expect(unhandled(released(tin)).join(" ")).toMatch(/isn't your dependent, such as a child you released to their other parent, has an ITIN/);
    }
    // Under 13, with a sister of 5 who has a number: New York would count the sister alone, at one person's limit.
    const two = released("renewing");
    const ava = two.family.dependants[0]!;
    ava.birthDate = "2018-05-05";
    ava.answers = { ...ava.answers, cantCareForSelf: false };
    const { dependantTin: _tin, ...answers } = ava.answers!;
    two.family.dependants.push({ ...structuredClone(ava), id: "d2", name: "Mia Reyes", birthDate: "2021-03-03", answers: { ...answers, hasSSN: true, releasedToOther: false, monthsWithYou: "12" } });
    expect(unhandled(two).join(" ")).toMatch(/isn't your dependent, such as a child you released to their other parent, has an ITIN/);
    // A dependent of yours whose ITIN is applied for is on line 1, and holds the credit back with the note (above).
    expect(unhandled(withTin(golden("ny-nyc-hoh-care"), "applying"))).toEqual([]);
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
