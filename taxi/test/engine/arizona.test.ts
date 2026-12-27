import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Arizona's 2026 Form 140 (rules/us/2026/states/az/, SUG-6859; figures SUG-9738): what it refuses, each refusal stopping
// the printing; who counts in box 8 and for the credit for increased excise taxes (claimed, not can be claimed: Taxi
// Lead's answer on SUG-6859); and which questions it asks of whom. The amounts are the golden cases'
// (test/golden/us-2026/az-*.json); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const unhandled = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const arizonaQuestions = (input: EngineInput, personId = "p1") => person(input, personId).questions.filter((id) => /^az[A-Z0-9]/.test(id));
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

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
    result.people.map((each) => {
      const other = result.people.find((them) => them.personId !== each.personId);
      return [each.personId, printBlockers(year, each, other ? { name: "Spouse", result: other, joint: couple } : undefined).map((blocker) => blocker.text)];
    }),
  );
}

/** A couple filing jointly with $9,000 and $5,000 of wages and three children: federal AGI $14,000, under the excise credit's $25,000. */
function lowIncomeJoint(): EngineInput {
  const input = golden("az-joint-children-529");
  input.slips = [
    { id: "p1-w2-0", person: "p1", type: "W2", issuer: "Northwind", boxes: { "1": "9000", "2": "0", "4": "558", "5": "9000", "6": "130.5", "15": "AZ", "16": "9000", "17": "90" } },
    { id: "p2-w2-0", person: "p2", type: "W2", issuer: "Contoso", boxes: { "1": "5000", "2": "0", "4": "310", "5": "5000", "6": "72.5", "15": "AZ", "16": "5000", "17": "50" } },
  ];
  input.answers.p1 = { ...input.answers.p1, az529: "0", azAble: "0" };
  return input;
}

