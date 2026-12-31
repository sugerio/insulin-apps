import { describe, expect, it } from "vitest";
import type { Slip } from "#shared";
import { printedReturn } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// California's 2026 FTB 3514, Part I, line 1a: "Has the Internal Revenue Service (IRS) previously disallowed your federal
// Earned Income Credit (EIC)?" (SUG-11448; Taxi Tax Analyst's `figures` on SUG-11447, with Chengjun Yuan's decisions of
// 2026-12-28, card 857d2e02). A Yes to the federal EIC question (SUG-8979, priorDisallowedEic) from either adult on the
// return ticks Yes; a federal No, or no federal question, settles nothing, so California's own question
// (caIrsDisallowedEic) is asked of each adult on a return that files FTB 3514 until one answers Yes. The worksheet's notes
// on the California return say which box to check, while FTB's 2026 form isn't printed, and line 1b stays the person's.
// No amount changes. One case for each of the figures' cases, from the us-2026 golden bases they name; people and
// amounts are the golden cases'.

const rules = rulesFor("us", 2026)!;
const QUESTION = "caIrsDisallowedEic";
const golden = (name: string) => goldenInput(`us-2026/${name}`);
const words = (text: string) => text.replace(/\s+/g, " ");

/** The input with these answers of one adult; `undefined` removes one, as an answer never given. */
function withAnswers(input: EngineInput, answers: Record<string, string | boolean | undefined>, personId = "p1"): EngineInput {
  const own = { ...input.answers[personId] };
  for (const [key, value] of Object.entries(answers)) {
    if (value === undefined) delete own[key];
    else own[key] = value;
  }
  return { ...input, answers: { ...input.answers, [personId]: own } };
}

const YES =
  "California's FTB 3514, Part I, line 1a: check Yes. As you answered, the IRS has disallowed the federal earned income credit of you (or your spouse) before, in whole or in part";
const NO =
  "California's FTB 3514, Part I, line 1a: check No. As you answered, the IRS has never disallowed the federal earned income credit of you (or your spouse), in whole or in part";
const LINE_1B =
  "California's FTB 3514, Part I: check Yes or No on line 1b, whether the Franchise Tax Board has disallowed your California EITC before (Yes if it was reduced or disallowed for any reason other than a math or clerical error: 3514 Booklet, Specific Instructions)";
const FORM_8862 = "Form 8862, Information To Claim Certain Credits After Disallowance";

/** The worksheet's notes on the California return of the person preparing, as the download prints them. */
function caNotes(input: EngineInput): string[] {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.filingStatus === "joint";
  const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
  const sheet = printedReturn(rules, evaluation, {
    year: { year: 2026, country: "us" },
    joint,
    personId: "p1",
    name: input.people[0]!.name,
    facts: personalFacts(evaluation.input, "p1", { joint }),
    language: "en",
    slips,
    people: input.people.map((person) => ({ personId: person.id, name: person.name, answers: input.answers[person.id] ?? {} })),
    hints: [],
    now: Date.UTC(2027, 1, 1),
  }).worksheet([]);
  return (sheet.sections.find((section) => section.heading === "Notes on the California return")?.rows ?? []).map((row) => words(row.text)).filter((text) => text.includes("FTB 3514, Part I"));
}

/** Line 1a, whether each adult is asked California's question, what is missing, and the notes and the return's lines. */
function lineOneA(input: EngineInput) {
  const evaluation = new Evaluation(rules, input);
  const result = evaluation.result();
  const adult = (id: string) => result.people.find((each) => each.personId === id);
  return {
    line: evaluation.line("p1", "F3514.1a").value?.toString() ?? null,
    asked: input.people.map((person) => adult(person.id)!.questions.includes(QUESTION)),
    missing: result.people.flatMap((each) => each.missing.map((missing) => missing.question)),
    unhandled: result.people.flatMap((each) => each.unhandled),
    lines: adult("p1")!.lines,
  };
}

