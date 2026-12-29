import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// What the 2026 California return doesn't work out, asks or says (SUG-9213; figures, SUG-9209 §2): form FTB 3800 for a
// child's unearned income taxable by California, Form 540 line 43's Joint Custody and Senior Head of Household credits
// and the prior year AMT credit (FTB 3510), each asked only where it could change the tax; the Foster Youth Tax Credit's
// ages by the day before the birthday (Chengjun Yuan's decision on SUG-9324); the notes on a W-2 without California's
// state boxes and on a W-2 pension from a nonqualified plan on another state's line; and the FTB 5805 hint. The golden
// cases (test/golden/us-2026/ca-ftb3800-*, ca-*-hoh-credit, ca-prior-year-amt-credit, ca-foster-youth-born-*) check the
// figures. People, employers and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;

const value = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((person) => person.personId === personId)!.questions;
const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((person) => person.personId === personId)!.unhandled;

/** The input with each person's answers changed, and its W-2s for `slips` when given. */
function changed(input: EngineInput, answers: Record<string, Record<string, string | boolean>>, slips?: EngineInput["slips"]): EngineInput {
  const next = structuredClone(input);
  for (const [personId, each] of Object.entries(answers)) next.answers[personId] = { ...next.answers[personId], ...each };
  if (slips) next.slips = slips;
  return next;
}

/** A person's birth date changed. */
function born(input: EngineInput, personId: string, birthDate: string): EngineInput {
  const next = structuredClone(input);
  next.people.find((person) => person.id === personId)!.birthDate = birthDate;
  return next;
}

describe("the Foster Youth Tax Credit's ages for 2026: 18 to 25 by the day before the birthday (FTB 3514, Step 10)", () => {
  // A joint return with $28,372 of California wages; the other spouse is 30 and not a foster youth.
  const base = golden("ca-foster-youth-joint-spouse-28372");
  const THIRTY = "1996-06-15";
  /** The foster youth, born `birthDate`, as the person preparing (p1) or as the spouse (p2). */
  const joint = (birthDate: string, fosterYouth: "p1" | "p2") => {
    const other = fosterYouth === "p1" ? "p2" : "p1";
    return changed(born(born(base, fosterYouth, birthDate), other, THIRTY), { [fosterYouth]: { fosterYouth: true }, [other]: { fosterYouth: false } });
  };
  const CASES: [string, number, boolean][] = [
    ["2008-12-31", 18, true],
    ["2009-01-01", 18, true],
    ["2009-01-02", 17, false],
    ["2000-12-31", 26, false],
    ["2001-01-01", 26, false],
    ["2001-01-02", 25, true],
  ];
  for (const [birthDate, age, met] of CASES) {
    for (const who of ["p1", "p2"] as const) {
      it(`born ${birthDate}, ${age} at the end of 2026, ${who === "p1" ? "as the person preparing" : "as the spouse"}: the age test is ${met ? "met" : "not met"}`, () => {
        const input = joint(birthDate, who);
        expect(value(input, "CAL.ownFosterYouth", who)).toBe(met ? "1" : "0");
        expect(value(input, "CAL.fosterYouths")).toBe(met ? "1" : "0");
        expect(value(input, "CAL.fosterYouths", "p2")).toBe(met ? "1" : "0");
        // 17 by the day before the birthday: the 30-year-old spouse meets California's EITC age, so only the FYTC's fails.
        if (birthDate === "2009-01-02") expect(value(input, "CAL.eitcAge")).toBe("1");
      });
    }
  }

  it("counts both spouses, born January 1, 2009 and January 2, 2001, both foster youths: two claimants", () => {
    const input = changed(born(born(base, "p1", "2009-01-01"), "p2", "2001-01-02"), { p1: { fosterYouth: true }, p2: { fosterYouth: true } });
    expect([value(input, "CAL.ownFosterYouth"), value(input, "CAL.ownFosterYouth", "p2"), value(input, "CAL.fosterYouths")]).toEqual(["1", "1", "2"]);
  });

  it("keeps 2025's by the birthday (2026 first: reported, not fixed)", () => {
    const youth = golden("ca-foster-youth-born-january-1-2009");
    const in2025 = { ...structuredClone(youth), year: 2025, people: [{ ...youth.people[0]!, birthDate: "2008-01-01" }] };
    const answers = in2025.answers.p1!;
    answers.livedInCaliforniaAllYear = answers.livedInStateAllYear!;
    delete answers.livedInStateAllYear;
    expect(new Evaluation(rulesFor("us", 2025)!, in2025).line("p1", "CAL.ownFosterYouth").value?.toString()).toBe("0");
  });
});

