import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import { leftInModule } from "../../src/app/shared/progress.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenCase } from "../support/golden.ts";

// Married spouses share the family HSA limit whatever their filing status (IRC 223(b)(5); Instructions for Form 8889,
// line 1: "regardless of whether you file jointly or separately"), so a married head of household is asked about the
// spouse's HSA on every route to it, and the $1,000 at 55 goes on line 7 (incident SUG-10080, figures SUG-10083). And
// everyone with an HSA is asked about Archer MSA contributions, which lower the limit on Form 8889 line 4 (Chengjun
// Yuan, SUG-10080: a question of its own, as an earlier answer to hsaOtherCases didn't cover them). The rules are 2025's,
// which 2026 shares, so each test runs in both years.

/** SUG-10083's case 1 (Rafe, Florida, head of household through his son, a spouse who is a nonresident alien), for a year. */
function base(year: 2025 | 2026): EngineInput {
  const golden = goldenCase("us-2026/hsa-hoh-nra-spouse-shared") as { input: EngineInput };
  return { ...golden.input, year };
}

/** The case with some of Rafe's answers changed, or taken away (undefined), and other facts given. */
function changed(year: 2025 | 2026, answers: Record<string, string | boolean | undefined>, change: (input: EngineInput) => void = () => {}): EngineInput {
  const input = base(year);
  const own = input.answers.p1!;
  for (const [id, value] of Object.entries(answers)) {
    if (value === undefined) delete own[id];
    else own[id] = value;
  }
  change(input);
  return input;
}

/** The spouse's eligibility, coverage and HSA not answered yet (SUG-7232 Q4's questions). */
const UNANSWERED = { spouseHsaEligible: undefined, spouseHsaCoverage: undefined, spouseHasHsa: undefined, hsaAgreedSplit: undefined };
/** The spouse eligible with no HSA of their own: nothing to split. */
const NO_SPOUSE_HSA = { spouseHsaEligible: "yes", spouseHasHsa: false, hsaAgreedSplit: undefined };

const person = (input: EngineInput) => new Evaluation(rulesFor("us", input.year)!, input).result().people[0]!;
const missing = (input: EngineInput) => person(input).missing.map((each) => each.question);
const lines = (input: EngineInput, ids: string[]) => {
  const evaluation = new Evaluation(rulesFor("us", input.year)!, input);
  return ids.map((id) => evaluation.line("p1", id).value?.toString() ?? null);
};
const line = (input: EngineInput, id: string) => new Evaluation(rulesFor("us", input.year)!, input).line("p1", id);

