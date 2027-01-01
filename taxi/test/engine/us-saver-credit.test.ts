import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput, type Explanation } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The saver's credit, Form 8880 to Schedule 3 line 4 (rules/us/2025/saver.yaml; incident SUG-8947 F3, Fix C SUG-8956;
// Figures SUG-8950 §C and, for 2026, SUG-9425). The golden cases (us-2026 f8880-*.json) match the lines to the cent;
// these check the year's dates in the questions' words and who is asked each new answer: only where Form 8880 can give
// that person a credit (Chengjun Yuan's conditions of 2026-12-19, card 4444d670 on SUG-8947).

const rules2025 = rulesFor("us", 2025)!;
const rules2026 = rulesFor("us", 2026)!;

const golden = (name: string): EngineInput => structuredClone(goldenInput(`us-2026/${name}`));
/** The questions the return reads for a person, in the order the rules reach them. */
const asked = (input: EngineInput, personId = "p1") =>
  new Evaluation(rules2026, input).result().people.find((person) => person.personId === personId)!.questions;
const SAVER = ["hasSaverContributions", "ableContribution", "saverOtherContributions", "saverDistributions", "saverDistributionsNotJoint"];
const saverAsked = (input: EngineInput, personId = "p1") => asked(input, personId).filter((id) => SAVER.includes(id) || id === "fullTimeStudentSelf");

describe("the saver's credit's dates", () => {
  it("asks for 2026 the distributions from January 1, 2024, through the 2026 return's due date, not 2023's", () => {
    const question = rules2026.questions.get("saverDistributions")!;
    expect(question.ask).toBe(
      "Retirement plan, IRA and ABLE account distributions you received from January 1, 2024, through April 14, 2027 (October 14, 2027, if you get an extension to file your 2026 return)",
    );
    expect(question.help).toContain("code G or H in box 7a of your 2026 Form 1099-R");
    expect(question.help).toContain("through June 14, 2027");
    expect(`${question.ask} ${question.help}`).not.toContain("2023");
    expect(rules2026.lines.get("US.ownSaverDistributions")!.source).toContain("received after 2023 and before the due date");
  });

  it("asks for 2025 the distributions from January 1, 2023, and tests the 2025 birth date", () => {
    expect(rules2025.questions.get("saverDistributions")!.ask).toBe(
      "Retirement plan, IRA and ABLE account distributions you received from January 1, 2023, through April 14, 2026 (October 14, 2026, if you get an extension to file your 2025 return)",
    );
    expect(rules2025.lines.get("US.saverPerson")!.source).toContain("born after January 1, 2008");
    expect(rules2026.lines.get("US.saverPerson")!.source).toContain("born after January 1, 2009");
  });

  it("counts someone born on January 1, 2009 as 18 at the end of 2026, and someone born a day later as not", () => {
    const line = (birthDate: string) => {
      const input = golden("f8880-born-january-1-2009");
      input.people[0]!.birthDate = birthDate;
      return new Evaluation(rules2026, input).line("p1", "US.saverPerson").value?.toString();
    };
    expect([line("2008-12-31"), line("2009-01-01"), line("2009-01-02")]).toEqual(["1", "1", "0"]);
  });
});

