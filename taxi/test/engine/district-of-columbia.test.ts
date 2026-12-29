import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { Evaluation, tableTax, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { BracketRow, RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, printBlockers } from "../../src/app/shared/print.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// The District of Columbia's 2026 Form D-40 (rules/us/2026/states/dc/, SUG-12327; figures SUG-11028): what it refuses,
// each refusal stopping the printing, R-DC8's band at its floor and its top; its forms, named as not out yet by the
// Office of Tax and Revenue; the filing requirement; Calculation J against the joint D-40, its split tried against
// every whole-dollar split; the provisional table's note; and which questions it asks of whom. The amounts are the
// golden cases' (test/golden/us-2026/dc-*.json); these start from them.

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

/** A golden case with its W-2s' wages (boxes 1, 3, 5 and 16) set, by person. */
function wages(name: string, amounts: Record<string, number>): EngineInput {
  const input = golden(name);
  input.slips = input.slips.map((slip) => {
    const amount = amounts[slip.person];
    if (slip.type !== "W2" || amount === undefined) return slip;
    return { ...slip, boxes: { ...slip.boxes, "1": String(amount), "3": String(amount), "5": String(amount), "16": String(amount) } };
  });
  return input;
}

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => evaluation.line(personId, id).value?.toString() ?? null);
};
const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.filter((id) => /^dc[A-Z]/.test(id));
const district = rules.states.find((state) => state.code === "DC")!;
/** The District of Columbia's notes on a return, which the worksheet says under its name (server/lib/forms.ts). */
const worksheetNotes = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return stateNotes(district, (id) => evaluation.line(personId, id).value as never).map((text) => text.replace(/\s+/g, " "));
};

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

const OTR = "Office of Tax and Revenue";
const D40 = "Form D-40, Individual Income Tax Return (fill-in version)";
const SCHEDULE_S = "DC Schedule S, Supplemental Information and Dependents";
const SCHEDULE_I = "DC Schedule I, Additions to and Subtractions from Federal Adjusted Gross Income";
const D40P = "Form D-40P, Payment Voucher";
const notOut = (input: EngineInput, personId = "p1") => formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === OTR)?.forms ?? [];
const PROVISIONAL =
  "Form D-40, line 20: the Office of Tax and Revenue hasn't published its 2026 tax table yet, so this figure is Taxi's estimate from the published rates; it may change by a few dollars when the Office of Tax and Revenue publishes it.";

