import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsToAdd, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Indiana's 2026 IT-40 (rules/us/2026/states/in/, SUG-11856; figures SUG-9746): what it refuses (R-IN1 to R-IN8), each
// refusal stopping the printing; the Lake County credit against the property tax deduction, worked out both ways
// (decide.ts); which questions it asks of whom; the county tax's rate and code; and the lines the golden cases leave at
// 0. The amounts are the golden cases' (test/golden/us-2026/in-*.json); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;

/** A golden case's input with some answers changed (by person). */
function changed(name: string, answers: Record<string, Record<string, string | boolean>>): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  return input;
}

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const questions = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions;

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

const REFUSED = {
  addBacks: "You have an Indiana add-back Taxi doesn't work out (on Schedule 1, line 1, 2, 4, 5 or 6), so Taxi doesn't prepare your Indiana Form IT-40",
  deductions: "You claim an Indiana deduction Taxi doesn't work out (on Schedule 2, line 9, 10 or 11), so Taxi doesn't prepare your Indiana Form IT-40",
  credits: "You claim an Indiana credit Taxi doesn't work out (on Schedule 5 or 6, or Schedule IN-OCC), so Taxi doesn't prepare your Indiana Form IT-40",
  localTax:
    "You paid a city or county income tax outside Indiana: the credit for it (Schedule 6, line 1, or Schedule CT-40, lines 5 and 6) isn't worked out by Taxi, so Taxi doesn't prepare your Indiana Form IT-40",
  recapture:
    "You owe back an Indiana 529 or ABLE credit for a withdrawal that wasn't for a qualified expense (Schedule IN-CR), which Taxi doesn't work out, so Taxi doesn't prepare your Indiana Form IT-40",
  counties:
    "You and your spouse lived in different Indiana counties on January 1, 2026: your county tax is then split between you on Schedule CT-40, which Taxi doesn't work out, so Taxi doesn't prepare your Indiana Form IT-40",
  foreignTax: "You paid income tax to another country: Indiana's credit for it (Schedule 6, line 5) isn't worked out by Taxi, so Taxi doesn't prepare your Indiana Form IT-40",
  spouseNoIncome:
    "Your spouse had no income: Indiana law gives you a $1,000 exemption for them (Indiana Code 6-3-1-3.5(a)(4)(C)), which Form IT-40 has no line for, so Taxi doesn't prepare your Indiana Form IT-40",
};

