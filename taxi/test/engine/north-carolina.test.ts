import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// North Carolina's 2026 Form D-400 (rules/us/2026/states/nc/, SUG-7136; figures SUG-7128): what it refuses, each refusal
// stopping the printing; its forms, named as not out yet by the North Carolina Department of Revenue in their web-fill
// versions; what Finish names that Taxi doesn't prepare (Form D-422) or doesn't have to file (the filing requirement);
// and which questions it asks of whom. The amounts are the golden cases' (test/golden/us-2026/nc-*.json); these start
// from them.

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

const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;
const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const asked = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.questions.filter((id) => /^nc[A-Z]/.test(id));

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
const NCDOR = "North Carolina Department of Revenue";
const D400 = "Form D-400, Individual Income Tax Return (web-fill version)";
const SCHEDULE_S = "Form D-400 Schedule S, N.C. Adjustments for Individuals (web-fill version)";
const SCHEDULE_A = "Form D-400 Schedule A, N.C. Itemized Deductions (web-fill version)";
const notOut = (input: EngineInput, personId = "p1") => formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === NCDOR)?.forms ?? [];

/** A single filer of a golden case made married filing separately, with the spouse's return not in this year. */
function separateAlone(name: string, answers: Record<string, string | boolean> = {}): EngineInput {
  const input = golden(name);
  input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
  input.answers.p1 = { ...input.answers.p1, spouseItemizes: false, spouseLivedInCommunityState: false, livedApartLastSixMonths: false, spouseNonresidentAlien: false, legalSeparationApart: false, ...answers };
  return input;
}