describe("form FTB 3800: a child's unearned income taxable by California over $2,700 is refused", () => {
  // Jo, 17, with a parent alive. The refusal is shared with 2025 (rules/us/2025/california.yaml) and asks Schedule P line
  // 22's facts: a living parent, then 18's support test, or a full-time student from 19 (SUG-9229; figures SUG-9175 §3.4).
  const minor = golden("ca-ftb3800-other-state-bonds");
  const REFUSED =
    "Unearned income taxable by California (interest, dividends, capital gains, pensions and the like, with California's changes such as interest from other states' bonds) over $2,700 for someone under 18, or 18, or a full-time student under 24, with a parent alive at the end of 2026, may be taxed at a parent's rate on form FTB 3800, which this app doesn't prepare";
  /** Jo's 1099-INT with `taxable` of interest and `otherStates` of another state's bond interest (box 8). */
  const interest = (taxable: string, otherStates: string) =>
    minor.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { 1: taxable, 8: otherStates } } : slip));

  it("refuses from $2,701 of California unearned income, and not at $2,700", () => {
    // $3,000 of wages, $2,000 of interest and $700 of another state's bond interest: Form 540 line 17 is $5,700.
    const at = { ...minor, slips: interest("2000", "700") };
    expect(value(at, "CAL.unearned")).toBe("2700");
    expect(unhandled(at)).toEqual([]);
    expect(new Evaluation(rules, at).line("p1", "F540.64").status).toBe("complete");
    const over = { ...minor, slips: interest("2000", "701") };
    expect(value(over, "CAL.unearned")).toBe("2701");
    expect(unhandled(over)).toEqual([REFUSED]);
    expect(value(over, "F540.64")).toBeNull();
  });

  it("counts wages California adds (an employer's HSA contributions, Schedule CA line 1h) as earned income, not unearned", () => {
    // $500 in box 12, code W of Jo's W-2: Form 540 line 17 is $6,200, and FTB 3800's unearned income stays $2,700.
    // Not claimable here (a dependent's HSA contributions are an excess the federal return refuses), with the HSA's
    // questions answered as ca-hsa-wages answers them, and FTB 3514's Step 4 e question.
    const hsaAnswers = { hsaContributions: "0", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no", hsaEarnings: "0" };
    const hsa = changed(
      { ...minor, slips: interest("2000", "700").map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "12W": "500" } } : slip)) },
      { p1: { canBeClaimed: false, qualifyingChildOfOther: "taxpayer", ...hsaAnswers } },
    );
    expect([value(hsa, "SCA.1h"), value(hsa, "F540.17"), value(hsa, "CAL.unearned")]).toEqual(["500", "6200", "2700"]);
    expect(unhandled(hsa)).not.toContain(REFUSED);
  });

  it("counts 2026's dependent care benefits over California's $5,000 (Schedule CA line 1e) as earned income, for FTB 3800 and Schedule P line 22 alike", () => {
    // Rosa: $80,000 of wages and $7,500 of dependent care benefits the federal return excludes, of which California adds
    // back $2,500. California's earned income is $82,500, all of Form 540 line 17, and line 22's limit is $10,000 more.
    const benefits = golden("ca-care-benefits-over-5000");
    expect(["US.earnedIncome", "SCA.1e", "F540.17", "CAL.earned", "CAL.unearned", "CAL.childCap"].map((id) => value(benefits, id))).toEqual([
      "80000",
      "2500",
      "82500",
      "82500",
      "0",
      "92500",
    ]);
  });

  it("refuses the California return too when Form 8615 refuses the federal one: each names its own form", () => {
    // $3,000 of wages, $2,800 of interest and $1,500 of another state's bond interest: the federal unearned income is over
    // $2,700, and so is California's (Taxi Lead, card 0efc434a on SUG-9229). The federal refusal leaves Form 540 line 17
    // and FTB 3800's measure worked out, so California's own test runs.
    const both = { ...minor, slips: interest("2800", "1500") };
    const evaluation = new Evaluation(rules, both);
    expect(evaluation.line("p1", "SCOPE.kiddie").status).toBe("missing");
    expect(["F540.17", "CAL.unearned"].map((id) => [evaluation.line("p1", id).status, evaluation.line("p1", id).value?.toString()])).toEqual([
      ["complete", "7300"],
      ["complete", "4300"],
    ]);
    expect(unhandled(both)).toHaveLength(2);
    expect(unhandled(both).find((reason) => /Form 8615/.test(reason))).toBeDefined();
    expect(unhandled(both)).toContain(REFUSED);
    expect(value(both, "F540.64")).toBeNull();
  });

  it("refuses only the federal return for someone FTB 3800 isn't for: 20 and not a full-time student", () => {
    // Form 8615's refusal here asks nothing about being a student; FTB 3800's list does, so California is worked out.
    const twenty = changed(born({ ...minor, slips: interest("2800", "1500") }, "p1", "2006-05-05"), { p1: { fullTimeStudentSelf: false } });
    expect([value(twenty, "CAL.unearned"), value(twenty, "CAL.ftb3800Child")]).toEqual(["4300", "0"]);
    expect(unhandled(twenty)).toHaveLength(1);
    expect(unhandled(twenty)[0]).toMatch(/Form 8615/);
    expect(new Evaluation(rules, twenty).line("p1", "F540.64").status).toBe("complete");
  });

  it("counts the ages by the day before the birthday: born January 1, 2003, 24 isn't refused; born January 2, 2003, 23 is, as a full-time student", () => {
    const student = { fullTimeStudentSelf: true, caEarnedNotOverHalfSupport: true };
    expect(unhandled(changed(born(minor, "p1", "2003-01-01"), { p1: student }))).toEqual([]);
    expect(unhandled(changed(born(minor, "p1", "2003-01-02"), { p1: student }))).toEqual([REFUSED]);
  });

  it("is only for a child FTB 3800 covers: a parent alive, under 18, or 18 without earned income over half of their support, or a full-time student", () => {
    // Both parents deceased at the end of the year: no FTB 3800 (and no limit on Schedule P line 22 either).
    expect(unhandled(changed(minor, { p1: { parentAlive: false } }))).toEqual([]);
    expect(value(changed(minor, { p1: { parentAlive: false } }), "CAL.ftb3800Child")).toBe("0");
    // 18 (born January 1, 2009, by the day before the birthday): the support test decides.
    const eighteen = born(minor, "p1", "2009-01-01");
    expect(unhandled(changed(eighteen, { p1: { caEarnedNotOverHalfSupport: true } }))).toEqual([REFUSED]);
    expect(unhandled(changed(eighteen, { p1: { caEarnedNotOverHalfSupport: false } }))).toEqual([]);
    // California's own support test (Taxi Lead's decision on SUG-12341): Form 8863's answer decides nothing here.
    expect(asked(eighteen)).toContain("caEarnedNotOverHalfSupport");
    expect(asked(eighteen)).not.toContain("earnedUnderHalfSupport");
    expect(new Evaluation(rules, changed(eighteen, { p1: { earnedUnderHalfSupport: true } })).line("p1", "CAL.ftb3800Child").status).toBe("missing");
    // 20: a full-time student is refused, whatever the support (FTB 3800's list states that test only at 18), and
    // someone who isn't a student isn't.
    const twenty = born(minor, "p1", "2006-05-05");
    expect(unhandled(changed(twenty, { p1: { fullTimeStudentSelf: true, caEarnedNotOverHalfSupport: false } }))).toEqual([REFUSED]);
    expect(value(changed(twenty, { p1: { fullTimeStudentSelf: true, caEarnedNotOverHalfSupport: false } }), "CAL.ftb3800Child")).toBe("1");
    expect(unhandled(changed(twenty, { p1: { fullTimeStudentSelf: false } }))).toEqual([]);
  });

  it("asks nothing new: the same questions as without the refusal", () => {
    expect(asked(minor)).toEqual(asked({ ...minor, slips: interest("2000", "700") }));
  });
});