/** Line 1a as the case says, with nothing missing or refused, the notes saying its box and line 1b, and no line changed. */
function expectLine(input: EngineInput, base: EngineInput, line: "1" | "0", asked: boolean[]) {
  const shown = lineOneA(input);
  expect(shown.line).toBe(line);
  expect(shown.asked).toEqual(asked);
  expect([shown.missing, shown.unhandled]).toEqual([[], []]);
  expect(shown.lines).toEqual(lineOneA(base).lines);
  expect(caNotes(input)).toEqual([line === "1" ? YES : NO, LINE_1B]);
}

describe("California's question: its words, as the figures give them (SUG-11447)", () => {
  it("is a yes/no with no default, on the credits step, storing no amount", () => {
    const question = rules.questions.get(QUESTION)!;
    expect([question.type, question.module, question.default, question.decision]).toEqual(["boolean", "credits", undefined, undefined]);
    expect(question.ask).toBe("Has the IRS ever disallowed your federal earned income credit, in whole or in part, for any year?");
    expect(words(question.help!)).toBe(
      "California's form FTB 3514 asks this on line 1a, whether or not you claim the federal credit this year. Answer Yes if the IRS denied or reduced your federal earned income credit for any year, for any reason, including a math or clerical error such as wrong arithmetic or a missing or wrong social security number, and even if you claimed and got the credit for a later year. A notice of deficiency whose 90 days aren't over when you file doesn't count yet: the IRS counts the credit as denied when those 90 days end without a petition to the Tax Court. On a joint return, each of you answers for your own credit, including one claimed before you married.",
    );
  });
});

describe("federal EIC claimed, single (base ca-self-employed-parent: Lena Ortiz, head of household)", () => {
  const lena = () => withAnswers(golden("ca-self-employed-parent"), { caIrsDisallowedEic: undefined });
  const base = () => withAnswers(golden("ca-self-employed-parent"), { caIrsDisallowedEic: false });

  it("L1 ca3514-1a-never: never disallowed, federal No: California's question is asked, and its No ticks No", () => {
    expectLine(withAnswers(lena(), { priorDisallowedEic: false, caIrsDisallowedEic: false }), base(), "0", [true]);
  });

  it("L2 ca3514-1a-disallowed: her 2024 EIC disallowed after an audit, federal Yes (Form 8862): Yes, California's question not asked", () => {
    const input = withAnswers(lena(), { priorDisallowedEic: true, priorDisallowedEicNow: "none" });
    expectLine(input, base(), "1", [false]);
    // Form 8862 is named as before (SUG-8979): this changes nothing on the federal return.
    expect(formsToAdd(rules, new Evaluation(rules, input), "p1").map((each) => each.form)).toContain(FORM_8862);
  });

  it("L3 ca3514-1a-reduced: her 2024 EIC reduced from two qualifying children to one, federal Yes: Yes (figures § 1)", () => {
    expectLine(withAnswers(lena(), { priorDisallowedEic: true, priorDisallowedEicNow: "none" }), base(), "1", [false]);
  });

  it("L4 ca3514-1a-allowed-since: disallowed for 2021 and allowed again since, federal Yes then allowedSince: Yes (§ 7)", () => {
    const input = withAnswers(lena(), { priorDisallowedEic: true, priorDisallowedEicNow: "allowedSince" });
    expectLine(input, base(), "1", [false]);
    expect(formsToAdd(rules, new Evaluation(rules, input), "p1").map((each) => each.form)).not.toContain(FORM_8862);
  });

  it("L5 ca3514-1a-child-only: Ben Okafor's 2025 EIC disallowed, the child the only reason, federal Yes then childOnly: Yes (§ 7)", () => {
    const ben = golden("ca-foster-youth-born-january-1-2001");
    const input = withAnswers(ben, { priorDisallowedEic: true, priorDisallowedEicNowNoChild: "childOnly", caIrsDisallowedEic: undefined });
    expectLine(input, withAnswers(ben, { caIrsDisallowedEic: false }), "1", [false]);
  });

  it("L6 ca3514-1a-math-error: her 2024 EIC denied as a math or clerical error, federal No: California's Yes ticks Yes (§ 2)", () => {
    expectLine(withAnswers(lena(), { priorDisallowedEic: false, caIrsDisallowedEic: true }), base(), "1", [true]);
  });

  it("L7 ca3514-1a-not-final: a notice of deficiency whose 90 days run when she files, federal No: California's No ticks No (§ 3)", () => {
    expectLine(withAnswers(lena(), { priorDisallowedEic: false, caIrsDisallowedEic: false }), base(), "0", [true]);
  });

  it("L8 ca3514-1a-before-1997: born in 1970, her 1995 EIC disallowed, federal No (after 1996 only): California's Yes ticks Yes (§ 4)", () => {
    const older = (input: EngineInput): EngineInput => ({ ...input, people: input.people.map((person) => ({ ...person, birthDate: "1970-04-04" })) });
    expectLine(older(withAnswers(lena(), { priorDisallowedEic: false, caIrsDisallowedEic: true })), base(), "1", [true]);
  });
});