describe("North Carolina's 2026 Form D-400", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names its web-fill forms by the Department until they are out", () => {
    const evaluation = new Evaluation(rules, golden("nc-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["North Carolina", "40", "0"],
    ]);
    expect(blockers(golden("nc-single-wages-interest")).p1).toEqual([]);
    // Only the D-400 for a return with no additions, deductions or itemizing; Schedule S with an addition or a deduction,
    // Schedule A when it itemizes. Every one is the web-fill version ("Do not mix form types").
    expect(notOut(golden("nc-single-wages-interest"))).toEqual([D400]);
    expect(notOut(golden("nc-senior-blind"))).toEqual([D400, SCHEDULE_S]);
    expect(notOut(golden("nc-itemized-property-tax"))).toEqual([D400, SCHEDULE_A]);
    expect(notOut(golden("nc-joint-itemized-takes-standard"))).toEqual([D400]);
    // A Florida resident with the same W-2 gets no D-400, and isn't asked North Carolina's questions.
    const florida = golden("nc-single-wages-interest");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^nc[A-Z]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^nc[A-Z]/.test(id))).toEqual([]);
    expect(notOut(florida)).toEqual([]);
  });

  it("shows the joint D-400 on the person preparing's return, and asks the spouse only about their own amounts", () => {
    const input = golden("nc-joint-children-at-120000");
    const [self, spouse] = new Evaluation(rules, input).result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("D400.")).map((each) => each.id)).toEqual([
      "D400.6", "D400.8", "D400.9", "D400.10b", "D400.11", "D400.14", "D400.15", "D400.19", "D400.23", "D400.34", "D400.27",
    ]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("D400."))).toEqual([]);
    // The consumer use tax is the return's, asked of the person preparing; the estimated payments of each.
    expect(asked(input)).toEqual(expect.arrayContaining(["ncUseTax", "ncEstimatedPayments", "ncOtherAdditions", "ncOtherDeductions", "ncOtherCredits"]));
    expect(asked(input, "p2")).not.toContain("ncUseTax");
    expect(asked(input, "p2")).toEqual(expect.arrayContaining(["ncEstimatedPayments", "ncOtherAdditions"]));
    // Each spouse's North Carolina withholding on its own line.
    expect(["D400.20a", "D400.20b"].map((id) => line(input, id))).toEqual(["2900", "1000"]);
  });

  it("asks about Bailey and uniformed services benefits only with a pension, and North Carolina bonds only with tax-exempt interest", () => {
    expect(asked(golden("nc-single-wages-interest"))).not.toEqual(expect.arrayContaining(["ncBaileyRetirement"]));
    expect(asked(golden("nc-single-wages-interest"))).not.toContain("ncBondInterest");
    expect(asked(golden("nc-retirees-joint"))).toEqual(expect.arrayContaining(["ncBaileyRetirement", "ncUniformedRetirement"]));
    expect(asked(golden("nc-senior-blind"))).toContain("ncBondInterest");
    // The spouse with an IRA and no pension isn't asked about pensions.
    expect(asked(golden("nc-retirees-joint"), "p2")).not.toContain("ncBaileyRetirement");
    // Only what federal AGI holds is deducted: each asks for the taxable amount (box 2a), never box 1's gross, which is
    // more with after-tax contributions and which R-NC6 can't catch beside another taxable pension.
    for (const id of ["ncBaileyRetirement", "ncUniformedRetirement"]) expect(rules.questions.get(id)!.help).toContain("taxable amount (box 2a");
  });

  it("gives no standard deduction to a spouse filing separately whose spouse, not in this year, itemizes, federally or in North Carolina", () => {
    // Taxi's 2026 SALT limit and Schedule A: $4,000 of mortgage interest and $14,000 of real estate taxes.
    const federal = separateAlone("nc-single-wages-interest", { spouseItemizes: true });
    expect(line(federal, "NC.standard")).toBe("0");
    expect(asked(federal)).not.toContain("ncSpouseItemizes");
    const northCarolina = separateAlone("nc-single-wages-interest", { ncSpouseItemizes: true });
    expect(asked(northCarolina)).toContain("ncSpouseItemizes");
    expect(["NC.standard", "D400.11", "D400.14"].map((id) => line(northCarolina, id))).toEqual(["0", "0", "40120"]);
    const neither = separateAlone("nc-single-wages-interest", { ncSpouseItemizes: false });
    expect(["NC.standard", "D400.11"].map((id) => line(neither, id))).toEqual(["12750", "12750"]);
  });

  it("asks a spouse filing separately whose spouse in this year lives in another state whether the spouse itemizes on a North Carolina return", () => {
    // The spouse lives in Virginia: no North Carolina return of theirs here, but they may file a nonresident one.
    const elsewhere = (answer: boolean) => {
      const input = changed("nc-married-filing-separately", { answers: { p1: { ncSpouseItemizes: answer } } });
      input.people[1]!.province = "VA";
      return input;
    };
    expect(line(elsewhere(false), "NC.couple")).toBe("0");
    expect(asked(elsewhere(false))).toContain("ncSpouseItemizes");
    expect(["NC.standard", "D400.11"].map((id) => line(elsewhere(false), id))).toEqual(["12750", "12750"]);
    expect(["NC.standard", "D400.11"].map((id) => line(elsewhere(true), id))).toEqual(["0", "0"]);
    // Both North Carolina returns here: their own choice, never asked.
    expect(asked(golden("nc-married-filing-separately"))).not.toContain("ncSpouseItemizes");
  });

  it("names Form D-422 when the tax less withholding is $1,000 or more", () => {
    const D422 = "Form D-422, Underpayment of Estimated Tax by Individuals";
    // $5,077 of tax less $3,000 withheld (the $2,000 of estimated payments don't count).
    expect(toAdd(golden("nc-married-filing-separately"))).toContain(D422);
    expect(toAdd(golden("nc-married-filing-separately"), "p2")).not.toContain(D422);
    expect(toAdd(golden("nc-single-wages-interest"))).not.toContain(D422);
  });

  it("says the D-400 isn't required at or under the standard deduction, with no business, no sales and no capital loss carried over", () => {
    const NOT_REQUIRED = "North Carolina's filing requirement doesn't ask you to file Form D-400 for 2026: Taxi prepared it all the same. File it to get back North Carolina tax withheld, or a refundable North Carolina credit, on it";
    const notes = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish");
    // $14,000 of wages is over the $12,750 standard deduction a dependant gets in full.
    expect(notes(golden("nc-dependent-full-standard"))).not.toContain(NOT_REQUIRED);
    const w2 = golden("nc-dependent-full-standard").slips[0]!;
    const low = changed("nc-dependent-full-standard", { slips: [{ ...w2, boxes: { ...w2.boxes, "1": "12000", "3": "12000", "5": "12000", "16": "12000" } }] });
    expect(line(low, "NC.required")).toBe("0");
    expect(notes(low)).toContain(NOT_REQUIRED);
    // A business with less income than that, whatever its profit, is taken as required: gross income counts its receipts.
    const nec = golden("nc-freelancer-single").slips;
    const business = changed("nc-freelancer-single", { slips: [{ ...nec[0]!, boxes: { "1A": "9000", "4": "0", "5": "100", "6": "NC", "7": "9000" } }], answers: { p1: { ncEstimatedPayments: "0" } } });
    expect(Number(line(business, "F1040.9"))).toBeLessThan(12750);
    expect(line(business, "NC.required")).toBe("1");
    // So is a capital loss carried over, with no 1099-B: gross income counts the gains before it ($2,000 of dividends and
    // $15,000 of capital gain distributions), total income after it ($17,000 less a $10,000 carryover).
    const carried = changed("nc-single-wages-interest", {
      answers: { p1: { hasWages: false, hasInterest: false, hasDividends: true, hasLossCarryover: true, shortLossCarryover: "0", longLossCarryover: "10000" } },
      slips: [{ id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Fund Co", boxes: { "1A": "2000", "2A": "15000" } }],
    });
    expect(line(carried, "F1040.9")).toBe("7000");
    expect(line(carried, "NC.required")).toBe("1");
  });

  it("says a D-400 its filing requirement doesn't ask for is filed, and its tax paid, when it shows tax due; and only to get money back when it doesn't", () => {
    // The tax check's case (SUG-11041 point 3): $12,000 of wages and $8,000 of exempt-interest dividends from another
    // state's bonds (Form 1099-DIV, box 12). Gross income is the $12,000 of wages, not over $12,750, so the return isn't
    // required; but North Carolina taxes the dividends (Schedule S, line 1): $7,250 at 3.99% is $289, owed all the same
    // (G.S. 105-153.7(a)).
    const notes = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "finish");
    const worksheet = (input: EngineInput) => notesOf(rules, new Evaluation(rules, input), "p1", "worksheet");
    const w2 = golden("nc-dependent-full-standard").slips[0]!;
    const withheld = (amount: string) =>
      changed("nc-dependent-full-standard", {
        answers: { p1: { hasDividends: true, ncBondInterest: "0" } },
        slips: [
          { ...w2, boxes: { ...w2.boxes, "1": "12000", "3": "12000", "5": "12000", "16": "12000", "17": amount } },
          { id: "p1-div-0", person: "p1", type: "DIV", issuer: "Example Municipal Bond Fund", boxes: { "1A": "0", "12": "8000" } },
        ],
      });
    const owing = withheld("0");
    expect(["NC.required", "NCS.1", "D400.15", "D400.27", "D400.34"].map((id) => line(owing, id))).toEqual(["0", "8000", "289", "289", "0"]);
    const OWED =
      "North Carolina's filing requirement doesn't ask you to file Form D-400 for 2026, but your return shows $289.00 of North Carolina tax due (line 27), which you owe all the same: file Form D-400 and pay it by its due date, as filing alone doesn't pay it";
    const REFUND = "North Carolina's filing requirement doesn't ask you to file Form D-400 for 2026: Taxi prepared it all the same. File it to get back North Carolina tax withheld, or a refundable North Carolina credit, on it";
    expect(notes(owing)).toContain(OWED);
    expect(worksheet(owing)).toContain(OWED);
    expect(notes(owing).join(" ")).not.toContain("File it to get back");
    // $400 withheld: a $111 refund; $289 withheld: nothing to pay or get back. Both keep the words of a refund.
    const refund = withheld("400");
    expect(["NC.required", "D400.27", "D400.34"].map((id) => line(refund, id))).toEqual(["0", "0", "111"]);
    expect(notes(refund)).toContain(REFUND);
    expect(notes(refund).join(" ")).not.toContain("tax due");
    const even = withheld("289");
    expect(["NC.required", "D400.27", "D400.34"].map((id) => line(even, id))).toEqual(["0", "0", "0"]);
    expect(notes(even)).toContain(REFUND);
    expect(notes(even).join(" ")).not.toContain("tax due");
  });
});

