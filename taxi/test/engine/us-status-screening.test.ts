import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The filing status and dependency conditions the US return neither asked nor refused (SUG-8978, from the audit's gaps,
// SUG-8913): a spouse's boxes on line 12d on a separate return (f1040-G13), a multiple support agreement (kids-G8) and
// a married child as the earned income credit's qualifying child (kids-G13). The golden cases (us-2026:
// separate-spouse-boxes-refused.json, multiple-support-refused.json, eic-married-sibling-not-dependent.json) give the
// lines. This checks the owner's conditions on each question (SUG-4212): it is asked only where its answer changes the
// return, and an answer to it where it isn't asked changes no line or message. The rules are 2025's, which 2026 extends:
// the tests are on 2026, and the words on both years.

const rules2026 = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) =>
  structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, answers: Record<string, string | boolean>, personId = "p1"): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withDependant = (input: EngineInput, answers: Record<string, string | boolean>, index = 0): EngineInput => {
  const changed = structuredClone(input);
  const dependant = changed.family.dependants![index]!;
  dependant.answers = { ...dependant.answers, ...answers };
  return changed;
};
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules2026, input).result().people.find((each) => each.personId === personId)!;
const asked = (input: EngineInput, personId = "p1") => person(input, personId).questions;
const askedOfDependant = (input: EngineInput, index = 0) => new Evaluation(rules2026, input).result().dependants[index]!.questions;
/** Each of the rules' lines for one person (not those for each dependant), worked out or null, and what it refuses. */
const shown = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules2026, input);
  const own = [...rules2026.lines.values()].filter((line) => (line.each ?? "person") === "person").map((line) => line.id);
  const result = evaluation.result().people.find((each) => each.personId === personId)!;
  return {
    lines: Object.fromEntries(own.map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null])),
    unhandled: result.unhandled,
    missing: result.missing,
  };
};
/** The return of the person preparing it, printed: each form, with what it has at each place. */
const printed = (input: EngineInput) => {
  const evaluation = new Evaluation(rules2026, input);
  const self = input.people.find((each) => each.role === "self")!.id;
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  return fillForms(rules2026, evaluation, self, personalFacts(evaluation.input, self, { joint }))
    .map(({ form, amounts, marks, left, slipsLeft }) => ({ form: form.id, amounts, marks, left, slipsLeft }));
};
const value = (input: EngineInput, id: string, owner = "p1") => new Evaluation(rules2026, input).line(owner, id).value?.toString() ?? null;

const SEPARATE_SPOUSE =
  "Filing separately, your spouse's boxes on Form 1040, line 12d (born before January 2, 1962, or blind) count when your spouse had no income, isn't filing a return and can't be claimed as a dependent, which this app doesn't work out yet";
const SUPPORTED_HELP =
  "If no one paid over half of their support and you would claim them under a multiple support agreement (Form 2120), answer No: Taxi asks about the agreement where it can apply.";
const MULTIPLE_SUPPORT =
  "A dependant claimed under a multiple support agreement goes on Form 1040 with Form 2120 attached, which this app doesn't work out yet: see their card on Personal info";