describe("Form 540 line 43's credits Taxi doesn't work out: asked only where they could reduce the tax, and a Yes refuses", () => {
  const single = golden("ca-joint-custody-hoh-credit");
  const senior = golden("ca-senior-hoh-credit");
  const amt = golden("ca-prior-year-amt-credit");

  it("asks a Single filer with tax about the Joint Custody Head of Household credit (code 170), and a No keeps the return", () => {
    expect(asked(single)).toContain("caJointCustody");
    const no = changed(single, { p1: { caJointCustody: false } });
    expect(unhandled(no)).toEqual([]);
    expect(value(no, "F540.64")).toBe("756");
    // A head of household isn't asked (Rosa, with a child of 5 and $363 of California tax).
    const hoh = golden("ca-hoh-care");
    expect(value(hoh, "US.hoh")).toBe("1");
    expect(value(hoh, "F540.35")).toBe("363");
    expect(asked(hoh)).not.toContain("caJointCustody");
    // Its care credit takes all of that tax (line 40), so none is left above the tentative minimum tax for FTB 3510.
    expect(value(hoh, "F540.40")).toBe("363");
    expect(asked(hoh)).not.toContain("caPriorYearAmt");
  });

  it("doesn't ask when there is no California tax to reduce (Form 540, line 35, is 0)", () => {
    const youth = golden("ca-foster-youth-born-january-1-2009");
    expect(value(youth, "F540.35")).toBe("0");
    for (const id of ["caJointCustody", "caSeniorHeadOfHousehold", "caPriorYearAmt"]) expect(asked(youth)).not.toContain(id);
  });

  it("asks about the Senior Head of Household credit (code 163) from 65 by the day before the birthday, and up to $102,006 of California AGI", () => {
    expect(asked(senior)).toContain("caSeniorHeadOfHousehold");
    // Born January 1, 1962, 65 at the end of 2026; a day later, 64.
    expect(asked(born(senior, "p1", "1962-01-01"))).toContain("caSeniorHeadOfHousehold");
    expect(asked(born(senior, "p1", "1962-01-02"))).not.toContain("caSeniorHeadOfHousehold");
    // California AGI (line 17) is wages less $300 of Treasury interest plus $200 of interest: $102,006 is asked, $102,007 isn't.
    const wages = (amount: number) =>
      senior.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 1: String(amount), 5: String(amount), 16: String(amount) } } : slip));
    const at = { ...senior, slips: wages(101806) };
    expect(value(at, "F540.17")).toBe("102006");
    expect(asked(at)).toContain("caSeniorHeadOfHousehold");
    const over = { ...senior, slips: wages(101807) };
    expect(value(over, "F540.17")).toBe("102007");
    expect(asked(over)).not.toContain("caSeniorHeadOfHousehold");
    expect(unhandled(changed(senior, { p1: { caSeniorHeadOfHousehold: false } }))).toEqual([]);
  });

  it("on a joint return, asks each spouse of 65 or older about the Senior Head of Household credit, and either Yes refuses", () => {
    // Cy and Di, $70,000 of wages together.
    const couple = golden("ca-renter-joint-together-homeowner");
    const old = born(born(couple, "p1", "1955-03-03"), "p2", "1970-04-04");
    expect(value(old, "US.joint")).toBe("1");
    expect(asked(old, "p1")).toContain("caSeniorHeadOfHousehold");
    expect(asked(old, "p2")).not.toContain("caSeniorHeadOfHousehold");
    const both = born(old, "p2", "1958-05-05");
    expect(asked(both, "p2")).toContain("caSeniorHeadOfHousehold");
    expect(unhandled(changed(both, { p1: { caSeniorHeadOfHousehold: false }, p2: { caSeniorHeadOfHousehold: true } }))).toEqual([
      "The Credit for Senior Head of Household (Form 540, line 43, code 163) isn't worked out by this app",
    ]);
    // The joint return isn't asked about the Joint Custody credit.
    expect(asked(both)).not.toContain("caJointCustody");
  });

  it("asks about the prior year AMT credit (FTB 3510) with no AMT and tax above the tentative minimum tax, of each spouse filing jointly", () => {
    expect(value(amt, "F540.61")).toBe("0");
    expect(value(amt, "SP.24")).toBe("0");
    expect(asked(amt)).toContain("caPriorYearAmt");
    expect(unhandled(changed(amt, { p1: { caPriorYearAmt: false } }))).toEqual([]);
    const couple = golden("ca-renter-joint-together-homeowner");
    expect(asked(couple, "p1")).toContain("caPriorYearAmt");
    expect(asked(couple, "p2")).toContain("caPriorYearAmt");
    expect(unhandled(changed(couple, { p2: { caPriorYearAmt: true } }))).toEqual([
      "The credit for prior year alternative minimum tax (form FTB 3510, code 188) isn't worked out by this app",
    ]);
  });

  it("asks a resident of another state none of them", () => {
    const away = structuredClone(single);
    away.people[0]!.province = "TX";
    for (const id of ["caJointCustody", "caSeniorHeadOfHousehold", "caPriorYearAmt"]) expect(asked(away)).not.toContain(id);
  });
});