describe("who the saver's credit asks", () => {
  it("asks the contributions, the student test and the distributions where the credit can apply, the student test first when IRA contributions already count", () => {
    // f8880-ira-single: AGI 24,250, tax left 818, a traditional IRA contribution.
    expect(saverAsked(golden("f8880-ira-single"))).toEqual(["fullTimeStudentSelf", "hasSaverContributions", "ableContribution", "saverOtherContributions", "saverDistributions"]);
    // Without it, the contributions Deductions and the W-2s don't show come first, and the student test only after a Yes.
    const able = golden("f8880-ira-single");
    able.answers.p1 = { ...able.answers.p1, hasIraContribution: false };
    expect(saverAsked(able)).toEqual(["hasSaverContributions", "ableContribution", "saverOtherContributions", "fullTimeStudentSelf", "saverDistributions"]);
  });

  it("asks nothing new over line 9's limit, with no tax left, or of someone under 18", () => {
    expect(saverAsked(golden("f8880-w2-code-d-1-over"))).toEqual([]);
    expect(saverAsked(golden("f8880-abroad-excluded-wages"))).toEqual([]);
    expect(saverAsked(golden("f8880-no-tax-left"))).toEqual([]);
    expect(saverAsked(golden("f8880-born-january-2-2009"))).toEqual([]);
  });

  it("asks someone who can be claimed whether they are only once they have contributions, and a claimed person nothing after it", () => {
    // f8880-claimed-as-dependent: $1,000 to a Roth IRA, claimed by a parent: no student test and no distributions.
    const claimed = golden("f8880-claimed-as-dependent");
    expect(saverAsked(claimed)).toEqual([]);
    expect(asked(claimed)).toContain("claimedAsDependent");
    // Without contributions, being claimed changes nothing here: it isn't asked, and the credit is 0 and complete.
    claimed.answers.p1 = { ...claimed.answers.p1, hasRothContribution: false, hasSaverContributions: false };
    delete claimed.answers.p1!.claimedAsDependent;
    expect(asked(claimed)).not.toContain("claimedAsDependent");
    const line = new Evaluation(rules2026, claimed).line("p1", "S3.4");
    expect([line.value?.toString(), line.status]).toEqual(["0", "complete"]);
  });

  it("asks the student test and the distributions only of someone with contributions", () => {
    const input = golden("f8880-ira-single");
    input.answers.p1 = { ...input.answers.p1, hasIraContribution: false, hasSaverContributions: false };
    expect(saverAsked(input)).toEqual(["hasSaverContributions"]);
    const line = new Evaluation(rules2026, input).line("p1", "S3.4");
    expect([line.value?.toString(), line.status]).toEqual(["0", "complete"]);
  });

  it("asks, filing jointly, each spouse's distributions where either column can give a credit, and the part not filed jointly only where the other's can", () => {
    const input = golden("f8880-joint-distribution-exception");
    // Noa answers No to the ABLE and other plan contributions, so their two amounts aren't asked.
    expect(saverAsked(input, "p1")).toEqual(["fullTimeStudentSelf", "hasSaverContributions", "saverDistributions", "saverDistributionsNotJoint"]);
    expect(saverAsked(input, "p2")).toEqual(expect.arrayContaining(["saverDistributions", "saverDistributionsNotJoint"]));
    // Noa's column alone can give a credit when Eli has no contributions: Noa's distributions are asked, and Noa's part
    // not filed jointly isn't (it reduces only Eli's column).
    input.answers.p2 = { ...input.answers.p2, hasIraContribution: false };
    input.slips = input.slips.filter((slip) => slip.person !== "p2" || !("12E" in slip.boxes));
    input.slips.push({ id: "p2-w2-1", person: "p2", type: "W2", issuer: "Bay Library", boxes: { 1: "20000", 2: "900", 3: "21000", 4: "1302.00", 5: "21000", 6: "304.50" } });
    expect(saverAsked(input, "p1")).toEqual(["fullTimeStudentSelf", "hasSaverContributions", "saverDistributions"]);
    expect(saverAsked(input, "p2")).toEqual(expect.arrayContaining(["saverDistributions", "saverDistributionsNotJoint"]));
  });

  it("counts, filing jointly, the distributions of a spouse who can't take the credit against the other's column", () => {
    // f8880-joint-distribution-exception with Eli a full-time student (column (b)'s line 3 is 0), and Eli's $2,000 received
    // in a year filed jointly: Noa's line 4 is $1,000 + $2,000, line 5 $3,500 - $3,000 = $500, line 7 $500, and at 50%
    // line 10 $250, within the $1,633 of tax.
    const input = golden("f8880-joint-distribution-exception");
    input.answers.p2 = { ...input.answers.p2, fullTimeStudentSelf: true, saverDistributionsNotJoint: "0" };
    const evaluation = new Evaluation(rules2026, input);
    const lines = (personId: string, ids: string[]) => ids.map((id) => evaluation.line(personId, id).value?.toString());
    expect(lines("p2", ["F8880.3", "F8880.4", "F8880.6"])).toEqual(["0", "3000", "0"]);
    expect(lines("p1", ["F8880.3", "F8880.4", "F8880.5", "F8880.6", "F8880.7", "F8880.10", "F8880.12", "S3.4"])).toEqual(["3500", "3000", "500", "500", "500", "250", "250", "250"]);
    expect(saverAsked(input, "p2")).toEqual(expect.arrayContaining(["fullTimeStudentSelf", "saverDistributions", "saverDistributionsNotJoint"]));
  });

  it("asks a claimed dependent or a student whose IRA contributions already count nothing about the other contributions", () => {
    // f8880-claimed-as-dependent and f8880-full-time-student: $1,000 to a Roth IRA each, so line 3 reads the person's
    // tests anyway; failing one, nothing else they put in can change the return.
    for (const name of ["f8880-claimed-as-dependent", "f8880-full-time-student"]) {
      const input = golden(name);
      delete input.answers.p1!.hasSaverContributions;
      expect(asked(input)).not.toContain("hasSaverContributions");
      const line = new Evaluation(rules2026, input).line("p1", "S3.4");
      expect([line.value?.toString(), line.status]).toEqual(["0", "complete"]);
    }
  });

  it("names Form 8880 on the preparer's return only, asking the spouse of a joint return nothing for it", () => {
    // ms-care-benefits-taxable-joint: dependent care benefits in box 10 of a W-2, the joint AGI within line 9's limit.
    // The spouse's side of a joint return has no AGI of its own to work out for Form 8880.
    const input = structuredClone(goldenInput("us-2026/ms-care-benefits-taxable-joint"));
    const spouse = new Evaluation(rules2026, input).result().people.find((person) => person.personId === "p2")!;
    expect(spouse.questions.filter((id) => ["paidForCare", "careBenefitsCarriedOver", "careBenefitsForfeited"].includes(id))).toEqual([]);
    expect(spouse.estimates).toEqual([]);
    // Filing separately, the spouse has a return of their own, with its own Form 8880: f8880-ira-single's person as the
    // spouse of someone filing separately.
    const separate = golden("f8880-ira-single");
    separate.people = [
      { ...separate.people[0]!, id: "p0", name: "Ada Vale", role: "self" },
      { ...separate.people[0]!, id: "p1", role: "spouse" },
    ];
    separate.family = { ...separate.family, maritalStatus: "married", filingStatus: "separate" };
    const married = { livedApartAllYear: false, partnerNotMarried: false, livedInCommunityState: false };
    separate.answers.p0 = { ...separate.answers.p1, ...married, hasIraContribution: false, hasSaverContributions: false };
    separate.answers.p1 = { ...separate.answers.p1, ...married };
    const named = (personId: string) =>
      formsToAdd(rules2026, new Evaluation(rules2026, separate), personId).filter(({ form }) => form.startsWith("Form 8880")).map(({ form }) => form);
    expect([named("p1"), named("p0")]).toEqual([["Form 8880, Credit for Qualified Retirement Savings Contributions"], []]);
  });

  it("gives, filing jointly, the spouse's column (b) with Form 8880 to fill in", () => {
    // f8880-joint-distribution-exception: Eli's column is $500 of IRA and $1,000 of 403(b) contributions, less $3,000 of
    // distributions (Eli's own $2,000 and Noa's $1,000).
    const named = (input: EngineInput) =>
      formsToAdd(rules2026, new Evaluation(rules2026, input), "p1").filter(({ form }) => form.startsWith("Form 8880")).map(({ why }) => why);
    const [joint] = named(golden("f8880-joint-distribution-exception"));
    expect(joint).toContain("Column (b) is your spouse's: line 1 $500.00, line 2 $1,000.00, line 3 $1,500.00, line 4 $3,000.00, line 5 $0.00 and line 6 $0.00");
    expect(named(golden("f8880-ira-single"))[0]).not.toContain("Column (b)");
  });

  it("asks, among the plans at work, only what box 12 of the W-2 doesn't show, the Thrift Savings Plan's too", () => {
    const help = rules2026.questions.get("saverOtherContributions")!.help!;
    expect(help).toContain("the federal Thrift Savings Plan or another plan only where box 12 doesn't show them");
    expect(help).toContain("what box 12 shows is counted already");
  });

  it("keeps a blank amount unanswered, never 0", () => {
    const input = golden("f8880-ira-single");
    delete input.answers.p1!.saverDistributions;
    const line = new Evaluation(rules2026, input).line("p1", "S3.4");
    expect([line.value, line.status]).toEqual([null, "missing"]);
    // The page saves an amount left blank as 0 unless its question is required (ModuleStep): each of these is, in both
    // years, 2026's saverDistributions included, which replaces 2025's whole.
    for (const rules of [rules2025, rules2026]) {
      for (const id of ["ableContribution", "saverOtherContributions", "saverDistributions", "saverDistributionsNotJoint"]) {
        const question = rules.questions.get(id)!;
        expect([rules.year, id, question.type, question.module, question.default, question.required]).toEqual([rules.year, id, "money", "credits", undefined, true]);
      }
    }
  });
});