describe("what North Carolina's 2026 return refuses", () => {
  // Each refusal says why, and keeps the return from printing: the D-400's tax isn't worked out.
  const refusals: [string, EngineInput, string, string[]][] = [
    [
      "another addition (R-NC1), the spouse's on a joint return",
      changed("nc-joint-children-at-120000", { answers: { p2: { ncOtherAdditions: true } } }),
      "Other North Carolina additions (Form D-400 Schedule S, Part A), such as a withdrawal of 529 plan contributions deducted before 2014, a gain put off in an Opportunity Fund, or an added-back federal deduction, aren't worked out by Taxi",
      ["p1"],
    ],
    [
      "another deduction (R-NC2)",
      changed("nc-single-wages-interest", { answers: { p1: { ncOtherDeductions: true } } }),
      "Other North Carolina deductions (Form D-400 Schedule S, Part B), such as mutual fund dividends from U.S. government obligations, railroad retirement benefits, or income an enrolled tribal member earns on a reservation, aren't worked out by Taxi",
      ["p1"],
    ],
    [
      "a North Carolina credit (R-NC3)",
      changed("nc-single-wages-interest", { answers: { p1: { ncOtherCredits: true } } }),
      "North Carolina tax credits (Form D-400TC), such as historic rehabilitation credits, credits carried over, or business credits on Form NC-478, aren't worked out by Taxi",
      ["p1"],
    ],
    [
      "the $20,000 limit with the spouse's return not here (R-NC4)",
      separateAlone("nc-itemized-property-tax"),
      "Filing separately, you and your spouse share one $20,000 limit on mortgage interest and real estate taxes (Form D-400 Schedule A, line 4); with your spouse's return not prepared here, Taxi can't divide it",
      ["p1"],
    ],
    [
      "the $20,000 limit paid from a joint account (R-NC5), on both returns",
      changed("nc-separate-shared-limit", { answers: { p1: { ncJointAccountHome: true } } }),
      "Filing separately, mortgage interest and real estate taxes paid from a joint account are divided by each spouse's income (Form D-400 Schedule A, line 4), which Taxi doesn't work out",
      ["p1", "p2"],
    ],
    [
      "Bailey and uniformed services benefits over the pensions (R-NC6)",
      changed("nc-retirees-joint", { answers: { p1: { ncBaileyRetirement: "20000" } } }),
      "Bailey or uniformed services retirement benefits are deducted only as they're included in your pensions on Forms 1099-R (Schedule S, lines 20 and 21): check the amounts. Benefits shown on a W-2 aren't worked out by Taxi",
      ["p1"],
    ],
    [
      "North Carolina bond interest over the tax-exempt interest (R-NC6)",
      changed("nc-senior-blind", { answers: { p1: { ncBondInterest: "400" } } }),
      "Your North Carolina and territory bond interest can't be more than your tax-exempt interest on Forms 1099-INT and 1099-DIV",
      ["p1"],
    ],
    [
      "a part-year resident (every state's refusal, in North Carolina's words)",
      changed("nc-single-wages-interest", { answers: { p1: { livedInStateAllYear: false } } }),
      "You didn't live in North Carolina all of 2026: you file Form D-400 with Schedule PN (and PN-1), which Taxi doesn't prepare",
      ["p1"],
    ],
    [
      "wages another state taxes (every state's refusal, naming Form D-400TC)",
      changed("nc-single-wages-interest", { add: [{ id: "p1-w2-va", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "5000", "3": "5000", "5": "5000", "15": "VA", "16": "5000", "17": "200" } }] }),
      "A form shows wages, or state tax withheld, for a state other than North Carolina, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Form D-400TC, Part 1) on your North Carolina return",
      ["p1"],
    ],
  ];

  it.each(refusals)("refuses %s, and doesn't print it", (_, input, reason, people) => {
    const stopped = blockers(input);
    for (const personId of people) {
      expect(unhandled(input, personId), personId).toContain(reason);
      expect(line(input, "D400.15", personId), personId).toBeNull();
      expect(stopped[personId]!.length, personId).toBeGreaterThan(0);
    }
  });

  it("asks about a joint account only when separate returns' mortgage interest and real estate taxes are over $20,000 together", () => {
    expect(asked(golden("nc-separate-shared-limit"))).toContain("ncJointAccountHome");
    expect(asked(golden("nc-separate-shared-limit"), "p2")).not.toContain("ncJointAccountHome");
    expect(asked(golden("nc-married-filing-separately"))).not.toContain("ncJointAccountHome");
    // With the spouse's return not here, a return on the standard deduction isn't refused for the limit.
    expect(unhandled(separateAlone("nc-single-wages-interest"))).toEqual([]);
  });
});