describe("no federal EIC claimed: the federal question isn't asked (§ 5)", () => {
  it("N1 ca3514-1a-itin-math-error: Rowan Vale, an ITIN filer, her 2024 federal EIC denied as a math or clerical error: Yes", () => {
    const rowan = golden("ca-eitc-filer-itin");
    const input = withAnswers(rowan, { caIrsDisallowedEic: true });
    expect(new Evaluation(rules, input).result().people[0]!.questions).not.toContain("priorDisallowedEic");
    expectLine(input, withAnswers(rowan, { caIrsDisallowedEic: false }), "1", [true]);
  });

  it("N2 ca3514-1a-above-federal-limit: Theo Marsh, $34,020 of wages, his 2022 federal EIC disallowed and allowed since: Yes", () => {
    const theo = golden("ca-eitc-last-row");
    expectLine(withAnswers(theo, { caIrsDisallowedEic: true }), withAnswers(theo, { caIrsDisallowedEic: false }), "1", [true]);
  });

  it("N3 ca3514-1a-young-couple: Mika and Ren Sato, joint, both 19, never disallowed: asked of both, No", () => {
    const satos = golden("ca-eitc-joint-young-couple");
    const input = withAnswers(withAnswers(satos, { caIrsDisallowedEic: false }), { caIrsDisallowedEic: false }, "p2");
    expectLine(input, input, "0", [true, true]);
  });
});

