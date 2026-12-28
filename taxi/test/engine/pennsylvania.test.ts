import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, formsToAdd, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import { leftInModule } from "../../src/app/shared/progress.ts";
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
    // A dependent claims it only when the person who claims them qualifies (and is their parent, grandparent or foster parent).
    const student = changed("pa-dependent-student", { answers: { p1: { paClaimerQualifies: false } } });
    expect(new Evaluation(rules, student).line("p1", "PA40.21").value?.toString()).toBe("0");
    // A grandchild counts as a dependent child; a niece or nephew doesn't.
    const family = golden("pa-low-income-one-child");
    family.family.dependants[0]!.answers = { ...family.family.dependants[0]!.answers, relationship: "descendant", paGrandchild: true };
    expect(new Evaluation(rules, family).line("p1", "PA.spChildren").value?.toString()).toBe("1");
    family.family.dependants[0]!.answers!.paGrandchild = false;
    expect(new Evaluation(rules, family).line("p1", "PA.spChildren").value?.toString()).toBe("0");
  });

  it("gives a dependent tax forgiveness only under a parent, grandparent or foster parent who qualifies", () => {
    // Schedule SP's instructions (2025): a dependent child is eligible on the Schedule SP of "his or her parents,
    // grandparents, or foster parents" (Who Is Eligible), and "an aunt, uncle, or unrelated person cannot claim a child as a
    // dependent" (Section II). The question asks for both, so a dependent of an aunt answers No.
    const question = rules.questions.get("paClaimerQualifies")!;
    expect(question.ask).toMatch(/your parent \(natural, adoptive or step\), grandparent or foster parent/);
    expect(question.help).toMatch(/aunt, uncle or unrelated person/);
    const ofAnAunt = new Evaluation(rules, changed("pa-dependent-student", { answers: { p1: { paClaimerQualifies: false } } }));
    expect(["PA40.12", "PA.spCould", "PASP.1", "PASP.11", "PA40.21"].map((id) => ofAnAunt.line("p1", id).value?.toString())).toEqual(["92", "0", "0", "0", "0"]);
  });

  it("splits a joint return's student loan interest deduction by the interest each spouse paid (Q1)", () => {
    const split = (self: string, spouse: string) => {
      const input = changed("pa-joint", {
        answers: { p1: { hasStudentLoan: true, studentLoanInterest: "0" }, p2: { hasStudentLoan: true, studentLoanInterest: "0" } },
        add: [
          { id: "e1", person: "p1", type: "F1098E", issuer: "Example Loans", boxes: { "1": self } },
          { id: "e2", person: "p2", type: "F1098E", issuer: "Example Loans", boxes: { "1": spouse } },
        ],
      });
      const evaluation = new Evaluation(rules, input);
      return [evaluation.line("p1", "S1.21").value?.toString(), evaluation.line("p1", "PAO.7c").value?.toString(), evaluation.line("p2", "PAO.7c").value?.toString()];
    };
    // $1,000 and $1,500 of interest: the federal deduction after its phase-out is $1,082.50, so 40% of it, $433, is the
    // person preparing's on Schedule O line 7, and the rest of the rounded $1,083, $650, the spouse's.
    expect(split("1000", "1500")).toEqual(["1082.5", "433", "650"]);
    // Half each: $541.25 rounds to $541, and the spouse's is the rest, $542, so the two add up to the rounded deduction.
    expect(split("1500", "1500")).toEqual(["1082.5", "541", "542"]);
  });

  it("decides whether tax forgiveness could apply on Schedule SP's rounded lines", () => {
    // $12,000 of wages and a death distribution of $6,250.40, with one child: line 4 is $6,250, so eligibility income is
    // $18,250, the last band of Table 1 ($16,000 + $2,250): 10% of the $368 tax is forgiven.
    const input = golden("pa-forgiveness-inherited-ira");
    input.slips = input.slips.map((slip) => (slip.boxes["7A"] === "4" ? { ...slip, boxes: { ...slip.boxes, "1": "6250.40" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect([evaluation.line("p1", "PASP.11").value?.toString(), evaluation.line("p1", "PA40.21").value?.toString()]).toEqual(["18250", "37"]);
  });

  it("asks a spouse who isn't a Pennsylvania resident none of its questions, on separate returns", () => {
    // Tax forgiveness of a couple filing separately reads the other spouse's income (PA.spCoupleShare), here a New Jersey
    // resident's, with tax-exempt interest and dividends: none of Pennsylvania's questions about their own forms is theirs.
    const input = golden("pa-separate");
    input.people[1]!.province = "NJ";
    for (const id of Object.keys(input.answers.p2!)) if (/^pa[A-Z0-9]/.test(id)) delete input.answers.p2![id];
    input.answers.p2 = { ...input.answers.p2, hasInterest: true, hasDividends: true };
    input.slips = [
      ...input.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NJ" } } : slip)),
      { id: "p2-int-9", person: "p2", type: "INT", issuer: "Example Bank", boxes: { "1": "0", "8": "300" } },
      { id: "p2-div-9", person: "p2", type: "DIV", issuer: "Example Fund", boxes: { "1A": "500" } },
    ];
    const result = new Evaluation(rules, input).result();
    expect(result.people.find((each) => each.personId === "p2")!.questions.filter((id) => /^pa[A-Z0-9]/.test(id))).toEqual([]);
    expect(blockers(input).p2!.filter((text) => /Pennsylvania/.test(text))).toEqual([]);
  });

  it("asks none of its questions before the state someone lived in is given", () => {
    // A new 2026 return, before Personal info's state is saved: the local tax forms of Finish read paLocality only once a
    // PA-40 is filed.
    for (const name of ["pa-single", "pa-joint"]) {
      const input = golden(name);
      for (const person of input.people) person.province = null;
      for (const answers of Object.values(input.answers)) for (const id of Object.keys(answers)) if (/^pa[A-Z0-9]/.test(id)) delete answers[id];
      for (const person of new Evaluation(rules, input).result().people) {
        expect([name, person.personId, person.questions.filter((id) => /^pa[A-Z0-9]/.test(id))]).toEqual([name, person.personId, []]);
        expect(person.missing.map((each) => each.question).filter((question) => /^pa[A-Z0-9]/.test(question))).toEqual([]);
      }
    }
  });

  it("counts the other spouse's dependants for a couple's tax forgiveness as Pennsylvania does, a niece as no child", () => {
    // $10,000 each, filing separately and not separated, the New Jersey spouse claiming a niece: $20,000 is past Table 2's
    // $15,250 with no child, so nothing could be forgiven and nothing is refused.
    const w2 = (person: string, state: string): InputSlip => ({ id: `${person}-w2`, person, type: "W2", issuer: "Example Works", boxes: { "1": "10000", "5": "10000", "15": state, "16": "10000", "17": state === "PA" ? "307" : "0" } });
    const input = changed("pa-separate", { slips: [w2("p1", "PA"), w2("p2", "NJ")], answers: { p1: { hasInterest: false, paSeparated: false } } });
    input.people[1]!.province = "NJ";
    for (const id of Object.keys(input.answers.p2!)) if (/^pa[A-Z0-9]/.test(id)) delete input.answers.p2![id];
    input.answers.p2 = { ...input.answers.p2, hasInterest: false };
    input.family.dependants = [
      { id: "d1", name: "Kim Gray", birthDate: "2015-05-05", claimedBy: "p2", answers: { relationship: "descendant", paGrandchild: false, monthsWithYou: "12", hasSSN: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, releasedToOther: false } },
    ];
    expect(unhandled(input, "p1").filter((text) => text.startsWith("Tax forgiveness"))).toEqual([]);
    const evaluation = new Evaluation(rules, input);
    expect([evaluation.line("p1", "PA40.12").value?.toString(), evaluation.line("p1", "PA40.21").value?.toString()]).toEqual(["307", "0"]);
  });

  // Incident SUG-10842, PA1 (SUG-10843 §2): the U.S. territories' bond interest is on PA Schedule A line 2 with the rest of
  // box 8, and comes off on line 8 from its own question; Schedule SP still counts it. The amounts are the golden cases'
  // (pa-territory-*.json).
  describe("takes the U.S. territories' bond interest off on PA Schedule A line 8", () => {
    const TERRITORIES = "paExemptInterestTerritories";
    const asked = (input: EngineInput) =>
      Object.fromEntries(new Evaluation(rules, input).result().people.map((person) => [person.personId, person.questions.includes(TERRITORIES)]));
    const bond = (person: string, amount: string): InputSlip => ({ id: `${person}-int-9`, person, type: "INT", issuer: "Example Securities", boxes: { "8": amount } });

    it("asks for it only on a Pennsylvania return with tax-exempt interest (box 8), and only of a Pennsylvania resident", () => {
      expect(asked(golden("pa-single"))).toEqual({ p1: false });
      expect(asked(golden("pa-territory-and-other-state-bonds"))).toEqual({ p1: true });
      // A Florida resident with the same slips files no PA-40.
      const florida = golden("pa-territory-and-other-state-bonds");
      florida.people[0]!.province = "FL";
      for (const id of Object.keys(florida.answers.p1!)) if (/^pa[A-Z0-9]/.test(id)) delete florida.answers.p1![id];
      expect(asked(florida)).toEqual({ p1: false });
      // Separate returns: a spouse in Pennsylvania with box 8 is asked on their own PA-40; one living in New Jersey isn't.
      const separate = changed("pa-territory-bond-interest-separate", { add: [bond("p2", "400")], answers: { p2: { hasInterest: true, nomineeAmounts: false, paExemptInterestPa: "0" } } });
      expect(asked(separate)).toEqual({ p1: true, p2: true });
      separate.people[1]!.province = "NJ";
      separate.slips = separate.slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NJ" } } : slip));
      for (const id of Object.keys(separate.answers.p2!)) if (/^pa[A-Z0-9]/.test(id)) delete separate.answers.p2![id];
      expect(asked(separate)).toEqual({ p1: true, p2: false });
      // Pennsylvania's question names Puerto Rico; New Jersey's own questions may name U.S. territory bonds too.
      expect(blockers(separate).p2!.filter((text) => /Pennsylvania|Puerto Rico/.test(text))).toEqual([]);
      // A joint PA-40: each spouse is asked about their own box 8.
      expect(asked(golden("pa-retirees-joint"))).toEqual({ p1: true, p2: false });
      expect(asked(changed("pa-retirees-joint", { add: [bond("p2", "800")], answers: { p2: { hasInterest: true, nomineeAmounts: false } } }))).toEqual({ p1: true, p2: true });
    });

    it("takes a joint return's spouse's own off on their Schedule A, and counts it for tax forgiveness", () => {
      const before = new Evaluation(rules, golden("pa-retirees-joint"));
      // The spouse's $800 of box 8: $600 from Guam's bonds, and $200 from another state's, taxed.
      const input = changed("pa-retirees-joint", {
        add: [bond("p2", "800")],
        answers: { p2: { hasInterest: true, nomineeAmounts: false, paExemptInterestPa: "0", [TERRITORIES]: "600" } },
      });
      const after = new Evaluation(rules, input);
      const spouse = after.result().people.find((person) => person.personId === "p2")!;
      expect([spouse.estimates, spouse.missing, spouse.unhandled]).toEqual([[], [], []]);
      expect(["PAA.2", "PAA.8", "PAA.9", "PAA.16"].map((id) => after.line("p2", id).value?.toString())).toEqual(["800", "600", "600", "200"]);
      // The joint PA-40 taxes the other $200 (line 2: $3,000 and $200); Schedule SP line 2 counts the $600: $3,000 and $600.
      expect(["PA40.2", "PA.spExempt", "PASP.2", "PASP.11"].map((id) => [before.line("p1", id).value?.toString(), after.line("p1", id).value?.toString()])).toEqual([
        ["3000", "3200"],
        ["3000", "3600"],
        ["3000", "3600"],
        ["6000", "6800"],
      ]);
      for (const id of ["PA40.12", "PA40.21", "PA40.28"]) expect(after.line("p1", id).status, id).toBe("complete");
    });

    it("refuses Pennsylvania's and the territories' parts together over box 8, and stops the printing", () => {
      const message = "The interest from Pennsylvania's and U.S. territories' bonds can't be more than your tax-exempt interest (Form 1099-INT, box 8): check it on Income";
      const over = changed("pa-territory-and-other-state-bonds", { answers: { p1: { paExemptInterestPa: "1500.01" } } });
      expect(unhandled(over)).toEqual([message]);
      expect(blockers(over).p1).toContain(message);
      expect(new Evaluation(rules, over).line("p1", "PA40.28").value).toBeNull();
      // $1,500 and $1,500 are all of box 8: not refused.
      const all = new Evaluation(rules, changed("pa-territory-and-other-state-bonds", { answers: { p1: { paExemptInterestPa: "1500" } } }));
      expect(["PAA.6", "PAA.8", "PAA.10"].map((id) => all.line("p1", id).value?.toString())).toEqual(["1500", "1500", "120"]);
      // $100.50 and $100.50 of $201, each rounded to the dollar: line 8 takes only what line 6 leaves of line 2, so lines 9
      // and 10 hold all of box 8 and the taxable interest, and Schedule SP counts $201, not $202.
      const halves = new Evaluation(rules, changed("pa-territory-and-other-state-bonds", {
        slips: golden("pa-territory-and-other-state-bonds").slips.map((slip) => (slip.boxes["8"] ? { ...slip, boxes: { "8": "201" } } : slip)),
        answers: { p1: { paExemptInterestPa: "100.50", [TERRITORIES]: "100.50" } },
      }));
      expect(["PAA.2", "PAA.6", "PAA.8", "PAA.9", "PAA.10", "PA.spExempt"].map((id) => halves.line("p1", id).value?.toString())).toEqual(["201", "101", "100", "201", "120", "201"]);
      // A spouse's own, on a joint PA-40: refused on their return, and named on the one Finish prints.
      const spouse = changed("pa-retirees-joint", {
        add: [bond("p2", "800")],
        answers: { p2: { hasInterest: true, nomineeAmounts: false, paExemptInterestPa: "300", [TERRITORIES]: "600" } },
      });
      expect(unhandled(spouse, "p2")).toEqual([message]);
      expect(blockers(spouse).p1).toContain(`Spouse: ${message}`);
      expect(new Evaluation(rules, spouse).line("p1", "PA40.28").value).toBeNull();
    });

    it("leaves a return whose answers came before the question with it to answer: Income and Finish wait for it", () => {
      const input = golden("pa-territory-and-other-state-bonds");
      delete input.answers.p1![TERRITORIES];
      const evaluation = new Evaluation(rules, input);
      const person = evaluation.result().people[0]!;
      const question = rules.questions.get(TERRITORIES)!;
      // Its default, 0, stands in: the tax as before this fix, marked an estimate.
      expect(person.estimates).toEqual([{ question: TERRITORIES, ask: question.ask, assumed: "0" }]);
      expect(["PAA.8", "PA40.2", "PA40.12"].map((id) => [evaluation.line("p1", id).value?.toString(), evaluation.line("p1", id).status])).toEqual([
        ["0", "estimate"],
        ["2620", "estimate"],
        ["1247", "estimate"],
      ]);
      // The Income step isn't done while it is unanswered, and Finish names it before printing.
      const slips = input.slips.map((slip) => ({ ...slip, personId: slip.person, status: "confirmed" as const, source: "manual" as const, documentId: null, unsure: [], confirmedAt: 1, updatedAt: 1 }));
      expect(leftInModule(rules, "income", input.answers.p1!, slips, person.questions)).toEqual([{ question: TERRITORIES, ask: question.ask, reason: "unanswered" }]);
      expect(blockers(input).p1).toEqual([expect.stringMatching(/^Not answered yet: Of your tax-exempt interest \(Form 1099-INT, box 8\), the part from bonds of Puerto Rico/)]);
    });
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
        "a second W-2 for no state, its box 16 entered as 0",
        changed("pa-single", { add: [{ id: "w9", person: "p1", type: "W2", issuer: "Example Remote", boxes: { "1": "30000", "5": "30000", "16": "0" } }] }),
        "A Form W-2 shows no Pennsylvania wages (box 15 PA, box 16). Pennsylvania taxes your wages from anywhere, by its own rules; without box 16 they're reconciled on the PA-40 W-2 RW, which Taxi doesn't prepare. Ask your employer for a W-2 with box 16, or enter it at Confirm",
      ],
      [
        "a second W-2 for a state without income tax, its box 16 at 0",
        changed("pa-single", { add: [{ id: "w9", person: "p1", type: "W2", issuer: "Example Remote", boxes: { "1": "30000", "5": "30000", "15": "TX", "16": "0" } }] }),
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
      [
        "a spouse's pension not from a plan they retired from",
        changed("pa-retirees-joint", {
          slips: golden("pa-retirees-joint").slips.map((slip) => (slip.type === "R" ? { ...slip, id: "p2-r-0", person: "p2" } : slip)),
          answers: { p1: { hasPension: false }, p2: { hasPension: true, paRetiredFromPlan: false } },
        }),
        "Pennsylvania taxes a pension or annuity of your spouse's that isn't from an employer plan they retired from after meeting its age or service conditions: by cost recovery, or, for a commercial annuity, as interest on PA Schedule A line 11. Taxi doesn't work that out yet",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
        expect(new Evaluation(rules, input).result().people[0]!.lines.find((line) => line.id === "PA40.28")!.value).toBeNull();
      });
    }

    it("a W-2 for another state once, in the shared words, and a spouse living in another state the same way", () => {
      const ownW2 = (text: string) => text.startsWith("A Form W-2");
      const nj = changed("pa-single", { slips: golden("pa-single").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NJ" } } : slip)) });
      expect(unhandled(nj).filter(ownW2)).toEqual([]);
      expect(unhandled(nj).filter((text) => text.startsWith("A form shows wages, or state tax withheld, for a state other than Pennsylvania"))).toHaveLength(1);
      const couple = changed("pa-joint", { slips: golden("pa-joint").slips.map((slip) => (slip.person === "p2" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NJ" } } : slip)) });
      couple.people[1]!.province = "NJ";
      expect(unhandled(couple).filter(ownW2)).toEqual([]);
      expect(unhandled(couple).filter((text) => text.startsWith("One of you lived in another state on December 31"))).toHaveLength(1);
      // The other way round: the person preparing lives in New Jersey, with a New Jersey W-2, and the spouse in Pennsylvania.
      const mirror = changed("pa-joint", { slips: golden("pa-joint").slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "NJ" } } : slip)) });
      mirror.people[0]!.province = "NJ";
      expect(unhandled(mirror).filter(ownW2)).toEqual([]);
      expect(unhandled(mirror).filter((text) => text.startsWith("One of you lived in another state on December 31"))).toHaveLength(1);
      // Spouses in two states whose W-2s are all for Pennsylvania: refused once, as spouses in two states, and no W-2 is
      // called a form for another state, whichever of them lives in Florida.
      for (const away of [1, 0]) {
        const florida = golden("pa-joint");
        florida.people[away]!.province = "FL";
        expect(unhandled(florida), `p${away + 1} in Florida`).toEqual([
          "One of you lived in another state on December 31: with a joint federal return, your Pennsylvania return is then the PA-40 with Schedule PY (part-year resident) or NRH (nonresident), or a return apart from your spouse's, which Taxi doesn't prepare",
        ]);
      }
    });

    it("tax forgiveness for a married head of household whose spouse is a nonresident alien, as for separate returns", () => {
      const message = "Tax forgiveness here takes both spouses' eligibility income on separate returns (PA Schedule SP, Columns B and C). Taxi doesn't work these out yet";
      const married = (answers: Record<string, string | boolean>) => {
        const input = changed("pa-low-income-one-child", { answers: { p1: { spouseNonresidentAlien: true, livedApartLastSixMonths: false, partnerNotMarried: false, ...answers } } });
        input.family.maritalStatus = "married";
        input.family.filingStatus = "separate";
        return input;
      };
      // Head of household by the nonresident alien spouse, not by living apart: Schedule SP takes the couple's income
      // unless they were separated, and Taxi doesn't have the spouse's.
      const together = married({ paSeparated: false });
      expect(new Evaluation(rules, together).line("p1", "US.hoh").value?.toString()).toBe("1");
      expect(unhandled(together)).toContain(message);
      expect(blockers(together).p1).toContain(message);
      // Separated (a written agreement): Table 1 on their own income, all of the $368 tax forgiven.
      expect(new Evaluation(rules, married({ paSeparated: true })).line("p1", "PA40.21").value?.toString()).toBe("368");
      // Head of household by living apart the last six months is Schedule SP's "separated" already: not asked.
      const apart = married({ spouseNonresidentAlien: false, livedApartLastSixMonths: true });
      expect(new Evaluation(rules, apart).result().people[0]!.questions).not.toContain("paSeparated");
      expect(new Evaluation(rules, apart).line("p1", "PA40.21").value?.toString()).toBe("368");
    });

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
      // Each W-2 on its own: another employer's box 16 above its box 5 doesn't hide it.
      const w2 = (id: string, medicare: string, pennsylvania: string): InputSlip => ({ id, person: "p1", type: "W2", issuer: `Example ${id}`, boxes: { "1": medicare, "5": medicare, "15": "PA", "16": pennsylvania, "17": "614" } });
      const offsetting = changed("pa-single", { slips: [...golden("pa-single").slips.filter((slip) => slip.type !== "W2"), w2("a", "25000", "20000"), w2("b", "15000", "20000")] });
      expect(toAdd(offsetting).map((each) => each.form)).toContain("PA-40 W-2 RW, Reconciliation Worksheet");
    });

    it("a statement from the employer when the PA tax withheld is more than 3.07% of the wages", () => {
      const statement = "A statement from your employer, with your Form W-2";
      // pa-single's W-2: $40,000 of PA wages, so up to $1,228 withheld is 3.07%.
      const withheld = (tax: string) => changed("pa-single", { slips: golden("pa-single").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "17": tax } } : slip)) });
      expect(toAdd(withheld("1300")).map((each) => each.form)).toContain(statement);
      expect(toAdd(withheld("1228")).map((each) => each.form)).not.toContain(statement);
    });

    it("what to include with the PA-40 for the care credit, the HSA deduction, tax forgiveness with children and sales", () => {
      const care = "Copies of your federal Form 2441 and Form 1040 Schedule 3, with your PA-40";
      const hsa = "Copies of pages 1 and 2 of your federal Form 1040 and of its Schedule 1, with your PA-40";
      const children = "Copies of your dependent children's birth certificates and Social Security cards, with your PA-40, the first time you claim tax forgiveness for them";
      expect(toAdd(golden("pa-low-income-one-child")).find((each) => each.form === children)!.why).toContain("Every year, for an adult, adopted or foster child");
      const sales = "Copies of your brokerage statements of the sales on PA Schedule D, with your PA-40";
      const forms = (input: EngineInput, personId = "p1") => toAdd(input, personId).map((each) => each.form).filter((form) => [care, hsa, children, sales].includes(form));
      expect(forms(golden("pa-care-credit"))).toEqual([care]);
      expect(toAdd(golden("pa-care-credit")).find((each) => each.form === care)!.why).toContain("removes the credit");
      // No federal credit, so no Schedule DC; tax forgiveness with a child instead.
      expect(forms(golden("pa-care-no-federal-credit"))).toEqual([children]);
      expect(forms(golden("pa-hsa"))).toEqual([hsa]);
      expect(forms(golden("pa-capital-loss-separate"))).toEqual([sales]);
      expect(forms(golden("pa-capital-loss-separate"), "p2")).toEqual([]);
      // A joint PA-40 is the person preparing's: both spouses' sales, on their return.
      expect(forms(golden("pa-joint-spouse-loss"))).toEqual([sales]);
      expect(forms(golden("pa-joint-spouse-loss"), "p2")).toEqual([]);
      expect(forms(golden("pa-single"))).toEqual([]);
    });

    it("that a PA-40 isn't required at $33 of income or less, though Taxi prepared it", () => {
      const notRequired = "Pennsylvania's filing requirement doesn't ask you to file PA-40 for 2026: Taxi prepared it all the same. File it to get back Pennsylvania tax withheld, or a refundable Pennsylvania credit, on it";
      const low = changed("pa-single", { slips: golden("pa-single").slips.filter((slip) => slip.type !== "W2"), answers: { p1: { hasWages: false } } });
      expect(new Evaluation(rules, low).line("p1", "PA40.9").value?.toString()).toBe("120");
      // $30 of interest with $5 of Pennsylvania tax withheld on it, and no use tax: a $5 refund, which filing it gets back.
      const tiny = changed("pa-single", {
        slips: [{ id: "i1", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "30", "15": "PA", "17": "5" } }],
        answers: { p1: { hasWages: false, paUseTax: "0" } },
      });
      expect(["PA.required", "PA40.28", "PA40.30"].map((id) => new Evaluation(rules, tiny).line("p1", id).value?.toString())).toEqual(["0", "0", "5"]);
      expect(notesOf(rules, new Evaluation(rules, tiny), "p1", "finish")).toContain(notRequired);
      expect(notesOf(rules, new Evaluation(rules, low), "p1", "finish")).not.toContain(notRequired);
      // With nothing withheld and the case's $23 of use tax (line 25), $23 is due: owed all the same, so the return is
      // filed and paid (SUG-11124).
      const owing = changed("pa-single", { slips: [{ id: "i1", person: "p1", type: "INT", issuer: "Example Bank", boxes: { "1": "30" } }], answers: { p1: { hasWages: false } } });
      expect(["PA.required", "PA40.28"].map((id) => new Evaluation(rules, owing).line("p1", id).value?.toString())).toEqual(["0", "23"]);
      expect(notesOf(rules, new Evaluation(rules, owing), "p1", "finish")).toContain(
        "Pennsylvania's filing requirement doesn't ask you to file PA-40 for 2026, but your return shows $23.00 of Pennsylvania tax due (line 28), which you owe all the same: file PA-40 and pay it by its due date, as filing alone doesn't pay it",
      );
      expect(notesOf(rules, new Evaluation(rules, owing), "p1", "finish")).not.toContain(notRequired);
    });
  });
});