/**
 * nc-separate-shared-limit made a married head of household (p1, unmarried under IRC 7703(b): lived apart from the spouse
 * the last 6 months with their child of 4, and paid over half the cost of the home) and a spouse filing separately (p2),
 * both North Carolina returns here: H's federal AGI $140,000 and M's $52,000, each with the mortgage interest (Form
 * 1098) and real estate taxes given, and no medical expenses (tax check SUG-11041's probes).
 */
function headAndSeparate(head: { mortgage: number; realEstate: number }, separate: { mortgage: number; realEstate: number }): EngineInput {
  const input = golden("nc-separate-shared-limit");
  input.family = {
    ...input.family,
    dependants: [{ id: "d1", name: "Kit Ortiz", birthDate: "2022-06-06", answers: { releasedToOther: false, relationship: "child", monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true } }],
  };
  input.answers.p1 = { ...input.answers.p1, livedApartLastSixMonths: true, paidHalfOfHome: true, itemRealEstateTax: String(head.realEstate) };
  input.answers.p2 = { ...input.answers.p2, itemMedical: "0", itemRealEstateTax: String(separate.realEstate) };
  input.slips = input.slips.filter((slip) => slip.type !== "F1098");
  if (head.mortgage > 0) input.slips.push({ id: "p1-m1098-0", person: "p1", type: "F1098", issuer: "Pine Lender", boxes: { "1": String(head.mortgage), "2": "240000" } });
  if (separate.mortgage > 0) input.slips.push({ id: "p2-m1098-0", person: "p2", type: "F1098", issuer: "Oak Lender", boxes: { "1": String(separate.mortgage), "2": "150000" } });
  return input;
}