describe("the saver's credit in an explanation", () => {
  /** Each explanation under `explanation` once, however many lines read it. */
  function written(explanation: Explanation, seen = new Set<Explanation>()): Set<Explanation> {
    if (seen.has(explanation)) return seen;
    seen.add(explanation);
    for (const each of explanation.inputs) written(each, seen);
    return seen;
  }
  const under = (explanation: Explanation, ref: string) => [...written(explanation)].find((each) => each.ref === ref)!;

  it("writes the tax once in Total payments' explanation, though Form 8880's lines and Schedule 8812's line 13 each read it", () => {
    // Total payments reads the additional child tax credit, whose line 13 reads the tax (line 18) and Schedule 3 line 4,
    // whose Form 8880 reads the tax left through each line that can give the credit. Written again under each, its
    // explanation was 590,950,210 entries here, more than a browser tab holds, where main's longest is 211 M (SUG-10476).
    const explanation = new Evaluation(rules2026, golden("f8880-hoh-care-ctc")).explain("p1", "line.F1040.33");
    const tax = under(under(explanation, "line.S8812.13"), "line.F1040.18");
    expect(tax.value).not.toBeNull();
    expect(under(under(explanation, "line.US.saverTaxLeft"), "line.F1040.18")).toBe(tax);
    expect(written(explanation).size).toBeLessThan(10_000);
  });
});