describe("joint, federal EIC claimed (base ca-joint-young-children: Ana and Ben Ruiz), either spouse's Yes (§ 6)", () => {
  const ruiz = () => withAnswers(withAnswers(golden("ca-joint-young-children"), { caIrsDisallowedEic: undefined }), { caIrsDisallowedEic: undefined }, "p2");
  const base = () => withAnswers(withAnswers(golden("ca-joint-young-children"), { caIrsDisallowedEic: false }), { caIrsDisallowedEic: false }, "p2");

  it("J1 ca3514-1a-joint-spouse-before-marriage: Ben's own 2023 EIC disallowed before the marriage, his federal Yes: Yes, asked of neither", () => {
    const input = withAnswers(ruiz(), { priorDisallowedEic: true, priorDisallowedEicNow: "none" }, "p2");
    expectLine(input, base(), "1", [false, false]);
    expect(formsToAdd(rules, new Evaluation(rules, input), "p1").map((each) => each.form)).toContain(FORM_8862);
  });

  it("J2 ca3514-1a-joint-both-no: neither's ever was: asked of both, No", () => {
    const input = withAnswers(withAnswers(ruiz(), { caIrsDisallowedEic: false }), { caIrsDisallowedEic: false }, "p2");
    expectLine(input, base(), "0", [true, true]);
  });

  it("J3 ca3514-1a-joint-math-error: Ana's 2024 EIC denied as a math or clerical error: her Yes ticks Yes, and Ben isn't asked once she answers", () => {
    expectLine(withAnswers(ruiz(), { caIrsDisallowedEic: true }), base(), "1", [true, false]);
    // Before Ana answers, Ben is asked too, and line 1a waits.
    const before = lineOneA(ruiz());
    expect([before.line, before.asked, before.missing]).toEqual([null, [true, true], [QUESTION, QUESTION]]);
    expect(caNotes(ruiz())).toEqual([LINE_1B]);
  });

  it("J4 ca3514-1a-joint-unanswered: Ana No, Ben not answered: neither box, and the return waits for his answer", () => {
    const input = withAnswers(ruiz(), { caIrsDisallowedEic: false });
    const shown = lineOneA(input);
    expect([shown.line, shown.asked, shown.missing]).toEqual([null, [true, true], [QUESTION]]);
    expect(lineOneA(input).lines.find((each) => each.id === "F540.64")?.value).toBeNull();
    // The note still names line 1b; line 1a's box only once it is answered.
    expect(caNotes(input)).toEqual([LINE_1B]);
  });

  it("Ben's California Yes before Ana answers: Ana is still asked, as the engine reads her answer first, and either answer then ticks Yes", () => {
    const benFirst = withAnswers(ruiz(), { caIrsDisallowedEic: true }, "p2");
    const shown = lineOneA(benFirst);
    expect([shown.line, shown.asked, shown.missing]).toEqual([null, [true, true], [QUESTION]]);
    // Her Yes settles it, so his question is no longer asked (his answer is kept, unused); her No leaves his Yes.
    expectLine(withAnswers(benFirst, { caIrsDisallowedEic: true }), base(), "1", [true, false]);
    expectLine(withAnswers(benFirst, { caIrsDisallowedEic: false }), base(), "1", [true, true]);
  });

  it("waits for a federal EIC answer that applies, as the federal return does, before asking California's question", () => {
    // Ben's federal Yes with Ana's federal answer missing: the federal return isn't finished either.
    const input = withAnswers(withAnswers(ruiz(), { priorDisallowedEic: undefined }), { priorDisallowedEic: true, priorDisallowedEicNow: "none" }, "p2");
    const shown = lineOneA(input);
    expect([shown.line, shown.asked, shown.missing]).toEqual([null, [false, false], ["priorDisallowedEic"]]);
    expect(shown.lines.find((each) => each.id === "F1040.34")?.value).toBeNull();
  });

  it("works line 1a and its notes out on the person preparing's side only: the spouse's side asks nothing and has neither note", () => {
    const evaluation = new Evaluation(rules, base());
    expect(evaluation.line("p2", "CAL.form3514").value?.toString()).toBe("1");
    expect(["F3514.1a", "CAL.form3514Line1aYes", "CAL.form3514Line1aNo"].map((id) => evaluation.line("p2", id).value?.toString())).toEqual(["0", "0", "0"]);
    expect(evaluation.line("p1", "CAL.form3514Line1aNo").value?.toString()).toBe("1");
  });
});

describe("FTB 3514 not filed", () => {
  it("X1 ca3514-1a-no-form: Rhea Vance, no California EITC, federal Yes (Form 8862): no line 1a, no note, nothing asked", () => {
    const rhea = golden("ca-care-two-children-one-no-tin");
    const input = withAnswers(rhea, { priorDisallowedEic: true, priorDisallowedEicNow: "none" });
    const shown = lineOneA(input);
    expect(new Evaluation(rules, input).line("p1", "CAL.form3514").value?.toString()).toBe("0");
    expect([shown.line, shown.asked, shown.missing, shown.unhandled]).toEqual(["0", [false], [], []]);
    expect(shown.lines).toEqual(lineOneA(rhea).lines);
    expect(caNotes(input)).toEqual([]);
  });

  it("asks nothing on a California return without FTB 3514, or on a return without a California return", () => {
    const renter = lineOneA(golden("ca-single-renter"));
    expect([renter.line, renter.asked]).toEqual(["0", [false]]);
    const florida = golden("ca-self-employed-parent");
    florida.people[0]!.province = "FL";
    expect(lineOneA(withAnswers(florida, { caIrsDisallowedEic: undefined })).asked).toEqual([false]);
  });
});