describe("a married head of household and a spouse filing separately, both North Carolina returns here", () => {
  const PAIR_LIMIT =
    "Married and not filing jointly, with one or both of you filing as head of household: whether you and your spouse share one $20,000 limit on the mortgage interest and real estate taxes you both paid (Form D-400 Schedule A, line 4), or each have your own, isn't settled, so Taxi doesn't work it out";

  it("gives the spouse filing separately the larger deduction when the head of household itemizes nowhere, with their own $20,000", () => {
    // Probe C: H's $5,000 of mortgage interest is under H's $19,125; M's $15,000 is over $12,750. They paid $20,000 together.
    const input = headAndSeparate({ mortgage: 5000, realEstate: 0 }, { mortgage: 11000, realEstate: 4000 });
    expect(["US.hoh", "D400.11", "D400.14", "D400.15"].map((id) => line(input, id, "p1"))).toEqual(["1", "19125", "120875", "4823"]);
    expect(["US.separate", "NC.couple", "NC.standard", "NCA.4", "D400.11", "D400.14", "D400.15"].map((id) => line(input, id, "p2"))).toEqual(["1", "0", "12750", "20000", "15000", "37000", "1476"]);
    expect(unhandled(input, "p1")).toEqual([]);
    expect(unhandled(input, "p2")).toEqual([]);
    expect(asked(input, "p2")).not.toContain("ncSpouseItemizes");
    expect(asked(input, "p2")).not.toContain("ncJointAccountHome");
  });

  it("gives the spouse filing separately no standard deduction once the head of household itemizes, and the head of household theirs whatever the spouse does", () => {
    // Probe D: H itemizes federally ($25,300 over $24,150) and on the D-400 ($20,000 over $19,125); M paid nothing.
    const input = headAndSeparate({ mortgage: 16000, realEstate: 5000 }, { mortgage: 0, realEstate: 0 });
    expect(["NC.itemizes", "D400.11", "D400.14", "D400.15"].map((id) => line(input, id, "p1"))).toEqual(["1", "20000", "120000", "4788"]);
    expect(["NC.standard", "NC.itemizes", "D400.11", "D400.14", "D400.15"].map((id) => line(input, id, "p2"))).toEqual(["0", "1", "0", "52000", "2075"]);
    expect(unhandled(input, "p1")).toEqual([]);
    expect(unhandled(input, "p2")).toEqual([]);
    // H on the standard deduction everywhere, M itemizing: H's $19,125 stays.
    const spouseItemizes = headAndSeparate({ mortgage: 0, realEstate: 0 }, { mortgage: 11000, realEstate: 4000 });
    expect(["NC.standard", "D400.11"].map((id) => line(spouseItemizes, id, "p1"))).toEqual(["19125", "19125"]);
  });

  it.each([
    // $12,000 of mortgage interest and $5,000 of real estate taxes are under H's $19,125; with $5,000 more of state income
    // tax, the federal Schedule A is over $24,150.
    ["federally only", { mortgage: 12000, realEstate: 5000 }, { itemStateTax: "5000", withheld: "4300" }, ["1", "0"]],
    // $20,000 on the D-400 is over $19,125; with no state income tax withheld, the federal Schedule A is under $24,150.
    ["on the D-400 only", { mortgage: 15000, realEstate: 5000 }, { itemStateTax: "0", withheld: "0" }, ["0", "1"]],
  ])("gives the spouse filing separately no standard deduction when the head of household itemizes %s", (_, head, change, itemizes) => {
    const input = headAndSeparate(head, { mortgage: 0, realEstate: 0 });
    input.answers.p1 = { ...input.answers.p1, itemStateTax: change.itemStateTax };
    input.slips = input.slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, "17": change.withheld } } : slip));
    expect(["US.itemizes", "NC.itemizes"].map((id) => line(input, id, "p1"))).toEqual(itemizes);
    expect(["NC.standard", "D400.11", "D400.15"].map((id) => line(input, id, "p2"))).toEqual(["0", "0", "2075"]);
  });

  it("doesn't take the spouse filing separately's own federal choice for the head of household's", () => {
    // M's federal return itemizes, H itemizes nowhere: M keeps $12,750, with H's North Carolina return here or, in
    // Florida, with M answering that H doesn't itemize on a North Carolina return. M's federal choice is M's own (the
    // couple's itemizeTogether is H's, SUG-10891): $17,000 of state income tax, over M's $16,100, which North Carolina's
    // itemized deductions leave out.
    for (const province of ["NC", "FL"]) {
      const input = headAndSeparate({ mortgage: 0, realEstate: 0 }, { mortgage: 0, realEstate: 0 });
      input.people[0] = { ...input.people[0]!, province };
      input.answers.p2 = { ...input.answers.p2, itemStateTax: "17000", ncSpouseItemizes: false };
      expect(["US.itemizes", "NC.spouseHead", "NC.standard", "D400.11"].map((id) => line(input, id, "p2")), province).toEqual(["1", "1", "12750", "12750"]);
    }
  });

  it("follows the head of household's choice when their return isn't a North Carolina one here, asking about their D-400", () => {
    // H lives in Florida: no North Carolina return of theirs here. Probe D's figures: H itemizes federally.
    const elsewhere = (head: { mortgage: number; realEstate: number }, ncSpouseItemizes: boolean) => {
      const input = headAndSeparate(head, { mortgage: 0, realEstate: 0 });
      input.people[0] = { ...input.people[0]!, province: "FL" };
      input.answers.p2 = { ...input.answers.p2, ncSpouseItemizes };
      return input;
    };
    const federal = elsewhere({ mortgage: 16000, realEstate: 5000 }, false);
    expect(["NC.spouseHead", "NC.headPair", "NC.standard", "D400.11", "D400.15"].map((id) => line(federal, id, "p2"))).toEqual(["1", "0", "0", "0", "2075"]);
    expect(asked(federal, "p2")).not.toContain("ncSpouseItemizes");
    // H itemizes nowhere: M is asked about H's North Carolina return, a nonresident's say.
    const neither = elsewhere({ mortgage: 0, realEstate: 0 }, false);
    expect(asked(neither, "p2")).toContain("ncSpouseItemizes");
    expect(["NC.standard", "D400.11", "D400.15"].map((id) => line(neither, id, "p2"))).toEqual(["12750", "12750", "1566"]);
    expect(["NC.standard", "D400.11"].map((id) => line(elsewhere({ mortgage: 0, realEstate: 0 }, true), id, "p2"))).toEqual(["0", "0"]);
  });

  it.each([
    ["both, as the head of household itemizes", { mortgage: 20000, realEstate: 5000 }, { mortgage: 10000, realEstate: 4000 }, ["p1", "p2"]],
    ["the spouse filing separately's alone, as only they itemize", { mortgage: 6000, realEstate: 0 }, { mortgage: 12000, realEstate: 4000 }, ["p2"]],
  ])("refuses the returns that itemize when both paid and together paid over the limit: %s", (_, head, separate, refused) => {
    const input = headAndSeparate(head, separate);
    for (const personId of ["p1", "p2"]) {
      expect(line(input, "NC.itemizes", personId), personId).toBe(refused.includes(personId) ? "1" : "0");
      if (refused.includes(personId)) {
        expect(unhandled(input, personId), personId).toContain(PAIR_LIMIT);
        expect(line(input, "D400.15", personId), personId).toBeNull();
      } else expect(unhandled(input, personId), personId).toEqual([]);
    }
  });

  it("measures what the two paid before the federal limit, not Schedule A line 3", () => {
    // H paid $12,000 of mortgage interest; M $9,000 of real estate taxes, cut to $5,000 by the federal limit at $382,000
    // of modified AGI, and $40,000 of medical expenses ($11,350 over 7.5% of AGI), so M itemizes. Lines 3 add up to
    // $17,000, but the two paid $21,000.
    const input = headAndSeparate({ mortgage: 12000, realEstate: 0 }, { mortgage: 0, realEstate: 9000 });
    input.answers.p2 = { ...input.answers.p2, itemMedical: "40000" };
    input.slips = input.slips.map((slip) => (slip.id === "p2-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": "380000", "16": "380000", "17": "0" } } : slip));
    expect(["NCA.3", "NC.paid", "NC.itemizes"].map((id) => line(input, id, "p2"))).toEqual(["5000", "9000", "1"]);
    expect(unhandled(input, "p2")).toContain(PAIR_LIMIT);
  });

  it("refuses the same when both file as head of household, each with a child", () => {
    // Each spouse lived apart with a child of their own and paid over half the cost of their home. Either reading of the
    // limit may apply to them too (SUG-11075).
    const bothHeads = (head: { mortgage: number; realEstate: number }, other: { mortgage: number; realEstate: number }) => {
      const input = headAndSeparate(head, other);
      input.family.dependants = [
        { ...input.family.dependants[0]!, claimedBy: "p1" },
        { ...input.family.dependants[0]!, id: "d2", name: "Lou Ortiz", birthDate: "2020-03-03", claimedBy: "p2" },
      ];
      input.answers.p2 = { ...input.answers.p2, livedApartLastSixMonths: true, paidHalfOfHome: true };
      return input;
    };
    // $21,000 and $14,000 paid: the one that itemizes is refused.
    const over = bothHeads({ mortgage: 16000, realEstate: 5000 }, { mortgage: 10000, realEstate: 4000 });
    for (const personId of ["p1", "p2"]) {
      expect(["US.hoh", "NC.headPair", "NC.itemizes"].map((id) => line(over, id, personId)), personId).toEqual(["1", "1", personId === "p1" ? "1" : "0"]);
    }
    expect(unhandled(over, "p1")).toContain(PAIR_LIMIT);
    expect(unhandled(over, "p2")).toEqual([]);
    // p1 itemizes, and each has their own $20,000, when only p1 paid ($21,000 and $0) or the two paid $20,000 or less
    // together ($19,500 and $400).
    for (const [head, other] of [[{ mortgage: 16000, realEstate: 5000 }, { mortgage: 0, realEstate: 0 }], [{ mortgage: 19500, realEstate: 0 }, { mortgage: 400, realEstate: 0 }]] as const) {
      const input = bothHeads(head, other);
      expect(line(input, "NC.itemizes", "p1")).toBe("1");
      for (const personId of ["p1", "p2"]) {
        expect(["US.hoh", "NCA.4"].map((id) => line(input, id, personId)), personId).toEqual(["1", "20000"]);
        expect(unhandled(input, personId), personId).toEqual([]);
      }
    }
  });
});