describe("the District of Columbia's 2026 Form D-40", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names its forms by the Office until they are out", () => {
    const evaluation = new Evaluation(rules, golden("dc-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["District of Columbia", "632", "0"],
    ]);
    expect(blockers(golden("dc-single")).p1).toEqual([]);
    // The D-40 always; Schedule I with an addition or a subtraction; Schedule S with dependants, a head of household, a
    // box of Calculation G-1 or Calculation J; Form D-40P with a balance due.
    expect(notOut(golden("dc-tax-table-60000"))).toEqual([D40]);
    expect(notOut(golden("dc-single"))).toEqual([D40, SCHEDULE_I]);
    expect(notOut(golden("dc-hoh-care"))).toEqual([D40, SCHEDULE_S]);
    expect(notOut(golden("dc-senior-blind"))).toEqual([D40, SCHEDULE_S, SCHEDULE_I]);
    expect(notOut(golden("dc-separate"))).toEqual([D40, D40P]);
    expect(notOut(golden("dc-separate"), "p2")).toEqual([D40]);
    // A Maryland resident with the same W-2 gets no D-40, and isn't asked the District of Columbia's questions.
    const maryland = golden("dc-single");
    maryland.people[0]!.province = "MD";
    for (const id of Object.keys(maryland.answers.p1!)) if (/^dc[A-Z]/.test(id)) delete maryland.answers.p1![id];
    const elsewhere = new Evaluation(rules, maryland).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^dc[A-Z]/.test(id))).toEqual([]);
    expect(notOut(maryland)).toEqual([]);
  });

  it("shows the joint D-40 on the person preparing's return, the spouse's column of Calculation J on theirs, and asks the spouse only their own", () => {
    const input = golden("dc-joint-one-earner");
    const result = new Evaluation(rules, input).result();
    const spouse = result.people.find((each) => each.personId === "p2")!;
    expect(spouse.lines.filter((each) => each.id.startsWith("D40."))).toEqual([]);
    expect(asked(input)).toEqual(expect.arrayContaining(["dcFullYearCoverage", "dcOtherAdditions", "dcEstimatedPayments", "dcJointAccountIncome"]));
    expect(asked(input, "p2")).not.toContain("dcFullYearCoverage");
    expect(asked(input, "p2")).toEqual(expect.arrayContaining(["dcOtherAdditions", "dcEstimatedPayments", "dcJointAccountIncome"]));
  });

  it("asks each amount only where its line can use it", () => {
    // Other states' bonds with tax-exempt interest; a fund's U.S. obligation dividends with a 1099-DIV.
    expect(asked(golden("dc-single"))).not.toContain("dcOtherStateInterest");
    expect(asked(golden("dc-interest-modifications"))).toEqual(expect.arrayContaining(["dcOtherStateInterest", "dcUsObligationDividends"]));
    // Survivor benefits at 62 or older with a pension, not at 60.
    expect(asked(golden("dc-survivor-benefits"))).toContain("dcSurvivorBenefits");
    expect(asked(golden("dc-survivor-under-62"))).not.toContain("dcSurvivorBenefits");
    // Joint accounts on a joint federal return only.
    expect(asked(golden("dc-separate"))).not.toContain("dcJointAccountIncome");
    // Form D-30 with Schedule C gross income over $12,000.
    expect(asked(golden("dc-self-employed"))).toContain("dcFranchiseReturn");
    expect(asked(golden("dc-single"))).not.toContain("dcFranchiseReturn");
    // Schedule ELC with a child under 4 on September 30; Schedule H at federal AGI up to $92,100.
    expect(asked(golden("dc-keep-child-care-refused"))).toContain("dcKeepChildCare");
    expect(asked(golden("dc-hoh-care"))).not.toContain("dcKeepChildCare");
    expect(asked(golden("dc-single"))).toContain("dcPropertyTaxCredit");
    expect(asked(golden("dc-tax-table-top"))).not.toContain("dcPropertyTaxCredit");
  });

  it("takes the other states' bond interest up to the tax-exempt interest on the slips, and a fund's U.S. dividends up to its dividends", () => {
    // Taxi Lead's approval of the answers (SUG-12327's card 8bf58be8, Q1): $900 of boxes 8 and 12, $500 of box 1a.
    const over = changed("dc-interest-modifications", { answers: { p1: { dcOtherStateInterest: "5000", dcUsObligationDividends: "5000" } } });
    const usInterest = Number(line(golden("dc-interest-modifications"), "DCSI.B1")) - 200;
    expect([line(over, "DCSI.A7"), line(over, "DCSI.B1")]).toEqual(["900", String(usInterest + 500)]);
  });

  it("names no U.S. territory's bonds among those it adds, and says a claimed dependant has no DC earned income tax credit", () => {
    expect(rules.questions.get("dcOtherStateInterest")!.help).toMatch(/Puerto Rico, Guam, the U\.S\. Virgin\s+Islands, American Samoa and the Northern Mariana Islands\) aren't added/);
    // Claimed (filing status 4): the full $15,000 and no credit; claimable but not claimed: single, and the federal tests
    // still bar it.
    expect(lines(golden("dc-claimable-claimed"), ["DCR.status", "D40.18", "D40.27b", "D40.27e"])).toEqual(["4", "15000", "0", "0"]);
    expect(lines(golden("dc-claimable-not-claimed"), ["DCR.status", "D40.18", "D40.27e"])).toEqual(["1", "15000", "0"]);
  });

  it("requires the D-40 at DC's basic standard deduction of gross income, not under it", () => {
    expect(line(golden("dc-filing-threshold-at"), "DCR.required")).toBe("1");
    expect(line(golden("dc-filing-threshold-below"), "DCR.required")).toBe("0");
    // Married filing separately at $13,000: required federally, not by DC's own test (47-1805.02(1)(B)).
    expect(line(golden("dc-separate-low-income"), "DCR.required")).toBe("0");
    // A business whose receipts are over $15,000 though its profit leaves line 9 under it: gross income counts the
    // receipts before the expenses, so the D-40 is taken as required, as Colorado's and North Carolina's are.
    const business = golden("dc-self-employed");
    business.slips = [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "16000" } }];
    business.answers.p1 = { ...business.answers.p1, businessIncome: "0", dcEstimatedPayments: "0" };
    expect(Number(line(business, "F1040.9"))).toBeLessThan(15000);
    expect(line(business, "DCR.required")).toBe("1");
  });

  it("says when OTR may ask for the federal return's copy, over $500,000 of gross income", () => {
    const high = wages("dc-tax-top-bracket", { p1: 520000 });
    expect(line(high, "DCR.federalCopy")).toBe("1");
    expect(worksheetNotes(high).join(" ")).toContain("may ask for an electronic copy of your federal return");
    expect(line(golden("dc-tax-top-bracket"), "DCR.federalCopy")).toBe("0");
  });

  it("says line 20 is Taxi's estimate while the table isn't out, at $100,000 or less of taxable income, not above", () => {
    expect(worksheetNotes(golden("dc-tax-100000"))).toContain(PROVISIONAL);
    expect(worksheetNotes(golden("dc-tax-table-top"))).toContain(PROVISIONAL);
    expect(worksheetNotes(golden("dc-tax-top-bracket"))).not.toContain(PROVISIONAL);
  });
});

