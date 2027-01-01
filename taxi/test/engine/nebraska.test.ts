import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsToAdd, notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { goldenCase } from "../support/golden.ts";

// Nebraska's 2026 resident return (rules/us/2026/states/ne/, SUG-12282, from SUG-11019's figures): what its golden cases
// don't show. Each of Nebraska's own refusals stops the printing, the person's and, on a joint return, the spouse's, and
// leaves every line of the return unworked; the filing requirement's note, at each of its thresholds; the Child Care Tax
// Credit asked only under its conditions; the spouses' returns; its questions asked only where they change the return;
// and what the worksheet leaves to do by hand.

const rules = rulesFor("us", 2026)!;
const nebraska = rules.states.find((state) => state.code === "NE")!;
type Answers = Record<string, string | boolean>;

interface Golden {
  input: EngineInput;
  expected: Record<string, Record<string, string | null>>;
}

const read = (name: string) => goldenCase<Golden>(`us-2026/${name}`);

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = read(name);
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
}

/** A golden case's input, with each slip of a type given new boxes. */
function withSlips(input: EngineInput, type: string, boxes: Record<string, string>): EngineInput {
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
const line = (evaluation: Evaluation, id: string, personId = "p1") => evaluation.line(personId, id).value?.toString() ?? null;
const lines = (input: EngineInput, ids: string[], personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  return ids.map((id) => line(evaluation, id, personId));
};

/** What the worksheet leaves to do by hand on the Nebraska return, its notes included (stateToDo). */
function toDo(evaluation: Evaluation): string[] {
  const value = (id: string) => evaluation.line("p1", id).value;
  return stateToDo(nebraska, stateJoint(nebraska, evaluation.input.family.filingStatus === "joint", value), value);
}

/** Every line of Nebraska's rules folder, by its id: NE1040.*, NESI.*, NE2441N.*, NEFTL.*, NE.* (the hooks apart). */
const NEBRASKA_LINES = [...rules.lines.keys()].filter((id) => /^(NE1040|NESI|NE2441N|NEFTL)\./.test(id) || ["NE.boxes", "NE.claimable", "NE.federalTaxUsed", "NE.eicChildren", "NE.eicFederal"].includes(id));

const NOT_REQUIRED =
  "Nebraska's filing requirement doesn't ask you to file Form 1040N for 2026: Taxi prepared it all the same. File it to get back Nebraska tax withheld, or a refundable Nebraska credit, on it";

describe("Nebraska's 2026 return (Form 1040N)", () => {
  it("is prepared beside the federal return for a Nebraska resident, with its balance, and none for another state's", () => {
    const evaluation = new Evaluation(rules, golden("ne-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Nebraska", "54", "0"],
    ]);
    expect(line(evaluation, "NE.net")).toBe("54");
    const kansas = golden("ne-single-wages-interest");
    kansas.people = kansas.people.map((each) => ({ ...each, province: "KS" }));
    kansas.slips = kansas.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "KS" } } : slip));
    const elsewhere = new Evaluation(rules, kansas).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).not.toContain("Nebraska");
    expect(elsewhere.questions.filter((id) => id.startsWith("ne"))).toEqual([]);
  });

  describe("spouses (SUG-11019 §2)", () => {
    it("puts a joint Form 1040N on the return of the person preparing, with both spouses' amounts", () => {
      const evaluation = new Evaluation(rules, golden("ne-joint-children"));
      expect([line(evaluation, "NE1040.4a"), line(evaluation, "NE1040.4b"), line(evaluation, "NE1040.36")]).toEqual(["1", "1", "4100"]);
      expect(line(evaluation, "NE.return", "p2")).toBe("0");
      for (const id of ["NE1040.5", "NE1040.15", "NE1040.36", "NE1040.64"]) expect(line(evaluation, id, "p2"), id).toBe("0");
      expect(balancesOf(rules, evaluation.result().people[1]!.lines).map((balance) => balance.name)).not.toContain("Nebraska");
    });

    it("reads nothing of the other spouse on a separate return: one exemption credit, its own dependants and slips", () => {
      const input = golden("ne-married-filing-separately");
      const before = lines(input, ["NE1040.4", "NE1040.5", "NE1040.14", "NE1040.35", "NE1040.64"], "p2");
      expect(before).toEqual(["1", "52000", "38150", "1259", "291"]);
      // The first spouse's wages and withholding change; the second's return doesn't.
      const changed: EngineInput = { ...input, slips: input.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "90000", "16": "90000", "17": "1000" } } : slip)) };
      expect(lines(changed, ["NE1040.4", "NE1040.5", "NE1040.14", "NE1040.35", "NE1040.64"], "p2")).toEqual(before);
      // Nor do the first spouse's Nebraska answers, a refusal of their own return included (the lane's O7).
      const answered = golden("ne-married-filing-separately", {
        p1: { neCollegeSavings: "4000", nePropertyTaxCredit: "300", neEstimatedPayments: "500", neChildCareTaxCredit: "700", neOtherCredits: true },
      });
      expect(unhandled(answered)).toHaveLength(1);
      expect(unhandled(answered, "p2")).toEqual([]);
      const ids = ["NE1040.4", "NE1040.5", "NE1040.14", "NE1040.35", "NE1040.64", "NESI.22", "NE1040.40", "NE1040.45", "NE1040.48"];
      expect(lines(answered, ids, "p2")).toEqual(lines(input, ids, "p2"));
      // The spouse with the child counts the child; the other counts only themselves.
      const apart = golden("ne-separate-living-apart-eitc");
      expect([lines(apart, ["NE1040.4"])[0], lines(apart, ["NE1040.4"], "p2")[0]]).toEqual(["2", "1"]);
    });

    it("keeps a married head of household's amounts, and gives a qualifying surviving spouse the joint ones with one credit", () => {
      expect(lines(golden("ne-married-hoh-lived-apart"), ["NE1040.6", "NE1040.4a", "NE1040.4b", "NE1040.15"])).toEqual(["12950", "1", "0", "1648"]);
      expect(lines(golden("ne-qualifying-surviving-spouse"), ["NE1040.6", "NE1040.4a", "NE1040.4b", "NE1040.4c", "NE1040.18"])).toEqual(["17700", "1", "0", "1", "352"]);
    });
  });

  // SUG-11019 §8, R-NE1 to R-NE3: each stops the printing, the person's own and, filing jointly, the spouse's, once, and
  // leaves every line of the return unworked.
  const refusals: [string, Answers, string][] = [
    ["R-NE1", { neOtherAdditions: true }, "Other Nebraska additions (Nebraska Schedule I, lines 4 to 14)"],
    ["R-NE2", { neOtherSubtractions: true }, "Other Nebraska subtractions (Nebraska Schedule I, line 17 beyond the interest in box 3 of your Forms 1099-INT, and lines 18 to 48 but 19, 22, 34, 35 and 41)"],
    ["R-NE3", { neOtherCredits: true }, "Other Nebraska credits (Form 1040N, lines 21, 22, 24 to 33, 41, 43, 46, 47 and 49 to 51)"],
  ];
  for (const [id, answers, words] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const input = golden("ne-joint-children", { [who]: answers });
        const reasons = unhandled(input);
        expect(reasons).toHaveLength(1);
        expect(reasons[0]).toContain(words);
        expect(reasons[0]).toContain("aren't worked out by Taxi");
        expect(blockers(input).p1).toContain(reasons[0]);
        const evaluation = new Evaluation(rules, input);
        for (const each of NEBRASKA_LINES) expect(evaluation.line("p1", each).value, each).toBeNull();
        expect(line(evaluation, "NE.required")).toBeNull();
      });
    }
  }

  it("refuses what every state's return refuses, in Nebraska's words, and stops the printing", () => {
    const partYear = golden("ne-single-wages-interest", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Nebraska all of 2026: you file Form 1040N with Nebraska Schedule III, which Taxi doesn't prepare"]);
    expect(blockers(partYear).p1).toContain(unhandled(partYear)[0]);
    expect(line(new Evaluation(rules, partYear), "NE1040.64")).toBeNull();
    const otherState = withSlips(golden("ne-single-wages-interest"), "W2", { "15": "IA" });
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Nebraska Schedule II) on your Nebraska return");
    expect(line(new Evaluation(rules, otherState), "NE1040.64")).toBeNull();
    // Taxi Lead's checklist (SUG-11002 item 3): a spouse in another state on December 31, on a joint return.
    const apart = golden("ne-joint-children");
    apart.people = apart.people.map((each) => (each.id === "p2" ? { ...each, province: "IA" } : each));
    expect(unhandled(apart).join("\n")).toContain("your Nebraska return is then Form 1040N with Nebraska Schedule III, or a return apart from your spouse's, which Taxi doesn't prepare");
    expect(line(new Evaluation(rules, apart), "NE1040.64")).toBeNull();
  });

  describe("the filing requirement, a note (SUG-11019 §1)", () => {
    // A head of household with one child and $10,000 of wages: no federal tax, and Nebraska's tax under its two credits.
    const low = (exempt: string) => {
      const input = withSlips(golden("ne-care-agi-22000"), "W2", { "1": "10000", "5": "10000", "16": "10000" });
      return exempt === "0" ? input : { ...input, slips: [...input.slips, { id: "int1", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "8": exempt } }] };
    };

    it("says Nebraska doesn't ask for the return with no Nebraska tax, no federal tax before credits and adjustments under $5,000", () => {
      const evaluation = new Evaluation(rules, low("4999"));
      expect(["NE1040.35", "NEFTL.3", "NEFTL.1", "NE.required"].map((id) => line(evaluation, id))).toEqual(["0", "0", "4999", "0"]);
      expect(notesOf(rules, evaluation, "p1", "finish")).toContain(NOT_REQUIRED);
    });

    it("asks for it with $5,000 of net adjustments, even with no tax", () => {
      const evaluation = new Evaluation(rules, low("5000"));
      expect(["NE1040.35", "NEFTL.3", "NEFTL.1", "NE.required"].map((id) => line(evaluation, id))).toEqual(["0", "0", "5000", "1"]);
      expect(notesOf(rules, evaluation, "p1", "finish")).not.toContain(NOT_REQUIRED);
    });

    it("asks for it with $1 of federal tax before credits, even with no Nebraska tax", () => {
      // $24,160 of wages: $10 of federal taxable income, $1 of tax before the child tax credit; Nebraska's $313 is under
      // its two credits ($352).
      const input = withSlips(golden("ne-care-agi-22000"), "W2", { "1": "24160", "5": "24160", "16": "24160" });
      const evaluation = new Evaluation(rules, input);
      expect(["NE1040.35", "NEFTL.3", "NEFTL.1", "NE.required"].map((id) => line(evaluation, id))).toEqual(["0", "1", "0", "1"]);
      const none = withSlips(golden("ne-care-agi-22000"), "W2", { "1": "24150", "5": "24150", "16": "24150" });
      expect(["NE1040.35", "NEFTL.3", "NE.required"].map((id) => line(new Evaluation(rules, none), id))).toEqual(["0", "0", "0"]);
    });

    it("asks for it with $1 of Nebraska tax, which the federal tax limit lets through only with a federal tax", () => {
      // Single, $16,110 of wages: $10 of federal taxable income and $1 of federal tax, which line 35 takes over Nebraska's
      // $35; at $16,100 the federal tax is 0, and so is line 35.
      const base = golden("ne-single-wages-interest");
      const single = (wages: string) => {
        const input = withSlips(base, "W2", { "1": wages, "5": wages, "16": wages });
        return { ...input, slips: input.slips.filter((slip) => slip.type === "W2") };
      };
      expect(["NE1040.35", "NE.federalTaxUsed", "NEFTL.3", "NE.required"].map((id) => line(new Evaluation(rules, single("16110")), id))).toEqual(["1", "1", "1", "1"]);
      expect(["NE1040.35", "NE.federalTaxUsed", "NEFTL.3", "NE.required"].map((id) => line(new Evaluation(rules, single("16100")), id))).toEqual(["0", "1", "0", "0"]);
    });
  });

  describe("the Child Care Tax Credit (line 48), asked only under its conditions (SUG-11019 §12)", () => {
    it("is asked with a federal dependant five or under and federal AGI of $150,000, and not at $150,001", () => {
      expect(asked(golden("ne-child-care-credit-agi-150000"))).toContain("neChildCareTaxCredit");
      expect(asked(golden("ne-child-care-credit-agi-150000"), "p2")).toContain("neChildCareTaxCredit");
      expect(asked(golden("ne-child-care-credit-agi-150001"))).not.toContain("neChildCareTaxCredit");
      expect(asked(golden("ne-child-care-credit-agi-150001"), "p2")).not.toContain("neChildCareTaxCredit");
      // The answer saved before income rose isn't read.
      expect(lines(golden("ne-child-care-credit-agi-150001"), ["NE.youngChildren", "NE1040.48"])).toEqual(["1", "0"]);
    });

    it("isn't asked without a dependant five or under on December 31, or of the spouse filing separately without the child", () => {
      // A child born in 2020 is six on December 31, 2026.
      expect(lines(golden("ne-eitc-self-employed"), ["NE.youngChildren"])).toEqual(["0"]);
      expect(asked(golden("ne-eitc-self-employed"))).not.toContain("neChildCareTaxCredit");
      const born2021 = golden("ne-eitc-self-employed");
      born2021.family = { ...born2021.family, dependants: born2021.family.dependants.map((each) => ({ ...each, birthDate: "2021-12-31" })) };
      expect(asked(born2021)).toContain("neChildCareTaxCredit");
      const apart = golden("ne-separate-living-apart-eitc");
      expect(asked(apart, "p2")).not.toContain("neChildCareTaxCredit");
      expect(lines(apart, ["NE.youngChildren"], "p2")).toEqual(["0"]);
    });
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("ne-single-wages-interest"));
    expect(single).toEqual(expect.arrayContaining(["neCollegeSavings", "nePropertyTaxCredit", "neEstimatedPayments", "neOtherAdditions", "neOtherSubtractions", "neOtherCredits"]));
    for (const id of ["neExemptBondInterest", "neMilitaryRetirement", "neCsrsAnnuity", "neChildCareTaxCredit"]) expect(single, id).not.toContain(id);
    expect(asked(golden("ne-senior-bond-interest"))).toContain("neExemptBondInterest");
    expect(asked(golden("ne-dividends-fund"))).toContain("neExemptBondInterest");
    expect(asked(golden("ne-military-csrs-retiree"))).toEqual(expect.arrayContaining(["neMilitaryRetirement", "neCsrsAnnuity"]));
    // On a joint return, each spouse answers their own.
    const joint = golden("ne-joint-children");
    expect(asked(joint, "p2")).toEqual(expect.arrayContaining(["neCollegeSavings", "nePropertyTaxCredit", "neEstimatedPayments", "neOtherAdditions"]));
  });

  // The e2e test of SUG-12958: R-NE2 is asked on Deductions and R-NE3 on Credits, beside the amounts those steps ask, and
  // every line reads NE.prepared, which adds them. Each is taken as No until it is answered, as Kansas's are, so the lines,
  // and the amounts they read, are worked out on the way; Finish still asks for each before the return prints.
  it("asks its amounts on their steps before the refusals are answered, and prints only once they are", () => {
    const refusalIds = ["neOtherAdditions", "neOtherSubtractions", "neOtherCredits"];
    const input = golden("ne-joint-children");
    for (const answers of Object.values(input.answers)) for (const id of refusalIds) delete answers[id];
    for (const who of ["p1", "p2"]) {
      expect(asked(input, who), who).toEqual(expect.arrayContaining(["neCollegeSavings", "nePropertyTaxCredit", "neEstimatedPayments", ...refusalIds]));
    }
    expect(lines(input, ["NESI.22", "NE1040.40", "NE1040.45", "NE1040.64"])).toEqual(lines(golden("ne-joint-children"), ["NESI.22", "NE1040.40", "NE1040.45", "NE1040.64"]));
    const left = blockers(input).p1;
    const answered = blockers(golden("ne-joint-children")).p1!;
    for (const id of refusalIds) {
      const ask = rules.questions.get(id)!.ask;
      expect(left, id).toContain(`Not answered yet: ${ask}.`);
      expect(left, id).toContain(`Spouse: not answered yet: ${ask}.`);
      expect(answered.filter((text) => text.includes(ask)), id).toEqual([]);
    }
  });

  // Schedule I lines 1 and 2 (Taxi Lead's option A, 2026-12-30; tax check SUG-12818's addendum): Nebraska's own bonds on
  // line 2, the territories' left off line 1 with a statement, and parts over a person's own tax-exempt interest refused.
  describe("tax-exempt bond interest: Nebraska's on line 2, the territories' off Schedule I", () => {
    const OVER = "The parts of your tax-exempt interest you entered as from Nebraska's bonds and from U.S. territories' bonds add up to more than your tax-exempt interest (Form 1099-INT, box 8, and Form 1099-DIV, box 12): correct them on Income";
    const SPOUSE_OVER = "The parts of your spouse's tax-exempt interest entered as from Nebraska's bonds and from U.S. territories' bonds add up to more than your spouse's tax-exempt interest (Form 1099-INT, box 8, and Form 1099-DIV, box 12): correct them on Income, on your spouse's return";
    const toAdd = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId);

    it("asks Nebraska's own bonds, then the territories', each of a person with tax-exempt interest only", () => {
      const own = rules.questions.get("neExemptBondInterest")!;
      expect(own.ask).toContain("the part from bonds of Nebraska or its cities, counties and districts");
      expect(own.help).toContain("Interest from the bonds of U.S. territories is asked next.");
      expect(own.help).not.toMatch(/Puerto Rico|Guam/);
      // N4: Taxi doesn't take off the expenses of holding other states' bonds, and says so; W1 (tax check SUG-12942):
      // Nebraska takes off only the expenses of earning the interest, and only for a federal itemizer.
      expect(own.help).toContain("Taxi adds all of it, so it doesn't take off such expenses");
      expect(own.help).toContain("If you itemize on your federal return, Nebraska lets you take off the expenses of earning that interest that your federal return didn't allow");
      expect(own.help).not.toContain("loan");
      const territories = rules.questions.get("neExemptBondInterestTerritories")!;
      for (const territory of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) expect(territories.ask).toContain(territory);
      expect(territories.default).toBe("0");
      expect([...rules.questions.keys()].indexOf("neExemptBondInterestTerritories")).toBe([...rules.questions.keys()].indexOf("neExemptBondInterest") + 1);
      for (const id of ["neExemptBondInterest", "neExemptBondInterestTerritories"]) {
        expect(asked(golden("ne-senior-bond-interest")), id).toContain(id);
        expect(asked(golden("ne-single-wages-interest")), id).not.toContain(id);
        // On a joint return, each spouse with their own tax-exempt interest answers their own.
        expect(asked(golden("ne-territory-bond-interest-joint"), "p2"), id).toContain(id);
        expect(asked(golden("ne-joint-children"), "p2"), id).not.toContain(id);
      }
    });

    it("leaves out a spouse's answer without tax-exempt interest of their own", () => {
      const stale = golden("ne-joint-children", { p2: { neExemptBondInterestTerritories: "500", neExemptBondInterest: "500" } });
      expect(lines(stale, ["NE.territoryInterest", "NESI.1", "NESI.2", "NESCOPE.return"])).toEqual(["0", "0", "0", "0"]);
      expect(unhandled(stale)).toEqual([]);
    });

    it("refuses parts over the person's own tax-exempt interest, in cents before any rounding, once, and stops the printing", () => {
      // $3,000 of tax-exempt interest (ne-territory-bond-interest): $400 and $2,600 is all of it; one cent more isn't.
      expect(unhandled(golden("ne-territory-bond-interest", { p1: { neExemptBondInterestTerritories: "2600" } }))).toEqual([]);
      const over = golden("ne-territory-bond-interest", { p1: { neExemptBondInterestTerritories: "2600.01" } });
      expect(unhandled(over)).toEqual([OVER]);
      expect(blockers(over).p1).toContain(OVER);
      const evaluation = new Evaluation(rules, over);
      for (const each of NEBRASKA_LINES) expect(evaluation.line("p1", each).value, each).toBeNull();
      expect(toAdd(over).map((each) => each.form)).not.toEqual(expect.arrayContaining([expect.stringContaining("Nebraska Schedule I, line 1")]));
    });

    it("refuses the spouse's over-entry on a joint return, in the spouse's words, though the couple's interest would cover it", () => {
      // Riya has $1,200 of tax-exempt interest; Chris's $2,500.40 would cover a joint cap, but not Riya's own.
      const over = golden("ne-territory-bond-interest-joint", { p2: { neExemptBondInterestTerritories: "800" } });
      expect(unhandled(over)).toEqual([SPOUSE_OVER]);
      expect(blockers(over).p1).toContain(SPOUSE_OVER);
      expect(line(new Evaluation(rules, over), "NE1040.64")).toBeNull();
      // Each spouse's own: the person preparing's over-entry is in their words.
      expect(unhandled(golden("ne-territory-bond-interest-joint", { p1: { neExemptBondInterest: "1500" } }))).toEqual([OVER]);
    });

    it("prints the statement for Schedule I, line 1, attached to Schedule I, or to Form 1040N when there is none, and asks for the obligations' names", () => {
      const statement = (input: EngineInput) => toAdd(input).filter((each) => each.form.startsWith("A statement for Nebraska Schedule I, line 1"));
      const [joint] = statement(golden("ne-territory-bond-interest-joint"));
      expect(joint!.form).toBe("A statement for Nebraska Schedule I, line 1, attached to Schedule I");
      expect(joint!.why).toContain(
        'Federal Form 1040, line 2a (tax-exempt interest): $3,700.40. Less interest on obligations of U.S. territories included in it: $1,300.90. Nebraska Schedule I, line 1: $2,399.50, rounded to $2,400.00.',
      );
      expect(joint!.why).toContain("Obligations (name each, and its territory): ______________________");
      expect(joint!.why).toContain("the Northern Mariana Islands, Covenant § 607(a) (48 U.S.C. 1801 note)");
      // Only a territory's interest: no Schedule I, so the statement goes with Form 1040N.
      expect(statement(golden("ne-territory-bond-interest-not-required")).map((each) => each.form)).toEqual(["A statement for Nebraska Schedule I, line 1, attached to Form 1040N"]);
      expect(statement(golden("ne-other-state-bond-interest-required"))).toEqual([]);
      expect(statement(golden("ne-senior-bond-interest"))).toEqual([]);
      // N2: the obligations to name on Schedule I, and the territories' on the statement.
      const listNote = nebraska.notes.find((each) => each.line === "NE.listObligations")!.text;
      const territoryNote = nebraska.notes.find((each) => each.line === "NE.territoryStatement")!.text;
      // L1 (tax check SUG-12942): Taxi prints each line's total, so each obligation's amount is written with its name.
      expect(listNote).toBe(
        "Nebraska: on Schedule I, write the name and the amount of each obligation whose interest is on line 1 (lines 1a and 1b) and on line 2 (lines 2a and 2b), and of each U.S. government obligation on line 17 (lines 17a and 17b).",
      );
      expect(toDo(new Evaluation(rules, golden("ne-territory-bond-interest")))).toEqual(expect.arrayContaining([listNote, territoryNote]));
      expect(toDo(new Evaluation(rules, golden("ne-territory-bond-interest-not-required")))).toEqual([nebraska.toDo.alone, territoryNote]);
      expect(toDo(new Evaluation(rules, golden("ne-senior-bond-interest")))).toEqual(expect.arrayContaining([listNote]));
      expect(toDo(new Evaluation(rules, golden("ne-senior-bond-interest")))).not.toContain(territoryNote);
      expect(toDo(new Evaluation(rules, golden("ne-single-wages-interest")))).toEqual([nebraska.toDo.alone]);
    });

    it("asks for the obligations' names only on a Schedule I it prints", () => {
      const territoryNote = nebraska.notes.find((each) => each.line === "NE.territoryStatement")!.text;
      // All $3,000 from Nebraska's own bonds: lines 1 and 2 are $3,000, and with nothing else to adjust (Form 1040N lines
      // 12 and 13 at 0) Schedule I isn't printed, so there are no lines 1a and 2a to write on.
      const own = golden("ne-territory-bond-interest", { p1: { neExemptBondInterest: "3000", neExemptBondInterestTerritories: "0" } });
      expect(lines(own, ["NESI.1", "NESI.2", "NE1040.12", "NE1040.13"])).toEqual(["3000", "3000", "0", "0"]);
      expect(toDo(new Evaluation(rules, own))).toEqual([nebraska.toDo.alone]);
      // With a territory's bonds too, only the statement, attached to Form 1040N.
      const both = golden("ne-territory-bond-interest", { p1: { neExemptBondInterest: "1200", neExemptBondInterestTerritories: "1800" } });
      expect(lines(both, ["NESI.1", "NESI.2", "NE1040.12", "NE1040.13"])).toEqual(["1200", "1200", "0", "0"]);
      expect(toDo(new Evaluation(rules, both))).toEqual([nebraska.toDo.alone, territoryNote]);
    });

    it("names a territory's taxable bond interest, and U.S. agencies' bonds held directly, among the subtractions R-NE2 refuses", () => {
      // R1 (tax check SUG-12942): line 17 holds more than box 3 of Form 1099-INT, which is all Taxi reads there; a U.S.
      // agency's bond held directly is in box 1.
      const ask = rules.questions.get("neOtherSubtractions")!.ask;
      expect(ask).toContain("taxable interest on bonds of a U.S. territory");
      expect(ask).toContain("interest on bonds of U.S. agencies like the Federal Home Loan Banks");
      const [message] = unhandled(golden("ne-single-wages-interest", { p1: { neOtherSubtractions: true } }));
      expect(message).toContain("Nebraska Schedule I, line 17 beyond the interest in box 3 of your Forms 1099-INT, and lines 18 to 48");
      expect(message).toContain("interest on bonds of U.S. agencies such as the Federal Home Loan Banks or the Farm Credit System, taxable interest on bonds of a U.S. territory");
    });
  });

  it("takes Form 2441N line 8 from DOR's table by line 7, federal AGI in whole dollars, not the federal decimal with its cents", () => {
    // ne-care-agi-cents-edge, with $3,000 of care: AGI just over a limit rounds down onto it (tax check SUG-12818, M1).
    const at = (wages: string) => lines(withSlips(golden("ne-care-agi-cents-edge"), "W2", { "1": wages, "5": wages, "16": wages }), ["NE1040.5", "F2441.8", "NE2441N.8", "NE2441N.11"]);
    expect(at("15000.49")).toEqual(["15000", "0.49", "0.5", "1500"]);
    expect(at("15001")).toEqual(["15001", "0.49", "0.49", "1470"]);
    expect(at("23000.30")).toEqual(["23000", "0.45", "0.46", "1242"]);
    expect(at("29000.40")).toEqual(["29000", "0.42", "0.43", "387"]);
  });

  describe("Form 2441N's column (C), each person's expenses in whole dollars (tax check SUG-13019, R-1)", () => {
    /** A golden case with two children in care, each with these expenses and, with Part III, this much of a dependent care account's pay. */
    const twoInCare = (name: string, careExpenses: string, careAccountPaid?: string): EngineInput => {
      const input = golden(name);
      const child = input.family.dependants[0]!;
      const answers = { ...child.answers, careExpenses, ...(careAccountPaid ? { careAccountPaid } : {}) };
      const dependants = ["Ana", "Ben"].map((each, index) => ({ ...child, id: `d${index + 1}`, name: `${each} Vega`, birthDate: `202${index + 1}-03-03`, answers }));
      return { ...input, family: { ...input.family, dependants } };
    };

    it("adds the rounded amounts on line 3, not the total of the cents", () => {
      // ne-care-agi-22000 with $1,000.50 for each of two children: $1,001 each in column (C), line 3 $2,002 and line 10
      // 2,002 x .46 = $921; the federal line 3, $2,001, would give $920.
      const two = twoInCare("ne-care-agi-22000", "1000.50");
      expect(lines(two, ["F2441.3", "NE.careExpenses", "NE2441N.3", "NE2441N.6", "NE2441N.8", "NE2441N.10", "NE2441N.11", "NE1040.42"])).toEqual(["2001", "2002", "2002", "2002", "0.46", "921", "921", "921"]);
      expect(two.family.dependants.map((each) => new Evaluation(rules, two).line(each.id, "DEP.neCareExpenses").value?.toString())).toEqual(["1001", "1001"]);
      // Up to the $6,000 limit for two or more persons.
      expect(lines(twoInCare("ne-care-agi-22000", "3500.50"), ["NE2441N.3", "NE2441N.6"])).toEqual(["6000", "6000"]);
    });

    it("adds them without the benefits on Part III's line 32, and enters line 33 on line 3", () => {
      // ne-care-agi-22001 with $2,000.50 for each of two children and $1,000 of benefits, all excluded, $500 paid for each:
      // $1,501 each in column (C), line 32 $3,002 (the federal line 30, $3,001), line 33 the smaller of it and line 31's
      // $5,000, on line 3; line 10 3,002 x .46 = $1,381 and line 11 1,381 x .90 = $1,243.
      const input = twoInCare("ne-care-agi-22001", "2000.50", "500");
      const benefits = { ...input, answers: { ...input.answers, p1: { ...input.answers.p1, careBenefitsOverPlanOrInWages: false } }, slips: input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "10": "1000" } } : slip)) };
      expect(lines(benefits, ["US.carePartIII", "F2441.30", "NE.careExpenses", "NE2441N.3", "NE2441N.6", "NE2441N.10", "NE2441N.11"])).toEqual(["1", "3001", "3002", "3002", "3002", "1381", "1243"]);
    });
  });

  it("tells a couple filing jointly to enter a parcel's tax and a Form 7203 credit once, as lines 45 and 48 add both spouses' answers", () => {
    const [both] = lines(golden("ne-joint-children"), ["NE1040.45"]);
    expect(lines(golden("ne-joint-children", { p2: { nePropertyTaxCredit: "300" } }), ["NE1040.45"])).toEqual([String(Number(both) + 300)]);
    expect(rules.questions.get("nePropertyTaxCredit")!.help).toMatch(/On a joint return, each of you enters your own parcels: a parcel you own together, only one of you\./);
    expect(lines(golden("ne-joint-children", { p2: { neChildCareTaxCredit: "500" } }), ["NE1040.48"])).toEqual(["1500"]);
    expect(rules.questions.get("neChildCareTaxCredit")!.help).toMatch(/On a joint return, only the spouse whose Form 7203 it is enters it\./);
  });

  it("caps NEST contributions at $5,000 on a separate return", () => {
    expect(lines(golden("ne-married-filing-separately", { p2: { neCollegeSavings: "7000" } }), ["NESI.22"], "p2")).toEqual(["5000"]);
    expect(lines(golden("ne-joint-children"), ["NESI.22"])).toEqual(["10000"]);
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where to mail it", () => {
    expect(toDo(new Evaluation(rules, golden("ne-single-wages-interest")))[0]).toBe(nebraska.toDo.alone);
    expect(toDo(new Evaluation(rules, golden("ne-joint-children")))[0]).toBe(nebraska.toDo.joint);
    for (const text of [nebraska.toDo.alone, nebraska.toDo.joint, nebraska.mail, nebraska.finish, nebraska.disclosures ?? ""]) expect(text).not.toMatch(/[{}]/);
    expect(nebraska.mail).toContain("April 15, 2027");
    for (const box of ["PO Box 98912, Lincoln NE 68509-8912", "PO Box 98934, Lincoln NE 68509-8934", "PO Box 98903, Lincoln NE 68509-8903", "Form 1040N-V", "less than $2", "Form 4868N"]) {
      expect(nebraska.mail).toContain(box);
    }
    for (const text of [nebraska.toDo.alone, nebraska.toDo.joint]) {
      for (const each of ["high school district code", "certificate number of your Form 7203", "Form PTC", "Social Security"]) expect(text).toContain(each);
    }
    expect(nebraska.disclosures).toContain("Nebraska Form 3, the Individual Use Tax Return");
    // Form 2441N's Parts I and II, with the refundable care credit only: from the care entered in Taxi, as the federal Form
    // 2441 prints only with a federal credit or Part III (tax check SUG-13019, O8-1).
    const note = nebraska.notes.find((each) => each.line === "NE.careRefundable")!.text;
    for (const each of ["\"Tax-Exempt\"", "the total paid to them in 2026, with what your employer paid them for you", "Yes when Taxi filled in Part III", "the care you entered for them in Taxi or, when Taxi filled in Part III, their amount in column (d)"]) expect(note).toContain(each);
    expect(note).not.toContain("as on your federal Form 2441");
    expect(toDo(new Evaluation(rules, golden("ne-care-agi-22000")))).toContain(note);
    expect(toDo(new Evaluation(rules, golden("ne-care-agi-29001")))).not.toContain(note);
  });
});