describe("Indiana's 2026 IT-40", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, on the person preparing's return when joint", () => {
    const person = new Evaluation(rules, golden("in-single-renter")).result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Indiana", "130", "0"],
    ]);
    expect(blockers(golden("in-single-renter")).p1).toEqual([]);
    const [self, spouse] = new Evaluation(rules, golden("in-joint-children-private-school")).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("IN40.")).map((each) => each.id)).toEqual(["IN40.1", "IN40.7", "IN40.8", "IN40.9", "IN40.14", "IN40.21", "IN40.26"]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("IN"))).toEqual([]);
    // The use tax is asked of the return's filer only; the spouse is asked about their own money and their county.
    expect(self!.questions).toContain("inUseTax");
    expect(spouse!.questions).not.toContain("inUseTax");
    expect(spouse!.questions).toEqual(expect.arrayContaining(["inCounty", "inRent", "inPropertyTax", "in529", "inOtherAddBacks"]));
    // A Florida resident with the same W-2 gets no IT-40, and isn't asked Indiana's questions.
    const florida = golden("in-single-renter");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^in[A-Z0-9]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^in[A-Z0-9]/.test(id))).toEqual([]);
  });

  describe("refuses what it doesn't work out, and doesn't print it", () => {
    const refuses = (input: EngineInput, message: string, personId = "p1") => {
      expect(unhandled(input, personId)).toEqual([message]);
      expect(blockers(input)[personId]!.join(" ")).toContain(message);
      expect(line(input, "IN40.8", personId)).toBeNull();
    };

    it("R-IN1 to R-IN5: another add-back, deduction or credit, a credit taken back, a local tax paid outside Indiana; a spouse's Yes on a joint return too", () => {
      refuses(changed("in-single-renter", { p1: { inOtherAddBacks: true } }), REFUSED.addBacks);
      refuses(golden("in-other-deduction-refused"), REFUSED.deductions);
      refuses(changed("in-single-renter", { p1: { inOtherCredits: true } }), REFUSED.credits);
      refuses(golden("in-local-tax-outside-refused"), REFUSED.localTax);
      refuses(changed("in-single-renter", { p1: { inRecapture: true } }), REFUSED.recapture);
      refuses(changed("in-joint-children-private-school", { p2: { inOtherAddBacks: true } }), REFUSED.addBacks);
      refuses(changed("in-joint-children-private-school", { p2: { inLocalTaxOutside: true } }), REFUSED.localTax);
    });

    it("R-IN6: spouses filing jointly who lived in two Indiana counties on January 1", () => {
      refuses(golden("in-joint-two-counties-refused"), REFUSED.counties);
      expect(unhandled(golden("in-joint-children-private-school"))).toEqual([]);
    });

    it("R-IN7: income tax paid to another country, on a 1099-INT, a 1099-DIV or Form 1116", () => {
      refuses(golden("in-foreign-tax-refused"), REFUSED.foreignTax);
      const interest = changed("in-single-renter", { p1: { hasForeignIncomeOrFunds: false } });
      interest.slips = interest.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "6": "12" } } : slip));
      expect(interest.slips.some((slip) => slip.type === "INT")).toBe(true);
      refuses(interest, REFUSED.foreignTax);
      // Canadian tax on Form 1116 refuses even when the federal credit it allows is 0 (no US tax to take it from): here the
      // treaty's 15% on dividends. A full-year resident's Canadian income card opens with the gate's Yes
      // (hasForeignIncomeOrFunds, SUG-11455).
      const card = {
        hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
        canadianWages: "0", canadianWagesTax: "0", canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
        canadianInvestmentTax: "0", w2WagesWorkInCanada: "0", canadianWagesWorkInUs: "no", foreignLossAccount: false,
      };
      const canadian = changed("in-elderly-credit-single", { p1: { ...card, canadianDividends: "3000", canadianQualifiedDividends: "3000", canadianInvestmentTax: "450" } });
      expect([line(canadian, "US.form1116"), line(canadian, "S3.1")]).toEqual(["1", "0"]);
      refuses(canadian, REFUSED.foreignTax);
      // Canadian income Canada didn't tax is in federal AGI, and refuses nothing.
      const untaxed = changed("in-single-renter", { p1: { ...card, canadianInterest: "1000" } });
      expect(unhandled(untaxed)).toEqual([]);
      expect(Number(line(untaxed, "IN40.1"))).toBe(Number(line(golden("in-single-renter"), "IN40.1")) + 1000);
      // On a joint return the person preparing's IT-40 reads the household's Form 1116: a spouse's Canadian tax refuses it.
      const joint = golden("in-joint-children-private-school");
      expect(unhandled(joint)).toEqual([]);
      refuses(changed("in-joint-children-private-school", { p2: { ...card, canadianWages: "50000", canadianWagesTax: "6500" } }), REFUSED.foreignTax);
    });

    it("R-IN8: a spouse with no gross income, asked of a person filing separately and of a married head of household, and of no one else", () => {
      refuses(golden("in-separate-spouse-no-income-refused"), REFUSED.spouseNoIncome);
      refuses(golden("in-married-hoh-spouse-no-income-refused"), REFUSED.spouseNoIncome);
      expect(questions(golden("in-married-filing-separately"), "p1")).toContain("inSpouseNoIncome");
      expect(questions(golden("in-married-filing-separately"), "p2")).toContain("inSpouseNoIncome");
      expect(questions(golden("in-married-hoh"))).toContain("inSpouseNoIncome");
      expect(questions(golden("in-joint-children-private-school"))).not.toContain("inSpouseNoIncome");
      expect(questions(golden("in-single-renter"))).not.toContain("inSpouseNoIncome");
      // The married head of household files as unmarried otherwise: the renter's deduction's $3,000, not $1,500.
      expect(line(golden("in-married-hoh"), "INS2.1")).toBe("3000");
      expect(line(golden("in-married-hoh"), "IN.separate")).toBe("0");
    });

    it("asks nothing of Indiana's of a couple filing jointly when one of them lived in another state, refused by the shared machinery", () => {
      for (const [self, spouse] of [["IN", "FL"], ["FL", "IN"]]) {
        const input = golden("in-joint-children-private-school");
        input.people[0]!.province = self!;
        input.people[1]!.province = spouse!;
        const result = new Evaluation(rules, input).result();
        expect(result.people[0]!.unhandled.join(" ")).toContain("One of you lived in another state on December 31");
        for (const person of result.people) expect([person.personId, person.questions.filter((id) => /^in[A-Z0-9]/.test(id))]).toEqual([person.personId, []]);
        for (const dependant of result.dependants) expect([dependant.dependantId, dependant.questions.filter((id) => /^in[A-Z0-9]/.test(id))]).toEqual([dependant.dependantId, []]);
      }
    });

    it("leaves every refusal at 0 on a return it prepares", () => {
      for (const id of ["IN.scope", "INSCOPE.addBacks", "INSCOPE.deductions", "INSCOPE.credits", "INSCOPE.recapture", "INSCOPE.localTax", "INSCOPE.counties", "INSCOPE.foreignTax", "INSCOPE.spouseNoIncome"]) {
        expect([id, line(golden("in-joint-children-private-school"), id)]).toEqual([id, "0"]);
      }
    });
  });

  describe("claims the Lake County credit or the property tax deduction, whichever leaves the person better off (decide.ts)", () => {
    const decided = (name: string, tax?: string) => {
      const input = golden(name);
      delete input.answers.p1!.inLakeCredit;
      if (tax !== undefined) input.answers.p1!.inPropertyTax = tax;
      const evaluation = decide(rules, input);
      return ["INS2.2", "INS5.7", "IN40.21", "IN40.26"].map((id) => evaluation.line("p1", id).value?.toString());
    };

    it("the credit under $18,000 of modified Indiana AGI, the deduction in the phase-out where it saves more, and the deduction on a tie", () => {
      // in-lake-county-credit: the $300 credit against $46 saved by the deduction.
      expect(decided("in-lake-county-credit")).toEqual(["0", "300", "310", "0"]);
      // in-lake-county-deduction-beats-credit: modified AGI $18,520, a $40 credit against $53 of tax saved.
      expect(decided("in-lake-county-deduction-beats-credit")).toEqual(["1200", "0", "49", "0"]);
      // $890 of property tax there: the deduction saves exactly the $40 credit ($36 refunded either way), so it is kept.
      const tie = (credit: boolean) => line(changed("in-lake-county-deduction-beats-credit", { p1: { inPropertyTax: "890", inLakeCredit: credit } }), "IN.net");
      expect([tie(false), tie(true)]).toEqual(["36", "36"]);
      expect(decided("in-lake-county-deduction-beats-credit", "890")).toEqual(["890", "0", "36", "0"]);
    });

    it("is each spouse's own choice on separate returns: the credit on one IT-40 and the deduction on the other", () => {
      const input = golden("in-married-filing-separately");
      for (const personId of ["p1", "p2"]) input.answers[personId] = { ...input.answers[personId], inCounty: "45", inRent: "0", inPropertyTax: "1250", inPropertyTaxLake: true };
      input.slips = input.slips
        .filter((slip) => slip.id !== "p2-int-0")
        .map((slip) => (slip.id === "p2-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": "8000", "2": "0", "4": "496", "5": "8000", "6": "116", "16": "8000", "17": "236", "18": "8000", "19": "120", "20": "LAKE" } } : slip));
      const evaluation = decide(rules, input);
      // The first spouse's modified AGI is far over $9,300: no credit, so the $1,250 deduction; the second's is under $9,000.
      expect(["INS2.2", "INS5.7"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["1250", "0"]);
      expect(["INS2.2", "INS5.7"].map((id) => evaluation.line("p2", id).value?.toString())).toEqual(["0", "150"]);
    });

    it("asks whether the home is in Lake County only of someone who paid property tax", () => {
      expect(questions(golden("in-single-renter"))).not.toContain("inPropertyTaxLake");
      expect(questions(golden("in-lake-county-credit"))).toContain("inPropertyTaxLake");
      // Outside Lake County the credit isn't tried: the deduction stands.
      expect(decided("in-joint-children-private-school")).toEqual(["2500", "0", "1052", "0"]);
    });
  });

  it("asks a married head of household, 65 or older with line 1 under $10,000, whether they lived apart all year, for the elderly credit", () => {
    const input = golden("in-married-hoh");
    input.people[0]!.birthDate = "1958-05-05";
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "8000", "5": "8000", "16": "8000", "17": "0", "19": "0" } } : slip));
    delete input.answers.p1!.livedApartAllYear;
    expect(new Evaluation(rules, input).result().people[0]!.missing.map((each) => each.question)).toContain("livedApartAllYear");
    // Table B's $40 from $3,000 to $9,999 of line 1, only after living apart all year.
    expect(line({ ...input, answers: { p1: { ...input.answers.p1, livedApartAllYear: true, inPrison180: false } } }, "INS5.5")).toBe("40");
    expect(line({ ...input, answers: { p1: { ...input.answers.p1, livedApartAllYear: false, inPrison180: false } } }, "INS5.5")).toBe("0");
    expect(line({ ...input, answers: { p1: { ...input.answers.p1, livedApartAllYear: true, inPrison180: true } } }, "INS5.5")).toBe("0");
    // Living together part of the year rules the credit out, so whether they were in prison isn't asked.
    const together: EngineInput = { ...input, answers: { p1: { ...input.answers.p1, livedApartAllYear: false } } };
    delete together.answers.p1!.inPrison180;
    expect(new Evaluation(rules, together).result().people[0]!.missing.map((each) => each.question)).not.toContain("inPrison180");
    expect(line(together, "INS5.5")).toBe("0");
    // Under 65 it isn't asked.
    expect(questions(golden("in-married-hoh"))).not.toContain("livedApartAllYear");
  });

  it("gives a joint couple, both 65 or older, Table A only when they lived together, and asks only them whether they lived apart", () => {
    // Table A needs spouses who lived together (IC 6-3-3-9(h)); apart all year, Table B (g)(i): in-elderly-credit-joint-lived-apart.
    const input = golden("in-elderly-credit-joint");
    expect(questions(input)).toContain("livedApartAllYear");
    expect(line(input, "INS5.5")).toBe("140");
    expect(line(changed("in-elderly-credit-joint", { p1: { livedApartAllYear: true } }), "INS5.5")).toBe("100");
    // With one spouse under 65 it is Table B either way, so it isn't asked.
    const younger = golden("in-elderly-credit-joint");
    younger.people.find((person) => person.id === "p2")!.birthDate = "1970-03-03";
    delete younger.answers.p1!.livedApartAllYear;
    expect(questions(younger)).not.toContain("livedApartAllYear");
    expect(line(younger, "INS5.5")).toBe("100");
    // Nor with a spouse in prison 180 days or more (Table B), nor with line 1 of $10,000 or more (no credit).
    const prison = changed("in-elderly-credit-joint", { p2: { inPrison180: true } });
    delete prison.answers.p1!.livedApartAllYear;
    expect(questions(prison)).not.toContain("livedApartAllYear");
    expect(line(prison, "INS5.5")).toBe("100");
    const income = golden("in-elderly-credit-joint");
    income.slips = income.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "1": "12000" } } : slip));
    delete income.answers.p1!.livedApartAllYear;
    expect(questions(income)).not.toContain("livedApartAllYear");
    expect(line(income, "INS5.5")).toBe("0");
    // Nor of a joint couple under 65.
    expect(questions(golden("in-joint-children-private-school"))).not.toContain("livedApartAllYear");
  });

  it("asks about the private school deduction with Indiana's test of whose child counts, which a stepchild or a foster child meets only by a court's appointment", () => {
    // IC 6-3-2-22(a)(1)(C): a natural or adopted child, or one the taxpayer is the court-appointed guardian or custodian of.
    // DEP.inSchool takes Taxi's "child" (a stepchild too) and "foster" on this answer alone, so the question carries the test.
    expect(rules.questions.get("inPrivateSchool")!.ask.replace(/\s+/g, " ")).toMatch(/^They are your own or adopted child, or a court made you their guardian or custodian, and /);
  });

  it("reads the county's rate from CT-40's chart by its code, and prints the rate's digits after the form's 0.", () => {
    const county = (code: string) => {
      const input = changed("in-single-renter", { p1: { inCounty: code } });
      return [line(input, "IN.countyCode"), line(input, "INCT.2A"), line(input, "INCT.rateDigits")];
    };
    expect(county("49")).toEqual(["49", "0.0202", "4"]);
    expect(county("06")).toEqual(["6", "0.017025", "6"]);
    expect(county("45")).toEqual(["45", "0.015", "3"]);
    expect(county("37")).toEqual(["37", "0.02864", "5"]);
    expect(county("31")).toEqual(["31", "0.01", "2"]);
    expect(county("92")).toEqual(["92", "0.016829", "6"]);
    // 00: military stationed outside Indiana, no county tax and no rate printed.
    const military = changed("in-single-renter", { p1: { inCounty: "00" } });
    expect(["IN.countyCode", "INCT.2A", "INCT.rateDigits", "INCT.3A", "IN40.9"].map((id) => line(military, id))).toEqual(["0", "0", "0", "0", "0"]);
    // Every option of the question has its own code, and the chart a rate for each.
    const options = rules.questions.get("inCounty")!.options!;
    expect(options).toHaveLength(93);
    expect(new Set(options.map((code) => line(changed("in-single-renter", { p1: { inCounty: code } }), "IN.countyCode"))).size).toBe(93);
    // Where someone worked on January 1 is printed only and changes no amount, so Taxi doesn't ask or store it (Taxi
    // Lead, SUG-11856): the to-do says to write its code on the IT-40 by hand, and Schedule 7's line 2 for the six
    // states coded 94 to 99.
    expect(rules.questions.has("inWorkCounty")).toBe(false);
    expect(questions(golden("in-joint-children-private-school"), "p2").filter((id) => /work/i.test(id) && id.startsWith("in"))).toEqual([]);
    const indiana = rules.states.find((state) => state.code === "IN")!;
    for (const text of [indiana.toDo.alone, indiana.toDo.joint].map((each) => each.replace(/\s+/g, " "))) {
      expect(text).toMatch(/2-digit codes? of the count(y|ies) where (you|each of you) worked on January 1, 2026 \(where you lived if you weren't working; 94 to 99 for Illinois, Kentucky, Michigan, Ohio, Pennsylvania or Wisconsin, 00 for another state/);
      expect(text).toMatch(/Schedule 7's line 2 if (you|either of you) worked in one of those six states/);
    }
    expect(rules.formsToAdd.filter((each) => each.id === "INSCH7WAGES" || /Schedule 7, line 2/.test(each.form)).map((each) => each.id)).toEqual([]);
  });

  describe("the lines no golden case makes non-zero", () => {
    it("tax-exempt interest from Indiana's own bonds isn't added back (Schedule 1, line 3)", () => {
      // in-senior-blind: $300 of another state's bond interest is added back; $200 of it from Indiana's own bonds isn't.
      const input = changed("in-senior-blind", { p1: { inExemptInterest: "200" } });
      expect([line(golden("in-senior-blind"), "INS1.3"), line(input, "IN.ownExemptNotAdded"), line(input, "INS1.3")]).toEqual(["300", "200", "100"]);
    });

    it("a blind spouse's $1,000 on a joint return (Schedule 3, line 4)", () => {
      const input = changed("in-retirees-joint", { p2: { isBlind: true } });
      expect([line(golden("in-retirees-joint"), "INS3.4"), line(input, "IN.spouseBlind"), line(input, "INS3.4")]).toEqual(["2000", "1", "3000"]);
    });

    it("National Guard pay on the filer's own W-2 (code 621)", () => {
      const input = golden("in-military-joint");
      input.answers.p1 = { ...input.answers.p1, inGuardPay: "4000" };
      expect([line(input, "IN.ownGuardPay"), line(input, "INS2.621")]).toEqual(["0", "5000"]);
      input.answers.p1 = { ...input.answers.p1, inMilitaryPay: "80000" };
      expect([line(input, "IN.ownGuardPay"), line(input, "INS2.621")]).toEqual(["4000", "9000"]);
    });

    it("Schedule 2, line 11's codes in order, three on the form and the rest on a statement", () => {
      expect(["INS2.11code1", "INS2.11amount1", "INS2.11code2", "INS2.11amount2", "INS2.11code3", "INS2.11amount3", "IN.codesStatement"].map((id) => line(golden("in-civil-service-annuity"), id))).toEqual([
        "601", "16000", "608", "1200", "643", "900", "0",
      ]);
      const four = changed("in-civil-service-annuity", { p1: { inMilitaryRetirement: "1000" } });
      expect(["INS2.11code3", "INS2.11amount3", "INS2.11", "IN.codesStatement"].map((id) => line(four, id))).toEqual(["632", "1000", "19100", "1"]);
      // The statement names every code's amount, as a form to add.
      const statement = formsToAdd(rules, new Evaluation(rules, four), "p1").find((each) => each.form.startsWith("A statement of your other Schedule 2 deductions"));
      expect(statement?.why).toContain("code 601 (civil service annuity) $16,000.00, 608 (long-term care premiums) $1,200.00");
      expect(statement?.why).toContain("643 (health care sharing ministry) $900.00");
      expect(formsToAdd(rules, new Evaluation(rules, golden("in-civil-service-annuity")), "p1").map((each) => each.form)).not.toContain(statement!.form);
    });

    it("Schedule 6, line 6's three codes, and the combined limit on line 8 reducing the last ones first", () => {
      const input = changed("in-joint-adopted-child", { p1: { in529: "1000" } });
      expect(["INS6.6code1", "INS6.6amount1", "INS6.6code2", "INS6.6amount2", "INS6.6code3", "INS6.6amount3", "INS6.6"].map((id) => line(input, id))).toEqual([
        "837", "200", "872", "200", "861", "180", "580",
      ]);
      // in-credits-limited-by-tax: $300, $100 and $100 against $251 of tax.
      expect(["INS6.4", "INS6.837", "INS6.872", "INS6.861", "INS6.8"].map((id) => line(golden("in-credits-limited-by-tax"), id))).toEqual(["0", "251", "0", "0", "251"]);
    });

    it("names Schedule IT-2210 when $1,000 or more is owed", () => {
      expect(line(golden("in-military-retirement-joint"), "IN.penaltyNote")).toBe("0");
      const owes = changed("in-military-retirement-joint", { p1: { inUseTax: "300" } });
      expect([line(owes, "IN40.26"), line(owes, "IN.penaltyNote")]).toEqual(["1044", "1"]);
    });
  });

  // DOR's own 2026 forms (SUG-9746 §9 and §9.1), as npm run form-layout measured them: in sequence order behind the
  // IT-40, each with a minus sign and no commas (F-IN1, F-IN2), capitals (F-IN3), whole dollars (F-IN4) and no zero asked
  // for (F-IN5), and CT-40's rate as its digits after the printed "0." (F-IN6).
  describe("prints on the Indiana Department of Revenue's forms", () => {
    const filled = (input: EngineInput, personId = "p1") =>
      fillForms(rules, new Evaluation(rules, input), personId, personalFacts(input, personId, { joint: input.family.filingStatus === "joint" })).filter((each) =>
        /^(IT40|IN|CT40|CC40)/.test(each.form.id),
      );
    const form = (input: EngineInput, id: string) => filled(input).find((each) => each.form.id === id)!;
    const marks = (input: EngineInput, id: string) => Object.fromEntries(form(input, id).marks.map((each) => [each.key, "text" in each ? each.text : "X"]));

    it("the IT-40 and the schedules that have a line, in sequence order, on the person preparing's return only", () => {
      expect(filled(golden("in-joint-children-private-school")).map((each) => each.form.id)).toEqual([
        "IT40", "IT40S2", "IT40S3", "INDEP", "IT40S5", "IT40S6", "IT40S7", "CT40", "IN529", "CC40", "INW",
      ]);
      expect(filled(golden("in-joint-adopted-child")).map((each) => each.form.id)).toEqual(["IT40", "IT40S3", "INDEP", "INDEPA", "IT40S5", "IT40S6", "IT40S7", "CT40", "INABLE", "INW"]);
      expect(filled(golden("in-eic-one-child")).map((each) => each.form.id)).toContain("INEIC");
      expect(filled(golden("in-joint-children-private-school"), "p2")).toEqual([]);
      // Always the IT-40, Schedules 3 and 7 and CT-40, even with nothing withheld or claimed.
      expect(filled(golden("in-elderly-credit-joint")).map((each) => each.form.id)).toEqual(["IT40", "IT40S3", "IT40S5", "IT40S7", "CT40"]);
    });

    it("each form in DOR's amount style: a minus sign, no commas, capitals, whole dollars, no zero asked for", () => {
      const forms = [...rules.forms.values()].filter((each) => new URL(each.url).hostname === "forms.in.gov");
      expect(forms).toHaveLength(16);
      for (const each of forms) {
        expect([each.id, each.sign, each.separators, each.capitals]).toEqual([each.id, "minus", false, true]);
        expect([each.id, each.wholeDollars === true]).toEqual([each.id, each.id !== "IT40S7"]);
        expect(each.fields.filter((field) => "zero" in field && field.zero).map((field) => field.key)).toEqual([]);
      }
      // A negative Indiana AGI is written as it is: in-elderly-credit-joint, line 7 of -$4,200.
      expect(form(golden("in-elderly-credit-joint"), "IT40").amounts.find((each) => each.key === "7")!.value.toString()).toBe("-4200");
      expect(marks(golden("in-joint-children-private-school"), "IT40")).toMatchObject({ firstName: "CHRIS", lastName: "PATEL", spouseFirstName: "RIYA", countyLived: "29", spouseCountyLived: "29" });
      // The counties where they worked are left for the person (states.IN.toDo).
      expect(Object.keys(marks(golden("in-joint-children-private-school"), "IT40")).filter((key) => /worked/i.test(key))).toEqual([]);
      // A separate filer's spouse isn't named; the married filing separately box is ticked.
      expect(marks(golden("in-married-filing-separately"), "IT40")).not.toHaveProperty("spouseFirstName");
      expect(marks(golden("in-married-filing-separately"), "IT40")).toHaveProperty("separate", "X");
    });

    it("CT-40 line 2A as the rate's digits after the printed 0.", () => {
      expect(marks(golden("in-joint-children-private-school"), "CT40")).toHaveProperty("2A.3", "011");
      expect(marks(golden("in-single-renter"), "CT40")).toHaveProperty("2A.4", "0202");
      expect(marks(golden("in-boone-blended-rate"), "CT40")).toHaveProperty("2A.6", "017025");
      expect(Object.keys(marks(changed("in-single-renter", { p1: { inCounty: "00" } }), "CT40")).filter((key) => key.startsWith("2A"))).toEqual([]);
    });
  });

  it("says the caution in Indiana's finish and mail, once each", () => {
    const indiana = rules.states.find((state) => state.code === "IN")!;
    const caution = "The Indiana Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.";
    expect(indiana.finish.endsWith(caution)).toBe(true);
    expect(indiana.mail.split(caution)).toHaveLength(2);
  });
});
