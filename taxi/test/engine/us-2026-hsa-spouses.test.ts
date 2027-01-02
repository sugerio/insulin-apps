import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Spouses sharing the family HSA limit for 2026 (SUG-7236; the figures of SUG-9332, §6, the rulings of SUG-7232 Q4 and
// Chengjun Yuan's decision on SUG-7266). Both eligible, either with family coverage: both count as having family
// coverage, whether or not each has an HSA or put money in. The split of line 6 needs an HSA on each side; with only one,
// line 6 is line 5, the whole $8,750, and nobody is asked about an agreement. The rules are 2025's, which 2026 inherits.
// The golden cases (us-2026/hsa-joint-spouse-*, hsa-separate-alone-*) hold the complete returns; these are the
// questions, the refusals and the variants.

const rules = rulesFor("us", 2026)!;

/** A golden case's input, with answers changed or taken away (undefined) for each person, and its other facts changed. */
function changed(
  name: string,
  answers: Record<string, Record<string, string | boolean | undefined>>,
  change: (input: EngineInput) => void = () => {},
): EngineInput {
  const input = goldenInput(`us-2026/${name}`);
  for (const [person, given] of Object.entries(answers)) {
    const own = input.answers[person]!;
    for (const [id, value] of Object.entries(given)) {
      if (value === undefined) delete own[id];
      else own[id] = value;
    }
  }
  change(input);
  return input;
}

/** A person's W-2s without box 12, code W: nothing from the employer, so no HSA unless they say so. */
const withoutBox12W = (person: string) => (input: EngineInput) => {
  input.slips = input.slips.map((slip) =>
    slip.person === person ? { ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "12W")) } : slip,
  );
};

const lines = (input: EngineInput, person: string, ids: string[]) => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line(person, id).value?.toString() ?? null);
};
const result = (input: EngineInput, person: string) => new Evaluation(rules, input).result().people.find((each) => each.personId === person)!;
const missing = (input: EngineInput, person = "p1") => result(input, person).missing.map((each) => each.question);
const asked = (input: EngineInput, person: string) => [...result(input, person).questions, ...missing(input, person)];
const notes = (input: EngineInput, person = "p1") => result(input, person).unhandled.join(" ");

const AGREEMENT = ["hsaAgreedSplit", "hsaFamilyShare"];
const HSA_QUESTIONS = /^(hasHsa|hsa[A-Z]|hdhp|spouseHs|spouseHas)/;
const PART_YEAR = "Sharing the family HSA limit with a spouse covered for only part of 2026 is figured month by month, which this app doesn't work out";
const CHANGED = "Sharing the family HSA limit with a spouse whose coverage changed between self-only and family during 2026 is figured month by month, which this app doesn't work out";
const EXCESS = /HSA contributions over the limit, your employer's and your payroll's \(W-2 box 12, code W\) included, are an excess contribution \(Form 5329\)/;

// Case 12 (SUG-8677): Ari, 57, family coverage, $3,500 and $1,500 from his employer; Bea, 53, self-only, $3,000 and $500.
const CASE_12 = "hsa-joint-family-and-self-only";
const CASE_13 = "hsa-separate-family-and-self-only";
// H7: Xena, self-only, $5,000 and $1,200; Yuri, no HSA, eligible all year with family coverage. H8: Zoe alone, her spouse
// eligible with family coverage and no HSA. H9: the same, the spouse with an HSA.
const H7 = "hsa-joint-spouse-eligible-no-hsa";
const H8 = "hsa-separate-alone-spouse-family-no-hsa";
const H9 = "hsa-separate-alone-spouse-family-has-hsa";
// K: Ken, family coverage, $6,500 and $1,000; Lia, 58, self-only, $1,000; the whole $8,750 agreed as Ken's.
const K = "hsa-joint-spouse-55-family-through-other";

