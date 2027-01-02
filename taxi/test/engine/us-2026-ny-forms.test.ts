import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts, type FilledForm } from "../../src/app/shared/engine/forms.ts";
import { formsNotOut } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { nySlipsReturn2026 } from "../support/ny-slips.ts";
import { goldenInput, goldenNames } from "../support/golden.ts";

// New York's 2026 forms (rules/us/2026/states/ny/forms.yaml, SUG-9200, part A): the nine the Tax Department has posted
// for 2026, each placed by npm run form-layout on its own 2026 fill-in PDF and pinned by its SHA-256 (fetched on
// 2026-12-27). Form IT-201 isn't out for 2026, so it is named among New York's forms not out yet, once, until part B
// prints it. Each item below is one of the 2025 audit's printing gaps (SUG-8890, hand-over SUG-9124) or a 2025 fix
// carried to the 2026 forms (SUG-9168's sweep), printed as the 2026 form and its instructions ask. The amounts are the
// golden cases' (test/golden/us-2026/), or the figures named beside a case built here; people and amounts are fictional.

const rules = rulesFor("us", 2026)!;
const golden = (file: string): EngineInput => goldenInput(`us-2026/${file}`);
const NINE = ["IT196", "IT225", "IT213", "IT215", "IT216", "IT270", "IT272", "IT2", "IT1099R"];
const NEW_YORK = "New York State Department of Taxation and Finance";
const IT201 = "Form IT-201, Resident Income Tax Return (New York State)";
const IT203 = "Form IT-203, Nonresident and Part-Year Resident Income Tax Return (New York State)";

/** The answers every New York return carries, for a federal case moved to New York (outside New York City). */
const NEW_YORK_ANSWERS = {
  ...{ livedInStateAllYear: true, nyLocality: "elsewhere", nyPublicRetirement: "0", nyOtherAdditions: false, nyOtherSubtractions: false },
  ...{ ny529: "0", nyEstimatedPayments: "0", nySalesTax: "0", nyGovernmentPension: "0", nyRealPropertyCredit: false },
};

/** A federal case moved to New York, every adult a full-year resident. */
function movedToNewYork(input: EngineInput): EngineInput {
  for (const person of input.people) {
    person.province = "NY";
    Object.assign(input.answers[person.id]!, NEW_YORK_ANSWERS);
  }
  return input;
}

/** The New York forms a person's PDF holds, with what goes on each. */
function newYork(input: EngineInput, personId = "p1"): FilledForm[] {
  const evaluation = new Evaluation(rules, input);
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  return fillForms(rules, evaluation, personId, personalFacts(evaluation.input, personId, { joint })).filter((each) => NINE.includes(each.form.id));
}
const form = (input: EngineInput, id: string) => newYork(input).find((each) => each.form.id === id);

/** A form's amounts by place, as worked out (whole dollars, or a ratio with its decimals). */
const amounts = (filled: FilledForm) => Object.fromEntries(filled.amounts.map((each) => [each.key, each.value.toString()]));
/** A form's other entries by place: the text or number written, or "X" for a box marked. */
const marks = (filled: FilledForm) => Object.fromEntries(filled.marks.map((each) => [each.key, each.kind === "tick" ? "X" : each.text]));

