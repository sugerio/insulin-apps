import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The numbers the 2025 education credits need (figures, SUG-8920 items 1 to 5 and 10): the American opportunity credit
// needs an SSN or an ITIN for each filer and the student's number, the lifetime learning credit only the student's; a
// return whose filer can be claimed counts no dependant's expenses. What Finish and the worksheet say when a credit is
// lost for a number, or rests on an ITIN applied for or renewed with the return, and what is asked. The amounts are
// the golden cases' (test/golden/us-2025/education-*.json).

const rules = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2025", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, personId: string, answers: Record<string, string | boolean>): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const finish = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish");
const worksheet = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "worksheet");
/** The notes of this change: the ones that name the education credits. */
const education = (notes: string[]) => notes.filter((note) => /education|opportunity|lifetime learning/.test(note));

const INTIME = "It counts as issued in time if this application is made by the return's due date (with extensions) and the IRS issues the ITIN from it";

describe("the 2025 education credits' numbers", () => {
  it("say why a credit is lost when the filer, the spouse or the student has no number, on Finish only", () => {
    const cases: [string, string[]][] = [
      ["education-aotc-filer-no-tin", ["Without a social security number or an ITIN for you, this return doesn't claim the American opportunity credit, or an education credit for your own courses"]],
      [
        "education-aotc-filer-no-tin-dependant",
        [
          "Without a social security number or an ITIN for you, this return doesn't claim the American opportunity credit, or an education credit for your own courses",
          "The lifetime learning credit can still count Eli Pratt's courses, as it needs only the student's number: choose it on their card",
        ],
      ],
      [
        "education-joint-aotc-spouse-no-tin",
        [
          "Without a social security number or an ITIN for your spouse, this return doesn't claim the American opportunity credit, or an education credit for your spouse's own courses",
          "The lifetime learning credit can still count Ian Ostrow's courses, as it needs only the student's number: choose it on their card",
        ],
      ],
      ["education-joint-llc-spouse-student-no-tin", ["Without a social security number or an ITIN for your spouse, this return doesn't claim the American opportunity credit, or an education credit for your spouse's own courses"]],
      ["education-aotc-student-no-tin", ["The education credits need Tad Holt's social security number, ITIN or ATIN too: without one, Taxi leaves out Tad Holt's courses"]],
    ];
    for (const [name, notes] of cases) {
      expect(education(finish(golden(name))), name).toEqual(notes);
      expect(education(worksheet(golden(name))), name).toEqual([]);
    }
    // The student's own note follows the credit for other dependents' one, which names the same number.
    expect(finish(golden("education-aotc-student-no-tin"))[0]).toMatch(/^Tad Holt needs a social security number, an ITIN or an ATIN.*out of that credit$/);
  });

  it("give no lifetime learning credit to a dependant with no number, and no American opportunity credit for your spouse's courses when you have none", () => {
    const line = (input: EngineInput, id: string) => new Evaluation(rules, input).line("p1", id).value?.toString();
    // education-aotc-student-no-tin with the lifetime learning credit chosen: the student's number is needed for both
    // credits, so the return is C2's, refund and all.
    const llc = golden("education-aotc-student-no-tin");
    llc.family.dependants[0]!.answers = { ...llc.family.dependants[0]!.answers, studentCredit: "llc" };
    expect(["F8863.10", "S3.3", "F1040.34"].map((id) => line(llc, id))).toEqual(["0", "0", "1275"]);
    // education-joint-llc-spouse-student-no-tin the other way round: your spouse has a valid SSN and takes the American
    // opportunity credit for her own courses, and you have no number, which the credit needs of both filers.
    const joint = golden("education-joint-llc-spouse-student-no-tin");
    joint.answers = {
      ...joint.answers,
      p1: { ...joint.answers.p1, hasValidSSN: false, tin: "none" },
      p2: { ...Object.fromEntries(Object.entries(joint.answers.p2!).filter(([id]) => id !== "tin")), hasValidSSN: true, educationCredit: "aotc" },
    };
    expect(["F8863.1", "F1040.29", "S3.3", "F1040.34"].map((id) => line(joint, id))).toEqual(["0", "0", "0", "1054"]);
    expect(education(finish(joint))).toEqual([
      "Without a social security number or an ITIN for you, this return doesn't claim the American opportunity credit, or an education credit for your own courses",
    ]);
  });

  it("say nothing of the education credits where no credit is lost: the lifetime learning credit of a student with a number, or no number asked", () => {
    for (const name of ["education-llc-filer-no-tin-dependant", "education-aotc-child", "education-joint-phase-out", "education-unclaimable-filer-child-aotc"]) {
      expect(education(finish(golden(name))), name).toEqual([]);
    }
    // The American opportunity credit chosen for a student with no number either: only their own note, not the one for the
    // lifetime learning credit, which would need it too.
    const both = withAnswers(golden("education-aotc-student-no-tin"), "p1", { hasValidSSN: false, tin: "none" });
    expect(education(finish(both))).toEqual([
      "Without a social security number or an ITIN for you, this return doesn't claim the American opportunity credit, or an education credit for your own courses",
      "The education credits need Tad Holt's social security number, ITIN or ATIN too: without one, Taxi leaves out Tad Holt's courses",
    ]);
  });

  it("say which education credit needs an ITIN applied for or renewed with the return, with Form W-7, on Finish and the worksheet", () => {
    const filer = golden("education-aotc-filer-itin-applying");
    const ownLlc = withAnswers(filer, "p1", { educationCredit: "llc" });
    const student = golden("education-aotc-student-itin-applying");
    const spouse = golden("education-joint-aotc-spouse-itin-applying");
    const hoh = golden("education-llc-dependant-itin-applying-hoh");
    const cases: [string, EngineInput, string[]][] = [
      ["your ITIN, the American opportunity credit", filer, [`The American opportunity credit on this return needs your ITIN. ${INTIME}`]],
      ["your ITIN, renewed", withAnswers(filer, "p1", { tin: "renewing" }), ["The American opportunity credit on this return needs your ITIN, and may not be allowed unless the IRS renews it"]],
      ["your ITIN, the lifetime learning credit for your courses", ownLlc, [`The lifetime learning credit for your courses needs your ITIN. ${INTIME}`]],
      ["your ITIN renewed, your courses", withAnswers(ownLlc, "p1", { tin: "renewing" }), ["The lifetime learning credit for your courses needs your ITIN, and may not be allowed unless the IRS renews it"]],
      ["the student's ITIN, the American opportunity credit", student, [`The education credit for Tad Holt's courses needs Tad Holt's ITIN. ${INTIME}`]],
      ["the student's ITIN, the lifetime learning credit with head of household", hoh, [`The education credit for Eli Pratt's courses needs Eli Pratt's ITIN. ${INTIME}`]],
      ["your spouse's ITIN", spouse, [`The American opportunity credit on this return needs your spouse's ITIN. ${INTIME}`]],
      ["your spouse's ITIN, renewed", withAnswers(spouse, "p2", { tin: "renewing" }), ["The American opportunity credit on this return needs your spouse's ITIN, and may not be allowed unless the IRS renews it"]],
    ];
    for (const [what, input, notes] of cases) {
      expect(education(finish(input)), what).toEqual(notes);
      expect(education(worksheet(input)), what).toEqual(notes);
    }
    // A student's ITIN renewed: the dependant's card says so the same way.
    const renewing = structuredClone(student);
    renewing.family.dependants[0]!.answers = { ...renewing.family.dependants[0]!.answers, dependantTin: "renewing" };
    expect(education(finish(renewing))).toEqual(["The education credit for Tad Holt's courses needs Tad Holt's ITIN, and may not be allowed unless the IRS renews it"]);
    // Your spouse's own courses with the lifetime learning credit, on an ITIN applied for.
    const spouseLlc = withAnswers(golden("education-joint-llc-spouse-student-no-tin"), "p2", { tin: "applying" });
    expect(education(finish(spouseLlc))).toEqual([`The lifetime learning credit for your spouse's courses needs their ITIN. ${INTIME}`]);
  });

  it("ask a claimable filer nothing about a dependant's courses, and a filer with a valid SSN nothing about another number", () => {
    const evaluation = new Evaluation(rules, golden("education-claimable-filer-child-aotc"));
    const result = evaluation.result();
    const child = result.dependants.find((each) => each.dependantId === "d1")!;
    expect(child.questions).not.toContain("studentExpenses");
    expect(child.questions).not.toContain("studentCredit");
    expect(child.questions).not.toContain("dependantTin");
    expect(evaluation.line("d1", "DEP.studentExpenses").value?.toString()).toBe("0");
    expect(result.people.find((each) => each.personId === "p1")!.questions).not.toContain("tin");
    // Nobody can claim her: her child's courses count, asked as before (education-unclaimable-filer-child-aotc).
    const control = new Evaluation(rules, golden("education-unclaimable-filer-child-aotc")).result();
    expect(control.dependants.find((each) => each.dependantId === "d1")!.questions).toEqual(expect.arrayContaining(["studentExpenses", "studentCredit"]));
  });

  it("refuse a dependant's lifetime learning credit on an ITIN applied for when the return claims nothing else for them", () => {
    const refused = new Evaluation(rules, golden("education-llc-dependant-itin-only-benefit")).result().people.find((each) => each.personId === "p1")!;
    expect(refused.unhandled.join(" ")).toMatch(/^A dependant's lifetime learning credit rests on an ITIN applied for or renewed with Form W-7/);
    // An ITIN renewed is the same; one the student already has, or the credit for other dependents claimed for them
    // (you have an ITIN), keeps the credit.
    const input = golden("education-llc-dependant-itin-only-benefit");
    const withTin = (dependantTin: string, answers: Record<string, string | boolean> = {}) => {
      const changed = withAnswers(structuredClone(input), "p1", answers);
      changed.family.dependants[0]!.answers = { ...changed.family.dependants[0]!.answers, dependantTin };
      return new Evaluation(rules, changed).result().people.find((each) => each.personId === "p1")!;
    };
    expect(withTin("renewing").unhandled.join(" ")).toMatch(/^A dependant's lifetime learning credit rests on/);
    expect(withTin("itin").unhandled).toEqual([]);
    const odc = withTin("applying", { tin: "itin" });
    expect(odc.unhandled).toEqual([]);
    expect(odc.lines.find((line) => line.id === "S3.3")?.value?.toString()).toBe("1000");
    // A student resident in Canada is your dependent but gets no credit for other dependents: the ITIN rests on the
    // lifetime learning credit alone, as without your ITIN.
    const resident = structuredClone(input);
    resident.answers.p1 = { ...resident.answers.p1, tin: "itin" };
    resident.family.dependants[0]!.answers = { ...resident.family.dependants[0]!.answers, citizenOrResident: false, residentCanadaMexico: true, childMarried: false };
    const abroad = new Evaluation(rules, resident);
    expect(["DEP.dependent", "DEP.odcDependent", "DEP.itinBenefit"].map((id) => abroad.line("d1", id).value?.toString())).toEqual(["1", "0", "0"]);
    expect(abroad.result().people.find((each) => each.personId === "p1")!.unhandled.join(" ")).toMatch(/^A dependant's lifetime learning credit rests on/);
    // Your mother living in Mexico, whose home you paid over half of, makes you head of household (Test 1): that status
    // is a benefit for her ITIN (Instructions for Form W-7, Head of household: your parent), so her lifetime learning
    // credit is worked out, though she gets no credit for other dependents (tax check D2, SUG-9990). 2025 only: from
    // 2026 a dependant's lifetime learning credit needs their social security number (DEP.llc31).
    const mother = structuredClone(input);
    mother.answers.p1 = { ...mother.answers.p1, tin: "itin" };
    mother.family.dependants[0]!.answers = {
      relationship: "parent", fatherOrMother: true, paidHalfOfParentHome: true, monthsWithYou: "0", citizenOrResident: false, residentCanadaMexico: true,
      supportedByYou: true, grossIncome: "0", hasSSN: false, dependantTin: "applying", studentExpenses: "3000", studentCredit: "llc",
      paidOwnSupport: false, filedJointReturn: false, releasedToOther: false,
    };
    const parent = new Evaluation(rules, mother);
    expect(["DEP.hohParent", "DEP.odcDependent", "DEP.itinBenefit", "DEP.llcItinAlone"].map((id) => parent.line("d1", id).value?.toString())).toEqual(["1", "0", "1", "0"]);
    expect(parent.line("p1", "US.hoh").value?.toString()).toBe("1");
    expect(parent.result().people.find((each) => each.personId === "p1")!.unhandled).toEqual([]);
    // Over the income limit there is no lifetime learning credit to lose: the return is worked out, with none.
    const over = structuredClone(input);
    Object.assign(over.slips[0]!.boxes, { "1": "100000", "5": "100000" });
    const overLimit = new Evaluation(rules, over);
    expect(overLimit.result().people.find((each) => each.personId === "p1")!.unhandled).toEqual([]);
    expect(overLimit.line("p1", "F8863.18").value?.toString()).toBe("0");
    // The American opportunity credit chosen instead: lost for the filer's number, and Taxi doesn't suggest the lifetime
    // learning credit, which would then be refused; with head of household status claimed for the student, it does.
    const aotc = (name: string) => {
      const changed = golden(name);
      changed.family.dependants[0]!.answers = { ...changed.family.dependants[0]!.answers, studentCredit: "aotc" };
      return changed;
    };
    const lost = "Without a social security number or an ITIN for you, this return doesn't claim the American opportunity credit, or an education credit for your own courses";
    expect(education(finish(aotc("education-llc-dependant-itin-only-benefit")))).toEqual([lost]);
    expect(education(finish(aotc("education-llc-dependant-itin-applying-hoh")))).toEqual([
      lost,
      "The lifetime learning credit can still count Eli Pratt's courses, as it needs only the student's number: choose it on their card",
    ]);
  });

  it("leave 2026 without 2025's notes on the education credits' numbers, which need a social security number from 2026", () => {
    const ids = ["TINNONEEDU", "TINNONEEDUSPOUSE", "TINNONEDEPEDU", "EDULLCDEP", "W7EDUAOTC", "W7EDULLC", "W7RENEWEDUAOTC", "W7RENEWEDULLC"];
    ids.push("W7SPOUSEEDUAOTC", "W7SPOUSEEDULLC", "W7SPOUSERENEWEDUAOTC", "W7SPOUSERENEWEDULLC", "W7DEPEDU", "W7DEPRENEWEDU");
    const notes = (year: number) => new Set(rulesFor("us", year)!.notes.map((note) => note.id));
    for (const id of ids) {
      expect(notes(2025).has(id), id).toBe(true);
      expect(notes(2026).has(id), id).toBe(false);
    }
  });
});
