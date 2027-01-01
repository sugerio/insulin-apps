import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The two amounts asked about box 2a of a Form 1099-R with code G (incident SUG-8916 D3; Chengjun Yuan's answer to card
// 7351a7ae, 2026-12-25): New York's line 26 part, from a government plan whose pension line 26 subtracts
// (nyGovernmentRothRollover; TSB-A-09(9)I, TSB-A-24(4)I; SUG-10318), and the part rolled into a Roth IRA,
// which the Roth IRA modified AGI leaves out (rothIraRollover; Pub. 590-A, Worksheet 2-1, line 2). Each is asked only
// where it changes the return, has no default (a blank is never 0), is capped at the person's taxable code G, and works
// the same in 2025 and 2026, which share the rules. The golden cases (us-2026 rollover-code-g-*.json, roth-magi-*.json)
// match the lines to the cent; these check who is asked, a blank against a 0, the caps and both spouses.

const golden = (name: string) =>
  goldenInput(`us-2026/${name}`);

type Answers = Record<string, string | boolean | undefined>;
type SlipBoxes = Record<string, string>;

/**
 * A 2026 input as the given year's: 2025's Form 1099-R has its code in box 7, 2025 asks whether they lived in New York
 * all year as New York's own question (2026 as the shared livedInStateAllYear), and its rules don't ask 2026's questions.
 */
function inYear(rules: RuleSet, input: EngineInput): EngineInput {
  const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
  copy.year = rules.year;
  if (rules.year === 2025) {
    for (const answers of Object.values(copy.answers) as Record<string, unknown>[]) {
      if ("livedInStateAllYear" in answers) answers.livedInNewYorkAllYear = answers.livedInStateAllYear;
    }
    for (const slip of copy.slips) {
      if ((slip.type === "R" || slip.type === "RIRA") && "7A" in slip.boxes) {
        slip.boxes = Object.fromEntries(Object.entries(slip.boxes).map(([box, amount]) => [box === "7A" ? "7" : box, amount]));
      }
    }
  }
  for (const answers of Object.values(copy.answers)) for (const id of Object.keys(answers)) if (!rules.questions.has(id)) delete answers[id];
  return copy;
}

function answering(input: EngineInput, personId: string, answers: Answers): EngineInput {
  const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
  const mine = { ...copy.answers[personId] } as Record<string, unknown>;
  for (const [id, answer] of Object.entries(answers)) {
    if (answer === undefined) delete mine[id];
    else mine[id] = answer;
  }
  copy.answers[personId] = mine as EngineInput["answers"][string];
  return copy;
}

function withSlip(input: EngineInput, person: string, type: "R" | "RIRA" | "W2", issuer: string, boxes: SlipBoxes): EngineInput {
  const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
  copy.slips.push({ id: `${person}-${type}-${copy.slips.length}`, person, type, issuer, boxes });
  return copy;
}

/** The input with a spouse, Sam, filing jointly or separately: each with their own answers (the same as Alex's to start). */
function married(rules: RuleSet, input: EngineInput, filingStatus: "joint" | "separate", spouse: Answers = {}): EngineInput {
  const copy = JSON.parse(JSON.stringify(input)) as EngineInput;
  const self = copy.people[0]!;
  copy.people.push({ id: "p2", name: "Sam Park", role: "spouse", birthDate: self.birthDate, province: self.province, residentAllYear: true });
  copy.family = { ...copy.family, maritalStatus: "married", filingStatus };
  // Married, with no community property (asked of married people).
  for (const id of ["livedInCommunityState", "spouseLivedInCommunityState", "heldCommunityProperty", "earlierMarriageInCommunityState", "partnerNotMarried"]) {
    if (rules.questions.has(id)) copy.answers.p1 = { ...copy.answers.p1, [id]: false };
  }
  copy.answers.p2 = { ...copy.answers.p1 };
  return answering(copy, "p2", spouse);
}

for (const rules of [rulesFor("us", 2025)!, rulesFor("us", 2026)!]) {
  const year = rules.year;
  const evaluation = (input: EngineInput) => new Evaluation(rules, input);
  const person = (input: EngineInput, personId = "p1") => evaluation(input).result().people.find((each) => each.personId === personId)!;
  const missing = (input: EngineInput, personId = "p1") => person(input, personId).missing.map((each) => each.question);
  const value = (input: EngineInput, id: string, personId = "p1") => evaluation(input).line(personId, id).value?.toString() ?? null;
  const status = (input: EngineInput, id: string, personId = "p1") => evaluation(input).line(personId, id).status;
  const values = (input: EngineInput, ids: string[], personId = "p1") => Object.fromEntries(ids.map((id) => [id, value(input, id, personId)]));
  const asked = (input: EngineInput, question: string, personId = "p1") => person(input, personId).questions.includes(question);
  /** The Roth phase-out start for a single filer (Notice 2025-67 for 2026; Pub. 590-A (2025), Table 2-1). */
  const singleStart = year === 2025 ? 150000 : 153000;
  /** A Form 1099-R's boxes, its code in box 7a (box 7 in 2025). */
  const r = (gross: string, taxable: string, code: string): SlipBoxes => ({ 1: gross, "2A": taxable, [year === 2025 ? "7" : "7A"]: code });

  describe(`New York's line 26 for a government plan's code G, ${year}`, () => {
    // Case A1: single, 62, in Albany, $70,000 of wages; the Thrift Savings Plan rolled $20,000 into a Roth IRA (code G) and
    // a private pension paid $8,000 (code 7).
    const a1 = inYear(rules, golden("rollover-code-g-government-plan-new-york"));
    const saved = answering(a1, "p1", { nyGovernmentRothRollover: undefined });
    const lines = ["IT201.10", "IT201.26", "IT201.29", "IT201.33"];

    it("is an amount on Income with no default, required, so a return saved before it was asked has it still to answer", () => {
      const question = rules.questions.get("nyGovernmentRothRollover")!;
      expect([question.type, question.module, question.default, question.required]).toEqual(["money", "income", undefined, true]);
      // Saved before this answer existed: it is the only thing missing, line 26 isn't worked out and nothing prints, and
      // the federal return is as it was.
      expect(missing(saved)).toEqual(["nyGovernmentRothRollover"]);
      expect([value(saved, "IT201.26"), status(saved, "IT201.26"), value(saved, "IT201.33")]).toEqual([null, "missing", null]);
      expect([value(saved, "F1040.5b"), value(saved, "F1040.37"), status(saved, "F1040.37")]).toEqual(["28000", value(a1, "F1040.37"), "complete"]);
      expect(person(saved).unhandled).toEqual([]);
    });

    it("keeps a blank unanswered and a 0 as 0, caps the amount at the person's taxable code G, and counts a negative as 0", () => {
      expect(values(answering(a1, "p1", { nyGovernmentRothRollover: "0" }), lines)).toEqual({ "IT201.10": "28000", "IT201.26": "0", "IT201.29": "8000", "IT201.33": "90000" });
      expect(missing(answering(a1, "p1", { nyGovernmentRothRollover: "0" }))).toEqual([]);
      expect(values(a1, lines)).toEqual({ "IT201.10": "28000", "IT201.26": "20000", "IT201.29": "8000", "IT201.33": "70000" });
      expect(value(answering(a1, "p1", { nyGovernmentRothRollover: "25000" }), "IT201.26")).toBe("20000");
      expect(value(answering(a1, "p1", { nyGovernmentRothRollover: "-500" }), "IT201.26")).toBe("0");
      expect(value(answering(a1, "p1", { nyGovernmentRothRollover: "12500.50" }), "NYS.ownGovernmentRothRollover")).toBe("12500.5");
    });

    it("adds to the government pension answer without overlap, each in its own pool, and leaves line 29 as it was", () => {
      // Case A3: a $26,000 federal pension (code 7) answered for line 26, the TSP's $20,000 code G answered here, and a
      // $4,000 IRA distribution: line 26 is their sum, and line 29 keeps the IRA's $4,000 for a filer 59½ or older.
      const a3 = inYear(rules, golden("rollover-code-g-government-plan-and-pension-new-york"));
      expect(values(a3, ["NYS.ownGovernmentPension", "NYS.ownGovernmentRothRollover", "IT201.26", "IT201.29"])).toEqual({
        "NYS.ownGovernmentPension": "26000",
        "NYS.ownGovernmentRothRollover": "20000",
        "IT201.26": "46000",
        "IT201.29": "4000",
      });
      expect(value(answering(a3, "p1", { nyGovernmentRothRollover: "0" }), "IT201.29")).toBe("4000");
      // The government pension answer counts only the pool without code G: answered as if it held the TSP's $20,000 too,
      // it is capped at the $30,000 of code 7, and the code G part is only this answer's.
      const both = answering(a3, "p1", { nyGovernmentPension: "46000" });
      expect(values(both, ["NYS.ownGovernmentPension", "IT201.26", "IT201.29"])).toEqual({ "NYS.ownGovernmentPension": "30000", "IT201.26": "50000", "IT201.29": "0" });
    });

    it("is asked for a private plan's code G too, as the slip doesn't say whose plan it is: 0 leaves line 26 to the pension", () => {
      // Case A2: a private 401(k)'s $20,000 to a Roth IRA, beside a $30,000 New York State pension.
      const a2 = inYear(rules, golden("rollover-code-g-new-york-government-pension"));
      expect(values(a2, ["IT201.26", "IT201.29", "IT201.33"])).toEqual({ "IT201.26": "30000", "IT201.29": "0", "IT201.33": "90000" });
      expect(missing(answering(a2, "p1", { nyGovernmentRothRollover: undefined }))).toEqual(["nyGovernmentRothRollover"]);
    });

    it("names every kind of plan line 26 subtracts, as someone with only code G is never asked the government pension", () => {
      // The tax check SUG-10318: a public authority's plan, a U.S. territory's, the District of Columbia's and a plan the
      // Tax Department lists count, as New York's and the federal government's do. Without Pension Co's code 7,
      // NYS.ownRetirementIncome is 0, so nyGovernmentPension isn't asked and can't name them.
      const onlyCodeG = { ...a1, slips: a1.slips.filter((slip) => slip.issuer !== "Pension Co") };
      expect([asked(onlyCodeG, "nyGovernmentRothRollover"), asked(onlyCodeG, "nyGovernmentPension")]).toEqual([true, false]);
      const { ask, help } = rules.questions.get("nyGovernmentRothRollover")!;
      for (const plan of ["New York State", "New York local government", "federal government", "U.S. territory", "District of Columbia"]) expect(ask).toContain(plan);
      for (const plan of ["certain public authorities", "Thrift Savings Plan", "territory or possession", "District of Columbia", "lists as a New York local government plan", "nonemployee spouse"]) {
        expect(help).toContain(plan);
      }
      expect(`${ask} ${help}`).not.toMatch(/pension above/);
    });

    it("counts an in-plan Roth rollover and a code G on an IRA's Form 1099-R in the cap, and moves no federal line", () => {
      // The TSP's $20,000 and an IRA's Form 1099-R with code G and a $3,000 taxable amount: the cap is $23,000.
      const mixed = withSlip(answering(a1, "p1", { hasIraDistribution: true, iraBasis: false, earlyException: false, nyGovernmentRothRollover: "30000" }), "p1", "RIRA", "IRA Co", r("3000", "3000", "G"));
      expect(values(mixed, ["US.ownRothRolloverTaxable", "NYS.ownGovernmentRothRollover", "IT201.26"])).toEqual({
        "US.ownRothRolloverTaxable": "23000",
        "NYS.ownGovernmentRothRollover": "23000",
        "IT201.26": "23000",
      });
      const federal = ["F1040.4b", "F1040.5b", "F1040.11a", "US.iraMagi", "F1040.37"];
      expect(values(mixed, federal)).toEqual(values(answering(mixed, "p1", { nyGovernmentRothRollover: "0" }), federal));
    });

    it("works out each spouse's own amount on a joint return, capped at their own code G", () => {
      // Alex's TSP rolled $20,000 into a Roth IRA; Sam's federal plan, $10,000 into a Roth account in the plan (an in-plan
      // Roth rollover, which counts). Alex answers $25,000 (capped at $20,000): Sam's code G doesn't raise Alex's cap.
      const joint = withSlip(
        married(rules, answering(a1, "p1", { nyGovernmentRothRollover: "25000" }), "joint", { nyGovernmentRothRollover: "6000", hasWages: false, hasPension: true }),
        "p2",
        "R",
        "Federal Plan",
        r("10000", "10000", "G"),
      );
      expect(missing(joint, "p2")).toEqual([]);
      expect([value(joint, "NYS.ownGovernmentRothRollover"), value(joint, "NYS.ownGovernmentRothRollover", "p2"), value(joint, "IT201.26")]).toEqual(["20000", "6000", "26000"]);
      // Sam's answer is asked of Sam: unanswered, the joint return waits for it.
      expect(missing(answering(joint, "p2", { nyGovernmentRothRollover: undefined }), "p2")).toEqual(["nyGovernmentRothRollover"]);
      // Line 29 stays each spouse's own: Alex's $8,000 private pension.
      expect(value(joint, "IT201.29")).toBe("8000");
    });

    it("isn't asked without a New York return or without taxable code G, and an answer left there changes nothing", () => {
      // Moved to Florida, with no New York wages: no New York return reads it. (With a New York W-2, a Floridian files New
      // York's nonresident Form IT-203, whose Federal amount column reads it: SUG-12313.)
      const florida = JSON.parse(JSON.stringify(a1)) as EngineInput;
      florida.people[0]!.province = "FL";
      florida.slips = florida.slips.filter((slip) => !(slip.type === "W2" && slip.boxes["15"] === "NY"));
      expect(asked(florida, "nyGovernmentRothRollover")).toBe(false);
      // Without the New York W-2 the income is low enough for the saver's credit to ask its question (Form 8880).
      expect(missing(answering(florida, "p1", { nyGovernmentRothRollover: undefined, hasSaverContributions: false }))).toEqual([]);
      // No code G: the pension alone. A stale answer changes no line.
      const noCodeG = { ...a1, slips: a1.slips.filter((slip) => slip.issuer !== "Thrift Savings Plan") };
      expect(asked(noCodeG, "nyGovernmentRothRollover")).toBe(false);
      expect(missing(answering(noCodeG, "p1", { nyGovernmentRothRollover: undefined }))).toEqual([]);
      expect(values(noCodeG, lines)).toEqual(values(answering(noCodeG, "p1", { nyGovernmentRothRollover: undefined }), lines));
      // Code G with box 2a 0 (a rollover to a traditional IRA): nothing taxable, nothing asked.
      const notTaxable = { ...a1, slips: a1.slips.map((slip) => (slip.issuer === "Thrift Savings Plan" ? { ...slip, boxes: { ...slip.boxes, "2A": "0" } } : slip)) };
      expect(asked(notTaxable, "nyGovernmentRothRollover")).toBe(false);
    });
  });

  describe(`the Roth IRA modified AGI without a code G rollover to a Roth IRA, ${year}`, () => {
    // Case A: single, 40, $60,000 of wages; a 401(k) rolled $100,000 into a Roth IRA (code G); $3,000 to a traditional
    // IRA and $4,000 to a Roth IRA.
    const a = inYear(rules, golden("roth-magi-rollover-to-roth-ira"));
    const saved = answering(a, "p1", { rothIraRollover: undefined });
    /** $60,000 of wages less `below` and a 401(k)'s $100,000 code G, with $4,000 to a Roth IRA and no traditional IRA. */
    const near = (below: number) => {
      const input = answering(a, "p1", { hasIraContribution: false, iraContribution: undefined, rothIraRollover: "1" });
      const wages = String(singleStart - 100000 + below);
      input.slips[0]!.boxes = { ...input.slips[0]!.boxes, 1: wages, 5: wages };
      return input;
    };

    it("is an amount with no default, required, so a return saved before it was asked has it still to answer", () => {
      const question = rules.questions.get("rothIraRollover")!;
      expect([question.type, question.module, question.default, question.required]).toEqual(["money", "deductions", undefined, true]);
      expect(missing(saved)).toEqual(["rothIraRollover"]);
      expect([value(saved, "US.rothMagi"), status(saved, "F1040.24"), value(saved, "F1040.37")]).toEqual([null, "missing", null]);
      // Everything before the Roth limit is worked out as before: the federal income, the traditional IRA's modified AGI.
      expect(values(saved, ["F1040.5b", "F1040.11a", "US.iraMagi", "S1.20", "US.rothMagiBefore"])).toEqual({
        "F1040.5b": "100000",
        "F1040.11a": "160000",
        "US.iraMagi": "160000",
        "S1.20": "0",
        "US.rothMagiBefore": "160000",
      });
      expect(person(saved).unhandled).toEqual([]);
    });

    it("keeps a blank unanswered and a 0 as 0, caps the amount at the person's taxable code G, and counts a negative as 0", () => {
      const magi = (answer: string) => value(answering(a, "p1", { rothIraRollover: answer }), "US.rothMagi");
      expect([magi("0"), magi("100000"), magi("150000"), magi("-5"), magi("40000.25")]).toEqual(["160000", "60000", "60000", "160000", "119999.75"]);
      expect(person(answering(a, "p1", { rothIraRollover: "0" })).unhandled).toHaveLength(1);
      expect(person(a).unhandled).toEqual([]);
      expect(status(a, "F1040.37")).toBe("complete");
    });

    it("is asked only over the phase-out start before it: not at the start or under, and an answer can bring it under", () => {
      expect([asked(near(0), "rothIraRollover"), asked(near(-1), "rothIraRollover"), asked(near(1), "rothIraRollover")]).toEqual([false, false, true]);
      expect([value(near(0), "US.rothMagiBefore"), value(near(0), "US.rothMagi")]).toEqual([String(singleStart), String(singleStart)]);
      expect(missing(answering(near(0), "p1", { rothIraRollover: undefined }))).toEqual([]);
      expect(missing(answering(near(1), "p1", { rothIraRollover: undefined }))).toEqual(["rothIraRollover"]);
      // $1 over, and $1 of it to a Roth IRA: at the start, the contribution stands; answered 0, it is refused.
      expect([value(near(1), "US.rothMagi"), person(near(1)).unhandled]).toEqual([String(singleStart), []]);
      expect(person(answering(near(1), "p1", { rothIraRollover: "0" })).unhandled).toHaveLength(1);
    });

    it("isn't asked without a Roth contribution, without taxable code G or under the start, and an answer left there changes nothing", () => {
      const noRoth = answering(a, "p1", { hasRothContribution: false, hasSaverContributions: false, rothContribution: undefined });
      const noCodeG = { ...a, slips: a.slips.filter((slip) => slip.type !== "R") };
      const under = near(-1000);
      for (const input of [noRoth, noCodeG, under]) {
        expect(asked(input, "rothIraRollover")).toBe(false);
        expect(missing(answering(input, "p1", { rothIraRollover: undefined }))).toEqual([]);
        expect(value(input, "US.rothMagi")).toBe(value(input, "US.rothMagiBefore"));
      }
      expect(value(noRoth, "US.ownRothIraRollover")).toBe("0");
    });

    it("waits for the Roth contribution before asking it, and isn't asked for code G with box 2a 0", () => {
      // Saved before the Roth IRA question too: that is what is missing, not this amount, until a Yes and its amount say a
      // Roth contribution is on the return.
      const before = answering(a, "p1", { hasRothContribution: undefined, rothContribution: undefined, rothIraRollover: undefined });
      expect(missing(before)).toEqual(["hasRothContribution"]);
      expect(asked(before, "rothIraRollover")).toBe(false);
      expect(missing(answering(before, "p1", { hasRothContribution: true }))).toEqual(["rothContribution"]);
      expect(missing(answering(before, "p1", { hasRothContribution: true, rothContribution: "4000" }))).toEqual(["rothIraRollover"]);
      // A direct rollover to a traditional IRA (box 2a 0): nothing taxable, nothing asked, and the $60,000 is the modified AGI.
      const notTaxable = answering({ ...a, slips: a.slips.map((slip) => (slip.type === "R" ? { ...slip, boxes: { ...slip.boxes, "2A": "0" } } : slip)) }, "p1", { rothIraRollover: undefined });
      expect([asked(notTaxable, "rothIraRollover"), missing(notTaxable), value(notTaxable, "US.rothMagi")]).toEqual([false, [], "60000"]);
    });

    it("leaves Form 1040's lines and the traditional IRA's modified AGI alone, with R and IRA code G slips together", () => {
      // A second 1099-R from the same plan, an in-plan Roth rollover of $20,000, and an IRA's code G with $5,000 taxable: the
      // cap is $125,000. Only the Roth modified AGI moves.
      const mixed = withSlip(withSlip(answering(a, "p1", { hasIraDistribution: true, iraBasis: false, earlyException: false }), "p1", "R", "Old Employer 401k", r("20000", "20000", "G")), "p1", "RIRA", "IRA Co", r("5000", "5000", "G"));
      const federal = ["F1040.4b", "F1040.5b", "F1040.9", "F1040.11a", "US.iraMagi", "S1.20", "US.ownIraNondeductible"];
      const full = answering(mixed, "p1", { rothIraRollover: "200000" });
      expect(values(full, ["US.ownRothRolloverTaxable", "US.ownRothIraRollover", "US.rothMagi"])).toEqual({
        "US.ownRothRolloverTaxable": "125000",
        "US.ownRothIraRollover": "125000",
        "US.rothMagi": "60000",
      });
      expect(values(full, federal)).toEqual(values(answering(mixed, "p1", { rothIraRollover: "0" }), federal));
      // The in-plan Roth rollover alone is left in when only the $100,000 to a Roth IRA is answered.
      expect(value(answering(mixed, "p1", { rothIraRollover: "100000" }), "US.rothMagi")).toBe("85000");
    });

    it("subtracts both spouses' answers on a joint return, each asked of the spouse with code G, whoever contributes to a Roth IRA", () => {
      // Jointly: $60,000 of Alex's wages and Alex's $100,000 code G; Sam earns $90,000 and has a plan's $30,000 code G.
      // Joint modified AGI $280,000, over $242,000 (2026) or $236,000 (2025).
      const joint = withSlip(
        withSlip(married(rules, a, "joint", { rothIraRollover: "30000", hasIraContribution: false, iraContribution: undefined, hasRothContribution: false, hasSaverContributions: false, rothContribution: undefined }), "p2", "W2", "Sam Co", { 1: "90000", 2: "9000", 4: "5580", 5: "90000", 6: "1305" }),
        "p2",
        "R",
        "Sam Plan",
        r("30000", "30000", "G"),
      );
      expect(missing(joint)).toEqual([]);
      expect(missing(joint, "p2")).toEqual([]);
      expect(values(joint, ["US.rothMagiBefore", "US.ownRothIraRollover", "US.rothIraRollover", "US.rothMagi"])).toEqual({
        "US.rothMagiBefore": "280000",
        "US.ownRothIraRollover": "100000",
        "US.rothIraRollover": "130000",
        "US.rothMagi": "150000",
      });
      expect(value(joint, "US.ownRothIraRollover", "p2")).toBe("30000");
      // Only Sam, who has no code G, contributes to a Roth IRA: Alex's answer is still asked and subtracted.
      const samOnly = answering(
        answering(withSlip(married(rules, a, "joint", { hasIraContribution: false, iraContribution: undefined }), "p2", "W2", "Sam Co", { 1: "90000", 2: "9000", 4: "5580", 5: "90000", 6: "1305" }), "p1", { hasRothContribution: false, hasSaverContributions: false, rothContribution: undefined }),
        "p2",
        { rothIraRollover: undefined },
      );
      expect(missing(answering(samOnly, "p1", { rothIraRollover: undefined }))).toEqual(["rothIraRollover"]);
      expect(asked(samOnly, "rothIraRollover", "p2")).toBe(false);
      expect([value(samOnly, "US.rothMagiBefore"), value(samOnly, "US.rothMagi"), person(samOnly).unhandled]).toEqual(["250000", "150000", []]);
    });

    it("says in the refusal what the answers left out, when only the spouse has code G and the other contributes", () => {
      // Jointly: Alex earns $60,000, has no Form 1099-R and puts $4,000 into a Roth IRA; Sam earns $90,000 and a plan rolled
      // $130,000 over (code G), $10,000 of it into a Roth IRA. $280,000 less $10,000 is still over the joint start.
      const jointStart = year === 2025 ? "$236,000.00" : "$242,000.00";
      const input = withSlip(
        withSlip(married(rules, { ...a, slips: a.slips.filter((slip) => slip.type !== "R") }, "joint", { rothIraRollover: "10000", hasIraContribution: false, iraContribution: undefined, hasRothContribution: false, hasSaverContributions: false, rothContribution: undefined }), "p2", "W2", "Sam Co", { 1: "90000", 2: "9000", 4: "5580", 5: "90000", 6: "1305" }),
        "p2",
        "R",
        "Sam Plan",
        r("130000", "130000", "G"),
      );
      expect([asked(input, "rothIraRollover"), asked(input, "rothIraRollover", "p2")]).toEqual([false, true]);
      expect(missing(answering(input, "p2", { rothIraRollover: undefined }), "p2")).toEqual(["rothIraRollover"]);
      expect([value(input, "US.rothMagiBefore"), value(input, "US.rothMagi")]).toEqual(["280000", "270000"]);
      expect(person(input).unhandled).toHaveLength(1);
      expect(person(input).unhandled[0]).toContain(
        `Your modified AGI for Roth IRA contributions, $270,000.00 (after leaving out the $10,000.00 of Form 1099-R box 2a with code G that your answers say went into a Roth IRA, which Pub. 590-A, Worksheet 2-1, line 2, subtracts), is over ${jointStart}, where the Roth IRA limit for ${year} starts to be reduced`,
      );
      expect(person(input).unhandled[0]).toContain("part of your Roth IRA contributions may still be allowed");
    });

    it("never subtracts the other spouse's answer filing separately", () => {
      // Separately, having lived apart all year (the single start): Alex's $100,000 and Sam's own $100,000 code G, each
      // answered in full. Alex's modified AGI leaves out Alex's answer only.
      const separate = answering(married(rules, a, "separate", { rothIraRollover: "100000" }), "p1", { livedApartAllYear: true });
      separate.answers.p2 = { ...separate.answers.p2, livedApartAllYear: true };
      separate.slips.push(...separate.slips.filter((slip) => slip.person === "p1").map((slip) => ({ ...slip, id: `${slip.id}-sam`, person: "p2" })));
      expect(missing(separate)).toEqual([]);
      expect([value(separate, "US.rothMagiBefore"), value(separate, "US.rothIraRollover"), value(separate, "US.rothMagi")]).toEqual(["160000", "100000", "60000"]);
      expect(value(answering(separate, "p2", { rothIraRollover: "0" }), "US.rothMagi")).toBe("60000");
      expect(value(answering(separate, "p2", { rothIraRollover: "0" }), "US.rothMagi", "p2")).toBe("160000");
    });
  });
}
