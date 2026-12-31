import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dec } from "../../src/app/shared/engine/decimal.ts";
import { bracket, Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { BracketRow } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { listedOf } from "../support/state-list.ts";
import { goldenCase } from "../support/golden.ts";

// Vermont's 2026 resident return (rules/us/2026/states/vt/, SUG-12284, from SUG-11029's figures): what its golden cases
// don't show. Vermont's own refusals stop the printing, once on the return: R-VT1 to R-VT4 and R-VT7 for the person
// preparing or, on a joint return, the spouse; R-VT5 for a child without a number (its golden cases have a filer
// without one); R-VT6 for a filer not married federally who is in a civil union. The veteran tax credit is asked of
// each adult on a return under $30,000 of federal AGI, and neither status answer is taken as No while unanswered
// (SUG-12600, Chengjun Yuan's approval on SUG-12240). The tax tables are the schedules at each $100 row's middle, and
// the schedules take over at $75,000; the filing requirement holds at its edges; its questions are asked only where
// they change the return; and its forms are named by the Vermont Department of Taxes while they aren't out, never drawn.

const rules = rulesFor("us", 2026)!;
const vermont = rules.states.find((state) => state.code === "VT")!;
type Answers = Record<string, string | boolean>;

/** An input with some of each adult's answers changed. */
const answered = (input: EngineInput, answers: Record<string, Answers>): EngineInput => ({
  ...input,
  answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])),
});

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = goldenCase(`us-2026/${name}`) as { input: EngineInput };
  return answered(input, answers);
}

/** An input without one of an adult's answers. */
function unanswered(input: EngineInput, personId: string, question: string): EngineInput {
  const { [question]: _left, ...rest } = input.answers[personId]!;
  return { ...input, answers: { ...input.answers, [personId]: rest } };
}

