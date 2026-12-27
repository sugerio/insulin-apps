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