describe("an eligible spouse with no HSA: the whole family limit, no agreement asked (SUG-9332 T9)", () => {
  it("both returns here: Xena's line 6 is the whole $8,750, and only Yuri's eligibility and coverage are asked of him (T9a)", () => {
    const input = goldenInput(`us-2026/${H7}`);
    expect(lines(input, "p1", ["US.hsaSpousesEligible", "US.hsaShared", "F8889.6", "F8889.8", "F8889.13"])).toEqual(["1", "0", "8750", "8750", "5000"]);
    expect(notes(input, "p1")).toBe("");
    for (const person of ["p1", "p2"]) for (const id of AGREEMENT) expect(asked(input, person), `${person} ${id}`).not.toContain(id);
    // Yuri has no HSA: he is asked by themselves what decides Xena's limit, not the questions of an HSA's card.
    expect(asked(input, "p2").filter((id) => HSA_QUESTIONS.test(id))).toEqual(["hasHsa", "hdhpAllYear", "hdhpCoverage"]);
    expect(missing(changed(H7, { p2: { hdhpAllYear: undefined, hdhpCoverage: undefined } }), "p2")).toContain("hdhpAllYear");
    // Eligible in no month, his coverage isn't asked, and Xena keeps her self-only $4,400.
    const never = changed(H7, { p2: { hdhpAllYear: "none", hdhpCoverage: undefined } });
    expect(missing(never, "p2")).not.toContain("hdhpCoverage");
    expect(lines(never, "p1", ["US.hsaSpousesEligible", "F8889.3", "F8889.8"])).toEqual(["0", "4400", "4400"]);
  });

  it("only one return here: line 6 is the whole $8,750, asked in order the spouse's eligibility, coverage and HSA (T9b)", () => {
    const input = goldenInput(`us-2026/${H8}`);
    expect(lines(input, "p1", ["F8889.3", "F8889.6", "F8889.8", "F8889.13"])).toEqual(["8750", "8750", "8750", "6500"]);
    for (const id of AGREEMENT) expect(asked(input, "p1")).not.toContain(id);
    const none = { spouseHsaEligible: undefined, spouseHsaCoverage: undefined, spouseHasHsa: undefined };
    expect(missing(changed(H8, { p1: none })).filter((id) => id.startsWith("spouseH"))).toEqual(["spouseHsaEligible"]);
    expect(missing(changed(H8, { p1: { ...none, spouseHsaEligible: "yes" } })).filter((id) => id.startsWith("spouseH"))).toEqual(["spouseHsaCoverage"]);
    expect(missing(changed(H8, { p1: { ...none, spouseHsaEligible: "yes", spouseHsaCoverage: "family" } })).filter((id) => id.startsWith("spouseH"))).toEqual(["spouseHasHsa"]);
    // The Deductions page lists them in that order, the agreement after them (PR #65's F12).
    const order = [...rules.questions.keys()];
    const at = (id: string) => order.indexOf(id);
    expect([at("spouseHsaEligible"), at("spouseHsaCoverage"), at("spouseHasHsa"), at("hsaAgreedSplit")]).toEqual(
      [at("spouseHsaEligible"), at("spouseHsaCoverage"), at("spouseHasHsa"), at("hsaAgreedSplit")].sort((a, b) => a - b),
    );
    expect(at("hsaAgreedSplit")).toBeGreaterThan(at("spouseHasHsa"));
    // The spouse not eligible: nothing more is asked about them, and Zoe keeps her self-only limit.
    const no = changed(H8, { p1: { ...none, spouseHsaEligible: "no" } });
    expect(missing(no).filter((id) => id.startsWith("spouseH"))).toEqual([]);
    expect(lines(no, "p1", ["F8889.3", "F8889.8"])).toEqual(["4400", "4400"]);
    // The old questions are read by nothing, and saving the new ones removes their answers (Question.replaces).
    expect(rules.questions.get("spouseHasHsa")!.replaces).toEqual(["spouseHsaFamily"]);
    expect(rules.questions.get("spouseHsaEligible")!.replaces).toEqual(["spouseHsaAllYear"]);
    const saved = changed(H8, { p1: { ...none, spouseHsaFamily: true, spouseHsaAllYear: "yes" } });
    expect(missing(saved)).toContain("spouseHsaEligible");
    expect(result(saved, "p1").questions).not.toContain("spouseHsaFamily");
    expect(notes(saved)).not.toMatch(/isn't used/);
  });

  it("reads no agreement answered before, when only one of the spouses has an HSA (T9c)", () => {
    const joint = changed(H7, { p1: { hsaAgreedSplit: true, hsaFamilyShare: "2000" }, p2: { hsaAgreedSplit: true, hsaFamilyShare: "6750" } });
    expect(lines(joint, "p1", ["F8889.6", "F8889.8", "F8889.13"])).toEqual(["8750", "8750", "5000"]);
    expect(notes(joint, "p1")).toBe("");
    const alone = changed(H8, { p1: { hsaAgreedSplit: true, hsaFamilyShare: "2000" } });
    expect(lines(alone, "p1", ["F8889.6", "F8889.13"])).toEqual(["8750", "6500"]);
    expect(notes(alone)).toBe("");
  });
});

describe("a spouse who isn't eligible, or has no HSA (SUG-9332 T10)", () => {
  it("a spouse who can be claimed shares nothing: Ari keeps the family limit and his own $1,000 (T10a)", () => {
    const input = changed(CASE_13, { p2: { canBeClaimed: true } });
    expect(lines(input, "p1", ["US.hsaSpousesEligible", "F8889.3", "F8889.6", "F8889.7", "F8889.8", "F8889.13", "S1.13", "F1040.11a"])).toEqual([
      "0", "8750", "8750", "1000", "9750", "3500", "3500", "86500",
    ]);
    expect(lines(input, "p2", ["F8889.8", "F8889.13"])).toEqual(["0", null]);
    expect(notes(input, "p2")).toMatch(/can be claimed as a dependent can't deduct HSA contributions/);
  });

  it("a spouse with no HSA leaves Ari's family limit whole, and isn't asked about their coverage (T10b, T10c)", () => {
    const noHsa = (p2: Record<string, string | boolean | undefined> = {}) =>
      changed(CASE_12, { p2: { hasHsa: false, hsaContributions: undefined, hsaDistributed: undefined, hsaOtherCases: undefined, hsaArcherMsa: undefined, hsaNonMedical: undefined, ...p2 } }, withoutBox12W("p2"));
    const input = noHsa({ hsaCoverage: "self", hsaAllYear: "yes" });
    expect(lines(input, "p1", ["F8889.3", "F8889.6", "F8889.7", "F8889.8", "F8889.13"])).toEqual(["8750", "8750", "1000", "9750", "3500"]);
    expect(lines(input, "p1", ["S1.13", "F1040.11a", "F1040.15", "F1040.16", "F1040.33", "F1040.37"])).toEqual(["3500", "146500", "114300", "14570", "14000", "570"]);
    for (const id of ["hsaCoverage", "hsaAllYear", "hdhpAllYear", "hdhpCoverage", ...AGREEMENT]) expect(asked(input, "p2"), id).not.toContain(id);
    expect(missing(input, "p2")).toEqual([]);
    // Whatever Bea's eligibility, under SUG-7266's reading (T10c): her months aren't read, so a part of the year isn't
    // refused here, where T11 refuses it with only one return here (T11b, a scope point for Taxi Lead on SUG-7236).
    expect(lines(noHsa({ hsaCoverage: "self", hsaAllYear: "none" }), "p1", ["F8889.8"])).toEqual(["9750"]);
    expect(lines(noHsa({ hsaCoverage: undefined, hsaAllYear: undefined }), "p1", ["F8889.8"])).toEqual(["9750"]);
    expect(lines(noHsa({ hdhpAllYear: "no" }), "p1", ["F8889.8"])).toEqual(["9750"]);
  });

  it("a spouse never eligible, with an HSA, shares nothing, and their own money is an excess contribution (T10d)", () => {
    const input = changed(CASE_12, { p2: { hsaAllYear: "none" } });
    expect(lines(input, "p1", ["US.hsaSpousesEligible", "F8889.8", "F8889.13"])).toEqual(["0", "9750", "3500"]);
    expect(lines(input, "p2", ["F8889.3", "F8889.8", "F8889.13"])).toEqual(["0", "0", null]);
    expect(notes(input, "p2")).toMatch(EXCESS);
  });
});

describe("a spouse eligible for only part of 2026 (SUG-9332 T11, T11b)", () => {
  it("only one return here: refused once either has family coverage, whatever the spouse's HSA (T11)", () => {
    for (const spouseHasHsa of [true, false]) {
      const input = changed(H9, { p1: { hsaCoverage: "family", spouseHsaEligible: "part", spouseHsaCoverage: undefined, spouseHasHsa } });
      expect(lines(input, "p1", ["F8889.3", "F8889.8"]), String(spouseHasHsa)).toEqual(["8750", null]);
      expect(result(input, "p1").unhandled, String(spouseHasHsa)).toEqual([PART_YEAR]);
      expect(missing(input)).not.toContain("spouseHsaCoverage");
    }
    // Both self-only, nothing is shared: the spouse's months change nothing.
    const selfOnly = changed(H9, { p1: { spouseHsaEligible: "part", spouseHsaCoverage: "self", spouseHasHsa: undefined } });
    expect(lines(selfOnly, "p1", ["F8889.3", "F8889.8", "F8889.13"])).toEqual(["4400", "4400", "3000"]);
  });

  it("both returns here: refused the same way, a spouse without an HSA whose coverage is family included (T11b)", () => {
    const input = changed(H7, { p2: { hdhpAllYear: "no" } });
    expect(lines(input, "p1", ["F8889.3", "F8889.8"])).toEqual(["8750", null]);
    expect(result(input, "p1").unhandled).toEqual([PART_YEAR]);
    const withHsa = changed(CASE_12, { p2: { hsaAllYear: "no" } });
    expect(lines(withHsa, "p1", ["F8889.8"])).toEqual([null]);
    expect(notes(withHsa, "p1")).toContain(PART_YEAR);
  });
});

describe("a spouse's coverage that changed between self-only and family during 2026 (line 3, rule 4)", () => {
  // Someone with self-only coverage counts as having family coverage for the months the spouse's covered more people:
  // figured month by month, which a whole year's self-only limit would overstate ($4,400 against $4,387.50 for six
  // months of family coverage shared half each). Refused, as Taxi refuses a person's own change of coverage.
  it("only one return here: refused once the spouse's coverage is said to have changed", () => {
    const input = changed(H9, { p1: { spouseHsaCoverage: "changed", spouseHasHsa: undefined } });
    expect(lines(input, "p1", ["F8889.8", "F8889.13"])).toEqual([null, null]);
    expect(result(input, "p1").unhandled).toEqual([CHANGED]);
    expect(rules.questions.get("spouseHsaCoverage")!.options).toEqual(["self", "family", "changed"]);
  });

  it("both returns here: refused on the return whose limit it changes, with or without the spouse's HSA", () => {
    // Uma (H5) with nothing put in and Theo self-only: her return has no Part I, so his says so.
    const withHsa = changed("hsa-joint-spouse-no-contributions", { p1: { hsaCoverage: "self" }, p2: { hsaCoverage: "changed" } });
    expect(lines(withHsa, "p1", ["F8889.8"])).toEqual([null]);
    expect(result(withHsa, "p1").unhandled).toEqual([CHANGED]);
    const withoutHsa = changed(H7, { p2: { hdhpCoverage: "changed" } });
    expect(lines(withoutHsa, "p1", ["F8889.8"])).toEqual([null]);
    expect(result(withoutHsa, "p1").unhandled).toEqual([CHANGED]);
    expect(rules.questions.get("hdhpCoverage")!.options).toEqual(["self", "family", "changed"]);
    // With family coverage of one's own all year, the spouse's change doesn't matter: both count as family all year.
    const ownFamily = changed(CASE_12, { p2: { hsaCoverage: "changed" } });
    expect(lines(ownFamily, "p1", ["F8889.6", "F8889.8"])).toEqual(["4375", "5375"]);
    expect(notes(ownFamily, "p1")).not.toContain(CHANGED);
  });
});

describe("the $1,000 at 55 and the limit after the split (SUG-9332 T12, T13, K2, K3)", () => {
  it("married, both self-only: the $1,000 on Ari's line 3, nothing shared (T12)", () => {
    const input = changed(CASE_12, { p1: { hsaCoverage: "self" } });
    expect(lines(input, "p1", ["US.hsaSpousesEligible", "F8889.3", "F8889.7", "F8889.8", "F8889.13"])).toEqual(["0", "5400", "0", "5400", "3500"]);
    expect(lines(input, "p2", ["F8889.3", "F8889.8", "F8889.13"])).toEqual(["4400", "4400", "3000"]);
    expect(lines(input, "p1", ["S1.13", "F1040.11a", "F1040.15", "F1040.16", "F1040.34"])).toEqual(["6500", "143500", "111300", "13910", "90"]);
  });

  it("refuses only what is over the half and Ari's own $1,000 (T13a, T13b)", () => {
    const at = changed(CASE_12, { p1: { hsaContributions: "3875" } });
    expect(lines(at, "p1", ["F8889.6", "F8889.7", "F8889.8", "F8889.13"])).toEqual(["4375", "1000", "5375", "3875"]);
    expect(lines(at, "p1", ["S1.13", "F1040.11a", "F1040.15", "F1040.16", "F1040.33", "F1040.34"])).toEqual(["6875", "143125", "110925", "13827.5", "14000", "172.5"]);
    for (const over of ["3876", "3875.01"]) {
      const input = changed(CASE_12, { p1: { hsaContributions: over } });
      expect(lines(input, "p1", ["F8889.8", "F8889.13", "S1.13", "F1040.11a"]), over).toEqual(["5375", null, null, null]);
      expect(notes(input, "p1"), over).toMatch(EXCESS);
      expect(lines(input, "p2", ["F8889.8", "F8889.13"]), over).toEqual(["4375", "3000"]);
    }
  });

  it("Lia, 58, with the default split: half each, and her own $1,000 on line 7 (K2)", () => {
    const input = changed(K, {
      p1: { hsaContributions: "3000", hsaAgreedSplit: false, hsaFamilyShare: undefined },
      p2: { hsaContributions: "5000", hsaAgreedSplit: false, hsaFamilyShare: undefined },
    });
    expect(lines(input, "p1", ["F8889.6", "F8889.7", "F8889.8", "F8889.13"])).toEqual(["4375", "0", "4375", "3000"]);
    expect(lines(input, "p2", ["F8889.3", "F8889.6", "F8889.7", "F8889.8", "F8889.13"])).toEqual(["8750", "4375", "1000", "5375", "5000"]);
    expect(lines(input, "p1", ["S1.13", "F1040.11a", "F1040.15", "F1040.16", "F1040.34"])).toEqual(["8000", "132000", "99800", "11483", "2017"]);
    const over = changed(K, {
      p1: { hsaContributions: "3000", hsaAgreedSplit: false, hsaFamilyShare: undefined },
      p2: { hsaContributions: "5376", hsaAgreedSplit: false, hsaFamilyShare: undefined },
    });
    expect(lines(over, "p2", ["F8889.13"])).toEqual([null]);
    expect(notes(over, "p2")).toMatch(EXCESS);
  });

  it("Lia with Ken's family coverage and no HSA of his: the whole $8,750 on line 6 and her $1,000 on line 7 (K3)", () => {
    const input = changed(
      K,
      {
        p1: { hasHsa: false, hsaContributions: undefined, hsaCoverage: undefined, hsaAllYear: undefined, hsaDistributed: undefined, hsaOtherCases: undefined, hsaArcherMsa: undefined, hsaAgreedSplit: undefined, hsaFamilyShare: undefined, hdhpAllYear: "yes", hdhpCoverage: "family" },
        p2: { hsaContributions: "8000", hsaAgreedSplit: undefined, hsaFamilyShare: undefined },
      },
      withoutBox12W("p1"),
    );
    expect(lines(input, "p2", ["US.hsaFamily", "F8889.3", "F8889.6", "F8889.7", "F8889.8", "F8889.13"])).toEqual(["1", "8750", "8750", "1000", "9750", "8000"]);
    expect(lines(input, "p1", ["S1.13", "F1040.11a", "F1040.16", "F1040.34"])).toEqual(["8000", "132000", "11483", "2017"]);
    expect(asked(input, "p1").filter((id) => HSA_QUESTIONS.test(id))).toEqual(["hasHsa", "hdhpAllYear", "hdhpCoverage"]);
    for (const person of ["p1", "p2"]) for (const id of AGREEMENT) expect(asked(input, person), `${person} ${id}`).not.toContain(id);
    expect(missing(input, "p1")).toEqual([]);
    expect(missing(input, "p2")).toEqual([]);
  });

  it("H5: Theo's limit is half the family limit, though Uma put nothing in; a dollar over is refused", () => {
    const at = changed("hsa-joint-spouse-no-contributions", { p1: { hsaContributions: "3375" } });
    expect(lines(at, "p1", ["F8889.8", "F8889.13"])).toEqual(["4375", "3375"]);
    const over = changed("hsa-joint-spouse-no-contributions", { p1: { hsaContributions: "3376" } });
    expect(lines(over, "p1", ["F8889.13"])).toEqual([null]);
    expect(notes(over, "p1")).toMatch(EXCESS);
    // Uma's eligibility decides Theo's split: asked, with nothing put in (her coverage changes no number).
    expect(missing(changed("hsa-joint-spouse-no-contributions", { p2: { hsaAllYear: undefined } }), "p2")).toContain("hsaAllYear");
  });
});

describe("a spouse's agreed share over the whole limit (PR #65's F9)", () => {
  it("refuses both returns, the other spouse's naming the share rather than an excess contribution", () => {
    const input = changed(CASE_12, { p1: { hsaAgreedSplit: true, hsaFamilyShare: "9000" } });
    expect(lines(input, "p1", ["F8889.6"])).toEqual([null]);
    expect(notes(input, "p1")).toMatch(/Your share of the family HSA limit can't be more than the whole limit/);
    expect(lines(input, "p2", ["F8889.6", "F8889.13"])).toEqual([null, null]);
    expect(result(input, "p2").unhandled).toEqual([
      "Your spouse's share of the family HSA limit is more than the whole limit, which leaves you none: check it on your spouse's Deductions",
    ]);
    // A share within the limit leaves the spouse the rest, as before.
    expect(lines(changed(CASE_12, { p1: { hsaAgreedSplit: true, hsaFamilyShare: "6000" } }), "p2", ["F8889.6"])).toEqual(["2750"]);
  });
});
