import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";
import { listedOf } from "../support/state-list.ts";

// Rhode Island's 2026 resident return (rules/us/2026/states/ri/, SUG-12291, from SUG-11024's figures): what its golden
// cases don't show. Each rule below fails without its line: the filing requirement at its edges, the phase-out's six
// edges, the tax table and the worksheet at $99,999 and $100,000, the pension test at the AGI limit (Q1) and the social
// security one below it, full retirement age on January 1 and 2, 1960, each gate of the spouse's exemption on a return that
// isn't joint (Q2), a dependant whose ITIN is applied for (Q4), one spouse of two at full retirement age; each of Rhode
// Island's refusals (R-RI1 to R-RI5) and the shared machinery's three stop the printing, once for the return; its forms
// are named by the Rhode Island Division of Taxation while they aren't out, and none is drawn; its questions are asked
// only where they change the return; and its notes are said where they apply.

const rules = rulesFor("us", 2026)!;
const rhodeIsland = rules.states.find((state) => state.code === "RI")!;
type Answers = Record<string, string | boolean>;
type Boxes = Record<string, string>;

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case with the boxes of its slips of one type changed. */
function withBoxes(input: EngineInput, type: string, boxes: Boxes): EngineInput {
  return { ...input, slips: input.slips.map((slip) => (slip.type === type ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip)) };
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

/** What the worksheet says under Rhode Island's name, after its to-do: its notes on this return. */
function notes(input: EngineInput): string {
  const evaluation = new Evaluation(rules, input);
  const line = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(rhodeIsland, stateJoint(rhodeIsland, input.family.filingStatus === "joint", line), line).slice(1).join("\n");
}

/** ri-eic-over-tax (single, under 65, $15,000 of wages) with other wages, or other states' bond interest added. */
function wages(amount: string): EngineInput {
  return withBoxes(golden("ri-eic-over-tax"), "W2", { "1": amount, "3": amount, "5": amount, "16": amount });
}
function bondInterest(amount: string): EngineInput {
  const input = golden("ri-eic-over-tax", { p1: { hasInterest: true, riOtherStateInterest: amount } });
  return { ...input, slips: [...input.slips, { id: "p1-int-ri", person: "p1", type: "INT", issuer: "Example Muni Fund", boxes: { "1": "0", "8": amount } }] };
}

describe("Rhode Island's 2026 return (Form RI-1040)", () => {
  it("is prepared beside the federal return for a Rhode Island resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("ri-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Rhode Island", "796", "0"],
    ]);
    expect(evaluation.line("p1", "RIR.net").value?.toString()).toBe("796");
    // Living in Connecticut: no Rhode Island return, and no Rhode Island question asked.
    const elsewhere = golden("ri-single");
    elsewhere.people = elsewhere.people.map((each) => ({ ...each, province: "CT" }));
    const there = new Evaluation(rules, elsewhere).result().people[0]!;
    expect(balancesOf(rules, there.lines).map((balance) => balance.name)).not.toContain("Rhode Island");
    expect(there.questions.filter((id) => id.startsWith("ri"))).toEqual([]);
  });

  it("puts a joint RI-1040 on the return of the person preparing, with both spouses' amounts", () => {
    const evaluation = new Evaluation(rules, golden("ri-joint-children"));
    expect(evaluation.line("p1", "RIR.status").value?.toString()).toBe("2");
    expect(evaluation.line("p1", "RI1040.14a").value?.toString()).toBe("5400");
    expect(evaluation.line("p2", "RIR.return").value?.toString()).toBe("0");
    for (const id of ["RI1040.1", "RI1040.6", "RI1040.14a", "RI1040.17"]) expect(evaluation.line("p2", id).value?.toString(), id).toBe("0");
    expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Rhode Island");
    // Separate federal returns make separate RI-1040s, each on its own return.
    const separate = new Evaluation(rules, golden("ri-separate"));
    expect(["p1", "p2"].map((id) => separate.line(id, "RIR.return").value?.toString())).toEqual(["1", "1"]);
    expect(["p1", "p2"].map((id) => separate.line(id, "RIR.status").value?.toString())).toEqual(["3", "3"]);
  });

  it("takes the tax from the table at each $50 row's midpoint below $100,000, and from the worksheet from $100,000", () => {
    // $99,999 is in the last row, $99,950 to $100,000: 4.75% of $99,975 less $820.50 = $3,928.31, so $3,928; the worksheet
    // on $99,999 would give $3,929.45. $100,000 takes the worksheet, to the cent: $3,929.50 (Figures §5).
    expect(lineOf(golden("ri-tax-table-top"), "RI1040.7")).toBe("99999");
    expect(lineOf(golden("ri-tax-table-top"), "RI1040.8")).toBe("3928");
    expect(lineOf(golden("ri-tax-worksheet-100000"), "RI1040.7")).toBe("100000");
    expect(lineOf(golden("ri-tax-worksheet-100000"), "RI1040.8")).toBe("3929.5");
    // The first row, $0 to $50, is $0; $50 is in the row $50 to $100: 3.75% of $75 = $2.81, so $3. ri-eic-over-tax's
    // taxable income is its wages less $16,450.
    expect(lineOf(wages("16499"), "RI1040.7")).toBe("49");
    expect(lineOf(wages("16499"), "RI1040.8")).toBe("0");
    expect(lineOf(wages("16500"), "RI1040.7")).toBe("50");
    expect(lineOf(wages("16500"), "RI1040.8")).toBe("3");
  });

  it("reduces the standard deduction and the exemptions 20% for each $7,450 or part of it over $261,000, and leaves none over $290,800", () => {
    const edges: [string, string, string, string][] = [
      ["ri-phase-out-at-start", "1", "22400", "10500"],
      ["ri-phase-out-first-dollar", "0.8", "17920", "8400"],
      ["ri-phase-out-one-step", "0.8", "8960", "4200"],
      ["ri-phase-out-two-steps", "0.6", "6720", "3150"],
      ["ri-phase-out-end", "0.2", "3360", "2100"],
      ["ri-phase-out-over", "0", "0", "0"],
    ];
    for (const [name, share, standard, exemptions] of edges) {
      expect(lineOf(golden(name), "RI.phaseOut"), name).toBe(share);
      expect(lineOf(golden(name), "RI1040.4"), name).toBe(standard);
      expect(lineOf(golden(name), "RI1040.6"), name).toBe(exemptions);
    }
    expect(lineOf(golden("ri-phase-out-one-step"), "RI1040.3")).toBe("268450");
    expect(lineOf(golden("ri-phase-out-two-steps"), "RI1040.3")).toBe("268451");
  });

  // Taxi Lead's answer to Q1: the pension modification at the AGI limit follows the instructions' "less than or equal
  // to" (line 1r); the social security worksheet keeps its "less than" (line 1q).
  it("subtracts the pensions at federal AGI equal to the limit, but social security only below it (Q1)", () => {
    const atLimit = golden("ri-retiree-at-limit");
    expect(lineOf(atLimit, "RI1040.1")).toBe("110500");
    expect(lineOf(atLimit, "RISM.1r")).toBe("50000");
    expect(lineOf(atLimit, "RISS.12")).toBe("0");
    expect(lineOf(atLimit, "RISM.1q")).toBe("0");
    // A dollar more of pension: over the limit, no pension subtracted.
    const over = withBoxes(atLimit, "R", { "1": "87001", "2A": "87001", "16": "87001" });
    expect(Number(lineOf(over, "RI1040.1"))).toBeGreaterThan(110500);
    expect(lineOf(over, "RISM.1r")).toBe("0");
    // A dollar less: under the limit, and the taxable social security comes off in full (a single filer, eligible).
    const under = withBoxes(atLimit, "R", { "1": "86999", "2A": "86999", "16": "86999" });
    expect(Number(lineOf(under, "RI1040.1"))).toBeLessThan(110500);
    expect(lineOf(under, "RISS.12")).toBe("1");
    expect(lineOf(under, "RISM.1q")).toBe(lineOf(under, "F1040.6b"));
    expect(lineOf(under, "RISM.1r")).toBe("50000");
  });

  it("takes full retirement age as born on or before January 1, 1960, and not January 2", () => {
    expect(lineOf(golden("ri-born-january-1-1960"), "RI.ownFullAge")).toBe("1");
    expect(lineOf(golden("ri-born-january-1-1960"), "RISM.1q")).toBe("17000");
    expect(lineOf(golden("ri-born-january-1-1960"), "RISM.1r")).toBe("40000");
    expect(lineOf(golden("ri-born-january-2-1960"), "RI.ownFullAge")).toBe("0");
    expect(lineOf(golden("ri-born-january-2-1960"), "RISM.1r")).toBe("0");
    expect(lineOf(golden("ri-born-january-2-1960"), "RISM.1q")).toBe("0");
  });

  it("splits a joint return's social security by the eligible spouse's share of the benefits, and their pension only", () => {
    // $24,000 of $36,000: 0.6667 of $26,400 = $17,600.88; the spouse born March 3, 1961 has neither modification.
    const one = golden("ri-retirees-joint-one-eligible");
    expect(lineOf(one, "RISS.12")).toBe("0.6667");
    expect(lineOf(one, "RISM.1q")).toBe("17600.88");
    expect(lineOf(one, "RIPEN.3a")).toBe("30000");
    expect(lineOf(one, "RIPEN.3b")).toBe("0");
    // Both eligible: all of it.
    expect(lineOf(golden("ri-retirees-joint"), "RISS.12")).toBe("1");
    // $50,000 of each person's pension at most, and the military pension apart.
    expect(lineOf(golden("ri-retiree-pension-over-50000"), "RISM.1r")).toBe("50000");
    expect(lineOf(golden("ri-military-pension"), "RISM.1u")).toBe("24000");
  });

  // [PUB26] pp. 6, 7 and 10: "All taxable distributions properly included on line 5b ... qualify", and a taxable code G
  // amount (a rollover into a Roth IRA or a designated Roth account) is on line 5b (Pub. 575, How to report). The guide's
  // "completed rollovers" (p. 4, note 2) are the untaxed part, which line 5b leaves out (tax check SUG-12840).
  it("subtracts a taxable rollover into a Roth account (code G) as a pension on line 1r, within the $50,000", () => {
    const rollover = withBoxes(golden("ri-retiree-at-limit"), "R", { "7A": "G" });
    expect(lineOf(rollover, "F1040.5b")).toBe("87000");
    expect(lineOf(rollover, "RI.ownPensionBase")).toBe("87000");
    expect(lineOf(rollover, "RISM.1r")).toBe("50000");
    // Beside a pension, both count: $30,000 of code 7 and $40,000 of code G are $70,000, capped at $50,000.
    const both = golden("ri-retiree-roth-rollover");
    expect(lineOf(both, "F1040.5b")).toBe("70000");
    expect(lineOf(both, "RI.ownPensionBase")).toBe("70000");
    expect(lineOf(both, "RISM.1r")).toBe("50000");
    expect(lineOf(both, "RI1040.3")).toBe("20000");
  });

  it("caps CollegeBound Saver contributions at $500, or $1,000 on a joint return", () => {
    expect(lineOf(golden("ri-single"), "RISM.1f")).toBe("500");
    expect(lineOf(golden("ri-529-joint"), "RISM.1f")).toBe("1000");
    // Each spouse of a separate return has their own $500.
    const separate = golden("ri-separate", { p1: { ri529: "800" }, p2: { ri529: "800" } });
    expect(["p1", "p2"].map((id) => lineOf(separate, "RISM.1f", id))).toEqual(["500", "500"]);
    // Only contributions to an account the person is a participant of, and a carryover's computation goes with the return
    // (44-30-12(c)(4)(ii)(A), (c)(4)(v); the tax check's L1).
    const help = rules.questions.get("ri529")!.help!.replace(/\s+/g, " ");
    expect(help).toContain("Only contributions to an account you're the participant of when you make them count, not a gift into someone else's");
    expect(help).toContain("attach how you worked out the carryover to your RI-1040");
  });

  it("requires the return with a federal one, or with line 3 over lines 4 and 6, and says when it doesn't", () => {
    // ri-eic-over-tax: $15,000 single, no federal return required. Line 3 at line 4 plus line 6 ($16,450) isn't over
    // them; a dollar more of other states' bond interest (not in federal income) is.
    expect(lineOf(golden("ri-eic-over-tax"), "RIR.required")).toBe("0");
    expect(lineOf(bondInterest("1450"), "RI1040.3")).toBe("16450");
    expect(lineOf(bondInterest("1450"), "RIR.federalRequired")).toBe("0");
    expect(lineOf(bondInterest("1450"), "RIR.required")).toBe("0");
    expect(lineOf(bondInterest("1451"), "RI1040.3")).toBe("16451");
    expect(lineOf(bondInterest("1451"), "RIR.required")).toBe("1");
    // The federal test: gross income at least the basic standard deduction ($16,100 single), below line 4 plus line 6.
    expect(lineOf(wages("16099"), "RIR.required")).toBe("0");
    expect(lineOf(wages("16100"), "RI1040.3")).toBe("16100");
    expect(lineOf(wages("16100"), "RIR.required")).toBe("1");
    // Someone who can be claimed has Chart B's test: a student's $3,000 of wages requires neither return.
    expect(lineOf(golden("ri-dependent-student"), "RIR.required")).toBe("0");
    // Married filing separately always files federally.
    expect(lineOf(golden("ri-separate-low-income"), "RIR.required")).toBe("1");
    // Chart C, read as Colorado's CO.required reads it: an HSA distribution, or a tax on Schedule 2 (a 10% early IRA
    // distribution tax), requires the federal return, so the RI-1040, under Chart A's gross income.
    const hsa = golden("ri-eic-over-tax", {
      p1: { hasHsa: true, hsaContributions: "0", hsaCoverage: "self", hsaAllYear: "yes", hsaDistributed: "yes", hsaDistributions: "800", hsaNonMedical: "no", hsaOtherCases: "no", hsaArcherMsa: "no" },
    });
    expect(lineOf(hsa, "F8889.14a")).toBe("800");
    expect(lineOf(hsa, "RIR.required")).toBe("1");
    const early = golden("ri-eic-over-tax", { p1: { hasIraDistribution: true, indirectRollover: false, iraBasis: false, earlyException: false } });
    early.slips = [...early.slips, { id: "p1-r-0", person: "p1", type: "RIRA", issuer: "Example IRA", boxes: { "1": "1000", "7A": "1", "2A": "1000" } }];
    expect(lineOf(early, "F1040.23")).toBe("100");
    expect(lineOf(early, "RIR.required")).toBe("1");
    const finish = notesOf(rules, new Evaluation(rules, golden("ri-eic-over-tax")), "p1", "finish").join("\n");
    expect(finish).toContain("Rhode Island's filing requirement doesn't ask you to file Form RI-1040 for 2026: Taxi prepared it all the same.");
    expect(notesOf(rules, new Evaluation(rules, golden("ri-single")), "p1", "finish").join("\n")).not.toContain("Rhode Island's filing requirement");
  });

  // Taxi Lead's answer to Q2: the spouse's exemption on a return that isn't joint, asked only of a married person filing
  // separately or as head of household whose spouse isn't in the year and who can't be claimed.
  it("asks about the spouse's exemption only where it can apply, and counts a Yes only there (Q2)", () => {
    const notInTaxi = golden("ri-separate-spouse-not-in-taxi");
    expect(asked(notInTaxi)).toContain("riSpouseExemption");
    expect(lineOf(notInTaxi, "RISE.3")).toBe("1");
    expect(lineOf(golden("ri-separate-spouse-exemption"), "RISE.3")).toBe("2");
    expect(lineOf(golden("ri-separate-spouse-exemption"), "RI1040.6")).toBe("15750");
    // A married head of household, either route (a nonresident alien spouse, or living apart).
    expect(asked(golden("ri-married-hoh-nra-spouse"))).toContain("riSpouseExemption");
    expect(lineOf(golden("ri-married-hoh-nra-spouse"), "RISE.3")).toBe("2");
    expect(asked(golden("ri-married-hoh-lived-apart"))).toContain("riSpouseExemption");
    expect(lineOf(golden("ri-married-hoh-lived-apart"), "RISE.3")).toBe("1");
    // Not with the spouse in the year (they file their own return here), not on a joint return, not single, and not of
    // someone who can be claimed: a Yes given there counts for nothing.
    const bothHere = golden("ri-separate", { p1: { riSpouseExemption: true } });
    expect(asked(bothHere)).not.toContain("riSpouseExemption");
    expect(lineOf(bothHere, "RISE.3")).toBe("1");
    const joint = golden("ri-joint-children", { p1: { riSpouseExemption: true } });
    expect(asked(joint)).not.toContain("riSpouseExemption");
    expect(lineOf(joint, "RISE.3")).toBe("2");
    expect(asked(golden("ri-single"))).not.toContain("riSpouseExemption");
    const claimable = golden("ri-separate-spouse-exemption", { p1: { canBeClaimed: true } });
    expect(asked(claimable)).not.toContain("riSpouseExemption");
    expect(lineOf(claimable, "RISE.3")).toBe("0");
    // The question stores a yes or no only; the spouse's number is typed on the form (the note says so).
    expect(rules.questions.get("riSpouseExemption")!.type).toBe("boolean");
    expect(notes(golden("ri-separate-spouse-exemption"))).toContain("type your spouse's name and Social Security number (or ITIN) in the spouse's boxes");
    expect(notes(notInTaxi)).not.toContain("spouse's boxes");
  });

  it("counts no exemption for someone who can be claimed, claimed or not, and lists no dependants for them", () => {
    for (const name of ["ri-claimable-claimed", "ri-claimable-not-claimed", "ri-dependent-student"]) {
      expect(lineOf(golden(name), "RI.exemptions"), name).toBe("0");
      expect(lineOf(golden(name), "RI1040.4"), name).toBe("11200");
    }
  });

  // Taxi Lead's answer to Q4: a dependant whose ITIN is applied for with Form W-7 isn't on Schedule E until it is issued.
  it("leaves off Schedule E a dependant whose ITIN is applied for, says how to claim them, and counts one with a number (Q4)", () => {
    const applying = golden("ri-dependant-itin-applying");
    expect(lineOf(applying, "RISE.4")).toBe("1");
    expect(lineOf(applying, "RI.depPending")).toBe("1");
    expect(notes(applying)).toContain("a dependent whose ITIN you apply for with Form W-7 isn't on RI Schedule E");
    expect(notes(applying)).toContain("by October 15, 2027");
    expect(notes(golden("ri-hoh-care"))).not.toContain("Form W-7");
    for (const tin of ["itin", "renewing", "atin"]) {
      const numbered = golden("ri-dependant-itin-applying");
      numbered.family = { ...numbered.family, dependants: numbered.family.dependants.map((each) => (each.id === "d2" ? { ...each, answers: { ...each.answers, dependantTin: tin } } : each)) };
      expect(lineOf(numbered, "RISE.4"), tin).toBe("2");
      expect(lineOf(numbered, "RI.depPending"), tin).toBe("0");
      expect(notes(numbered), tin).not.toContain("Form W-7");
    }
  });

  it("asks a question of its own only where it changes the return", () => {
    // Wages and taxable interest only, single.
    const single = asked(golden("ri-single"));
    expect(single).toEqual(
      expect.arrayContaining(["ri529", "riUseTax", "riFullYearCoverage", "riEstimatedPayments", "riExtensionPayment", "riOtherAdditions", "riOtherSubtractions", "riOtherCredits"]),
    );
    for (const id of ["riOtherStateInterest", "riUsObligationDividends", "riMilitaryPension", "riSpouseExemption", "riPropertyTaxRelief"]) expect(single, id).not.toContain(id);
    // Tax-exempt interest asks which part is from other states' bonds, a Form 1099-DIV about U.S. obligation dividends,
    // and a taxable pension about a military one.
    expect(asked(golden("ri-interest-modifications"))).toEqual(expect.arrayContaining(["riOtherStateInterest", "riUsObligationDividends"]));
    expect(asked(golden("ri-retiree-at-limit"))).toContain("riMilitaryPension");
    // On a joint return the use tax and the coverage are the person preparing's to answer, once.
    expect(asked(golden("ri-joint-children"), "p2")).toEqual(expect.arrayContaining(["ri529", "riOtherAdditions", "riEstimatedPayments"]));
    for (const id of ["riUseTax", "riFullYearCoverage", "riSpouseExemption", "riPropertyTaxRelief"]) expect(asked(golden("ri-joint-children"), "p2"), id).not.toContain(id);
  });

  it("asks about the property tax relief credit only at federal AGI of $41,425 or less, with someone 65 or older or with social security, or a spouse Taxi doesn't see", () => {
    expect(asked(golden("ri-retiree-low-income"))).toContain("riPropertyTaxRelief");
    // Under 65 with no social security: not asked; 65 or older over $41,425 of AGI: not asked either.
    expect(asked(golden("ri-eic-over-tax"))).not.toContain("riPropertyTaxRelief");
    expect(asked(golden("ri-retiree-at-limit"))).not.toContain("riPropertyTaxRelief");
    const senior = (amount: string) => {
      const input = wages(amount);
      return { ...input, people: input.people.map((each) => ({ ...each, birthDate: "1955-05-05" })) };
    };
    expect(lineOf(senior("41425"), "RI1040.1")).toBe("41425");
    expect(asked(senior("41425"))).toContain("riPropertyTaxRelief");
    expect(asked(senior("41426"))).not.toContain("riPropertyTaxRelief");
    // RI-1040H counts "you or your spouse" (line D; the tax check's L6): a married person filing a separate return whose
    // spouse isn't in Taxi's year is asked whatever their own age, as Taxi can't tell the spouse's.
    for (const name of ["ri-separate-spouse-not-in-taxi", "ri-married-hoh-nra-spouse"]) expect(asked(golden(name)), name).toContain("riPropertyTaxRelief");
    // Spouses in the year on separate returns: each is asked when the other is 65 or older, and neither when both are younger.
    expect(asked(golden("ri-separate-low-income"))).not.toContain("riPropertyTaxRelief");
    const olderSpouse = golden("ri-separate-low-income");
    olderSpouse.people = olderSpouse.people.map((each) => (each.id === "p2" ? { ...each, birthDate: "1955-05-05" } : each));
    expect(asked(olderSpouse, "p1")).toContain("riPropertyTaxRelief");
    const olderSelf = golden("ri-separate-low-income");
    olderSelf.people = olderSelf.people.map((each) => (each.id === "p1" ? { ...each, birthDate: "1955-05-05" } : each));
    expect(asked(olderSelf, "p2")).toContain("riPropertyTaxRelief");
    // It has no default where it is asked: the return waits for the answer.
    const unanswered = golden("ri-retiree-low-income");
    delete (unanswered.answers.p1 as Answers).riPropertyTaxRelief;
    expect(new Evaluation(rules, unanswered).line("p1", "RI1040.14g").status).toBe("missing");
  });

  it("says a U.S. territory's bonds aren't added, and that its own bonds' interest stays exempt", () => {
    expect(rules.questions.get("riOtherStateInterest")!.help).toContain(
      "Rhode Island's own bonds aren't added, nor bonds of Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands, which aren't a state's",
    );
    // At most the tax-exempt interest: ri-interest-modifications's $800 of its $1,200, and $1,200 of an answer of $5,000.
    expect(lineOf(golden("ri-interest-modifications"), "RISM.2a")).toBe("800");
    expect(lineOf(golden("ri-interest-modifications", { p1: { riOtherStateInterest: "5000" } }), "RISM.2a")).toBe("1200");
  });

  it("subtracts a fund's U.S. obligation dividends on line 1a up to the ordinary dividends, as Louisiana's", () => {
    // ri-interest-modifications: $900 of Treasury interest (box 3) and its fund's $300 of dividends, all from U.S.
    // obligations; an answer of $5,000 still subtracts the $300 the 1099-DIV reports.
    expect(lineOf(golden("ri-interest-modifications"), "RISM.1a")).toBe("1200");
    expect(lineOf(golden("ri-interest-modifications", { p1: { riUsObligationDividends: "5000" } }), "RISM.1a")).toBe("1200");
    // A 1099-DIV with exempt-interest dividends only (box 12, no box 1a) has none to subtract: the question isn't asked.
    const exemptOnly = withBoxes(golden("ri-interest-modifications"), "DIV", { "1A": "0", "12": "300" });
    expect(asked(exemptOnly)).not.toContain("riUsObligationDividends");
    expect(lineOf(exemptOnly, "RISM.1a")).toBe("900");
  });

  // Figures §8, R-RI1 to R-RI3: each stops the printing, the person's own and, filing jointly, the spouse's, said once.
  const refusals: [string, string, Answers, string, string[], string[]][] = [
    ["R-RI1", "riOtherAdditions", { riOtherAdditions: true }, "Rhode Island adds an amount to your federal adjusted gross income that Taxi doesn't work out", ["RISM.2a", "RISM.1x"], ["RISM.2m", "RI1040.3", "RI1040.17"]],
    ["R-RI2", "riOtherSubtractions", { riOtherSubtractions: true }, "Rhode Island subtracts an amount from your federal adjusted gross income that Taxi doesn't work out", ["RISM.1a", "RISM.2m"], ["RISM.1x", "RI1040.3", "RI1040.17"]],
    ["R-RI3", "riOtherCredits", { riOtherCredits: true }, "Taxi works out Rhode Island's earned income credit and its credit for child and dependent care only", ["RI1040.8", "RI1040.9a"], ["RI1040.9c", "RI1040.10b", "RI1040.14e", "RI1040.13a", "RI1040.15c", "RI1040.17"]],
  ];
  for (const [id, question, yes, words, worked, notWorked] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, and stops the printing`, () => {
        const before = golden("ri-joint-children");
        expect(unhandled(before).filter((reason) => reason.includes(words))).toEqual([]);
        expect(asked(before, who)).toContain(question);
        const input = { ...before, answers: { ...before.answers, [who]: { ...before.answers[who], ...yes } } };
        const reasons = unhandled(input).filter((reason) => reason.includes(words));
        expect(reasons).toHaveLength(1);
        expect(blockers(input).p1).toContain(reasons[0]);
        for (const line of worked) expect(lineOf(input, line), line).not.toBeNull();
        for (const line of notWorked) expect(lineOf(input, line), line).toBeNull();
      });
    }
    it(`says ${id} once when both spouses answer Yes`, () => {
      const before = golden("ri-joint-children");
      const input = { ...before, answers: { p1: { ...before.answers.p1, ...yes }, p2: { ...before.answers.p2, ...yes } } };
      expect(unhandled(input).filter((reason) => reason.includes(words))).toHaveLength(1);
    });
  }

  it("refuses a household without health coverage all year (R-RI4), asked once of the return's filer with no default", () => {
    const reason =
      "Not everyone in your tax household had health coverage all of 2026: Taxi doesn't work out Rhode Island's individual mandate penalty or its coverage exemptions (Form IND-HEALTH and the Shared Responsibility Worksheet, RI-1040 line 12b)";
    const input = golden("ri-joint-children", { p1: { riFullYearCoverage: false } });
    expect(unhandled(input)).toEqual([reason]);
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "RI1040.10a")).not.toBeNull();
    for (const line of ["RI1040.12b", "RI1040.13a", "RI1040.15c", "RI1040.17"]) expect(lineOf(input, line), line).toBeNull();
    // Unanswered, the balance waits for it: no default stands in.
    const unanswered = golden("ri-single");
    delete (unanswered.answers.p1 as Answers).riFullYearCoverage;
    expect(new Evaluation(rules, unanswered).line("p1", "RI1040.17").status).toBe("missing");
    expect(rules.questions.get("riFullYearCoverage")!.default).toBeUndefined();
  });

  it("refuses the property tax relief credit (R-RI5) and stops the printing, leaving the lines before it worked out", () => {
    const input = golden("ri-property-tax-relief-refused");
    const reason = unhandled(input).find((each) => each.includes("Form RI-1040H"))!;
    expect(reason).toContain("by April 15, 2027, which an extension doesn't change");
    expect(blockers(input).p1).toContain(reason);
    expect(lineOf(input, "RI1040.13a")).toBe("0");
    for (const line of ["RI1040.14c", "RI1040.14g", "RI1040.17"]) expect(lineOf(input, line), line).toBeNull();
    expect(unhandled(golden("ri-retiree-low-income"))).toEqual([]);
  });

  it("refuses what every state's return refuses, in Rhode Island's words, on line 9b", () => {
    const partYear = golden("ri-single", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Rhode Island all of 2026: you file Form RI-1040NR, which Taxi doesn't prepare"]);
    expect(blockers(partYear).p1).toContain(unhandled(partYear)[0]);
    expect(lineOf(partYear, "RI1040.8")).not.toBeNull();
    for (const line of ["RI1040.9b", "RI1040.9d", "RI1040.17"]) expect(lineOf(partYear, line), line).toBeNull();
    const otherState = withBoxes(golden("ri-single"), "W2", { "15": "MA" });
    expect(unhandled(otherState).join("\n")).toContain(
      "Taxi doesn't work out the credit for tax paid to another state (RI Schedule II, RI-1040 line 9b) on your Rhode Island return",
    );
    const twoStates = golden("ri-joint-children");
    twoStates.people = twoStates.people.map((each) => (each.role === "spouse" ? { ...each, province: "MA" } : each));
    expect(unhandled(twoStates).join("\n")).toContain("One of you lived in another state on December 31");
  });

  it("names its forms by the Rhode Island Division of Taxation while they aren't out, each when the return needs it, and draws none", () => {
    const agency = (input: EngineInput, personId = "p1") =>
      formsNotOut(rules, new Evaluation(rules, input), personId).find((each) => each.agency === "Rhode Island Division of Taxation");
    // ri-single: tax withheld, a modification (the CollegeBound Saver contribution), use tax and a refund.
    expect(agency(golden("ri-single"))!.forms).toEqual([
      "Form RI-1040, Resident Individual Income Tax Return (with RI Schedules I, II and EIC and the Check-off Contributions Schedule)",
      "RI Schedule W, Rhode Island W-2 and 1099 Information",
      "RI Schedule E, Rhode Island Exemptions",
      "RI Schedule M, Rhode Island Modifications to Federal AGI",
      "RI Schedule U, Individual Consumer's Use Tax Worksheet",
      "Rhode Island Tax Table and Tax Computation Worksheet",
    ]);
    // A payment, the social security worksheet and the phase-out's worksheets, where the return has them.
    expect(agency(golden("ri-use-tax-owing"))!.forms).toContain("Form RI-1040V, Rhode Island Payment Voucher");
    expect(agency(golden("ri-retirees-joint"))!.forms).toContain("Social Security Modification Worksheet (kept with your records)");
    expect(agency(golden("ri-phase-out-first-dollar"))!.forms).toContain("Standard Deduction and Exemption Worksheets (the phase-out)");
    expect(agency(golden("ri-phase-out-at-start"))!.forms).not.toContain("Standard Deduction and Exemption Worksheets (the phase-out)");
    // The spouse of a joint return has none of their own; no form of tax.ri.gov is drawn.
    expect(agency(golden("ri-joint-children"), "p2")).toBeUndefined();
    expect([...rules.forms.values()].filter((form) => new URL(form.url).hostname.endsWith("tax.ri.gov"))).toEqual([]);
  });

  it("says its notes where they apply: U.S. obligation income, an extension payment, a balance under $5", () => {
    expect(notes(golden("ri-interest-modifications"))).toContain("include a schedule showing the source and amount of the U.S. government interest");
    expect(notes(golden("ri-single"))).not.toContain("source and amount");
    expect(notes(golden("ri-extension-payment"))).toContain("attach a copy of Form RI-4868");
    expect(notes(golden("ri-single"))).not.toContain("Form RI-4868");
    // ri-single's $796 refund, less $793 more of use tax: $3.
    const three = golden("ri-single", { p1: { riUseTax: "828" } });
    expect(lineOf(three, "RI1040.17")).toBe("3");
    expect(notes(three)).toContain("the Division doesn't pay a refund under $5 unless you ask for it.");
    expect(notes(golden("ri-single"))).not.toContain("under $5");
  });

  it("says on the worksheet what is left to do by hand, alone and joint, where and when to mail it, and that Taxi lists the entries", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(rhodeIsland, stateJoint(rhodeIsland, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("ri-single"))[0]).toBe(rhodeIsland.toDo.alone);
    expect(toDo(golden("ri-joint-children"))[0]).toBe(rhodeIsland.toDo.joint);
    for (const text of [rhodeIsland.toDo.alone, rhodeIsland.toDo.joint, rhodeIsland.mail, rhodeIsland.finish, rhodeIsland.disclosures, ...rhodeIsland.notes.map((note) => note.text)]) {
      expect(text).not.toMatch(/[{}]/);
    }
    expect(rhodeIsland.mail).toContain("April 15, 2027");
    expect(rhodeIsland.mail).toContain("One Capitol Hill, Providence, RI 02908-5806");
    expect(rhodeIsland.mail).toContain("One Capitol Hill, Providence, RI 02908-5807, with Form RI-1040V");
    expect(rhodeIsland.mail).toContain("October 15, 2027 to file, but not to pay");
    expect(rhodeIsland.mail).toContain("Spouses filing separate returns mail them in separate envelopes");
    expect(rhodeIsland.toDo.alone).toContain("Tick the boxes beside line 12a (the use tax is accurate) and line 12b (health coverage all year) yourself");
    // Schedule W column D ([I26] p. I-7; the tax check's L5): box 15's state number of each W-2, not box b.
    for (const text of [rhodeIsland.toDo.alone, rhodeIsland.toDo.joint]) expect(text).toContain("the state identification number from box 15 of each W-2 (not box b), and each other payer's federal identification number, in column D of RI Schedule W");
    expect(rhodeIsland.disclosures).toContain("underestimating interest (Form RI-2210 or RI-2210A, line 15b)");
    // The list's sentence names the Division's fill-in forms, last in Finish and in the mailing, and no caution.
    expect(rhodeIsland.finish.endsWith(listedOf("RI"))).toBe(true);
    expect(rhodeIsland.mail.endsWith(listedOf("RI"))).toBe(true);
    expect(listedOf("RI")).toContain("type them into the Division's own fill-in forms from tax.ri.gov");
  });
});
