import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Iowa's 2026 resident return (rules/us/2026/states/ia/, SUG-12280, from SUG-11015's figures): what its golden cases
// don't show. Each of Iowa's own refusals (R-IA1 to R-IA7) and the shared three stop the printing, once per return; the
// school district question gives each of IDR's 736 rows its total rate and its numbers (read from the table SUG-11015
// attached, test/fixtures/ia-surtax-2026.json); an exempt return owes no surtax; its questions are asked only where they
// change the return; its notes and what is left to do by hand are said; and a return Iowa doesn't require says so.

const rules = rulesFor("us", 2026)!;
const iowa = rules.states.find((state) => state.code === "IA")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...structuredClone(input), answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** Each slip of the input as a year holds it, confirmed: printBlockers reads them. */
const confirmed = (input: EngineInput): Slip[] =>
  input.slips.map((slip) => ({
    id: slip.id,
    personId: slip.person,
    type: slip.type,
    issuer: slip.issuer,
    boxes: slip.boxes,
    status: "confirmed",
    source: "manual",
    documentId: null,
    unsure: [],
    confirmedAt: 1,
    updatedAt: 1,
  }));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const year = { rules, issues: [], answers: input.answers, slips: confirmed(input) };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      const spouse = other ? { name: "Spouse", result: other, joint: couple } : undefined;
      return [person.personId, printBlockers(year, person, spouse).map((blocker) => blocker.text)];
    }),
  );
}

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;
const lineOf = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

/** Expects a refusal: said once among the person's situations Taxi doesn't handle, stopping the printing, and the balance not worked out. */
function refuses(input: EngineInput, reason: string, personId = "p1") {
  expect(unhandled(input, personId).filter((each) => each === reason), reason).toHaveLength(1);
  expect(blockers(input)[personId]!.filter((each) => each === reason)).toHaveLength(1);
  expect(lineOf(input, "IA1040.22", personId)).toBeNull();
  expect(lineOf(input, "IA1040.32", personId)).toBeNull();
}

interface SurtaxRow {
  county: string;
  countyName: string;
  district: string;
  districtName: string;
  school: number;
  ems: number;
  total: number;
}
const SURTAX = (JSON.parse(readFileSync(join(APP_ROOT, "test/fixtures/ia-surtax-2026.json"), "utf8")) as { rows: SurtaxRow[] }).rows;

