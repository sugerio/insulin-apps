import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Form 8862 on a 2026 US return (SUG-8979; rules/us/2025/form8862.yaml and forms.yaml F8862), for each of Taxi Tax
// Analyst's cases (SUG-9518 `figures`, C1 to C10), built from the us-2026 golden bases they name. One form for the return,
// naming Part I and the part of each credit claimed that you, or your spouse on a joint return, answered needs it; none
// where the credit was allowed again since, where the child was the only reason for an earned income credit claimed
// without one, or where the answer is No. It is on Finish (formsToAdd, which FinishStep shows) and on the worksheet's
// "Forms to fill in yourself", with the same words, and changes no line. People and amounts are the golden cases'.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});

const FORM = "Form 8862, Information To Claim Certain Credits After Disallowance";
const WHY =
  "because the IRS reduced or disallowed, for an earlier year, a credit this return claims: complete Part I and the parts named here, and attach the form to this return (this app doesn't fill it in)";
const PART_II =
  "Part II, for the earned income credit. If the only reason it was reduced or disallowed was that earned income or investment income was reported incorrectly, check Yes on line 3, and Part II ends there";
const PART_III = "Part III, for the child tax credit, the additional child tax credit and the credit for other dependents";
const PART_IV = "Part IV, for the American opportunity credit";
const form8862 = (...parts: string[]) => [{ form: FORM, why: [WHY, ...parts].join(". ") }];

/** What Finish and the worksheet name of Form 8862 on the return, and what the return refuses. */
function named(input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.maritalStatus === "married" && evaluation.line(personId, "US.joint").value?.toString() === "1";
  const people = input.people.filter((each) => joint || each.id === personId);
  const { worksheet } = printedReturn(rules, evaluation, {
    year: { year: 2026, country: "us" },
    joint,
    personId,
    name: input.people.find((each) => each.id === personId)!.name,
    facts: personalFacts(evaluation.input, personId),
    language: "en",
    slips: [],
    people: people.map((each) => ({ personId: each.id, name: each.name, answers: input.answers[each.id]! })),
    hints: [],
    now: Date.UTC(2027, 1, 1),
  });
  const rows = worksheet([]).sections.find((section) => section.heading === "Forms to fill in yourself")?.rows ?? [];
  const result = evaluation.result().people.find((each) => each.personId === personId)!;
  return {
    finish: formsToAdd(rules, evaluation, personId).filter((each) => each.form === FORM),
    worksheet: rows.filter((row) => row.text === FORM).map((row) => ({ form: row.text, why: row.notes?.[0] })),
    missing: result.missing.map((each) => each.question),
    unhandled: result.unhandled,
    lines: result.lines,
  };
}
/** Form 8862 as both Finish and the worksheet name it, on a return with nothing missing or refused, and its lines the base's. */
function expectForm(input: EngineInput, base: EngineInput, expected: { form: string; why: string }[], personId = "p1") {
  const shown = named(input, personId);
  expect(shown.finish).toEqual(expected);
  expect(shown.worksheet).toEqual(expected);
  expect([shown.missing, shown.unhandled]).toEqual([[], []]);
  expect(shown.lines).toEqual(named(base, personId).lines);
}

const dana = () => golden("eic-one-child-phase-in");

describe("Form 8862 for the credit that was disallowed, and only that one (SUG-9518 § 1)", () => {
  it("C1: an AOTC disallowed before, with no education credit claimed, names nothing and isn't asked", () => {
    const input = withAnswers(dana(), { priorDisallowedAotc: true, priorDisallowedAotcNow: "none" });
    expectForm(input, dana(), []);
    expect(new Evaluation(rules, input).result().people[0]!.questions).not.toContain("priorDisallowedAotc");
  });

  it("C2: the EIC disallowed, the child tax credit never: Parts I and II", () => {
    expectForm(golden("f8862-eic-history-ctc-claimed"), dana(), form8862(PART_II));
  });

  it("C3: the credit for other dependents disallowed, the additional child tax credit claimed: Parts I and III", () => {
    expectForm(golden("f8862-odc-history-actc-claimed"), dana(), form8862(PART_III));
  });

  it("the AOTC disallowed and claimed: Parts I and IV", () => {
    expectForm(golden("f8862-aotc-history-aotc-claimed"), golden("education-aotc-child"), form8862(PART_IV));
  });

  it("names one form with each part needed", () => {
    const both = withAnswers(dana(), { priorDisallowedEic: true, priorDisallowedEicNow: "none", priorDisallowedCtc: true, priorDisallowedCtcNow: "none" });
    expectForm(both, dana(), form8862(PART_II, PART_III));
  });
});

