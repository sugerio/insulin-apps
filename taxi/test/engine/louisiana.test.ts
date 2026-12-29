import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { printedReturn, stateToDo } from "../../src/app/server/lib/forms.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Louisiana's 2026 resident return (rules/us/2026/states/la/, SUG-11857, from SUG-9748's figures): what its golden cases
// don't show. Each of Louisiana's own refusals stops the printing, the person's and, on a joint return, the spouse's,
// whether or not a federal return is required; its questions are asked only where they change the return; the federal
// filing requirement follows Charts A, B and C and the questions Taxi asks for it, each tested against what the chart
// alone would say; and the IT-540 with its schedules and worksheets is named by the Louisiana Department of Revenue while
// none is out, with no Louisiana page drawn.

const rules = rulesFor("us", 2026)!;
const louisiana = rules.states.find((state) => state.code === "LA")!;
const LDR = "Louisiana Department of Revenue";
type Answers = Record<string, string | boolean>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** An input with its W-2s' wages (boxes 1, 3, 5 and 16) set to an amount. */
function wages(input: EngineInput, amount: string): EngineInput {
  return { ...input, slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": amount, "5": amount, "16": amount } } : slip)) };
}

/** Each slip of the input as a year holds it, confirmed: printBlockers reads them. */
const confirmed = (input: EngineInput): Slip[] =>
  input.slips.map((slip) => ({ id: slip.id, personId: slip.person, type: slip.type, issuer: slip.issuer, boxes: slip.boxes, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1 }));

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
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

describe("Louisiana's 2026 return (Form IT-540)", () => {
  it("is prepared beside the federal return for a Louisiana resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("la-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Louisiana", "846", "0"],
    ]);
    expect(evaluation.line("p1", "LAR.net").value?.toString()).toBe("846");
    // Living in Mississippi: no Louisiana return, and no Louisiana question asked.
    const elsewhere = golden("la-single");
    elsewhere.people = elsewhere.people.map((each) => ({ ...each, province: "MS" }));
    elsewhere.slips = elsewhere.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "MS" } } : slip));
    const there = new Evaluation(rules, elsewhere).result().people[0]!;
    expect(balancesOf(rules, there.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(there.questions.filter((id) => id.startsWith("la") || id === "jointApartAtYearEnd")).toEqual([]);
  });

  it("puts a joint IT-540 on the return of the person preparing, with both spouses' amounts", () => {
    const input = golden("la-joint-children");
    expect(line(input, "IT540.27")).toBe("5400");
    expect(line(input, "LAR.return", "p2")).toBe("0");
    for (const id of ["IT540.7", "IT540.11", "IT540.27", "IT540.38", "LAE.1"]) expect(line(input, id, "p2"), id).toBe("0");
    expect(balancesOf(rules, new Evaluation(rules, input).result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Louisiana");
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and bank interest, required federally: no tax-exempt interest, no dividends, no 1099-R.
    const single = asked(golden("la-single"));
    expect(single).toEqual(expect.arrayContaining(["laOtherAdditions", "laOtherExemptions", "laOtherCredits", "laRoadUsageFee", "laUsePurchases", "laCreditForward", "laEstimatedPayments", "laExtensionPayment"]));
    for (const id of ["laOtherStateInterest", "laUsObligationDividends", "laFederalRetirement", "laStateRetirement", "jointApartAtYearEnd", "laFederalOtherTest"]) expect(single, id).not.toContain(id);
    // Tax-exempt interest asks which part is from other states' bonds; a 1099-R asks the retirement Louisiana exempts.
    expect(asked(golden("la-senior-blind"))).toContain("laOtherStateInterest");
    expect(asked(golden("la-retirement-cap"))).toEqual(expect.arrayContaining(["laFederalRetirement", "laStateRetirement"]));
    expect(asked(golden("la-joint-pension-65"), "p2")).toEqual(expect.arrayContaining(["laFederalRetirement", "laStateRetirement"]));
    // But not of a 1099-R with nothing taxable (box 2a 0), and the Louisiana systems' not once the federal benefits are all of it.
    const untaxed = golden("la-single", { p1: { hasPension: true } });
    untaxed.slips = [...untaxed.slips, { id: "p1-r-0", person: "p1", type: "R", issuer: "Example Plan", boxes: { "1": "5000", "2A": "0", "7A": "7" } }];
    expect(line(untaxed, "LAR.taxed")).toBe("1");
    for (const id of ["laFederalRetirement", "laStateRetirement"]) expect(asked(untaxed), id).not.toContain(id);
    const federal = asked(golden("la-retiree-under-65", { p1: { laFederalRetirement: "20000" } }));
    expect(federal).toContain("laFederalRetirement");
    expect(federal).not.toContain("laStateRetirement");
    // The use tax is asked once, of the person preparing a joint return.
    expect(asked(golden("la-joint-children"))).toContain("laUsePurchases");
    expect(asked(golden("la-joint-children"), "p2")).not.toContain("laUsePurchases");
    // Not required by the facts: Chart C's other tests are asked; the spouses' living apart, of a joint return only.
    expect(asked(golden("la-low-income"))).toContain("laFederalOtherTest");
    expect(asked(golden("la-low-income"))).not.toContain("jointApartAtYearEnd");
    expect(asked(golden("la-negative-agi"))).toEqual(expect.arrayContaining(["jointApartAtYearEnd", "laFederalOtherTest"]));
    expect(asked(golden("la-negative-agi"), "p2")).not.toContain("jointApartAtYearEnd");
    // U.S. territories' bonds aren't added (SUG-11276): the question says so.
    expect(rules.questions.get("laOtherStateInterest")!.help).toContain("nor are bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American Samoa");
  });

  it("takes no more of an amount it asks than the federal amount it is part of", () => {
    // A $20,000 pension: box 1 entered for box 2a, or the same 1099-R in both questions, exempts no other income.
    const pension = golden("la-retiree-under-65", { p1: { laFederalRetirement: "25000", laStateRetirement: "5000" } });
    expect(line(pension, "LAE.04E")).toBe("20000");
    expect(line(pension, "LAE.statePension")).toBe("0");
    expect(line(golden("la-retiree-under-65", { p1: { laStateRetirement: "25000" } }), "LAE.statePension")).toBe("20000");
    // $300 of tax-exempt interest (1099-INT box 8), so no more of it is from other states' bonds.
    expect(line(golden("la-senior-blind", { p1: { laOtherStateInterest: "900" } }), "LAE.2A")).toBe("300");
    // $400 of dividends, so no more of them are from U.S. obligations.
    const dividends = golden("la-single", { p1: { hasDividends: true, laUsObligationDividends: "1000" } });
    dividends.slips = [...dividends.slips, { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Fund", boxes: { "1A": "400" } }];
    expect(line(dividends, "LAE.01E")).toBe("400");
  });

  // SUG-9748 §8, R-LA1 to R-LA4: each stops the printing, the person's own and, filing jointly, the spouse's.
  const refusals: [string, Answers, string][] = [
    ["R-LA1", { laOtherAdditions: true }, "Louisiana adds back some income on its Schedule E that Taxi doesn't work out"],
    ["R-LA2", { laOtherExemptions: true }, "Louisiana exempts some income on its Schedule E that Taxi doesn't work out"],
    ["R-LA3", { laOtherCredits: true }, "Louisiana credits other than the earned income and child care credits aren't worked out by Taxi"],
    ["R-LA4", { laRoadUsageFee: true }, "its road usage fee is figured on Form R-19000A, which Taxi doesn't prepare"],
  ];
  for (const [id, answers, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const input = golden("la-joint-children", { [who]: answers });
        const reasons = unhandled(input);
        expect(reasons).toHaveLength(1);
        expect(reasons[0]).toContain(words);
        expect(blockers(input).p1).toContain(reasons[0]);
        expect(line(input, "IT540.13")).toBeNull();
      });
    }
  }

  it("refuses R-LA5, Schedule 3-A's credits given back with the earned income credit, and stops the printing", () => {
    const input = golden("la-public-benefit-refused");
    const reasons = unhandled(input);
    expect(reasons).toEqual([expect.stringContaining("Louisiana hasn't said which earned income credit its 5% credit starts from in that case")]);
    expect(blockers(input).p1).toContain(reasons[0]);
    expect(line(input, "IT540.13")).toBeNull();
  });

  it("refuses on a return no federal return is required of too, as line 13 holds the refusals on both paths", () => {
    const input = golden("la-low-income", { p1: { laOtherCredits: true } });
    expect(line(input, "LAR.federalRequired")).toBe("0");
    expect(unhandled(input)).toHaveLength(1);
    expect(blockers(input).p1).toContain(unhandled(input)[0]);
    expect(line(input, "IT540.13")).toBeNull();
  });

  it("refuses a separate return in Louisiana, a community property state, once per return, and stops the printing", () => {
    const input = golden("la-separate-refused");
    for (const who of ["p1", "p2"]) {
      const reasons = unhandled(input, who);
      expect(reasons, who).toHaveLength(1);
      expect(reasons[0]).toContain("This app doesn't prepare Form 8958 yet");
      expect(blockers(input)[who]).toContain(reasons[0]);
    }
    expect(line(input, "IT540.13")).toBeNull();
    expect(line(input, "IT540.11")).toBe("3815");
  });

  it("refuses what every state's return refuses, in Louisiana's words", () => {
    const partYear = golden("la-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual([
      "You didn't live in Louisiana all of 2026: you file Form IT-540B (or, as a part-year resident, Form IT-540 with all of the year's income), which Taxi doesn't prepare",
    ]);
    const otherState = golden("la-single");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "TX" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Schedule C, with Form R-10606) on your Louisiana return");
  });

  describe("the federal filing requirement (no federal return, no Louisiana income tax)", () => {
    it("follows Chart A's threshold for the filing status and age", () => {
      // $17,000 of wages at 40: over $16,100, so required, and taxed ($17,000 - $12,838 = $4,162 at 3%, $125).
      const forty = wages(golden("la-low-income"), "17000");
      expect(line(forty, "LAR.threshold")).toBe("16100");
      expect(line(forty, "LAR.federalRequired")).toBe("1");
      expect(line(forty, "IT540.11")).toBe("125");
      // At 65 (born on January 1, 1962: 65 at the end of 2026), the threshold is $18,150: not required, no tax.
      const older = { ...forty, people: forty.people.map((each) => ({ ...each, birthDate: "1962-01-01" })) };
      expect(line(older, "LAR.threshold")).toBe("18150");
      expect(line(older, "LAR.federalRequired")).toBe("0");
      expect(line(older, "IT540.13")).toBe("0");
      expect(line(older, "IT540.noFederalIncome")).toBe("17000");
      // Born a day later, still 64: required.
      expect(line({ ...forty, people: forty.people.map((each) => ({ ...each, birthDate: "1962-01-02" })) }, "LAR.federalRequired")).toBe("1");
    });

    it("follows Chart B for someone who can be claimed, which Chart A alone wouldn't require", () => {
      // A dependent student with $3,000 of wages and $1,500 of interest: unearned income over $1,350. Chart A's $16,100
      // wouldn't require a return for $4,500.
      const student = golden("la-dependent-student", { p1: { hasInterest: true, hasOtherInterest: false, nomineeAmounts: false, foreignTrust: false, hasForeignAccounts: false } });
      student.slips = [...student.slips, { id: "p1-int-0", person: "p1", type: "INT", issuer: "Credit Union", boxes: { "1": "1500" } }];
      expect(line(student, "LAR.gross")).toBe("4500");
      expect(line(student, "LAR.threshold")).toBe("16100");
      expect(line(student, "LAR.federalRequired")).toBe("1");
      // Blind, the unearned test is $3,400 ($1,350 and $2,050): not required.
      expect(line({ ...student, answers: { p1: { ...student.answers.p1, isBlind: true } } }, "LAR.federalRequired")).toBe("0");
      // Not someone who can be claimed: Chart A, not required.
      expect(line({ ...student, answers: { p1: { ...student.answers.p1, canBeClaimed: false, claimedAsDependent: false } } }, "LAR.federalRequired")).toBe("0");
    });

    it("follows Chart C: a special tax on Schedule 2 requires the return under Chart A's threshold", () => {
      // $15,000 of wages and a $1,000 early IRA distribution: gross income $16,000, under $16,100, but its 10% tax is owed.
      const early = golden("la-low-income", { p1: { hasIraDistribution: true, indirectRollover: false, iraBasis: false, earlyException: false } });
      early.slips = [...early.slips, { id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Big IRA", boxes: { "1": "1000", "7A": "1", "2A": "1000" } }];
      expect(line(early, "S2.8")).toBe("100");
      expect(line(early, "LAR.gross")).toBe("16000");
      expect(line(early, "LAR.federalRequired")).toBe("1");
      expect(asked(early)).not.toContain("laFederalOtherTest");
    });

    it("asks Chart C's tests Taxi doesn't otherwise ask, and a Yes requires the return", () => {
      const yes = golden("la-low-income", { p1: { laFederalOtherTest: true } });
      expect(line(yes, "LAR.federalRequired")).toBe("1");
      // $15,000 - $12,838 = $2,162 at 3%: $65.
      expect(line(yes, "IT540.13")).toBe("65");
      expect(line(golden("la-low-income"), "IT540.13")).toBe("0");
      // Chart C item 6 is both halves: an amount to include under section 965, or its net tax liability paid in
      // installments (965(h)) or deferred (965(i)).
      expect(rules.questions.get("laFederalOtherTest")!.ask).toContain("an amount to include under section 965 or a section 965 net tax liability you are paying in installments or have deferred");
    });

    it("asks a joint return under Chart A's threshold whether the spouses lived apart at the end of the year ($5 then)", () => {
      const apart = golden("la-negative-agi", { p1: { jointApartAtYearEnd: true } });
      expect(line(apart, "LAR.gross")).toBe("1000");
      expect(line(apart, "LAR.federalRequired")).toBe("1");
      expect(line(golden("la-negative-agi"), "LAR.federalRequired")).toBe("0");
    });

    it("refuses where Taxi's facts can't tell: 1099-B summaries, and a joint return with someone who can be claimed", () => {
      // A summary nets its sales' gains and losses; gross income counts each gain. Under the threshold, Taxi can't tell.
      const sales = golden("la-low-income", { p1: { hasBrokerSales: true, brokerBasisCorrection: false, qualifiedOpportunityFund: false, hasOtherSales: false } });
      sales.slips = [...sales.slips, { id: "p1-b-0", person: "p1", type: "B", issuer: "Broker One", boxes: { CAT: "D", "1D": "2000", "1E": "1500" } }];
      expect(line(sales, "LAR.federalRequired")).toBe("0");
      expect(unhandled(sales)).toEqual([expect.stringContaining("counts the gain of each sale on your 1099-Bs")]);
      expect(line(sales, "IT540.13")).toBeNull();
      // Over the threshold with the summary's gain alone, required: nothing to refuse.
      const over = wages(sales, "16000");
      expect(line(over, "LAR.federalRequired")).toBe("1");
      expect(unhandled(over)).toEqual([]);
      // Filing jointly with someone who can be claimed (only to get back tax withheld).
      const claimable = golden("la-negative-agi", { p2: { canBeClaimed: true } });
      expect(unhandled(claimable)).toEqual([expect.stringContaining("Filing jointly with someone who can be claimed as a dependent")]);
    });

    it("refuses 1099-B summaries only where their whole proceeds counted as gain could require a federal return", () => {
      // A sale's gain is at most its proceeds: $15,000 of wages and $1,000 of proceeds stay under $16,100, so Taxi can tell.
      const sales = golden("la-low-income", { p1: { hasBrokerSales: true, brokerBasisCorrection: false, qualifiedOpportunityFund: false, hasOtherSales: false } });
      const summary = (proceeds: string, cost: string): EngineInput => ({ ...sales, slips: [...sales.slips, { id: "p1-b-0", person: "p1", type: "B", issuer: "Broker One", boxes: { CAT: "A", "1D": proceeds, "1E": cost } }] });
      const small = summary("1000", "1500");
      expect(line(small, "LAR.saleGainMore")).toBe("1000");
      expect(line(small, "LAR.federalRequired")).toBe("0");
      expect(unhandled(small)).toEqual([]);
      expect(line(small, "IT540.13")).toBe("0");
      // With no cost, each sale's gain is its proceeds, counted in full: required, nothing to refuse.
      const noCost = summary("2000", "0");
      expect(line(noCost, "LAR.saleGainMore")).toBe("0");
      expect(line(noCost, "LAR.federalRequired")).toBe("1");
      expect(unhandled(noCost)).toEqual([]);
      // Chart B uses the bound too: a dependent student's $3,000 of wages with $400 of proceeds can't reach $3,450 (earned
      // income plus $450), with $1,000 it could.
      const student = golden("la-dependent-student", { p1: { hasBrokerSales: true, brokerBasisCorrection: false, qualifiedOpportunityFund: false, hasOtherSales: false } });
      const sold = (proceeds: string): EngineInput => ({ ...student, slips: [...student.slips, { id: "p1-b-0", person: "p1", type: "B", issuer: "Broker One", boxes: { CAT: "A", "1D": proceeds, "1E": "1500" } }] });
      expect(unhandled(sold("400"))).toEqual([]);
      expect(unhandled(sold("1000"))).toEqual([expect.stringContaining("counts the gain of each sale on your 1099-Bs")]);
    });

    it("refuses where a main home sold at an excluded gain could require a federal return, asked only where nothing else does", () => {
      // Gross income for the requirement counts a gain section 121 excludes (26 U.S.C. 6012(c)), which no slip shows.
      const sold = golden("la-low-income", { p1: { laExcludedHomeSale: true } });
      expect(unhandled(sold)).toEqual([expect.stringContaining("the sale of your main home")]);
      expect(blockers(sold).p1).toContain(unhandled(sold)[0]);
      expect(line(sold, "IT540.13")).toBeNull();
      expect(asked(golden("la-low-income"))).toContain("laExcludedHomeSale");
      expect(asked(golden("la-single"))).not.toContain("laExcludedHomeSale");
      expect(asked(golden("la-negative-agi"))).toContain("laExcludedHomeSale");
      expect(asked(golden("la-negative-agi"), "p2")).not.toContain("laExcludedHomeSale");
    });

    it("says on Finish when no federal return, and so no Louisiana return, is required, and files it for the tax withheld", () => {
      const evaluation = new Evaluation(rules, golden("la-low-income"));
      expect(notesOf(rules, evaluation, "p1", "finish")).toContain(
        "Louisiana's filing requirement doesn't ask you to file Form IT-540 for 2026: Taxi prepared it all the same. File it to get back Louisiana tax withheld, or a refundable Louisiana credit, on it",
      );
      for (const name of ["la-single", "la-joint-children", "la-retirees-joint"]) {
        expect(notesOf(rules, new Evaluation(rules, golden(name)), "p1", "finish").join("\n"), name).not.toContain("Louisiana's filing requirement doesn't ask you to file");
      }
    });
  });

  describe("Louisiana's forms, none out yet", () => {
    /** The forms not out yet the return names by the Louisiana Department of Revenue. */
    const notOut = (input: EngineInput) => formsNotOut(rules, new Evaluation(rules, input), "p1").find((each) => each.agency === LDR)?.forms ?? [];
    /** The worksheet's "Forms not out yet" rows, and all its text. */
    function worksheet(input: EngineInput): { notOut: string[]; text: string } {
      const evaluation = new Evaluation(rules, input);
      const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
      const sheet = printedReturn(rules, evaluation, {
        year: { year: 2026, country: "us" },
        joint: false,
        personId: "p1",
        name: input.people[0]!.name,
        facts: personalFacts(evaluation.input, "p1", { joint: false }),
        language: "en",
        slips,
        people: [{ personId: "p1", name: input.people[0]!.name, answers: input.answers.p1 ?? {} }],
        hints: [],
        now: 1_798_761_600_000,
      }).worksheet([]);
      return {
        notOut: (sheet.sections.find((section) => section.heading === "Forms not out yet")?.rows ?? []).map((row) => row.text),
        text: JSON.stringify(sheet),
      };
    }

    it("names the IT-540 and each schedule and worksheet the return needs, by the Louisiana Department of Revenue", () => {
      const IT540 = "Form IT-540, Louisiana Resident Individual Income Tax Return";
      expect(notOut(golden("la-single"))).toEqual([IT540]);
      expect(notOut(golden("la-senior-blind"))).toEqual([IT540, "Form IT-540 Schedule E, Adjustments to Income"]);
      expect(notOut(golden("la-hoh-care"))).toEqual([
        IT540,
        "Form IT-540 Schedule J, Nonrefundable Priority 3 Credits",
        "Form IT-540 Earned Income Credit Worksheet",
        "Form IT-540 Nonrefundable Child Care Credit Worksheet",
      ]);
      expect(notOut(golden("la-care-refundable-25000"))).toEqual([IT540, "Form IT-540 Refundable Child Care Credit Worksheet", "Form IT-540 Earned Income Credit Worksheet"]);
      expect(worksheet(golden("la-hoh-care")).notOut).toContain(`${LDR}: ${IT540}`);
    });

    it("draws no Louisiana page, and keeps the caution and the mailing for when the forms are out", () => {
      const input = golden("la-hoh-care");
      const evaluation = new Evaluation(rules, input);
      const printed = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).map((each) => each.form.id);
      expect(printed.filter((id) => id.startsWith("IT540") || id.startsWith("LA"))).toEqual([]);
      expect([...rules.forms.values()].filter((form) => form.id.startsWith("IT540"))).toEqual([]);
      const { text } = worksheet(input);
      expect(text).not.toContain("hasn't confirmed whether a return printed this way");
      expect(text).not.toContain("P.O. Box 3550");
    });

    it("says what is left to do by hand and where to mail the return, alone and joint", () => {
      const toDo = (input: EngineInput) => {
        const evaluation = new Evaluation(rules, input);
        const value = (id: string) => evaluation.line("p1", id).value;
        return stateToDo(louisiana, stateJoint(louisiana, input.family.filingStatus === "joint", value), value);
      };
      expect(toDo(golden("la-single"))[0]).toBe(louisiana.toDo.alone);
      expect(toDo(golden("la-joint-children"))[0]).toBe(louisiana.toDo.joint);
      for (const text of [louisiana.toDo.alone, louisiana.toDo.joint, louisiana.mail, louisiana.finish, louisiana.disclosures ?? ""]) expect(text).not.toMatch(/[{}]/);
      for (const text of [louisiana.toDo.alone, louisiana.toDo.joint]) expect(text).toContain("held with a paperclip, not stapled");
      expect(louisiana.mail).toContain("by May 17, 2027");
      expect(louisiana.mail).toContain("P.O. Box 3550, Baton Rouge, LA 70821-3550");
      expect(louisiana.mail).toContain("P.O. Box 3440, Baton Rouge, LA 70821-3440");
      expect(louisiana.mail).toContain("November 15, 2027");
      expect(louisiana.mail).toContain('payable to "Louisiana Department of Revenue", the last four digits of your Social Security number');
      // The notes some returns have: a child care credit carried forward, an ITIN.
      expect(toDo(golden("la-care-no-tax-left"))).toContain(louisiana.notes.find((note) => note.line === "LAR.careForwardNote")!.text);
      expect(toDo(golden("la-single"))).not.toContain(louisiana.notes.find((note) => note.line === "LAR.careForwardNote")!.text);
      expect(toDo(golden("la-itin"))).toContain(louisiana.notes.find((note) => note.line === "LAR.itinNote")!.text);
      expect(toDo(golden("la-single"))).not.toContain(louisiana.notes.find((note) => note.line === "LAR.itinNote")!.text);
    });
  });
});