describe("a spouse's boxes on line 12d on a separate return (f1040-G13)", () => {
  it("asks someone filing separately whose spouse isn't in the year, and refuses a yes in the year's words", () => {
    const refused = golden("separate-spouse-boxes-refused");
    expect(asked(refused)).toContain("separateSpouseBoxes");
    expect(person(refused).unhandled).toEqual([SEPARATE_SPOUSE]);
    expect(value(refused, "F1040.24")).toBeNull();
    // No: today's return, worked by hand (line 12e $16,100; tax $3,823 on $33,900, Tax Table $33,900-$33,950).
    const no = withAnswers(refused, { separateSpouseBoxes: false });
    expect(person(no).unhandled).toEqual([]);
    expect(["F1040.12e", "F1040.15", "F1040.16", "F1040.24", "F1040.34"].map((id) => value(no, id))).toEqual(["16100", "33900", "3823", "3823", "177"]);
    // Each year's birth date: January 2, 1961 for 2025 and January 2, 1962 for 2026.
    expect(rules2025.questions.get("separateSpouseBoxes")!.ask).toContain("born before January 2, 1961, or was blind at the end of 2025");
    expect(rules2026.questions.get("separateSpouseBoxes")!.ask).toContain("born before January 2, 1962, or was blind at the end of 2026");
    const year2025 = { ...refused, year: 2025 };
    expect(new Evaluation(rules2025, year2025).result().people[0]!.unhandled).toEqual([SEPARATE_SPOUSE.replace("1962", "1961")]);
  });

  it("isn't asked when the return itemizes more than the standard deduction could be with both boxes, where a yes changes nothing", () => {
    const itemizing = (gifts: string) =>
      withAnswers(golden("separate-spouse-boxes-refused"), {
        hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0",
        itemCashGifts: gifts, itemNoncashGifts: "0", cashGiftsNot12f: "no", separateSpouseBoxes: false,
      });
    // The most the boxes could give, filing separately for 2026: $16,100 + 2 × $1,650, with line 12f's $1,000 of the
    // gifts when not itemizing, $20,400. Schedule A takes the gifts over 0.5% of AGI ($250).
    const over = itemizing("20651");
    const atMost = itemizing("20650");
    expect([over, atMost].map((input) => value(input, "SA.17"))).toEqual(["20401", "20400"]);
    expect(asked(over)).not.toContain("separateSpouseBoxes");
    expect(shown(withAnswers(over, { separateSpouseBoxes: true }))).toEqual(shown(over));
    expect(asked(atMost)).toContain("separateSpouseBoxes");
    expect(person(withAnswers(atMost, { separateSpouseBoxes: true })).unhandled).toEqual([SEPARATE_SPOUSE]);
    // 2025 has no line 12f: $15,750 + 2 × $1,600 is $18,950.
    const ask2025 = (input: EngineInput) => new Evaluation(rules2025, { ...input, year: 2025 }).result().people[0]!.questions;
    expect([itemizing("18951"), itemizing("18950")].map((input) => ask2025(input).includes("separateSpouseBoxes"))).toEqual([false, true]);
  });

  it("isn't asked with the spouse's own return here, on a joint return, a single return, as head of household, or when the spouse itemizes, and a yes left there changes nothing", () => {
    const yes = { separateSpouseBoxes: true };
    // Both spouses' separate returns prepared here: the spouse files one.
    const together = golden("married-filing-separately");
    // A married head of household, filing as one with a child at home (US.separate is 0).
    const marriedHoh = golden("hoh-married-lived-apart");
    const joint = golden("joint-seniors");
    const single = golden("eic-one-child-phase-in");
    // Filing separately without the spouse here, but the spouse itemizes on their own separate return: they file one.
    const spouseItemizes = withAnswers(golden("separate-spouse-boxes-refused"), { spouseItemizes: true, separateSpouseBoxes: false });
    for (const [name, input] of Object.entries({ together, marriedHoh, joint, single, spouseItemizes })) {
      for (const personId of input.people.map((each) => each.id)) {
        expect(asked(input, personId), `${name} ${personId}`).not.toContain("separateSpouseBoxes");
        expect(shown(withAnswers(input, yes, personId), personId), `${name} ${personId}`).toEqual(shown(input, personId));
      }
    }
  });
});