describe("the $20,000 limit spouses filing separately share", () => {
  it("is prorated by what each paid, not by Schedule A line 3, when the federal limit cuts the real estate taxes", () => {
    // p1 paid $12,000 of mortgage interest; p2 $9,000 of real estate taxes, cut to $5,000 by the federal limit of a
    // separate return at $382,000 of modified AGI. Line 3 together is $17,000, but the two paid $21,000: 12/21 and 9/21 of
    // $20,000.
    const input = golden("nc-separate-shared-limit");
    input.answers.p1 = { ...input.answers.p1, itemRealEstateTax: "0" };
    input.answers.p2 = { ...input.answers.p2, itemMedical: "0", itemRealEstateTax: "9000" };
    input.slips = input.slips
      .filter((slip) => slip.id !== "p2-m1098-0")
      .map((slip) => (slip.id === "p1-m1098-0" ? { ...slip, boxes: { ...slip.boxes, "1": "12000" } } : slip.id === "p2-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": "380000", "16": "380000", "17": "0" } } : slip));
    expect(["NCA.2", "NCA.3"].map((id) => line(input, id, "p2"))).toEqual(["5000", "5000"]);
    expect(["NCA.3", "NCA.4", "NCA.5"].map((id) => line(input, id, "p1"))).toEqual(["12000", "11429", "11429"]);
    expect(["NCA.4", "NCA.5"].map((id) => line(input, id, "p2"))).toEqual(["8571", "5000"]);
    // So is the question about a joint account (R-NC5), asked of the person preparing, and a Yes refuses both returns.
    expect(asked(input)).toContain("ncJointAccountHome");
    const joint = { ...input, answers: { ...input.answers, p1: { ...input.answers.p1, ncJointAccountHome: true } } };
    for (const personId of ["p1", "p2"]) expect(line(joint, "D400.15", personId), personId).toBeNull();
  });
});
