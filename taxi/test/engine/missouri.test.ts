import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { byHandList, byHandWhere, byHandWrite } from "../../src/app/shared/engine/by-hand.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { compiledRulesFor, rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";

// Missouri's 2026 resident return (rules/us/2026/states/mo/, SUG-12187, from SUG-9745's figures): what its golden cases
// don't show. Each of Missouri's own refusals (R-MO1 to R-MO8) stops the printing, the person's and, on a combined return,
// the spouse's; the filing requirement holds at its edges; a combined return splits federal AGI by each spouse's own income
// and taxes each share on its own; its questions are asked only where they change the return, the two status answers
// Chengjun Yuan approved (SUG-12186) among them; and its six forms are listed, never drawn on.

const rules = rulesFor("us", 2026)!;
const missouri = rules.states.find((state) => state.code === "MO")!;
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case's input with a person's birth date changed. */
function born(input: EngineInput, personId: string, birthDate: string): EngineInput {
  return { ...input, people: input.people.map((person) => (person.id === personId ? { ...person, birthDate } : person)) };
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

/** Missouri's forms the person's return lists, each with its entries: where (without its page), and what to type. */
function listedForms(input: EngineInput, personId = "p1") {
  const evaluation = new Evaluation(rules, input);
  const filled = fillForms(rules, evaluation, personId, personalFacts(input, personId));
  return Object.fromEntries(
    byHandList(filled)
      .filter((form) => form.form.url.includes("dor.mo.gov"))
      .map((form) => [form.form.id, Object.fromEntries(form.rows.map((row) => [byHandWhere(row, "en").replace(/^Page \d+, /, ""), byHandWrite(row, "en")]))]),
  );
}

/** The tax (line 36), which a refusal leaves unworked, and the balance from it. */
const STOPPED = ["MO1040.36", "MO1040.49", "MO1040.53", "MO1040.54", "MO1040.56"];

describe("Missouri's 2026 return (Form MO-1040)", () => {
  it("is prepared beside the federal return for a Missouri resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("mo-single-wages"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Missouri", "183", "0"],
    ]);
    expect(evaluation.line("p1", "MO.net").value?.toString()).toBe("183");
    // Living in Kansas: Kansas's return, but no Missouri return, and no Missouri question asked.
    const kansas = golden("mo-single-wages");
    kansas.people = kansas.people.map((each) => ({ ...each, province: "KS" }));
    kansas.slips = kansas.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "KS" } } : slip));
    const elsewhere = new Evaluation(rules, kansas).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal", "Kansas"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("mo"))).toEqual([]);
  });

  it("puts a combined MO-1040 on the return of the person preparing, the spouse's amounts in column S", () => {
    const evaluation = new Evaluation(rules, golden("mo-joint-children"));
    expect(evaluation.line("p1", "MO1040.1S").value?.toString()).toBe("30000");
    expect(evaluation.line("p2", "MO.return").value?.toString()).toBe("0");
    for (const id of ["MO1040.1Y", "MO1040.6", "MO1040.36", "MO1040.53"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Missouri");
  });

  it("taxes each spouse's share on its own at the Tax Chart, which a couple with unequal incomes pays less on", () => {
    // mo-joint-children: line 26 $87,543 split 75% and 25% (SUG-9745 §10.3): $65,657 and $21,886, taxed $2,905 and $848.
    const input = golden("mo-joint-children");
    expect([lineOf(input, "MO1040.7Y"), lineOf(input, "MO1040.7S")]).toEqual(["75", "25"]);
    expect([lineOf(input, "MO1040.27Y"), lineOf(input, "MO1040.27S")]).toEqual(["65657", "21886"]);
    expect([lineOf(input, "MO1040.30Y"), lineOf(input, "MO1040.30S")]).toEqual(["2905", "848"]);
    expect(lineOf(input, "MO1040.36")).toBe("3753");
    // The whole of line 26 on one chart would be $263 + 4.7% of $78,107 = $3,934.03: each share's own brackets save $181.
    expect(Math.round(263 + 0.047 * (87543 - 9436))).toBe(3934);
  });

  it("gives line 1 to the other spouse when one spouse's own federal income is negative", () => {
    // mo-joint-children without the spouse's W-2, and a $5,000 loss on the spouse's own 1099-B: the joint return takes
    // $3,000 of it (line 7a), all the spouse's, so the spouse's separate federal AGI is -$3,000: $0 on line 1S, and the
    // whole joint AGI on line 1Y ([I] p. 6, the table there).
    const input = golden("mo-joint-children", { p2: { hasWages: false, hasBrokerSales: true } });
    input.slips = [
      ...input.slips.filter((slip) => !(slip.person === "p2" && slip.type === "W2")),
      { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "1000", "1E": "6000" } },
    ];
    expect(lineOf(input, "F1040.7a")).toBe("-3000");
    expect(lineOf(input, "MO.spouseShare")).toBe("-3000");
    expect(lineOf(input, "MO1040.1S")).toBe("0");
    expect(lineOf(input, "MO1040.1Y")).toBe(lineOf(input, "MO.agi"));
    expect(lineOf(input, "MO1040.1Y")).toBe("87000");
    expect([lineOf(input, "MO1040.7Y"), lineOf(input, "MO1040.7S")]).toEqual(["100", "0"]);
    // Line 1S's $0 is listed, as the form asks ("enter $0 on Line 1Y or Line 1S for the spouse with negative separate FAGI").
    expect(listedForms(input).MO1040!["Line 1S, federal adjusted gross income (spouse)"]).toBe("0");
  });

  it("subtracts on MO-A line 18 no more than the federal return's capital gain, when the spouses' gains and losses go opposite ways", () => {
    // MO-A line 18 subtracts "100 percent of your federally reported capital gains" (Form 1040 line 7a), $0 for a loss
    // ([I] p. 16). mo-capital-gains-joint's $26,000 is the person preparing's; a spouse's own loss can leave the joint
    // return a loss, or a smaller gain, and the two columns still subtract only that.
    const withSpouseSale = (cost: string): EngineInput => {
      const input = golden("mo-capital-gains-joint", { p2: { hasBrokerSales: true } });
      return { ...input, slips: [...input.slips, { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "10000", "1E": cost } }] };
    };
    const loss = withSpouseSale("40000");
    expect(lineOf(loss, "F1040.7a")).toBe("-3000");
    expect([lineOf(loss, "MOA.18Y"), lineOf(loss, "MOA.18S")]).toEqual(["0", "0"]);
    const gain = withSpouseSale("20000");
    expect(lineOf(gain, "F1040.7a")).toBe("16000");
    expect([lineOf(gain, "MOA.18Y"), lineOf(gain, "MOA.18S")]).toEqual(["16000", "0"]);
    // The gain on the spouse's side: their column subtracts it, up to the joint gain.
    const spouseGain = golden("mo-capital-gains-joint", { p1: { hasBrokerSales: false, hasDividends: false }, p2: { hasBrokerSales: true } });
    spouseGain.slips = [
      ...spouseGain.slips.filter((slip) => slip.person !== "p1" || slip.type === "W2"),
      { id: "p1-b-9", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "10000", "1E": "14000" } },
      { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "30000", "1E": "20000" } },
    ];
    expect(lineOf(spouseGain, "F1040.7a")).toBe("6000");
    expect([lineOf(spouseGain, "MOA.18Y"), lineOf(spouseGain, "MOA.18S")]).toEqual(["0", "6000"]);
  });

  it("puts the spouse's own pension from a nonqualified plan, in their W-2's box 1, in column S", () => {
    // mo-joint-children, with $10,000 of the spouse's $30,000 of W-2 wages a nonqualified plan's pension (box 11, which
    // Schedule 1 line 8t takes): still the spouse's own income on the worksheet for line 1 ([I] p. 7, "Schedule 1 income").
    const input = golden("mo-joint-children");
    input.slips = input.slips.map((slip) => (slip.id === "p2-w2-0" ? { ...slip, boxes: { ...slip.boxes, "11": "10000", NQ: "10000" } } : slip));
    expect(lineOf(input, "S1.8t")).toBe("10000");
    expect([lineOf(input, "MO1040.1Y"), lineOf(input, "MO1040.1S")]).toEqual(["90000", "30000"]);
    expect([lineOf(input, "MO1040.7Y"), lineOf(input, "MO1040.7S")]).toEqual(["75", "25"]);
  });

  it("takes income from Canada from the federal return, the spouse's in column S, and credits none of Canada's tax (SUG-11455)", () => {
    // Someone in Missouri all year answers the federal return's gate (#198), and Missouri starts from federal AGI. A
    // Canadian employer's pay and interest paid in Canada are the spouse's own wages and interest on the worksheet for line
    // 1 ([I] p. 7): mo-joint-children's couple, with $4,000 more of the spouse's pay from a Canadian employer and $500 of
    // interest paid in Canada, neither of which Canada taxes (treaty Articles XV(2)(a) and XI(1)): line 1a $124,000, line 2b
    // $500, line 1S $34,500, and 5% of the $5,683 of federal tax.
    const canadian = {
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianWages: "4000", canadianWagesTax: "0", canadianInterest: "500",
      canadianDividends: "0", canadianQualifiedDividends: "0", canadianInvestmentTax: "0", canadianWagesWorkInUs: "no",
      hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
    };
    const couple = golden("mo-joint-children", { p2: canadian });
    expect(["F1040.1a", "F1040.2b", "MO1040.1Y", "MO1040.1S", "MO1040.9", "MO1040.12", "MO1040.13", "MOSCOPE.return"].map((id) => lineOf(couple, id)))
      .toEqual(["124000", "500", "90000", "34500", "5683", "5", "284", "0"]);
    // Missouri credits tax paid to another state only, not to Canada (RSMo 143.081.1), and line 10 adds back the federal
    // foreign tax credit (Schedule 3 line 1). So where line 9's floor at $0 doesn't bind, as here, Canada's tax changes
    // nothing: mo-single-wages with $15,000 of a Canadian employer's pay and $2,000 of Canadian tax, of which Form 1116
    // credits $1,206.76, gives line 11's $4,435, its 15% ($665) and the tax ($1,622), as without the tax, and no refusal.
    const own = { ...canadian, canadianWages: "15000", canadianInterest: "0", w2WagesWorkInCanada: "0", foreignLossAccount: false };
    for (const [canadianWagesTax, credit, line9, line10] of [["2000", "1206.76", "3228", "1207"], ["0", "0", "4435", "0"]] as const) {
      const single = golden("mo-single-wages", { p1: { ...own, canadianWagesTax } });
      expect(["S3.1", "MO1040.9", "MO1040.10", "MO1040.11", "MO1040.13", "MO1040.36", "MOSCOPE.return"].map((id) => lineOf(single, id)), canadianWagesTax)
        .toEqual([credit, line9, line10, "4435", "665", "1622", "0"]);
      expect(unhandled(single)).toEqual([]);
    }
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("mo-single-wages"));
    // No tax-exempt interest, dividends, pension or social security: none of their questions.
    for (const id of ["moExemptInterest", "moUsGovDividends", "moMilitaryRetirement", "moPublicPension", "moSsPremiums", "moPremiumsInMedical"]) {
      expect(single, id).not.toContain(id);
    }
    // Within the owners' $42,200 limit ($40,120 of Missouri AGI, single): the home is asked, and nothing else of the credit
    // until it is rented or owned. Over every limit ($120,000, combined), not even the home.
    expect(single).toContain("moHome");
    const combined = asked(golden("mo-joint-children"));
    for (const id of ["moHome", "moRent", "moRentKind", "moPropertyTax", "moVeteranBenefits", "moPublicAssistance", "moPtsOtherIncome", "livedApartAllYear"]) {
      expect(single.filter((each) => each !== "moHome"), id).not.toContain(id);
      expect(combined, id).not.toContain(id);
    }
    for (const id of ["moOtherAdditions", "moOtherSubtractions", "moOtherDeductions", "moOtherCredits", "moOtherPremiums", "mo529", "moAble", "moEstimatedPayments"]) {
      expect(single, id).toContain(id);
    }
    expect(asked(golden("mo-senior-blind-interest"))).toContain("moExemptInterest");
    expect(asked(golden("mo-public-pension-cap"))).toEqual(expect.arrayContaining(["moMilitaryRetirement", "moPublicPension", "moSsPremiums"]));
    // A renter within the limits is asked what was rented, and an owner the real estate tax, not the rent.
    expect(asked(golden("mo-ptc-senior-renter"))).toEqual(expect.arrayContaining(["moHome", "moRent", "moRentKind", "moPublicAssistance"]));
    expect(asked(golden("mo-ptc-senior-renter"))).not.toContain("moPropertyTax");
    expect(asked(golden("mo-ptc-owners-joint"))).toContain("moPropertyTax");
    expect(asked(golden("mo-ptc-owners-joint"))).not.toContain("moRent");
    // No social security, and no home rented or owned: neither status answer (SUG-12186).
    for (const id of ["moSsDisability", "moPtcQualifies"]) expect(single, id).not.toContain(id);
  });

  it("asks for every U.S. territory's bonds among those MO-A line 1 doesn't add, and adds other states' (incident SUG-10842)", () => {
    const question = rules.questions.get("moExemptInterest")!;
    // Line 1 adds what 26 U.S.C. 103 excludes but a territory's bonds as far as federal law exempts them from Missouri's
    // tax (RSMo 143.121.2(2), 3(1)): American Samoa's only from October 17, 2004, and its industrial development bonds
    // (48 USC 1670(b); Pub. L. 108-326, section 2). Its other bonds are added, as other states' are (SUG-12556, M6).
    const territories =
      "Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa (bonds issued after October 16, 2004, and its industrial development bonds)";
    expect(question.ask).toContain(`bonds of Missouri or its cities, counties and districts, or of ${territories}`);
    expect(question.help).toContain(territories);
    expect(question.help).toContain("including that share of a fund's exempt-interest dividends");
    expect(question.help).toContain(
      "Missouri adds back the rest on Form MO-A, line 1: the interest on bonds of other states and their cities, counties and districts, and on American Samoa's other bonds",
    );

    // $1,000 of tax-exempt interest, on a 1099-INT (box 8) or, for a fund, a 1099-DIV (box 12), and the answer given.
    const added = (box: "8" | "12", answer: string) => {
      const input = golden("mo-senior-blind-interest", { p1: { moExemptInterest: answer, hasDividends: box === "12" } });
      input.slips =
        box === "8"
          ? [input.slips[0]!, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Securities", boxes: { "8": "1000" } }]
          : [input.slips[0]!, { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Harbor Funds", boxes: { "12": "1000" } }];
      expect(asked(input)).toContain("moExemptInterest");
      return [lineOf(input, "MOA.1Y"), lineOf(input, "MOA.7Y")];
    };
    // Taxi reads only the answer, not who issued each bond, so these check what the answer the help asks for adds; the
    // wording above is what keeps a territory's bonds out. Northern Mariana Islands bonds (the Covenant, section 607(a)),
    // all of it: nothing added.
    expect(added("8", "1000")).toEqual(["0", "0"]);
    // $700 from an American Samoa bond issued in 2005, and $300 from an Illinois bond: the $300 added.
    expect(added("8", "700")).toEqual(["300", "300"]);
    // A fund's exempt-interest dividends, $400 of them from Puerto Rico's bonds and $600 from other states': $600 added.
    expect(added("12", "400")).toEqual(["600", "600"]);
    // Another state's bond: all of it added.
    expect(added("8", "0")).toEqual(["1000", "1000"]);
    // An American Samoa general obligation bond issued in 2001, $1,000 of interest, which the help leaves out of the
    // answer: all of it added (the tax check's case): line 6 $31,000, line 26 $10,704, the tax $323 ($263 + 4.7% of
    // $1,268) and the refund $277.
    const samoa = golden("mo-senior-blind-interest", { p1: { moExemptInterest: "0" } });
    samoa.slips = [samoa.slips[0]!, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Harbor Securities", boxes: { "8": "1000" } }];
    expect(["MOA.1Y", "MO1040.6", "MO1040.26", "MO1040.36", "MO1040.53"].map((id) => lineOf(samoa, id))).toEqual(["1000", "31000", "10704", "323", "277"]);
  });

  it("leaves a 100% service-connected disability out of the veterans' payments (MO-PTS line 5)", () => {
    // [I] p. 18, line 5: all of the veteran's payments and benefits, also for a veteran rated under 100% who can't work
    // because of impairments entirely from military service; a surviving spouse receiving social security includes them.
    const help = rules.questions.get("moVeteranBenefits")!.help!;
    expect(help).toContain("Leave them all out for a veteran 100% disabled entirely as a result of military service");
    expect(help).toContain("or less than 100% disabled but unable to do any substantial gainful work because of impairments resulting entirely from military service");
    expect(help).toContain("A surviving spouse receiving social security whose late spouse was 100% disabled as a result of military service includes them all");
    expect(rules.lines.get("MOPTS.5")!.source).toContain("or unable to engage in substantial gainful activity because of impairments resulting entirely from it");
    // RSMo 135.010(5)(a) also leaves out the payments of "a spouse of a one hundred percent service-connected, disabled
    // veteran", while the veteran lives; [I] p. 18 has a surviving spouse include them (SUG-12613, M15 and its nit).
    expect(help).toContain("and leave out your own too when your spouse is such a veteran (not after your spouse's death: a surviving spouse includes them)");
    expect(help).toContain("On a combined return, include your spouse's, by the same rules");
    expect(rules.lines.get("MOPTS.5")!.source).toContain("all of them for a surviving spouse receiving social security");
    expect(rules.lines.get("MOPTS.5")!.source).toContain("RSMo 135.010(5)(a)");
  });

  it("asks a mobile home's personal property tax with the real estate tax, and names Form 948 (MO-PTS line 11)", () => {
    // [I] p. 19, line 11: a mobile home classified as personal property claims its tax, with the Assessor's Certification.
    const question = rules.questions.get("moPropertyTax")!;
    expect(question.ask).toBe("Real estate tax you paid for 2026 on your home (for a mobile home taxed as personal property, its tax)");
    expect(question.help).toContain("nor the tax on vehicles and other items on a personal property tax receipt");
    expect(question.help).toContain("your county assessor fills in the Assessor's Certification (Form 948)");
    expect(question.help).toContain("Form 948 goes with the receipt");
    const note = missouri.notes!.find((each) => each.line === "MO.ptcFiled")!.text;
    expect(note).toContain("for a mobile home taxed as personal property, its paid personal property tax receipt, with Form 948");
    // [I] p. 19, line 11 and Form 948: on more than five acres only the home and up to five acres count, Form 948's line 6
    // (its line 4 for a mobile home), and service charges are left out like penalties (SUG-12613, M14 and M17).
    expect(question.help).toContain("For a home on more than five acres, only the tax on the home and up to five acres used for it counts");
    expect(question.help).toContain("enter its line 6, less any part for business use");
    expect(question.help).toContain("For a mobile home taxed as personal property, enter line 4 of its mobile home section");
    expect(question.help).toContain("Not special assessments (such as a sewer lateral), penalties, service charges or interest");
    expect(note).toContain("with the Assessor's Certification, Form 948, for a home on more than five acres");
    // One Form MO-CRP for each rented home ([I] p. 19, line 12), and the spouse's documents when the spouse's age
    // qualifies a claim that isn't combined (qualification A, RSMo 135.010(1)).
    expect(note).toContain("one Form MO-CRP for each home you rented: Taxi's list gives their rent together, so write each home's own on its form");
    expect(note).toContain("SSA-1099 (your spouse's too, when your spouse's age qualifies you)");
    expect(missouri.toDo!.alone).toContain("on Form MO-PTS, your date of birth (and your spouse's, when your spouse's age qualifies you)");
  });

  it("asks the person preparing a combined return for both spouses' amounts where the return's own line reads one answer", () => {
    // Lines 16 and 17 and the property tax credit read the person preparing's answers alone on a combined return.
    for (const id of ["moLtcPremiums", "moLtcInMedical", "moHealthSharing", "moPropertyTax", "moVeteranBenefits", "moPtsOtherIncome", "moPublicAssistance"]) {
      expect(rules.questions.get(id)!.help, id).toMatch(/on a combined return/i);
    }
    expect(asked(golden("mo-ptc-owners-joint"), "p2")).not.toContain("moPropertyTax");
    // Filing separately, a spouse who lived apart all year isn't in the household (R-MO7): the help says the spouse's
    // public assistance counts only on a combined return.
    expect(rules.questions.get("moPublicAssistance")!.help).not.toMatch(/^What you, your spouse/);
  });

  // Figures §8, R-MO1 to R-MO4: each stops the printing, the person's own and, on a combined return, the spouse's.
  const refusals: [string, string, string][] = [
    ["R-MO1", "moOtherAdditions", "You have a Missouri addition to income Taxi doesn't work out (Form MO-A, Part 1, lines 2 to 6), so Taxi doesn't prepare your Missouri Form MO-1040"],
    ["R-MO2", "moOtherSubtractions", "You have a Missouri subtraction from income Taxi doesn't work out (Form MO-A, Part 1, lines 9, 11, 14 or 16), so Taxi doesn't prepare your Missouri Form MO-1040"],
    ["R-MO3", "moOtherDeductions", "You claim a Missouri deduction Taxi doesn't work out (Form MO-1040, line 21 or 24), so Taxi doesn't prepare your Missouri Form MO-1040"],
    ["R-MO4", "moOtherCredits", "You claim a Missouri credit on Form MO-TC, which Taxi doesn't prepare, so Taxi doesn't prepare your Missouri Form MO-1040"],
  ];
  for (const [id, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a combined return, and stops the printing`, () => {
        const before = golden("mo-joint-children");
        expect(unhandled(before)).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = golden("mo-joint-children", { [who]: { [question]: true } });
        expect(unhandled(input)).toEqual([words]);
        // The combined return is the person preparing's, so neither spouse's printing goes on: the spouse's says so too.
        expect(blockers(input).p1).toContain(words);
        expect(blockers(input).p2).toContain(`Spouse: ${words}`);
        for (const line of STOPPED) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("refuses a federal return that gives back refundable credits on Schedule 3-A with an earned income credit (R-MO5)", () => {
    const input = golden("mo-public-benefit-eic-refused");
    const reason =
      "Your federal return gives back refundable credits on Schedule 3-A (Form 1040 line 32b), and Missouri hasn't said how its federal income tax deduction (line 9) and its Working Family Tax Credit read the earned income credit then: Taxi doesn't prepare this Missouri return yet";
    expect(unhandled(input)).toContain(reason);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "MO1040.36")).toBeNull();
  });

  it("refuses a home owned for part of the year and rented for part (R-MO6), and rent Form MO-CRP doesn't work out (R-MO8)", () => {
    const both = golden("mo-ptc-senior-renter", { p1: { moHome: "both" } });
    const reason = "You owned your home for part of 2026 and rented for part of it: Taxi doesn't work out Missouri's property tax credit (Form MO-PTS) for that";
    expect(unhandled(both)).toEqual([reason]);
    expect(blockers(both).p1).toContain(reason);
    for (const line of STOPPED) expect(lineOf(both, line), line).toBeNull();
    const other = golden("mo-ptc-senior-renter", { p1: { moRentKind: "other" } });
    const rent = "Your rent was for a home shared with 4 or more other people, a nursing home, boarding home, residential care facility, a hotel with meals, or low-income housing, or for homes of more than one kind in 2026: Taxi doesn't work out Missouri's Form MO-CRP for that";
    expect(unhandled(other)).toEqual([rent]);
    expect(blockers(other).p1).toContain(rent);
    expect(lineOf(other, "MO1040.36")).toBeNull();
    // A hotel room without meals counts at 100%, as the home itself; a home shared with 2 others at 33%.
    expect(lineOf(golden("mo-ptc-senior-renter", { p1: { moRentKind: "hotel" } }), "MO1040.43")).toBe("642");
    expect(lineOf(golden("mo-ptc-senior-renter", { p1: { moRentKind: "shared2" } }), "MOCRP.7")).toBe("33");
    // A shared home's line 6 is the whole rent ([I] p. 20, Step 3): two friends' $12,000 is $6,000 at 50%, so $1,200 at
    // 20%, and line 12 is the $1,055 cap (SUG-12239, M5). 4 or more others have no box: "other", refused.
    const shared = golden("mo-ptc-senior-renter", { p1: { moRentKind: "shared1", moRent: "12000" } });
    expect(["MOCRP.6", "MOCRP.7", "MOCRP.8", "MOCRP.9", "MOPTS.12"].map((id) => lineOf(shared, id))).toEqual(["12000", "50", "6000", "1200", "1055"]);
    expect(rules.questions.get("moRent")!.help).toContain("the whole rent everyone paid for it: Taxi takes your part");
    // Form 5674 goes with every Form MO-CRP, completed and signed by the landlord each year ([I] p. 19, line 12; [CRP]
    // line 6; Form 5674): not an alternative (SUG-12613, M16).
    expect(rules.questions.get("moRent")!.help).toContain("You type your landlord's name, address and phone on Form MO-CRP; your landlord completes and signs Form 5674 (Verification of Rent Paid), which goes with it");
    const rentNote = missouri.notes!.find((each) => each.line === "MO.ptcFiled")!.text;
    expect(rentNote).toContain("or, for each home you rented, a Form 5674 (Verification of Rent Paid) that your landlord completes and signs for the year, with its Form MO-CRP");
    expect(rentNote).not.toContain("if your landlord doesn't fill in Form MO-CRP");
    expect(rules.questions.get("moRentKind")!.optionLabels!.other).toContain("Shared with 4 or more others");
    // A Form MO-CRP for each rented home, each with its own percentage ([I] pp. 19-20): homes of more than one kind in the
    // year are "other", refused (SUG-12556, M11).
    // The label prints on one line of the worksheet, so the help says the rest: a residential care facility, and "2 kinds"
    // being homes of more than one kind in the year.
    expect(rules.questions.get("moRentKind")!.optionLabels!.other).toBe(
      "Shared with 4 or more others, a nursing or boarding home, a hotel with meals, low-income housing, or 2 kinds of home",
    );
    expect(rules.questions.get("moRentKind")!.help).toContain("a nursing home, boarding home, residential care facility");
    expect(rules.questions.get("moRentKind")!.help).toContain("Missouri takes each home's part on a Form MO-CRP of its own, which Taxi doesn't work out: choose the last option");
    // Over the renters' $38,200 limit (within the owners' $42,200, so the home is asked), no credit can be due whatever was
    // rented: such rent refuses nothing. $15,000 more household income makes line 10 $41,500.
    const over = golden("mo-ptc-senior-renter", { p1: { moRentKind: "other", moPtsOtherIncome: "15000" } });
    expect(lineOf(over, "MOPTS.10")).toBe("41500");
    expect(unhandled(over)).toEqual([]);
    expect(lineOf(over, "MO1040.43")).toBe("0");
    // A shared home counts the others but the spouse and children under 18, as MO-CRP line 7 G says.
    const labels = rules.questions.get("moRentKind")!.optionLabels!;
    for (const kind of ["shared1", "shared2", "shared3"]) expect(labels[kind], kind).toContain("your spouse or your children under 18");
  });

  it("refuses a married person's property tax credit without a combined return, unless they lived apart all year (R-MO7)", () => {
    // mo-separate-eic-no-wftc's p1: married filing separately, 33, $20,000 of Missouri AGI, within the renters' $38,200
    // limit, and 100% disabled (qualification C).
    const reason =
      "You are married and didn't live apart from your spouse all of 2026: your Missouri property tax credit (Form MO-PTS) is then a combined claim with your spouse's income, which Taxi doesn't prepare when you don't file a combined return";
    const renter = (apart: boolean, qualifies = "disabled") =>
      golden("mo-separate-eic-no-wftc", { p1: { moHome: "rented", moRent: "6000", moPtcQualifies: qualifies, livedApartAllYear: apart } });
    expect(asked(renter(false))).toContain("livedApartAllYear");
    expect(unhandled(renter(false))).toContain(reason);
    expect(blockers(renter(false)).p1).toContain(reason);
    expect(lineOf(renter(false), "MO1040.36")).toBeNull();
    expect(unhandled(renter(true))).not.toContain(reason);
    // The spouse's surviving spouse benefits at 60 count on the combined claim a couple who lived together must make, so
    // they reach this refusal (SUG-12556, M8).
    expect(unhandled(renter(false, "survivingSpouse60"))).toContain(reason);
    // Not qualifying for the credit, there is no claim to refuse, and the question isn't asked.
    expect(unhandled(renter(false, "none"))).toEqual([]);
    expect(asked(renter(false, "none"))).not.toContain("livedApartAllYear");
    // The federal question, in the same words: Missouri stores no answer of its own for it.
    expect(rules.questions.get("livedApartAllYear")!.ask).toBe("You and your spouse lived apart all of 2026");
    expect(rules.questions.has("moLivedApartAllYear")).toBe(false);
  });

  it("counts the spouse's age for qualification A on a claim that isn't combined, and refuses without it (R-MO11)", () => {
    // mo-separate-eic-no-wftc's p1: married filing separately, 33, $20,000 of Missouri AGI, renting within the renters'
    // $38,200 limit, with the spouse's own return in Taxi (p2, 32). RSMo 135.010(1): "the claimant or spouse".
    const renter = (spouseBorn: string, answers: Answers = {}) =>
      born(golden("mo-separate-eic-no-wftc", { p1: { moHome: "rented", moRent: "6000", livedApartAllYear: true, ...answers } }), "p2", spouseBorn);
    const disabled = renter("1994-11-11", { moPtcQualifies: "disabled" });
    expect(Number(lineOf(disabled, "MO1040.43"))).toBeGreaterThan(0);
    expect(unhandled(disabled)).toEqual([]);
    // A spouse 65 or older on December 31 (born in 1961): qualification A, from the spouse's birth date, not asked.
    const spouse65 = renter("1961-06-01");
    expect(asked(spouse65)).not.toContain("moPtcQualifies");
    expect(lineOf(spouse65, "MO.ageQualifies")).toBe("1");
    expect(lineOf(spouse65, "MO1040.43")).toBe(lineOf(disabled, "MO1040.43"));
    expect(unhandled(spouse65)).toEqual([]);
    // Living together, the credit is a combined claim (R-MO7), whoever qualifies.
    expect(unhandled(renter("1961-06-01", { livedApartAllYear: false })).join("\n")).toContain("is then a combined claim with your spouse's income");
    // At 64 (born in 1962), asked; "none" gives no credit, and nothing is refused: Taxi has the spouse's age.
    const spouse64 = renter("1962-06-01", { moPtcQualifies: "none" });
    expect(asked(spouse64)).toContain("moPtcQualifies");
    expect(lineOf(spouse64, "MO1040.43")).toBe("0");
    expect(unhandled(spouse64)).toEqual([]);
    // Not answered: the credit waits for the answer, never taken as "none".
    const unknown = renter("1962-06-01");
    delete unknown.answers.p1!.moPtcQualifies;
    expect(lineOf(unknown, "MO1040.43")).toBeNull();
    // Surviving spouse benefits count for the claimant: on a combined claim either spouse's, which a couple who lived
    // together at any time in the year must make (RSMo 135.010(1); R-MO7).
    expect(rules.questions.get("moPtcQualifies")!.optionLabels!.survivingSpouse60).toContain(
      "(you, or your spouse on a combined return or if you ever lived together in 2026)",
    );
    expect(rules.questions.get("moPtcQualifies")!.help).toContain("surviving spouse benefits count for you, or for either of you on a combined return or if you lived together at any time in 2026");
    // A renter whose income is over even the combined renters' limit ($45,000 less $2,800 is over $41,000), the spouse 65:
    // no credit can be due, so the combined claim isn't refused (R-MO7) and nothing more of the credit is asked.
    const over = renter("1961-06-01", { livedApartAllYear: false });
    over.slips = over.slips.map((slip) => (slip.type === "W2" && slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "1": "45000", "5": "45000", "16": "45000" } } : slip));
    expect(unhandled(over)).toEqual([]);
    expect(asked(over)).not.toContain("moRent");
    expect(lineOf(over, "MO1040.43")).toBe("0");
    // The spouse 100% disabled: the answer covers "you, or your spouse", but MO-1040's "Yourself: 100% Disabled" box isn't
    // ticked for a married person, as the answer doesn't say which of them.
    expect(listedForms(disabled).MOPTS!["Qualifications: C. 100% Disabled"]).toBe("Tick the box");
    expect(listedForms(disabled).MO1040!["Yourself: 100% Disabled"]).toBeUndefined();
    expect(rules.questions.get("moPtcQualifies")!.ask).toContain("or to your spouse if you are married");
    // Without the spouse's return in Taxi, the spouse's age isn't known: "none" is refused (R-MO11), once, and stops the
    // printing; a qualification of one's own, or no home rented or owned, isn't.
    const alone = (answers: Answers) => {
      const each = golden("mo-separate-eic-no-wftc", { p1: { moHome: "rented", moRent: "6000", livedApartAllYear: true, ...answers } });
      each.people = each.people.filter((person) => person.id === "p1");
      each.slips = each.slips.filter((slip) => slip.person === "p1");
      delete each.answers.p2;
      return each;
    };
    const reason =
      "You are married, and Missouri's property tax credit (Form MO-PTS) is also for someone whose spouse is 65 or older: without your spouse's return in Taxi, Taxi doesn't know your spouse's age, so it doesn't prepare your Missouri Form MO-1040";
    expect(asked(alone({ moPtcQualifies: "none" }))).toContain("moPtcQualifies");
    expect(unhandled(alone({ moPtcQualifies: "none" }))).toEqual([reason]);
    expect(blockers(alone({ moPtcQualifies: "none" })).p1).toContain(reason);
    expect(lineOf(alone({ moPtcQualifies: "none" }), "MO1040.36")).toBeNull();
    expect(unhandled(alone({ moPtcQualifies: "disabled" }))).toEqual([]);
    expect(lineOf(alone({ moPtcQualifies: "disabled" }), "MO1040.43")).toBe(lineOf(disabled, "MO1040.43"));
    expect(unhandled(alone({ moHome: "neither", moPtcQualifies: "none" }))).toEqual([]);
    // Living apart all year, the claim is their own, within the single renters' $38,200: at $40,000 no credit can be due
    // whatever the spouse's age, so nothing is refused; living together, a combined claim could be, so it is.
    const richer = (apart: boolean, wages = "40000") => {
      const each = alone({ moPtcQualifies: "none", livedApartAllYear: apart });
      each.slips = each.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": wages, "5": wages, "16": wages } } : slip));
      return each;
    };
    expect(unhandled(richer(true))).toEqual([]);
    expect(unhandled(richer(false))).toEqual([reason]);
    // A mobile home's lot is an owner's claim, within the single owners' $42,200 (R-MO12): at $40,000 a spouse 65 or older
    // could make one due, so "none" is refused for a lot, though not for a home.
    const lot = (wages = "40000") => {
      const each = richer(true, wages);
      each.answers.p1 = { ...each.answers.p1, moRentKind: "lot" };
      return each;
    };
    expect(unhandled(lot())).toEqual([reason]);
    expect(unhandled(lot("42000"))).toEqual([reason]);
    expect(unhandled(lot("42500"))).toEqual([]);
  });

  it("asks the Kansas City or St. Louis earnings tax paid directly only of someone itemizing with state and local income tax paid (SUG-12239, M4)", () => {
    // mo-itemized-self-employed-kc: itemizing, $300 of Kansas City earnings tax withheld (W-2 box 19), nothing entered as
    // paid: not asked. With $550 of state and local income tax paid, asked, and at most that much counts on line 10.
    expect(asked(golden("mo-itemized-self-employed-kc"))).not.toContain("moEarningsTaxPaid");
    const paid = (amount: string) => golden("mo-itemized-self-employed-kc", { p1: { itemStateTax: "550", moEarningsTaxPaid: amount } });
    expect(asked(paid("550"))).toContain("moEarningsTaxPaid");
    expect(lineOf(paid("550"), "MOA2.10")).toBe("850");
    expect(lineOf(paid("900"), "MOA2.10")).toBe("850");
    expect(lineOf(paid("0"), "MOA2.10")).toBe("300");
    // The standard deduction: Form MO-A, Part 2 isn't worked out, nor asked.
    expect(asked(golden("mo-single-wages"))).not.toContain("moEarningsTaxPaid");
    // The Net State Income Taxes worksheet's line 3 takes it too (mo-itemized-salt-worksheet, $8,000 withheld in St. Louis).
    const worksheet = golden("mo-itemized-salt-worksheet", { p1: { itemStateTax: "2000", moEarningsTaxPaid: "2000" } });
    expect(["MOA2W.2", "MOA2W.3", "MOA2W.4"].map((id) => lineOf(worksheet, id))).toEqual(["60000", "10000", "50000"]);
  });

  it("refuses the rent of a mobile home's lot, an owner's claim Taxi doesn't work out (R-MO12; SUG-12239, M1)", () => {
    // [I] p. 19, line 11: the owner of a mobile home on a rented lot claims the home's tax (line 11) and the lot's rent
    // (line 12) on the owners' chart and limits: not the renters' claim Taxi works out.
    const reason =
      "You rented the lot of a mobile home you own: Taxi doesn't work out Missouri's property tax credit (Forms MO-PTS and MO-CRP) for a mobile home's tax with its lot's rent";
    const lot = golden("mo-ptc-senior-renter", { p1: { moRentKind: "lot" } });
    expect(unhandled(lot)).toEqual([reason]);
    expect(blockers(lot).p1).toContain(reason);
    expect(lineOf(lot, "MO1040.36")).toBeNull();
    expect(unhandled(golden("mo-ptc-senior-renter"))).toEqual([]);
    // Under 65, over the renters' $38,200 but within the owners' $42,200 ($40,000 of wages): the qualification isn't asked
    // of a renter, but an owner's claim could be due, so a lot is refused; with no qualification ("none"), it isn't.
    const between = (kind: string, answers: Answers = {}) => {
      const each = golden("mo-wftc-after-ptc", { p1: { moRentKind: kind, ...answers } });
      each.slips = each.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "40000", "5": "40000", "16": "40000" } } : slip));
      return each;
    };
    expect(unhandled(between("lot"))).toEqual([reason]);
    expect(unhandled(between("home"))).toEqual([]);
    // Asked and answered "none" ($12,000 of wages, within the renters' limit): no credit, so no lot to refuse.
    expect(unhandled(golden("mo-wftc-after-ptc", { p1: { moRentKind: "lot", moPtcQualifies: "none" } }))).toEqual([]);
    // Married, not filing combined (mo-hoh-married-lived-apart's p1, 68): living apart all year, the claim is their own,
    // over the single owners' $42,200 at $45,000, so nothing to refuse; living together, a combined claim could be due.
    const married = (apart: boolean) => {
      const each = born(golden("mo-hoh-married-lived-apart", { p1: { moHome: "rented", moRent: "4800", moRentKind: "lot", livedApartAllYear: apart } }), "p1", "1958-05-05");
      each.slips = each.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "45000", "5": "45000", "16": "45000" } } : slip));
      return each;
    };
    expect(unhandled(married(true))).toEqual([]);
    expect(unhandled(married(false))).toEqual([reason]);
    expect(rules.questions.get("moRentKind")!.optionLabels!.lot).toBe("The lot of a mobile home you own");
    // The owner of a mobile home on a rented lot answers that they rented, so that the lot reaches this refusal: "owned"
    // would work out the credit from the home's tax alone, without the lot's rent (MO-PTS line 12).
    const home = rules.questions.get("moHome")!.optionLabels!;
    expect(home.rented).toContain("or rented the lot of a mobile home I own");
    expect(home.owned).toContain("not a mobile home on a rented lot");
  });

  it("screens a married person's property tax credit without a combined return by the combined claim's limits (SUG-12239, M3)", () => {
    // mo-hoh-married-lived-apart's p1, made 68 and an owner who paid $1,200 of property tax: a married person who lived
    // with the spouse claims combined, within $48,000 after $5,800, so up to $53,800 of their own income can be within it.
    const owner = (wages: string, apart: boolean) => {
      const each = born(golden("mo-hoh-married-lived-apart", { p1: { moHome: "owned", moPropertyTax: "1200", livedApartAllYear: apart } }), "p1", "1958-05-05");
      each.slips = each.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": wages, "5": wages, "16": wages } } : slip));
      return each;
    };
    const reason =
      "You are married and didn't live apart from your spouse all of 2026: your Missouri property tax credit (Form MO-PTS) is then a combined claim with your spouse's income, which Taxi doesn't prepare when you don't file a combined return";
    expect(asked(owner("45000", false))).toEqual(expect.arrayContaining(["moHome", "livedApartAllYear"]));
    expect(unhandled(owner("45000", false))).toEqual([reason]);
    // Living apart all year, the claim is their own, over the single owners' $42,200: no credit, nothing refused.
    expect(unhandled(owner("45000", true))).toEqual([]);
    expect(["MOPTS.10", "MO.ptsLimit", "MOPTS.14"].map((id) => lineOf(owner("45000", true), id))).toEqual(["45000", "42200", "0"]);
    expect(asked(owner("53800", false))).toContain("moHome");
    expect(asked(owner("53801", false))).not.toContain("moHome");
    expect(unhandled(owner("53801", false))).toEqual([]);
  });

  it("asks whether social security was disability benefits only of someone under 62 with taxable benefits of their own (SUG-12186)", () => {
    // mo-ssdi-under-62: born in 1976, 50 on December 31, 2026, with $2,000 of taxable benefits, disability benefits all year.
    const input = golden("mo-ssdi-under-62");
    expect(asked(input)).toContain("moSsDisability");
    expect(unhandled(input)).toEqual([]);
    // Line 2 exempts them at any age, and MO-A lists it; had they not been disability benefits, nothing is exempt before 62.
    expect(["MOA3.C1Y", "MOA3.C2Y", "MOA3.C3Y", "MO1040.8"].map((id) => lineOf(input, id))).toEqual(["0", "2000", "2000", "2000"]);
    expect(listedForms(input).MOA!["Part 3, Section C, line 2Y, taxable social security disability benefits (yourself)"]).toBe("2000");
    const retirement = golden("mo-ssdi-under-62", { p1: { moSsDisability: false } });
    expect(["MOA3.C1Y", "MOA3.C2Y", "MOA3.C3Y", "MO1040.8"].map((id) => lineOf(retirement, id))).toEqual(["0", "0", "0", "0"]);
    // 61 on December 31 (born on January 1, 1965): asked. 62 (born on December 31, 1964): not asked, and line 1 exempts the
    // same benefits, whatever the answer.
    expect(asked(born(input, "p1", "1965-01-01"))).toContain("moSsDisability");
    for (const answer of [true, false]) {
      const at62 = born(golden("mo-ssdi-under-62", { p1: { moSsDisability: answer } }), "p1", "1964-12-31");
      expect(asked(at62)).not.toContain("moSsDisability");
      expect(["MOA3.C1Y", "MOA3.C2Y", "MOA3.C3Y"].map((id) => lineOf(at62, id))).toEqual(["2000", "0", "2000"]);
    }
    // No social security, or benefits none of which is taxable ($5,000 of wages and the $18,000 of benefits): not asked.
    expect(asked(golden("mo-single-wages"))).not.toContain("moSsDisability");
    const untaxed = golden("mo-ssdi-under-62");
    untaxed.slips = untaxed.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "5000", "5": "5000", "16": "5000" } } : slip));
    expect(lineOf(untaxed, "F1040.6b")).toBe("0");
    expect(asked(untaxed)).not.toContain("moSsDisability");
    // A combined return: each spouse under 62 with taxable benefits of their own answers for them. mo-joint-spouse-columns:
    // the spouse, 60, has $10,200 on line 2S; the person preparing has no benefits of their own, so isn't asked at 66 or 56.
    const couple = golden("mo-joint-spouse-columns");
    expect(asked(couple, "p2")).toContain("moSsDisability");
    expect(asked(couple, "p1")).not.toContain("moSsDisability");
    expect(asked(born(couple, "p1", "1970-01-01"), "p1")).not.toContain("moSsDisability");
    expect(lineOf(couple, "MOA3.C2S")).toBe("10200");
    // The spouse at 61 on December 31 is asked; at 62, line 1S exempts the same benefits, whatever the answer.
    expect(asked(born(couple, "p2", "1965-01-01"), "p2")).toContain("moSsDisability");
    const spouseAt62 = born(couple, "p2", "1964-12-31");
    expect(asked(spouseAt62, "p2")).not.toContain("moSsDisability");
    expect([lineOf(spouseAt62, "MOA3.C1S"), lineOf(spouseAt62, "MOA3.C2S")]).toEqual(["10200", "0"]);
    expect(lineOf(golden("mo-joint-spouse-columns", { p2: { moSsDisability: false } }), "MOA3.C2S")).toBe("0");
    // mo-retirees-joint: 70 and 68, each on line 1, not asked; the spouse made 56 is asked, and line 2S exempts the same $8,800.
    const retirees = golden("mo-retirees-joint");
    expect(asked(retirees, "p2")).not.toContain("moSsDisability");
    expect(lineOf(retirees, "MOA3.C1S")).toBe("8800");
    const younger = born(retirees, "p2", "1970-01-01");
    expect(asked(younger, "p2")).toContain("moSsDisability");
    expect([lineOf(younger, "MOA3.C1S"), lineOf(younger, "MOA3.C2S")]).toEqual(["0", "0"]);
    const disabled = born(golden("mo-retirees-joint", { p2: { moSsDisability: true } }), "p2", "1970-01-01");
    expect([lineOf(disabled, "MOA3.C1S"), lineOf(disabled, "MOA3.C2S"), lineOf(disabled, "MOA3.C1Y")]).toEqual(["0", "8800", "17600"]);
  });

  it("asks the property tax credit's qualification only when no one is 65 or older and the home was rented or owned within the limits (SUG-12186)", () => {
    // mo-wftc-after-ptc: 31, renting, $12,000 of wages, 100% disabled (qualification C): the credit is $1,055, and the
    // Working Family Tax Credit is the tax less it (MO-WFTC line 8).
    const input = golden("mo-wftc-after-ptc");
    expect(asked(input)).toContain("moPtcQualifies");
    expect(unhandled(input)).toEqual([]);
    expect(["MO1040.43", "MOWFTC.8", "MO1040.44"].map((id) => lineOf(input, id))).toEqual(["1055", "1055", "0"]);
    // B and D qualify as C does, each its own box on Form MO-PTS; only C ticks MO-1040's "100% Disabled" box.
    const QUALIFICATIONS = [
      "Qualifications: A. 65 years of age or older",
      "Qualifications: B. 100% Disabled Veteran as a result of military service",
      "Qualifications: C. 100% Disabled",
      "Qualifications: D. 60 years of age or older and received surviving spouse benefits",
    ];
    const ticked = (each: EngineInput) => {
      const forms = listedForms(each);
      return [...QUALIFICATIONS.filter((box) => forms.MOPTS?.[box] === "Tick the box"), ...(forms.MO1040!["Yourself: 100% Disabled"] ? ["MO-1040: 100% Disabled"] : [])];
    };
    for (const [qualifies, boxes] of [
      ["disabledVeteran", [QUALIFICATIONS[1]]],
      ["disabled", [QUALIFICATIONS[2], "MO-1040: 100% Disabled"]],
      ["survivingSpouse60", [QUALIFICATIONS[3]]],
    ] as const) {
      // D at 61 (born in 1965), still under 65.
      const given = golden("mo-wftc-after-ptc", { p1: { moPtcQualifies: qualifies } });
      const each = qualifies === "survivingSpouse60" ? born(given, "p1", "1965-06-01") : given;
      expect(lineOf(each, "MO1040.43"), qualifies).toBe("1055");
      expect(ticked(each), qualifies).toEqual(boxes);
    }
    // None of them: no credit, nothing more of it asked or listed, and the Working Family Tax Credit isn't lowered by it.
    const none = golden("mo-wftc-after-ptc", { p1: { moPtcQualifies: "none" } });
    expect(["MOPTS.14", "MO1040.43", "MOWFTC.8"].map((id) => lineOf(none, id))).toEqual(["0", "0", "0"]);
    expect(lineOf(none, "MO1040.44")).toBe(String(Math.min(Number(lineOf(none, "MOWFTC.6")), Number(lineOf(none, "MOWFTC.7")))));
    for (const id of ["moRent", "moRentKind", "moPublicAssistance"]) expect(asked(none), id).not.toContain(id);
    expect(Object.keys(listedForms(none))).not.toContain("MOPTS");
    // Not answered yet: the credit and the lines after it wait for the answer, never taken as "none".
    const unknown = golden("mo-wftc-after-ptc");
    delete unknown.answers.p1!.moPtcQualifies;
    for (const id of ["MO1040.43", "MOWFTC.8", "MO1040.44", "MO1040.53"]) expect(lineOf(unknown, id), id).toBeNull();
    expect(new Evaluation(rules, unknown).result().people[0]!.missing.map((each) => each.question)).toContain("moPtcQualifies");
    // 65 on December 31 (born in 1961): qualification A from the birth date, not asked. At 64, asked.
    const senior = born(input, "p1", "1961-06-01");
    expect(asked(senior)).not.toContain("moPtcQualifies");
    expect(lineOf(senior, "MO1040.43")).toBe("1055");
    expect(ticked(senior)).toEqual([QUALIFICATIONS[0]]);
    expect(asked(born(input, "p1", "1962-06-01"))).toContain("moPtcQualifies");
    // A couple with someone 65 or older (mo-ptc-owners-joint, 67 and 66, and with the person preparing made 56): not asked.
    expect(asked(golden("mo-ptc-owners-joint"))).not.toContain("moPtcQualifies");
    expect(asked(born(golden("mo-ptc-owners-joint"), "p1", "1970-01-01"))).not.toContain("moPtcQualifies");
    // Both under 65: the person preparing answers for the couple. 100% disabled gives the credit and Form MO-PTS's C, but
    // not MO-1040's box, which the answer can't give to either of them; none of them, no credit.
    const younger = (qualifies: string) => born(born(golden("mo-ptc-owners-joint", { p1: { moPtcQualifies: qualifies } }), "p1", "1970-01-01"), "p2", "1970-01-01");
    expect(asked(younger("disabled"))).toContain("moPtcQualifies");
    expect(asked(younger("disabled"), "p2")).not.toContain("moPtcQualifies");
    expect(lineOf(younger("disabled"), "MO1040.43")).toBe("940");
    expect(ticked(younger("disabled"))).toEqual([QUALIFICATIONS[2]]);
    expect(lineOf(younger("none"), "MO1040.43")).toBe("0");
    // No home rented or owned: not asked.
    expect(asked(golden("mo-wftc-after-ptc", { p1: { moHome: "neither" } }))).not.toContain("moPtcQualifies");
    // A renter over the renters' $38,200 limit but within the owners' $42,200 ($40,000 of wages): the home is asked, not the
    // qualification, and there is no credit; an owner at the same income is asked it.
    const between = (home: string) => {
      const each = golden("mo-wftc-after-ptc", { p1: { moHome: home, moPropertyTax: "1200" } });
      each.slips = each.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "40000", "5": "40000", "16": "40000" } } : slip));
      return each;
    };
    expect(asked(between("rented"))).toContain("moHome");
    expect(asked(between("rented"))).not.toContain("moPtcQualifies");
    expect(lineOf(between("rented"), "MO1040.43")).toBe("0");
    expect(asked(between("owned"))).toContain("moPtcQualifies");
    // Over the owners' limit, neither the home nor the qualification: $45,000 of wages, and the $60,000 of
    // mo-ptc-separate-lived-together-over-limit.
    const over = golden("mo-wftc-after-ptc");
    over.slips = over.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "45000", "5": "45000", "16": "45000" } } : slip));
    for (const each of [over, golden("mo-ptc-separate-lived-together-over-limit")]) {
      expect(asked(each)).not.toContain("moHome");
      expect(asked(each)).not.toContain("moPtcQualifies");
      expect(lineOf(each, "MO1040.43")).toBe("0");
    }
    // Owned for part of the year and rented for part: asked, and refused only for someone who qualifies (R-MO6).
    const both = (qualifies: string) => golden("mo-wftc-after-ptc", { p1: { moHome: "both", moPtcQualifies: qualifies } });
    const reason = "You owned your home for part of 2026 and rented for part of it: Taxi doesn't work out Missouri's property tax credit (Form MO-PTS) for that";
    expect(asked(both("none"))).toContain("moPtcQualifies");
    expect(unhandled(both("disabled"))).toEqual([reason]);
    expect(unhandled(both("none"))).toEqual([]);
  });

  it("refuses what every state's return refuses, in Missouri's words", () => {
    const partYear = golden("mo-single-wages", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Missouri all of 2026: you file Form MO-1040 with Form MO-NRI (or Form MO-CR), which Taxi doesn't prepare"]);
    expect(lineOf(partYear, "MO1040.36")).toBeNull();
    const otherState = golden("mo-single-wages");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "KS" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Form MO-CR (Form MO-1040, line 31)) on your Missouri return");
    // Missouri has no reciprocity agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
    // A joint return of spouses who lived in two states.
    const twoStates = golden("mo-joint-children");
    twoStates.people = twoStates.people.map((person) => (person.id === "p2" ? { ...person, province: "KS" } : person));
    expect(unhandled(twoStates).join("\n")).toContain("Missouri");
    expect(lineOf(twoStates, "MO1040.36")).toBeNull();
  });

  describe("its filing requirement (SUG-9745 §1)", () => {
    /** mo-single-wages with these wages and a $5,000 gain on a 1099-B, which Missouri subtracts: the federal return is required. */
    const withWages = (wages: string) => {
      const input = golden("mo-single-wages", { p1: { hasBrokerSales: true } });
      input.slips = [
        ...input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": wages, "3": wages, "5": wages, "16": wages } } : slip)),
        { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "15000", "1E": "10000" } },
      ];
      return input;
    };

    it("asks for the return from Missouri adjusted gross income of the standard deduction, and not a dollar under it", () => {
      // With $120 of interest: $15,979 of wages is $16,099 of Missouri AGI, $15,980 the $16,100 standard deduction.
      expect(lineOf(withWages("15979"), "MO1040.6")).toBe("16099");
      expect(lineOf(withWages("15979"), "MO.federalRequired")).toBe("1");
      expect(lineOf(withWages("15979"), "MO.required")).toBe("0");
      expect(lineOf(withWages("15980"), "MO1040.6")).toBe("16100");
      expect(lineOf(withWages("15980"), "MO.required")).toBe("1");
      // Not when the federal return isn't required, whatever Missouri's AGI: $15,900 of wages and $120 of interest is $16,020
      // of gross income, under the federal $16,100, and $500 of another state's bond interest takes Missouri AGI to $16,520.
      const federalNot = golden("mo-single-wages");
      federalNot.slips = federalNot.slips.map((slip) =>
        slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "15900", "3": "15900", "5": "15900", "16": "15900" } } : slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "8": "500" } } : slip,
      );
      expect(lineOf(federalNot, "MO1040.6")).toBe("16520");
      expect(lineOf(federalNot, "MO.federalRequired")).toBe("0");
      expect(lineOf(federalNot, "MO.required")).toBe("0");
      expect(lineOf(golden("mo-single-wages"), "MO.required")).toBe("1");
    });

    it("asks for it from $1,200 of Missouri adjusted gross income, and not a dollar under it", () => {
      // The standard deduction is at least $1,350 (a dependant's), so $1,200 decides only where it would be less: tried on
      // the rules with no standard deduction for the filing status (US.standardOwn, which the filing test reads), so the test fails
      // without the $1,200 rule.
      const compiled = compiledRulesFor("us", 2026)!;
      const noStandard = loadRuleSet({ ...compiled, lines: { ...compiled.lines, "US.standardOwn": { ...compiled.lines["US.standardOwn"]!, formula: "0" } } });
      const at = (wages: string) => new Evaluation(noStandard, withWages(wages)).line("p1", "MO.required").value?.toString();
      expect(new Evaluation(noStandard, withWages("1079")).line("p1", "MO1040.6").value?.toString()).toBe("1199");
      expect(at("1079")).toBe("0");
      expect(at("1080")).toBe("1");
      // On the real rules, both are under the standard deduction.
      expect(lineOf(withWages("1080"), "MO.required")).toBe("0");
    });

    it("compares Missouri adjusted gross income with the filing status's standard deduction, also when a spouse who itemizes leaves none", () => {
      // Married filing separately, the spouse's return not prepared here and itemizing (IRC 63(c)(6)(A), SUG-10891): the
      // federal standard deduction is zero, but the filing requirement's is still the filing status's $16,100 ([I] p. 3,
      // "your standard deduction for your filing status"), as before the fix.
      const separate = (wages: string) => {
        const input = withWages(wages);
        input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
        input.answers.p1 = { ...input.answers.p1, spouseItemizes: true, partnerNotMarried: false, spouseLivedInCommunityState: false };
        return input;
      };
      expect(["US.noStandard", "US.standard", "US.standardOwn", "MO1040.6", "MO.federalRequired"].map((id) => lineOf(separate("15979"), id))).toEqual(["1", "0", "16100", "16099", "1"]);
      expect(lineOf(separate("15979"), "MO.required")).toBe("0");
      expect(lineOf(separate("15980"), "MO.required")).toBe("1");
    });

    it("says on Finish that Missouri doesn't require it, but that filing gets the withholding and the property tax credit back", () => {
      // The shared machinery's sentence (print.ts), in Missouri's words: its refundable credit is the property tax credit.
      const sentence =
        "Missouri's filing requirement doesn't ask you to file Form MO-1040 for 2026: Taxi prepared it all the same. File it to get back Missouri tax withheld, or a refundable Missouri credit, on it";
      expect(notesOf(rules, new Evaluation(rules, withWages("15979")), "p1", "finish")).toContain(sentence);
      expect(notesOf(rules, new Evaluation(rules, withWages("15980")), "p1", "finish")).not.toContain(sentence);
    });
  });

  describe("its forms, listed for DOR's own fill-in forms", () => {
    it("lists each form only when it has a line, and draws none of them", () => {
      expect(Object.keys(listedForms(golden("mo-single-wages")))).toEqual(["MO1040"]);
      expect(Object.keys(listedForms(golden("mo-ptc-senior-renter")))).toEqual(["MO1040", "MOA", "MOPTS", "MOCRP"]);
      expect(Object.keys(listedForms(golden("mo-health-premiums")))).toEqual(["MO1040", "MOA", "MO5695"]);
      expect(Object.keys(listedForms(golden("mo-eic-two-children")))).toEqual(["MO1040", "MOWFTC"]);
      for (const form of [...rules.forms.values()].filter((each) => each.url.includes("dor.mo.gov"))) {
        expect(form.byHand, form.id).toBeDefined();
        expect(form.printPages, form.id).toBeUndefined();
      }
      // The spouse of a combined return has no Missouri form of their own.
      expect(listedForms(golden("mo-joint-children"), "p2")).toEqual({});
    });

    it("writes whole dollars with a minus sign and no commas, the zeros the form asks for, and line 32's 100 in each column", () => {
      const combined = listedForms(golden("mo-joint-children")).MO1040!;
      expect(combined["Line 1Y, federal adjusted gross income (yourself)"]).toBe("90000");
      expect(combined["Line 32Y, Missouri income percentage (yourself), before the form's %"]).toBe("100");
      expect(combined["Line 32S, Missouri income percentage (spouse), before the form's %"]).toBe("100");
      expect(combined["Filing status: Married Filing Combined"]).toBe("Tick the box");
      expect(combined["Federal return attached"]).toBe("Tick the box");
      // Lines 9 and 26 at 0: the form asks for "0" (mo-eic-one-child: no tax after the earned income credit).
      const zeros = listedForms(golden("mo-eic-one-child")).MO1040!;
      for (const where of ["line 9", "line 26"]) expect(zeros[where], where).toBe("0");
      // Line 12's percentage is entered whatever line 11 is (SUG-9745 §4.2).
      expect(zeros["line 12"]).toBe("35");
      // Not combined: no column S, not even its zeros.
      const alone = listedForms(golden("mo-single-wages")).MO1040!;
      expect(Object.keys(alone).filter((key) => key.includes("(spouse)"))).toEqual([]);
      expect(alone["Line 1Y, federal adjusted gross income (yourself)"]).toBe("40120");
      expect(Object.values(alone).every((value) => !value.includes(","))).toBe(true);
      // A negative Missouri AGI (lines 5Y and 6), with a minus sign: $3,000 of wages less $8,000 of 529 contributions.
      const negative = listedForms(golden("mo-dependent-student", { p1: { mo529: "8000" } })).MO1040!;
      expect(negative["Line 5Y, Missouri adjusted gross income (yourself)"]).toBe("-5000");
      expect(negative["line 6"]).toBe("-5000");
      expect(negative["line 26"]).toBe("0");
      // Form 5695's percentages to two decimals, before the form's own % (SUG-9745 §3.4): 52.25% of the benefits taxable.
      const premiums = listedForms(golden("mo-health-premiums")).MO5695!;
      expect(premiums["line 3"]).toBe("52.25");
      expect(premiums["Line 9Y, your percentage (yourself)"]).toBe("100");
    });

    it("ticks the boxes Taxi knows, the property tax credit's qualification and rental type among them", () => {
      const renter = listedForms(golden("mo-ptc-senior-renter"));
      expect(renter.MOPTS!["Qualifications: A. 65 years of age or older"]).toBe("Tick the box");
      expect(renter.MOPTS!["Filing status: Single"]).toBe("Tick the box");
      expect(renter.MOCRP!["Line 7: A. Apartment, House, Mobile Home, or Duplex"]).toBe("Tick the box");
      expect(renter.MO1040!["Yourself: Age 65 or Older"]).toBe("Tick the box");
      const wftc = listedForms(golden("mo-eic-two-children")).MOWFTC!;
      expect([wftc["Line 1: Yes"], wftc["Line 2: No"], wftc["Line 3: No"]]).toEqual(["Tick the box", "Tick the box", "Tick the box"]);
    });

    it("lists Form MO-A, Part 2 and its worksheet only when line 14 takes Missouri's itemized deductions", () => {
      // mo-itemized-medical-premiums takes Part 2 ($19,568 over the $18,150 standard deduction).
      const taken = golden("mo-itemized-medical-premiums");
      expect(lineOf(taken, "MO1040.14")).toBe("19568");
      expect(listedForms(taken).MOA!["Part 2, line 12, Missouri itemized deductions"]).toBe("19568");
      // With less of the medical expenses and more state tax, the federal return still itemizes, but Part 2 is less than
      // the standard deduction, which line 14 takes: Part 2 isn't filed, nor Schedule A with it.
      const standard = golden("mo-itemized-medical-premiums", { p1: { itemMedical: "17000" } });
      standard.slips = standard.slips.map((slip) => (slip.id === "p1-r-0" ? { ...slip, boxes: { ...slip.boxes, "14": "4000" } } : slip));
      expect(lineOf(standard, "US.itemizes")).toBe("1");
      expect(lineOf(standard, "MO1040.14")).toBe("18150");
      expect(Object.keys(listedForms(standard).MOA ?? {}).filter((where) => where.startsWith("Part 2") || where.startsWith("Worksheet"))).toEqual([]);
      expect(lineOf(standard, "MO.itemizedTaken")).toBe("0");
    });

    it("lists Part 2 when the federal return must itemize, though Missouri's itemized deductions come to nothing", () => {
      // A married head of household through a nonresident-alien spouse (route i) who itemizes on Form 1040-NR has no
      // standard deduction (IRC 63(c)(6)(A), SUG-10891), so the federal return itemizes the $1,500 of Missouri tax
      // withheld; with no social security or Medicare tax withheld, Part 2 subtracts it all, to $0. "If you were required
      // to itemize on your federal return, you must itemize" ([I] p. 8, line 14): Part 2 is filed all the same.
      const required = golden("mo-hoh-married-lived-apart", {
        p1: { livedApartLastSixMonths: false, spouseNonresidentAlien: true, spouseItemizes: true, hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "0", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: "0", itemNoncashGifts: "0" },
      });
      required.slips = required.slips.map((slip) => ({ ...slip, boxes: { ...slip.boxes, "4": "0", "6": "0" } }));
      expect(["US.hoh", "US.noStandard", "US.standard", "US.itemizes", "F1040.12e", "MOA2.12", "MO1040.14"].map((id) => lineOf(required, id))).toEqual(["1", "1", "0", "1", "1500", "0", "0"]);
      expect(lineOf(required, "MO.itemizedTaken")).toBe("1");
      expect(listedForms(required).MOA).toEqual({
        "Part 2, line 1, federal itemized deductions": "1500",
        "Part 2, line 8, total": "1500",
        "Part 2, line 9, state and local income taxes": "1500",
        "Part 2, line 11, net state income taxes": "1500",
      });
    });
  });

  describe("line 14: Form MO-A, Part 2 when the federal return had to itemize, else the larger (incident SUG-13587, reading B)", () => {
    // What line 14 reads, in order: the federal status, the federal return itemizing, whether it had to (MO.mustItemize),
    // Part 2, line 14 and whether it takes Part 2.
    const line14 = (input: EngineInput, personId = "p1") =>
      ["US.hoh", "US.separate", "US.itemizes", "MO.mustItemize", "MOA2.12", "MO1040.14", "MO.itemizedTaken"].map((id) => lineOf(input, id, personId));

    /** A golden case with the spouse of mo-separate-pair-both-itemize added (Schedule A $1,700, Part 2 $3,825), their separate return prepared here. */
    function withSpouse(name: string, answers: Record<string, Answers> = {}, spouse: Partial<EngineInput["people"][number]> = {}): EngineInput {
      const input = golden(name, answers);
      const pair = golden("mo-separate-pair-both-itemize", { p2: answers.p2 ?? {} });
      return {
        ...input,
        people: [...input.people, { ...pair.people.find((person) => person.id === "p2")!, ...spouse }],
        answers: { ...input.answers, p2: pair.answers.p2! },
        slips: [...input.slips, ...pair.slips.filter((slip) => slip.person === "p2")],
      };
    }

    it("takes the larger for a separate filer whose spouse doesn't itemize, and Part 2 when the spouse does (RSMo 143.131.1)", () => {
      // mo-separate-itemizes-part2-under-standard: the federal return itemizes ($22,250 over $17,750), the spouse, not
      // prepared here, doesn't. Not required to itemize, so line 14 is the larger, the $17,750 standard deduction
      // ([I] p. 8, line 14; Form 4711, "whichever is to their advantage"; Chengjun Yuan's reading B on SUG-13587).
      expect(line14(golden("mo-separate-itemizes-part2-under-standard"))).toEqual(["0", "1", "1", "0", "14435", "17750", "0"]);
      // The spouse itemizes: no federal standard deduction (US.noStandard, IRC 63(c)(6)(A)), so the federal return had to
      // itemize, and line 14 is Part 2, $14,435, though it is under $16,100. A spouse who elects Missouri's itemized
      // deductions itemizes federally (RSMo 143.141), so the federal answer covers 143.131.1's election: no new question.
      const spouseItemizes = golden("mo-separate-itemizes-part2-under-standard", { p1: { spouseItemizes: true } });
      expect(["US.noStandard", "US.standard"].map((id) => lineOf(spouseItemizes, id))).toEqual(["1", "0"]);
      expect(line14(spouseItemizes)).toEqual(["0", "1", "1", "1", "14435", "14435", "1"]);
      expect(lineOf(spouseItemizes, "MO1040.36")).toBe("3307");
    });

    it("reads the spouse's own return when it is prepared here, for a married head of household through a nonresident-alien spouse too", () => {
      // mo-married-hoh-nra-itemizes-spouse-standard's filer (route i), with $8,000 of cash gifts rather than $14,000, and
      // the spouse's return added. With the spouse here, considered unmarried reads only living apart (US.considerUnmarried,
      // foreign.yaml), so the filer files separately. Both itemizing (itemizeTogether), each had to (IRC 63(c)(6)(A)), so
      // each line 14 is Part 2: the filer's $14,435, under both $16,100 and the filer's $17,750 standard deduction.
      const both = withSpouse("mo-married-hoh-nra-itemizes-spouse-standard", { p1: { itemCashGifts: "8000", itemizeTogether: "itemize" }, p2: { itemizeTogether: "itemize" } });
      expect(line14(both)).toEqual(["0", "1", "1", "1", "14435", "14435", "1"]);
      expect(line14(both, "p2")).toEqual(["0", "1", "1", "1", "3825", "3825", "1"]);
      // Neither itemizing: the federal standard deduction, with no Part 2.
      const neither = withSpouse("mo-married-hoh-nra-itemizes-spouse-standard", { p1: { itemCashGifts: "8000", itemizeTogether: "standard" }, p2: { itemizeTogether: "standard" } });
      expect(line14(neither)).toEqual(["0", "1", "0", "0", "0", "17750", "0"]);
      // A spouse who wasn't a U.S. resident all year has their return refused (SCOPE.residency). The filer's is worked out
      // all the same, line 14 reading the spouse's itemizing, and its printing waits with the spouse's refusal named.
      const refused = withSpouse("mo-married-hoh-nra-itemizes-spouse-standard", { p1: { itemCashGifts: "8000", itemizeTogether: "itemize" }, p2: { itemizeTogether: "itemize" } }, { residentAllYear: false });
      expect(unhandled(refused, "p2")).toContain("A nonresident or dual-status alien files Form 1040-NR or a dual-status return, which this app doesn't prepare");
      expect(unhandled(refused)).toEqual([]);
      expect(line14(refused)).toEqual(["0", "1", "1", "1", "14435", "14435", "1"]);
      expect(blockers(refused).p1).toContain("Spouse's return: A nonresident or dual-status alien files Form 1040-NR or a dual-status return, which this app doesn't prepare");
    });

    it("takes the larger for a head of household unmarried under IRC 7703(b), and Part 2 for the spouse filing separately here", () => {
      // mo-hoh-lived-apart-itemizes-standard-higher's head of household (lived apart, a child at home), who itemizes, with
      // the spouse's separate return added. The spouse gets no standard deduction (US.noStandard: the head of household
      // itemizes), so had to itemize: line 14 is Part 2, $3,825. The head of household "shall not be considered as
      // married" (IRC 7703(b)), so isn't a spouse for RSMo 143.131.1, whose terms keep their federal meaning (143.091):
      // line 14 is the larger, the $24,150 standard deduction.
      const apart = withSpouse("mo-hoh-lived-apart-itemizes-standard-higher", { p2: { livedApartLastSixMonths: true } });
      expect(line14(apart)).toEqual(["1", "0", "1", "0", "18435", "24150", "0"]);
      expect(lineOf(apart, "US.noStandard", "p2")).toBe("1");
      expect(line14(apart, "p2")).toEqual(["0", "1", "1", "1", "3825", "3825", "1"]);
    });
  });

  it("says on the worksheet what is left to do by hand, alone and combined, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(missouri, stateJoint(missouri, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("mo-single-wages"))[0]).toBe(missouri.toDo.alone);
    expect(toDo(golden("mo-joint-children"))[0]).toBe(missouri.toDo.joint);
    for (const text of [missouri.toDo.alone, missouri.toDo.joint, missouri.mail, missouri.finish, missouri.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(missouri.mail).toContain("April 15, 2027");
    expect(missouri.mail).toContain("P.O. Box 2800, Jefferson City, MO 65105-2800");
    expect(missouri.mail).toContain("P.O. Box 329, Jefferson City, MO 65105-0329");
    expect(missouri.mail).toContain("P.O. Box 500, Jefferson City, MO");
    expect(missouri.mail).toContain("Form MO-60");
    expect(missouri.finish).toContain("Kansas City Form RD-109, St. Louis Form E-1");
    // What Taxi doesn't have and the forms ask (SUG-9745 §9.1.5): MO-CRP's box for a landlord who is a relative, and a
    // deceased taxpayer's refund papers.
    for (const text of [missouri.toDo.alone, missouri.toDo.joint]) {
      expect(text).toContain("whether you are related to your landlord");
      expect(text).toContain("Form MO-1310D, Form 2827 and the death certificate");
    }
    // Its notes where they apply: the property tax credit's documents, the Working Family Tax Credit's Schedule EIC, MO-2210.
    const notes = (name: string) => toDo(golden(name)).slice(1).join("\n");
    expect(notes("mo-ptc-senior-renter")).toContain("Form 5674");
    expect(notes("mo-single-wages")).not.toContain("Form 5674");
    expect(notes("mo-eic-two-children")).toContain("Schedule EIC");
    expect(notes("mo-itemized-joint")).toContain("Schedule A");
    expect(notes("mo-married-filing-separately")).toContain("Form MO-2210");
    expect(notes("mo-single-wages")).not.toContain("Form MO-2210");
  });
});