describe("the notes on W-2s FTB 3514 doesn't count as California wages (Finish only)", () => {
  // Pat, single at 62 in California, every question answered (ca-eitc-last-row's answers), with the W-2s given.
  const base = born(golden("ca-eitc-last-row"), "p1", "1964-08-08");
  const W2_NO_BOXES = "A W-2 on your return shows wages in box 1 that its state boxes don't show as California wages (box 15 CA and box 16)";
  const W2_PENSION = "A W-2 on your return shows a pension from a nonqualified deferred compensation plan or a nongovernmental section 457 plan (box 11) on a line for a state other than California";
  const w2 = (id: string, boxes: Record<string, string>): EngineInput["slips"][number] => ({ id, person: "p1", type: "W2", issuer: "Coastal Works", boxes });
  const notes = (input: EngineInput, where: "finish" | "worksheet" = "finish") => notesOf(rules, new Evaluation(rules, input), "p1", where);
  const has = (input: EngineInput, start: string, where: "finish" | "worksheet" = "finish") => notes(input, where).some((note) => note.startsWith(start));

  // The W-2 is tested first: FTB 3514 asks from 18 whether you could be someone else's qualifying child (Step 4 e,
  // CAL.eitcStep4), so testing the EITC first would ask it of every Californian before any income is entered.
  it("asks nothing for them on a return without such a W-2, not whether you could be someone else's qualifying child", () => {
    const unasked = structuredClone(base);
    delete unasked.answers.p1!.qualifyingChildOfOther;
    expect(asked({ ...unasked, slips: [] })).not.toContain("qualifyingChildOfOther");
    expect(asked({ ...unasked, slips: [w2("a", { 1: "8000", 2: "0", 5: "8000", 6: "116", 15: "CA", 16: "8000", 17: "0" })] })).toContain("qualifyingChildOfOther");
    expect(asked({ ...unasked, slips: [w2("a", { 1: "8000", 2: "0", 5: "8000", 6: "116" })] })).toContain("qualifyingChildOfOther");
  });

  it("names $8,000 of wages on a W-2 without California's boxes, where the California EITC would otherwise be worked out", () => {
    const blank = { ...base, slips: [w2("a", { 1: "8000", 2: "0", 5: "8000", 6: "116" })] };
    expect(value(blank, "F3514.13")).toBe("0");
    expect(value(blank, "F540.75")).toBe("0");
    expect(value(blank, "CAL.eitcTestsButEarned")).toBe("1");
    expect(has(blank, W2_NO_BOXES)).toBe(true);
    expect(notes(blank).find((note) => note.startsWith(W2_NO_BOXES))).toContain(
      "California's earned income tax credit counts only the California wages of box 16 (form FTB 3514, line 13): if the work was in California, check the state boxes of each W-2 at Confirm",
    );
    // Finish only: once the boxes are entered it goes.
    expect(has(blank, W2_NO_BOXES, "worksheet")).toBe(false);
    expect(unhandled(blank)).toEqual([]);
    const entered = { ...base, slips: [w2("a", { 1: "8000", 2: "0", 5: "8000", 6: "116", 15: "CA", 16: "8000", 17: "0" })] };
    expect(value(entered, "F3514.13")).toBe("8000");
    expect(has(entered, W2_NO_BOXES)).toBe(false);
    // Box 15 CA without box 16, or with box 16 at 0: no California wages either.
    for (const boxes of [{ 1: "8000", 2: "0", 15: "CA" }, { 1: "8000", 2: "0", 15: "CA", 16: "0" }] as Record<string, string>[]) {
      const caOnly = { ...base, slips: [w2("a", boxes)] };
      expect(value(caOnly, "F3514.13")).toBe("0");
      expect(has(caOnly, W2_NO_BOXES)).toBe(true);
    }
    // W-2 by W-2: one without box 16 (or with it at 0) beside one for California with box 16 and no box 1.
    for (const boxes of [{ 1: "8000", 2: "0", 15: "CA" }, { 1: "8000", 2: "0", 15: "CA", 16: "0" }] as Record<string, string>[]) {
      const mixed = { ...base, slips: [w2("a", boxes), w2("b", { 1: "3000", 2: "0", 15: "CA", 16: "3000", 17: "0" }), w2("c", { 15: "CA", 16: "1000", 17: "0" })] };
      expect(value(mixed, "F3514.13")).toBe("4000");
      expect(has(mixed, W2_NO_BOXES)).toBe(true);
    }
    // California wages of box 16 at least box 1, as an HSA's contributions make them: nothing to check.
    const hsa = { ...base, slips: [w2("a", { 1: "8000", 2: "0", 15: "CA", 16: "8500", 17: "0" })] };
    expect(has(hsa, W2_NO_BOXES)).toBe(false);
  });

  it("names a spouse's W-2 without California's boxes on a joint return, once, on the return of the person preparing", () => {
    const couple = golden("ca-foster-youth-joint-spouse-28372");
    const blank = { ...couple, slips: couple.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { 1: slip.boxes[1]!, 2: "0" } } : slip)) };
    expect(has(blank, W2_NO_BOXES)).toBe(true);
    expect(notesOf(rules, new Evaluation(rules, blank), "p2", "finish").some((note) => note.startsWith(W2_NO_BOXES))).toBe(false);
    expect(has(couple, W2_NO_BOXES)).toBe(false);
  });

  it("names wages without California's boxes beside a W-2 that has them, as long as the credit can be worked out", () => {
    const two = { ...base, slips: [w2("a", { 1: "8000", 2: "0", 15: "CA", 16: "8000", 17: "0" }), w2("b", { 1: "3000", 2: "0" })] };
    expect(has(two, W2_NO_BOXES)).toBe(true);
    // Federal AGI of $34,051 or more: no California EITC whatever the boxes say, so nothing to check.
    const over = { ...base, slips: [w2("a", { 1: "31051", 2: "0", 15: "CA", 16: "31051", 17: "0" }), w2("b", { 1: "3000", 2: "0" })] };
    expect(value(over, "CAL.eitcTestsButEarned")).toBe("0");
    expect(has(over, W2_NO_BOXES)).toBe(false);
  });

  it("leaves a child under 6 to the Young Child Tax Credit's refusal, which says the same", () => {
    const parent = golden("ca-joint-young-children");
    const blank = { ...parent, slips: parent.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { 1: slip.boxes[1]!, 2: "0" } } : slip)) };
    expect(unhandled(blank).join(" ")).toContain("Your W-2s show wages but no California wages (box 15 CA and box 16), so the Young Child Tax Credit (FTB 3514) can't be worked out");
    expect(has(blank, W2_NO_BOXES)).toBe(false);
  });

  it("names a pension from a nonqualified plan on another state's line beside California's, and not with the federal boxes on California's", () => {
    // One W-2 with two state lines, entered as two: the federal boxes and box 11 with the other state's line first
    // (boxes 16 and 17 empty), California's wages on the second.
    const split = {
      ...base,
      slips: [
        w2("a", { 1: "20000", 2: "0", 5: "20000", 6: "290", 11: "5000", NQ: "5000", 15: "OR" }),
        w2("b", { 15: "CA", 16: "20000", 17: "200" }),
      ],
    };
    expect(unhandled(split)).toEqual([]);
    expect(value(split, "F3514.15")).toBe("0");
    expect(value(split, "F3514.19")).toBe("20000");
    expect(has(split, W2_PENSION)).toBe(true);
    expect(notes(split).find((note) => note.startsWith(W2_PENSION))).toContain(
      "enter the federal boxes, box 11 and the pension amount on the W-2 with California's line at Confirm",
    );
    // Its federal boxes are on a line without California's: the note on them says to check the same boxes.
    expect(has(split, W2_NO_BOXES)).toBe(true);
    expect(has(split, W2_PENSION, "worksheet")).toBe(false);
    // With another W-2 without state boxes beside them, both notes still.
    const three = { ...split, slips: [...split.slips, w2("c", { 1: "3000", 2: "0" })] };
    expect([has(three, W2_PENSION), has(three, W2_NO_BOXES)]).toEqual([true, true]);
    // The federal boxes on California's line: line 15 takes the pension, and nothing is said.
    const one = { ...base, slips: [w2("a", { 1: "20000", 2: "0", 5: "20000", 6: "290", 11: "5000", NQ: "5000", 15: "CA", 16: "20000", 17: "200" })] };
    expect(value(one, "F3514.15")).toBe("5000");
    expect(value(one, "F3514.19")).toBe("15000");
    expect(has(one, W2_PENSION)).toBe(false);
    expect(has(one, W2_NO_BOXES)).toBe(false);
    // Line 15 is at most the W-2's own California wages (box 16).
    const capped = { ...base, slips: [w2("a", { 1: "20000", 2: "0", 5: "20000", 6: "290", 11: "5000", NQ: "5000", 15: "CA", 16: "4000", 17: "40" })] };
    expect(value(capped, "F3514.15")).toBe("4000");
  });
});