describe("a multiple support agreement (kids-G8)", () => {
  it("is asked once you didn't pay over half of someone's support and they meet a qualifying relative's other tests, and a yes is refused", () => {
    const refused = golden("multiple-support-refused");
    expect(askedOfDependant(refused)).toEqual(expect.arrayContaining(["supportedByYou", "multipleSupport"]));
    expect(person(refused).unhandled).toEqual([MULTIPLE_SUPPORT]);
    expect(value(refused, "DEP.multipleSupport", "d1")).toBe("1");
    // No: she isn't the filer's dependent, and the return is today's (tax $5,023 on $43,900; refund $977).
    const no = withDependant(refused, { multipleSupport: false });
    expect(person(no).unhandled).toEqual([]);
    expect(["DEP.dependent", "DEP.multipleSupport"].map((id) => value(no, id, "d1"))).toEqual(["0", "0"]);
    expect(["F1040.15", "F1040.16", "F1040.19", "F1040.34"].map((id) => value(no, id))).toEqual(["43900", "5023", "0", "977"]);
    // The other tests come first (the citizen test and the joint return), and the agreement last.
    const questions = askedOfDependant(refused);
    expect(questions).toEqual(expect.arrayContaining(["citizenOrResident", "filedJointReturn"]));
    expect(questions.indexOf("multipleSupport")).toBeGreaterThan(questions.indexOf("filedJointReturn"));
  });

  it("isn't asked when you paid over half, when their gross income is at the limit, of a qualifying child, or of someone who can be claimed, and a yes left there changes nothing", () => {
    const refused = golden("multiple-support-refused");
    const supported = withDependant(refused, { supportedByYou: true, multipleSupport: false });
    const atLimit = withDependant(refused, { grossIncome: "5300", multipleSupport: false });
    const child = golden("eic-one-child-phase-in");
    const claimable = withDependant(withAnswers(refused, { canBeClaimed: true }), { multipleSupport: false });
    // Failing a qualifying relative's other tests, the agreement can't make them your dependent: not a U.S. citizen,
    // national or resident alien, nor a resident of Canada or Mexico; or filing a joint return; or someone else's
    // qualifying child (here a foster child who lived with you 4 months and with a parent who files).
    const notCitizen = withDependant(refused, { citizenOrResident: false, residentCanadaMexico: false, multipleSupport: false });
    const jointReturn = withDependant(refused, { filedJointReturn: true, multipleSupport: false });
    const othersChild = withDependant(refused, { relationship: "foster", monthsWithYou: "4", placedInYear: "halfOrLess", paidOwnSupport: false, livedWithOther: "taxpayer", multipleSupport: false });
    othersChild.family.dependants![0]!.birthDate = "2018-04-04";
    // Your child of 10 who lived with you 5 months, whom you released to their other parent: theirs to claim.
    const released = withDependant(refused, {
      relationship: "child", monthsWithYou: "5", placedInYear: "no", paidOwnSupport: false, releasedToYou: "no", livedWithOther: "no", releasedToOther: true, multipleSupport: false,
    });
    released.family.dependants![0]!.birthDate = "2016-04-04";
    expect(value(released, "DEP.releasedAway", "d1")).toBe("1");
    for (const [name, input] of Object.entries({ supported, atLimit, child, claimable, notCitizen, jointReturn, othersChild, released })) {
      expect(askedOfDependant(input), name).not.toContain("multipleSupport");
      expect(shown(withDependant(input, { multipleSupport: true })), name).toEqual(shown(input));
      // Someone who can be claimed claims no one: the line isn't read there (SCOPE.multipleSupport).
      if (name !== "claimable") expect(value(withDependant(input, { multipleSupport: true }), "DEP.multipleSupport", "d1"), name).toBe("0");
    }
  });

  it("isn't asked of someone who paid over half of their own support, whom no agreement covers, and is of an aunt who didn't", () => {
    // An aunt, an other relative, with gross income under the limit and support you didn't pay over half of.
    const aunt = withDependant(golden("multiple-support-refused"), { relationship: "relative", paidOwnSupport: false, disabled: false, multipleSupport: false });
    expect(askedOfDependant(aunt)).toContain("multipleSupport");
    expect(person(withDependant(aunt, { multipleSupport: true })).unhandled).toEqual([MULTIPLE_SUPPORT]);
    // The agreement needs no one person to have paid over half: here the aunt did, or a brother with $3,000 of income
    // whose card already asks it.
    const auntPaid = withDependant(aunt, { paidOwnSupport: true });
    const brother = withDependant(golden("eic-married-sibling-not-dependent"), { grossIncome: "3000", supportedByYou: false });
    // Nor, for the brother, whose card asked it first, the citizen test on the way to the agreement.
    expect(askedOfDependant(brother)).not.toContain("citizenOrResident");
    for (const [name, input] of Object.entries({ auntPaid, brother })) {
      expect(askedOfDependant(input), name).toContain("paidOwnSupport");
      expect(askedOfDependant(input), name).not.toContain("multipleSupport");
      expect(shown(withDependant(input, { multipleSupport: true })), name).toEqual(shown(input));
      expect(value(withDependant(input, { multipleSupport: true }), "DEP.multipleSupport", "d1"), name).toBe("0");
    }
  });

  it("says so in the help, and the release's help no longer says Taxi has no multiple support agreements", () => {
    for (const rules of [rules2025, rules2026]) {
      const help = rules.questions.get("multipleSupport")!.help!;
      expect(help).toContain("one of you who paid over 10% of it can claim them");
      expect(help).toContain("attaches Form 2120");
      expect(rules.questions.get("parentsSupport")!.help).toContain("the release doesn't apply: answer No.");
      // Under an agreement no one paid over half, so the support question is answered No, and the agreement comes after.
      expect(rules.questions.get("supportedByYou")!.help).toBe(SUPPORTED_HELP);
      expect(rules.questions.get("parentsSupport")!.help).not.toContain("Taxi has no multiple support agreements");
    }
  });
});

