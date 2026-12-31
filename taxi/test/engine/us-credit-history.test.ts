import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The 2026 US credit conditions Taxi didn't check (SUG-8979; rules/us/2025/form8862.yaml and care.yaml, which 2026
// extends and whose SCOPE.care 2026 copies): Form 8862 and the 2- and 10-year bans, for each credit group the return
// claims (the audit's kids-G5 and cared-G14, as SUG-9518 rescoped them); a dependent care plan's maximum, care given this
// year and paid for next year, and benefits from your own business (cared-G10 (a) to (c), SUG-8913); and care given last
// year and paid for this year with none this year (ftb3506-G5, SUG-9131). The golden cases (us-2026: *-ban-*.json,
// f8862-*.json, cared-care-plan-limit-4000.json, ftb3506-prior-year-care-only.json) give the lines and each refusal's
// words; test/server/form-8862.test.ts what Finish and the worksheet name. This checks the conditions on each new
// question (SUG-4212, SUG-11435): it is asked only where its answer changes the return, a Yes refuses with its message,
// and No, or an answer to a question that doesn't apply, changes no line, message, form to add or note. People and
// amounts are fictional.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => goldenInput(`us-2026/${name}`);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const without = (input: EngineInput, questions: string[], personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: Object.fromEntries(Object.entries(input.answers[personId] ?? {}).filter(([id]) => !questions.includes(id))) },
});
/** The input for 2025: the same people and amounts a year back. */
const in2025 = (input: EngineInput): EngineInput => ({ ...structuredClone(input), year: 2025 });
const person = (input: EngineInput, personId = "p1", rules = rules2026) => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const asked = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).questions;
const unhandled = (input: EngineInput, personId = "p1", rules = rules2026) => person(input, personId, rules).unhandled;
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput, rules = rules2026) => {
  const evaluation = new Evaluation(rules, input);
  return evaluation.result().people.map(({ personId, lines, missing, estimates, unhandled }) => ({
    personId,
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules, evaluation, personId),
    finish: notesOf(rules, evaluation, personId, "finish"),
    worksheet: notesOf(rules, evaluation, personId, "worksheet"),
    mail: mailOf(rules, evaluation, personId),
  }));
};

const HISTORY = ["priorDisallowedEic", "priorDisallowedEicNow", "priorDisallowedEicNowNoChild", "priorDisallowedCtc", "priorDisallowedCtcNow", "priorDisallowedAotc", "priorDisallowedAotcNow"];
const history = (input: EngineInput, personId = "p1", rules = rules2026) => asked(input, personId, rules).filter((id) => HISTORY.includes(id));
const BAN_TAIL =
  "a 2- or 10-year ban), and this app doesn't prepare a return that claims a credit during a ban. If you disagree with the ban, the Instructions for Form 8862 say to contest it by claiming the credit with Form 8862 and the forms it needs, on a return you mail: the IRS rejects an e-filed return that claims a credit during a ban";
const EIC_BAN = `The IRS has told you that you can't claim the earned income credit for 2026 (${BAN_TAIL}`;
const CTC_BAN = `The IRS has told you that you can't claim the child tax credit, the additional child tax credit or the credit for other dependents for 2026 (${BAN_TAIL}`;
const EIC_BAN_SPOUSE =
  "The IRS has told your spouse that they can't claim the earned income credit for 2026 (a 2- or 10-year ban), and this app doesn't prepare a return that claims a credit during a ban. If your spouse disagrees with the ban, the Instructions for Form 8862 say to contest it by claiming the credit with Form 8862 and the forms it needs, on a return you mail: the IRS rejects an e-filed return that claims a credit during a ban";
const AOTC_BAN_SPOUSE =
  "The IRS has told your spouse that they can't claim the American opportunity credit for 2026 (a 2- or 10-year ban), and this app doesn't prepare a return that claims a credit during a ban. The ban doesn't stop the lifetime learning credit, which you can choose for the student instead if its own conditions are met. If your spouse disagrees with the ban, the Instructions for Form 8862 say to contest it by claiming the credit with Form 8862 and the forms it needs, on a return you mail: the IRS rejects an e-filed return that claims a credit during a ban";