describe("the hint for California's estimated tax penalty (form FTB 5805, Form 540 line 113)", () => {
  const owes = golden("ca-early-distribution-owes");
  const found = (input: EngineInput) => findHints(rules, input).filter((hint) => hint.id === "caEstimatedTaxPenalty");
  /** The W-2's California withholding (box 17). */
  const withheld = (input: EngineInput, amount: string): EngineInput => ({
    ...input,
    slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 17: amount } } : slip)),
  });

  it("warns from $500 of tax due that is at least a tenth of line 48, on the return of the person preparing", () => {
    expect(value(owes, "F540.100")).toBe("1590");
    expect(found(owes)).toEqual([
      expect.objectContaining({ personId: "p1", kind: "warning", title: "You may owe California a penalty for paying too little during the year", amount: { label: "California tax due", value: "1590" } }),
    ]);
    expect(found(owes)[0]!.text).toContain("leave line 113 blank. The Franchise Tax Board can figure the penalty when you file and send you a bill");
    expect(found(owes)[0]!.text).toContain("at least your 2025 California tax, or 110% of it if your AGI for 2025 was over $150,000");
    // Exactly $500 is warned; $499 isn't.
    expect(value(withheld(owes, "2090"), "F540.100")).toBe("500");
    expect(found(withheld(owes, "2090"))).toHaveLength(1);
    expect(value(withheld(owes, "2091"), "F540.100")).toBe("499");
    expect(found(withheld(owes, "2091"))).toEqual([]);
  });

  it("doesn't warn when the tax due is less than a tenth of line 48", () => {
    const high = golden("ca-itemized-gifts-no-floor");
    const tax = Number(value(high, "F540.48"));
    const due = (amount: number) => withheld(high, String(Number(value(high, "F540.64")) - amount - Number(value(high, "F540.72") ?? "0") + Number(value(high, "F540.91") ?? "0")));
    const tenth = Math.ceil(tax / 10);
    expect(tenth).toBeGreaterThan(500);
    expect(value(due(tenth), "F540.100")).toBe(String(tenth));
    expect(found(due(tenth))).toHaveLength(1);
    expect(value(due(tenth - 1), "F540.100")).toBe(String(tenth - 1));
    expect(found(due(tenth - 1))).toEqual([]);
  });
});