describe("Iowa's 2026 return (Form IA 1040)", () => {
  it("is prepared beside the federal return for an Iowa resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("ia-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Iowa", "83", "0"],
    ]);
    expect(evaluation.line("p1", "IA.net").value?.toString()).toBe("83");
    // Living in Nebraska: no Iowa return, and no Iowa question asked.
    const nebraska = golden("ia-single-wages-interest");
    nebraska.people = nebraska.people.map((each) => ({ ...each, province: "NE" }));
    const elsewhere = new Evaluation(rules, nebraska).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("ia"))).toEqual([]);
  });

  it("puts a joint IA 1040 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("ia-joint-children"));
    // College Savings Iowa: $6,100 of the person preparing's $7,000, and the spouse's $2,000.
    expect(evaluation.line("p1", "IAS1.14").value?.toString()).toBe("8100");
    expect(evaluation.line("p1", "IA1040.28").value?.toString()).toBe("4100");
    expect(evaluation.line("p2", "IA.return").value?.toString()).toBe("0");
    for (const id of ["IA1040.2", "IAS1.14", "IA1040.19", "IA1040.30"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Iowa");
    // The spouse isn't asked the school district: the person preparing's is the joint return's.
    expect(asked(golden("ia-joint-children"))).toContain("iaSchoolDistrict");
    expect(asked(golden("ia-joint-children"), "p2")).not.toContain("iaSchoolDistrict");
  });

  it("gives each of the 736 county and school district rows of IDR's 2026 table its total rate and its numbers", () => {
    const question = rules.questions.get("iaSchoolDistrict")!;
    expect(question.options).toEqual(SURTAX.map((row) => `c${row.county}-d${row.district}`));
    const base = golden("ia-single-wages-interest");
    for (const row of SURTAX) {
      const value = `c${row.county}-d${row.district}`;
      expect(question.optionLabels?.[value], value).toBe(`${row.countyName} County (${row.county}): ${row.districtName} (${row.district})`);
      const evaluation = new Evaluation(rules, { ...base, answers: { p1: { ...base.answers.p1, iaSchoolDistrict: value } } });
      const line = (id: string) => evaluation.line("p1", id).value?.toString();
      expect(row.total, value).toBe(row.school + row.ems);
      expect([line("IA.surtaxRate"), line("IA.countyCode")?.padStart(2, "0"), line("IA.districtCode")?.padStart(4, "0")], value).toEqual([
        String(row.total),
        row.county,
        row.district,
      ]);
    }
    // Pocahontas's Albert City-Truesdale: no school surtax, the county's 1% EMS surtax (5% of line 18's $873 is the golden
    // case's $44; 1% is $9).
    const pocahontas = golden("ia-single-wages-interest", { p1: { iaSchoolDistrict: "c76-d0072" } });
    expect([lineOf(pocahontas, "IA.surtaxRate"), lineOf(pocahontas, "IA1040.18"), lineOf(pocahontas, "IA1040.19")]).toEqual(["1", "873", "9"]);
  });

  it("owes no surtax on an exempt return, whatever the district's rate: its tax and credits are 0, so line 18 is", () => {
    // ia-retirees-joint lives in Atlantic (Cass: 10% and the 1% EMS surtax) and is exempt; so is a claimed dependant under
    // $5,000, moved to Postville's 20%.
    expect([lineOf(golden("ia-retirees-joint"), "IA.exempt"), lineOf(golden("ia-retirees-joint"), "IA.surtaxRate"), lineOf(golden("ia-retirees-joint"), "IA1040.19")]).toEqual(["1", "11", "0"]);
    const postville = golden("ia-dependent-claimed-under-5000", { p1: { iaSchoolDistrict: "c03-d5310" } });
    expect(SURTAX.find((row) => row.county === "03" && row.district === "5310")?.total).toBe(20);
    expect([lineOf(postville, "IA.exempt"), lineOf(postville, "IA.surtaxRate"), lineOf(postville, "IA1040.18"), lineOf(postville, "IA1040.19"), lineOf(postville, "IA1040.22")]).toEqual(["1", "20", "0", "0", "0"]);
    // Not exempt, the same return's $5,000 is taxed, and Postville's 20% is $30 of line 18's $150.
    const taxed = golden("ia-dependent-claimed-5000", { p1: { iaSchoolDistrict: "c03-d5310" } });
    expect([lineOf(taxed, "IA.exempt"), lineOf(taxed, "IA1040.18"), lineOf(taxed, "IA1040.19")]).toEqual(["0", "150", "30"]);
  });

  it("counts a spouse who is blind on a joint return, and only the filer's age and sight on a separate one", () => {
    const blind = golden("ia-joint-children", { p2: { isBlind: true } });
    expect([lineOf(blind, "IA.spouseBlind"), lineOf(blind, "IA1040.3b"), lineOf(blind, "IA1040.3d")]).toEqual(["1", "20", "220"]);
    const separate = golden("ia-married-filing-separately", { p2: { isBlind: true } });
    expect([lineOf(separate, "IA.spouseBlind"), lineOf(separate, "IA1040.3b")]).toEqual(["0", "0"]);
    expect(lineOf(separate, "IA1040.3b", "p2")).toBe("20");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and bank interest, single: no tax-exempt interest, no Form 1099-R, under 65, no dependants.
    const single = asked(golden("ia-single-wages-interest"));
    expect(single).toEqual(expect.arrayContaining(["iaSchoolDistrict", "iaCollegeSavings", "iaEstimatedPayments", "iaOtherAdditions", "iaOtherSubtractions", "iaOtherCredits"]));
    for (const id of ["iaExemptBondInterest", "iaExemptFundDividends", "iaHealthInsurance", "iaRetirementUnder55", "iaCollegeSavingsMore", "iaSpouseNetIncomeBelowZero", "iaSpousesApartDistricts"]) {
      expect(single, id).not.toContain(id);
    }
    // The school district is asked on an exempt return too: the IA 1040 prints its numbers whatever the tax.
    expect(asked(golden("ia-retirees-joint"))).toContain("iaSchoolDistrict");
    expect(asked(golden("ia-dependent-claimed-under-5000"))).toContain("iaSchoolDistrict");
    // Tax-exempt interest asks the part Iowa doesn't tax; 65 or older asks the health insurance premiums.
    expect(asked(golden("ia-senior-bond-interest"))).toEqual(expect.arrayContaining(["iaExemptBondInterest", "iaHealthInsurance"]));
    // A fund's exempt-interest dividends (Form 1099-DIV, box 12) ask the part Iowa doesn't tax, each spouse's own.
    expect(asked(golden("ia-dividends-fund"))).toContain("iaExemptFundDividends");
    expect([asked(golden("ia-joint-funds-capped")), asked(golden("ia-joint-funds-capped"), "p2")]).toEqual([expect.arrayContaining(["iaExemptFundDividends"]), expect.arrayContaining(["iaExemptFundDividends"])]);
    expect(asked(golden("ia-joint-children"))).not.toContain("iaExemptFundDividends");
    // A Form 1099-R under 55 asks R-IA1's question; at 55 it doesn't.
    expect(asked(golden("ia-pension-age-54"))).toContain("iaRetirementUnder55");
    expect(asked(golden("ia-pension-age-55"))).not.toContain("iaRetirementUnder55");
    // Contributions over $6,100 ask whether they were for more than one beneficiary.
    expect(asked(golden("ia-joint-children"))).toContain("iaCollegeSavingsMore");
    expect(asked(golden("ia-joint-children"), "p2")).not.toContain("iaCollegeSavingsMore");
  });

  it("takes College Savings Iowa contributions for more than one beneficiary as entered", () => {
    expect(lineOf(golden("ia-joint-children", { p1: { iaCollegeSavingsMore: true } }), "IAS1.14")).toBe("9000");
  });

  it("says a U.S. territory's bonds are among the interest Iowa doesn't tax (SUG-10842's ruling)", () => {
    expect(rules.questions.get("iaExemptBondInterest")!.help).toContain(
      "interest from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa and the Northern Mariana Islands, which federal law exempts from state tax",
    );
  });

  it("nets a fund's exempt-interest dividends from bonds Iowa doesn't tax off Schedule 1 line 2, each person's at most their own box 12 (IAC 701—302.52)", () => {
    // Iowa doesn't tax a fund's dividends from the bonds it doesn't tax held directly (tax check SUG-12519, revision 3 of
    // SUG-11015): the help no longer says Iowa taxes every one of them.
    const bond = rules.questions.get("iaExemptBondInterest")!.help!;
    expect(bond).not.toContain("every exempt-interest dividend");
    expect(bond).toContain("A fund's exempt-interest dividends (Form 1099-DIV, box 12) are asked on their own.");
    expect(bond).toContain("some Iowa Finance Authority program bonds");
    expect(rules.questions.get("iaExemptFundDividends")!.help).toContain(
      "bonds of Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands, or from the Iowa bonds IA 1040 Schedule 1 line 1 lists as exempt",
    );
    // ia-joint-funds-capped: $500 entered against $300 adds nothing; the spouse's $100 of $400 adds $300.
    const joint = golden("ia-joint-funds-capped");
    expect([lineOf(joint, "IA.ownFundAddition"), lineOf(joint, "IA.ownFundAddition", "p2"), lineOf(joint, "IAS1.2A"), lineOf(joint, "IAS1.2A", "p2")]).toEqual(["0", "300", "300", "0"]);
    // Without the answer, the fund's whole box 12 is added, as before.
    expect(lineOf(golden("ia-dividends-fund-territory", { p1: { iaExemptFundDividends: "0" } }), "IAS1.2A")).toBe("200");
  });

  it("refuses retirement income Iowa excludes before 55 on other grounds (R-IA1), the spouse's on a joint return too", () => {
    const reason =
      "Iowa excludes some retirement income received before 55 (a disabled person's, or a surviving spouse's or survivor's), and military retirement pay and railroad retirement at any age (IA 1040 Schedule 1, lines 4 and 7), which Taxi doesn't work out";
    refuses(golden("ia-pension-age-54", { p1: { iaRetirementUnder55: true } }), reason);
    expect(unhandled(golden("ia-pension-age-54"))).toEqual([]);
    // The spouse's IRA distribution at 38, on a joint return.
    const spouse = golden("ia-joint-children", { p2: { hasIraDistribution: true, iraBasis: false, indirectRollover: false, rothConversion: false, iaRetirementUnder55: true } });
    spouse.slips.push({ id: "p2-r-0", person: "p2", type: "RIRA", issuer: "Example Bank", boxes: { "1": "1000", "2A": "1000", "7A": "7" } });
    refuses(spouse, reason);
  });

  it("refuses other additions, subtractions and credits (R-IA2 to R-IA4), either spouse's on a joint return", () => {
    refuses(
      golden("ia-joint-children", { p2: { iaOtherAdditions: true } }),
      "Other Iowa additions (IA 1040 Schedule 1, lines 3, 10 and 11), such as a withdrawal from an Iowa 529, ABLE or FirstHome Iowa account not used for qualified expenses, aren't worked out by Taxi",
    );
    refuses(
      golden("ia-joint-children", { p1: { iaOtherSubtractions: true } }),
      "Other Iowa subtractions (IA 1040 Schedule 1, lines 2, 6, 8, 16 to 19), such as active duty military pay, the Iowa capital gain deduction (IA 100), the disability income exclusion (IA 2440), an Iowa ABLE or FirstHome Iowa contribution, or interest from U.S. obligations received through a fund, aren't worked out by Taxi",
    );
    refuses(
      golden("ia-joint-children", { p2: { iaOtherSubtractions: true } }),
      "Other Iowa subtractions (IA 1040 Schedule 1, lines 2, 6, 8, 16 to 19), such as active duty military pay, the Iowa capital gain deduction (IA 100), the disability income exclusion (IA 2440), an Iowa ABLE or FirstHome Iowa contribution, or interest from U.S. obligations received through a fund, aren't worked out by Taxi",
    );
    refuses(
      golden("ia-joint-children", { p2: { iaOtherCredits: true } }),
      "Other Iowa credits, such as the early childhood development credit, the volunteer firefighter, EMS and reserve peace officer credit, the fuel tax credit (IA 4136) or the credits on the IA 148 Tax Credits Schedule, aren't worked out by Taxi",
    );
    refuses(
      golden("ia-single-wages-interest", { p1: { iaOtherCredits: true } }),
      "Other Iowa credits, such as the early childhood development credit, the volunteer firefighter, EMS and reserve peace officer credit, the fuel tax credit (IA 4136) or the credits on the IA 148 Tax Credits Schedule, aren't worked out by Taxi",
    );
    // Exempt, the refusal is read all the same.
    refuses(
      golden("ia-retirees-joint", { p1: { iaOtherCredits: true } }),
      "Other Iowa credits, such as the early childhood development credit, the volunteer firefighter, EMS and reserve peace officer credit, the fuel tax credit (IA 4136) or the credits on the IA 148 Tax Credits Schedule, aren't worked out by Taxi",
    );
  });

  it("refuses health insurance premiums partly in the federal medical deduction (R-IA5)", () => {
    const reason =
      "Part of your health insurance premiums is in your federal medical deduction (Schedule A, line 1); Iowa's health insurance deduction then takes only a share of them (IA 1040 Schedule 1, line 15), which Taxi doesn't work out";
    const input = golden("ia-health-insurance-99999");
    expect(Number(lineOf(input, "IAS1.15"))).toBeGreaterThan(0);
    expect(unhandled(input)).toEqual([]);
    const itemized = (itemMedical: string) =>
      golden("ia-health-insurance-99999", {
        p1: {
          hasItemized: true,
          itemMedical,
          itemStateTax: "0",
          itemRealEstateTax: "0",
          itemPersonalPropertyTax: "0",
          itemMortgageOther: "0",
          itemCashGifts: "0",
          itemNoncashGifts: "0",
          itemizedNotTaken: "no",
        },
      });
    // Medical expenses on Schedule A line 1 (worked out even when the standard deduction is larger) on a return that
    // takes the standard deduction: no premium was "used as a deduction in the computation of federal taxable income"
    // ([EXP26] Schedule 1 line 15), so the whole of them is subtracted, as without the expenses (tax check SUG-12497,
    // point 10).
    const standard = itemized("3000");
    expect(lineOf(standard, "SA.1")).toBe("3000");
    expect(lineOf(standard, "US.itemizes")).toBe("0");
    expect(unhandled(standard)).toEqual([]);
    expect([lineOf(standard, "IAS1.15"), lineOf(standard, "IA1040.22"), lineOf(standard, "IA1040.32")]).toEqual(["4200", "1731", "769"]);
    // The federal return itemizes: part of the premiums is in its medical deduction.
    const medical = itemized("60000");
    expect(lineOf(medical, "SA.1")).toBe("60000");
    expect(lineOf(medical, "US.itemizes")).toBe("1");
    refuses(medical, reason);
  });

  /** A golden case's person preparing alone: the spouse and their forms taken out of the year, filing as the case does. */
  const alone = (name: string, change: (input: EngineInput) => void = () => {}) => {
    const input = golden(name);
    input.people = input.people.filter((each) => each.id === "p1");
    input.slips = input.slips.filter((slip) => slip.person === "p1");
    delete input.answers.p2;
    input.answers.p1 = { ...input.answers.p1, spouseNonresidentAlien: false, qualifiedOvertime: "0", spouseItemizes: false, separateSpouseBoxes: false };
    change(input);
    return input;
  };

  it("refuses a separate return whose spouse's income could change the low-income rules (R-IA6), but not with both returns in Taxi", () => {
    const reason =
      "Iowa's low-income exemption and alternate tax count your spouse's income too, even on separate returns (IA 1040 Step 2 and the Alternate Tax Worksheet, 41-145), and Taxi doesn't have it";
    // Both separate returns in Taxi: the other's net income is read for Step 2 (ia-married-filing-separately: $52,000).
    expect(lineOf(golden("ia-married-filing-separately"), "IA.spouseNetIncome")).toBe("52000");
    expect(unhandled(golden("ia-married-filing-separately"))).toEqual([]);
    expect(unhandled(golden("ia-separate-living-apart-eitc"))).toEqual([]);
    // The spouse's return not in Taxi, so neither their income nor their age: own net income of $20,000 is at or under
    // $24,000, the amount when a spouse is 65 or older, and the tax at the flat rate ($148) is more than the exemption
    // credits ($80).
    const wages = (amount: string) => (input: EngineInput) => {
      input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": amount, "3": amount, "5": amount, "16": amount } } : slip));
    };
    expect(lineOf(alone("ia-separate-living-apart-eitc"), "IA.netIncome")).toBe("20000");
    refuses(alone("ia-separate-living-apart-eitc"), reason);
    // $140,000: 4.3% of it over $32,000 ($4,644) is less than the tax ($4,708), with a spouse 65 or older and no income.
    expect([lineOf(alone("ia-married-filing-separately"), "IA.netIncome"), lineOf(alone("ia-married-filing-separately"), "IA.regular")]).toEqual(["140000", "4708"]);
    refuses(alone("ia-married-filing-separately"), reason);
    // $30,000 more: the alternate tax ($5,934) is more than the tax ($5,848) whoever the spouse is.
    const high = alone("ia-married-filing-separately", (input) => {
      input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": String(Number(slip.boxes["1"]) + 30000), "16": String(Number(slip.boxes["16"] ?? slip.boxes["1"]) + 30000) } } : slip));
    });
    expect([lineOf(high, "IA.netIncome"), lineOf(high, "IA.regular")]).toEqual(["170000", "5848"]);
    expect(unhandled(high)).not.toContain(reason);
    // $17,000 of wages: the tax at the flat rate ($34) is no more than the exemption credits ($80), so nothing can change.
    const low = alone("ia-separate-living-apart-eitc", wages("17000"));
    expect([lineOf(low, "IA.regular"), lineOf(low, "IA1040.3d")]).toEqual(["34", "80"]);
    expect(unhandled(low)).not.toContain(reason);
    // $400 of tuition for the 4-year-old: the tuition credit ($100) with the exemption credits ($80) is more than the tax.
    const tuition = alone("ia-separate-living-apart-eitc");
    tuition.family.dependants = tuition.family.dependants!.map((each) => ({ ...each, answers: { ...each.answers, iaTuition: "400" } }));
    expect(lineOf(tuition, "IA.regular")).toBe("148");
    expect(unhandled(tuition)).not.toContain(reason);
    expect(asked(tuition)).not.toContain("iaSpouseNetIncomeBelowZero");
    // A married head of household whose spouse isn't in the year: a spouse 65 or older would raise head of household's
    // amounts to $32,000 (41-145 line 2), and 4.3% of $60,000 over it ($1,204) is less than the tax ($1,362). With the
    // spouse in the year, their age is read: 66 makes it the alternate tax, 36 leaves the flat rate (the golden cases
    // ia-married-hoh-spouse-65 and ia-married-hoh-spouse-under-65), and neither is refused.
    refuses(golden("ia-married-hoh-lived-apart"), reason);
    // At 67 without a social security number, married and head of household: the alternate tax on own net income ($860)
    // is less than the tax ($980), which the spouse's income could change.
    const marriedHoh = golden("ia-hoh-65-itin-alternate-tax", {
      p1: { livedApartLastSixMonths: true, paidHalfOfHome: true, spouseNonresidentAlien: false, spouseItemizes: false, separateSpouseBoxes: false, partnerNotMarried: false },
    });
    marriedHoh.family = { ...marriedHoh.family, maritalStatus: "married", filingStatus: "separate" };
    expect([lineOf(marriedHoh, "US.marriedHoh"), lineOf(marriedHoh, "IAALT.4"), lineOf(marriedHoh, "IA.regular")]).toEqual(["1", "860", "980"]);
    refuses(marriedHoh, reason);
    // With the spouse in the year (no income), a head of household's alternate tax is on own net income alone (Iowa Code
    // 422.5(2)(b), (3)(b) combine incomes only for spouses filing separately): it is used, and nothing is refused.
    const together = structuredClone(marriedHoh);
    together.people.push({ id: "p2", name: "Robin Ford", role: "spouse", birthDate: "1990-05-05", province: "IA", residentAllYear: true });
    together.answers.p2 = { ...together.answers.p1, hasWages: false, paidHalfOfHome: false };
    expect([unhandled(together), lineOf(together, "IA.alternate"), lineOf(together, "IA1040.5")]).toEqual([[], "1", "860"]);
    expect(asked(together)).not.toContain("iaSpouseNetIncomeBelowZero");
  });

  it("asks a separate filer whose spouse's return isn't in Taxi whether the spouse's net income was below zero, where R-IA6 lets the return through and the tax is more than lines 8 and 9, and refuses on Yes or Not sure", () => {
    const reason =
      "Iowa's alternate tax counts your spouse's income too, even on separate returns (IA 1040 Step 2 and the Alternate Tax Worksheet, 41-145), and Taxi doesn't have it, which can lower your tax when your spouse's Iowa net income is below zero";
    const spouseIncome =
      "Iowa's low-income exemption and alternate tax count your spouse's income too, even on separate returns (IA 1040 Step 2 and the Alternate Tax Worksheet, 41-145), and Taxi doesn't have it";
    // ia-married-filing-separately's person preparing alone, with $200,000 of wages and no Iowa tax withheld (tax check
    // SUG-12400's point 2, the spouse not in Taxi; SUG-11015 revision 3, §8): 4.3% of $200,000 over $32,000 ($7,224) is no
    // less than the tax at the flat rate ($6,988), so R-IA6 lets it through, but a spouse's net income below zero would
    // lower the couple's alternate tax, and the filer's share of it, under the flat rate's.
    const high = (answer?: string) =>
      alone("ia-married-filing-separately", (input) => {
        setWages(input, "p1", "200000");
        if (answer !== undefined) input.answers.p1 = { ...input.answers.p1, iaSpouseNetIncomeBelowZero: answer };
      });
    expect([lineOf(high("no"), "IA.netIncome"), lineOf(high("no"), "IA.regular")]).toEqual(["200000", "6988"]);
    expect(asked(high())).toContain("iaSpouseNetIncomeBelowZero");
    // No: prepared at the flat rate, Iowa City's 4% surtax on line 18, the $1,500 of estimated payments.
    expect(unhandled(high("no"))).toEqual([]);
    expect(["IA1040.5", "IA1040.8", "IA1040.12", "IA1040.19", "IA1040.22", "IA1040.30", "IA1040.37"].map((id) => lineOf(high("no"), id))).toEqual(["6988", "40", "6948", "278", "7226", "1500", "5726"]);
    // Yes or Not sure: refused, once, and not printed.
    for (const answer of ["yes", "notSure"]) {
      refuses(high(answer), reason);
      expect(unhandled(high(answer)), answer).toEqual([reason]);
    }
    // Not asked where R-IA6 already refuses: the same return at $140,000.
    const low = alone("ia-married-filing-separately");
    expect([unhandled(low), asked(low)]).toEqual([[spouseIncome], expect.not.arrayContaining(["iaSpouseNetIncomeBelowZero"])]);
    // Nor where the exemption credits cover the tax: $17,000 of wages, $34 at the flat rate against $80.
    const covered = alone("ia-separate-living-apart-eitc", (input) => setWages(input, "p1", "17000"));
    expect([lineOf(covered, "IA.regular"), lineOf(covered, "IA1040.3d")]).toEqual(["34", "80"]);
    expect(asked(covered)).not.toContain("iaSpouseNetIncomeBelowZero");
    expect(unhandled(covered)).not.toContain(reason);
    // Nor of a married head of household (SUG-11015 §2: the exemption and alternate tax rest on own net income), with the
    // spouse in the year or, at $200,000, without them; nor of either spouse when both separate returns are in Taxi.
    const marriedHoh = golden("ia-married-hoh-lived-apart");
    setWages(marriedHoh, "p1", "200000");
    expect([lineOf(marriedHoh, "US.marriedHoh"), unhandled(marriedHoh)]).toEqual(["1", []]);
    for (const input of [marriedHoh, golden("ia-married-hoh-spouse-under-65"), golden("ia-married-hoh-spouse-65"), golden("ia-married-hoh-lived-apart")]) {
      expect(asked(input)).not.toContain("iaSpouseNetIncomeBelowZero");
    }
    for (const name of ["ia-married-filing-separately", "ia-separate-living-apart-eitc", "ia-separate-couple-65-under-32000"]) {
      for (const personId of ["p1", "p2"]) expect(asked(golden(name), personId), `${name} ${personId}`).not.toContain("iaSpouseNetIncomeBelowZero");
    }
  });

  /** A W-2's wages, in every box that holds them, and no state tax withheld. */
  const setWages = (input: EngineInput, personId: string, amount: string) => {
    input.slips = input.slips.map((slip) => (slip.person === personId && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": amount, "3": amount, "5": amount, "16": amount, "17": "0" } } : slip));
  };

  /**
   * A separate couple: no wages and this much of College Savings Iowa contributions (a net income below zero), the spouse
   * this much of wages and nothing else; both 65 or older, or both under 65.
   */
  const lossCouple = (savings: string, wages: string, at65: boolean) => {
    const input = golden("ia-married-filing-separately", { p1: { hasWages: false, iaCollegeSavings: savings, iaCollegeSavingsMore: true }, p2: { hasInterest: false } });
    if (at65) input.people = input.people.map((each) => ({ ...each, birthDate: each.id === "p1" ? "1959-03-03" : "1958-04-04" }));
    input.slips = input.slips.filter((slip) => slip.person !== "p1" && slip.type === "W2");
    setWages(input, "p2", wages);
    return input;
  };
  const seniors = (savings: string, wages: string) => lossCouple(savings, wages, true);

  it("works a separate couple's alternate tax on their combined net income, also at or under its amount (41-145 lines 1 to 6)", () => {
    // Both 65 or older, $5,000 and $25,000 of wages and nothing else: together $30,000, under $32,000, so line 3 of the
    // worksheet is below zero and the alternate tax is $0, less than the $276 at the flat rate of the one not exempt.
    const couple = golden("ia-married-filing-separately", { p2: { hasInterest: false } });
    couple.people = couple.people.map((each) => ({ ...each, birthDate: each.id === "p1" ? "1959-03-03" : "1958-04-04" }));
    couple.slips = couple.slips.filter((slip) => slip.type === "W2");
    setWages(couple, "p1", "5000");
    setWages(couple, "p2", "25000");
    expect([lineOf(couple, "IA.coupleNetIncome", "p2"), lineOf(couple, "IA.exempt", "p2"), lineOf(couple, "IA.regular", "p2")]).toEqual(["30000", "0", "276"]);
    expect([lineOf(couple, "IA.alternate", "p2"), lineOf(couple, "IA1040.5", "p2"), lineOf(couple, "IA.step5Box", "p2"), lineOf(couple, "IA1040.22", "p2")]).toEqual(["1", "0", "1", "0"]);
    expect(lineOf(couple, "IA.exempt")).toBe("1");
  });

  it("refuses a separate couple's alternate tax when one spouse's net income is below zero, which its share can't divide (41-145 lines 7 to 11)", () => {
    const reason =
      "On separate returns, Iowa divides the couple's alternate tax by each spouse's share of your combined net income (Alternate Tax Worksheet, 41-145, lines 7 to 11), which Taxi doesn't work out when one of you has a net income below zero";
    // No wages and $12,200 of College Savings Iowa contributions: net income -$12,200, the spouse's $52,000, together
    // $39,800. Its alternate tax ($1,131) is less than the two at the flat rate ($0 and $1,364), and a share of -30.7%
    // and 130.7% would put -$347 on one return and more than its flat-rate tax on the other.
    const loss = golden("ia-married-filing-separately", { p1: { hasWages: false, iaCollegeSavings: "12200", iaCollegeSavingsMore: true } });
    loss.slips = loss.slips.filter((slip) => slip.person !== "p1");
    expect([lineOf(loss, "IA.netIncome"), lineOf(loss, "IA.coupleNetIncome"), lineOf(loss, "IAALT.4")]).toEqual(["-12200", "39800", "1131"]);
    refuses(loss, reason);
    refuses(loss, reason, "p2");
    // Tax check SUG-12400, point 2: the one with the loss 66, the other $200,000 of wages. The couple's alternate tax, 4.3%
    // of $189,800 over $32,000 ($6,785), is less than the flat rate's on the $200,000 return ($7,064), and the share over 100%
    // would put more than that on it: both returns refused.
    const senior = golden("ia-married-filing-separately", { p1: { hasWages: false, iaCollegeSavings: "12200", iaCollegeSavingsMore: true } });
    senior.people = senior.people.map((each) => (each.id === "p1" ? { ...each, birthDate: "1960-05-05" } : each));
    senior.slips = senior.slips.filter((slip) => slip.person !== "p1");
    setWages(senior, "p2", "200000");
    expect([lineOf(senior, "IA.coupleNetIncome"), lineOf(senior, "IA.altThreshold"), lineOf(senior, "IAALT.4"), lineOf(senior, "IA.regular", "p2")]).toEqual(["189800", "32000", "6785", "7064"]);
    refuses(senior, reason);
    refuses(senior, reason, "p2");
    // The spouse at $140,000: the alternate tax ($5,001) is more than the flat rate's ($4,784), so it isn't used.
    const high = golden("ia-married-filing-separately", { p1: { hasWages: false, iaCollegeSavings: "12200", iaCollegeSavingsMore: true } });
    high.slips = high.slips.filter((slip) => slip.person !== "p1");
    setWages(high, "p2", "140000");
    expect([unhandled(high), unhandled(high, "p2")]).toEqual([[], []]);
    expect([lineOf(high, "IA1040.5"), lineOf(high, "IA1040.5", "p2")]).toEqual(["0", "4784"]);
    // Both 65 or older: a return the exemption takes uses no alternate tax, so it isn't refused. With $20,000 the spouse's
    // own $20,000 and the couple's $7,800 are under $24,000 and $32,000: both exempt.
    const exempt = seniors("12200", "20000");
    expect([lineOf(exempt, "IA.coupleNetIncome"), lineOf(exempt, "IA.exempt"), lineOf(exempt, "IA.exempt", "p2"), lineOf(exempt, "IA.regular", "p2")]).toEqual(["7800", "1", "1", "86"]);
    expect([unhandled(exempt), unhandled(exempt, "p2")]).toEqual([[], []]);
    expect([lineOf(exempt, "IA1040.22"), lineOf(exempt, "IA1040.22", "p2")]).toEqual(["0", "0"]);
  });

  it("works a separate couple's $0 alternate tax when one spouse's net income is below zero and the couple's is at or under its amount (41-145 lines 1 to 4)", () => {
    // Taxi Lead on SUG-12377 (card 2bbb4b21): the couple's net income counts the one below zero, as the exemption's test
    // does, so at or under the amount line 4 of the worksheet is $0, and so is each return's share of it, whatever the
    // share: nothing for the refusal to guard.
    const reason =
      "On separate returns, Iowa divides the couple's alternate tax by each spouse's share of your combined net income (Alternate Tax Worksheet, 41-145, lines 7 to 11), which Taxi doesn't work out when one of you has a net income below zero";
    // Both 65 or older, -$12,200 and $30,000: together $17,800, under $32,000. The $30,000 return isn't exempt ($30,000 is
    // over $24,000): its alternate tax is $0, less than the flat rate's, with Step 5's box checked; the other is exempt.
    const over = seniors("12200", "30000");
    expect([lineOf(over, "IA.coupleNetIncome", "p2"), lineOf(over, "IAALT.4", "p2"), lineOf(over, "IA.exempt", "p2"), lineOf(over, "IA.exempt")]).toEqual(["17800", "0", "0", "1"]);
    expect([unhandled(over), unhandled(over, "p2")]).toEqual([[], []]);
    expect(blockers(over).p2).not.toContain(reason);
    expect(Number(lineOf(over, "IA.regular", "p2"))).toBeGreaterThan(0);
    expect([lineOf(over, "IA.alternate", "p2"), lineOf(over, "IA1040.5", "p2"), lineOf(over, "IA.step5Box", "p2"), lineOf(over, "IA1040.22", "p2")]).toEqual(["1", "0", "1", "0"]);
    expect([lineOf(over, "IA1040.5"), lineOf(over, "IA1040.22")]).toEqual(["0", "0"]);
    // Both under 65, -$30,000 and $25,000: the couple's net income is below zero, so the share is 0 (no division) and the
    // alternate tax $0 on the $25,000 return, whose flat-rate tax is more than 0.
    const below = lossCouple("30000", "25000", false);
    expect([lineOf(below, "IA.coupleNetIncome", "p2"), lineOf(below, "IAALT.4", "p2"), lineOf(below, "IAALT.share", "p2"), lineOf(below, "IA.exempt", "p2")]).toEqual(["-5000", "0", "0", "0"]);
    expect([unhandled(below), unhandled(below, "p2")]).toEqual([[], []]);
    expect(Number(lineOf(below, "IA.regular", "p2"))).toBeGreaterThan(0);
    expect([lineOf(below, "IA.alternate", "p2"), lineOf(below, "IA1040.5", "p2"), lineOf(below, "IA.step5Box", "p2"), lineOf(below, "IA1040.22", "p2")]).toEqual(["1", "0", "1", "0"]);
    expect([lineOf(below, "IA.exempt"), lineOf(below, "IA1040.22")]).toEqual(["1", "0"]);
  });

  it("uses no alternate tax on a separate return without the spouse's net income in Step 2 (41-145)", () => {
    // At 67, filing separately with the spouse's return not in Taxi, $40,000 of wages and two children's tuition: the
    // credits ($140 and $1,000) are more than the tax, so R-IA6 lets it through, and line 5 is the tax at the flat rate.
    const alone = golden("ia-separate-living-apart-eitc");
    alone.people = alone.people.filter((each) => each.id === "p1").map((each) => ({ ...each, birthDate: "1959-10-10" }));
    alone.slips = alone.slips.filter((slip) => slip.person === "p1");
    delete alone.answers.p2;
    alone.answers.p1 = { ...alone.answers.p1, spouseNonresidentAlien: false, qualifiedOvertime: "0", spouseItemizes: false, separateSpouseBoxes: false };
    const child = alone.family.dependants![0]!;
    alone.family.dependants = [
      { ...child, birthDate: "2014-06-06", answers: { ...child.answers, iaTuition: "2000" } },
      { ...child, id: "d2", name: "Ren Ford", birthDate: "2016-06-06", answers: { ...child.answers, iaTuition: "2000" } },
    ];
    setWages(alone, "p1", "40000");
    expect(unhandled(alone)).toEqual([]);
    expect([lineOf(alone, "IA.regular"), lineOf(alone, "IA1040.11"), lineOf(alone, "IA.alternate"), lineOf(alone, "IA1040.5"), lineOf(alone, "IA.step5Box"), lineOf(alone, "IA1040.12")]).toEqual(["846", "1140", "0", "846", "0", "0"]);
    // Nor the low-income exemption, which needs the couple's net income too: $8,000 of wages is taxed (at $0, line 4 being
    // below zero), with the exemption credits on line 8, and the refund is the same.
    const low = golden("ia-separate-living-apart-eitc");
    low.people = low.people.filter((each) => each.id === "p1");
    low.slips = low.slips.filter((slip) => slip.person === "p1");
    delete low.answers.p2;
    low.answers.p1 = { ...low.answers.p1, spouseNonresidentAlien: false, qualifiedOvertime: "0", spouseItemizes: false, separateSpouseBoxes: false };
    setWages(low, "p1", "8000");
    expect(unhandled(low)).toEqual([]);
    expect([lineOf(low, "IA.netIncome"), lineOf(low, "IA.exempt"), lineOf(low, "IA.step5Box"), lineOf(low, "IA1040.5"), lineOf(low, "IA1040.8"), lineOf(low, "IA1040.12")]).toEqual(["8000", "0", "0", "0", "80", "0"]);
  });

  it("refuses a separate return whose spouse files as a married head of household where the couple's alternate tax would be used (41-145 lines 7 to 11)", () => {
    const reason =
      "On separate returns, Iowa's Alternate Tax Worksheet (41-145, lines 7 to 11) divides the couple's alternate tax between your two returns, which Taxi doesn't work out when your spouse files as head of household";
    // The spouse, 33, is head of household with $60,000 and pays the alternate tax on their own net income ($1,204, less
    // than the $1,362 at the flat rate). The filer, 66, has $3,000 of wages: no tax at the flat rate, but the couple's
    // alternate tax on $63,000 ($1,333) is less than the two flat-rate taxes added, and a 4.8% share of it would put $64 on
    // line 5. 41-145 divides it between two separate returns, and the spouse's isn't one: refused.
    const wages = golden("ia-married-hoh-spouse-65", { p2: { hasWages: true } });
    wages.slips.push({ id: "p2-w2", person: "p2", type: "W2", issuer: "Example Co", boxes: { "1": "3000", "2": "0", "3": "3000", "4": "186", "5": "3000", "6": "43.5", "15": "IA", "16": "3000", "17": "0" } });
    expect([lineOf(wages, "US.marriedHoh"), lineOf(wages, "US.separate", "p2"), lineOf(wages, "IA.regular", "p2"), lineOf(wages, "IAALT.4", "p2")]).toEqual(["1", "1", "0", "1333"]);
    refuses(wages, reason, "p2");
    expect([unhandled(wages), lineOf(wages, "IA1040.5")]).toEqual([[], "1204"]);
    // With no income of the filer's own, the share is 0 and so is the tax either way: the golden case, not refused.
    const none = golden("ia-married-hoh-spouse-65");
    expect([unhandled(none), unhandled(none, "p2")]).toEqual([[], []]);
    expect([lineOf(none, "IA1040.5", "p2"), lineOf(none, "IA1040.22", "p2")]).toEqual(["0", "0"]);
  });

  it("refuses spouses filing jointly who lived in different Iowa counties or school districts on December 31 (R-IA8), asked only where line 18 has tax", () => {
    const reason =
      "You and your spouse lived in different Iowa counties or school districts on December 31, and the Iowa Department of Revenue doesn't say which one a joint IA 1040 uses for the school district and EMS surtaxes (line 19), so Taxi doesn't prepare it";
    const apart = golden("ia-joint-children", { p1: { iaSpousesApartDistricts: true } });
    refuses(apart, reason);
    expect(unhandled(apart)).toEqual([reason]);
    // Every Iowa line from IA.exempt on isn't worked out.
    for (const id of ["IA.exempt", "IA1040.5", "IA1040.8", "IA1040.12", "IA1040.18", "IA1040.19", "IA1040.20", "IA1040.22", "IA1040.31a", "IA1040.32", "IA1040.37"]) {
      expect(lineOf(apart, id), id).toBeNull();
    }
    // No gives the golden case's lines.
    expect([unhandled(golden("ia-joint-children")), lineOf(golden("ia-joint-children"), "IA1040.22")]).toEqual([[], "2322"]);
    // Asked of the person preparing a joint return whose line 18 would be over $0 before the refusals: the six golden cases
    // with tax there answer No, and the spouse is never asked.
    for (const name of ["ia-care-line-4-89999", "ia-care-line-4-90000", "ia-health-insurance-99999", "ia-health-insurance-100000", "ia-itemized-joint", "ia-joint-children"]) {
      expect(asked(golden(name)), name).toContain("iaSpousesApartDistricts");
      expect(asked(golden(name), "p2"), name).not.toContain("iaSpousesApartDistricts");
    }
    // Not where line 18 is $0 (ia-retirees-joint, exempt), nor on any single, separate, head of household or surviving
    // spouse return.
    expect(asked(golden("ia-retirees-joint"))).not.toContain("iaSpousesApartDistricts");
    const others = readdirSync(join(APP_ROOT, "test/golden/us-2026")).filter((file) => file.startsWith("ia-") && file.endsWith(".json")).map((file) => file.replace(/\.json$/, "")).filter((name) => golden(name).family.filingStatus !== "joint");
    expect(others.length).toBeGreaterThan(20);
    for (const name of others) for (const person of golden(name).people) expect(asked(golden(name), person.id), `${name} ${person.id}`).not.toContain("iaSpousesApartDistricts");
  });

  it("refuses foreign tax paid, a fund's too (R-IA7)", () => {
    const reason = "Iowa gives a credit for tax paid to a foreign country, a fund's too (form IA 130, Iowa Out-of-State Tax Credit), which Taxi doesn't work out";
    const input = golden("ia-dividends-fund");
    input.slips = input.slips.map((slip) => (slip.type === "DIV" ? { ...slip, boxes: { ...slip.boxes, "7": "45" } } : slip));
    refuses(input, reason);
    // A bank's foreign tax on interest (Form 1099-INT, box 6).
    const interest = golden("ia-single-wages-interest");
    interest.slips = interest.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "6": "10" } } : slip));
    refuses(interest, reason);
  });

  it("refuses Canada's tax on income from Canada, which Iowa may credit (IA 130), a joint spouse's too, but not untaxed income from Canada", () => {
    const reason = "Canada's tax on income from Canada may be credited on your Iowa return (form IA 130, Iowa Out-of-State Tax Credit), which Taxi doesn't work out";
    // The gate's Yes and the card under Income from Canada (SUG-11455), with nothing in it but the amounts given.
    const card = (input: EngineInput, amounts: Answers, personId = "p1"): EngineInput => ({
      ...input,
      answers: {
        ...input.answers,
        [personId]: {
          ...input.answers[personId],
          hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
          canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
          canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false, ...amounts,
        },
      },
    });
    const foreign = "Iowa gives a credit for tax paid to a foreign country, a fund's too (form IA 130, Iowa Out-of-State Tax Credit), which Taxi doesn't work out";
    const single = golden("ia-single-wages-interest");
    // Interest paid in Canada with no Canadian tax reaches line 2 through federal taxable income, and nothing is refused.
    const untaxed = card(single, { canadianInterest: "1000" });
    expect(Number(lineOf(untaxed, "IA1040.2"))).toBe(Number(lineOf(single, "IA1040.2")) + 1000);
    expect(unhandled(untaxed)).toEqual([]);
    // Canada's 15% on $8,000 of dividends, with $9,000 of wages: federal taxable income is $0, so the federal credit uses
    // none of it (Schedule 3 line 1, which R-IA7 reads, is $0), and Iowa's tax at the flat rate is $39.
    const low = card(single, { canadianDividends: "8000", canadianQualifiedDividends: "8000", canadianInvestmentTax: "1200" });
    setWages(low, "p1", "9000");
    expect([lineOf(low, "S3.1"), lineOf(low, "IA.regular")]).toEqual(["0", "39"]);
    refuses(low, reason);
    expect(unhandled(low)).toEqual([reason]);
    // Where the federal credit uses some of it, R-IA7 refuses the return, and says so once.
    const credited = card(single, { canadianDividends: "2000", canadianQualifiedDividends: "2000", canadianInvestmentTax: "300" });
    expect(Number(lineOf(credited, "S3.1"))).toBeGreaterThan(0);
    expect(unhandled(credited)).toEqual([foreign]);
    // On a joint return, the spouse's Canadian wages taxed by Canada, with the federal credit using none of it.
    const joint = golden("ia-joint-children");
    expect(unhandled(joint)).toEqual([]);
    const spouse = card(joint, { canadianWages: "12000", canadianWagesTax: "1500" }, "p2");
    setWages(spouse, "p1", "10000");
    setWages(spouse, "p2", "10000");
    expect(lineOf(spouse, "S3.1")).toBe("0");
    refuses(spouse, reason);
    expect(unhandled(spouse)).toEqual([reason]);
  });

  it("refuses what every state's return refuses, in Iowa's words", () => {
    const partYear = golden("ia-single-wages-interest", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Iowa all of 2026: you file Form IA 1040 with Form IA 126, which Taxi doesn't prepare"]);
    refuses(partYear, "You didn't live in Iowa all of 2026: you file Form IA 1040 with Form IA 126, which Taxi doesn't prepare");
    // Wages for Nebraska, with Iowa's reciprocity agreement (with Illinois) named.
    const otherState = golden("ia-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NE" } } : slip));
    refuses(
      otherState,
      "A form shows wages, or state tax withheld, for a state other than Iowa, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (form IA 130, Iowa Out-of-State Tax Credit) on your Iowa return, or what Iowa's reciprocity agreements with other states change",
    );
    // Spouses filing jointly, one of them in Nebraska on December 31.
    const twoStates = golden("ia-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.id === "p2" ? { ...each, province: "NE" } : each));
    refuses(
      twoStates,
      "One of you lived in another state on December 31: with a joint federal return, your Iowa return is then Form IA 1040 with Form IA 126, or a return apart from your spouse's, which Taxi doesn't prepare",
    );
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(iowa, stateJoint(iowa, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("ia-single-wages-interest"))[0]).toBe(iowa.toDo.alone);
    expect(toDo(golden("ia-joint-children"))[0]).toBe(iowa.toDo.joint);
    for (const text of [iowa.toDo.alone, iowa.toDo.joint, iowa.mail, iowa.finish, iowa.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(iowa.toDo.alone).toContain("Include a copy of your federal return, and the W-2s and 1099s that show Iowa tax withheld");
    expect(iowa.mail).toContain("April 30, 2027");
    expect(iowa.mail).toContain("Iowa Income Tax Document Processing, PO Box 9187, Des Moines IA 50306-9187");
    expect(iowa.mail).toContain('the IA 1040V voucher and a check payable to "Iowa Department of Revenue"');
    expect(iowa.mail).toContain("There is no extension to ask for");
    expect(iowa.disclosures).toContain("Form IA 2210");
    // No caution: IAC 701—8.3(2)(a) lets an exact copy of IDR's form be used without its approval (SUG-11015 §9.1).
    for (const text of [iowa.finish, iowa.mail]) expect(text).not.toContain("hasn't confirmed whether a return printed this way");
  });

  it("says when Iowa doesn't require the return, and files it all the same", () => {
    // Exempt returns whose federal return is required are required: a claimed dependant with $3,900 of Iowa taxable
    // income (someone who can be claimed counts as required: Colorado's federal test), and a retired couple with $76,400
    // of gross income, over Chart A's $35,500.
    for (const name of ["ia-dependent-claimed-under-5000", "ia-retirees-joint"]) {
      const evaluation = new Evaluation(rules, golden(name));
      expect([evaluation.line("p1", "IA.exempt").value?.toString(), evaluation.line("p1", "IA.required").value?.toString()], name).toEqual(["1", "1"]);
    }
    // At 65 without a social security number, $15,000 of wages: net income under $24,000, and gross income under Chart
    // A's $18,150.
    const low = golden("ia-single-65-itin-24000");
    low.slips = low.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "15000", "3": "15000", "5": "15000", "16": "15000" } } : slip));
    const exempt = new Evaluation(rules, low);
    for (const [id, value] of [["IA.netIncome", "15000"], ["IA.exempt", "1"], ["IA.federalRequired", "0"], ["IA.required", "0"]]) expect(exempt.line("p1", id!).value?.toString(), id).toBe(value);
    expect(notesOf(rules, exempt, "p1", "finish").join("\n")).toContain("Iowa's filing requirement doesn't ask you to file Form IA 1040 for 2026: Taxi prepared it all the same");
    // Taxed returns are required.
    for (const name of ["ia-single-wages-interest", "ia-joint-children", "ia-freelancer-single", "ia-hoh-65-itin-alternate-tax"]) {
      expect(new Evaluation(rules, golden(name)).line("p1", "IA.required").value?.toString(), name).toBe("1");
    }
    expect(notesOf(rules, new Evaluation(rules, golden("ia-single-wages-interest")), "p1", "finish").join("\n")).not.toContain("Iowa's filing requirement doesn't ask you");
  });
});
