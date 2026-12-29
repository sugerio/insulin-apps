import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { printBlockers, stateJoint } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateToDo } from "../../src/app/server/lib/forms.ts";
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Connecticut's 2026 resident return (rules/us/2026/states/ct/, SUG-12276, from SUG-9749's figures): what its golden
// cases don't show. Line 6 at each no-tax threshold and a dollar over, and at every row of the Tax Tables against the
// figures' calculator (SUG-9749 §5: the Tax Calculation Schedule at each row's middle, rounded once); Tables A, C, D and
// E at each row's edges; each of Connecticut's own refusals (R-CT1 to R-CT7) stopping the printing, and the shared
// machinery's in Connecticut's words; the spouses' rules (the second car, line 41's B for separate filers who lived
// together); its questions asked only where they change the return; and what Finish and the worksheet say.

const rules = rulesFor("us", 2026)!;
const connecticut = rules.states.find((state) => state.code === "CT")!;
type Answers = Record<string, string | boolean>;
type Status = "single" | "joint" | "separate" | "hoh";

/** A golden case's input, with some of each adult's answers changed. */
function golden(name: string, answers: Record<string, Answers> = {}): EngineInput {
  const { input } = JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput };
  return { ...input, answers: Object.fromEntries(Object.entries(input.answers).map(([id, given]) => [id, { ...given, ...answers[id] }])) };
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

/** A filing status's case, its first W-2 paying all of `wages` and nothing else: federal AGI, and CT AGI, are `wages`. */
const BASES: Record<Status | "qss", { name: string; person: string }> = {
  single: { name: "ct-single-wages", person: "p1" },
  joint: { name: "ct-joint-children", person: "p1" },
  qss: { name: "ct-qualifying-surviving-spouse", person: "p1" },
  separate: { name: "ct-married-filing-separately", person: "p1" },
  hoh: { name: "ct-hoh-two-children", person: "p1" },
};
function earning(status: Status | "qss", wages: number): EngineInput {
  const { name, person } = BASES[status];
  // At a low income the federal earned income credit asks Schedule 3-A's questions, answered as ct-eitc-no-child-15000's.
  const federal = { qualifyingChildOfOther: "no", wantsPublicBenefit: "yes", publicBenefitEligible: "yes", publicBenefitEligibleJoint: "yes" };
  const input = golden(name, { p1: { ...federal, ctPropertyTaxHome: "0", ctPropertyTaxAuto1: "0", ctPropertyTaxAuto2: "0" }, p2: federal });
  let first = true;
  const slips = input.slips
    .filter((slip) => slip.type === "W2")
    .map((slip) => {
      const amount = slip.person === person && first ? String(wages) : "0";
      if (slip.person === person) first = false;
      return { ...slip, boxes: { ...slip.boxes, "1": amount, "3": amount, "5": amount, "16": amount, "2": "0", "17": "0" } };
    });
  return { ...input, slips };
}