for (const year of [2025, 2026] as const) {
  const family = year === 2025 ? 8550 : 8750;
  const selfOnly = year === 2025 ? 4300 : 4400;

  describe(`a married head of household's HSA, ${year} (SUG-10084)`, () => {
    it("asks about the spouse's HSA on route (i), a spouse who is a nonresident alien", () => {
      const input = changed(year, UNANSWERED);
      expect(lines(input, ["US.hoh", "US.separate"])).toEqual(["1", "0"]);
      expect(missing(input)).toContain("spouseHsaEligible");
      // The spouse's HSA comes once their eligibility is answered, and an agreed split once both have one. Rafe's own
      // coverage is family, so the spouse's isn't asked.
      expect(missing(input)).not.toContain("spouseHasHsa");
      expect(missing(changed(year, { ...UNANSWERED, spouseHsaEligible: "yes" }))).toEqual(expect.arrayContaining(["spouseHasHsa"]));
      expect(missing(changed(year, { ...UNANSWERED, spouseHsaEligible: "yes" }))).not.toContain("spouseHsaCoverage");
      expect(missing(changed(year, { ...UNANSWERED, spouseHsaEligible: "yes", spouseHasHsa: true }))).not.toContain("hsaAgreedSplit");
      expect(person(changed(year, { ...UNANSWERED, spouseHsaEligible: "yes", spouseHasHsa: true })).questions).toContain("hsaAgreedSplit");
    });

    it("asks about the spouse's HSA on route (ii), living apart from the spouse (IRC 7703(b) doesn't reach 223)", () => {
      const input = changed(year, { ...UNANSWERED, spouseNonresidentAlien: false, livedApartLastSixMonths: true });
      expect(lines(input, ["US.hoh", "US.livingApart", "US.separate"])).toEqual(["1", "1", "0"]);
      expect(missing(input)).toContain("spouseHsaEligible");
      // Both routes at once (iii).
      expect(missing(changed(year, { ...UNANSWERED, livedApartLastSixMonths: true }))).toContain("spouseHsaEligible");
    });

    it("asks about the spouse's HSA on route (iv), abroad with a spouse who is a nonresident alien", () => {
      const input = changed(year, UNANSWERED, (each) => void (each.people[0]!.province = "ABROAD"));
      expect(lines(input, ["US.abroad", "US.considerUnmarried", "US.separate"])).toEqual(["1", "1", "0"]);
      expect(missing(input)).toContain("spouseHsaEligible");
    });

    it("doesn't ask an unmarried head of household, who keeps their own coverage's limit", () => {
      const input = changed(year, { ...UNANSWERED, spouseNonresidentAlien: undefined, livedApartLastSixMonths: undefined }, (each) => {
        each.family.maritalStatus = "single";
        delete each.family.filingStatus;
      });
      expect(lines(input, ["US.hoh", "US.hsaShared", "F8889.6", "F8889.8"])).toEqual(["1", "0", String(family), String(family)]);
      for (const id of ["spouseHsaEligible", "spouseHsaCoverage", "spouseHasHsa"]) expect([...person(input).questions, ...missing(input)]).not.toContain(id);
    });

    it("shares the family limit with a spouse who has an HSA, half each, and refuses contributions over the share", () => {
      expect(lines(changed(year, {}), ["US.hsaShared", "US.hsaFamily", "F8889.3", "F8889.6", "F8889.8", "F8889.13"])).toEqual([
        "1", "1", String(family), String(family / 2), String(family / 2), "4000",
      ]);
      // Self-only, the spouse's family coverage: treated as family coverage, and the same half (route ii, case 5).
      expect(lines(changed(year, { hsaCoverage: "self", spouseHsaCoverage: "family", spouseNonresidentAlien: false, livedApartLastSixMonths: true }), ["US.hsaFamily", "F8889.3", "F8889.6"])).toEqual([
        "1", String(family), String(family / 2),
      ]);
      // No HSA of the spouse's: the whole family limit is this return's (SUG-7266), without an agreement.
      expect(lines(changed(year, NO_SPOUSE_HSA), ["US.hsaSpousesEligible", "US.hsaShared", "F8889.6"])).toEqual(["1", "0", String(family)]);
      expect(missing(changed(year, NO_SPOUSE_HSA))).not.toContain("hsaAgreedSplit");
      const over = changed(year, { hsaContributions: String(family) });
      expect(line(over, "F8889.13").status).toBe("missing");
      expect(person(over).unhandled.join(" ")).toMatch(/are an excess contribution \(Form 5329\)/);
    });

    it("refuses sharing with a spouse covered for only part of the year, as filing separately does", () => {
      const input = changed(year, { spouseHsaEligible: "part" });
      expect(line(input, "F8889.8").status).toBe("missing");
      expect(person(input).unhandled.join(" ")).toMatch(new RegExp(`covered for only part of ${year}`));
    });

    it("puts the $1,000 at 55 on line 7 when married with family coverage, and on line 3 otherwise: once", () => {
      const at57 = (answers: Record<string, string | boolean | undefined>, change?: (input: EngineInput) => void) =>
        changed(year, { hsaContributions: "1000", ...answers }, (input) => {
          input.people[0]!.birthDate = "1969-01-20";
          change?.(input);
        });
      const ids = ["F8889.3", "F8889.6", "F8889.7", "F8889.8"];
      // Sharing: line 3 is the family limit without it, line 6 half of it, and line 7 the $1,000, not divided.
      expect(lines(at57({}), ids)).toEqual([String(family), String(family / 2), "1000", String(family / 2 + 1000)]);
      // Married, family coverage, nothing split: line 7 all the same.
      expect(lines(at57(NO_SPOUSE_HSA), ids)).toEqual([
        String(family), String(family), "1000", String(family + 1000),
      ]);
      // Married with self-only coverage, the spouse not eligible, nothing shared: line 3.
      expect(lines(at57({ hsaCoverage: "self", spouseHsaEligible: "no", spouseHasHsa: undefined, hsaAgreedSplit: undefined }), ids)).toEqual([
        String(selfOnly + 1000), String(selfOnly + 1000), "0", String(selfOnly + 1000),
      ]);
      // Unmarried with family coverage: line 3.
      const single = at57({ ...UNANSWERED, spouseNonresidentAlien: undefined, livedApartLastSixMonths: undefined }, (input) => {
        input.family.maritalStatus = "single";
        delete input.family.filingStatus;
      });
      expect(lines(single, ids)).toEqual([String(family + 1000), String(family + 1000), "0", String(family + 1000)]);
    });
  });

  describe(`a married head of household's HSA with the spouse's return here too, ${year} (SUG-10080 F4)`, () => {
    /** Rhea, head of household living apart from Otto (IRC 7703(b), route ii), who files separately; each with an HSA. */
    const apart = (p1: Record<string, string | boolean> = {}, p2: Record<string, string | boolean> = {}) => {
      const input = { ...(goldenCase("us-2026/separate-spouse-hoh-apart-standard") as { input: EngineInput }).input, year };
      const hsa = { hasHsa: true, hsaContributions: "2000", hsaCoverage: "family", hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no", hsaAgreedSplit: false };
      input.answers = { p1: { ...input.answers.p1!, ...hsa, ...p1 }, p2: { ...input.answers.p2!, ...hsa, ...p2 } };
      return input;
    };
    const both = (input: EngineInput, ids: string[]) => {
      const evaluation = new Evaluation(rulesFor("us", input.year)!, input);
      return ["p1", "p2"].map((id) => ids.map((line) => evaluation.line(id, line).value?.toString() ?? null));
    };

    it("shares the family limit, half each, as married people filing separately do", () => {
      const input = apart();
      expect(both(input, ["US.hoh", "US.separate"])).toEqual([["1", "0"], ["0", "1"]]);
      expect(both(input, ["US.hsaSpousesEligible", "US.hsaShared", "F8889.3", "F8889.6", "F8889.8", "F8889.13"])).toEqual([
        ["1", "1", String(family), String(family / 2), String(family / 2), "2000"],
        ["1", "1", String(family), String(family / 2), String(family / 2), "2000"],
      ]);
      // An agreed split on both returns holds the same way.
      const agreed = apart({ hsaAgreedSplit: true, hsaFamilyShare: "6000" }, { hsaAgreedSplit: true, hsaFamilyShare: String(family - 6000) });
      expect(both(agreed, ["F8889.6"])).toEqual([["6000"], [String(family - 6000)]]);
    });
  });

  describe(`Archer MSA contributions, ${year} (Form 8889, line 4)`, () => {
    const rules = rulesFor("us", year)!;
    /** Rafe unmarried (head of household through his son), with self-only coverage and $2,000 put into his HSA. */
    const single = (answers: Record<string, string | boolean | undefined>, box12W?: string) =>
      changed(year, { ...UNANSWERED, spouseNonresidentAlien: undefined, livedApartLastSixMonths: undefined, hsaCoverage: "self", hsaContributions: "2000", ...answers }, (input) => {
        input.family.maritalStatus = "single";
        delete input.family.filingStatus;
        if (box12W !== undefined) input.slips[0]!.boxes["12W"] = box12W;
      });
    const left = (input: EngineInput) => leftInModule(rules, "deductions", input.answers.p1!, [], person(input).questions).map((each) => each.question);

    it("is a question of its own, with no default: a return saved before it lists it as left on Deductions", () => {
      const question = rules.questions.get("hsaArcherMsa")!;
      expect(question).toMatchObject({ module: "deductions", parent: "hasHsa", type: "choice", options: ["no", "yes"] });
      expect(question.default).toBeUndefined();
      expect(question.ask).toBe(`Contributions to an Archer MSA for ${year}`);
      expect(question.optionLabels).toEqual({ no: "None", yes: "Yes" });
      expect(question.help).toContain("Form 8889, line 4");
      // hsaOtherCases is as it was: its default "no" doesn't answer the Archer MSA question.
      expect(rules.questions.get("hsaOtherCases")!.default).toBe("no");
      expect(rules.questions.get("hsaOtherCases")!.help).not.toMatch(/Archer/);
      const saved = single({ hsaArcherMsa: undefined, hsaOtherCases: "no" });
      expect(left(saved)).toEqual(["hsaArcherMsa"]);
      expect(missing(saved)).toContain("hsaArcherMsa");
      expect(line(saved, "F8889.13").status).toBe("missing");
      expect(line(saved, "S1.13").status).toBe("missing");
      // Finish says so, with the way to the question on Deductions.
      const blockers = printBlockers({ rules, issues: [], answers: saved.answers, slips: [] }, person(saved));
      expect(blockers).toContainEqual(expect.objectContaining({ text: `Needed: Contributions to an Archer MSA for ${year}.`, question: "hsaArcherMsa" }));
    });

    it("is asked of everyone with an HSA, someone whose only HSA money is their employer's (W-2 box 12, code W) too, and of no one else", () => {
      expect(person(single({ hsaArcherMsa: undefined })).questions).toContain("hsaArcherMsa");
      const employerOnly = single({ hasHsa: undefined, hsaContributions: undefined, hsaArcherMsa: undefined }, "1500");
      expect(person(employerOnly).questions).not.toContain("hasHsa");
      expect(person(employerOnly).questions).toContain("hsaArcherMsa");
      expect(missing(employerOnly)).toContain("hsaArcherMsa");
      const none = single({ hasHsa: false, hsaContributions: undefined, hsaCoverage: undefined, hsaAllYear: undefined, hsaArcherMsa: undefined });
      expect([...person(none).questions, ...missing(none)]).not.toContain("hsaArcherMsa");
      expect(line(none, "F8889.13").value?.toString()).toBe("0");
    });

    it("completes the step with an explicit no, and refuses a yes with a message that names the Archer MSA", () => {
      const no = single({ hsaArcherMsa: "no" });
      expect(left(no)).toEqual([]);
      expect(lines(no, ["F8889.13", "S1.13"])).toEqual(["2000", "2000"]);
      expect(person(no).unhandled).toEqual([]);
      const yes = single({ hsaArcherMsa: "yes" });
      expect(left(yes)).toEqual([]);
      expect(line(yes, "F8889.13").status).toBe("missing");
      expect(person(yes).unhandled).toEqual([
        `Contributions to an Archer MSA for ${year}, yours, your employer's and, if you or your spouse had family coverage, those to your spouse's Archer MSA, lower your HSA limit (Form 8889, line 4), which this app doesn't work out; nor does it prepare Form 8853, where yours and your employer's are reported`,
      ]);
      // With the other HSA cases too, both are said.
      const both = person(single({ hsaArcherMsa: "yes", hsaOtherCases: "yes" })).unhandled.join(" ");
      expect(both).toMatch(/Archer MSA/);
      expect(both).toMatch(/Employer Contribution Worksheet/);
    });
  });
}
