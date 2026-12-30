import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Nebraska's 2026 resident return (rules/us/2026/states/ne/, SUG-12282, from SUG-11019's figures): what its golden cases
// don't show. Each of Nebraska's own refusals stops the printing, the person's and, on a joint return, the spouse's, and
// leaves every line of the return unworked; the filing requirement's note, at each of its thresholds; the Child Care Tax
// Credit asked only under its conditions; the spouses' returns; its questions asked only where they change the return;
// and what the worksheet leaves to do by hand.

const rules = rulesFor("us", 2026)!;
const nebraska = rules.states.find((state) => state.code === "NE")!;
type Answers = Record<string, string | boolean>;
const GOLDEN = join(APP_ROOT, "test/golden/us-2026");

interface Golden {
  input: EngineInput;
  expected: Record<string, Record<string, string | null>>;
}

const read = (name: string) => JSON.parse(readFileSync(join(GOLDEN, `${name}.json`), "utf8")) as Golden;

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
    ["R-NE2", { neOtherSubtractions: true }, "Other Nebraska subtractions (Nebraska Schedule I, lines 18 to 48 but 19, 22, 34, 35 and 41)"],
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

  it("subtracts the territories' bond interest with Nebraska's, and caps it at the tax-exempt interest", () => {
    const question = rules.questions.get("neExemptBondInterest")!;
    expect(question.ask).toContain("from bonds of Nebraska or of a U.S. territory");
    for (const territory of ["Puerto Rico", "Guam", "the U.S. Virgin Islands", "American Samoa", "the Northern Mariana Islands"]) expect(question.help).toContain(territory);
    // $300 of tax-exempt interest, $100 of it from Nebraska bonds (ne-senior-bond-interest); all of it from a territory's.
    expect(lines(golden("ne-senior-bond-interest"), ["NESI.1", "NESI.2", "NESI.3"])).toEqual(["300", "100", "200"]);
    expect(lines(golden("ne-senior-bond-interest", { p1: { neExemptBondInterest: "900" } }), ["NESI.1", "NESI.2", "NESI.3"])).toEqual(["300", "300", "0"]);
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
    // Form 2441N's Parts I and II, with the refundable care credit only.
    const note = nebraska.notes.find((each) => each.line === "NE.careRefundable")!.text;
    expect(toDo(new Evaluation(rules, golden("ne-care-agi-22000")))).toContain(note);
    expect(toDo(new Evaluation(rules, golden("ne-care-agi-29001")))).not.toContain(note);
  });
});