describe("Form 8862's questions, for each credit the return claims (SUG-9518 § 1)", () => {
  it("asks the earned income credit's, the child tax credits' and the American opportunity credit's only where the return claims each", () => {
    // Dana Cruz: the EIC ($4,089) and the additional child tax credit ($1,425); no education credit (C1: no AOTC question).
    expect(history(golden("eic-one-child-phase-in"))).toEqual(["priorDisallowedEic", "priorDisallowedCtc"]);
    // Dana Wells: the credit for other dependents ($500) and the American opportunity credit; no EIC at $70,000.
    expect(history(golden("education-aotc-child"))).toEqual(["priorDisallowedCtc", "priorDisallowedAotc"]);
    // With the lifetime learning credit chosen instead, the AOTC's question isn't asked (C8e): the ban leaves it open.
    expect(history(golden("aotc-ban-llc-chosen"))).toEqual(["priorDisallowedCtc"]);
    // Rae Lopez: the EIC without a child, and nothing else.
    expect(history(golden("eic-no-child"))).toEqual(["priorDisallowedEic"]);
    // A return that claims none of them asks none.
    expect(history(golden("single-wages-interest"))).toEqual([]);
    // The same a year back: the rules are 2025's, which 2026 extends.
    expect(history(in2025(golden("eic-one-child-phase-in")), "p1", rules2025)).toEqual(["priorDisallowedEic", "priorDisallowedCtc"]);
  });

  it("asks the short choice only after a yes, with \"the child was the only reason\" only for an earned income credit without a qualifying child", () => {
    const withChild = withAnswers(golden("eic-one-child-phase-in"), { priorDisallowedEic: true });
    expect(history(withChild)).toEqual(["priorDisallowedEic", "priorDisallowedEicNow", "priorDisallowedCtc"]);
    expect(person(withChild).missing.map((each) => each.question)).toEqual(["priorDisallowedEicNow"]);
    expect(rules2026.questions.get("priorDisallowedEicNow")!.options).toEqual(["ban", "allowedSince", "none"]);
    const noChild = withAnswers(golden("eic-no-child"), { priorDisallowedEic: true });
    expect(history(noChild)).toEqual(["priorDisallowedEic", "priorDisallowedEicNowNoChild"]);
    expect(rules2026.questions.get("priorDisallowedEicNowNoChild")!.options).toEqual(["ban", "allowedSince", "childOnly", "none"]);
    // C5c: Ana's credit is self-only, but Lucia, with an ITIN, is her qualifying child: no "child only" (Chengjun Yuan,
    // SUG-11435), so the choice is the one with a child.
    const itinChild = withAnswers(golden("eic-self-only-itin-child"), { priorDisallowedEic: true });
    expect(history(itinChild)).toContain("priorDisallowedEicNow");
    expect(history(itinChild)).not.toContain("priorDisallowedEicNowNoChild");
    // The child tax credits' and the AOTC's choices have no "child only".
    for (const id of ["priorDisallowedCtcNow", "priorDisallowedAotcNow"]) expect(rules2026.questions.get(id)!.options, id).toEqual(["ban", "allowedSince", "none"]);
  });

  it("asks each spouse on a joint return for their own credit, and an unanswered one is required, never read as No", () => {
    const joint = golden("joint-two-children-and-a-teen");
    expect([history(joint, "p1"), history(joint, "p2")]).toEqual([["priorDisallowedCtc"], ["priorDisallowedCtc"]]);
    const unanswered = without(joint, ["priorDisallowedCtc"], "p2");
    expect(person(unanswered, "p2").missing.map((each) => each.question)).toEqual(["priorDisallowedCtc"]);
    expect(new Evaluation(rules2026, unanswered).line("p1", "F1040.24").status).toBe("missing");
  });

  it("says \"allowed again\" in i8862's words: Form 8862 or other documents, then the credit allowed, in no particular year (SUG-13226)", () => {
    for (const id of ["priorDisallowedEicNow", "priorDisallowedEicNowNoChild", "priorDisallowedCtcNow", "priorDisallowedAotcNow"]) {
      const question = rules2026.questions.get(id)!;
      const help = question.help!.replace(/\s+/g, " ");
      expect(help, id).toContain("Allowed again: after that decision you filed Form 8862 (or other documents), the IRS then allowed the credit, and it hasn't been reduced or disallowed again since, other than for a math or clerical error.");
      expect(question.optionLabels!.allowedSince, id).toBe("Allowed again after Form 8862 (or other documents), and not reduced or disallowed since but for a math or clerical error");
      expect(`${help} ${question.optionLabels!.allowedSince}`, id).not.toMatch(/later year|documents the IRS asked for/);
    }
  });
});