describe("Form 8862's exceptions (SUG-9518 §§ 2 to 5)", () => {
  it("C4: allowed again since, after Form 8862 for a later year, names nothing; C4b: disallowed again, Parts I and II", () => {
    expectForm(withAnswers(dana(), { priorDisallowedEic: true, priorDisallowedEicNow: "allowedSince" }), dana(), []);
    expectForm(withAnswers(dana(), { priorDisallowedEic: true, priorDisallowedEicNow: "none" }), dana(), form8862(PART_II));
  });

  it("C5: the child the only reason, now with no child, names nothing; C5b: income misreported too, Parts I and II", () => {
    const rae = golden("eic-no-child");
    expectForm(withAnswers(rae, { priorDisallowedEic: true, priorDisallowedEicNowNoChild: "childOnly" }), rae, []);
    expectForm(withAnswers(rae, { priorDisallowedEic: true, priorDisallowedEicNowNoChild: "none" }), rae, form8862(PART_II));
  });

  it("C5c: a self-only EIC with a child without a valid SSN isn't offered \"the child only\": Parts I and II", () => {
    const ana = golden("eic-self-only-itin-child");
    const input = withAnswers(ana, { priorDisallowedEic: true, priorDisallowedEicNow: "none" });
    expect(new Evaluation(rules, input).result().people[0]!.questions).not.toContain("priorDisallowedEicNowNoChild");
    expectForm(input, ana, form8862(PART_II));
  });

  it("C6, C7 and C8b: not final when you file, a math or clerical error, decided after you filed: No, and nothing named or refused", () => {
    // Each is a No to the raw question, as its help says.
    expectForm(withAnswers(dana(), { priorDisallowedEic: false }), dana(), []);
    const help = rules.questions.get("priorDisallowedEic")!.help!;
    expect(help).toContain("A notice whose 90 days aren't over when you file doesn't count yet.");
    expect(help).toContain("reduced it for a missing or wrong social security number: those are math or clerical errors");
    expect(help).toContain("A credit denied only because Form 8862 was missing isn't a new disallowance, but the earlier one it followed still counts.");
  });

  it("C7b: income reported incorrectly the only reason: Parts I and II, with what line 3 asks", () => {
    const shown = named(withAnswers(dana(), { priorDisallowedEic: true, priorDisallowedEicNow: "none" }));
    expect(shown.finish[0]!.why).toContain("check Yes on line 3, and Part II ends there");
  });

  it("C8c: after a ban has ended, none of the exceptions: Parts I and II", () => {
    // Her ban covered 2024 and 2025; for 2026 the IRS hasn't told her she can't claim it.
    expectForm(withAnswers(dana(), { priorDisallowedEic: true, priorDisallowedEicNow: "none" }), dana(), form8862(PART_II));
  });
});

describe("a joint return: one Form 8862, either spouse's history (SUG-9518 § 10; Chengjun Yuan, SUG-11435)", () => {
  const patels = () => golden("joint-two-children-and-a-teen");

  it("C10: Riya's own child tax credit reduced before the marriage: one form, Parts I and III, on the joint return", () => {
    const input = withAnswers(patels(), { priorDisallowedCtc: true, priorDisallowedCtcNow: "none" }, "p2");
    expectForm(input, patels(), form8862(PART_III));
  });

  it("is the same with you none and your spouse No, and nothing with both No or allowed again since", () => {
    expectForm(withAnswers(patels(), { priorDisallowedCtc: true, priorDisallowedCtcNow: "none" }), patels(), form8862(PART_III));
    expectForm(patels(), patels(), []);
    expectForm(withAnswers(patels(), { priorDisallowedCtc: true, priorDisallowedCtcNow: "allowedSince" }, "p2"), patels(), []);
  });

  it("refuses with either spouse's ban, naming that spouse, and waits for either spouse's unanswered question", () => {
    const yours = named(withAnswers(patels(), { priorDisallowedCtc: true, priorDisallowedCtcNow: "ban" }));
    expect(yours.unhandled).toEqual([expect.stringMatching(/^The IRS has told you that you can't claim the child tax credit/)]);
    const spouses = named(withAnswers(patels(), { priorDisallowedCtc: true, priorDisallowedCtcNow: "ban" }, "p2"));
    expect(spouses.unhandled).toEqual([expect.stringMatching(/^The IRS has told your spouse that they can't claim the child tax credit/)]);
    // Unanswered: required like any other question, on the spouse's return; the joint return isn't finished.
    const input = patels();
    delete input.answers.p2!.priorDisallowedCtc;
    expect(new Evaluation(rules, input).result().people.find((each) => each.personId === "p2")!.missing.map((each) => each.question)).toEqual(["priorDisallowedCtc"]);
    expect(new Evaluation(rules, input).line("p1", "F1040.34").status).toBe("missing");
    // And the spouse's side never names the joint return's Form 8862 again.
    expect(named(withAnswers(patels(), { priorDisallowedCtc: true, priorDisallowedCtcNow: "none" }, "p2"), "p2").finish).toEqual([]);
  });
});
