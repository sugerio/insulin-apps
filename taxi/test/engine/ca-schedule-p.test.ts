import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// Schedule P (540) line 22 and the facts it asks (SUG-9229; figures SUG-9175 §3.2): whether a parent was alive at the end of
// the year, then at 18 the support test, and from 19 being a full-time student (then the support test). They are asked only
// where they can change line 22, and an answer left from another year, age or filing status changes nothing. The support
// test is California's own, on California's earned income, apart from Form 8863 line 7's (Taxi Lead's decision on
// SUG-12341). The golden cases (test/golden/us-2026/sp-child-exemption-*) check the figures. People and amounts are
// fictional.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
const FACTS = ["parentAlive", "fullTimeStudentSelf", "caEarnedNotOverHalfSupport"] as const;

/** The input with p1's answers changed, a birth date, and the wages of its W-2s. */
function changed(input: EngineInput, answers: Record<string, string | boolean | undefined>, birthDate?: string, wages?: string): EngineInput {
  const next = structuredClone(input);
  const own = { ...next.answers.p1, ...answers };
  for (const [id, value] of Object.entries(own)) if (value === undefined) delete own[id];
  next.answers.p1 = own as EngineInput["answers"][string];
  if (birthDate) next.people = next.people.map((person) => (person.id === "p1" ? { ...person, birthDate } : person));
  if (wages) {
    next.slips = next.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, 1: wages, 3: wages, 5: wages, 16: wages } } : slip));
  }
  return next;
}

const asked = (input: EngineInput) => new Evaluation(rules, input).result().people.find((person) => person.personId === "p1")!.questions;
const factsAsked = (input: EngineInput) => FACTS.filter((id) => asked(input).includes(id));
const lines = (input: EngineInput) => Object.fromEntries(new Evaluation(rules, input).result().people.flatMap((person) => person.lines.map((line) => [`${person.personId}.${line.id}`, line.value])));
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString() ?? null;

describe("Schedule P line 22's facts: asked only where they can change line 22", () => {
  // Cam, 19 (born January 1, 2008), a full-time student with $35,000 of wages and $2,000 of another state's bond interest.
  const student = golden("sp-child-exemption-born-january-1-2008-student");
  const none = { parentAlive: undefined, fullTimeStudentSelf: undefined, caEarnedNotOverHalfSupport: undefined };

  it("asks only about a living parent under 18, and then nothing more", () => {
    const seventeen = changed(student, none, "2009-06-06");
    expect(factsAsked(seventeen)).toEqual(["parentAlive"]);
    expect(factsAsked(changed(seventeen, { parentAlive: true }))).toEqual(["parentAlive"]);
    expect(line(changed(seventeen, { parentAlive: true }), "CAL.certainChild")).toBe("1");
  });

  it("asks the support test at 18, and being a student from 19, with the support test for a student", () => {
    expect(factsAsked(changed(student, { ...none, parentAlive: true }, "2009-01-01"))).toEqual(["parentAlive", "caEarnedNotOverHalfSupport"]);
    expect(factsAsked(changed(student, { ...none, parentAlive: true }))).toEqual(["parentAlive", "fullTimeStudentSelf"]);
    expect(factsAsked(changed(student, { ...none, parentAlive: true, fullTimeStudentSelf: true }))).toEqual(FACTS);
    expect(factsAsked(changed(student, { ...none, parentAlive: true, fullTimeStudentSelf: false }))).toEqual(["parentAlive", "fullTimeStudentSelf"]);
  });

  it("asks nothing more once both parents were deceased at the end of the year, and doesn't limit line 22", () => {
    const orphan = changed(student, { ...none, parentAlive: false });
    expect(factsAsked(orphan)).toEqual(["parentAlive"]);
    expect([line(orphan, "CAL.certainChild"), line(orphan, "SP.22")]).toEqual(["0", "95902"]);
  });

  it("changes nothing with answers left from another age, a joint return, or an exemption the limit doesn't reach", () => {
    const stale = { parentAlive: true, fullTimeStudentSelf: true, caEarnedNotOverHalfSupport: true };
    // 24 by the day before the birthday (born January 1, 2003): none of the three is asked, and they change no line.
    const older = changed(student, none, "2003-01-01");
    expect(factsAsked(older)).toEqual([]);
    expect(lines(changed(older, stale))).toEqual(lines(older));
    expect(line(changed(older, stale), "SP.22")).toBe("95902");
    // A joint return (the receipts edge case: two spouses in their forties) asks none of them either.
    const joint = golden("sp-amti-exclusion-joint-receipts-1000000");
    expect(FACTS.filter((id) => asked(joint).includes(id))).toEqual([]);
    expect(lines({ ...joint, answers: { ...joint.answers, p1: { ...joint.answers.p1, ...stale } } })).toEqual(lines(joint));
    // At 19 with $90,000 of wages, the limit ($100,000) is above the exemption ($95,902): nothing is asked.
    const earner = changed(student, none, undefined, "90000");
    expect(factsAsked(earner)).toEqual([]);
    expect(lines(changed(earner, stale))).toEqual(lines(earner));
    expect(line(changed(earner, stale), "SP.22")).toBe("95902");
  });
});