describe("Calculation J, married filing separately on the same return", () => {
  /** The schedule's tax on half dollars of taxable income, in 1/20,000 of a dollar (SUG-11028 §5): whole numbers, exact. */
  function rateTax(halves: number): number {
    const brackets: [number, number, number, number][] = [
      [10000, 400, 0, 0], [40000, 600, 400, 10000], [60000, 650, 2200, 40000], [250000, 850, 3500, 60000],
      [500000, 925, 19650, 250000], [1000000, 975, 42775, 500000], [Infinity, 1075, 91525, 1000000],
    ];
    const [, rate, base, from] = brackets.find(([upTo]) => halves <= 2 * upTo)!;
    return base * 20000 + rate * (halves - 2 * from);
  }
  const halfUp = (value: number) => Math.floor((value + 10000) / 20000);
  /** The DC tax of a taxable income, as the figures build the 2026 table (SUG-11028 §5), never from the rules. */
  function dcTax(income: number): number {
    if (income < 50) return 0;
    if (income >= 100000) return halfUp(rateTax(2 * income));
    const row = Math.floor(income / 50) * 50;
    return halfUp(rateTax(2 * row + (row >= 60000 ? 25 : 50)));
  }
  /** Every whole-dollar split of the deduction: the lowest total tax, then taxable incomes (floored at 0) nearest equal, then the smaller share. */
  function lowest(first: number, second: number, deduction: number) {
    let best: { tax: number; split: number; distance: number } | undefined;
    for (let split = 0; split <= deduction; split++) {
      const one = Math.max(0, first - split);
      const two = Math.max(0, second - (deduction - split));
      const tax = dcTax(one) + dcTax(two);
      const distance = Math.abs(one - two);
      if (!best || tax < best.tax || (tax === best.tax && distance < best.distance)) best = { tax, split, distance };
    }
    return best!;
  }

  it("takes the tax table's every row as the figures build it, the $0 row included, and Calculation I from exactly $100,000", () => {
    const rates = rules.params.get("dcRates")!.value as BracketRow[];
    const param = (id: string) => rules.params.get(id)!.value as Dec;
    const table = { limit: param("dcTableLimit"), width: param("dcTableRow"), below: param("dcTableMiddle"), from: param("dcTableAnchorFrom"), above: param("dcTableQuarter") };
    const tax = (income: number) => Number(tableTax(rates, Dec.of(income), table).toString());
    for (let row = 0; row < 100000; row += 50) {
      expect([tax(row), tax(row + 49)], String(row)).toEqual([dcTax(row), dcTax(row)]);
    }
    // $0 to $49 is $0, not its midpoint's $1; $50 is 4% of $75. $59,999 is taxed at its row's midpoint, $2,200 + 6.5% of
    // $19,975 = $3,498.38, and $60,000 at its start plus $12.50, $3,501.06. $99,999, the table's last row, is $3,500 + 8.5%
    // of $39,962.50 = $6,896.81; exactly $100,000 is Calculation I's $6,900 (open point 1), as dc-tax-100000 gives it.
    expect([49, 50, 59999, 60000, 99999, 100000].map(tax)).toEqual([0, 3, 3498, 3501, 6897, 6900]);
    expect(lines(golden("dc-tax-100000"), ["D40.19", "D40.20"])).toEqual(["100000", "6900"]);
  });

  it("files the lower of the two taxes, a tie jointly, and says which it filed", () => {
    // $60,000 earned by one spouse: $30,000 of taxable income either way, $1,602 jointly and $1,602 in one column.
    expect(lines(golden("dc-joint-one-earner"), ["DCR.compared", "DCR.jointTax", "DCR.combinedTax", "DCR.status", "D40.20"])).toEqual(["1", "1602", "1602", "2", "1602"]);
    expect(worksheetNotes(golden("dc-joint-one-earner")).join(" ")).toContain("and prepared the joint return, which costs no more");
    expect(lines(golden("dc-joint-children"), ["DCR.jointTax", "DCR.combinedTax", "DCR.status", "D40.20"])).toEqual(["6051", "5100", "5", "5100"]);
    expect(worksheetNotes(golden("dc-joint-children")).join(" ")).toContain("Taxi prepared married filing separately on the same return (Calculation J on DC Schedule S)");
  });

  it("splits line 18 for the lowest total tax of every whole-dollar split, among equals the nearest equal taxable incomes", () => {
    const couples: [number, number][] = [
      [90000, 30000], [60000, 60000], [45000, 75000], [120000, 30000], [150000, 140000], [52000, 50000], [100000, 41000], [85000, 85000],
      [61000, 59000], [200000, 10000], [33333, 44444], [99999, 100001], [130000, 70000], [70000, 10000], [40000, 45000], [250000, 250000],
    ];
    for (const [first, second] of couples) {
      const input = wages("dc-joint-children", { p1: first, p2: second });
      const evaluation = new Evaluation(rules, input);
      const value = (id: string, personId = "p1") => Number(evaluation.line(personId, id).value!.toString());
      expect(value("DCR.compared"), `${first}/${second}`).toBe(1);
      const best = lowest(value("DCSJ.e"), value("DCSJ.e", "p2"), value("D40.18"));
      expect([value("DCSJ.f"), value("DCR.combinedTax")], `${first}/${second}`).toEqual([best.split, best.tax]);
    }
  });

  it("gives each column the spouse's own income, half of a joint account's, and the student loan interest of a spouse who paid it all", () => {
    expect(lines(golden("dc-joint-account"), ["DCSJ.a", "DCSJ.b", "DCSJ.e"])).toEqual(["82000", "0", "82000"]);
    expect(lines(golden("dc-joint-account"), ["DCSJ.a", "DCSJ.b", "DCSJ.e"], "p2")).toEqual(["22000", "500", "22500"]);
    // One spouse paid all $2,000 of the interest: the deduction is theirs (SUG-11028 §2), and the columns still add up.
    const loan = changed("dc-joint-student-loan", { answers: { p2: { hasStudentLoan: false } } });
    loan.slips = loan.slips.filter((slip) => !(slip.type === "F1098E" && slip.person === "p2"));
    const deduction = line(loan, "S1.21");
    expect(Number(deduction)).toBeGreaterThan(0);
    expect(lines(loan, ["DCSJ.loan", "DCR.loanLimited", "DCR.columnsAddUp", "DCR.compared"])).toEqual([deduction, "0", "1", "1"]);
    expect(line(loan, "DCSJ.loan", "p2")).toBe("0");
  });

  it.each([
    ["an itemizing couple over $100,000 of DC AGI", golden("dc-itemized-joint"), "the itemized deductions' limitation over $100,000"],
    ["a student loan interest deduction both paid that its limit reduced", golden("dc-joint-student-loan"), "a student loan interest deduction you both paid"],
  ])("isn't compared for %s: the joint D-40 files, and the worksheet says so", (_, input, words) => {
    expect(lines(input, ["DCR.compared", "DCR.notCompared", "DCR.status"])).toEqual(["0", "1", "2"]);
    expect(worksheetNotes(input).join(" ")).toContain(words);
  });

  it("isn't compared with a net capital loss, nor with an amount the columns don't divide (they don't add up to the joint return)", () => {
    const loss = changed("dc-capital-gains-joint");
    loss.slips = loss.slips.map((slip) => (slip.type === "B" ? { ...slip, boxes: { ...slip.boxes, "1D": "1000", "1E": "6000" } } : slip));
    loss.slips = loss.slips.filter((slip) => !(slip.type === "DIV" && Number(slip.boxes["2A"] ?? 0) > 0));
    expect(Number(line(loss, "F1040.7a"))).toBeLessThan(0);
    expect(lines(loss, ["DCR.compared", "DCR.notCompared"])).toEqual(["0", "1"]);
    // An adjustment the columns don't divide: a $2,000 HSA deduction (Form 8889) is in the joint AGI but in no spouse's own
    // items, so the columns don't add up to the joint return's (N7).
    const hsa = changed("dc-joint-children", {
      answers: { p1: { hasHsa: true, hsaContributions: "2000", hsaCoverage: "family", hsaAllYear: "yes", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no" } },
    });
    expect(lines(hsa, ["F1040.11a", "DCR.columnsAddUp", "DCR.compared", "DCR.notCompared", "DCR.status"])).toEqual(["118000", "0", "0", "1", "2"]);
    expect(new Evaluation(rules, hsa).result().people[0]!.missing).toEqual([]);
  });
});

describe("what the District of Columbia's 2026 return refuses", () => {
  // Each refusal says why, and keeps the return from printing: the balance isn't worked out.
  const R = (id: string) => {
    const golden = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${id}.json`), "utf8")) as { refused: Record<string, string[]> };
    return golden.refused.p1![0]!;
  };
  const refusals: [string, EngineInput, string, string][] = [
    ["another addition (R-DC1), the spouse's on a joint return", changed("dc-joint-children", { answers: { p2: { dcOtherAdditions: true } } }), R("dc-other-additions-refused"), "D40.6"],
    ["another subtraction (R-DC2)", golden("dc-other-subtractions-refused"), R("dc-other-subtractions-refused"), "D40.14"],
    ["a Schedule U credit (R-DC3)", golden("dc-other-credits-refused"), R("dc-other-credits-refused"), "D40.22"],
    ["health coverage not every month (R-DC4)", golden("dc-coverage-refused"), R("dc-coverage-refused"), "D40.25"],
    ["the property tax credit (R-DC5)", golden("dc-property-tax-credit-refused"), R("dc-property-tax-credit-refused"), "D40.28"],
    ["the Keep Child Care Affordable Tax Credit (R-DC6)", golden("dc-keep-child-care-refused"), R("dc-keep-child-care-refused"), "D40.29"],
    ["a business that files Form D-30 (R-DC7)", golden("dc-franchise-return-refused"), R("dc-franchise-return-refused"), "D40.22"],
    ["the credit without a qualifying child just over the band's floor (R-DC8)", golden("dc-childless-phaseout-refused"), R("dc-childless-phaseout-refused"), "D40.27e"],
    ["the credit without a qualifying child just under the band's top (R-DC8)", golden("dc-childless-phaseout-top-refused"), R("dc-childless-phaseout-top-refused"), "D40.27e"],
    [
      "a part-year resident (every state's refusal, in the District of Columbia's words)",
      changed("dc-single", { answers: { p1: { livedInStateAllYear: false } } }),
      "You didn't live in District of Columbia all of 2026: you file Form D-40 (part-year), which Taxi doesn't prepare",
      "D40.22",
    ],
    [
      "wages another state taxes (every state's refusal, naming Schedule U)",
      changed("dc-single", { add: [{ id: "p1-w2-md", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "5000", "3": "5000", "5": "5000", "15": "MD", "16": "5000", "17": "200" } }] }),
      "A form shows wages, or state tax withheld, for a state other than District of Columbia, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (DC Schedule U, Part 1a, line 1; Calculation K) on your District of Columbia return, or what District of Columbia's reciprocity agreements with other states change",
      "D40.22",
    ],
  ];

  it.each(refusals)("refuses %s, and doesn't print it", (_, input, reason, entered) => {
    expect(unhandled(input)).toEqual([reason]);
    expect(line(input, entered)).toBeNull();
    expect(line(input, "D40.43")).toBeNull();
    expect(blockers(input).p1!.length).toBeGreaterThan(0);
  });

  it("refuses spouses filing jointly who lived in two states (every state's refusal)", () => {
    const input = golden("dc-joint-children");
    input.people[1]!.province = "MD";
    expect(unhandled(input)).toContain("One of you lived in another state on December 31: with a joint federal return, your District of Columbia return is then Form D-40 (part-year), or a return apart from your spouse's, which Taxi doesn't prepare");
    expect(line(input, "D40.43")).toBeNull();
  });

  it("works out the credit without a qualifying child at the band's floor and from its top, and never refuses it with a qualifying child", () => {
    expect(lines(golden("dc-childless-phaseout-at"), ["D40.27e", "D40.43"])).toEqual(["664", "1484"]);
    expect(unhandled(golden("dc-childless-phaseout-at"))).toEqual([]);
    expect(lines(golden("dc-childless-phaseout-end"), ["D40.27e", "D40.43"])).toEqual(["0", "698"]);
    expect(unhandled(golden("dc-childless-phaseout-end"))).toEqual([]);
    // A head of household with $28,000 and a child DC counts: the 85% credit, in the band's income, never refused.
    const counted = changed("dc-child-applying-itin-phaseout-refused");
    counted.family.dependants = counted.family.dependants.map((each) => ({ ...each, answers: { ...each.answers, hasSSN: true } }));
    expect(unhandled(counted)).toEqual([]);
    expect(Number(line(counted, "D40.27d"))).toBeGreaterThan(0);
    // 65 at the end of 2026: the worksheet's Section A bars the credit, so nothing is refused in the band.
    expect(unhandled(golden("dc-childless-phaseout-age-65"))).toEqual([]);
  });
});
