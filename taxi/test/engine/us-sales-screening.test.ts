import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The sales and exchanges the US return can't report yet, named instead of left out (SUG-8974, from the 2025 audit's
// gaps schd-G4 to G7, SUG-8913): a qualified opportunity fund, a 1099-B's Ordinary, Collectibles, QOF and "loss not
// allowed" boxes and its section 1256 boxes 8 to 11, shares from an employer plan whose 1099-B cost needs correcting,
// and sales not on a broker's 1099-B. The rules are 2025's (rules/us/2025/investments.yaml), which 2026 extends; the
// cases are 2026's. Each question is asked only where its answer changes the return, and an answer to a question the
// return no longer asks changes nothing: no line, message, form to add or note.

const rules = rulesFor("us", 2026)!;
const rules2025 = rulesFor("us", 2025)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, personId: string, answers: Record<string, string | boolean>): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withBoxes = (input: EngineInput, slipId: string, boxes: Record<string, string>): EngineInput => ({
  ...input,
  slips: input.slips.map((slip) => (slip.id === slipId ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip)),
});
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const line = (input: EngineInput, id: string, personId = "p1") => person(input, personId).lines.find((each) => each.id === id)?.value ?? null;
const total = (input: EngineInput, personId = "p1") => line(input, "F1040.24", personId);
const refused = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const asked = (input: EngineInput, personId = "p1") => person(input, personId).questions;
/** Everything one return shows: its lines, what it needs, refuses and assumes, and what Finish and the worksheet name. */
const shown = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  const { lines, missing, estimates, unhandled } = evaluation.result().people.find((each) => each.personId === personId)!;
  return {
    lines,
    missing,
    estimates,
    unhandled,
    toAdd: formsToAdd(rules, evaluation, personId),
    finish: notesOf(rules, evaluation, personId, "finish"),
    worksheet: notesOf(rules, evaluation, personId, "worksheet"),
  };
};