describe("Form 8863 line 7 and Schedule P line 22: each asks its own support test, only where its own form turns on it", () => {
  // Ari, 18 (born January 1, 2009), not a student, a parent alive, with $35,000 of wages and $3,000 of their own tuition
  // for the American opportunity credit. Form 8863's instructions ask "less than one-half" of their support on the
  // federal earned income; Schedule P's and FTB 3800's, "not more than half" on California's.
  const ari = golden("sp-child-exemption-born-january-1-2009-earned-under-half");
  const aotc = changed(ari, { paidForEducation: true, educationExpenses: "3000", educationCredit: "aotc" });
  const both = ["earnedUnderHalfSupport", "caEarnedNotOverHalfSupport"];
  const supportAsked = (input: EngineInput) => both.filter((id) => asked(input).includes(id));

  it("asks Form 8863's only with an American opportunity credit, and California's only on a California return", () => {
    expect(supportAsked(ari)).toEqual(["caEarnedNotOverHalfSupport"]);
    expect(supportAsked(aotc)).toEqual(both);
    // Kit, 20, a full-time student in Florida with a parent alive: Form 8863 asks, and no California question is asked.
    expect(supportAsked(golden("education-young-no-refund"))).toEqual(["earnedUnderHalfSupport"]);
  });

  it("at exactly half, keeps the refundable credit (not less than half) and limits the exemption (not more than half)", () => {
    const half = changed(aotc, { earnedUnderHalfSupport: false, caEarnedNotOverHalfSupport: true });
    expect(["F8863.7", "US.aotcNoRefund", "F8863.8", "CAL.certainChild", "SP.22"].map((id) => line(half, id))).toEqual(["2250", "0", "900", "1", "45000"]);
  });

  it("follows each answer where they disagree: California's earned income counts an employer's HSA contribution", () => {
    // $4,000 in box 12, code W of Ari's W-2: the federal earned income stays $35,000, under half of their support, and
    // California's is $39,000, over half of it. So no refundable credit, and line 22 isn't limited.
    const hsaAnswers = { hsaContributions: "0", hsaCoverage: "self", hsaAllYear: "yes", hsaNonMedical: "no", hsaDistributed: "no", hsaOtherCases: "no", hsaArcherMsa: "no", hsaEarnings: "0" };
    const hsa = changed(
      { ...aotc, slips: aotc.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "12W": "4000" } } : slip)) },
      { ...hsaAnswers, qualifyingChildOfOther: "taxpayer", earnedUnderHalfSupport: true, caEarnedNotOverHalfSupport: false },
    );
    expect(["US.earnedIncome", "CAL.earned", "CAL.childCap"].map((id) => line(hsa, id))).toEqual(["35000", "39000", "49000"]);
    expect(["US.aotcNoRefund", "F8863.8", "CAL.certainChild", "SP.22"].map((id) => line(hsa, id))).toEqual(["1", "0", "0", "95902"]);
    // With California's answer Yes, line 22 is California's earned income plus $10,000.
    expect(line(changed(hsa, { caEarnedNotOverHalfSupport: true }), "SP.22")).toBe("49000");
  });

  it("takes nothing from Form 8863's answer: California's is asked, with no default", () => {
    const federalOnly = changed(aotc, { earnedUnderHalfSupport: true, caEarnedNotOverHalfSupport: undefined });
    const missing = new Evaluation(rules, federalOnly).result().people.find((person) => person.personId === "p1")!.missing.map((each) => each.question);
    expect(missing).toEqual(["caEarnedNotOverHalfSupport"]);
    expect(line(federalOnly, "SP.22")).toBeNull();
    expect(line(federalOnly, "F8863.8")).toBe("0");
  });
});

describe("FTB 3506 line 7: the 2026 charts by filing status, read on Form 540 line 13", () => {
  // Noel, single, with a parent who can't care for themselves, $5,000 of care and wages of `wages`.
  const care = golden("ftb3506-agi-cents");
  const at = (wages: string) => changed(care, {}, undefined, wages);

  it("reads each row's upper edge as in the row, and the last row as stop", () => {
    expect(["15000", "15001", "43000", "43001", "75000", "75001", "99000", "99001", "100000"].map((wages) => line(at(wages), "F3506.7"))).toEqual([
      "0.5",
      "0.49",
      "0.36",
      "0.35",
      "0.35",
      "0.34",
      "0.23",
      "0.22",
      "0.22",
    ]);
    // Over $100,000 the chart says stop, as line 12 does already.
    expect([line(at("100001"), "F3506.7"), line(at("100001"), "F3506.12")]).toEqual(["0", "0"]);
  });
});