describe("New York's 2026 forms", () => {
  it("are the nine the Tax Department has posted, each placed on its own 2026 fill-in PDF, in whole dollars", () => {
    const site = "https://www.tax.ny.gov/pdf/2026/inc";
    const forms = NINE.map((id) => rules.forms.get(id)!);
    expect(forms.map(({ id, url, sha256, pages, wholeDollars }) => [id, url, sha256.slice(0, 16), pages, wholeDollars])).toEqual([
      ["IT196", `${site}/it196_2026_fill_in.pdf`, "c84ce17981206b96", 3, true],
      ["IT225", `${site}/it225_2026_fill_in.pdf`, "7aa08168cac7494c", 2, true],
      ["IT213", `${site}/it213_2026_fill_in.pdf`, "116022c435922156", 1, true],
      ["IT215", `${site}/it215_2026_fill_in.pdf`, "7e82aafdd4890584", 2, true],
      ["IT216", `${site}/it216_2026_fill_in.pdf`, "2fc7b153f5e9dc8b", 2, true],
      ["IT270", `${site}/it270_2026_fill_in.pdf`, "da6a65dca71c0db8", 1, true],
      ["IT272", `${site}/it272_2026_fill_in.pdf`, "754f882fdde78a00", 2, true],
      ["IT2", `${site}/it2_2026_fill_in.pdf`, "c6a11129dadd7ddc", 2, true],
      ["IT1099R", `${site}/it1099r_2026_fill_in.pdf`, "852432abf9e0d65f", 2, true],
    ]);
    // Each SHA-256 is a whole one, and none is 2025's: forms don't extend.
    const earlier = rulesFor("us", 2025)!;
    for (const each of forms) {
      expect(each.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(each.sha256).not.toBe(earlier.forms.get(each.id)?.sha256);
    }
    expect(createHash("sha256").update("").digest("hex")).not.toBe(forms[0]!.sha256);
  });

  it("leave only Form IT-201 named among New York's forms not out yet, once, on every 2026 New York golden case (Form IT-203 on a nonresident's or part-year resident's)", () => {
    const cases = goldenNames("us-2026").filter((name) => name.startsWith("ny-")).map((name) => `${name}.json`);
    expect(cases.length).toBeGreaterThan(50);
    const printed = new Set<string>();
    for (const file of cases) {
      const input = golden(file.replace(/\.json$/, ""));
      const evaluation = new Evaluation(rules, input);
      // The case's New York return: a spouse's, when the first person lives in another state; the person preparing's
      // Form IT-203 when neither lives in New York (ny-nr-*, SUG-12313) or they lived there for part of the year
      // (ny-py-*, SUG-12315).
      const resident = input.people.find((each) => each.province === "NY" && evaluation.line(each.id, "NYS.files").value?.toString() === "1");
      const person = (resident ?? input.people[0]!).id;
      const notOut = formsNotOut(rules, evaluation, person).find((each) => each.agency === NEW_YORK);
      expect(notOut?.forms, `${file}, ${person}`).toEqual([resident ? IT201 : IT203]);
      for (const each of newYork(input, person)) printed.add(each.form.id);
    }
    // Between them the golden cases print each of the nine.
    expect([...printed].sort()).toEqual([...NINE].sort());
  });
});

describe("Form IT-196 (2026)", () => {
  it("prints the gifts to charity on lines 16a to 19, after the 0.5% floor, and line 48 as 0 (O12)", () => {
    // ny-itemized-gifts-floor: $6,000 of gifts by cash or check, federal AGI $150,000, so $750 off (IT196.19 $5,250).
    const it196 = form(golden("ny-itemized-gifts-floor"), "IT196")!;
    const printed = amounts(it196);
    expect([printed["16a"], printed["16c"], printed["17"], printed["18a"], printed["18b"], printed["19"]]).toEqual(["6000", undefined, "6000", "150000", "750", "5250"]);
    // "College tuition itemized deduction (Form IT-201 filers only ...)": this app claims the credit, so 0, written.
    expect([printed["48"], printed["47"], printed["49"]]).toEqual(["0", "19687", "19687"]);
    expect(it196.amounts.find((each) => each.key === "48")).toBeDefined();
  });

  it("marks the box above line 40 by $209,850 for every filing status (N12), whatever line 40's own limit", () => {
    // A single filer at $150,000 is under it; at $600,000 over it. Line 40's limit for a single filer is higher.
    expect(marks(form(golden("ny-itemized-gifts-floor"), "IT196")!)).toMatchObject({ overLimitNo: "X" });
    expect(marks(form(golden("ny-itemized-gifts-floor"), "IT196")!).overLimitYes).toBeUndefined();
    const high = form(golden("ny-nyc-high-income-itemized"), "IT196")!;
    expect(marks(high)).toMatchObject({ overLimitYes: "X" });
    expect(marks(high).overLimitNo).toBeUndefined();
    expect(rules.params.get("nysPeaseSeparate")!.value.toString()).toBe("209850");
    // A single filer between $209,850 and line 40's own limit for single filers: Yes, though line 40 isn't limited.
    const between = golden("ny-itemized-gifts-floor");
    const w2 = between.slips.find((slip) => slip.type === "W2")!;
    for (const box of ["1", "5", "16"]) w2.boxes[box] = "250000";
    const evaluation = new Evaluation(rules, between);
    expect(evaluation.line("p1", "IT201.19").value?.toString()).toBe("250000");
    expect(Number(rules.params.get("nysPeaseSingle")!.value.toString())).toBeGreaterThan(250000);
    expect(evaluation.line("p1", "NYS.peaseReduction").value?.toString()).toBe("0");
    expect(marks(form(between, "IT196")!)).toMatchObject({ overLimitYes: "X" });
  });

  it("prints line 6 less the STAR credit, line 8's foreign real estate tax with its type, and line 41 with subtraction F (SUG-9144)", () => {
    // ny-itemized-star-credit: $9,000 of real estate tax less a $700 STAR credit, and no other taxes on line 8.
    const star = form(golden("ny-itemized-star-credit"), "IT196")!;
    expect([amounts(star)["6"], amounts(star)["8"], amounts(star)["9"]]).toEqual(["8300", undefined, "12800"]);
    expect(marks(star).otherTaxesType).toBeUndefined();
    // ny-itemized-foreign-real-estate-tax: $2,500 of tax on a cottage in Canada, "list type and amount".
    const foreign = form(golden("ny-itemized-foreign-real-estate-tax"), "IT196")!;
    expect([amounts(foreign)["6"], amounts(foreign)["8"], amounts(foreign)["9"]]).toEqual(["6000", "2500", "13000"]);
    expect(marks(foreign)).toMatchObject({ otherTaxesType: "Foreign real estate tax" });
    expect(foreign.marks.find((each) => each.key === "otherTaxesType")).toMatchObject({ page: 1, width: 87 });
    // ny-itemized-long-term-care: subtraction A, $4,000, and F, .2500 of Schedule A line 4's $6,000.
    const longTermCare = amounts(form(golden("ny-itemized-long-term-care"), "IT196")!);
    expect([longTermCare["40"], longTermCare["41"], longTermCare["42"], longTermCare["49"]]).toEqual(["16500", "5500", "11000", "11000"]);
  });
});

describe("Form IT-213 (2026)", () => {
  it("prints lines 1 to 9 in the 2026 form's own fields, and each child's name in Part 2", () => {
    // ny-escc-children-born-january-1: one child under 4 and two at least 4, $1,000 and $500 each (IT213.4 $1,000). Its
    // line 6 is under the $75,000 of line 7, which says "If yes, enter 0": line 7 is written as 0.
    const it213 = form(golden("ny-escc-children-born-january-1"), "IT213")!;
    expect(amounts(it213)).toEqual({ "2": "1000", "4": "1000", "5": "2000", "6": "60000", "7": "0", "9": "2000" });
    expect(Object.entries(marks(it213)).filter(([key]) => key === "1" || key === "3")).toEqual([
      ["1", "1"],
      ["3", "2"],
    ]);
    expect(Object.keys(marks(it213)).filter((key) => key.startsWith("firstName@"))).toHaveLength(3);
  });

  it("lists six children in Part 2 and the seventh onwards on the sheet for Form IT-213-ATT (SUG-8799)", () => {
    const input = golden("ny-nyc-joint-children");
    const child = input.family.dependants[0]!;
    input.family.dependants = ["Ann", "Ben", "Cal", "Dee", "Eli", "Fay", "Gus", "Hal"].map((first, index) => ({
      ...child,
      id: `d${index + 1}`,
      name: `${first} Soto`,
      birthDate: `20${12 + index}-05-05`,
    }));
    const it213 = form(input, "IT213")!;
    const named = marks(it213);
    expect([1, 2, 3, 4, 5, 6].map((column) => named[`firstName@${column}`])).toEqual(["Ann", "Ben", "Cal", "Dee", "Eli", "Fay"]);
    expect(named["firstName@7"]).toBeUndefined();
    expect(it213.left.map((each) => [each.name, each.details.map((detail) => ("text" in detail ? detail.text : null))])).toEqual([
      ["Gus Soto", ["Gus", "Soto", null, null]],
      ["Hal Soto", ["Hal", "Soto", null, null]],
    ]);
    expect(it213.form.dependants!.statement!.title).toMatch(/^Form IT-213-ATT/);
    // Lines 1 and 3 count all eight, under 17 (born 2012 to 2019 is 7 to 14 at the end of 2026).
    expect(marks(it213)["3"]).toBe("8");
  });
});

describe("Form IT-215 (2026)", () => {
  it("answers line 3 Yes on a separate return (O17), and No on any other", () => {
    const separate = form(movedToNewYork(golden("eic-separate-living-apart")), "IT215")!;
    expect(marks(separate)).toMatchObject({ unmarriedYes: "X" });
    expect(marks(separate).unmarriedNo).toBeUndefined();
    const single = form(golden("ny-nyc-hoh-care"), "IT215")!;
    expect(marks(single)).toMatchObject({ unmarriedNo: "X" });
    expect(marks(single).unmarriedYes).toBeUndefined();
  });

  it("marks line 4's Full-time student and Person with disability boxes as on Schedule EIC (O18), with each relationship one word is true of", () => {
    // SUG-9188's figures, §4 (on 2026's form): a full-time student of 20 and a nephew of 11. Line 4 prints Child for the
    // student, with the student box, and leaves the nephew's relationship blank for the person.
    const input = golden("ny-nyc-hoh-care");
    const ava = input.family.dependants[0]!;
    input.family.dependants = [
      { ...ava, id: "d1", name: "Ari Ruiz", birthDate: "2006-04-04", answers: { ...ava.answers, fullTimeStudent: true } },
      { ...ava, id: "d2", name: "Bo Ruiz", birthDate: "2015-04-04", answers: { ...ava.answers, relationship: "descendant" } },
    ];
    const line4 = marks(form(input, "IT215")!);
    expect([line4["firstName@1"], line4["relationship@1"], line4["student@1"], line4["disabled@1"]]).toEqual(["Ari", "Child", "X", undefined]);
    expect([line4["firstName@2"], line4["relationship@2"], line4["student@2"], line4["disabled@2"]]).toEqual(["Bo", undefined, undefined, undefined]);
    // An older sibling who is permanently and totally disabled: Sibling, and the disability box.
    const sibling = marks(form(movedToNewYork(golden("eic-older-sibling-disabled")), "IT215")!);
    expect([sibling["relationship@1"], sibling["student@1"], sibling["disabled@1"]]).toEqual(["Sibling", undefined, "X"]);
  });

  it("prints line 8, business income, as Earned Income Credit Worksheet B's line 1e (SUG-9190, SUG-9188's figures, §3)", () => {
    // us-2026/ny-self-employed-eic-line8 of SUG-9188's figures: $20,000 on a 1099-NEC less $2,000 of car expenses, less
    // half the self-employment tax ($1,271.66): $16,728. Its 2025 answers are given as 2026 asks them.
    const input: EngineInput = {
      country: "us",
      year: 2026,
      people: [{ id: "p1", name: "Ivy Lane", role: "self", birthDate: "1991-05-05", province: "NY", residentAllYear: true }],
      family: {
        maritalStatus: "single",
        dependants: [
          {
            id: "d1",
            name: "Ava Lane",
            birthDate: "2019-03-03",
            answers: { relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false },
          },
        ],
      },
      answers: {
        p1: {
          ...{ hasWages: false, hasInterest: false, hasTipsOrOvertime: false, canBeClaimed: false, isBlind: false, estimatedPayments: "0", hasCarLoan: false },
          ...{ hasSelfEmployment: true, hasStudentLoan: false, paidForEducation: false, hasDividends: false, hasBrokerSales: false, hasIraDistribution: false },
          ...{ hasPension: false, hasSocialSecurity: false, hasLossCarryover: false, hasHsa: false, hasIraContribution: false, hasItemized: false, hasOtherIncome: false },
          ...{ businessIncome: "0", businessExtras: "none", businessAdvertising: "0", businessCar: "2000", businessContractLabor: "0", businessInsurance: "0" },
          ...{ businessProfessional: "0", businessOffice: "0", businessRent: "0", businessSupplies: "0", businessTravel: "0", businessMeals: "0" },
          ...{ businessUtilities: "0", businessOtherExpenses: "0", paidForCare: false, paidHalfOfHome: true, hasValidSSN: true },
          ...{ registeredPartnerInCommunityState: false, digitalAssets: false, died: "no", hasMarketplace: false, nyBusinessZone: "outside" },
          // What 2026 asks beyond the figures' 2025 answers.
          ...{ hasRothContribution: false, hasSaverContributions: false, notaryFees: false, qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes" },
          ...NEW_YORK_ANSWERS,
        },
      },
      // The 2026 Form 1099-NEC's box 1a.
      slips: [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Rideshare Co", boxes: { "1A": "20000" } }],
    };
    const evaluation = new Evaluation(rules, input);
    expect(["SC.31", "S1.15", "IT201.6", "IT201.19"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["18000", "1271.66", "18000", "16728"]);
    expect(amounts(form(input, "IT215")!)["8"]).toBe("16728");
    // No business, no line 8.
    expect(amounts(form(golden("ny-nyc-hoh-care"), "IT215")!)["8"]).toBeUndefined();
  });
});

describe("Form IT-216 (2026)", () => {
  it("prints New York's own credit on its 2026 lines: line 1's individuals, lines 2 to 16, and the city's lines 17 to 21", () => {
    // ny-nyc-hoh-care: one child under 4, $3,000 of care, New York AGI $22,000 (IT216.14 $1,598, IT216.24 $1,199).
    const it216 = form(golden("ny-nyc-hoh-care"), "IT216")!;
    expect(amounts(it216)).toEqual({
      ...{ "2": "3000", "3": "3000", "4": "22000", "5": "22000", "6": "3000", "7": "22000", "8": "7000", "9": "0.0175", "10": "0.5325", "11": "1598", "16": "1598" },
      ...{ "17": "3000", "18": "1", "19": "1598", "20": "0.75", "21": "1199", "expenses@1": "3000" },
    });
    expect(marks(it216)).toMatchObject({ "1": "1", "firstName@1": "Ava", "lastName@1": "Ruiz" });
    // Line 9 and line 18 to the fourth decimal place, zeros included; line 10 and line 20 as worked out.
    const decimals = (key: string) => it216.amounts.find((each) => each.key === key)!;
    expect(["9", "10", "18", "20"].map((key) => [decimals(key).decimals, decimals(key).fixed ?? false])).toEqual([
      [4, true],
      [4, false],
      [4, true],
      [4, false],
    ]);
  });

  it("prints lines 12 to 15 only over $750,000 of New York AGI", () => {
    // ny-care-credit-over-750000: $752,999, so $2,999 over, $2,000 rounded down, 2 thousands, $40 off $120 (IT216.14 $80).
    const it216 = form(golden("ny-care-credit-over-750000"), "IT216")!;
    expect([["11", "12", "13", "15", "16"].map((key) => amounts(it216)[key]), marks(it216)["14"]]).toEqual([["120", "2999", "2000", "40", "80"], "2"]);
    expect(Object.keys(amounts(form(golden("ny-nyc-hoh-care"), "IT216")!)).filter((key) => ["12", "13", "14", "15"].includes(key))).toEqual([]);
  });

  it("leaves the New York City lines blank for a filer who doesn't qualify for the city's credit (SUG-7051)", () => {
    const cityLines = (filled: FilledForm) => Object.keys(amounts(filled)).filter((key) => /^(1[7-9]|2[0-7])$/.test(key));
    // ny-care-credit-2026-joint: outside New York City.
    const it216 = form(golden("ny-care-credit-2026-joint"), "IT216")!;
    expect(cityLines(it216)).toEqual([]);
    expect(amounts(it216)["16"]).toBe("1750");
    // ny-nyc-hoh-care, a resident of the city, with wages of $40,000: a federal AGI over $30,000.
    const over = golden("ny-nyc-hoh-care");
    for (const box of ["1", "5", "16", "18"]) over.slips[0]!.boxes[box] = "40000";
    expect(new Evaluation(rules, over).line("p1", "IT201.19").value?.toString()).toBe("40000");
    const overForm = form(over, "IT216")!;
    expect([cityLines(overForm), amounts(overForm)["16"] !== undefined]).toEqual([[], true]);
    // And with its only qualifying individual 4 at the end of the year, not under 4.
    const older = golden("ny-nyc-hoh-care");
    older.family.dependants[0]!.birthDate = "2022-02-02";
    const olderForm = form(older, "IT216")!;
    expect([cityLines(olderForm), amounts(olderForm)["16"] !== undefined]).toEqual([[], true]);
  });

  it("prints the city's lines when federal AGI less Build America Bond interest is $30,000 or less (SUG-9143)", () => {
    // nyc-care-build-america-bond: line 19 $30,320, less $1,000 of the interest $29,320 (IT216.24 $150).
    const it216 = form(golden("nyc-care-build-america-bond"), "IT216")!;
    expect(amounts(it216)["21"]).toBe("150");
  });

  it("marks line A only for a separate return that meets the special conditions (O20): not a married head of household's", () => {
    // Line A is for a New York filing status of Married filing separate return that meets IRC 21(e)(4) (living apart
    // the last six months, paying over half the cost of the home): the field marks it then. Taxi files such a filer
    // whose qualifying individual lived with them as head of household (Form 2441's box A; US.careUnmarried), as in
    // ny-care-married-hoh-spouse-abroad, so line A stays blank there, and a separate return of spouses who live
    // together has no credit and no IT-216 (IRC 21(e)(2)).
    const field = rules.forms.get("IT216")!.fields.find((each) => each.key === "separateApart")!;
    expect([field.kind, field.page]).toEqual(["tick", 1]);
    const marriedHoh = golden("ny-care-married-hoh-spouse-abroad");
    const evaluation = new Evaluation(rules, marriedHoh);
    expect(["US.separate", "US.marriedHoh", "US.careUnmarried"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["0", "1", "1"]);
    expect(marks(form(marriedHoh, "IT216")!).separateApart).toBeUndefined();
    const together = movedToNewYork(golden("va-separate-care-together"));
    for (const person of together.people) delete (together.answers[person.id] as Record<string, unknown>).vaCredits;
    expect(new Evaluation(rules, together).line("p1", "US.separate").value?.toString()).toBe("1");
    expect(form(together, "IT216")).toBeUndefined();
  });
});

describe("Form IT-270 (2026)", () => {
  it("answers Part 1, A to D as the credit's tests work them out and E No (O15)", () => {
    // ny-nyc-joint-children: two dependents, New York City tax $980, federal AGI $420 over the threshold.
    const it270 = form(golden("ny-nyc-joint-children"), "IT270")!;
    expect(marks(it270)).toMatchObject({ aYes: "X", bNo: "X", cNo: "X", dNo: "X", eNo: "X" });
    expect(Object.keys(marks(it270)).filter((key) => /^[a-e](Yes|No)$/.test(key)).sort()).toEqual(["aYes", "bNo", "cNo", "dNo", "eNo"]);
    expect(amounts(it270)["11"]).toBe("553");
  });
});

describe("Form IT-272 (2026)", () => {
  it("prints the tuition New York counts by its own test: a student the federal answers leave out, a 529 account's, a dependent under 14 (SUG-12031)", () => {
    // ny-tuition-own-federal-zero: her own $3,000 outside federal aid (New York's yes/no) and Sky's $5,000.
    const own = form(golden("ny-tuition-own-federal-zero"), "IT272")!;
    expect(amounts(own)).toEqual({ "3": "8000", "6": "8000", "7": "320", youH: "3000", youI: "3000", "expenses@2": "5000", "lesser@2": "5000" });
    expect(marks(own)).toMatchObject({ youFirstName: "Joy", youTaxpayer: "X", "firstName@2": "Sky", "dependent@2": "X" });
    // ny-tuition-529-dependant: Owen's $11,000, $7,000 of it from her 529 account: line H 11,000, line I 10,000.
    expect(amounts(form(golden("ny-tuition-529-dependant"), "IT272")!)).toEqual({ "3": "10000", "6": "10000", "7": "400", "expenses@1": "11000", "lesser@1": "10000" });
    // ny-tuition-dependant-under-14: Ada, 13, in row 1; line 3 under $5,000, so line 5 (line 4, $200, is printed on the form).
    const young = form(golden("ny-tuition-dependant-under-14"), "IT272")!;
    expect(amounts(young)).toEqual({ "3": "1500", "5": "200", "expenses@1": "1500", "lesser@1": "1500" });
    expect(marks(young)).toMatchObject({ "firstName@1": "Ada", "dependent@1": "X", "undergraduate@1": "X" });
  });

  it("ticks question 1's No for a student someone can claim who isn't listed on another's New York return (SUG-9190)", () => {
    // ny-tuition-claimable-not-claimed: Lea, whom a parent can claim but lists on no New York return, with $6,000 of her
    // own tuition: question 1 No, Part 3, the credit $240.
    const lea = form(golden("ny-tuition-claimable-not-claimed"), "IT272")!;
    expect(marks(lea)).toMatchObject({ notClaimed: "X", resident: "X", youFirstName: "Lea", youTaxpayer: "X" });
    expect(amounts(lea)).toEqual({ "3": "6000", "6": "6000", "7": "240", youH: "6000", youI: "6000" });
    // Claimed on the federal return of a parent who files no New York return: No too.
    expect(marks(form(golden("ny-tuition-claimed-federally-not-in-ny"), "IT272")!)).toMatchObject({ notClaimed: "X" });
    // Listed in item H of her parent's New York return (question 1 Yes): no credit, so no IT-272.
    expect(form(golden("ny-tuition-listed-on-parents-ny-return"), "IT272")).toBeUndefined();
    // No one can claim Dana (ny-student-tuition): No, as before.
    expect(marks(form(golden("ny-student-tuition"), "IT272")!)).toMatchObject({ notClaimed: "X" });
  });

  it("lists each eligible student in Part 1, you first, with line D, G, H and I (O22)", () => {
    // ny-student-tuition: Dana's own $2,000 and $8,000 for Sam; line 3 $10,000, the credit $400.
    const it272 = form(golden("ny-student-tuition"), "IT272")!;
    expect(amounts(it272)).toEqual({ "3": "10000", "6": "10000", "7": "400", youH: "2000", youI: "2000", "expenses@2": "8000", "lesser@2": "8000" });
    expect(marks(it272)).toMatchObject({
      ...{ youFirstName: "Dana", youLastName: "Rowe", youTaxpayer: "X", youUndergraduate: "X" },
      ...{ "firstName@2": "Sam", "lastName@2": "Rowe", "dependent@2": "X", "undergraduate@2": "X" },
    });
    expect(marks(it272)["firstName@1"]).toBeUndefined();
  });

  it("names the spouse on a separate return (O21) and lists them as a student after you", () => {
    // ny-tuition-separate-both-here: Ari's own $4,000 and $8,000 paid for Bea; line 3 $12,000.
    const it272 = form(golden("ny-tuition-separate-both-here"), "IT272")!;
    expect(marks(it272)).toMatchObject({ names: "Ari Lund", spouseNames: "Bea Lund", spouse2FirstName: "Bea", spouse2Spouse: "X" });
    expect(amounts(it272)).toMatchObject({ "3": "12000", youI: "4000", spouse2I: "8000" });
  });

  it("puts your spouse in the first row when you aren't a student, and a dependent in the row after your spouse's", () => {
    // ny-tuition-hoh-nra-spouse: Kenji paid $6,000 for his spouse Mia's courses and has none of his own; Emi, a student
    // he claims, has $8,000 of tuition: Mia in row 1, Emi in row 2.
    const input = golden("ny-tuition-hoh-nra-spouse");
    const sam = golden("ny-student-tuition").family.dependants[0]!;
    const emi = input.family.dependants[0]!;
    Object.assign(emi, { birthDate: sam.birthDate, answers: { ...emi.answers, ...sam.answers } });
    const it272 = form(input, "IT272")!;
    expect(marks(it272)).toMatchObject({ spouse1Spouse: "X", "firstName@2": "Emi", "dependent@2": "X" });
    expect(amounts(it272)).toMatchObject({ spouse1H: "6000", "expenses@2": "8000", "lesser@2": "8000" });
    expect([marks(it272)["firstName@1"], marks(it272)["dependent@1"], amounts(it272)["expenses@1"]]).toEqual([undefined, undefined, undefined]);
    // ny-tuition-separate-both-here with a dependent student: Ari in row 1, Bea in row 2, the dependent in row 3.
    const three = golden("ny-tuition-separate-both-here");
    three.family.dependants = [{ ...sam, id: "d1", name: "Kai Lund" }];
    Object.assign(three.answers.p1!, { livedApartLastSixMonths: false, qualifiedOvertime: "0" });
    const rows = form(three, "IT272")!;
    expect(marks(rows)).toMatchObject({ youTaxpayer: "X", spouse2Spouse: "X", "firstName@3": "Kai", "dependent@3": "X" });
    expect(amounts(rows)).toMatchObject({ youI: "4000", spouse2I: "8000", "lesser@3": "8000" });
    expect([1, 2].map((row) => marks(rows)[`firstName@${row}`])).toEqual([undefined, undefined]);
  });

  it("puts a fourth student on the statement, and line 3 is the total of line I", () => {
    const input = golden("ny-student-tuition");
    input.answers.p1!.nyTuition = "0";
    const sam = input.family.dependants[0]!;
    input.family.dependants = ["8000", "6000", "12000", "4000"].map((paid, index) => ({
      ...sam,
      id: `d${index + 1}`,
      name: `${["Sam", "Tia", "Uma", "Val"][index]} Rowe`,
      birthDate: `200${4 + index}-09-09`,
      answers: { ...sam.answers, nyStudentTuition: paid },
    }));
    const it272 = form(input, "IT272")!;
    expect([1, 2, 3].map((row) => amounts(it272)[`lesser@${row}`])).toEqual(["8000", "6000", "10000"]);
    expect(it272.left.map((each) => each.name)).toEqual(["Val Rowe"]);
    const statement = it272.left[0]!.details;
    expect(statement.find((detail) => detail.heading.startsWith("I,"))).toMatchObject({ amount: expect.anything() });
    expect(amounts(it272)["3"]).toBe(String(8000 + 6000 + 10000 + 4000));
  });
});

describe("Form IT-225 (2026)", () => {
  it("prints the tips subtraction as code S-145, its totals and the box for Form IT-201", () => {
    // ny-tips-server: $9,000 of qualified tips (IT201.31).
    const it225 = form(golden("ny-tips-server"), "IT225")!;
    expect(amounts(it225)).toEqual({ "10a": "9000", "11": "9000", "13": "9000", "18": "9000" });
    expect(marks(it225)).toEqual({ names: "Rio Cruz", filedIT201: "X", "10aCode": "145" });
  });
});

describe("Forms IT-2 and IT-1099-R (2026)", () => {
  const input = nySlipsReturn2026();
  it("print box 8a, and box 12a with code W (O28), on Form IT-2, and the local boxes only for New York City or Yonkers (N6)", () => {
    const it2 = form(input, "IT2")!;
    expect(amounts(it2)).toMatchObject({ "8a@1": "251", "12a@1": "1500", "18a@1": "60001", "19a@1": "600" });
    expect(marks(it2)).toMatchObject({ "12aCode@1": "W", "20a@1": "NYC" });
    expect(marks(it2)["12aCode@2"]).toBeUndefined();
    // Local wages with no locality named in box 20 (no tax withheld for it): boxes 18 to 20 stay blank.
    const elsewhere = nySlipsReturn2026();
    elsewhere.slips.find((slip) => slip.id === "w-sam")!.boxes[18] = "30000";
    expect(amounts(form(elsewhere, "IT2")!)["18a@2"]).toBeUndefined();
  });

  it("print a Form IT-1099-R record for a 1099-R with only New York City tax withheld (N5), with its local boxes", () => {
    const it1099r = form(input, "IT1099R")!;
    expect(amounts(it1099r)).toMatchObject({ "1@3": "8001", "15a@3": "161", "17a@3": "8001" });
    expect(amounts(it1099r)["12a@3"]).toBeUndefined();
    expect(marks(it1099r)).toMatchObject({ "payer@3": "Example Annuity Co", "locality@3": "NYC", "code@3": "7" });
    // Without the New York City tax and with no state, the 1099-R takes no record.
    const none = nySlipsReturn2026();
    none.slips.find((slip) => slip.id === "r-sam")!.boxes = { 1: "8000.99", "2A": "8000.99", "7A": "7" };
    expect(marks(form(none, "IT1099R")!)["payer@3"]).toBeUndefined();
  });
});