// A deferred gain on an investment made before 2027 is included on December 31, 2026 at the latest (Notice 2026-40 §4.01, SUG-9771 P2).
const QOF = /^An investment in a qualified opportunity fund made with a deferred capital gain is reported on Form 8997, and Form 8949 takes a sale of any investment in one, a capital gain deferred by investing in one and a deferred gain included in 2026 \(for an investment made before 2027, on December 31, 2026 at the latest\)/;
const COLLECTIBLES = /^Sales of collectibles \(a 1099-B with box 3's Collectibles checked\) go on Form 8949 with code C, and a long-term gain on them can be taxed at up to 28%, through the 28% Rate Gain Worksheet/;
const COLLECTIBLES_SPOUSE = /^Your spouse's 1099-B with box 3's Collectibles checked reports sales of collectibles, which go on Form 8949 with code C, and a long-term gain on them can be taxed at up to 28%, through the 28% Rate Gain Worksheet/;
const QOF_SPOUSE = /^Your spouse's investment in a qualified opportunity fund, if made with a deferred capital gain, is reported on Form 8997, and Form 8949 takes .* a deferred gain included in 2026 \(for an investment made before 2027, on December 31, 2026 at the latest\)/;
// Any correction, not only to the cost, rules out Schedule D's lines 1a and 8a: a code in column (f) or an adjustment in column (g) (SUG-9771 P5).
const BASIS = /^A sale of shares from an employer plan, or a sale the 1099-B doesn't get right, may need a correction on Form 8949 \(a code in column \(f\) and any adjustment in column \(g\)\)/;
const BASIS_SPOUSE = /^Your spouse has a sale of shares from an employer plan, or a sale the 1099-B doesn't get right, which may need a correction on Form 8949 \(a code in column \(f\)/;
// A worthless loan or security goes on Form 8949 without being a sale (SUG-9771 P4).
const OTHER = /^Sales or exchanges not on a broker's 1099-B \(.*property destroyed, stolen or condemned\), and a worthless loan or security, go on Form 8949 and Schedule D, or on the form for each/;
const OTHER_SPOUSE = /^Your spouse has sales or exchanges not on a broker's 1099-B \(.*\), or a worthless loan or security/;

describe("the 2026 US return's sales it can't report yet", () => {
  // Single, $40,000 of wages and $120 of interest: Form 1040 line 24 is $2,635.
  const single = () => golden("single-wages-interest");
  // Married filing jointly: Omar's 1099-B summaries for box A and box D, and Lena's W-2. Line 24 is $26,525.
  const joint = () => golden("capital-gains-broker-joint");
  const omar = "p1-b-1";

  it("ask every adult about a qualified opportunity fund, refuse a Yes naming Form 8997 and Form 8949, and change nothing on No", () => {
    expect(asked(single())).toContain("qualifiedOpportunityFund");
    expect(asked(joint(), "p2")).toContain("qualifiedOpportunityFund");
    expect(total(single())).toBe("2635");
    expect(refused(single())).toEqual([]);
    const yes = withAnswers(single(), "p1", { qualifiedOpportunityFund: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(QOF)]);
    // Unanswered, the return is estimated as No and can't be printed: never a No by default.
    const unanswered = single();
    delete unanswered.answers.p1!.qualifiedOpportunityFund;
    expect(shown(unanswered).estimates.map((each) => each.question)).toContain("qualifiedOpportunityFund");
  });

  it("keep each spouse's answer to their own return when filing separately", () => {
    // Married filing separately, both returns here: line 24 is $22,469 and $4,063.
    const separate = withAnswers(golden("married-filing-separately"), "p2", { qualifiedOpportunityFund: true, hasOtherSales: true });
    expect(total(separate, "p1")).toBe("22469");
    expect(refused(separate, "p1")).toEqual([]);
    expect(total(separate, "p2")).toBeNull();
    expect(refused(separate, "p2")).toEqual([expect.stringMatching(QOF), expect.stringMatching(OTHER)]);
  });

  it("name the spouse whose fund it is on a joint return", () => {
    const theirs = withAnswers(joint(), "p2", { qualifiedOpportunityFund: true });
    expect(total(theirs)).toBeNull();
    // The joint return is the person preparing's: it says it once, as the spouse's.
    expect(refused(theirs, "p1")).toEqual([expect.stringMatching(QOF_SPOUSE)]);
    expect(refused(theirs, "p2")).toEqual([]);
  });

  it("refuse a 1099-B with box 2's Ordinary, box 3's Collectibles or QOF, or box 7 checked, each with its form, and nothing when none is", () => {
    expect(total(joint())).toBe("26525");
    const cases: [string, Record<string, string>, RegExp, RegExp][] = [
      [
        "box 2, Ordinary",
        { 2: "ORDINARY" },
        /^A 1099-B with box 2's Ordinary checked reports a gain or loss that may be ordinary income, such as interest: it goes on Form 8949/,
        /^Your spouse's 1099-B with box 2's Ordinary checked reports a gain or loss that may be ordinary income/,
      ],
      ["box 3, Collectibles", { 3: "COLLECTIBLES" }, COLLECTIBLES, COLLECTIBLES_SPOUSE],
      // Form 8997 is only for an investment made with a deferred gain (Form 8997, Definitions; SUG-9771 P2).
      [
        "box 3, QOF",
        { 3: "QOF" },
        /^A 1099-B with box 3's QOF checked reports the sale of an investment in a qualified opportunity fund, which goes on Form 8949, with Form 8997 for an investment made with a deferred gain/,
        /^Your spouse's 1099-B with box 3's QOF checked reports the sale of an investment in a qualified opportunity fund, which goes on Form 8949, with Form 8997 for an investment made with a deferred gain/,
      ],
      [
        "box 7",
        { 7: "CHECKED" },
        /^A 1099-B with box 7 checked reports proceeds from a change in a company's control or capital structure, on which you can't take a loss as the 1099-B shows it/,
        /^Your spouse's 1099-B with box 7 checked reports proceeds from a change in a company's control or capital structure/,
      ],
    ];
    for (const [what, boxes, message, spouses] of cases) {
      const input = withBoxes(joint(), omar, boxes);
      expect(total(input), what).toBeNull();
      expect(refused(input), what).toEqual([expect.stringMatching(message)]);
      // The spouse's 1099-B is named as the spouse's on the joint return.
      const theirs = { ...input, slips: input.slips.map((slip) => (slip.id === omar ? { ...slip, person: "p2" } : slip)) };
      expect(refused(theirs, "p1"), what).toEqual([expect.stringMatching(spouses)]);
    }
    // Only a long-term collectibles gain is 28% rate gain (Instructions for Schedule D, line 18): the words hold for a
    // short-term part too, which goes on Form 8949 Part I with code C (SUG-9771 P3).
    for (const part of ["A", "D"]) {
      const input = withBoxes(joint(), omar, { 3: "COLLECTIBLES", CAT: part });
      expect(refused(input), part).toEqual([expect.stringMatching(COLLECTIBLES)]);
      expect(refused(input)[0], part).not.toMatch(/Part II|their gain is taxed/);
      const theirs = { ...input, slips: input.slips.map((slip) => (slip.id === omar ? { ...slip, person: "p2" } : slip)) };
      expect(refused(theirs, "p1"), part).toEqual([expect.stringMatching(COLLECTIBLES_SPOUSE)]);
      expect(refused(theirs, "p1")[0], part).not.toMatch(/Part II|their gain is taxed/);
    }
    // A code another box holds (box 2's short-term or long-term) isn't one of its codes: Confirm refuses it, the rules don't read it.
    expect(rules.slips.get("B")!.codes).toMatchObject({ 2: ["ORDINARY"], 3: ["COLLECTIBLES", "QOF"], 7: ["CHECKED"] });
  });

  it("refuse a 1099-B's section 1256 boxes 8 to 11 when they hold an amount, as boxes this app doesn't handle", () => {
    for (const box of ["8", "9", "10", "11"]) {
      expect(rules.slips.get("B")!.boxes[box], box).toBeDefined();
      // A loss too: any amount but 0.
      for (const amount of ["6000", "-6000"]) {
        const input = withBoxes(joint(), omar, { [box]: amount });
        expect(refused(input), box).toEqual([`1099-B from Big Broker: box ${box} isn't handled by this app`]);
        // Like any box no line reads, it keeps the return from printing, and the lines stand as an estimate.
        const evaluation = new Evaluation(rules, input).result();
        const [omarsReturn, lenas] = evaluation.people;
        const year = { rules, issues: [], answers: input.answers as Record<string, Record<string, string | boolean>>, slips: [] };
        expect(printBlockers(year, omarsReturn!, { name: "Lena Reed", result: lenas!, joint: true }), box).toContainEqual({ text: `1099-B from Big Broker: box ${box} isn't handled by this app` });
      }
      // Blank on the slip, entered as 0, it changes nothing.
      expect(total(withBoxes(joint(), omar, { [box]: "0" })), box).toBe("26525");
    }
  });

  it("ask about employer plan shares and 1099-B costs that need correcting only of someone with a 1099-B summary, and refuse a Yes", () => {
    expect(asked(joint(), "p1")).toContain("brokerBasisCorrection");
    expect(asked(joint(), "p2")).not.toContain("brokerBasisCorrection");
    expect(asked(single())).not.toContain("brokerBasisCorrection");
    const yes = withAnswers(joint(), "p1", { brokerBasisCorrection: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(BASIS)]);
    // Nor of someone whose only 1099-B is a futures account's, with no proceeds in box 1d.
    const futures = withAnswers(single(), "p1", { hasBrokerSales: true });
    futures.slips = [...futures.slips, { id: "p1-b-9", person: "p1", type: "B", issuer: "Pinecrest Futures", boxes: { 8: "6000", 11: "6000" } }];
    expect(asked(futures)).not.toContain("brokerBasisCorrection");
    // Without a 1099-B, a Yes left from before changes nothing.
    const without = withAnswers(single(), "p1", { brokerBasisCorrection: true });
    expect(shown(without)).toEqual(shown(single()));
  });

  it("name the spouse whose 1099-B cost needs correcting on a joint return", () => {
    const input = joint();
    input.slips = input.slips.map((slip) => (slip.type === "B" ? { ...slip, person: "p2" } : slip));
    input.answers.p2 = { ...input.answers.p2, hasBrokerSales: true, brokerBasisCorrection: true };
    input.answers.p1 = { ...input.answers.p1, hasBrokerSales: false };
    delete input.answers.p1!.brokerBasisCorrection;
    expect(refused(input, "p1")).toEqual([expect.stringMatching(BASIS_SPOUSE)]);
    expect(asked(input, "p2")).toContain("brokerBasisCorrection");
    expect(asked(input, "p1")).not.toContain("brokerBasisCorrection");
  });

  it("ask every adult about sales not on a broker's 1099-B, refuse a Yes, and change nothing on No", () => {
    expect(asked(single())).toContain("hasOtherSales");
    expect(asked(joint(), "p2")).toContain("hasOtherSales");
    const yes = withAnswers(single(), "p1", { hasOtherSales: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(OTHER)]);
    const theirs = withAnswers(joint(), "p2", { hasOtherSales: true });
    expect(refused(theirs, "p1")).toEqual([expect.stringMatching(OTHER_SPOUSE)]);
  });

  it("name nothing to add and no note for any of them: each refusal is the return's only word on it", () => {
    const every = withAnswers(withBoxes(joint(), omar, { 3: "COLLECTIBLES" }), "p1", { qualifiedOpportunityFund: true, brokerBasisCorrection: true, hasOtherSales: true });
    const { toAdd, finish, worksheet } = shown(every);
    expect({ toAdd, finish, worksheet }).toEqual({ toAdd: shown(joint()).toAdd, finish: shown(joint()).finish, worksheet: shown(joint()).worksheet });
  });

  it("ask in the same words as 2025, with 2026's years, and tell AI reading about the 1099-B's checkboxes and boxes 8 to 11", () => {
    for (const id of ["qualifiedOpportunityFund", "brokerBasisCorrection", "hasOtherSales", "hasBrokerSales"]) {
      const before = rules2025.questions.get(id)!;
      const after = rules.questions.get(id)!;
      expect(`${after.ask} | ${after.help}`, id).toBe(`${before.ask} | ${before.help}`.replaceAll("2025", "2026").replaceAll("2024", "2025"));
    }
    // A 2026 gain invested in a QOF in 2027, within the 180 days, is deferred on the 2026 return (Notice 2026-40 §4.02, SUG-9771 P1).
    expect(rules.questions.get("qualifiedOpportunityFund")!.ask).toBe(
      "At any time in 2026, you held or sold an investment in a qualified opportunity fund, or you invested a capital gain from 2026 in one, in 2026 or later within the 180 days allowed",
    );
    expect(rules.questions.get("qualifiedOpportunityFund")!.help).toMatch(/even when the investment is made after that year ends.*included on December 31, 2026 \(on the 2026 return\)/);
    expect(rules.questions.get("brokerBasisCorrection")!.ask).toBe(
      "Some sales were of shares from an employer plan (stock options, an employee stock purchase plan, restricted stock units), or a sale on a 1099-B needs a correction the 1099-B doesn't make",
    );
    expect(rules.questions.get("brokerBasisCorrection")!.help).toMatch(/box 1e.*W-2.*Form 8949.*column \(g\)/);
    expect(rules.questions.get("brokerBasisCorrection")!.help).toMatch(/inherited.*short-term.*wash sale.*someone else's sale.*small business stock.*a code in column \(f\) and any adjustment in column \(g\)/);
    expect(rules.questions.get("hasOtherSales")!.ask).toBe("Sales or exchanges not on a broker's 1099-B, or a loan you made or a stock or bond you owned that became worthless");
    expect(rules.questions.get("hasOtherSales")!.help).toMatch(/Form 1099-S.*Form 4797.*Form 6252.*Form 6781.*Form 8824.*Form 2439/);
    expect(rules.questions.get("hasOtherSales")!.help).toMatch(/Form 1099-K.*Form 4684.*nonbusiness bad debt.*stock or bond that became worthless/);
    expect(rules.questions.get("hasBrokerSales")!.help).toMatch(/box 2's Ordinary, box 3's Collectibles or QOF, or box 7/);
    // A futures account's 1099-B is asked about here too, and its boxes 8 to 11 are entered without a sign, as every slip amount is.
    expect(rules.questions.get("hasBrokerSales")!.help).toMatch(/futures.*boxes 8 to 11.*a loss without its minus sign/);
    // 2026 has its own copy of the notes; 2025's is the one AI reading uses while 2026 isn't open.
    for (const year of [rules2025, rules]) {
      const notes = year.reading.notes.join("\n");
      expect(notes, String(year.year)).toMatch(/ORDINARY under 2.*COLLECTIBLES or QOF under 3.*CHECKED under 7/);
      expect(notes, String(year.year)).toMatch(/boxes 8 to 11.*without its sign or parentheses/);
    }
  });
});
