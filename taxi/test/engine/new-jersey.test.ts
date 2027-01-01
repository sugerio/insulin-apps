import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { formsNotOut, formsToAdd, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// New Jersey's 2026 NJ-1040 (rules/us/2026/states/nj/, SUG-9752; figures SUG-9736): what it refuses, each refusal
// stopping the printing; the rules the golden cases don't show on their own (the Tax Table's rows in Table B's 3.5% band,
// the Child Tax Credit's numbers); what Finish names that Taxi doesn't prepare; and which questions it asks of whom. The
// amounts are the golden cases' (us-2026/nj-*) or the figures' rules applied to them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const questions = (input: EngineInput, personId = "p1") =>
  new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.filter((id) => /^nj[A-Z]/.test(id));

/** What stands between each adult's return and its printing (Finish's "Before you file"), by person. */
function blockers(input: EngineInput): Record<string, string[]> {
  const result = new Evaluation(rules, input).result();
  const slips: Slip[] = input.slips.map((slip) => ({
    id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual",
    documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1,
  }));
  const year = { rules: rules as RuleSet, issues: [], answers: input.answers, slips };
  const couple = input.family.filingStatus === "joint";
  return Object.fromEntries(
    result.people.map((person) => {
      const other = result.people.find((each) => each.personId !== person.personId);
      return [person.personId, printBlockers(year, person, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

const toAdd = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).map((each) => each.form);

describe("New Jersey's 2026 NJ-1040", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance", () => {
    const person = new Evaluation(rules, golden("nj-single")).result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["New Jersey", "379", "0"],
    ]);
    expect(person.lines.filter((each) => each.id.startsWith("NJ1040.")).map((each) => each.id)).toEqual([
      "NJ1040.27", "NJ1040.29", "NJ1040.42", "NJ1040.43", "NJ1040.66", "NJ1040.80", "NJ1040.79",
    ]);
    expect(blockers(golden("nj-single")).p1).toEqual([]);
    // A Florida resident with the same W-2 gets no NJ-1040, and isn't asked New Jersey's questions.
    const florida = golden("nj-single");
    florida.people[0]!.province = "FL";
    florida.slips = florida.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "FL", "17": "0" } } : slip));
    for (const id of Object.keys(florida.answers.p1!)) if (/^nj[A-Z]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(questions(florida)).toEqual([]);
    expect(toAdd(florida).filter((form) => /NJ-|New Jersey|PAS-1/.test(form))).toEqual([]);
  });

  it("shows a joint NJ-1040 on the person preparing's return, and asks the spouse only about themselves", () => {
    const input = golden("nj-joint-children");
    const [self, spouse] = new Evaluation(rules, input).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("NJ")).length).toBe(7);
    expect(spouse!.lines.filter((each) => each.id.startsWith("NJ"))).toEqual([]);
    expect(questions(input, "p2").sort()).toEqual(["njDisabled", "njVeteran"]);
    expect(questions(input)).toEqual(
      expect.arrayContaining(["njVeteran", "njPartner", "njOtherItems", "njHealthCoverage", "njHomeStatus", "njPropertyTax", "njBest", "njUseTax", "njEstimatedPayments"]),
    );
  });

  it("asks about college of a dependent 14 to 21, and the exempt part of dividends only with dividends", () => {
    // The 19-year-old full-time student of nj-college-student counts on line 12; so would the 17-year-old of
    // nj-joint-children, at college, but not the 12-year-old, who isn't asked.
    expect(line(golden("nj-college-student"), "NJ1040.12")).toBe("1000");
    const family = golden("nj-joint-children");
    expect(new Evaluation(rules, family).result().people[0]!.missing.map((each) => each.question)).toEqual([]);
    for (const dependant of family.family.dependants) dependant.answers = { ...dependant.answers, njCollegeStudent: true };
    expect(line(family, "NJ1040.12")).toBe("1000");
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.questions;
    expect(asked(golden("nj-single"))).not.toContain("njExemptDividends");
    expect(asked(golden("nj-dividends-distributions"))).toContain("njExemptDividends");
  });

  it("works out the Tax Table's rows in Table B's 3.5% band with $1,155 subtracted, as the printed table does", () => {
    // nj-care-joint-ctc-80000 with $9,900 less New Jersey wages: taxable income $70,100, the row $70,100 to $70,150, whose
    // middle, $70,125, at 3.5% less $1,155 is $1,299.375: $1,299 (the schedule's $1,154.50 would give $1,300).
    const input = golden("nj-care-joint-ctc-80000");
    input.slips = input.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "16": String(Number(slip.boxes["16"]) - 9900) } } : slip));
    expect([line(input, "NJ1040.42"), line(input, "NJ1040.43")]).toEqual(["70100", "1299"]);
  });

  it("gives the Child Tax Credit for each dependent 5 or younger on lines 10 and 11, one with an ATIN too, and none filing separately", () => {
    // Married filing separately, no Child Tax Credit for a child; filing jointly, $250 at nj-care-joint-ctc-80000's $80,000.
    expect(line(golden("nj-separate"), "NJ.childTaxCredit")).toBe("0");
    expect(line(golden("nj-care-joint-ctc-80000"), "NJ.childTaxCredit")).toBe("250");
    // nj-low-income-eitc-ctc: a child of 5, line 42 blank, so $1,250; the exemption needs an SSN, an ITIN or an ATIN, and
    // the credit goes with it (N.J.S.A. 54A:4-17.1(a): a child "for which the taxpayer is allowed a deduction").
    const withNumber = (tin: string) => {
      const input = golden("nj-low-income-eitc-ctc");
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: false, dependantTin: tin };
      // An ITIN applied for with the return asks when it is mailed (the credit for other dependents): by the due date.
      if (tin === "applying") input.answers.p1 = { ...input.answers.p1, w7Mailed: "onTime" };
      return input;
    };
    expect([line(withNumber("itin"), "NJ1040.10"), line(withNumber("itin"), "NJ1040.65")]).toEqual(["1500", "1250"]);
    expect([line(withNumber("atin"), "NJ1040.10"), line(withNumber("atin"), "NJ1040.65")]).toEqual(["1500", "1250"]);
    // With the ATIN, the child isn't the federal credit's qualifying child: line 58 is 40% of its $575 without one.
    expect(["NJ1040.13", "NJ1040.58", "NJ1040.66", "NJ1040.80"].map((id) => line(withNumber("atin"), id))).toEqual(["2500", "230", "1480", "1480"]);
    expect([line(withNumber("none"), "NJ1040.10"), line(withNumber("none"), "NJ1040.65")]).toEqual(["0", "0"]);
    // An ITIN applied for with this return isn't a number to write on line 14 ([I-26] p.7; p.5's Form W-7 allowance is the
    // filer's and the spouse's): the child is on neither line 10 nor line 14, and line 65 doesn't count them (SUG-11226,
    // M4, case E: nj-ctc-itin-applied-for.json). A renewed ITIN is a number, so the child counts (L5).
    expect(["NJ1040.10", "NJ1040.13", "NJ1040.65", "NJ1040.80"].map((id) => line(withNumber("applying"), id))).toEqual(["0", "1000", "0", "230"]);
    expect([line(withNumber("renewing"), "NJ1040.10"), line(withNumber("renewing"), "NJ1040.65")]).toEqual(["1500", "1250"]);
  });

  it("says on the worksheet why a dependent whose ITIN is applied for isn't on the NJ-1040, and only then", () => {
    const newJersey = rules.states.find((state) => state.code === "NJ")!;
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      return stateNotes(newJersey, (id) => evaluation.line("p1", id).value).filter((text) => text.includes("ITIN"));
    };
    const withNumber = (tin: string) => {
      const input = golden("nj-low-income-eitc-ctc");
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: false, dependantTin: tin };
      // An ITIN applied for with the return asks when it is mailed (the credit for other dependents): by the due date.
      if (tin === "applying") input.answers.p1 = { ...input.answers.p1, w7Mailed: "onTime" };
      return input;
    };
    expect(notes(withNumber("applying"))).toEqual([expect.stringMatching(/^New Jersey: a dependent whose ITIN you apply for with this return isn't on the NJ-1040's lines 10 to 12 and 14/)]);
    for (const tin of ["itin", "renewing", "atin"]) expect(notes(withNumber(tin)), tin).toEqual([]);
    expect(notes(golden("nj-low-income-eitc-ctc"))).toEqual([]);
    // Only on a New Jersey return: a Florida resident's child applying for an ITIN gets no New Jersey note.
    const florida = withNumber("applying");
    florida.people[0]!.province = "FL";
    expect(notes(florida)).toEqual([]);
    // Nor on a return that claims no dependants (someone who must file can claim the filer): the child would be on no
    // line with a number either.
    const claimed = withNumber("applying");
    claimed.answers.p1 = { ...claimed.answers.p1, canBeClaimed: true, claimerRefundOnly: false };
    expect(line(claimed, "US.claimsDependants")).toBe("0");
    expect(notes(claimed)).toEqual([]);
  });

  it("asks a rent or property taxes under the filing threshold only of someone 65 or older, blind or disabled, whose $50 credit it changes", () => {
    // nj-threshold-single-at: 30, $10,000 of wages, at the threshold. The rent and property taxes are asked as figures
    // (required): asked of this tenant or homeowner, they would hold the return for an amount that changes nothing.
    const asked = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.missing.map((each) => each.question);
    for (const home of ["tenant", "homeowner", "both"]) {
      const under = changed("nj-threshold-single-at", { answers: { p1: { njHomeStatus: home } } });
      expect(asked(under), home).toEqual([]);
      expect(blockers(under).p1, home).toEqual([]);
    }
    // 65 or older, the same tenant is asked the rent, which gives the $50 credit (line 56).
    const senior = changed("nj-threshold-single-at", { answers: { p1: { njHomeStatus: "tenant" } } });
    senior.people[0]!.birthDate = "1955-03-03";
    expect(asked(senior)).toEqual(["njRent"]);
    senior.answers.p1 = { ...senior.answers.p1, njRent: "10000" };
    expect([line(senior, "NJ.required"), line(senior, "NJ1040.56")]).toEqual(["0", "50"]);
    // Over the threshold, every tenant is asked it (nj-tenant-credit, without its rent).
    const over = golden("nj-tenant-credit");
    delete over.answers.p1!.njRent;
    expect(asked(over)).toEqual(["njRent"]);
  });

  it("prints on the Division's 2026 forms, which Finish and the worksheet don't name as not out, nor the IRS's 2026 Form 1040, which prints too", () => {
    // State.yaml names its form as forms.yaml's title starts, "Form NJ-1040" (PR #176's e2e, B1).
    for (const name of ["nj-single", "nj-joint-children", "nj-self-employed", "nj-low-income-eitc-ctc"]) {
      const notOut = formsNotOut(rules, new Evaluation(rules, golden(name)), "p1");
      expect(notOut.map((each) => each.agency), name).not.toContain("New Jersey Division of Taxation");
      expect(notOut.find((each) => each.agency === "IRS")?.forms ?? [], name).not.toContain("Form 1040, U.S. Individual Income Tax Return");
    }
  });

  it("takes back no more than an IRA's withdrawals on Worksheet C when the contributions not yet recovered pass its value", () => {
    // nj-retirees-joint's spouse, with $20,000 withdrawn, an IRA worth nothing at the end of the year and $30,000 of
    // contributions not yet recovered: all of the $20,000 comes back (line 8) and none of it is taxed (line 7), so the
    // husband's $30,000 pension stays on line 20a.
    const lost = changed("nj-retirees-joint", { answers: { p2: { njIraValue: "0", njIraUnrecovered: "30000" } } });
    expect(["NJWSC.5", "NJWSC.7", "NJWSC.8"].map((id) => line(lost, id, "p2"))).toEqual(["0", "0", "20000"]);
    expect([line(lost, "NJ1040.20a"), line(lost, "NJ1040.20b")]).toEqual(["30000", "20000"]);
  });

  it("counts half of a joint account's net loss as the other spouse's, for the other retirement income exclusion of the spouse 62 or older", () => {
    // nj-one-spouse-62 with sales: Gus, 62 or older, gained $10,000 on sales of his own and lost $4,000 in an account he
    // holds with May, both on his 1099-B; May gained $4,000 on her own. Half of the joint loss is May's, so Gus's own
    // income is his $40,000 pension, half of the $6,000 joint interest and $8,000 of gains: line 28b is $11,000.
    const sales = { hasBrokerSales: true, hasLossCarryover: false, brokerBasisCorrection: false, hasOtherSales: false };
    const input = changed("nj-one-spouse-62", {
      answers: { p1: { ...sales, njJointGains: "0", njJointLoss: "4000" }, p2: { ...sales, njJointGains: "0", njJointLoss: "0" } },
      add: [
        { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "30000", "1E": "20000" } },
        { id: "p1-b-1", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "6000", "1E": "10000" } },
        { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "9000", "1E": "5000" } },
      ],
    });
    expect(questions(input)).toEqual(expect.arrayContaining(["njJointGains", "njJointLoss"]));
    // The two answers cover the same income, so a joint account's distributions net against its sales' loss.
    expect([rules.questions.get("njJointGains")!.ask, rules.questions.get("njJointLoss")!.ask].map((ask) => ask.includes("Forms 1099-B and capital gain distributions"))).toEqual([true, true]);
    expect([line(input, "NJ1040.19"), line(input, "NJ.own27"), line(input, "NJ1040.28b")]).toEqual(["10000", "51000", "11000"]);
    // Gus's own $4,000 gain and the joint $4,000 loss net to 0 on his forms: he is still asked, and $2,000 of the
    // couple's $4,000 of gains is his, so line 28b is $5,000.
    const netted = changed("nj-one-spouse-62", {
      answers: { p1: { ...sales, njJointGains: "0", njJointLoss: "4000" }, p2: { ...sales, njJointGains: "0", njJointLoss: "0" } },
      add: [
        { id: "p1-b-0", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "14000", "1E": "10000" } },
        { id: "p1-b-1", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "6000", "1E": "10000" } },
        { id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "9000", "1E": "5000" } },
      ],
    });
    expect([line(netted, "NJ.ownGains"), line(netted, "NJ1040.19")]).toEqual(["0", "4000"]);
    expect(questions(netted)).toEqual(expect.arrayContaining(["njJointGains", "njJointLoss"]));
    expect([line(netted, "NJ.own27"), line(netted, "NJ1040.28b")]).toEqual(["45000", "5000"]);
  });

  it("asks only for the joint accounts' interest and dividends New Jersey taxes, never more than this person's", () => {
    // nj-one-spouse-62: Gus's $6,000 of interest is all from a joint account. An answer over it (one that counted interest
    // New Jersey doesn't tax, line 16b) takes no more than the $6,000, so half of it is May's as before.
    expect(rules.questions.get("njJointInterestDividends")!.ask).toContain("New Jersey taxes");
    const over = changed("nj-one-spouse-62", { answers: { p1: { njJointInterestDividends: "60000" } } });
    expect([line(over, "NJ.ownJointInterestDividends"), line(over, "NJ.own27"), line(over, "NJ1040.28b")]).toEqual(["6000", "43000", "3000"]);
  });

  it("takes the interest from the U.S. territories' bonds off line 16a, as New Jersey's own, taxes other states', and refuses a sale of them", () => {
    // nj-territory-bond-interest: of box 8's $1,500, $1,000 is from Puerto Rico bonds, which no state may tax (48 USC 745;
    // GIT-5), and $500 from New York City bonds. The question asks for both kinds New Jersey doesn't tax (incident SUG-10842).
    const question = rules.questions.get("njExemptInterestNJ")!;
    expect(question.ask).toContain("the part New Jersey doesn't tax");
    for (const issuer of ["New Jersey or its towns", "Puerto Rico", "Guam", "the U.S. Virgin Islands", "the Northern Mariana Islands", "American Samoa (its bonds issued after October 16, 2004"]) {
      expect(question.help, issuer).toContain(issuer);
    }
    const input = golden("nj-territory-bond-interest");
    expect([line(input, "NJ.ownExemptInterest"), line(input, "NJ1040.16a"), line(input, "NJ1040.16b")]).toEqual(["1000", "620", "1000"]);
    // Their gains are exempt too (GIT-5 pp. 2, 6-7): a sale of them is refused, as one of U.S. or New Jersey bonds, and
    // left off Schedule NJ-DOP's line 1.
    expect(rules.questions.get("njOtherItems")!.ask).toContain("a sale of U.S., New Jersey or U.S. territory bonds");
    expect(rules.states.find((state) => state.code === "NJ")!.notes.find((note) => note.line === "NJ.saleRows")!.text).toContain("Leave out sales of U.S., New Jersey or U.S. territory bonds");
  });

  it("names the territories' bonds in a qualified investment fund's exempt dividends, and refuses a sale of its shares or exempt capital gain distributions", () => {
    // N.J.S.A. 54A:6-14.1 leaves out a qualified investment fund's distributions attributable to interest or gain from the
    // obligations of 54A:6-14, the territories' included; line 17 takes the answer off, as nj-dividends-distributions does.
    const dividends = rules.questions.get("njExemptDividends")!.help;
    for (const words of ["Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa", "the fund tells you the share by February 15", "another fund's dividends from U.S. government obligations"]) {
      expect(dividends, words).toContain(words);
    }
    // 54A:5-1(c) leaves a gain on shares of a qualified investment fund off Schedule NJ-DOP line 1, and line 2's
    // instructions leave out a fund's capital gain distributions New Jersey doesn't tax: both are refused, as a sale of
    // exempt bonds is, since line 1 takes every 1099-B and line 2 all of box 2a.
    const other = rules.questions.get("njOtherItems")!;
    expect(other.ask).toContain("a sale of U.S., New Jersey or U.S. territory bonds or of shares of a New Jersey qualified investment fund, or capital gain distributions (Form 1099-DIV, box 2a) a fund says New Jersey doesn't tax;");
    expect(other.help).toContain("Schedule NJ-DOP lines 1 and 2");
    expect(rules.states.find((state) => state.code === "NJ")!.notes.find((note) => note.line === "NJ.saleRows")!.text).toContain("Leave out sales of U.S., New Jersey or U.S. territory bonds, and of shares of a New Jersey qualified investment fund.");
  });

  describe("refuses, and stops the printing,", () => {
    const cases: [string, EngineInput, string][] = [
      [
        "a civil union couple, or a registered domestic partner claimed",
        changed("nj-single", { answers: { p1: { njPartner: true } } }),
        "Taxi doesn't prepare a New Jersey return for a civil union couple, or one that claims a registered domestic partner: New Jersey taxes them as spouses, with a filing status that may differ from your federal one",
      ],
      [
        "the items its NJ-1040 doesn't cover",
        changed("nj-single", { answers: { p1: { njOtherItems: true } } }),
        "Taxi's New Jersey return doesn't cover the items you said apply: the Special Exclusion for people who will never receive social security (line 28b), alimony paid or received, gambling or lottery winnings, a qualified conservation contribution, the Health Enterprise Zone deduction, the organ or bone marrow donation deduction, the sheltered workshop, Gold Star or organ donor employer credits, the Wounded Warrior Caregivers credit, meals, lodging, business expense or moving reimbursements excluded from your W-2 wages, a sale of U.S., New Jersey or U.S. territory bonds or of shares of a New Jersey qualified investment fund, or capital gain distributions New Jersey doesn't tax",
      ],
      [
        "an HSA that earned anything",
        golden("nj-hsa-earnings"),
        "New Jersey doesn't treat an HSA as tax-free, and its NJ-1040 instructions don't say how to report the HSA's earnings, so Taxi doesn't prepare this return when your HSA earned anything in 2026",
      ],
      [
        "a month without health coverage over the filing threshold",
        golden("nj-no-health-coverage"),
        "Someone in your tax household went without health coverage in 2026: you may owe New Jersey's shared responsibility payment (Schedule NJ-HCC and Worksheet L), which Taxi doesn't work out yet",
      ],
      [
        "a Senior Freeze applicant's property tax deduction or credit",
        changed("nj-retirees-joint", { answers: { p1: { njSeniorFreeze: true } } }),
        "As a Senior Freeze (PAS-1) applicant, your property tax deduction or credit uses your base year's property taxes (NJ-1040 Worksheet H, line 1), which Taxi doesn't work out yet",
      ],
      [
        "spouses filing separately whose college deductions together pass the limits",
        changed("nj-separate", { answers: { p1: { njBest: "6000" }, p2: { njBest: "5000" } } }),
        "Filing separately, your and your spouse's New Jersey college deductions (lines 37a to 37c) together can't pass $10,000 for NJBEST, $2,500 for NJCLASS or $10,000 for tuition: split them between your returns at Deductions",
      ],
      [
        "the NJEITC when the federal return pays back a public benefit (Schedule 3-A)",
        golden("nj-public-benefit"),
        "Your federal return pays back part of your refundable credits as a federal public benefit (Schedule 3-A). New Jersey's instructions don't say whether its earned income tax credit (NJ-1040 line 58) is 40% of the federal credit before or after that payback, so Taxi doesn't prepare this return: you may still be owed the New Jersey credit",
      ],
      [
        // A W-2 with a New York line beside New Jersey's gets Schedule NJ-COJ (test/engine/new-jersey-coj.test.ts); one that
        // names no state stays refused.
        "a W-2 that names no state, in the shared words naming Schedule NJ-COJ",
        changed("nj-single", { slips: golden("nj-single").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: Object.fromEntries(Object.entries(slip.boxes).filter(([box]) => box !== "15")) } : slip)) }),
        "A form shows wages or state tax withheld for no state named, or state tax withheld for a state other than New Jersey on income other than wages: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi works out the credit for tax paid to another state (Schedule NJ-COJ) on your New Jersey return only for wages another state taxed",
      ],
      [
        // A part-year resident gets the NJ-1040 for the months in New Jersey (test/engine/new-jersey-part-year.test.ts),
        // but not for two New Jersey periods (R-PY1).
        "a part-year resident who lived in New Jersey for two parts of the year",
        changed("nj-single", { answers: { p1: { livedInStateAllYear: false, residence1State: "NJ", residence2State: "NY", residence2From: "2026-03-01", residence3State: "NJ", residence3From: "2026-09-01" } } }),
        "You lived in New Jersey for two separate parts of 2026, or in more than two states: Taxi prepares the NJ-1040 for one New Jersey period only",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
        expect(new Evaluation(rules, input).result().people[0]!.lines.find((each) => each.id === "NJ1040.79")!.value).toBeNull();
      });
    }

    it("each spouse filing separately, for their college deductions together", () => {
      const input = changed("nj-separate", { answers: { p1: { njClass: "2000" }, p2: { njClass: "1000" } } });
      for (const personId of ["p1", "p2"]) expect(unhandled(input, personId).some((text) => text.startsWith("Filing separately, your and your spouse's New Jersey college deductions")), personId).toBe(true);
      // Within the limits together, nothing is refused; nor where one spouse can't deduct (line 29 over $200,000).
      expect(unhandled(changed("nj-separate", { answers: { p1: { njClass: "1500" }, p2: { njClass: "1000" } } }))).toEqual([]);
      const over = changed("nj-separate", { answers: { p1: { njBest: "8000" }, p2: { njBest: "4000" } } });
      over.slips = over.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "210000", "16": "210000" } } : slip));
      expect([line(over, "NJ1040.29"), line(over, "NJ1040.37a"), line(over, "NJ1040.37a", "p2")]).toEqual(["210000", "0", "4000"]);
      expect(unhandled(over)).toEqual([]);
    });

    it("no month without coverage at or under the filing threshold, nor for someone another can claim", () => {
      expect(unhandled(changed("nj-threshold-single-at", { answers: { p1: { njHealthCoverage: false } } }))).toEqual([]);
      const claimable = changed("nj-single", { answers: { p1: { canBeClaimed: true, njHealthCoverage: false } } });
      expect(line(claimable, "NJ.required")).toBe("1");
      expect(unhandled(claimable).filter((text) => text.includes("shared responsibility payment"))).toEqual([]);
      expect(questions(claimable)).not.toContain("njHealthCoverage");
    });
  });

  // Taxi Lead's checklist on SUG-9752 (SUG-11002): how the NJ-1040 treats a married person who doesn't file jointly, a
  // spouse whose return Taxi doesn't read, and someone another can claim as a dependent. Each answer is the 2026 booklet's
  // ([I-26]); where it leaves a married person's return open, Taxi refuses it.
  describe("a married person not filing jointly, and dependency", () => {
    /** A golden case's single filer, married and filing apart from a spouse whose return Taxi doesn't prepare. */
    function apart(name: string, answers: Record<string, string | boolean> = {}): EngineInput {
      const input = golden(name);
      input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
      input.answers.p1 = {
        ...input.answers.p1, spouseNonresidentAlien: false, partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false,
        heldCommunityProperty: false, spouseItemizes: false, separateSpouseBoxes: false, ...answers,
      };
      return input;
    }
    const separated =
      "You take the federal earned income credit as a married person not filing jointly who didn't live apart from their spouse for all of the last 6 months of 2026. New Jersey's instructions allow its earned income tax credit (NJ-1040 line 58) to a married person not filing jointly only when they lived apart from their spouse for the last six months, so Taxi doesn't prepare this return";
    const collegeApart =
      "Filing apart from your spouse, your and your spouse's New Jersey college deductions (lines 37a to 37c) together can't pass $10,000 for NJBEST, $2,500 for NJCLASS or $10,000 for tuition: lower yours at Deductions, or have your spouse lower theirs, until each fits, then answer No there";
    const sameHome =
      "As a married head of household who kept the same main home as your spouse, New Jersey's instructions don't say whether you enter half of its property taxes or rent, with half the deduction's limit, as spouses filing separately do, so Taxi doesn't prepare this return";

    it("a married head of household is head of household throughout: Table B, the $20,000 threshold, the Child Tax Credit", () => {
      const hoh = apart("nj-hoh-two-children", { livedApartLastSixMonths: true, paidHalfOfHome: true, njSameHomeSeparate: false });
      expect([line(hoh, "US.marriedHoh"), line(hoh, "NJ.tableB"), line(hoh, "NJ.threshold"), line(hoh, "NJ1040.65")]).toEqual(["1", "1", "20000", "500"]);
      expect(line(hoh, "NJ1040.42")).toBe(line(golden("nj-hoh-two-children"), "NJ1040.42"));
      expect(unhandled(hoh)).toEqual([]);
    });

    it("gives the NJEITC to a married person not filing jointly who lived apart the last six months, and refuses it after a separation agreement alone", () => {
      // Married head of household, apart all of the last six months: 40% of the federal $6,024.
      const hoh = apart("nj-eitc-two-children", { livedApartLastSixMonths: true });
      expect([line(hoh, "US.marriedHoh"), line(hoh, "F1040.27a"), line(hoh, "NJ1040.58")]).toEqual(["1", "6024", "2410"]);
      expect(unhandled(hoh)).toEqual([]);
      // Filing separately under a written separation agreement, without six months apart: the federal credit is allowed
      // (IRC 32(d)(2)(B)(ii)); the booklet's line 58 names only the six months apart, so the return is refused.
      const agreement = apart("nj-eitc-two-children", { livedApartLastSixMonths: false, legalSeparationApart: true });
      expect([line(agreement, "US.separate"), line(agreement, "F1040.27a")]).toEqual(["1", "6024"]);
      expect(unhandled(agreement)).toContain(separated);
      expect(blockers(agreement).p1).toContain(separated);
      expect(line(agreement, "NJ1040.79")).toBeNull();
    });

    it("filing separately at a low income: the $10,000 threshold, no NJEITC without a child, and the $25 property tax credit in the same home", () => {
      expect([line(apart("nj-threshold-single-at"), "NJ.required"), line(apart("nj-threshold-single-at"), "NJ1040.43")]).toEqual(["0", "0"]);
      const over = apart("nj-threshold-single-over");
      expect([line(over, "NJ.required"), line(over, "NJ1040.43"), line(over, "NJ1040.58")]).toEqual(["1", "126", "0"]);
      // Seniors under the threshold, each filing separately in the home they keep together: half its taxes and $25 each.
      const seniors = golden("nj-retirees-joint");
      seniors.family.filingStatus = "separate";
      for (const id of ["p1", "p2"]) {
        Object.assign(seniors.answers[id]!, { njHomeStatus: "homeowner", njPropertyTax: "8000", njSameHomeSeparate: true, njSeniorFreeze: false, livedApartAllYear: false, livedInCommunityState: false });
      }
      for (const id of ["p1", "p2"]) expect([line(seniors, "NJ.required", id), line(seniors, "NJ1040.40a", id), line(seniors, "NJ1040.56", id)]).toEqual(["0", "4000", "25"]);
      seniors.answers.p2!.njSameHomeSeparate = false;
      expect(line(seniors, "NJ1040.56", "p2")).toBe("50");
    });

    it("the $266 age rule meets every other federal test: not for someone else's qualifying child", () => {
      const asChild = (answer: string) => line(changed("nj-eitc-age-under-25", { answers: { p1: { qualifyingChildOfOther: answer } } }), "NJ1040.58");
      expect([asChild("taxpayer"), asChild("refundOnly"), asChild("no")]).toEqual(["0", "266", "266"]);
      // Someone who can be claimed, whose claimer files only for a refund, meets the federal test as the federal credit
      // takes it (N.J.S.A. 54A:4-7(a)(4)), unless they are listed as a dependent on that return (line 58).
      const claimable = (refundOnly: boolean, listed: boolean) =>
        changed("nj-eitc-age-under-25", { answers: { p1: { canBeClaimed: true, claimerRefundOnly: refundOnly, claimedAsDependent: listed } } });
      expect([line(claimable(true, false), "NJ1040.58"), line(claimable(true, true), "NJ1040.58"), line(claimable(false, false), "NJ1040.58")]).toEqual(["266", "0", "0"]);
      expect(["NJ1040.29", "NJ1040.43", "NJ1040.66", "NJ1040.80"].map((id) => line(claimable(true, false), id))).toEqual(["9000", "0", "266", "266"]);
      const unanswered = changed("nj-eitc-age-under-25", { answers: { p1: { canBeClaimed: true } } });
      delete unanswered.answers.p1!.claimerRefundOnly;
      expect(new Evaluation(rules, unanswered).result().people[0]!.missing.map((each) => each.question)).toContain("claimerRefundOnly");
      // Filing separately without a child, no NJEITC at all.
      expect(line(apart("nj-eitc-age-under-25", { qualifyingChildOfOther: "no" }), "NJ1040.58")).toBe("0");
    });

    it("gives the regular exemption to someone another claims, and refuses a joint return's months without coverage unless both can be claimed", () => {
      const claimed = changed("nj-single", { answers: { p1: { canBeClaimed: true, claimedAsDependent: true } } });
      expect(line(claimed, "NJ1040.6")).toBe("1000");
      // [I-26] p.38: on a joint return where one spouse can be claimed, the other still owes for their household.
      const oneClaimable = changed("nj-joint-children", { answers: { p1: { njHealthCoverage: false }, p2: { canBeClaimed: true } } });
      expect(unhandled(oneClaimable)).toContain(
        "Someone in your tax household went without health coverage in 2026: you may owe New Jersey's shared responsibility payment (Schedule NJ-HCC and Worksheet L), which Taxi doesn't work out yet",
      );
    });

    it("asks whether a spouse whose return Taxi doesn't read claims the college deductions too, and refuses a Yes", () => {
      expect(questions(apart("nj-single", { livedApartLastSixMonths: false }))).not.toContain("njSpouseCollege");
      const best = apart("nj-single", { livedApartLastSixMonths: false, njBest: "4000" });
      expect(questions(best)).toContain("njSpouseCollege");
      expect(unhandled({ ...best, answers: { ...best.answers, p1: { ...best.answers.p1, njSpouseCollege: false } } })).toEqual([]);
      const both = { ...best, answers: { ...best.answers, p1: { ...best.answers.p1, njSpouseCollege: true } } };
      expect(unhandled(both)).toContain(collegeApart);
      expect(blockers(both).p1).toContain(collegeApart);
      // Spouses whose separate returns are both prepared here are checked by their amounts, and not asked.
      expect(questions(changed("nj-separate", { answers: { p1: { njClass: "1500" }, p2: { njClass: "1000" } } }))).not.toContain("njSpouseCollege");
    });

    it("asks a married head of household whether they kept the same main home as their spouse, and refuses a Yes", () => {
      const hoh = apart("nj-hoh-two-children", { livedApartLastSixMonths: true, paidHalfOfHome: true });
      expect(questions(hoh)).toContain("njSameHomeSeparate");
      const shared = changed("nj-hoh-two-children");
      shared.family = hoh.family;
      shared.answers.p1 = { ...hoh.answers.p1, njSameHomeSeparate: true };
      expect(unhandled(shared)).toContain(sameHome);
      expect(blockers(shared).p1).toContain(sameHome);
      // Not kept together: the whole of the home's taxes or rent, as a head of household.
      const own = { ...shared, answers: { ...shared.answers, p1: { ...shared.answers.p1, njSameHomeSeparate: false } } };
      expect(line(own, "NJ1040.40a")).toBe(line(golden("nj-hoh-two-children"), "NJ1040.40a"));
    });
  });

  // The Division's forms (SUG-10763 §2.5 and §6; Taxi Lead's answer Q1 on SUG-9752), as npm run form-layout measured
  // them: the NJ-1040 one digit to a box with its cents in theirs (J1), never a loss (J2), line 51's "0" and "00" (J3);
  // the schedules' dollars and cents each in their own box.
  describe("prints on the Division's forms", () => {
    const filled = (input: EngineInput, personId = "p1") =>
      fillForms(rules, new Evaluation(rules, input), personId, personalFacts(input, personId, { joint: input.family.filingStatus === "joint" }));
    const form = (input: EngineInput, id: string) => filled(input).find((each) => each.form.id === id)!;

    it("the NJ-1040 one digit to a box, line 51's zero, and each count in its box", () => {
      const nj = form(golden("nj-joint-children"), "NJ1040");
      const amount = (key: string) => nj.amounts.find((each) => each.key === key)!;
      expect([amount("15").value.toString(), amount("15").digitCells !== undefined]).toEqual(["120000", true]);
      expect([amount("51").value.toString(), amount("51").digitCells !== undefined]).toEqual(["0", true]);
      expect(nj.amounts.every((each) => each.digitCells !== undefined || ["6", "7", "8", "9", "10", "11", "12"].includes(each.key))).toBe(true);
      expect(nj.marks.filter((each) => each.kind === "count").map((each) => [each.key, "text" in each ? each.text : ""])).toEqual(
        expect.arrayContaining([["regularCount", "2"], ["veteranCount", "1"], ["childrenCount", "3"]]),
      );
      expect(filled(golden("nj-joint-children"), "p2").filter((each) => each.form.id.startsWith("NJ"))).toEqual([]);
    });

    it("fills in line 65's number of children, line 53c's oval for Schedule NJ-HCC and page 1's digital-asset question", () => {
      const ticks = (input: EngineInput) => form(input, "NJ1040").marks.filter((each) => each.kind === "tick").map((each) => each.key);
      const counted = (input: EngineInput) => form(input, "NJ1040").marks.find((each) => each.key === "ctcCount");
      // nj-low-income-eitc-ctc: one child of 5 gets $1,250 on line 65, and the box beside it says how many.
      const young = counted(golden("nj-low-income-eitc-ctc"));
      expect([line(golden("nj-low-income-eitc-ctc"), "NJ1040.65"), young && "text" in young ? young.text : null]).toEqual(["1250", "1"]);
      expect(counted(golden("nj-single"))).toBeUndefined();
      // Over the threshold Schedule NJ-HCC is enclosed, and line 53c says so; the digital-asset answer is the federal one.
      expect(ticks(golden("nj-joint-children"))).toEqual(expect.arrayContaining(["hccEnclosed", "digitalAssetsNo"]));
      expect(ticks(golden("nj-joint-children"))).not.toContain("digitalAssetsYes");
      expect(ticks(changed("nj-joint-children", { answers: { p2: { digitalAssets: true } } })).filter((key) => key.startsWith("digitalAssets"))).toEqual(["digitalAssetsYes"]);
      expect(ticks(golden("nj-threshold-single-at"))).not.toContain("hccEnclosed");
    });

    it("refuses to print a negative amount on the NJ-1040, which takes no loss (J2)", () => {
      expect(() => filled(changed("nj-single", { answers: { p1: { njEstimatedPayments: "-100" } } }))).toThrow("its line 57");
    });

    it("leaves line 42 at 0 when the property tax deduction passes taxable income, and prints the return", () => {
      // nj-threshold-single-over at $10,500 of New Jersey wages, a homeowner whose $12,000 of property taxes save $133 of
      // tax: the deduction (line 41) is the better one, and line 42 is 0, not a loss.
      const input = changed("nj-threshold-single-over", { answers: { p1: { njHomeStatus: "homeowner", njPropertyTax: "12000" } } });
      input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "16": "10500" } } : slip));
      expect(["NJ1040.39", "NJ1040.41", "NJ1040.42", "NJ1040.43"].map((id) => line(input, id))).toEqual(["9500", "12000", "0", "0"]);
      expect(form(input, "NJ1040").amounts.find((each) => each.key === "41")!.value.toString()).toBe("12000");
    });

    it("at or under the filing threshold, lines 12 and 13 with a college student asked about, and lines 30 to 50 blank but for a senior's property taxes", () => {
      // nj-college-student at $15,000 of New Jersey wages, under its $20,000 threshold: line 13 is printed, so its
      // 19-year-old is still asked about college.
      const student = golden("nj-college-student");
      student.slips = student.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "16": "15000" } } : slip));
      expect(line(student, "NJ.required")).toBe("0");
      const unasked = structuredClone(student);
      delete unasked.family.dependants[0]!.answers!.njCollegeStudent;
      expect(new Evaluation(rules, unasked).result().dependants[0]!.missing.map((each) => each.question)).toEqual(["njCollegeStudent"]);
      const printed = form(student, "NJ1040");
      const count12 = printed.marks.find((each) => each.key === "12");
      expect([count12 && "text" in count12 ? count12.text : null, printed.amounts.find((each) => each.key === "13")!.value.toString()]).toEqual(["1000", "3500"]);
      // A tenant under the threshold: no line 40a, nor its oval on line 40b ([I-26] p.20: lines 30 to 50 stay blank).
      const ticks = (input: EngineInput) => form(input, "NJ1040").marks.filter((each) => each.kind === "tick").map((each) => each.key);
      const tenant = changed("nj-threshold-single-at", { answers: { p1: { njHomeStatus: "tenant", njRent: "10000" } } });
      expect([line(tenant, "NJ.required"), line(tenant, "NJ1040.40a")]).toEqual(["0", "1800"]);
      expect(form(tenant, "NJ1040").amounts.map((each) => each.key)).not.toContain("40a");
      expect(ticks(tenant)).not.toContain("tenant");
      // Over it, line 40a with its oval; and a senior under it, for the $50 credit (line 56), too.
      expect(form(golden("nj-tenant-credit"), "NJ1040").amounts.find((each) => each.key === "40a")!.value.toString()).toBe("1800");
      expect(ticks(golden("nj-tenant-credit"))).toEqual(expect.arrayContaining(["tenant"]));
      const senior = changed("nj-threshold-single-at", { answers: { p1: { njHomeStatus: "homeowner", njPropertyTax: "3000", njSeniorFreeze: false } } });
      senior.people[0]!.birthDate = "1955-03-03";
      expect([line(senior, "NJ.required"), line(senior, "NJ1040.56")]).toEqual(["0", "50"]);
      expect(form(senior, "NJ1040").amounts.find((each) => each.key === "40a")!.value.toString()).toBe("3000");
      expect(ticks(senior)).toEqual(expect.arrayContaining(["homeowner"]));
      expect(ticks(senior)).not.toContain("tenant");
    });

    it("the schedules' dollars and cents in their own boxes, and NJ-BUS-2's losses in the parentheses it prints", () => {
      const self = golden("nj-self-employed");
      expect(filled(self).map((each) => each.form.id).filter((id) => id.startsWith("NJ"))).toEqual(["NJ1040", "NJBUS1", "NJBUS2", "NJHCC"]);
      const bus1 = form(self, "NJBUS1").amounts.find((each) => each.key === "4")!;
      expect([bus1.value.toString(), bus1.plain ?? false]).toEqual(["52000", false]);
      expect(form(self, "NJBUS2").amounts.map((each) => [each.key, each.value.toString()])).toEqual(
        expect.arrayContaining([["5b", "2000"], ["6b", "50000"], ["9", "2000"], ["11", "1000"]]),
      );
      expect(form(golden("nj-gains-netting-joint"), "NJDOP").amounts.map((each) => [each.key, each.value.toString()])).toEqual([["2", "1000"], ["4", "22000"]]);
      // What it leaves for the person, said on the worksheet: each business's row, and each sale on NJ-DOP's line 1.
      const notes = rules.states.find((each) => each.code === "NJ")!.notes ?? [];
      expect(notes.find((each) => each.line === "NJ.businessRows")!.text).toMatch(/^New Jersey: on Schedule NJ-BUS-1, Part I, write each business's name/);
      expect(notes.find((each) => each.line === "NJ.saleRows")!.text).toMatch(/^New Jersey: on Schedule NJ-DOP, line 1, list each sale/);
      expect([line(self, "NJ.businessRows"), line(self, "NJ.saleRows")]).toEqual(["1", "0"]);
      expect([line(golden("nj-gains-netting-joint"), "NJ.businessRows"), line(golden("nj-gains-netting-joint"), "NJ.saleRows")]).toEqual(["0", "1"]);
      expect(filled(golden("nj-single")).map((each) => each.form.id).filter((id) => id.startsWith("NJ"))).toEqual(["NJ1040", "NJHCC"]);
    });

    it("NJ-BUS-2's percentage on line 10 and in line 11's text, and a loss carried past the business's income on 6b and 12", () => {
      const self = golden("nj-self-employed");
      expect(form(self, "NJBUS2").marks.filter((each) => each.kind === "count").map((each) => [each.key, "text" in each ? each.text : ""])).toEqual([["10", "50"], ["11%", "50"]]);
      // A $60,000 loss carried from 2025 against $52,000 of business income: 6b is a loss of $8,000 (in brackets, as the
      // column takes one), line 8 is 0, and line 12 carries the $8,000 to 2027, unsigned in its printed parentheses.
      const amounts = Object.fromEntries(form(changed("nj-self-employed", { answers: { p1: { njBusLossCarryforward: "60000" } } }), "NJBUS2").amounts.map((each) => [each.key, each.value.toString()]));
      expect([amounts["5b"], amounts["6b"], amounts["8"], amounts["12"]]).toEqual(["60000", "-8000", "0", "8000"]);
    });

    it("the schedules of a business or a sale that nets to 0, with what's left to write", () => {
      const sale = changed("nj-single", { answers: { p1: { hasBrokerSales: true } }, add: [{ id: "p1-b-1", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "A", "1D": "1000", "1E": "1000" } }] });
      expect([line(sale, "NJDOP.1"), line(sale, "NJ.saleRows")]).toEqual(["0", "1"]);
      expect(new Evaluation(rules, sale).evaluate("p1", rules.forms.get("NJDOP")!.applies).value).toBe(true);
      expect(new Evaluation(rules, golden("nj-single")).evaluate("p1", rules.forms.get("NJDOP")!.applies).value).toBe(false);
    });

    it("says what the person writes by hand that Taxi can't: each business's New Jersey profit, and a qualifying widow(er)'s year", () => {
      const notes = rules.states.find((each) => each.code === "NJ")!.notes ?? [];
      // NJ-BUS-1's line 4 deducts all of a business's meals (NJ.ownBusiness), so each row it adds up does too.
      expect(notes.find((each) => each.line === "NJ.businessRows")!.text).toContain("less the business meals your federal return didn't deduct");
      // Line 5's ovals ask which of the two years before the spouse died; the federal answer says only that it was one of them.
      expect(notes.find((each) => each.line === "US.qss")!.text).toBe("New Jersey: on the NJ-1040's line 5, fill in the oval of the year your spouse died, 2024 or 2025.");
      expect(notes.find((each) => each.line === "NJ.mfs")!.text).toBe("New Jersey: on the NJ-1040's line 3, write your spouse's social security number.");
    });
  });

  describe("names on Finish what Taxi doesn't prepare", () => {
    it("the payment voucher when New Jersey tax is owed, and the ANCHOR and Stay NJ application for a homeowner or tenant", () => {
      expect(toAdd(golden("nj-high-income"))).toContain("Form NJ-1040-V, the payment voucher, with your check");
      expect(toAdd(golden("nj-single"))).not.toContain("Form NJ-1040-V, the payment voucher, with your check");
      expect(toAdd(golden("nj-single"))).toContain("The ANCHOR and Stay NJ property tax relief application (Form PAS-1), if you qualify");
      expect(toAdd(golden("nj-tips"))).not.toContain("The ANCHOR and Stay NJ property tax relief application (Form PAS-1), if you qualify");
    });

    it("Form NJ-2450 with New Jersey wages from two employers, and the NJ-EZ Enroll form for someone uninsured now", () => {
      const twoJobs = changed("nj-single", { add: [{ id: "p1-w2-1", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000", "15": "NJ", "16": "1000", "17": "20" } }] });
      expect(toAdd(twoJobs)).toContain("Form NJ-2450, Claim for Excess UI/WF/SWF, Disability and Family Leave Insurance Withheld, if it applies");
      expect(toAdd(golden("nj-single"))).not.toContain("Form NJ-2450, Claim for Excess UI/WF/SWF, Disability and Family Leave Insurance Withheld, if it applies");
      expect(toAdd(changed("nj-single", { answers: { p1: { njUninsuredNow: true } } }))).toContain("The NJ-EZ Enroll form, with your NJ-1040");
    });

    it("the copies the Division asks for: Form 2441 with the care credit, Schedule C with a business", () => {
      expect(toAdd(golden("nj-care-one-child"))).toContain("A copy of your federal Form 2441, with your NJ-1040");
      expect(toAdd(golden("nj-self-employed"))).toContain("A copy of your federal Schedule C, with your NJ-1040");
      expect(toAdd(golden("nj-single"))).not.toContain("A copy of your federal Schedule C, with your NJ-1040");
    });
  });
});
