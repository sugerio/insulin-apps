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

// Pennsylvania's 2026 PA-40 (rules/us/2026/states/pa/, SUG-7135; figures SUG-7127): what it refuses, each refusal
// stopping the printing; what Finish names that Taxi doesn't prepare (the local taxes, the Working Pennsylvanians Tax
// Credit, the W-2 reconciliation worksheet) and the PA-40 itself while it isn't out; and which questions it asks of whom.
// The amounts are the golden cases' (test/golden/us-2026/pa-*.json); these start from them.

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

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;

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

const toAdd = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId);

describe("Pennsylvania's 2026 PA-40", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names the PA-40 by its agency until it is out", () => {
    const evaluation = new Evaluation(rules, golden("pa-single"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Pennsylvania", "35", "0"],
    ]);
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Pennsylvania Department of Revenue", forms: ["PA-40"] });
    expect(blockers(golden("pa-single")).p1).toEqual([]);
    // A Florida resident with the same W-2 gets no PA-40, and isn't asked Pennsylvania's questions.
    const florida = golden("pa-single");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^pa[A-Z0-9]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(elsewhere.questions.filter((id) => /^pa[A-Z0-9]/.test(id))).toEqual([]);
    expect(toAdd(florida).map((each) => each.form).filter((form) => /local earned income|Philadelphia's taxes|Working Pennsylvanians|PA-40 W-2 RW/.test(form))).toEqual([]);
  });

  it("shows the joint PA-40 on the person preparing's return, and each spouse's own schedules on theirs", () => {
    const evaluation = new Evaluation(rules, golden("pa-joint-spouse-loss"));
    const [self, spouse] = evaluation.result().people;
    expect(self!.lines.filter((line) => line.id.startsWith("PA40.")).map((line) => line.id)).toEqual(["PA40.9", "PA40.11", "PA40.12", "PA40.21", "PA40.24", "PA40.30", "PA40.28"]);
    expect(spouse!.lines.filter((line) => line.id.startsWith("PA"))).toEqual([]);
    // The spouse is asked only about their own contributions; the return's questions are the person preparing's.
    expect(spouse!.questions.filter((id) => /^pa[A-Z0-9]/.test(id))).toEqual(["pa529", "paAble"]);
    expect(self!.questions).toEqual(expect.arrayContaining(["paSeparateRequired", "paOtherItems", "paLocality", "paUseTax"]));
  });

  it("asks tax forgiveness's questions only when the slips leave some forgiveness possible", () => {
    const asked = (name: string) => new Evaluation(rules, golden(name)).result().people[0]!.questions.filter((id) => id.startsWith("paSp"));
    expect(asked("pa-single")).toEqual([]);
    expect(asked("pa-low-income-one-child")).toEqual(["paSpAlimony", "paSpInsurance", "paSpGifts", "paSpEducation", "paSpOther"]);
    // A dependent claims it only when the person who claims them qualifies.
    const student = changed("pa-dependent-student", { answers: { p1: { paClaimerQualifies: false } } });
    expect(new Evaluation(rules, student).line("p1", "PA40.21").value?.toString()).toBe("0");
    // A grandchild counts as a dependent child; a niece or nephew doesn't.
    const family = golden("pa-low-income-one-child");
    family.family.dependants[0]!.answers = { ...family.family.dependants[0]!.answers, relationship: "descendant", paGrandchild: true };
    expect(new Evaluation(rules, family).line("p1", "PA.spChildren").value?.toString()).toBe("1");
    family.family.dependants[0]!.answers!.paGrandchild = false;
    expect(new Evaluation(rules, family).line("p1", "PA.spChildren").value?.toString()).toBe("0");
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const cases: [string, EngineInput, string][] = [
      [
        "a part-year resident (the shared refusal, in Pennsylvania's words)",
        changed("pa-single", { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Pennsylvania all of 2026: you file the PA-40 with Schedule PY (part-year resident) or NRH (nonresident), which Taxi doesn't prepare",
      ],
      [
        "a W-2 without box 16",
        changed("pa-single", { add: [{ id: "w9", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "1000", "5": "1000" } }] }),
        "A Form W-2 shows no Pennsylvania wages (box 15 PA, box 16). Pennsylvania taxes your wages from anywhere, by its own rules; without box 16 they're reconciled on the PA-40 W-2 RW, which Taxi doesn't prepare. Ask your employer for a W-2 with box 16, or enter it at Confirm",
      ],
      [
        "an early IRA distribution (code 1)",
        changed("pa-single", { answers: { p1: { hasIraDistribution: true } }, add: [{ id: "r9", person: "p1", type: "RIRA", issuer: "Example Trust", boxes: { "1": "2000", "2A": "2000", "7A": "1" } }] }),
        "Pennsylvania taxes an early distribution from an IRA or retirement plan (Form 1099-R, code 1 or 2) only above what you paid in, worked out with the cost recovery method, which Taxi doesn't do yet",
      ],
      [
        "a pension not from a plan retired from",
        changed("pa-retirees-joint", { answers: { p1: { paRetiredFromPlan: false } } }),
        "Pennsylvania taxes a pension or annuity that isn't from an employer plan you retired from after meeting its age or service conditions: by cost recovery, or, for a commercial annuity, as interest on PA Schedule A line 11. Taxi doesn't work that out yet",
      ],
      [
        "spouses who must file separate PA-40s",
        changed("pa-joint", { answers: { p1: { paSeparateRequired: true } } }),
        "You must file separate PA-40s, because one of you owes child or spousal support, another debt to the PA Department of Human Services, or a court-ordered obligation. Taxi doesn't prepare two PA returns from one joint federal return yet",
      ],
      [
        "the items the PA-40 doesn't cover",
        changed("pa-single", { answers: { p1: { paOtherItems: true } } }),
        "Taxi's Pennsylvania return doesn't cover the items you said apply: unreimbursed employee business expenses (PA Schedule UE), restricted tax credits (PA Schedule OC), active-duty military pay, distributions from a nonqualified deferred compensation plan, or gains on U.S. or Pennsylvania obligations issued before February 1, 1994",
      ],
      [
        "tax forgiveness on a joint return with a claimable spouse",
        changed("pa-retirees-joint", { answers: { p2: { canBeClaimed: true } } }),
        "Tax forgiveness here takes both spouses' eligibility income on separate returns (PA Schedule SP, Columns B and C), as when one spouse can be claimed as a dependent. Taxi doesn't work these out yet",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
        expect(new Evaluation(rules, input).result().people[0]!.lines.find((line) => line.id === "PA40.28")!.value).toBeNull();
      });
    }

    it("tax forgiveness filing separately, for a couple who weren't separated", () => {
      const message = "Tax forgiveness here takes both spouses' eligibility income on separate returns (PA Schedule SP, Columns B and C). Taxi doesn't work these out yet";
      const w2 = (person: string, wages: string, tax: string): InputSlip => ({ id: `${person}-w2`, person, type: "W2", issuer: "Example Works", boxes: { "1": wages, "5": wages, "15": "PA", "16": wages, "17": tax } });
      const separate = (wages: [string, string], tax: [string, string], separated: boolean) =>
        changed("pa-separate", {
          slips: [w2("p1", wages[0], tax[0]), w2("p2", wages[1], tax[1])],
          answers: { p1: { hasInterest: false, paSeparated: separated }, p2: { hasInterest: false, paAble: "0", paSeparated: separated } },
        });
      // $10,000 alone is past Table 1 ($8,750 with no child), but with the other spouse's $1,000 within Table 2 ($13,000):
      // they claim it together, on both incomes, which Taxi doesn't work out.
      const couple = separate(["10000", "1000"], ["307", "30.70"], false);
      expect(unhandled(couple, "p1")).toContain(message);
      expect(blockers(couple).p1).toContain(message);
      expect(blockers(couple).p2).toContain(message);
      // Separated (a written agreement, or living apart for the last six months), each claims it alone on Table 1: $1,000 is
      // all forgiven, $10,000 none.
      const apart = separate(["10000", "1000"], ["307", "30.70"], true);
      expect(unhandled(apart, "p1")).not.toContain(message);
      const evaluation = new Evaluation(rules, apart);
      expect([evaluation.line("p1", "PA40.21").value?.toString(), evaluation.line("p2", "PA40.21").value?.toString()]).toEqual(["0", "31"]);
      // $8,000 and $140,000: nothing forgiven on Table 2's couple income, so nothing to refuse; separated, $8,000 alone is
      // $1,500 over Table 1's $6,500, so 40% of the $246 tax.
      const together = separate(["140000", "8000"], ["4298", "245.60"], false);
      expect(unhandled(together, "p2")).not.toContain(message);
      expect(new Evaluation(rules, together).line("p2", "PA40.21").value?.toString()).toBe("0");
      expect(new Evaluation(rules, separate(["140000", "8000"], ["4298", "245.60"], true)).line("p2", "PA40.21").value?.toString()).toBe("98");
    });
  });

  describe("names on Finish what Taxi doesn't prepare", () => {
    it("the local earned income tax return, for a resident outside Philadelphia with wages", () => {
      expect(toAdd(golden("pa-single")).map((each) => each.form)).toContain("A local earned income tax return for 2026, filed with the tax collector for where you live");
      expect(toAdd(golden("pa-single")).find((each) => each.form.startsWith("A local earned"))!.why).toContain("https://apps.dced.pa.gov/munstats-public/FindLocalTax.aspx");
      // Not for retirees with no wages or business, and not for a Philadelphia resident.
      expect(toAdd(golden("pa-retirees-joint")).map((each) => each.form).filter((form) => form.startsWith("A local earned"))).toEqual([]);
      expect(toAdd(golden("pa-hoh-two-children")).map((each) => each.form).filter((form) => form.startsWith("A local earned"))).toEqual([]);
    });

    it("Philadelphia's taxes, with the Net Profits Tax for a business", () => {
      const philadelphia = toAdd(golden("pa-hoh-two-children")).find((each) => each.form.startsWith("Philadelphia's taxes"))!;
      expect(philadelphia.why).toContain("you owe the City's Wage Tax on all your wages, wherever you work (3.74% through June 30, 2026, then 3.735%)");
      expect(philadelphia.why).not.toContain("Net Profits Tax");
      expect(philadelphia.why).toContain("Taxi prepares none of these");
      const business = toAdd(changed("pa-self-employed", { answers: { p1: { paLocality: "philadelphia" } } })).find((each) => each.form.startsWith("Philadelphia's taxes"))!;
      expect(business.why).toContain("Your business is subject to Philadelphia's Net Profits Tax");
    });

    it("the Working Pennsylvanians Tax Credit, estimated beside the return and left out of the PA-40", () => {
      const input = golden("pa-low-income-one-child");
      const evaluation = new Evaluation(rules, input);
      const credit = toAdd(input).find((each) => each.form.includes("Working Pennsylvanians Tax Credit"))!;
      expect(credit.why).toContain("\"The Department of Revenue will automatically calculate your WPTC.\"");
      expect(credit.why).toContain("Taxi estimates it at 10% of your federal earned income credit");
      expect(evaluation.result().people[0]!.lines.find((line) => line.id === "PA.wptc")!.value).toBe("409");
      // The refund is the withholding and tax forgiveness only.
      expect(evaluation.line("p1", "PA40.30").value?.toString()).toBe("368");
    });

    it("the W-2 reconciliation worksheet when box 5 is more than box 16", () => {
      const input = changed("pa-single", { slips: golden("pa-single").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "16": "39000" } } : slip)) });
      expect(toAdd(input).map((each) => each.form)).toContain("PA-40 W-2 RW, Reconciliation Worksheet");
      expect(toAdd(golden("pa-single")).map((each) => each.form)).not.toContain("PA-40 W-2 RW, Reconciliation Worksheet");
    });

    it("that a PA-40 isn't required at $33 of income or less, though Taxi prepared it", () => {
      const notRequired = "Pennsylvania's filing requirement doesn't ask you to file PA-40 for 2026: Taxi prepared it all the same. File it to get back Pennsylvania tax withheld, or a refundable Pennsylvania credit, on it";
      const low = changed("pa-single", { slips: golden("pa-single").slips.filter((slip) => slip.type !== "W2"), answers: { p1: { hasWages: false } } });
      expect(new Evaluation(rules, low).line("p1", "PA40.9").value?.toString()).toBe("120");
      const tiny = changed("pa-single", { slips: [{ id: "i1", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "30" } }], answers: { p1: { hasWages: false } } });
      expect(notesOf(rules, new Evaluation(rules, tiny), "p1", "finish")).toContain(notRequired);
      expect(notesOf(rules, new Evaluation(rules, low), "p1", "finish")).not.toContain(notRequired);
    });
  });
});