describe("Arizona's 2026 Form 140", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance", () => {
    const self = new Evaluation(rules, golden("az-single-wages-interest")).result().people[0]!;
    expect(balancesOf(rules, self.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Arizona", "0", "101"],
    ]);
    expect(blockers(golden("az-single-wages-interest")).p1).toEqual([]);
    // A Nevada resident with the same slips gets no Form 140, and isn't asked Arizona's questions.
    const nevada = golden("az-single-wages-interest");
    nevada.people[0]!.province = "NV";
    for (const id of Object.keys(nevada.answers.p1!)) if (/^az[A-Z0-9]/.test(id)) delete nevada.answers.p1![id];
    const elsewhere = new Evaluation(rules, nevada).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^az[A-Z0-9]/.test(id))).toEqual([]);
  });

  it("shows the joint Form 140 on the person preparing's return, with both spouses' amounts", () => {
    const [self, spouse] = new Evaluation(rules, golden("az-retirees-joint")).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("AZ")).map((each) => each.id)).toEqual([
      "AZ140.12", "AZ140.42", "AZ140.43", "AZ140.45", "AZ140.46", "AZ140.49", "AZ140.52", "AZ140.59", "AZ140.79", "AZ140.80",
    ]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("AZ"))).toEqual([]);
    // Each spouse is asked about their own pensions and payments; the 529 and ABLE contributions once, of the person preparing.
    expect(arizonaQuestions(golden("az-retirees-joint"), "p1")).toEqual(expect.arrayContaining(["azGovernmentPension", "az529", "azAble"]));
    expect(arizonaQuestions(golden("az-retirees-joint"), "p2")).toEqual(expect.arrayContaining(["azEstimatedPayments"]));
    expect(arizonaQuestions(golden("az-retirees-joint"), "p2")).not.toContain("az529");
  });

  it("asks the pension, interest, capital gain, care, property tax and excise credit questions only when they can matter", () => {
    const asked = arizonaQuestions(golden("az-single-wages-interest"));
    for (const id of ["azGovernmentPension", "azUniformedRetirement", "azExemptInterestArizona", "azLtcgAfter2011", "azCareOtherYear", "azIncarcerated", "azExciseHousehold", "azPropertyTaxCredit", "azCreditForm"]) {
      expect(asked, id).not.toContain(id);
    }
    expect(asked).toEqual(expect.arrayContaining(["azMilitaryPay", "azOtherAdditions", "azOtherSubtractions", "azOtherExemptions", "azCreditForms"]));
    expect(arizonaQuestions(golden("az-single-low-income"))).toEqual(expect.arrayContaining(["azIncarcerated", "azExciseHousehold"]));
    expect(arizonaQuestions(golden("az-senior-blind"))).toEqual(expect.arrayContaining(["azExemptInterestArizona", "azPropertyTaxCredit"]));
    expect(arizonaQuestions(golden("az-capital-gains-joint"))).toContain("azLtcgAfter2011");
    expect(arizonaQuestions(golden("az-care-two-children"))).toContain("azCareOtherYear");
  });

  it("counts in box 8, and for the credit for increased excise taxes, someone who can be claimed but isn't", () => {
    // The golden case's single filer, 65 or older at the end of 2026, with $9,000 of wages.
    const senior = (claimed: boolean) => {
      const input = changed("az-single-low-income", { answers: { p1: { canBeClaimed: true, claimedAsDependent: claimed } } });
      input.people[0]!.birthDate = "1958-04-04";
      return input;
    };
    expect([line(senior(false), "AZ140.8"), line(senior(false), "AZ140.38"), line(senior(false), "AZ140.56")]).toEqual(["1", "2100", "25"]);
    // Claimed on someone else's return: neither.
    expect([line(senior(true), "AZ140.8"), line(senior(true), "AZ140.38"), line(senior(true), "AZ140.56")]).toEqual(["0", "0", "0"]);
    expect(unhandled(senior(true))).toEqual([]);
  });

  it("counts each spouse filing jointly in box 8 on their own: a claimed spouse doesn't cost the other the exemption", () => {
    // The golden case's couple, 70 and 68, with federal AGI of $76,400 (over the excise credit's $25,000).
    const input = changed("az-retirees-joint", { answers: { p2: { canBeClaimed: true, claimedAsDependent: true } } });
    expect([line(input, "AZ140.8"), line(input, "AZ140.38"), line(input, "AZ140.56")]).toEqual(["1", "2100", "0"]);
    expect(line(golden("az-retirees-joint"), "AZ140.8")).toBe("2");
    expect(unhandled(input)).not.toContain("Someone claims one of you as a dependent on their 2026 return: Taxi doesn't work out Arizona's credit for increased excise taxes on a joint return then");
  });

  it("gives the credit for increased excise taxes to a couple filing jointly and their children, at most $100", () => {
    expect([line(lowIncomeJoint(), "AZ140.12"), line(lowIncomeJoint(), "AZ140.56")]).toEqual(["14000", "100"]);
    // A spouse sentenced to 60 days or more isn't counted; neither is a child who didn't live in Arizona.
    const fewer = lowIncomeJoint();
    fewer.answers.p2 = { ...fewer.answers.p2, azIncarcerated: true };
    fewer.family.dependants = fewer.family.dependants!.slice(0, 2);
    expect(line(fewer, "AZ140.56")).toBe("75");
    fewer.family.dependants![1]!.answers = { ...fewer.family.dependants![1]!.answers, monthsWithYou: "10", azDependantInArizona: false };
    expect(line(fewer, "AZ140.56")).toBe("50");
    // Without a social security number valid for employment, the person preparing gets none.
    const noSsn = lowIncomeJoint();
    noSsn.answers.p1 = { ...noSsn.answers.p1, hasValidSSN: false, tin: "itin" };
    expect(line(noSsn, "AZ140.56")).toBe("0");
  });

  it("counts a dependent for the credit for increased excise taxes only with an SSN or an ITIN the IRS issued", () => {
    // The golden case's head of household, federal AGI $12,000, with one child: an ATIN, or an ITIN applied for with this
    // return, isn't "a valid social security number or an individual taxpayer identification number issued by the
    // internal revenue service" (A.R.S. 43-1072.01(G)(2); SUG-11251), so only the filer counts.
    const numbered = (dependantTin: string) => {
      const input = golden("az-low-income-family");
      input.family.dependants![0]!.answers = { ...input.family.dependants![0]!.answers, hasSSN: false, dependantTin };
      return [line(input, "AZ140.56"), line(input, "AZ140.79")];
    };
    for (const tin of ["atin", "applying", "none"]) expect(numbered(tin), tin).toEqual(["25", "85"]);
    for (const tin of ["ssn", "itin", "renewing"]) expect(numbered(tin), tin).toEqual(["50", "110"]);
    // The spouse's number counts as before: an SSN, an ITIN or one renewed with the return, not one applied for.
    const spouse = (tin: string) => {
      const input = lowIncomeJoint();
      input.family.dependants = input.family.dependants!.slice(0, 1);
      input.answers.p2 = { ...input.answers.p2, hasValidSSN: false, tin };
      return line(input, "AZ140.56");
    };
    expect(["ssn", "itin", "renewing", "applying", "none"].map(spouse)).toEqual(["75", "75", "75", "50", "50"]);
    // The number the IRS knows a dependent by is asked only once they have no SSN, as for the federal credits.
    const unanswered = lowIncomeJoint();
    for (const dependant of unanswered.family.dependants!) delete dependant.answers!.hasSSN;
    const asked = new Evaluation(rules, unanswered).result().dependants.map((dependant) => dependant.questions);
    for (const questions of asked) {
      expect(questions).toContain("hasSSN");
      expect(questions).not.toContain("dependantTin");
    }
  });

  it("counts the net long-term gain on assets acquired after 2011 as the worksheet's line 1, whatever the others' losses", () => {
    // The golden case's $20,000 long-term gain, with a $15,000 long-term loss on shares bought before 2012: line 22 is
    // $5,000 plus the fund's distribution, and line 23 still the $20,000 (worksheet, p. 32, line 1).
    const input = changed("az-capital-gains-joint", {
      add: [{ id: "p1-b-loss", person: "p1", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "5000", "1E": "20000" } }],
    });
    expect([line(input, "AZ140.22"), line(input, "AZ140.23"), line(input, "AZ140.24")]).toEqual(["6000", "20000", "5000"]);
  });

  it("nets both spouses' gains and losses on assets acquired after 2011 before the floor at 0, asked once of the person preparing", () => {
    // The golden case's couple, with p2's $8,000 long-term loss on shares bought in 2020: the worksheet's line 1 is one
    // amount for the joint return (I140, p. 32), $20,000 less $8,000, and only its total is floored at 0 (SUG-11251).
    const withLoss = (net: string) =>
      changed("az-capital-gains-joint", {
        answers: { p1: { azLtcgAfter2011: net }, p2: { hasBrokerSales: true, brokerBasisCorrection: false } },
        add: [{ id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "2000", "1E": "10000" } }],
      });
    const couple = withLoss("12000");
    expect(["AZ140.22", "AZ140.23", "AZ140.24", "AZ140.45", "AZ140.46", "AZ140.79"].map((id) => line(couple, id))).toEqual([
      "13000", "12000", "3000", "164800", "4120", "380",
    ]);
    expect(arizonaQuestions(couple, "p1")).toContain("azLtcgAfter2011");
    expect(arizonaQuestions(couple, "p2")).not.toContain("azLtcgAfter2011");
    // The spouse's own answer isn't read any more.
    const spouseAnswer = withLoss("12000");
    spouseAnswer.answers.p2 = { ...spouseAnswer.answers.p2, azLtcgAfter2011: "5000" };
    expect(line(spouseAnswer, "AZ140.23")).toBe("12000");
    // Their net a loss, entered as 0: nothing is subtracted.
    const loss = withLoss("0");
    expect([line(loss, "AZ140.23"), line(loss, "AZ140.24")]).toEqual(["0", "0"]);
    // Only the spouse sold anything: the person preparing is still asked, for the couple.
    const spouseOnly = changed("az-capital-gains-joint", {
      answers: { p1: { hasDividends: false, hasBrokerSales: false, azLtcgAfter2011: "4000" }, p2: { hasBrokerSales: true, brokerBasisCorrection: false } },
      slips: golden("az-capital-gains-joint").slips.filter((slip) => slip.type === "W2"),
      add: [{ id: "p2-b-0", person: "p2", type: "B", issuer: "Example Brokerage", boxes: { CAT: "D", "1D": "9000", "1E": "5000" } }],
    });
    expect(arizonaQuestions(spouseOnly, "p1")).toContain("azLtcgAfter2011");
    expect(arizonaQuestions(spouseOnly, "p2")).not.toContain("azLtcgAfter2011");
    expect([line(spouseOnly, "AZ140.23"), line(spouseOnly, "AZ140.24")]).toEqual(["4000", "1000"]);
  });

  it("doesn't let any state tax American Samoa's bonds issued after October 16, 2004", () => {
    // 48 USC 1670(b), as Pub. L. 108-326 rewrote it, governs over ITR 06-1's list, which names only its industrial
    // development bonds (incident SUG-10842).
    const help = rules.questions.get("azExemptInterestArizona")!.help!.replace(/\s+/g, " ");
    expect(help).toContain("American Samoa (bonds issued after October 16, 2004, and its industrial development bonds)");
    expect(rules.lines.get("AZ.ownExemptArizona")!.source).toContain("48 USC 1670(b)");
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const single = "az-single-wages-interest";
    const cases: [string, EngineInput, string][] = [
      [
        "other Arizona additions",
        changed(single, { answers: { p1: { azOtherAdditions: true } } }),
        "Other Arizona additions (Form 140 line 16, 17 or 18, page 5), such as a withdrawal from a 529 plan not used for education that Arizona subtracted before, aren't worked out by Taxi",
      ],
      [
        "other Arizona subtractions",
        changed(single, { answers: { p1: { azOtherSubtractions: true } } }),
        "Other Arizona subtractions (Form 140 lines 25 to 27, 31 and 33, or page 6), such as adoption expenses, long-term care insurance premiums, or wages of an enrolled tribal member earned on their reservation, aren't worked out by Taxi",
      ],
      [
        "the parent and other exemptions",
        changed(single, { answers: { p1: { azOtherExemptions: true } } }),
        "Arizona's exemptions for a parent or grandparent who lived with you ($10,000, Form 140 line 41) and its other exemptions ($2,300, line 40: someone 65 or older whose care you paid for, or a stillborn child) aren't worked out by Taxi",
      ],
      [
        "a credit claimed with Form 301, by its form",
        changed(single, { answers: { p1: { azCreditForms: true, azCreditForm: "privateSchool" } } }),
        "Arizona's credit for contributions to private school tuition organizations (Form 323, claimed with Form 301) isn't worked out by Taxi",
      ],
      [
        "another credit claimed with Form 301",
        changed(single, { answers: { p1: { azCreditForms: true, azCreditForm: "other" } } }),
        "Another Arizona credit claimed on its credit form with Form 301, such as a carryover of a repealed or expired credit, isn't worked out by Taxi",
      ],
      [
        "the property tax credit, asked of someone 65 or older",
        changed("az-senior-blind", { answers: { p1: { azPropertyTaxCredit: true } } }),
        "Arizona's property tax credit (Form 140PTC) isn't worked out by Taxi",
      ],
      [
        "a household where someone else claims the excise credit",
        changed("az-single-low-income", { answers: { p1: { azExciseHousehold: true } } }),
        "Arizona's credit for increased excise taxes is at most $100 for a household, and someone else in yours claims it too: Taxi doesn't divide it between your returns",
      ],
      [
        "a joint return's excise credit where someone claims one of you",
        (() => {
          const input = lowIncomeJoint();
          input.answers.p2 = { ...input.answers.p2, canBeClaimed: true, claimedAsDependent: true };
          return input;
        })(),
        "Someone claims one of you as a dependent on their 2026 return: Taxi doesn't work out Arizona's credit for increased excise taxes on a joint return then",
      ],
      [
        "care given in one year and paid for in another",
        changed("az-care-two-children", { answers: { p1: { azCareOtherYear: true } } }),
        "Arizona subtracts child and dependent care expenses paid or incurred in 2026 (Form 140 page 6, line X), and some of your care was given in one year and paid for in another: Taxi doesn't work out which year Arizona counts it in",
      ],
      [
        "a part-year resident (the shared machinery, in Arizona's words)",
        changed(single, { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Arizona all of 2026: you file Form 140PY (a part-year resident) or Form 140NR (a nonresident), which Taxi doesn't prepare",
      ],
      [
        "wages for another state (the shared machinery, in Arizona's words)",
        changed(single, { slips: golden(single).slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "CA" } } : slip)) }),
        "A form shows wages, or state tax withheld, for a state other than Arizona, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form 309) on your Arizona return",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
      });
    }

    it("the spouse's own items on a joint return, said on the spouse's return, and the joint Form 140 isn't printed", () => {
      const input = changed("az-retirees-joint", { answers: { p2: { azOtherSubtractions: true } } });
      const message = "Other Arizona subtractions (Form 140 lines 25 to 27, 31 and 33, or page 6), such as adoption expenses, long-term care insurance premiums, or wages of an enrolled tribal member earned on their reservation, aren't worked out by Taxi";
      expect(unhandled(input, "p2")).toContain(message);
      expect(line(input, "AZ140.46")).toBeNull();
      expect(blockers(input).p2).toContain(message);
      expect(blockers(input).p1).not.toEqual([]);
    });

    it("a joint return with a spouse who lived in another state on December 31 (the shared machinery, in Arizona's words)", () => {
      const input = golden("az-retirees-joint");
      input.people[1]!.province = "NV";
      expect(unhandled(input)).toContain(
        "One of you lived in another state on December 31: with a joint federal return, your Arizona return is then Form 140PY (a part-year resident) or Form 140NR (a nonresident), or a return apart from your spouse's, which Taxi doesn't prepare",
      );
    });

    it("a married person filing as head of household, whom Arizona may count as married (R-AZ1), after the federal community property refusal", () => {
      // The golden case's head of household, married and living apart from her spouse for the last 6 months of 2026.
      const input = changed("az-hoh-two-children", {
        answers: { p1: { livedApartLastSixMonths: true, spouseItemizes: false, spouseNonresidentAlien: false, partnerNotMarried: false, livedInCommunityState: false, spouseLivedInCommunityState: false } },
      });
      input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
      expect(line(input, "US.marriedHoh")).toBe("1");
      const message =
        "Married and filing as head of household, Arizona may count you as married (its Form 140 instructions say someone married for federal purposes files Arizona's joint or separate return, and also that a federal head of household files as one), and as a married person filing apart from your spouse in a community property state your Arizona return divides your community income, deductions and credits between you (Arizona rulings ITR 93-18 and ITR 93-19), which Taxi doesn't work out";
      const refused = unhandled(input);
      expect(refused).toContain(message);
      expect(refused.findIndex((text) => text.startsWith("Filing separately while you live in a community property state"))).toBeLessThan(refused.indexOf(message));
      expect(blockers(input).p1).toContain(message);
    });
  });

  it("leaves the SSNs for the person wherever Form 140 and Arizona's Schedule A ask for them", () => {
    // ADOR's 2026 Form 140 asks "Your Social Security Number" at the top of every page, not only on page 1, and its
    // Schedule A asks for both spouses' numbers; Taxi prints none of them.
    const arizona = rules.states.find((state) => state.code === "AZ")!;
    const [alone, joint] = [arizona.toDo.alone, arizona.toDo.joint].map((each) => each.replace(/\s+/g, " "));
    expect(alone).toContain("your SSN again at the top of each page of Form 140 Taxi prints after it");
    expect(alone).toContain("On Arizona's Schedule A, when Taxi prints it, write your SSN too.");
    expect(joint).toContain("the SSN of the first of you named there at the top of each page of Form 140 Taxi prints after it");
    expect(joint).toContain("On Arizona's Schedule A, when Taxi prints it, write both your SSNs too.");
  });

  it("says when Arizona doesn't require the return", () => {
    expect(line(golden("az-single-wages-interest"), "AZ.required")).toBe("1");
    // $9,000 of wages, under the $16,100 a single filer may have without filing.
    expect(line(golden("az-single-low-income"), "AZ.required")).toBe("0");
    // A business's gross income counts, not its net profit: $20,000 of receipts less $9,000 of expenses (meals at half)
    // leaves total income under $16,100, and the gross income is over it.
    const business = changed("az-freelancer-single", {
      answers: { p1: { businessIncome: "0", businessSupplies: "4400" } },
      slips: [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "20000" } }],
    });
    expect([line(business, "SC.28"), line(business, "F1040.9")]).toEqual(["9000", expect.any(String)]);
    expect(Number(line(business, "F1040.9"))).toBeLessThan(16100);
    expect(line(business, "AZ.required")).toBe("1");
    // Without the business's expenses added back, the same total income would be under the threshold.
    expect(Number(line(business, "F1040.9")) + 9000).toBeGreaterThan(16100);
  });
});