describe("a ban refuses, naming the credit and whose it is", () => {
  it("refuses the credit the return claims during a ban, and only that one", () => {
    expect(unhandled(golden("eic-ban-refused"))).toEqual([EIC_BAN]);
    expect(unhandled(golden("ctc-ban-eic-claimed-refused"))).toEqual([CTC_BAN]);
    // A ban on a credit the return doesn't claim isn't asked, so it refuses nothing: Dana Wells's EIC, and her AOTC
    // once she chooses the lifetime learning credit.
    const llc = golden("aotc-ban-llc-chosen");
    const bans: Record<string, string | boolean>[] = [
      { priorDisallowedEic: true, priorDisallowedEicNow: "ban" },
      { priorDisallowedAotc: true, priorDisallowedAotcNow: "ban" },
    ];
    for (const answers of bans) {
      expect(shown(withAnswers(llc, answers)), JSON.stringify(answers)).toEqual(shown(llc));
    }
  });

  it("names the spouse whose ban it is on a joint return, for each credit", () => {
    // Riya's own ban on the child tax credits (golden joint-spouse-ctc-ban-refused); and a joint return with the EIC and the
    // AOTC: Sam has a ban on each.
    expect(unhandled(golden("joint-spouse-ctc-ban-refused"))[0]).toMatch(/^The IRS has told your spouse that they can't claim the child tax credit/);
    const eic = golden("eic-joint-agi-above-earned");
    expect(history(eic, "p2")).toContain("priorDisallowedEic");
    expect(unhandled(withAnswers(eic, { priorDisallowedEic: true, priorDisallowedEicNow: "ban" }, "p2"))).toEqual([EIC_BAN_SPOUSE]);
    const aotc = golden("education-joint-phase-out");
    expect(history(aotc, "p2")).toContain("priorDisallowedAotc");
    expect(unhandled(withAnswers(aotc, { priorDisallowedAotc: true, priorDisallowedAotcNow: "ban" }, "p2"))).toEqual([AOTC_BAN_SPOUSE]);
  });

  it("refuses nothing and changes nothing with No, allowed again since, or the child the only reason", () => {
    const base = golden("eic-one-child-phase-in");
    const allowed = withAnswers(base, { priorDisallowedEic: true, priorDisallowedEicNow: "allowedSince", priorDisallowedCtc: true, priorDisallowedCtcNow: "allowedSince" });
    expect(shown(allowed)).toEqual(shown(base));
    const noChild = golden("eic-no-child");
    expect(shown(withAnswers(noChild, { priorDisallowedEic: true, priorDisallowedEicNowNoChild: "childOnly" }))).toEqual(shown(noChild));
    // Form 8862 changes no line either: only what Finish names.
    const named = shown(golden("f8862-eic-history-ctc-claimed"))[0]!;
    expect(named.lines).toEqual(shown(base)[0]!.lines);
    expect(named.toAdd.map((each) => each.form)).toEqual(["Form 8862, Information To Claim Certain Credits After Disallowance"]);
  });
});

describe("care given last year and paid for this year (ftb3506-G5)", () => {
  it("is asked whenever the return may have care, with no care paid this year too, and a yes refuses", () => {
    const only = golden("ftb3506-prior-year-care-only");
    expect(asked(only)).toContain("priorYearCare");
    expect(asked(only)).not.toContain("householdEmployer");
    expect(unhandled(only)).toEqual(["Care given in 2025 and paid for in 2026 adds to the credit on Form 2441 line 9b (Worksheet A), which this app doesn't work out yet"]);
    // No changes nothing; a return with no dependant and no box 10 isn't asked.
    expect(unhandled(withAnswers(only, { priorYearCare: false }))).toEqual([]);
    expect(asked(golden("single-wages-interest"))).not.toContain("priorYearCare");
    // A dependant who didn't live with you is enough: their care may still be paid with grace-period benefits (US.careAsked).
    expect(asked(golden("al-hoh-parent-elsewhere"))).toContain("priorYearCare");
    expect(asked(in2025(only), "p1", rules2025)).toContain("priorYearCare");
  });
});

describe("Form 2441's Part III inputs Taxi doesn't take (cared-G10)", () => {
  const PLAN =
    "Your dependent care plan allows less than your 2026 dependent care benefits and the 2025 benefits used in its grace period together: Form 2441, line 21 is then the plan's maximum, which this app doesn't ask for or work out yet";
  const NEXT_YEAR =
    "Care given in 2026 and paid for in 2027 counts against your 2026 dependent care benefits on Form 2441, line 16, but not for the 2026 credit, which this app doesn't work out apart yet";
  const OWN = "Dependent care benefits from your own sole proprietorship or partnership go on Form 2441, lines 12, 22 and 24, which this app doesn't work out yet";
  const OWN_SPOUSE = "Dependent care benefits from your spouse's own sole proprietorship or partnership go on Form 2441, lines 12, 22 and 24, which this app doesn't work out yet";

  it("asks about the plan's maximum only where the benefits excluded could be more than box 10, through a carryover", () => {
    const limited = golden("cared-care-plan-limit-4000");
    expect(asked(limited)).toContain("carePlanLimitLower");
    expect(unhandled(limited)).toEqual([PLAN]);
    expect(unhandled(withAnswers(limited, { carePlanLimitLower: false }))).toEqual([]);
    // $5,000 in box 10 and $3,000 of care: line 25 ($3,000) is under box 10, so no plan's maximum can change it.
    const under = golden("care-benefits-taxable");
    expect(asked(under)).not.toContain("carePlanLimitLower");
    expect(shown(withAnswers(under, { carePlanLimitLower: true }))).toEqual(shown(under));
    // Box 10 with no carryover: the same.
    expect(asked(golden("care-benefits-and-credit"))).not.toContain("carePlanLimitLower");
  });

  it("asks about care paid for next year only where the care entered is what limits the benefits excluded", () => {
    // $4,700 of benefits for 2026 and $3,000 of care: line 16 limits line 25.
    const short = golden("care-benefits-taxable");
    expect(asked(short)).toContain("careNextYearPaid");
    expect(unhandled(withAnswers(short, { careNextYearPaid: true }))).toEqual([NEXT_YEAR]);
    // $8,000 of care for $5,000 of benefits, and a return with no benefits, aren't asked; a yes there changes nothing.
    for (const name of ["care-benefits-and-credit", "care-one-child"]) {
      const input = golden(name);
      expect(asked(input), name).not.toContain("careNextYearPaid");
      expect(shown(withAnswers(input, { careNextYearPaid: true })), name).toEqual(shown(input));
    }
    expect(rules2026.questions.get("careExpenses")!.help).toContain(
      "Care given in 2026 that you pay for in 2027 isn't entered here, as it counts for the credit in 2027; with dependent care benefits it still counts against them for 2026 (Form 2441, line 16), which Credits asks about.",
    );
  });

  it("asks about benefits from your own business of each person with one, where the return may have care", () => {
    const business = golden("ca-self-employed-parent");
    expect(asked(business)).toContain("careOwnBusinessBenefits");
    expect(unhandled(withAnswers(business, { careOwnBusinessBenefits: true }))).toContain(OWN);
    // No business, or no care, isn't asked.
    expect(asked(golden("care-one-child"))).not.toContain("careOwnBusinessBenefits");
    const couple = golden("joint-both-self-employed");
    expect([asked(couple, "p1"), asked(couple, "p2")].map((list) => list.includes("careOwnBusinessBenefits"))).toEqual([false, false]);
    // With a child who lived with them, each spouse with a business is asked, and the spouse's yes names the spouse.
    const parents = structuredClone(couple);
    parents.family.dependants = [{ id: "d1", name: "Ivo Park", birthDate: "2020-04-04", answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } }];
    expect([asked(parents, "p1"), asked(parents, "p2")].map((list) => list.includes("careOwnBusinessBenefits"))).toEqual([true, true]);
    expect(unhandled(withAnswers(parents, { careOwnBusinessBenefits: true }, "p2"))).toContain(OWN_SPOUSE);
  });
});