// The figures' calculator (SUG-9749, ct-2026-tax.mjs, checked against all 7,200 cells of DRS's 2026 Tax Tables),
// written again here from §5 as the oracle: never from the engine.
const NO_TAX = { single: 15000, joint: 24000, separate: 12000, hoh: 19000 };
const A = { single: [15000, 30000], joint: [24000, 48000], separate: [12000, 24000], hoh: [19000, 38000] };
const B = { single: [10000, 50000, 100000, 200000, 250000, 500000], joint: [20000, 100000, 200000, 400000, 500000, 1000000], separate: [10000, 50000, 100000, 200000, 250000, 500000], hoh: [16000, 80000, 160000, 320000, 400000, 800000] };
const RATES = [0.02, 0.045, 0.055, 0.06, 0.065, 0.069, 0.0699];
const C = { single: [56500, 5000, 25, 250], joint: [100500, 5000, 50, 500], separate: [50250, 2500, 25, 250], hoh: [78500, 4000, 40, 400] };
const D1 = { single: [[105000, 5000, 25, 250], [200000, 5000, 90, 2700], [500000, 5000, 50, 450]], joint: [[210000, 10000, 50, 500], [400000, 10000, 180, 5400], [1000000, 10000, 100, 900]], hoh: [[168000, 8000, 40, 400], [320000, 8000, 140, 4200], [800000, 8000, 80, 720]] };
const D = { ...D1, separate: D1.single };
const E: Record<Status, [number, number][]> = {
  single: [[18800, .75], [19300, .7], [19800, .65], [20300, .6], [20800, .55], [21300, .5], [21800, .45], [22300, .4], [25000, .35], [25500, .3], [26000, .25], [26500, .2], [31300, .15], [31800, .14], [32300, .13], [32800, .12], [33300, .11], [60000, .1], [60500, .09], [61000, .08], [61500, .07], [62000, .06], [62500, .05], [63000, .04], [63500, .03], [64000, .02], [64500, .01]],
  joint: [[30000, .75], [30500, .7], [31000, .65], [31500, .6], [32000, .55], [32500, .5], [33000, .45], [33500, .4], [40000, .35], [40500, .3], [41000, .25], [41500, .2], [50000, .15], [50500, .14], [51000, .13], [51500, .12], [52000, .11], [96000, .1], [96500, .09], [97000, .08], [97500, .07], [98000, .06], [98500, .05], [99000, .04], [99500, .03], [100000, .02], [100500, .01]],
  separate: [[15000, .75], [15500, .7], [16000, .65], [16500, .6], [17000, .55], [17500, .5], [18000, .45], [18500, .4], [20000, .35], [20500, .3], [21000, .25], [21500, .2], [25000, .15], [25500, .14], [26000, .13], [26500, .12], [27000, .11], [48000, .1], [48500, .09], [49000, .08], [49500, .07], [50000, .06], [50500, .05], [51000, .04], [51500, .03], [52000, .02], [52500, .01]],
  hoh: [[24000, .75], [24500, .7], [25000, .65], [25500, .6], [26000, .55], [26500, .5], [27000, .45], [27500, .4], [34000, .35], [34500, .3], [35000, .25], [35500, .2], [44000, .15], [44500, .14], [45000, .13], [45500, .12], [46000, .11], [74000, .1], [74500, .09], [75000, .08], [75500, .07], [76000, .06], [76500, .05], [77000, .04], [77500, .03], [78000, .02], [78500, .01]],
};
const up = (x: number, step: number) => Math.ceil(x / step);
const exemption = (agi: number, st: Status) => (agi <= A[st][1]! ? A[st][0]! : Math.max(0, A[st][0]! - 1000 * up(agi - A[st][1]!, 1000)));
const addBack = (agi: number, st: Status) => (agi <= C[st][0]! ? 0 : Math.min(C[st][3]!, C[st][2]! * up(agi - C[st][0]!, C[st][1]!)));
const recapture = (agi: number, st: Status) => D[st].reduce((total, [from, step, each, max]) => total + (agi > from! ? Math.min(max!, each! * up(agi - from!, step!)) : 0), 0);
const decimal = (agi: number, st: Status) => (agi <= NO_TAX[st] ? 0 : (E[st].find(([hi]) => agi <= hi)?.[1] ?? 0));
function initial(ti: number, st: Status) {
  let tax = 0;
  let lo = 0;
  RATES.forEach((rate, index) => {
    const hi = index < B[st].length ? B[st][index]! : Infinity;
    if (ti > lo) tax += (Math.min(ti, hi) - lo) * rate;
    lo = hi;
  });
  return tax;
}
const r0 = (x: number) => Math.floor(x + 0.5 + 1e-9);
function line6(agi: number, st: Status) {
  if (agi <= NO_TAX[st]) return 0;
  const at = agi <= 102000 ? Math.ceil(agi / 50) * 50 - 25 : agi;
  const l7 = initial(Math.max(0, at - exemption(at, st)), st) + addBack(at, st) + recapture(at, st);
  return r0(l7 - l7 * decimal(at, st));
}