describe("a married child for the earned income credit (kids-G13)", () => {
  it("asks of a qualifying child for the credit you can't claim as your dependent, and a yes leaves them out", () => {
    const married = golden("eic-married-sibling-not-dependent");
    expect(askedOfDependant(married)).toContain("childMarried");
    expect(["US.eicQualifyingChildren", "F1040.27a"].map((id) => value(married, id))).toEqual(["0", "0"]);
    // Unmarried, he is a qualifying child for the credit: $4,427, the 2026 maximum with one child.
    const unmarried = withDependant(married, { childMarried: false });
    expect(["US.eicQualifyingChildren", "F1040.27a", "F1040.34"].map((id) => value(unmarried, id))).toEqual(["1", "4427", "4927"]);
  });

  it("isn't asked of a child listed as your dependent or released to their other parent, who count married or not", () => {
    // The brother didn't pay over half of his own support: your qualifying child and dependent, listed with his number.
    const dependent = withDependant(golden("eic-married-sibling-not-dependent"), { paidOwnSupport: false });
    expect(value(dependent, "DEP.listed", "d1")).toBe("1");
    // A daughter released to her other parent (Form 8332): you could claim her but for the release.
    const released = golden("custodial-parent-released");
    expect(value(released, "DEP.releasedAway", "d1")).toBe("1");
    for (const [name, input] of Object.entries({ dependent, released })) {
      expect(askedOfDependant(input), name).not.toContain("childMarried");
      expect(value(input, "US.eicQualifyingChildren"), name).toBe("1");
      expect(shown(withDependant(input, { childMarried: true })), name).toEqual(shown(input));
    }
  });

  it("isn't asked of a child without a valid SSN beside a child with one who counts, as you have a qualifying child either way", () => {
    // A child of 3 with an SSN, listed as your dependent, and a child of 9 with no SSN, ITIN or ATIN, so not listed: the
    // credit counts the child of 3, and Schedule EIC lists only children with a valid SSN beside them.
    const twoChildren = golden("care-student-spouse-child-no-tin");
    const noNumber = twoChildren.family.dependants!.findIndex((each) => each.id === "d2");
    expect(value(twoChildren, "US.eicChildren")).toBe("1");
    expect(askedOfDependant(twoChildren, noNumber)).not.toContain("childMarried");
    expect(person(twoChildren).estimates).toEqual([]);
    const marriedToo = withDependant(twoChildren, { childMarried: true }, noNumber);
    const result = (input: EngineInput) => new Evaluation(rules2026, input).result();
    expect(result(marriedToo)).toEqual(result(twoChildren));
    expect(printed(marriedToo)).toEqual(printed(twoChildren));
    // Alone, a child without a valid SSN decides whether you have a qualifying child at all (Step 3 or Step 4): the
    // single parent of 19 with a baby of 1 with no number isn't a head of household, so only the credit reads the answer.
    const alone = withAnswers(golden("ca-eitc-young-parent-child-no-number"), { qualifyingChildOfOther: "no" });
    expect(value(alone, "US.hoh")).toBe("0");
    expect(askedOfDependant(alone)).toContain("childMarried");
    const unmarried = withDependant(alone, { childMarried: false });
    const married = withDependant(alone, { childMarried: true });
    expect([unmarried, married].map((input) => value(input, "US.eicHasQualifyingChild"))).toEqual(["1", "0"]);
    // Married, the baby isn't a qualifying child, and at 19 the credit without one (Step 4, 25 to 64) is 0.
    expect(value(married, "F1040.27a")).toBe("0");
    expect(value(unmarried, "F1040.27a")).not.toBe("0");
  });

  it("asks of the child of someone who can be claimed, who can claim no one, and says so in the help", () => {
    const claimable = golden("kids-claimable-parent");
    expect(askedOfDependant(claimable)).toContain("childMarried");
    expect(value(claimable, "F1040.27a")).toBe("1709");
    expect(value(withDependant(claimable, { childMarried: true }), "F1040.27a")).toBe("0");
    // Head of household keeps a married qualifying child who isn't your dependent only because someone can claim you
    // (Test 2, item 3): the filer of hoh-claimable-filer stays head of household with her son married.
    const hoh = golden("hoh-claimable-filer");
    const son = hoh.family.dependants!.findIndex((each) => each.id === "d2");
    expect(value(withDependant(hoh, { childMarried: true }, son), "US.hoh")).toBe("1");
    for (const rules of [rules2025, rules2026]) {
      expect(rules.questions.get("childMarried")!.help).toBe(
        "A married child counts for the earned income credit only if you can claim them as your dependent, or could but for releasing the claim to them to their other parent; and for head of household only then, or when you can't only because someone can claim you.",
      );
    }
  });
});

describe("a dependant's gross income (kids-G10)", () => {
  it("leaves out a disabled dependant's pay from a sheltered workshop, in each year's help", () => {
    for (const rules of [rules2025, rules2026]) {
      const help = rules.questions.get("grossIncome")!.help!;
      expect(help).toContain(`If they were permanently and totally disabled at any time in ${rules.year}, leave out what they earned for services at a sheltered workshop`);
      expect(help).toContain("where the medical care available is the main reason they are there");
    }
  });
});
