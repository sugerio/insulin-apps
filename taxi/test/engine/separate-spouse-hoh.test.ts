import { describe, expect, it } from "vitest";
import { combinedOutcome, decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Both spouses' returns prepared here (SUG-10891; incident SUG-12596, tax check SUG-12509): H files as head of household,
// unmarried under IRC 7703(b), and M files separately. When H itemizes, M has no standard deduction (IRC 63(c)(6)(A) with
// 63(g): 7703(b) unmarries only H), and M still takes the larger of Schedule A and, from 2026, line 12f. H's choice is the
// couple's decision (itemizeTogether, Taxi Lead on SUG-12560), which the app makes for whichever pair costs the two of
// them less (decide.ts); the golden cases us-2026/separate-spouse-hoh-apart-* are its default, H's own larger. Fictional
// people and amounts: Rhea (H) with her son Pip, and Otto (M), in Florida.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => goldenInput(`us-2026/${name}`);
const ITEMIZES = golden("separate-spouse-hoh-apart-itemizes");
const STANDARD = golden("separate-spouse-hoh-apart-standard");
const GIFTS = golden("separate-spouse-hoh-apart-itemizes-gifts-12f");

/**
 * The same couple with H's return, and H's son, as the spouse's (p2), and M's as the person preparing's (p1), who is
 * asked the household's questions: they lived apart, are married, and paid for no care.
 */
function swapped(input: EngineInput): EngineInput {
  const other: Record<string, string> = { p1: "p2", p2: "p1" };
  return {
    ...input,
    people: input.people.map((person) => ({ ...person, id: other[person.id]!, role: person.role === "self" ? ("spouse" as const) : ("self" as const) })).reverse(),
    family: { ...input.family, dependants: input.family.dependants.map((dependant) => ({ ...dependant, claimedBy: "p2" })) },
    answers: { p1: { ...input.answers.p2!, livedApartLastSixMonths: true, partnerNotMarried: false, paidForCare: false }, p2: input.answers.p1! },
    slips: input.slips.map((slip) => ({ ...slip, id: `${other[slip.person]}-${slip.id}`, person: other[slip.person]! })),
  };
}
/** Each case with H as p1, then as p2: who is H and who is M. */
const ORIENTATIONS = [
  { name: "H as p1", h: "p1", m: "p2", input: (each: EngineInput) => each },
  { name: "H as p2", h: "p2", m: "p1", input: swapped },
];
const lines = (evaluation: Evaluation, personId: string, ids: string[]) => ids.map((id) => evaluation.line(personId, id).value?.toString() ?? null);
const tax = (evaluation: Evaluation, ...people: string[]) => people.reduce((sum, personId) => sum + Number(evaluation.line(personId, "F1040.24").value!.toString()), 0);
/** H's Form 1098 for $33,700 instead of $20,000: Schedule A $40,000, well over H's $24,150. */
const withMortgage = (input: EngineInput, box1: string): EngineInput => ({
  ...input,
  slips: input.slips.map((slip) => (slip.type === "F1098" ? { ...slip, boxes: { ...slip.boxes, 1: box1 } } : slip)),
});
/** The line 12b box on M's printed Form 1040, 2025's unless `ruleSet` says otherwise. */
function box12b(evaluation: Evaluation, personId: string, ruleSet = rules2025): string | undefined {
  const forms = fillForms(ruleSet, evaluation, personId, personalFacts(evaluation.input, personId, { joint: false }));
  const mark = forms.find((each) => each.form.id === "F1040")!.marks.find((each) => each.key === "spouseItemizes");
  return mark?.kind === "tick" ? "X" : undefined;
}

describe("the spouse filing separately of a head of household who itemizes, both returns here", () => {
  for (const { name, h, m, input } of ORIENTATIONS) {
    describe(name, () => {
      it("case 1: the app has H take the standard deduction, as the two of them pay less, and M keeps theirs", () => {
        const year = input(ITEMIZES);
        // The default, H's own larger: H itemizes 26,300, so M has no standard deduction and deducts 3,700 (tax 4,111).
        const base = new Evaluation(rules, year);
        expect(lines(base, h, ["US.hohItemizes", "F1040.12e", "F1040.24"])).toEqual(["1", "26300", "2693"]);
        expect(lines(base, m, ["US.noStandard", "US.standard", "F1040.12e", "F1040.24"])).toEqual(["1", "0", "3700", "4111"]);
        expect(tax(base, h, m)).toBe(6804);
        // Decided: H takes 24,150 (tax 2,951) and M 16,100 (tax 2,623): 5,574 together, 1,230 less.
        const decided = decide(rules, year);
        expect(decided.input.answers[h]!.itemizeTogether).toBe("standard");
        expect(decided.input.answers[m]!.itemizeTogether).toBeUndefined();
        expect(lines(decided, h, ["US.hohItemizes", "US.itemizes", "F1040.12e", "F1040.24"])).toEqual(["0", "0", "24150", "2951"]);
        expect(lines(decided, m, ["US.noStandard", "US.itemizes", "F1040.12e", "F1040.24"])).toEqual(["0", "0", "16100", "2623"]);
        expect(tax(decided, h, m)).toBe(5574);
        expect(combinedOutcome(rules, decided)!.sub(combinedOutcome(rules, base)!).toString()).toBe("1230");
        // H's note says why, from H's own lines; M has none.
        expect(notesOf(rules, decided, h, "finish").join(" ")).toMatch(
          /You take the standard deduction, \$24,150\.00, though your itemized deductions on Schedule A come to \$26,300\.00: when you itemize, your spouse, filing separately, gets no standard deduction/,
        );
        expect(notesOf(rules, decided, m, "finish").join(" ")).not.toMatch(/You take the standard deduction/);
        expect(notesOf(rules, base, h, "finish").join(" ")).not.toMatch(/You take the standard deduction/);
      });

      it("case 3: the app has H take the standard deduction, and M takes 16,100 and line 12f's 900", () => {
        const decided = decide(rules, input(GIFTS));
        expect(decided.input.answers[h]!.itemizeTogether).toBe("standard");
        expect(lines(decided, h, ["F1040.12e", "F1040.24"])).toEqual(["24150", "2951"]);
        expect(lines(decided, m, ["US.noStandard", "F1040.12e", "F1040.12f", "F1040.24"])).toEqual(["0", "16100", "900", "2515"]);
        // The default: H itemizes, and M takes line 12f's 900 with no standard deduction (tax 4,447).
        expect(lines(new Evaluation(rules, input(GIFTS)), m, ["US.noStandard", "F1040.12e", "F1040.12f", "F1040.24"])).toEqual(["1", "0", "900", "4447"]);
      });

      it("case 2: the default stays, H takes the standard deduction and M itemizes 17,000 alone", () => {
        const decided = decide(rules, input(STANDARD));
        expect(decided.input.answers[h]!.itemizeTogether).toBeUndefined();
        expect(lines(decided, h, ["US.hohItemizes", "F1040.12e", "F1040.24"])).toEqual(["0", "24150", "2951"]);
        expect(lines(decided, m, ["US.noStandard", "US.itemizes", "F1040.12e", "F1040.24"])).toEqual(["0", "1", "17000", "2515"]);
        // H's Schedule A (4,000) isn't more than the standard deduction: no note.
        expect(notesOf(rules, decided, h, "finish").join(" ")).not.toMatch(/You take the standard deduction/);
      });

      it("H keeps itemizing where that costs the two of them less, and M deducts their own Schedule A", () => {
        // H's Schedule A of 40,000: H's tax 3,249 (row 30,000-30,050, head of household) less 2,200, 1,049; M's 4,111:
        // 5,160 together, less than the 5,574 of both standard deductions.
        const decided = decide(rules, input(withMortgage(ITEMIZES, "33700")));
        expect(decided.input.answers[h]!.itemizeTogether).toBeUndefined();
        expect(lines(decided, h, ["US.hohItemizes", "F1040.12e", "F1040.16", "F1040.24"])).toEqual(["1", "40000", "3249", "1049"]);
        expect(lines(decided, m, ["US.noStandard", "US.standard", "F1040.12e", "F1040.24"])).toEqual(["1", "0", "3700", "4111"]);
      });

      it("a 2025 return: line 12b on M's Form 1040 follows H's choice", () => {
        // Case 1 as a 2025 return: H's own larger itemizes 26,300 over 23,625, and M deducts 3,700 with line 12b ticked
        // (tax 4,121, row 36,300-36,350, separately). Decided: H takes 23,625 (tax 5,225 less 2,200) and M 15,750 (tax
        // 2,675), line 12b blank: 5,700 together, not 6,828.
        const year = { ...input(ITEMIZES), year: 2025 };
        const base = new Evaluation(rules2025, year);
        expect(lines(base, h, ["F1040.12e", "F1040.24"])).toEqual(["26300", "2707"]);
        expect(lines(base, m, ["US.noStandard", "F1040.12e", "F1040.24"])).toEqual(["1", "3700", "4121"]);
        expect(box12b(base, m)).toBe("X");
        expect(box12b(base, h)).toBeUndefined();
        const decided = decide(rules2025, year);
        expect(decided.input.answers[h]!.itemizeTogether).toBe("standard");
        expect(lines(decided, h, ["F1040.12e", "F1040.24"])).toEqual(["23625", "3025"]);
        expect(lines(decided, m, ["US.noStandard", "F1040.12e", "F1040.24"])).toEqual(["0", "15750", "2675"]);
        expect(box12b(decided, m)).toBeUndefined();
        // With H's Schedule A of 40,000, H keeps itemizing, and the box is ticked.
        const keeps = decide(rules2025, { ...input(withMortgage(ITEMIZES, "33700")), year: 2025 });
        expect(lines(keeps, m, ["US.noStandard", "F1040.12e"])).toEqual(["1", "3700"]);
        expect(box12b(keeps, m)).toBe("X");
      });
      it("a 2026 return: line 12b on M's Form 1040 follows H's itemizing, not M's own", () => {
        // Case 3's default: H itemizes, so M has no standard deduction and takes line 12f's 900 without itemizing (line
        // 12e 0): the box is ticked, as H itemizes on a separate return.
        const gifts = new Evaluation(rules, input(GIFTS));
        expect(lines(gifts, m, ["US.noStandard", "US.itemizes", "F1040.12e"])).toEqual(["1", "0", "0"]);
        expect(box12b(gifts, m, rules)).toBe("X");
        expect(box12b(gifts, h, rules)).toBeUndefined();
        // Case 2: H takes the standard deduction and M itemizes 17,000 alone: blank, as H doesn't itemize.
        const standard = decide(rules, input(STANDARD));
        expect(lines(standard, m, ["US.noStandard", "US.itemizes"])).toEqual(["0", "1"]);
        expect(box12b(standard, m, rules)).toBeUndefined();
      });
    });
  }

  it("M's return reads no couple's decision; H's reads it on the default path too, so the app finds it", () => {
    const base = new Evaluation(rules, ITEMIZES);
    const reads = (personId: string) => base.answersRead(personId, rules.outcome!).filter((read) => read.question === "itemizeTogether");
    // Each read is H's answer (p1), M's own return's included, through H's choice.
    expect(reads("p1").map((read) => read.personId)).toEqual(expect.arrayContaining(["p1"]));
    expect([...reads("p1"), ...reads("p2")].every((read) => read.personId === "p1")).toBe(true);
  });

  it("controls: two heads of household, M with H not here, and two spouses filing separately", () => {
    // Both heads of household under 7703(b): neither binds the other, each takes the larger alone, and nothing reads the
    // couple's decision. Otto has his own child, Wren, with him, and paid over half the cost of his home.
    const both: EngineInput = {
      ...ITEMIZES,
      family: {
        ...ITEMIZES.family,
        dependants: [
          ...ITEMIZES.family.dependants,
          { ...ITEMIZES.family.dependants[0]!, id: "d2", name: "Wren Holm", birthDate: "2016-02-02", claimedBy: "p2" },
        ],
      },
      answers: { ...ITEMIZES.answers, p2: { ...ITEMIZES.answers.p2!, livedApartLastSixMonths: true, paidHalfOfHome: true } },
    };
    const heads = new Evaluation(rules, both);
    expect(lines(heads, "p1", ["US.hoh", "US.itemizes", "F1040.12e"])).toEqual(["1", "1", "26300"]);
    expect(lines(heads, "p2", ["US.hoh", "US.noStandard", "US.itemizes", "F1040.12e"])).toEqual(["1", "0", "0", "24150"]);
    for (const personId of ["p1", "p2"]) expect(heads.answersRead(personId, rules.outcome!).map((read) => read.question)).not.toContain("itemizeTogether");
    expect(decide(rules, both).input.answers.p1!.itemizeTogether).toBeUndefined();

    // M's return with H's not here: the answer spouseItemizes, as before.
    const alone = (spouseItemizes: boolean): EngineInput => ({
      ...ITEMIZES,
      people: [{ ...ITEMIZES.people[1]!, id: "p1", role: "self" }],
      family: { ...ITEMIZES.family, dependants: [] },
      answers: { p1: { ...ITEMIZES.answers.p2!, spouseItemizes, separateSpouseBoxes: false } },
      slips: ITEMIZES.slips.filter((slip) => slip.person === "p2").map((slip) => ({ ...slip, person: "p1" })),
    });
    expect(lines(new Evaluation(rules, alone(true)), "p1", ["US.noStandard", "F1040.12e"])).toEqual(["1", "3700"]);
    expect(lines(new Evaluation(rules, alone(false)), "p1", ["US.noStandard", "F1040.12e"])).toEqual(["0", "16100"]);

    // Two spouses who both file separately (Rhea didn't live apart): itemizeTogether as before, whichever deducts more
    // together by default: 26,300 + 3,700 is under 16,100 twice, so neither itemizes, and neither has a zero standard deduction.
    const separate: EngineInput = { ...ITEMIZES, answers: { ...ITEMIZES.answers, p1: { ...ITEMIZES.answers.p1!, livedApartLastSixMonths: false } } };
    const together = new Evaluation(rules, separate);
    expect(lines(together, "p1", ["US.separate", "US.noStandard", "F1040.12e"])).toEqual(["1", "0", "16100"]);
    expect(lines(together, "p2", ["US.separate", "US.noStandard", "F1040.12e"])).toEqual(["1", "0", "16100"]);
    expect(lines(new Evaluation(rules, { ...separate, answers: { p1: { ...separate.answers.p1!, itemizeTogether: "itemize" }, p2: { ...separate.answers.p2!, itemizeTogether: "itemize" } } }), "p2", ["F1040.12e"])).toEqual(["3700"]);
  });

  it("in Virginia, which follows the federal choice: M's Virginia return follows M's federal one, and the app counts both states' returns", () => {
    // Case 1 in Virginia, with $3,200 and $1,700 of Virginia tax withheld (Schedule A line 5a): H itemizes 29,500, M has
    // no federal standard deduction and itemizes 5,400 (tax 3,907, row 34,600-34,650), so M's Virginia return itemizes too
    // (Va. Code 58.1-322.03(1)), 5,400 less the 1,700 of Virginia tax: taxable 40,000 - 3,700 - 930 = 35,370, tax 1,776,
    // owed 76. H: Virginia taxable 70,000 - 26,300 - 1,860 = 41,840, tax 2,148, refund 1,052. With H taking the standard
    // deduction the federal returns pay 642 less (2,951 + 2,623 against 2,309 + 3,907), but the Virginia ones 719 more
    // (refunds of 43 and 214, each with Virginia's 8,750): the app keeps H itemizing.
    const VA = {
      livedInStateAllYear: true, vaOtherStateInterest: "0", va529: "0", vaEstimatedPayments: "0", vaOverpaymentApplied: "0", vaExtensionPayment: "0", vaUseTax: "0",
      vaSubtractions: false, vaCredits: false, vaDependantClaims: false, vaSpouseClaims: false, vaSpouseFamily: false, qualifyingChildOfOther: "no", wantsPublicBenefit: "no",
    };
    const virginia: EngineInput = {
      ...ITEMIZES,
      people: ITEMIZES.people.map((person) => ({ ...person, province: "VA" })),
      answers: { p1: { ...ITEMIZES.answers.p1!, ...VA }, p2: { ...ITEMIZES.answers.p2!, ...VA } },
      slips: ITEMIZES.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 15: "VA", 16: slip.boxes["1"]!, 17: slip.person === "p1" ? "3200" : "1700" } } : slip)),
    };
    const ids = ["US.itemizes", "F1040.12e", "F1040.24", "VA.itemizes", "F760.11", "F760.15", "VA.net"];
    const decided = decide(rules, virginia);
    expect(decided.input.answers.p1!.itemizeTogether).toBeUndefined();
    expect(lines(decided, "p1", ids)).toEqual(["1", "29500", "2309", "1", "0", "41840", "1052"]);
    expect(lines(decided, "p2", ids)).toEqual(["1", "5400", "3907", "1", "0", "35370", "-76"]);
    expect(new Evaluation(rules, virginia).result().people.flatMap((person) => [...person.missing, ...person.estimates, ...person.unhandled])).toEqual([]);
    const standard = new Evaluation(rules, { ...virginia, answers: { ...virginia.answers, p1: { ...virginia.answers.p1!, itemizeTogether: "standard" } } });
    expect(lines(standard, "p1", ids)).toEqual(["0", "24150", "2951", "0", "8750", "59390", "43"]);
    expect(lines(standard, "p2", ids)).toEqual(["0", "16100", "2623", "0", "8750", "30320", "214"]);
    expect(tax(standard, "p1", "p2")).toBeLessThan(tax(decided, "p1", "p2"));
    expect(combinedOutcome(rules, decided)!.sub(combinedOutcome(rules, standard)!).toString()).toBe("77");
  });

  it("H's choice is H's Schedule A after the limit in the 37% bracket, without line 13a (SUG-12509's probe)", () => {
    // H with $700,000 of wages and $25,300 of Schedule A before the limit: after it, 25,300 - 5.4% of 25,300 = 23,933.80,
    // under H's 24,150. H takes the standard deduction, and M keeps 16,100; the total before the limit alone would have
    // zeroed M's.
    const rich: EngineInput = {
      ...ITEMIZES,
      slips: ITEMIZES.slips.map((slip) =>
        slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 1: "700000", 2: "200000", 5: "700000", 6: "10150.00" } } : slip.type === "F1098" ? { ...slip, boxes: { ...slip.boxes, 1: "19000" } } : slip,
      ),
    };
    const evaluation = new Evaluation(rules, rich);
    expect(lines(evaluation, "p1", ["ITEMW.1", "SA.17", "US.hohItemizes", "US.itemizes", "F1040.12e"])).toEqual(["25300", "23933.8", "0", "0", "24150"]);
    expect(lines(evaluation, "p2", ["US.noStandard", "F1040.12e"])).toEqual(["0", "16100"]);
  });
});