describe("Connecticut's 2026 return (Form CT-1040)", () => {
  it("is prepared beside the federal return for a Connecticut resident, with its balance", () => {
    const evaluation = new Evaluation(rules, golden("ct-single-wages"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Connecticut", "62", "0"],
    ]);
    expect(evaluation.line("p1", "CT.net").value?.toString()).toBe("62");
  });

  it("puts a joint CT-1040 on the return of the person preparing, with both spouses' amounts", () => {
    const input = golden("ct-joint-children");
    expect(lineOf(input, "CT1040.18")).toBe("4700");
    for (const line of ["CT.return", "CT1040.1", "CT1040.18", "CT1040.30"]) expect(lineOf(input, line, "p2"), line).toBe("0");
  });

  it("taxes nothing at each no-tax threshold, and from a dollar over it as the Tax Tables do", () => {
    for (const st of ["single", "joint", "separate", "hoh"] as const) {
      for (const agi of [NO_TAX[st], NO_TAX[st] + 1, NO_TAX[st] + 50, NO_TAX[st] + 51]) {
        const input = earning(st, agi);
        expect(lineOf(input, "CT1040.5"), `${st} ${agi}`).toBe(String(agi));
        expect(lineOf(input, "CT1040.6"), `${st} ${agi}`).toBe(String(line6(agi, st)));
      }
      expect(lineOf(earning(st, NO_TAX[st]), "CT1040.6"), st).toBe("0");
    }
    // A qualifying surviving spouse is on the joint rows.
    expect(lineOf(earning("qss", 24000), "CT1040.6")).toBe("0");
    expect(lineOf(earning("qss", 40120), "CT1040.6")).toBe(String(line6(40120, "joint")));
  });

  it("equals the Tax Tables at the middle of every row, $12,000 to $102,000, and the schedule above it", () => {
    for (const st of ["single", "joint", "separate", "hoh"] as const) {
      const mismatches: string[] = [];
      // Each row's top edge and the dollar after it, every $1,000 (the rows in between are the same arithmetic).
      for (let top = 12050; top <= 102000; top += 1000) {
        for (const agi of [top, top + 1]) {
          const got = lineOf(earning(st, agi), "CT1040.6");
          if (got !== String(line6(agi, st))) mismatches.push(`${agi}: ${got} for ${line6(agi, st)}`);
        }
      }
      for (const agi of [102000, 102001, 105001, 150000, 200001, 345001, 500001, 540001, 864001, 1080001]) {
        // A separate filer's federal alternative minimum tax, from $864,001 here, is R-CT4's.
        if (unhandled(earning(st, agi)).length > 0) continue;
        const got = lineOf(earning(st, agi), "CT1040.6");
        if (got !== String(line6(agi, st))) mismatches.push(`${agi}: ${got} for ${line6(agi, st)}`);
      }
      expect(mismatches, st).toEqual([]);
    }
  }, 120_000);

  it("reads Tables A, C, D and E on CT AGI at each row's edges, as §5 prints them", () => {
    for (const st of ["single", "joint", "separate", "hoh"] as const) {
      const edges = new Set<number>();
      for (const [hi] of E[st]) for (const agi of [hi, hi + 1]) edges.add(agi);
      for (let agi = A[st][1]!; agi <= A[st][1]! + 16000; agi += 1000) [agi, agi + 1].forEach((each) => edges.add(each));
      for (let agi = C[st][0]!; agi <= C[st][0]! + 10 * C[st][1]!; agi += C[st][1]!) [agi, agi + 1].forEach((each) => edges.add(each));
      for (const [from, step] of D[st]) for (let n = 0; n <= 3; n += 1) [from! + n * step!, from! + n * step! + 1].forEach((each) => edges.add(each));
      const mismatches: string[] = [];
      for (const agi of [...edges].filter((each) => each > 102000)) {
        // Above the Tax Tables, the schedule reads CT AGI itself.
        const evaluation = new Evaluation(rules, earning(st, agi));
        const at = (id: string) => Number(evaluation.line("p1", id).value?.toString());
        const want = [exemption(agi, st), addBack(agi, st), recapture(agi, st), decimal(agi, st)];
        const got = ["CT.exemption", "CT.addBack", "CT.recapture", "CT.creditDecimal"].map(at);
        if (got.join() !== want.join()) mismatches.push(`${agi}: ${got.join("/")} for ${want.join("/")}`);
      }
      for (const agi of [...edges].filter((each) => each <= 102000 && each > NO_TAX[st])) {
        // In the Tax Tables, at the middle of the row.
        const middle = Math.ceil(agi / 50) * 50 - 25;
        const evaluation = new Evaluation(rules, earning(st, agi));
        const at = (id: string) => Number(evaluation.line("p1", id).value?.toString());
        expect(at("CT.middle"), `${st} ${agi}`).toBe(middle);
        const want = [exemption(middle, st), addBack(middle, st), recapture(middle, st), decimal(middle, st)];
        const got = ["CT.exemption", "CT.addBack", "CT.recapture", "CT.creditDecimal"].map(at);
        if (got.join() !== want.join()) mismatches.push(`${agi}: ${got.join("/")} for ${want.join("/")}`);
      }
      expect(mismatches, st).toEqual([]);
    }
  }, 120_000);

  it("takes 50% of the teachers' retirement with its cents, rounded once on line 45", () => {
    // Over $100,000 the pension decimal is 0, so the teachers' pay goes on line 45 (Example 2 of [I] p. 10).
    const line45 = (teachers: string) => lineOf(golden("ct-teachers-pension-over-100000", { p1: { ctTeachersRetirement: teachers } }), "CT1040.45");
    expect(line45("40000.99")).toBe("20000");
    expect(line45("40001")).toBe("20001");
  });

  it("counts a second car only filing jointly or as a qualifying surviving spouse", () => {
    const joint = golden("ct-joint-children");
    expect(asked(joint)).toContain("ctPropertyTaxAuto2");
    expect(lineOf(joint, "CT1040.62")).toBe("250");
    const hoh = golden("ct-hoh-two-children", { p1: { ctPropertyTaxAuto2: "500" } });
    expect(asked(hoh)).not.toContain("ctPropertyTaxAuto2");
    expect(lineOf(hoh, "CT1040.62")).toBe("0");
    const separate = golden("ct-married-filing-separately", { p1: { ctPropertyTaxAuto1: "300", ctPropertyTaxAuto2: "500" } });
    expect(asked(separate)).not.toContain("ctPropertyTaxAuto2");
    expect(lineOf(separate, "CT1040.61")).toBe("300");
    expect(lineOf(separate, "CT1040.62")).toBe("0");
  });

  it("reads federal worksheet line 7 for line 41's B when separate filers lived together, line 9 when they lived apart", () => {
    // Married filing separately with $140,000 of wages and $20,000 of social security: over the $75,000 threshold.
    const base = golden("ct-married-filing-separately");
    const benefits = { id: "p1-ssa-0", person: "p1", type: "SSA", issuer: "Social Security Administration", boxes: { "3": "20000", "5": "20000" } };
    const together = { ...base, slips: [...base.slips, benefits], answers: { ...base.answers, p1: { ...base.answers.p1, hasSocialSecurity: true, livedApartAllYear: false } } };
    const apart = { ...together, answers: { ...together.answers, p1: { ...together.answers.p1, livedApartAllYear: true } } };
    expect(lineOf(together, "US.livedWithSpouse")).toBe("1");
    expect(lineOf(together, "CTSSW.A")).toBe(lineOf(together, "SSW.1"));
    expect(lineOf(together, "CTSSW.B")).toBe(lineOf(together, "SSW.7"));
    expect(lineOf(apart, "US.livedWithSpouse")).toBe("0");
    expect(lineOf(apart, "CTSSW.B")).toBe(lineOf(apart, "SSW.9"));
    expect(lineOf(together, "SSW.7")).not.toBe(lineOf(apart, "SSW.9"));
  });

  it("asks a question of its own only where it changes the return", () => {
    const single = asked(golden("ct-single-wages"));
    expect(single).toEqual(expect.arrayContaining(["ctChet", "ctAble", "ctEstimatedPayments", "ctPropertyTaxHome", "ctPropertyTaxAuto1", "ctOwesUseTax", "ctOtherAdditions", "ctOtherSubtractions", "ctOtherCredits"]));
    for (const id of ["ctExemptInterest", "ctExemptDividends", "ctUsGovDividends", "ctMilitaryRetirement", "ctTeachersRetirement", "ctPropertyTaxAuto2", "ctUseTax1"]) expect(single, id).not.toContain(id);
    // No Connecticut tax: no property tax credit to ask about (line 10 is 0).
    expect(asked(golden("ct-dependent-student"))).not.toContain("ctPropertyTaxHome");
    // Tax-exempt interest asks the Connecticut and territories' part; dividends the U.S. government fund part; a pension
    // the military and teachers' parts; a Yes to use tax its four amounts.
    expect(asked(golden("ct-senior-blind-interest"))).toContain("ctExemptInterest");
    expect(asked(golden("ct-mutual-fund-dividends"))).toEqual(expect.arrayContaining(["ctExemptDividends", "ctUsGovDividends"]));
    expect(asked(golden("ct-military-retirement"))).toContain("ctMilitaryRetirement");
    // The teachers' part, only where line 48b's decimal is under .50 (it stays in line 48b's base otherwise).
    expect(asked(golden("ct-military-retirement"))).not.toContain("ctTeachersRetirement");
    expect(asked(golden("ct-teachers-pension-line-45"))).toContain("ctTeachersRetirement");
    expect(asked(golden("ct-use-tax"))).toEqual(expect.arrayContaining(["ctUseTax1", "ctUseTax635", "ctUseTax775", "ctUseTax299"]));
    // The use tax and the property tax are the return's: asked of the person preparing a joint return, not the spouse.
    expect(asked(golden("ct-joint-children"), "p2")).not.toContain("ctOwesUseTax");
    expect(asked(golden("ct-joint-children"), "p2")).not.toContain("ctPropertyTaxHome");
    expect(asked(golden("ct-joint-children"), "p2")).toContain("ctOtherCredits");
  });

  it("says a U.S. territory's bonds aren't added, as North Carolina's and Missouri's help does", () => {
    for (const id of ["ctExemptInterest", "ctExemptDividends"]) {
      const question = rules.questions.get(id)!;
      for (const territory of ["Puerto Rico", "Guam", "U.S. Virgin Islands", "American Samoa", "Northern Mariana Islands"]) expect(`${question.ask} ${question.help}`, `${id} ${territory}`).toContain(territory);
    }
  });

  // Figures §8, R-CT1 to R-CT3: each stops the printing, the person's own and, filing jointly, the spouse's, once.
  const refusals: [string, string, string][] = [
    ["R-CT1", "ctOtherAdditions", "You have a Connecticut addition to income Taxi doesn't work out (Form CT-1040, Schedule 1, lines 33 to 37), so Taxi doesn't prepare your Connecticut Form CT-1040"],
    ["R-CT2", "ctOtherSubtractions", "You have a Connecticut subtraction from income Taxi doesn't work out (Form CT-1040, Schedule 1, lines 43, 46, 47, 48a, 48c or 49), so Taxi doesn't prepare your Connecticut Form CT-1040"],
    ["R-CT3", "ctOtherCredits", "You claim a Connecticut credit Taxi doesn't prepare (Schedule CT-IT Credit, Schedule CT-PE, Form CT-1040 CRC, Form CT-FIP, Form CT-QSB XCH, or Form CT-1040 line 20d or 20e), so Taxi doesn't prepare your Connecticut Form CT-1040"],
  ];
  for (const [id, question, reason] of refusals) {
    for (const who of ["p1", "p2"]) {
      it(`refuses ${id} for ${who === "p1" ? "the person preparing" : "the spouse"} on a joint return, once, and stops the printing`, () => {
        const before = golden("ct-joint-children");
        expect(unhandled(before)).not.toContain(reason);
        expect(asked(before, who)).toContain(question);
        const input = golden("ct-joint-children", { [who]: { [question]: true } });
        expect(unhandled(input).filter((each) => each === reason)).toHaveLength(1);
        expect(blockers(input).p1).toContain(reason);
        const both = golden("ct-joint-children", { p1: { [question]: true }, p2: { [question]: true } });
        expect(unhandled(both).filter((each) => each === reason)).toHaveLength(1);
        // The return isn't worked out from its tax on (line 6), nor its balance.
        for (const line of ["CT1040.6", "CT1040.17", "CT1040.25", "CT1040.30"]) expect(lineOf(input, line), line).toBeNull();
      });
    }
  }

  it("refuses R-CT4 to R-CT7 from the federal return, each stopping the printing (the golden cases' refusals)", () => {
    for (const name of ["ct-amt-nra-hoh-refused", "ct-public-benefit-eitc-refused", "ct-nra-hoh-refused", "ct-nra-hoh-lived-apart-refused", "ct-qss-pension-refused", "ct-other-credits-refused"]) {
      const input = golden(name);
      const reasons = unhandled(input).filter((reason) => reason.includes("Connecticut"));
      expect(reasons.length, name).toBeGreaterThan(0);
      for (const reason of reasons) expect(blockers(input).p1, name).toContain(reason);
      expect(lineOf(input, "CT1040.6"), name).toBeNull();
    }
    // A married head of household who lived apart (unmarried under IRC 7703(b)) from a spouse who isn't a nonresident alien
    // isn't R-CT6: with a nonresident alien spouse, living apart or not, it is (ct-nra-hoh-lived-apart-refused).
    expect(unhandled(golden("ct-hoh-married-lived-apart")).filter((reason) => reason.includes("nonresident alien"))).toEqual([]);
    // A qualifying surviving spouse without pension or IRA income isn't R-CT7.
    expect(unhandled(golden("ct-qualifying-surviving-spouse"))).toEqual([]);
  });

  it("asks nothing new for R-CT6: a spouse prepared here is a nonresident alien as the federal return reads it", () => {
    // Spouses filing separately, both prepared here, one head of household by living apart (IRC 7703(b)): the federal
    // return doesn't ask whether the spouse was a nonresident alien, and Connecticut's mustn't either.
    const input = golden("ct-eitc-separate", { p1: { paidHalfOfHome: true } });
    expect(lineOf(input, "US.hoh")).toBe("1");
    expect(asked(input)).not.toContain("spouseNonresidentAlien");
    expect(unhandled(input)).toEqual([]);
    expect(lineOf(input, "CT1040.6")).not.toBeNull();
  });

  it("refuses what every state's return refuses, in Connecticut's words", () => {
    const partYear = golden("ct-single-wages", { p1: { livedInStateAllYear: false } });
    expect(unhandled(partYear)).toEqual(["You didn't live in Connecticut all of 2026: you file Form CT-1040NR/PY, which Taxi doesn't prepare"]);
    expect(lineOf(partYear, "CT1040.6")).toBeNull();
    const otherState = golden("ct-single-wages");
    otherState.slips = otherState.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NY" } } : slip));
    expect(unhandled(otherState).join("\n")).toContain("Taxi doesn't work out the credit for tax paid to another state (Form CT-1040, Schedule 2 (line 7)) on your Connecticut return");
    // Connecticut has no reciprocity agreement.
    expect(unhandled(otherState).join("\n")).not.toContain("reciprocity");
    const twoStates = golden("ct-joint-children");
    twoStates.people = twoStates.people.map((person) => (person.id === "p2" ? { ...person, province: "NY" } : person));
    expect(unhandled(twoStates).join("\n")).toContain("your Connecticut return is then Form CT-1040NR/PY");
  });

  it("names Form CT-2210 where the tax less withholding is $1,000 or more", () => {
    const notes = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(connecticut, stateJoint(connecticut, input.family.filingStatus === "joint", line), line);
    };
    // ct-top-bracket: tax $55,870, $50,000 withheld.
    expect(notes(golden("ct-top-bracket")).join("\n")).toContain("Form CT-2210");
    expect(notes(golden("ct-single-wages")).join("\n")).not.toContain("Form CT-2210");
  });

  it("says on the worksheet what is left to do by hand, alone and joint, and where and when to mail it", () => {
    const toDo = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const line = (id: string) => evaluation.line("p1", id).value;
      return stateToDo(connecticut, stateJoint(connecticut, input.family.filingStatus === "joint", line), line);
    };
    expect(toDo(golden("ct-single-wages"))[0]).toBe(connecticut.toDo.alone);
    expect(toDo(golden("ct-joint-children"))[0]).toBe(connecticut.toDo.joint);
    for (const text of [connecticut.toDo.alone, connecticut.toDo.joint, connecticut.mail, connecticut.finish, connecticut.disclosures]) expect(text).not.toMatch(/[{}]/);
    expect(connecticut.toDo.joint).toContain("both of you");
    expect(connecticut.mail).toContain("April 15, 2027");
    expect(connecticut.mail).toContain("PO Box 2977, Hartford CT 06104-2977");
    expect(connecticut.mail).toContain("PO Box 2976, Hartford CT 06104-2976");
    expect(connecticut.mail).toContain('"Commissioner of Revenue Services"');
    expect(connecticut.mail).toContain("Form CT-1040 EXT");
    expect(connecticut.finish).toContain("Connecticut has no local income tax.");
    expect(connecticut.disclosures).toContain("Form CT-1040 EXT (line 20)");
  });

  // The list writes line 18, the total, and neither lines 18a to 18e nor Schedule CT-EITC's lines 6 and 7 (forms.yaml's
  // notes): the to-do asks for all of each, not only their ID numbers.
  it("asks on the worksheet for all of lines 18a to 18e and Schedule CT-EITC's lines 6 and 7, which the list doesn't write", () => {
    for (const text of [connecticut.toDo.alone, connecticut.toDo.joint]) {
      expect(text).toContain("on lines 18a to 18e, for each Form W-2 or 1099 with Connecticut tax withheld, its employer's or payer's federal ID, the Connecticut wages and the Connecticut tax withheld, from the worksheet");
      expect(text).toContain("answer lines 6 and 7 from your Forms W-2 and 1099 and your business income, with their federal and state ID numbers");
      expect(text).not.toContain("next to its Connecticut withholding");
    }
  });
});