/** A golden case's input with its first W-2's wages (boxes 1, 5 and 16) changed by `by`. */
function wages(name: string, by: number): EngineInput {
  const input = golden(name);
  let done = false;
  input.slips = input.slips.map((slip) => {
    if (done || slip.type !== "W2") return slip;
    done = true;
    const plus = (box: string) => String(Number(slip.boxes[box] ?? "0") + by);
    return { ...slip, boxes: { ...slip.boxes, "1": plus("1"), "5": plus("5"), "16": plus("16") } };
  });
  return input;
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
const missing = (input: EngineInput, personId = "p1") =>
  new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.missing.map((item) => item.question);
const lineOf = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

/** The veteran tax credit's question, in the words of Schedule IN-112's instructions (2025, p. 5). */
const VETERAN = "You have a discharge record or other record of separation from active duty that verifies service in the uniformed services";
const CIVIL_UNION =
  "Partners in a civil union file their Vermont return as a married couple, from a federal return recomputed as if they were married (32 V.S.A. 5812), which Taxi doesn't prepare";
const NO_SSN =
  "Vermont's earned income credit for someone without a valid social security number, which is worked out on a pro forma federal return and Schedule EIC (Schedule IN-112, Part II, lines 5 to 7), isn't worked out by Taxi";

/**
 * The Department's schedules for 2026 (IN-114 instructions, p. 2; Figures §5): each bracket's start, the base it prints
 * (the statute's tax at the start, rounded) and its rate in hundredths of a percent, so every amount below is exact.
 */
const SCHEDULES: Record<string, [number, number, number][]> = {
  Single: [[0, 0, 335], [50750, 1700, 660], [122850, 6459, 760], [256300, 16601, 875]],
  Joint: [[0, 0, 335], [84700, 2837, 660], [204750, 10761, 760], [312050, 18916, 875]],
  Separate: [[0, 0, 335], [42350, 1419, 660], [102375, 5380, 760], [156025, 9458, 875]],
  Head: [[0, 0, 335], [68000, 2278, 660], [175500, 9373, 760], [284150, 17630, 875]],
};
/** Ten-thousandths of a dollar, rounded half up to the dollar. */
const dollars = (tenThousandths: number) => Math.floor((tenThousandths + 5000) / 10000);
/** The bracket an amount is in: the last that starts below it (the first from $0). */
const rowOf = (rows: [number, number, number][], amount: number) => rows.filter(([start], index) => index === 0 || amount > start).at(-1)!;
/** The statute's tax, each bracket's rate on the part in it, in ten-thousandths of a dollar. */
const statute = (rows: [number, number, number][], amount: number) =>
  rows.reduce((sum, [start, , rate], index) => sum + rate * Math.max(0, Math.min(amount, rows[index + 1]?.[0] ?? Infinity) - start), 0);
/** The table's tax on a row (Figures §5, reading 1): the schedule at the row's middle with the printed base, $0 under $100. */
function tableTax(status: string, income: number): number {
  if (income < 100) return 0;
  const middle = Math.floor(income / 100) * 100 + 50;
  const [start, base, rate] = rowOf(SCHEDULES[status]!, middle);
  return dollars(base * 10000 + rate * (middle - start));
}
/** The schedule's tax from $75,000 (reading 2): a bracket that spans $75,000 starts again there, its base the tax at $75,000, rounded. */
function scheduleTax(status: string, income: number): number {
  const rows = SCHEDULES[status]!;
  const [start, base, rate] = rowOf(rows, income);
  if (start < 75000) return dollars(dollars(statute(rows, 75000)) * 10000 + rate * (income - 75000));
  return dollars(base * 10000 + rate * (income - start));
}
/** The engine's schedule for a status, its params. */
const engineTax = (status: string, amount: number) =>
  Number(bracket(rules.params.get(`vtSchedule${status}`)!.value as BracketRow[], dec(String(amount))).roundTo(0, "HALF_UP").toString());

describe("Vermont's 2026 return (Form IN-111)", () => {
  it("is prepared beside the federal return for a Vermont resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("vt-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Vermont", "101", "0"],
    ]);
    expect(evaluation.line("p1", "VT.net").value?.toString()).toBe("101");
    // Living in Florida: no Vermont return, and no Vermont question asked.
    const florida = golden("vt-single-wages-interest");
    florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => id.startsWith("vt"))).toEqual([]);
  });

  it("puts a joint IN-111 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("vt-retirees-joint"));
    // Both spouses' Vermont withholding (Forms 1099-R box 14) and both exemptions.
    expect(evaluation.line("p1", "VT111.26a").value?.toString()).toBe("1500");
    expect(evaluation.line("p1", "VT111.5d").value?.toString()).toBe("2");
    expect(evaluation.line("p2", "VT.return").value?.toString()).toBe("0");
    for (const id of ["VT111.1", "VT111.7", "VT111.8", "VT111.26a", "VT111.29", "VT111.32"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Vermont");
    // A qualifying surviving spouse has the joint amounts and no exemption for the spouse (line 5b).
    expect(lineOf(golden("vt-qss"), "VT111.4")).toBe("15700");
    expect(lineOf(golden("vt-qss"), "VT111.5b")).toBe("0");
  });

  it("takes the tax tables at each $100 row's middle with the printed bases, for every row of every status, and the schedules from $75,000", () => {
    for (const status of Object.keys(SCHEDULES)) {
      for (let row = 0; row < 75000; row += 100) {
        const middle = row + 50;
        expect(row < 100 ? 0 : engineTax(status, middle), `${status} ${row}`).toBe(tableTax(status, row));
      }
      // From $75,000, the schedules, the $75,000 row's base included: every $37 to $400,000.
      for (let income = 75000; income <= 400000; income += 37) expect(engineTax(status, income), `${status} ${income}`).toBe(scheduleTax(status, income));
    }
    // The $75,000 rows' bases (Figures §5): $3,301, $2,513, $3,574 and $2,740.
    expect(["Single", "Joint", "Separate", "Head"].map((status) => scheduleTax(status, 75000))).toEqual([3301, 2513, 3574, 2740]);
  });

  it("works the table out through the return's lines for each filing status, at the edges of its rows and at $75,000", () => {
    // Single: vt-single-wages-interest's Vermont taxable income is $26,870; its wages move it.
    const single = (by: number) => wages("vt-single-wages-interest", by);
    // Joint with three children: vt-joint-children's $42,700 of deduction and exemptions take the first rows.
    const joint = (by: number) => wages("vt-joint-children", by);
    const cases: [(by: number) => EngineInput, number, string, string][] = [
      [single, 50700 - 26870, "50700", "1700"], // $50,700 to $50,800: 3.35% of $50,750 = $1,700.125
      [single, 50800 - 26870, "50800", "1707"], // $50,800 to $50,900: $1,700 + 6.6% of $100 = $1,706.60
      [single, 74999 - 26870, "74999", "3297"], // the last row: $1,700 + 6.6% of $24,200 = $3,297.20
      [single, 75000 - 26870, "75000", "3301"], // the schedule's row from $75,000: its base, $3,301
      [joint, 99 - 77300, "99", "0"], // the first row, $0 to $100: $0
      [joint, 100 - 77300, "100", "5"], // $100 to $200: 3.35% of $150 = $5.025
      [joint, 74999 - 77300, "74999", "2511"], // the last row: 3.35% of $74,950 = $2,510.825
      [joint, 75000 - 77300, "75000", "2513"], // the schedule's row from $75,000: its base, $2,513
      // Head of household with two children: vt-hoh-two-children's Vermont taxable income is $31,000.
      [(by) => wages("vt-hoh-two-children", by), 67950 - 31000, "67950", "2276"], // $67,900 to $68,000: 3.35% of $67,950 = $2,276.325
      [(by) => wages("vt-hoh-two-children", by), 68000 - 31000, "68000", "2281"], // $68,000 to $68,100: $2,278 + 6.6% of $50 = $2,281.30
      [(by) => wages("vt-hoh-two-children", by), 75000 - 31000, "75000", "2740"], // the schedule's row from $75,000: its base, $2,740
      // Married filing separately: the first spouse of vt-married-filing-separately has $126,750.
      [(by) => wages("vt-married-filing-separately", by), 42300 - 126750, "42300", "1419"], // $42,300 to $42,400: 3.35% of $42,350 = $1,418.725
      [(by) => wages("vt-married-filing-separately", by), 42400 - 126750, "42400", "1426"], // $42,400 to $42,500: $1,419 + 6.6% of $100 = $1,425.60
      [(by) => wages("vt-married-filing-separately", by), 75000 - 126750, "75000", "3574"], // the schedule's row from $75,000: its base, $3,574
    ];
    for (const [at, by, income, tax] of cases) {
      expect(lineOf(at(by), "VT111.7"), income).toBe(income);
      expect(lineOf(at(by), "VT111.8"), income).toBe(tax);
    }
  });

  // Figures §8, R-VT1 to R-VT4: each stops the printing, the person's own and, filing jointly, the spouse's, once.
  const refusals: [string, () => EngineInput, string, string][] = [
    ["R-VT1", () => golden("vt-joint-children"), "vtOtherSubtractions", "Vermont subtractions and exempt income Taxi doesn't work out"],
    ["R-VT2", () => golden("vt-joint-children"), "vtOtherAdditions", "Vermont additions Taxi doesn't work out"],
    ["R-VT3", () => golden("vt-joint-children"), "vtOtherCredits", "Vermont's other credits (Schedules IN-117 and IN-119)"],
    ["R-VT4", () => golden("vt-capital-gains-joint"), "vtGainsExclusion", "Vermont's 40% capital gains exclusion for assets held more than three years"],
  ];
  for (const [id, base, question, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const before = base();
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], [question]: true } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(unhandled(input, "p2").filter((reason) => reason.includes(words))).toEqual([]);
        expect(blockers(input).p1).toContain(reasons[0]);
        // The return isn't worked out from its tax on (line 8), nor its balance.
        for (const line of ["VT111.8", "VT111.10", "VT111.25", "VT111.29", "VT111.32"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("asks the 40% exclusion's question only with a net capital gain, on Schedule D lines 15 and 16", () => {
    expect(asked(golden("vt-capital-gains-joint"))).toContain("vtGainsExclusion");
    expect(asked(golden("vt-joint-children"))).not.toContain("vtGainsExclusion");
    expect(asked(golden("vt-negative-agi"))).not.toContain("vtGainsExclusion");
  });

  it("refuses the earned income credit of someone without a valid SSN (R-VT5) under the limit for the children counted with or without one, and takes the child tax credit without one", () => {
    // Head of household with two qualifying children for the earned income credit, one of 6 without a Social Security
    // number: federal AGI of $52,000 is under the two children's limit ($58,629), so Vermont's credit is worked out on
    // a pro forma return.
    const child = golden("vt-ctc-child-without-ssn");
    expect(lineOf(child, "US.eicQualifyingChildren")).toBe("2");
    expect(lineOf(child, "US.eicChildren")).toBe("1");
    expect(unhandled(child)).toEqual([NO_SSN]);
    expect(blockers(child).p1).toContain(NO_SSN);
    // At the limit, no credit either way: Vermont's child tax credit for the child without a number is $1,000.
    const over = wages("vt-ctc-child-without-ssn", 58629 - 52000);
    expect(lineOf(over, "VT111.1")).toBe("58629");
    expect(unhandled(over)).toEqual([]);
    expect(lineOf(over, "VT112C.3")).toBe("1");
    expect(lineOf(over, "VT112C.4")).toBe("1000");
    // A dollar under it, refused.
    expect(unhandled(wages("vt-ctc-child-without-ssn", 58628 - 52000))).toEqual([NO_SSN]);
  });

  it("refuses wages for work in Canada with Canadian tax on them (R-VT7), a Canadian employer's or a W-2's, Vermont's credit for tax paid to a province, and not without the tax", () => {
    // In Vermont all year, with the gate's Yes and the wages on the card (SUG-11455): a Canadian employer's, or a U.S.
    // employer's W-2 wages for days worked in Canada, whose Canadian tax is the same answer.
    const abroad = (tax: string, wages: "canadianWages" | "w2WagesWorkInCanada" = "canadianWages"): Answers => ({
      hasForeignIncomeOrFunds: true, hasCanadianIncome: true, hasCanadianPension: false, hasCanadianFunds: false, hasOtherForeignIncome: false,
      canadianWages: "0", canadianWagesTax: tax, canadianInterest: "0", canadianDividends: "0", canadianQualifiedDividends: "0",
      canadianInvestmentTax: "0", canadianWagesWorkInUs: "no", w2WagesWorkInCanada: "0", foreignLossAccount: false, [wages]: "30000",
    });
    const reason = "Vermont's credit for income tax paid to a Canadian province on your wages for work done in Canada (Schedule IN-117) isn't worked out by Taxi";
    const theirs = "Vermont's credit for income tax paid to a Canadian province on your spouse's wages for work done in Canada (Schedule IN-117) isn't worked out by Taxi";
    for (const wages of ["canadianWages", "w2WagesWorkInCanada"] as const) {
      const canadian = (tax: string): EngineInput => golden("vt-single-wages-interest", { p1: abroad(tax, wages) });
      expect(unhandled(canadian("0")), wages).not.toContain(reason);
      expect(unhandled(canadian("4000")).filter((each) => each === reason), wages).toHaveLength(1);
      expect(blockers(canadian("4000")).p1, wages).toContain(reason);
      expect(lineOf(canadian("4000"), "VT111.8"), wages).toBeNull();
      // A spouse's, on a joint return: once, on the person preparing's return.
      const spouse = golden("vt-joint-children", { p2: abroad("4000", wages) });
      expect(unhandled(spouse).filter((each) => each === theirs), wages).toHaveLength(1);
      expect(unhandled(spouse, "p2"), wages).not.toContain(theirs);
      expect(blockers(spouse).p1, wages).toContain(theirs);
      expect(unhandled(golden("vt-joint-children", { p2: abroad("0", wages) })), wages).not.toContain(theirs);
    }
  });

  // The veteran tax credit (Schedule IN-112, Part II, lines 8 to 12; Figures §6, reading 9): $250 for each adult with a
  // discharge record, less $5 for each full $100 of federal AGI over $25,000, none from $30,000. Its question is asked
  // only where it can change the return, and an unanswered one is never taken as No (SUG-12600): what it changes waits.
  describe("the veteran tax credit (vtVeteran)", () => {
    it("is asked only under $30,000 of federal AGI, and the refundable credits wait for its answer", () => {
      const at = golden("vt-eic-two-children");
      expect(lineOf(at, "VT111.1")).toBe("30000");
      expect(asked(at)).not.toContain("vtVeteran");
      expect(unhandled(at)).toEqual([]);
      expect(lineOf(at, "VT112C.12")).toBe("0");
      expect(lineOf(at, "VT111.29")).toBe("2520");
      // A dollar under it: asked, and until it is answered no refundable credit or balance is worked out, nor printed.
      const under = unanswered(wages("vt-eic-two-children", -1), "p1", "vtVeteran");
      expect(lineOf(under, "VT111.1")).toBe("29999");
      expect(asked(under)).toContain("vtVeteran");
      expect(missing(under)).toEqual(["vtVeteran"]);
      expect(unhandled(under)).toEqual([]);
      expect(lineOf(under, "VT111.8")).not.toBeNull();
      for (const line of ["VT112C.12", "VT111.26c", "VT111.29", "VT111.32"]) expect(lineOf(under, line), line).toBeNull();
      expect(blockers(under).p1!.join("\n")).toContain(VETERAN);
      // No: no credit. Yes: $250 less $5 for each full $100 over $25,000, $5.
      const no = answered(under, { p1: { vtVeteran: false } });
      expect(["VT112C.8", "VT112C.12"].map((id) => lineOf(no, id))).toEqual(["0", "0"]);
      expect(blockers(no).p1).toEqual([]);
      const yes = answered(under, { p1: { vtVeteran: true } });
      expect(["VT112C.8", "VT112C.9", "VT112C.10", "VT112C.11", "VT112C.12"].map((id) => lineOf(yes, id))).toEqual(["29999", "4999", "49", "245", "5"]);
      expect(Number(lineOf(yes, "VT111.26c"))).toBe(Number(lineOf(no, "VT111.26c")) + 5);
      // No Vermont return is refused for its federal AGI any more (SUG-12284's interim R-VT8).
      expect([...rules.lines.keys()].filter((id) => id === "VTSCOPE.veteran")).toEqual([]);
      expect(rules.questions.get("vtVeteran")!.ask).toBe(VETERAN);
      expect(rules.questions.get("vtVeteran")!.default).toBeUndefined();
    });

    it("is $250 to $25,000 of federal AGI, and $5 less for each full $100 over it", () => {
      // vt-veteran-phase-out: a single veteran with $27,350 of federal AGI ($120 of it interest), $135.
      const at = (agi: number) => wages("vt-veteran-phase-out", agi - 27350);
      const cases: [number, string[]][] = [
        [25000, ["25000", "0", "0", "0", "250"]],
        [25099, ["25099", "99", "0", "0", "250"]],
        [25100, ["25100", "100", "1", "5", "245"]],
        [27350, ["27350", "2350", "23", "115", "135"]],
      ];
      for (const [agi, lines] of cases) {
        expect(lineOf(at(agi), "VT111.1"), String(agi)).toBe(String(agi));
        expect(["VT112C.8", "VT112C.9", "VT112C.10", "VT112C.11", "VT112C.12"].map((id) => lineOf(at(agi), id)), String(agi)).toEqual(lines);
      }
      // A negative federal AGI: line 8 as it is, line 9 zero, $250.
      const negative = golden("vt-negative-agi", { p1: { vtVeteran: true } });
      expect(["VT112C.8", "VT112C.9", "VT112C.12"].map((id) => lineOf(negative, id))).toEqual(["-3000", "0", "250"]);
    });

    it("gives each veteran on a joint return the same reduced amount: two at $27,350 of federal AGI, $270", () => {
      // vt-veteran-phase-out's filer, now married filing jointly to a veteran with no income.
      const input = golden("vt-veteran-phase-out", { p1: { partnerNotMarried: false, earlierMarriageInCommunityState: false } });
      input.people = [...input.people, { ...input.people[0]!, id: "p2", name: "Sam Rivera", role: "spouse", birthDate: "1993-05-05" }];
      input.family = { ...input.family, maritalStatus: "married", filingStatus: "joint" };
      const { vtEstimatedPayments: _payments, vtUseTax: _useTax, ...theirs } = input.answers.p1!;
      input.answers = { ...input.answers, p2: { ...theirs, hasWages: false, hasInterest: false, vtVeteran: true } };
      expect(lineOf(input, "VT111.1")).toBe("27350");
      expect(missing(input)).toEqual([]);
      expect(["VT.veterans", "VT112C.11", "VT112C.12", "VT111.26c"].map((id) => lineOf(input, id))).toEqual(["2", "115", "270", "270"]);
    });

    it("is asked of each spouse on a joint return, $250 for each veteran on it, and of each spouse on their own separate return", () => {
      const joint = golden("vt-veterans-joint");
      for (const who of ["p1", "p2"]) expect(asked(joint, who), who).toContain("vtVeteran");
      expect(lineOf(joint, "VT112C.12")).toBe("500");
      expect(lineOf(joint, "VT112C.12", "p2")).toBe("0");
      expect(lineOf(answered(joint, { p2: { vtVeteran: false } }), "VT112C.12")).toBe("250");
      // The spouse's unanswered: the joint return's credits wait for it.
      const spouseOpen = unanswered(joint, "p2", "vtVeteran");
      expect(missing(spouseOpen, "p2")).toEqual(["vtVeteran"]);
      expect(lineOf(spouseOpen, "VT112C.12")).toBeNull();
      // Filing separately: the first spouse's federal AGI is $20,000, the second's over $30,000. Each return counts its
      // own filer, by their own federal AGI.
      const separate = golden("vt-eic-separate");
      expect(asked(separate, "p1")).toContain("vtVeteran");
      expect(asked(separate, "p2")).not.toContain("vtVeteran");
      const veteran = golden("vt-eic-separate", { p1: { vtVeteran: true } });
      expect(["VT112C.8", "VT112C.12"].map((id) => lineOf(veteran, id))).toEqual(["20000", "250"]);
      expect(["VT112C.8", "VT112C.12"].map((id) => lineOf(veteran, id, "p2"))).toEqual(["0", "0"]);
    });

    it("isn't asked without a Vermont return", () => {
      const florida = golden("vt-veteran");
      florida.people = florida.people.map((each) => ({ ...each, province: "FL" }));
      expect(lineOf(florida, "F1040.11a")).toBe("9000");
      expect(asked(florida).filter((id) => id === "vtVeteran" || id === "vtCivilUnion")).toEqual([]);
    });
  });

  // A civil union (32 V.S.A. 5812; Figures §2, R-VT6): asked once, of a filer federal law doesn't treat as married, and
  // never taken as No while unanswered (SUG-12600). The disclosure every Vermont return said instead (SUG-12284) is gone.
  it("asks a filer not married federally about a civil union, refuses a Yes (R-VT6) once and stops the printing, and waits for the answer", () => {
    const single = golden("vt-single-wages-interest");
    expect(asked(single)).toContain("vtCivilUnion");
    expect(unhandled(single)).toEqual([]);
    expect(lineOf(single, "VT111.29")).toBe("101");
    const yes = golden("vt-single-wages-interest", { p1: { vtCivilUnion: true } });
    expect(unhandled(yes)).toEqual([CIVIL_UNION]);
    expect(blockers(yes).p1!.filter((text) => text === CIVIL_UNION)).toHaveLength(1);
    for (const line of ["VT111.8", "VT111.10", "VT111.25", "VT111.29", "VT111.32"]) expect(lineOf(yes, line), line).toBeNull();
    // Unanswered: the Vermont return isn't worked out from its tax on, nor printed.
    const open = unanswered(single, "p1", "vtCivilUnion");
    expect(missing(open)).toEqual(["vtCivilUnion"]);
    expect(lineOf(open, "VT111.8")).toBeNull();
    expect(rules.questions.get("vtCivilUnion")!.default).toBeUndefined();
    // The date it is answered for is the federal one, as 5812 applies it (IRC 7703(a)(1); tax check SUG-13375 §3).
    expect(rules.questions.get("vtCivilUnion")!.help).toMatch(/^Answer for December 31, 2026, or, if your partner died during 2026, for the day they died\. /);
    // Head of household and a qualifying surviving spouse are asked too; a married couple, jointly, separately or a head
    // of household living apart, is asked of neither spouse.
    for (const name of ["vt-hoh-two-children", "vt-qss"]) expect(asked(golden(name)), name).toContain("vtCivilUnion");
    for (const name of ["vt-joint-children", "vt-married-filing-separately", "vt-married-hoh"]) {
      for (const person of new Evaluation(rules, golden(name)).result().people) expect(person.questions, `${name} ${person.personId}`).not.toContain("vtCivilUnion");
    }
    expect(vermont.disclosures).not.toMatch(/civil union/i);
  });

  it("refuses what every state's return refuses, in Vermont's words", () => {
    const partYear = golden("vt-single-wages-interest", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual([
      "You didn't live in Vermont all of 2026: you file Form IN-111 with Schedule IN-113, Vermont Income Adjustment Calculations, which Taxi doesn't prepare",
    ]);
    const otherState = golden("vt-single-wages-interest");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Schedule IN-117");
    const apart = golden("vt-joint-children");
    apart.people = apart.people.map((person) => (person.id === "p2" ? { ...person, province: "NH" } : person));
    expect(unhandled(apart).join("\n")).toContain("One of you lived in another state on December 31: with a joint federal return, your Vermont return is then Form IN-111 with Schedule IN-113");
  });

  it("asks its questions only where they change the return", () => {
    // Tax-exempt interest asks the Vermont bonds' part; none, nothing.
    expect(asked(golden("vt-ss-single-partial"))).toContain("vtBondInterest");
    expect(asked(golden("vt-joint-children"))).not.toContain("vtBondInterest");
    // Medical expenses on a return that itemizes ask the retirement community's fees; none, nothing.
    expect(asked(golden("vt-medical-deduction"))).toContain("vtRetirementCommunityFees");
    expect(asked(golden("vt-joint-children"))).not.toContain("vtRetirementCommunityFees");
    // Nor where they can't change it: Schedule A line 4 no more than Form IN-111 line 6 leaves no medical deduction.
    const medical = (amount: string) => golden("vt-medical-deduction", { p1: { itemMedical: amount, itemRealEstateTax: "10000" } });
    expect([lineOf(medical("45250"), "SA.4"), lineOf(medical("45250"), "VT111.6"), lineOf(medical("45250"), "US.itemizes")]).toEqual(["26500", "26500", "1"]);
    for (const person of ["p1", "p2"]) expect(asked(medical("45250"), person)).not.toContain("vtRetirementCommunityFees");
    for (const person of ["p1", "p2"]) expect(asked(medical("45251"), person)).toContain("vtRetirementCommunityFees");
    // Self-employment earnings ask the part earned outside Vermont.
    expect(asked(golden("vt-freelancer-single"))).toContain("vtSelfEmploymentOutside");
    expect(asked(golden("vt-joint-children"))).not.toContain("vtSelfEmploymentOutside");
    // The estimated payments and the use tax: of the return's filer, not of the spouse on a joint return.
    expect(asked(golden("vt-joint-children"))).toEqual(expect.arrayContaining(["vtEstimatedPayments", "vtUseTax"]));
    expect(asked(golden("vt-joint-children"), "p2")).not.toContain("vtEstimatedPayments");
    expect(asked(golden("vt-joint-children"), "p2")).not.toContain("vtUseTax");
  });

  it("puts U.S. territory bonds beside Vermont's, not added, in the bond interest question (SUG-10842)", () => {
    const question = rules.questions.get("vtBondInterest")!;
    expect(question.ask).toBe("Of your tax-exempt interest, the part from Vermont or U.S. territory bonds");
    expect(question.help).toContain("Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands");
  });

  it("subtracts the U.S. obligations' income not in box 3 at most as the interest and dividends it is part of (Forms 1099-INT box 1 and 1099-DIV box 1a)", () => {
    const usObligations = (amount: string) => golden("vt-us-obligations", { p1: { vtUsObligationIncome: amount } });
    expect(lineOf(usObligations("75"), "VT112.8")).toBe("575");
    // Box 3's $500 and, at most, box 1's $120.
    expect(lineOf(usObligations("150000"), "VT112.8")).toBe("620");
    // With box 3's interest alone, there is no other interest or dividend it can be part of: not asked.
    const boxThreeOnly = golden("vt-us-obligations");
    boxThreeOnly.slips = boxThreeOnly.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "1": "0" } } : slip));
    expect(asked(boxThreeOnly)).not.toContain("vtUsObligationIncome");
    expect(lineOf(boxThreeOnly, "VT112.8")).toBe("500");
    expect(asked(golden("vt-us-obligations"))).toContain("vtUsObligationIncome");
    // A spouse's fund dividends (1099-DIV box 1a) on a joint return: at most them, on the person preparing's line 8.
    const joint = golden("vt-joint-children", { p2: { hasDividends: true, vtUsObligationIncome: "1000" } });
    joint.slips = [...joint.slips, { id: "p2-div-0", person: "p2", type: "DIV", issuer: "Fund Co", boxes: { "1A": "400", "1B": "0" } }];
    expect(asked(joint, "p2")).toContain("vtUsObligationIncome");
    expect(asked(joint, "p1")).not.toContain("vtUsObligationIncome");
    expect([lineOf(joint, "VT112.8"), lineOf(joint, "VT112.8", "p2")]).toEqual(["400", "0"]);
  });

  describe("the filing requirement (32 V.S.A. 5861(a))", () => {
    /** Two retirees of 70 and 68 filing jointly, with a pension and $10,000 of Treasury interest, which Vermont subtracts. */
    function retirees(pension: number, treasury = 10000): EngineInput {
      const input = golden("vt-retirees-joint", {
        p1: { hasSocialSecurity: false, hasIraDistribution: false, hasInterest: true, vtUsObligationIncome: "0" },
        p2: { hasSocialSecurity: false, hasIraDistribution: false },
      });
      const r = input.slips.find((slip) => slip.type === "R")!;
      input.slips = [
        { ...r, boxes: { ...r.boxes, "1": String(pension), "2A": String(pension), "4": "0", "14": "0" } },
        { id: "p1-int-0", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "3": String(treasury) } },
      ];
      return input;
    }

    it("asks for the return when the federal one may be required and line 3 is more than $100", () => {
      // A single retiree whose social security and Treasury interest Vermont subtracts: $30,100 and more of federal AGI,
      // $100 of it left on line 3.
      const single = (other: number) => {
        const input = golden("vt-ss-single-partial", { p1: { hasWages: false, vtBondInterest: "0", vtUsObligationIncome: "0" } });
        input.slips = [
          { id: "p1-int-0", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "1": String(other), "3": "30000" } },
          { id: "p1-ssa-0", person: "p1", type: "SSA", issuer: "Social Security Administration", boxes: { "5": "10000" } },
        ];
        return input;
      };
      for (const [other, required] of [[100, "0"], [101, "1"]] as const) {
        expect(lineOf(single(other), "VT111.3"), String(other)).toBe(String(other));
        expect(Number(lineOf(single(other), "VT111.1")), String(other)).toBeGreaterThanOrEqual(30000);
        expect(lineOf(single(other), "VT.federalRequired"), String(other)).toBe("1");
        expect(lineOf(single(other), "VT111.10"), String(other)).toBe("0");
        expect(lineOf(single(other), "VT.required"), String(other)).toBe(required);
      }
      // Where it is 0, Finish says so.
      expect(notesOf(rules, new Evaluation(rules, single(100)), "p1", "finish")).toContain(
        "Vermont's filing requirement doesn't ask you to file Form IN-111 for 2026: Taxi prepared it all the same. File it to get back Vermont tax withheld, or a refundable Vermont credit, on it",
      );
    });

    it("reads the federal requirement at Chart A's threshold: a couple 65 or older, $35,500", () => {
      // $35,499 of gross income is under it, $35,500 isn't; the Treasury interest leaves no Vermont tax either way.
      for (const [pension, federal] of [[25499, "0"], [25500, "1"]] as const) {
        const input = retirees(pension);
        expect(lineOf(input, "F1040.9"), String(pension)).toBe(String(pension + 10000));
        expect(lineOf(input, "VT.filingThreshold"), String(pension)).toBe("35500");
        expect(lineOf(input, "VT111.10"), String(pension)).toBe("0");
        expect(lineOf(input, "VT.federalRequired"), String(pension)).toBe(federal);
        expect(lineOf(input, "VT.required"), String(pension)).toBe(federal);
      }
    });

    it("asks for the return of someone with Vermont tax, whatever the federal requirement (the tax liability clause)", () => {
      // $35,000 of pension and no Treasury interest: under the federal threshold, but $5,900 of Vermont taxable income.
      const input = retirees(35000, 0);
      expect(lineOf(input, "VT.federalRequired")).toBe("0");
      expect(Number(lineOf(input, "VT111.10"))).toBeGreaterThan(0);
      expect(lineOf(input, "VT.required")).toBe("1");
    });
  });

  it("names its forms by the Vermont Department of Taxes while they aren't out, each where it applies, and draws none", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Vermont Department of Taxes");
    expect(agency(golden("vt-single-wages-interest"))).toEqual({ agency: "Vermont Department of Taxes", forms: ["Form IN-111, Vermont Income Tax Return"] });
    expect(agency(golden("vt-joint-children"))!.forms).toEqual([
      "Form IN-111, Vermont Income Tax Return",
      "Schedule IN-112, Vermont Tax Adjustments and Credits",
    ]);
    expect(agency(golden("vt-capital-gains-joint"))!.forms).toContain("Schedule IN-153, Vermont Capital Gains Exclusion Calculation");
    expect(agency(golden("vt-early-distribution"))!.forms).toContain("Schedule IN-119, Vermont Tax Adjustments and Nonrefundable Credits");
    expect(agency(golden("vt-freelancer-single"))!.forms).toContain("Form IN-116, Vermont Income Tax Payment Voucher");
    // The spouse of a joint return has none of their own; no Vermont form is drawn or listed yet.
    expect(agency(golden("vt-joint-children"), "p2")).toBeUndefined();
    expect([...rules.forms.values()].filter((form) => form.url.includes("tax.vermont.gov"))).toEqual([]);
  });

  it("says on Finish and the worksheet that Taxi lists its entries, once, with no caution, and what is left to do and where to mail it", () => {
    expect(vermont.finish.endsWith(listedOf("VT"))).toBe(true);
    expect(vermont.mail.endsWith(listedOf("VT"))).toBe(true);
    expect(vermont.mail.split(listedOf("VT"))).toHaveLength(2);
    for (const text of [vermont.finish, vermont.mail, vermont.disclosures ?? "", vermont.toDo.alone, vermont.toDo.joint]) {
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toMatch(/hasn't confirmed/);
    }
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(vermont, stateJoint(vermont, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("vt-single-wages-interest"))[0]).toBe(vermont.toDo.alone);
    expect(toDo(golden("vt-joint-children"))[0]).toBe(vermont.toDo.joint);
    expect(vermont.toDo.alone).toContain("school district code, healthcare coverage code");
    expect(vermont.mail).toContain("April 15, 2027");
    expect(vermont.mail).toContain("PO Box 1881, Montpelier, VT 05601-1881");
    expect(vermont.mail).toContain("PO Box 1779, Montpelier, VT 05601-1779, with Form IN-116");
    expect(vermont.mail).toContain("it gives you until October 15, 2027 to file, not to pay");
    expect(vermont.disclosures).toContain("line 31, Worksheet IN-152");
    expect(vermont.disclosures).toContain("Homestead Declaration (Form HS-122)");
    expect(vermont.disclosures).toContain("Renter Credit (Form RCC-146)");
  });
});
