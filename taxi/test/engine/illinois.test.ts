import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { formsNotOut, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Illinois's 2026 IL-1040 (rules/us/2026/states/il/, SUG-7133; figures SUG-7125): what it refuses, each refusal
// stopping the printing; the Form IL-1040 named by its agency while it isn't out; which questions it asks of whom; and
// the boundaries the golden cases don't sit on (the exemption's 65 by the day before the birthday, the Illinois earned
// income credit's 18 and the child tax credit's 12 by the birthday itself, the use tax's limit). The amounts are the
// golden cases' (us-2026/il-*); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
type InputSlip = EngineInput["slips"][number];

/** A golden case's input with some answers changed (by person) and its slips replaced or added to. */
function changed(name: string, { answers = {}, slips, add = [] }: { answers?: Record<string, Record<string, string | boolean>>; slips?: InputSlip[]; add?: InputSlip[] } = {}): EngineInput {
  const input = golden(name);
  for (const [personId, changes] of Object.entries(answers)) input.answers[personId] = { ...input.answers[personId], ...changes };
  input.slips = [...(slips ?? input.slips), ...add];
  return input;
}

/** A separate return's golden case with the spouse's return left out of Taxi: the spouse, their answers and slips. */
function withoutSpouse(name: string, answers: Record<string, string | boolean> = {}): EngineInput {
  const input = golden(name);
  input.people = input.people.filter((person) => person.id === "p1");
  input.answers = { p1: { ...input.answers.p1, ...answers } };
  input.slips = input.slips.filter((slip) => slip.person === "p1");
  return input;
}

const SPOUSE_EXEMPTIONS =
  "Your spouse had no gross income and no one can claim them as a dependent: the Illinois Income Tax Act may then give you their exemptions on your return though you don't file jointly (35 ILCS 5/204(c) and (d)), which the Form IL-1040 instructions don't give and Taxi doesn't work out";

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString();
const illinoisQuestions = (ids: readonly string[]) => ids.filter((id) => /^il[A-Z0-9]/.test(id));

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

describe("Illinois's 2026 IL-1040", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance, and names Form IL-1040 by its agency until it is out", () => {
    const evaluation = new Evaluation(rules, golden("il-single-wages-interest"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Illinois", "0", "64"],
    ]);
    expect(formsNotOut(rules, evaluation, "p1")).toContainEqual({ agency: "Illinois Department of Revenue", forms: ["Form IL-1040"] });
    expect(blockers(golden("il-single-wages-interest")).p1).toEqual([]);
    // No caution: IDOR lets software print its own public forms unaltered without review (IL-8633-SF, step 3; SUG-10745).
    const illinois = rules.states.find((state) => state.code === "IL")!;
    for (const text of [illinois.finish, illinois.mail, illinois.disclosures ?? ""]) expect(text).not.toMatch(/hasn't confirmed|approval/);
    // A Florida resident with the same W-2 gets no IL-1040, and isn't asked Illinois's questions.
    const florida = golden("il-single-wages-interest");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^il[A-Z0-9]/.test(id)) delete florida.answers.p1![id];
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(balancesOf(rules, elsewhere.lines).map((balance) => balance.name)).toEqual(["Federal"]);
    expect(illinoisQuestions(elsewhere.questions)).toEqual([]);
  });

  it("shows the joint IL-1040 on the person preparing's return, and asks the spouse only about their own money", () => {
    const evaluation = new Evaluation(rules, golden("il-joint-children-k12"));
    const [self, spouse] = evaluation.result().people;
    expect(self!.lines.filter((each) => each.id.startsWith("IL1040.")).map((each) => each.id)).toEqual([
      "IL1040.1", "IL1040.9", "IL1040.10", "IL1040.11", "IL1040.14", "IL1040.18", "IL1040.23", "IL1040.31", "IL1040.38", "IL1040.41",
    ]);
    expect(spouse!.lines.filter((each) => each.id.startsWith("IL"))).toEqual([]);
    expect(illinoisQuestions(spouse!.questions).sort()).toEqual([
      "il529", "ilEstimatedPayments", "ilK12Expenses", "ilMilitaryPay", "ilOtherAdditions", "ilOtherCredits", "ilOtherSubtractions",
      "ilPropertyTax", "ilRetirementNotQualified", "ilVolunteerEmergencyWorker",
    ]);
    expect(self!.questions).toContain("ilUseTax");
  });

  it("asks none of its questions before the state someone lived in is given", () => {
    for (const name of ["il-single-wages-interest", "il-joint-children-k12"]) {
      const input = golden(name);
      for (const person of input.people) person.province = null;
      for (const answers of Object.values(input.answers)) for (const id of Object.keys(answers)) if (/^il[A-Z0-9]/.test(id)) delete answers[id];
      for (const person of new Evaluation(rules, input).result().people) {
        expect([name, person.personId, illinoisQuestions(person.questions)]).toEqual([name, person.personId, []]);
      }
    }
  });

  it("asks about military pay only of someone with W-2 wages, and about the property tax and K-12 credits only under the AGI limit", () => {
    expect(new Evaluation(rules, golden("il-freelancer-single")).result().people[0]!.questions).not.toContain("ilMilitaryPay");
    const over = new Evaluation(rules, golden("il-over-250000")).result().people[0]!.questions;
    expect(over).not.toContain("ilPropertyTax");
    expect(over).not.toContain("ilK12Expenses");
    expect(over).toContain("ilVolunteerEmergencyWorker");
  });

  it("gives $1,000 for 65 or older to someone born on January 1, 65 years before, and not a day later", () => {
    const born = (birthDate: string) => {
      const input = golden("il-eitc-age-66");
      input.people[0]!.birthDate = birthDate;
      return line(input, "IL1040.10b");
    };
    expect(born("1962-01-01")).toBe("1000");
    expect(born("1962-01-02")).toBe("0");
    // The line's explanation names the same day.
    expect(rules.lines.get("IL1040.10b")!.source).toContain("born on or before January 1, 1962");
  });

  it("limits the exemption of someone who can be claimed by base income, and of a couple by the line 10a chart", () => {
    // Line C checked: $2,925 only with base income of at most $2,925.
    const student = golden("il-dependent-over-2925");
    student.slips = student.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "2925", "5": "2925", "16": "2925" } } : slip));
    expect(line(student, "IL1040.10a")).toBe("2925");
    // A couple with one spouse claimable: $5,850 up to $2,925 of base income, then $2,925.
    expect(line(changed("il-joint-children-k12", { answers: { p2: { canBeClaimed: true } } }), "IL1040.10a")).toBe("2925");
  });

  it("gives the Illinois earned income credit without a child from 18 by the birthday itself, to an unmarried head of household too, never to a married person filing separately", () => {
    const born = (birthDate: string) => {
      const input = golden("il-eitc-age-66");
      input.people[0]!.birthDate = birthDate;
      return [line(input, "F1040.27a"), line(input, "IL1040.29")];
    };
    // $9,000 of wages: the federal credit needs 25; Illinois's worksheet gives $664 from 18, so $133.
    expect(born("2008-12-31")).toEqual(["0", "133"]);
    expect(born("2009-01-01")).toEqual(["0", "0"]);
    expect(born("1990-06-06")).toEqual(["664", "133"]);
    // An unmarried head of household without a qualifying child for the credit (here through a mother, a qualifying
    // relative), too young for the federal credit, takes it on the worksheet as filing single would: Step 4, question 1
    // stops only a married person filing separately or as head of household (Schedule IL-E/EITC instructions, p. 5).
    const head = golden("hoh-parent-elsewhere");
    head.people[0] = { ...head.people[0]!, province: "IL", birthDate: "2006-06-06" };
    head.answers.p1 = { ...head.answers.p1, livedInStateAllYear: true, qualifyingChildOfOther: "no" };
    head.slips = [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Works", boxes: { "1": "9000", "5": "9000", "15": "IL", "16": "9000", "17": "0" } }];
    const evaluation = new Evaluation(rules, head);
    expect([evaluation.line("p1", "US.hoh").value?.toString(), evaluation.line("p1", "F1040.27a").value?.toString()]).toEqual(["1", "0"]);
    expect(["ILEW.18", "ILEW.23", "ILE.6", "IL1040.29", "IL1040.30"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["664", "664", "664", "133", "0"]);
    head.family.dependants = [];
    expect(line(head, "IL1040.29")).toBe("133");
    // Married and filing separately, the same 20-year-old takes none.
    const separate = golden("il-married-filing-separately");
    separate.people[0]!.birthDate = "2006-06-06";
    separate.answers.p1 = { ...separate.answers.p1, qualifyingChildOfOther: "no" };
    separate.slips = separate.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "9000", "5": "9000", "16": "9000", "17": "0" } } : slip));
    expect(line(separate, "IL1040.29")).toBe("0");
  });

  it("gives the Illinois child tax credit for a child under 12 on December 31 by the birthday itself", () => {
    const child = (birthDate: string) => {
      const input = golden("il-eitc-itin-filer");
      input.family.dependants[0]!.birthDate = birthDate;
      return [line(input, "IL1040.29"), line(input, "IL1040.30")];
    };
    expect(child("2014-12-31")).toEqual(["686", "0"]);
    expect(child("2015-01-01")).toEqual(["686", "274"]);
  });

  it("counts a child for the Illinois earned income credit's EIC Table only with an SSN or an ITIN", () => {
    const child = (answers: Record<string, string | boolean>) => {
      const input = golden("il-eitc-itin-filer");
      const dependant = input.family.dependants[0]!;
      dependant.birthDate = "2015-01-01";
      dependant.answers = { ...dependant.answers, ...answers };
      // An ITIN applied for with the return asks when it is mailed (the credit for other dependents): by the due date.
      if (answers.dependantTin === "applying") input.answers.p1 = { ...input.answers.p1, w7Mailed: "onTime" };
      return [line(input, "IL1040.29"), line(input, "IL1040.30")];
    };
    expect(child({})).toEqual(["686", "274"]);
    for (const tin of ["ssn", "itin", "renewing"]) expect(child({ hasSSN: false, dependantTin: tin }), tin).toEqual(["686", "274"]);
    // Without one the filer has no qualifying child for the credit (AGI $30,100 is over the limit without a child).
    for (const tin of ["applying", "atin", "none"]) expect(child({ hasSSN: false, dependantTin: tin }), tin).toEqual(["0", "0"]);
  });

  it("works out a filer whose only child has no SSN or ITIN as one without a qualifying child, and gives the child tax credit for such a child under 12", () => {
    // The ITIN filer with $9,000 of wages and a child of 4 with an ATIN: Step 4's credit without a child, $664 on the
    // worksheet, so $133; the child tax credit's child is a qualifying child as IRC 152 says, with no number test
    // (ILCS 244(d)), so 40% of it, $53.
    const filer = (birthDate: string) => {
      const input = golden("il-eitc-itin-filer");
      input.people[0]!.birthDate = birthDate;
      input.family.dependants[0]!.birthDate = "2022-04-04";
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, hasSSN: false, dependantTin: "atin" };
      input.slips = input.slips.filter((slip) => slip.type === "W2").map((slip) => ({ ...slip, boxes: { ...slip.boxes, "1": "9000", "5": "9000", "16": "9000", "17": "0" } }));
      return [line(input, "ILEW.23"), line(input, "IL1040.29"), line(input, "IL1040.30")];
    };
    expect(filer("1987-06-06")).toEqual(["664", "133", "53"]);
    // Step 4 asks for 18: at 17 there is no credit, though the federal credit's child path has no age test.
    expect(filer("2009-06-06")).toEqual(["0", "0", "0"]);
    // With an SSN and 20, the same filer checks line 5's box for no qualifying child and 18 to 24, so line 6 is the
    // worksheet's: $999.60 of wages is $1,000 on its line 17, the EIC Table's row of $1,000 to $1,050 ($78), where Form
    // 1040's cents stay in the row of $950 to $1,000 ($75).
    const young = golden("il-eitc-itin-filer");
    young.people[0]!.birthDate = "2006-06-06";
    young.answers.p1 = { ...young.answers.p1, hasValidSSN: true };
    young.family.dependants[0]!.birthDate = "2022-04-04";
    young.family.dependants[0]!.answers = { ...young.family.dependants[0]!.answers, hasSSN: false, dependantTin: "atin" };
    young.slips = young.slips.filter((slip) => slip.type === "W2").map((slip) => ({ ...slip, boxes: { ...slip.boxes, "1": "999.60", "5": "999.60", "16": "999.60", "17": "0" } }));
    const evaluation = new Evaluation(rules, young);
    expect(["F1040.27a", "ILEW.23", "ILE.6", "IL1040.29", "IL1040.30"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["75", "78", "78", "16", "6"]);
  });

  it("gives the Illinois earned income credit only with an SSN or an ITIN", () => {
    const filer = (tin: string) => line(changed("il-eitc-itin-filer", { answers: { p1: { tin } } }), "IL1040.29");
    for (const tin of ["ssn", "itin", "renewing"]) expect(filer(tin), tin).toBe("686");
    for (const tin of ["applying", "none"]) expect(filer(tin), tin).toBe("0");
    // Filing jointly, the spouse's number counts too: a couple with $20,000 of wages and two children.
    const couple = (tin: string | null) => {
      const input = changed("il-joint-children-k12", { answers: { p2: tin === null ? {} : { hasValidSSN: false, tin } } });
      input.family.dependants = input.family.dependants.slice(0, 2);
      input.slips = input.slips.filter((slip) => slip.person === "p1" && slip.type === "W2").map((slip) => ({ ...slip, boxes: { ...slip.boxes, "1": "20000", "5": "20000", "16": "20000", "17": "0" } }));
      for (const id of ["p1", "p2"]) input.answers[id] = { ...input.answers[id], il529: "0", ilPropertyTax: "0", ilK12Expenses: "0", qualifyingChildOfOther: "no" };
      return [line(input, "F1040.27a"), line(input, "IL1040.29")];
    };
    const [federal, illinois] = couple(null);
    expect(Number(illinois)).toBe(Math.round(Number(federal) * 0.2));
    expect(couple("itin")).toEqual(["0", illinois]);
    expect(couple("none")).toEqual(["0", "0"]);
  });

  it("works a child with an ITIN in on the worksheet for a parent with an SSN, where the federal credit is the self-only one", () => {
    // The federal case of a 22-year-old with a daughter of 4 who has an ITIN, and $9,000 of wages, living in Illinois: the
    // federal credit is the self-only $664; the worksheet counts the daughter (line 5's box for such a child), $3,069 (34% of
    // $9,025, the EIC Table's one-child row of $9,000 to $9,050), so $614, and the child tax credit 40% of it, $246.
    const input = golden("eic-self-only-itin-child");
    input.people[0]!.province = "IL";
    input.answers.p1 = { ...input.answers.p1, livedInStateAllYear: true };
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "IL", "16": "9000" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(["F1040.27a", "ILEW.23", "ILE.6", "IL1040.29", "IL1040.30"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["664", "3069", "3069", "614", "246"]);
  });

  it("names every credit of Schedule ICR on line 16, the volunteer emergency worker credit included", () => {
    const input = changed("il-single-wages-interest", { answers: { p1: { ilVolunteerEmergencyWorker: true } } });
    expect([line(input, "ICR.11"), line(input, "IL1040.16")]).toEqual(["500", "500"]);
    expect(rules.lines.get("IL1040.16")!.label).toBe("Property tax, K-12 education expense and volunteer emergency worker credits (Schedule ICR)");
  });

  it("takes the federal earned income credit on line 6 when no box of line 5 applies, though the worksheet's whole dollars would give more", () => {
    // A head of household with an SSN and one child with an SSN, and $12,049.60 of wages: the federal credit's EIC Table
    // row is $12,000 to $12,050 ($4,089); the worksheet's whole-dollar line 17, $12,050, would be in the next row.
    const input = golden("il-hoh-two-children");
    input.family.dependants = input.family.dependants.slice(0, 1);
    input.answers.p1 = { ...input.answers.p1, qualifyingChildOfOther: "no" };
    input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "12049.60", "5": "12049.60", "16": "12049.60", "17": "0" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(["F1040.27a", "ILEW.23", "ILE.6", "IL1040.29", "IL1040.30"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["4089", "0", "4089", "818", "327"]);
  });

  it("works the Expanded EITC Worksheet out on its whole-dollar lines 17 and 19", () => {
    // $99.50 of interest: AGI $30,099.50 is $30,100 on line 19, whose EIC Table row ($30,100 to $30,150) gives $3,431,
    // not the row of $30,050 to $30,100 ($3,439).
    const input = golden("il-eitc-itin-filer");
    input.slips = input.slips.map((slip) => (slip.type === "INT" ? { ...slip, boxes: { ...slip.boxes, "1": "99.50" } } : slip));
    const evaluation = new Evaluation(rules, input);
    expect(["ILEW.19", "ILEW.22", "ILEW.23", "IL1040.29"].map((id) => evaluation.line("p1", id).value?.toString())).toEqual(["30100", "3431", "3431", "686"]);
  });

  it("reads every line of the Expanded EITC Worksheet it fills in, so the worksheet lists each one", () => {
    // The ITIN filer's worksheet looks up both rows: line 18 on $30,000 of earned income, line 22 on $30,100 of AGI.
    const itin = new Evaluation(rules, golden("il-eitc-itin-filer"));
    const worksheet = ["ILEW.15", "ILEW.17", "ILEW.18", "ILEW.19", "ILEW.22", "ILEW.23"];
    expect(worksheet.map((id) => itin.line("p1", id).value?.toString())).toEqual(["30000", "30000", "3447", "30100", "3431", "3431"]);
    expect(itin.linesOf("p1").filter((id) => id.startsWith("ILEW."))).toEqual(worksheet);
    // At 66, AGI on line 19 is the earned income on line 17, so line 20 leaves line 22 blank: line 19 is still listed.
    const senior = new Evaluation(rules, golden("il-eitc-age-66"));
    expect(worksheet.map((id) => senior.line("p1", id).value?.toString())).toEqual(["9000", "9000", "664", "9000", "0", "664"]);
    expect(senior.linesOf("p1").filter((id) => id.startsWith("ILEW."))).toEqual(["ILEW.15", "ILEW.17", "ILEW.18", "ILEW.19", "ILEW.23"]);
  });

  it("asks about every retirement income Illinois treats apart from lines 4b, 5b and 6b", () => {
    const question = rules.questions.get("ilRetirementNotQualified")!;
    for (const each of [/an annuity you bought/, /deferred compensation or disability plan of a private employer/, /government retirement or disability pay on a W-2/]) expect(question.ask).toMatch(each);
    for (const each of [/third-party sick pay/, /Form 4972/, /group-term life insurance paid by a retirement plan/, /net unrealized appreciation/, /U\.S\. retirement bonds/]) expect(question.help).toMatch(each);
  });

  it("asks about K-12 fees at a home school, and military pay as a dual status military technician", () => {
    expect(rules.questions.get("ilK12Expenses")!.help).toMatch(/a public, nonpublic or home school in Illinois/);
    // Each spouse may claim only what they paid (86 Ill. Adm. Code 100.2165(b)(2)(C)): one return can't take the other's fees.
    expect(rules.questions.get("ilK12Expenses")!.help).toMatch(/only one of you enters fees, and only the fees that spouse paid; the other enters none/);
    expect(rules.questions.get("ilSpouseNoIncome")!.help).toMatch(/and the Form IL-1040 instructions don't give them/);
    expect(rules.questions.get("ilMilitaryPay")!.ask).toMatch(/or as a dual status military technician/);
  });

  it("pays use tax up to $600 ($1,200 filing jointly) on the IL-1040, and refuses more", () => {
    expect(line(changed("il-single-wages-interest", { answers: { p1: { ilUseTax: "600" } } }), "IL1040.21")).toBe("600");
    expect(unhandled(changed("il-single-wages-interest", { answers: { p1: { ilUseTax: "600" } } }))).toEqual([]);
    // More than $600 before rounding: $600.49 is paid on Form ST-44 too.
    expect(unhandled(changed("il-single-wages-interest", { answers: { p1: { ilUseTax: "600.49" } } }))).toHaveLength(1);
    expect(unhandled(changed("il-joint-children-k12", { answers: { p1: { ilUseTax: "1200" } } }))).toEqual([]);
    expect(unhandled(changed("il-joint-children-k12", { answers: { p1: { ilUseTax: "1201" } } }))).toHaveLength(1);
  });

  describe("refuses what it doesn't prepare, and stops the printing", () => {
    const cases: [string, EngineInput, string][] = [
      [
        "a part-year resident (the shared refusal, in Illinois's words)",
        changed("il-single-wages-interest", { answers: { p1: { livedInStateAllYear: false } } }),
        "You didn't live in Illinois all of 2026: you file Form IL-1040 with Schedule NR, which Taxi doesn't prepare",
      ],
      [
        "a W-2 for another state, in the shared words with Illinois's reciprocity agreements",
        changed("il-single-wages-interest", { slips: golden("il-single-wages-interest").slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "WI" } } : slip)) }),
        "A form shows wages, or state tax withheld, for a state other than Illinois, or doesn't say for which state: check box 15 of each W-2 (and the state box of each 1099) at Confirm. Taxi doesn't work out the credit for tax paid to another state (Schedule CR) on your Illinois return, or what Illinois's reciprocity agreements with other states change",
      ],
      [
        "retirement income Illinois treats apart from lines 4b, 5b and 6b",
        changed("il-retirees-joint", { answers: { p1: { ilRetirementNotQualified: true } } }),
        "Retirement income Illinois treats apart from Form 1040 lines 4b, 5b and 6b (such as an annuity you bought, a private employer's deferred compensation or disability plan, or government retirement pay on a W-2) is figured on Form IL-1040 line 5 with Publication 120, which Taxi doesn't work out",
      ],
      [
        "a spouse's retirement income Illinois treats apart",
        changed("il-retirees-joint", { answers: { p2: { ilRetirementNotQualified: true } } }),
        "Your spouse's retirement income Illinois treats apart from Form 1040 lines 4b, 5b and 6b (such as an annuity they bought, a private employer's deferred compensation or disability plan, or government retirement pay on a W-2) is figured on Form IL-1040 line 5 with Publication 120, which Taxi doesn't work out",
      ],
      [
        "another Illinois addition",
        changed("il-single-wages-interest", { answers: { p1: { ilOtherAdditions: true } } }),
        "Other Illinois additions (Schedule M, Step 2), such as a withdrawal from an Illinois 529 or ABLE account not used for qualified expenses, aren't worked out by Taxi",
      ],
      [
        "a spouse's other Illinois subtraction",
        changed("il-joint-children-k12", { answers: { p2: { ilOtherSubtractions: true } } }),
        "Your spouse's other Illinois subtractions (Schedule M, Step 3), such as interest on bonds of Puerto Rico, Guam, the U.S. Virgin Islands, American Samoa or the Northern Mariana Islands, a fund's share included (line 36), contributions to an Illinois ABLE account, interest on Illinois bonds that Illinois exempts, or mutual fund dividends from U.S. government obligations, aren't worked out by Taxi",
      ],
      [
        "use tax over $600",
        changed("il-single-wages-interest", { answers: { p1: { ilUseTax: "601" } } }),
        "Illinois use tax over $600 ($1,200 filing jointly) is paid on Form ST-44, Illinois Use Tax Return, not on Form IL-1040, and Taxi doesn't prepare Form ST-44: enter 0 here and file Form ST-44",
      ],
      [
        "a certificate credit on Schedule 1299-C",
        changed("il-single-wages-interest", { answers: { p1: { ilOtherCredits: true } } }),
        "Illinois credits claimed with a certificate on Schedule 1299-C, such as the Illinois Gives credit, aren't worked out by Taxi",
      ],
      [
        "K-12 education expenses on both spouses' separate returns",
        changed("il-married-filing-separately", { answers: { p1: { ilK12Expenses: "1000" }, p2: { ilK12Expenses: "500" } } }),
        "Not filing jointly, you and your spouse share one K-12 education expense credit of at most $750 (Schedule ICR), which Taxi doesn't split between your returns: claim it on one return, with only the expenses that spouse paid, and enter none on the other",
      ],
      [
        "K-12 education expenses another parent or legal guardian of the pupils also claims, on a return Taxi doesn't prepare",
        changed("il-joint-children-k12", { answers: { p1: { ilK12OtherCustodian: true } } }),
        "Another parent or legal guardian of your pupils claims the K-12 education expense credit for them on their own Illinois return: you share one credit of at most $750 (Schedule ICR), which Taxi doesn't split with a return it doesn't prepare with yours",
      ],
      [
        "someone who can be claimed as a dependent and isn't, with base income over $2,925",
        changed("il-single-wages-interest", { answers: { p1: { canBeClaimed: true, claimedAsDependent: false } } }),
        "Someone can claim you as a dependent but doesn't: Form IL-1040 then takes away your exemption (line 10a), but the Illinois Income Tax Act takes it away only from someone who is claimed (35 ILCS 5/204(b)), and Taxi doesn't work out which one applies",
      ],
      [
        "a spouse filing jointly who can be claimed and isn't",
        changed("il-joint-children-k12", { answers: { p2: { canBeClaimed: true, claimedAsDependent: false } } }),
        "Someone can claim you or your spouse as a dependent but doesn't: Form IL-1040's exemption (line 10a) counts each of you who can be claimed, but the Illinois Income Tax Act counts only someone who is claimed (35 ILCS 5/204(b)), and here they can give different amounts, which Taxi doesn't work out",
      ],
      [
        "filing separately, a spouse with no gross income whose return Taxi doesn't read",
        withoutSpouse("il-married-filing-separately", { ilSpouseNoIncome: true }),
        SPOUSE_EXEMPTIONS,
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
        expect(new Evaluation(rules, input).result().people[0]!.lines.find((each) => each.id === "IL1040.41")!.value).toBeNull();
      });
    }

    it("someone who can be claimed only where line C changes the exemption, either way, from what being claimed gives, asking whether they are only there", () => {
      const claimable = (answers: Record<string, string | boolean>, wages?: string) => {
        const input = changed("il-single-wages-interest", { answers: { p1: { canBeClaimed: true, ...answers } } });
        if (wages) input.slips = input.slips.filter((slip) => slip.type === "W2").map((slip) => ({ ...slip, boxes: { ...slip.boxes, "1": wages, "5": wages, "16": wages } }));
        return input;
      };
      // Claimed: line C is the law's too, and the exemption goes as the form says.
      expect(unhandled(claimable({ claimedAsDependent: true }))).toEqual([]);
      expect(line(claimable({ claimedAsDependent: true }), "IL1040.10a")).toBe("0");
      // Base income of $2,925 or less keeps the exemption either way: not refused, and not asked for Illinois.
      const low = claimable({ claimedAsDependent: false }, "2925");
      expect(line(low, "IL1040.10a")).toBe("2925");
      expect(unhandled(low)).toEqual([]);
      // Unanswered, whether they are claimed is needed only where line C could change the exemption.
      const status = (input: EngineInput) => new Evaluation(rules, input).line("p1", "ILSCOPE.claimable").status;
      expect(status(claimable({}, "2925"))).toBe("complete");
      expect(status(claimable({}))).toBe("missing");
      // The golden case of a filer who is claimed is unchanged.
      expect(unhandled(golden("il-dependent-over-2925"))).toEqual([]);
      // A couple who both can be claimed, one of them claimed, with base income between $2,925 and $5,850: the chart
      // gives more than the law's words would, which is refused too.
      const couple = (p2: Record<string, string | boolean>, wages: string) => {
        const input = changed("il-joint-itemized", { answers: { p1: { canBeClaimed: true, claimedAsDependent: true }, p2: { canBeClaimed: true, ...p2 } } });
        input.slips = input.slips.filter((slip) => slip.type === "W2" && slip.person === "p1").map((slip) => ({ ...slip, boxes: { "1": wages, "2": "0", "16": wages, "17": "0", "15": "IL" } }));
        return input;
      };
      const jointClaimable =
        "Someone can claim you or your spouse as a dependent but doesn't: Form IL-1040's exemption (line 10a) counts each of you who can be claimed, but the Illinois Income Tax Act counts only someone who is claimed (35 ILCS 5/204(b)), and here they can give different amounts, which Taxi doesn't work out";
      expect(line(couple({ claimedAsDependent: false }, "4000"), "IL1040.10a")).toBe("5850");
      expect(unhandled(couple({ claimedAsDependent: false }, "4000"))).toContain(jointClaimable);
      expect(unhandled(couple({ claimedAsDependent: true }, "4000"))).not.toContain(jointClaimable);
    });

    it("a spouse's exemptions on a return that isn't joint only for a spouse without income, and asks about a spouse Taxi reads only when they have none", () => {
      const spouseHere = (answers: Record<string, string | boolean>) => {
        const input = changed("il-married-filing-separately", { answers: { p1: answers } });
        input.slips = input.slips.filter((slip) => slip.person !== "p2");
        return input;
      };
      // A spouse with income, prepared here: not asked.
      expect(new Evaluation(rules, golden("il-married-filing-separately")).result().people[0]!.questions).not.toContain("ilSpouseNoIncome");
      // A spouse here with no income, or one Taxi doesn't read: asked, and Yes refuses.
      expect(new Evaluation(rules, spouseHere({})).result().people[0]!.questions).toContain("ilSpouseNoIncome");
      expect(unhandled(spouseHere({ ilSpouseNoIncome: true }))).toEqual([SPOUSE_EXEMPTIONS]);
      expect(unhandled(spouseHere({ ilSpouseNoIncome: false }))).toEqual([]);
      expect(new Evaluation(rules, withoutSpouse("il-married-filing-separately")).result().people[0]!.questions).toContain("ilSpouseNoIncome");
      expect(unhandled(withoutSpouse("il-married-filing-separately", { ilSpouseNoIncome: false }))).toEqual([]);
      // Not over the AGI limit, which allows no exemption, nor on a joint or an unmarried filer's return.
      const over = withoutSpouse("il-married-filing-separately");
      over.slips = over.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "300000", "5": "300000", "16": "300000" } } : slip));
      expect(new Evaluation(rules, over).result().people[0]!.questions).not.toContain("ilSpouseNoIncome");
      for (const name of ["il-joint-itemized", "il-hoh-two-children", "il-single-wages-interest"]) {
        expect(new Evaluation(rules, golden(name)).result().people[0]!.questions, name).not.toContain("ilSpouseNoIncome");
      }
      // A married head of household, living apart from a spouse whose return is prepared here: asked only about a spouse
      // without income, as on a separate return.
      const marriedHoh = (spouseWages: boolean) => {
        const input = golden("il-hoh-two-children");
        const separate = golden("il-married-filing-separately");
        input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
        input.people.push(separate.people.find((person) => person.id === "p2")!);
        input.answers = { p1: { ...input.answers.p1, livedApartLastSixMonths: true, paidHalfOfHome: true }, p2: separate.answers.p2! };
        if (spouseWages) input.slips.push(...separate.slips.filter((slip) => slip.person === "p2"));
        return input;
      };
      expect(line(marriedHoh(true), "US.marriedHoh")).toBe("1");
      expect(new Evaluation(rules, marriedHoh(true)).result().people[0]!.questions).not.toContain("ilSpouseNoIncome");
      expect(new Evaluation(rules, marriedHoh(false)).result().people[0]!.questions).toContain("ilSpouseNoIncome");
    });

    it("asks whether another parent or legal guardian claims the K-12 credit only where the return would give one", () => {
      const k12 = (expenses: string) => changed("il-single-wages-interest", { answers: { p1: { ilK12Expenses: expenses } } });
      const asked = (input: EngineInput) => new Evaluation(rules, input).result().people[0]!.questions.includes("ilK12OtherCustodian");
      expect(asked(k12("250"))).toBe(false);
      expect(asked(k12("1000"))).toBe(true);
      expect(asked(golden("il-joint-children-k12"))).toBe(true);
      expect(asked(golden("il-over-250000"))).toBe(false);
      expect(unhandled(changed("il-single-wages-interest", { answers: { p1: { ilK12Expenses: "1000", ilK12OtherCustodian: false } } }))).toEqual([]);
    });

    it("K-12 expenses on one of two separate returns, which is the form's way", () => {
      const input = changed("il-married-filing-separately", { answers: { p1: { ilK12Expenses: "1000", ilK12OtherCustodian: false } } });
      expect(unhandled(input)).toEqual([]);
      expect(line(input, "ICR.8")).toBe("188");
    });

    it("K-12 expenses on both separate returns when one spouse is over the AGI limit, whose return gets no credit", () => {
      const input = changed("il-married-filing-separately", { answers: { p1: { ilK12Expenses: "1000" }, p2: { ilK12Expenses: "500", ilK12OtherCustodian: false } } });
      input.slips = input.slips.map((slip) => (slip.person === "p1" && slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": "300000", "5": "300000", "16": "300000" } } : slip));
      const evaluation = new Evaluation(rules, input);
      expect(evaluation.result().people.map((person) => person.unhandled)).toEqual([[], []]);
      expect(evaluation.result().people.find((person) => person.personId === "p1")!.questions).not.toContain("ilK12Expenses");
      expect(["p1", "p2"].map((id) => evaluation.line(id, "ICR.8").value?.toString())).toEqual(["0", "63"]);
    });

    it("a spouse living in another state, once, in the shared words", () => {
      // Maine, whose return Taxi doesn't prepare (Indiana's, Kentucky's and, since SUG-9750, Michigan's it does, and that
      // spouse's return would then be refused in their words).
      for (const away of [1, 0]) {
        const maine = golden("il-joint-itemized");
        maine.people[away]!.province = "ME";
        expect(unhandled(maine), `p${away + 1} in Maine`).toEqual([
          "One of you lived in another state on December 31: with a joint federal return, your Illinois return is then Form IL-1040 with Schedule NR, or a return apart from your spouse's, which Taxi doesn't prepare",
        ]);
      }
    });
  });
});
