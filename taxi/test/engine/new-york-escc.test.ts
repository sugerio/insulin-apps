import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput, goldenNames } from "../support/golden.ts";

// New York's Empire State child credit (Form IT-213) for New York's own qualifying child (Tax Law 606(c-1)(1-a)(D)), not
// the federal one: incident SUG-9159, E1 to E3, with point 4 (Chengjun Yuan's card e664fef4, the literal reading of
// (D)(vi)) and Taxi Lead's decisions Q1 to Q3; figures SUG-9187 and SUG-11288. A child whose number was issued after the
// return's due date (dependantTin `late`, SUG-9810) is asked which number it is (Taxi Lead's answer on SUG-9189; figures
// SUG-9811 §3.3). The amounts are the golden cases' (us-2026/ny-escc-*.json, ny-hoh-household-credit-no-number.json); this
// checks what they can't: who is asked each question, who Part 2 lists, the notes, and a return saved before a question.
// People and amounts are fictional.

const rules = { 2025: rulesFor("us", 2025)!, 2026: rulesFor("us", 2026)! };
const golden = (name: string): EngineInput => goldenInput(`us-2026/${name}`);
const evaluate = (input: EngineInput) => new Evaluation(rules[input.year as 2025 | 2026], input);
const line = (input: EngineInput, id: string, who = "p1") => evaluate(input).line(who, id).value?.toString() ?? null;
const CASES = goldenNames("us-2026").filter((name) => name.startsWith("ny-escc-") || name === "ny-hoh-household-credit-no-number");
const QUESTION = "nyCitizenOrNational";
const LATE = "nyLateTin";

/** The dependants asked a question (the citizen-or-national one unless another is named), by name. */
function asked(input: EngineInput, question = QUESTION): string[] {
  const result = evaluate(input).result();
  return result.dependants.filter((each) => each.questions.includes(question)).map((each) => input.family.dependants.find((child) => child.id === each.dependantId)!.name);
}

/** The children Form IT-213's Part 2 lists, by name (none when the form isn't printed). */
function partTwo(input: EngineInput): string[] {
  const evaluation = evaluate(input);
  const joint = input.family.maritalStatus === "married" && input.family.filingStatus === "joint";
  const it213 = fillForms(evaluation.rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint })).find((each) => each.form.id === "IT213");
  if (!it213) return [];
  const marks = Object.fromEntries(it213.marks.map((each) => [each.key, each.kind === "tick" ? "X" : each.text]));
  return [1, 2, 3, 4, 5, 6].filter((column) => marks[`firstName@${column}`] !== undefined).map((column) => `${marks[`firstName@${column}`]} ${marks[`lastName@${column}`]}`);
}

/** The Empire State child credit's notes on Finish. */
const notes = (input: EngineInput) => notesOf(evaluate(input).rules, evaluate(input), "p1", "finish").filter((each) => each.includes("Empire State child credit"));

/** A 2026 case a year back, for 2025's rules and Form IT-213 (2025): every age the same, 2025's own answers. */
function aYearBack(input: EngineInput): EngineInput {
  const back = structuredClone(input);
  back.year = 2025;
  const earlier = (date: string) => `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
  for (const person of back.people) person.birthDate = earlier(person.birthDate!);
  for (const child of back.family.dependants) child.birthDate = earlier(child.birthDate!);
  for (const answers of Object.values(back.answers)) {
    answers.livedInNewYorkAllYear = answers.livedInStateAllYear!;
    delete answers.livedInStateAllYear;
  }
  return back;
}

describe("New York's Empire State child credit, New York's own qualifying child", () => {
  it("asks whether a child is a U.S. citizen or national only of each child the figures say, the children the cases answer it for", () => {
    expect(CASES).toHaveLength(29);
    for (const name of CASES) {
      const input = golden(name);
      const answered = input.family.dependants.filter((child) => QUESTION in (child.answers ?? {})).map((child) => child.name);
      expect(asked(input), name).toEqual(answered);
    }
    // Never: a child with an ITIN (vi is met), an ATIN, an ITIN applied for or no number, a child of 17, a sibling of a
    // filer someone can claim, any child of a filer with no number, or a credit phased out with every child counted.
    expect(asked(golden("ny-escc-child-itin-nonresident-alien"))).toEqual(["Ari Moss"]);
    expect(asked(golden("ny-escc-joint-atin-child"))).toEqual(["Max Hale"]);
    expect(asked(golden("ny-escc-age-edges"))).toEqual(["Zoe Brooks", "Kit Brooks"]);
    expect(asked(golden("ny-escc-claimable-own-child-and-sibling"))).toEqual(["Tom Chen"]);
    for (const name of ["ny-hoh-household-credit-no-number", "ny-escc-joint-spouse-applying", "ny-escc-itin-filer-itin-children", "ny-escc-phase-out-not-asked"]) {
      expect(asked(golden(name)), name).toEqual([]);
    }
    // The skip counts every child who could qualify: the child with an ITIN alone is phased out, but not with the child
    // of 2, who is asked.
    expect(asked(golden("ny-escc-phase-out-asked-itin-and-ssn"))).toEqual(["Leo Vale"]);
  });

  it("lists in Part 2 of Form IT-213 (2026) exactly the children lines 1 and 3 count", () => {
    const listed: Record<string, string[]> = {
      "ny-escc-claimable-mother": ["Ari Moss"],
      "ny-escc-child-no-tin": ["Ari Moss"],
      "ny-escc-child-itin-nonresident-alien": ["Ari Moss", "Bo Moss"],
      "ny-escc-itin-filer-itin-children": ["Pia Quell", "Teo Quell"],
      "ny-escc-joint-atin-child": ["Max Hale"],
      "ny-escc-itin-renewing": ["Bo Moss"],
      "ny-escc-claimable-sibling": ["Ari Moss"],
      "ny-escc-claimable-own-child-and-sibling": ["Tom Chen"],
      "ny-escc-resident-alien-child-ssn": ["Ana Quinn"],
      "ny-escc-phase-out-asked-itin-and-ssn": ["Rosa Vale", "Leo Vale"],
      "ny-escc-age-edges": ["Zoe Brooks", "Kit Brooks"],
      "ny-escc-late-itin-child": ["Ari Moss", "Bo Moss"],
      "ny-escc-late-ssn-citizen": ["Noa Lind"],
      "ny-escc-late-ssn-not-citizen": ["Ana Quinn"],
      "ny-escc-late-atin-child": ["Max Hale"],
      "ny-escc-late-children-together": ["Rosa Vale", "Leo Vale"],
      "ny-escc-itin-applied-in-time": ["Noa Lind"],
      "ny-escc-joint-spouse-late": ["Noa Lind"],
      // Not filed: line 9 is 0.
      "ny-hoh-household-credit-no-number": [],
      "ny-escc-child-applying": [],
      "ny-escc-joint-spouse-applying": [],
      "ny-escc-phase-out-not-asked": [],
      "ny-escc-late-phase-out-not-asked": [],
    };
    for (const [name, children] of Object.entries(listed)) {
      const input = golden(name);
      expect(partTwo(input), name).toEqual(children);
      expect(Number(line(input, "IT213.1")) + Number(line(input, "IT213.3")), name).toBe(children.length);
    }
  });

  it("lists in Part 2 of Form IT-213 (2025) the same children, a year back, with no change to 2025's form", () => {
    // 2025's rules are the same rule (2026 extends them); the case a year back gives 2025's $330 for a child of 4.
    const sibling = aYearBack(golden("ny-escc-claimable-own-child-and-sibling"));
    expect(["IT213.1", "IT213.3", "IT213.4", "IT213.9"].map((id) => line(sibling, id))).toEqual(["0", "1", "330", "330"]);
    expect(partTwo(sibling)).toEqual(["Tom Chen"]);
    const itin = aYearBack(golden("ny-escc-child-itin-nonresident-alien"));
    expect(["IT213.3", "IT213.9"].map((id) => line(itin, id))).toEqual(["2", "660"]);
    expect(partTwo(itin)).toEqual(["Ari Moss", "Bo Moss"]);
    expect(asked(aYearBack(golden("ny-escc-resident-alien-child-ssn")))).toEqual(["Ana Quinn", "Lia Quinn", "Kai Quinn"]);
  });

  it("says on Finish why each child, or the credit, is left out, one note a child", () => {
    // Point 4: the children answered No, with an amended return as a possibility.
    const citizen = notes(golden("ny-escc-resident-alien-child-ssn"));
    expect(citizen).toHaveLength(2);
    expect(citizen[0]).toMatch(/^Taxi leaves Lia Quinn out of New York's Empire State child credit\. It counts a child who is a citizen or national of the United States, or who has an ITIN/);
    expect(citizen[1]).toMatch(/^Taxi leaves Kai Quinn out/);
    expect(citizen[0]).toMatch(/If New York reads this condition otherwise, you may be able to claim the credit for Lia Quinn on an amended New York return \(Form IT-201-X\)/);
    // Q1: a child's ITIN applied for; a spouse's on a joint return.
    expect(notes(golden("ny-escc-child-applying"))).toEqual([expect.stringMatching(/Rafa Ortiz's ITIN, applied for with this return, isn't issued yet/)]);
    expect(notes(golden("ny-escc-itin-renewing"))).toEqual([expect.stringMatching(/Ari Moss's ITIN, applied for with this return/)]);
    expect(notes(golden("ny-escc-joint-spouse-applying"))).toEqual([expect.stringMatching(/^New York's Empire State child credit needs the social security number or ITIN of you, and of your spouse/)]);
    // Q3: a sibling of a filer someone can claim.
    expect(notes(golden("ny-escc-claimable-sibling"))).toEqual([expect.stringMatching(/^Taxi leaves Leo Moss out of New York's Empire State child credit\. Someone can claim you, or your spouse on a joint return, as a dependent/)]);
    expect(notes(golden("ny-escc-claimable-own-child-and-sibling"))).toEqual([expect.stringMatching(/^Taxi leaves Ivy Chen out/)]);
    // An amended return is a possibility, not a promise: it may rest on a child with a social security number whom Taxi
    // didn't ask whether they are a U.S. citizen or national. Theo applying for his ITIN, Noa isn't asked; and Rosa (6)
    // applying beside Leo (6, an SSN), not asked as their $500 alone is under Iris's $512 reduction.
    const theo = golden("ny-escc-citizen-child-ssn");
    theo.answers.p1 = { ...theo.answers.p1, hasValidSSN: false, tin: "applying" };
    delete theo.family.dependants[0]!.answers!.nyCitizenOrNational;
    expect(asked(theo)).toEqual([]);
    expect(notes(theo)).toEqual([expect.stringMatching(/Once each ITIN applied for is issued, you may be able to claim the credit on an amended New York return \(Form IT-201-X\): it counts a child with a social security number only as a U\.S\. citizen or national$/)]);
    const rosa = golden("ny-escc-phase-out-asked-itin-and-ssn");
    rosa.family.dependants[0]!.answers = { ...rosa.family.dependants[0]!.answers, dependantTin: "applying" };
    rosa.family.dependants[1]!.birthDate = "2020-01-20";
    delete rosa.family.dependants[1]!.answers!.nyCitizenOrNational;
    expect(asked(rosa)).toEqual([]);
    expect(notes(rosa)).toEqual([expect.stringMatching(/you may be able to claim the credit for Rosa Vale on an amended New York return \(Form IT-201-X\): it counts a child with a social security number only as a U\.S\. citizen or national$/)]);
    // Nothing to say where every child is counted, or where none would be.
    for (const name of ["ny-escc-citizen-child-ssn", "ny-escc-claimable-mother", "ny-escc-phase-out-not-asked", "ny-hoh-household-credit-no-number"]) {
      expect(notes(golden(name)), name).toEqual([]);
    }
  });

  it("says nothing where what it leaves out would give no credit after the reduction, or never could count", () => {
    const wages = (input: EngineInput, amount: string) => {
      for (const slip of input.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": amount, "5": amount, "16": amount };
      return input;
    };
    // At $400,000 of wages the reduction takes any child's credit: no amended-return or claimant note.
    expect(notes(wages(golden("ny-escc-child-applying"), "400000"))).toEqual([]);
    expect(notes(wages(golden("ny-escc-claimable-sibling"), "400000"))).toEqual([]);
    // The filer and the child both applying: the filer's note, once (the child would count too once both are issued).
    const both = golden("ny-escc-child-applying");
    both.answers.p1 = { ...both.answers.p1, hasValidSSN: false, tin: "applying" };
    expect(notes(both)).toEqual([expect.stringMatching(/^New York's Empire State child credit needs the social security number or ITIN of you/)]);
    // A filer someone can claim, applying, with only a sibling: the sibling would never count (Q3), so no promise.
    const sibling = golden("ny-escc-claimable-sibling");
    sibling.family.dependants = sibling.family.dependants.filter((child) => child.name === "Leo Moss");
    sibling.answers.p1 = { ...sibling.answers.p1, hasValidSSN: false, tin: "applying" };
    expect(notes(sibling)).toEqual([]);
    // Joint, the spouse applying but you with no number at all: no promise either.
    const none = golden("ny-escc-joint-spouse-applying");
    none.answers.p1 = { ...none.answers.p1, hasValidSSN: false, tin: "none" };
    expect(notes(none)).toEqual([]);
  });

  it("weighs a note's credit on every child together: each ITIN applied for counted, a child answered No left out", () => {
    // Iris's reduction is $512 (us-2026/ny-escc-phase-out-asked-itin-and-ssn). Rosa (6) and Leo (6), both applying for an
    // ITIN: neither child's $500 alone is more than $512, but once both are issued the credit is $488, so each has the
    // amended-return note.
    const applying = { hasSSN: false, dependantTin: "applying", citizenOrResident: false, grossIncome: "0", supportedByYou: true, residentCanadaMexico: false, childMarried: false };
    const both = golden("ny-escc-phase-out-asked-itin-and-ssn");
    const [rosa, leo] = both.family.dependants as [EngineInput["family"]["dependants"][number], EngineInput["family"]["dependants"][number]];
    rosa.answers = { ...rosa.answers, ...applying };
    leo.birthDate = "2020-01-20";
    leo.answers = { relationship: "child", monthsWithYou: "12", paidOwnSupport: false, filedJointReturn: false, releasedToOther: false, ...applying };
    expect(["IT213.8", "IT213.9"].map((id) => line(both, id))).toEqual(["512", "0"]);
    expect(notes(both)).toEqual([expect.stringMatching(/Rosa Vale's ITIN, applied for with this return/), expect.stringMatching(/Leo Vale's ITIN, applied for with this return/)]);
    // Leo (2, an SSN) answered No and Rosa applying: once her ITIN is issued, her $500 is still under $512, so only Leo's
    // note, not a promise for Rosa that counts Leo's $1,000.
    const no = golden("ny-escc-phase-out-asked-itin-and-ssn");
    no.family.dependants[0]!.answers = { ...no.family.dependants[0]!.answers, dependantTin: "applying" };
    no.family.dependants[1]!.answers = { ...no.family.dependants[1]!.answers, [QUESTION]: false };
    expect(asked(no)).toEqual(["Leo Vale"]);
    expect(notes(no)).toEqual([expect.stringMatching(/^Taxi leaves Leo Vale out of New York's Empire State child credit\. It counts a child who is a citizen or national/)]);
    // Mia, whom someone can claim, earns $117,000 ($693 reduction): Tom (2, her own child, an SSN) answered No, and Ivy (6,
    // her sister) would add $500, under $693, so no claimant note for Ivy.
    const claimable = golden("ny-escc-claimable-own-child-and-sibling");
    for (const slip of claimable.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": "117000", "5": "117000", "16": "117000" };
    claimable.family.dependants[0]!.birthDate = "2024-03-03";
    claimable.family.dependants[0]!.answers = { ...claimable.family.dependants[0]!.answers, [QUESTION]: false };
    claimable.family.dependants[1]!.birthDate = "2020-08-08";
    expect(line(claimable, "IT213.8")).toBe("693");
    expect(asked(claimable)).toEqual(["Tom Chen"]);
    expect(notes(claimable)).toEqual([expect.stringMatching(/^Taxi leaves Tom Chen out of New York's Empire State child credit\. It counts a child who is a citizen or national/)]);
    // Gia, whom someone can claim, earns $117,000 too, with her brothers Leo (8) and Max (6) and no child of her own:
    // neither brother's $500 alone is more than $693, but together they'd give $307, so each has the claimant note.
    const brothers = golden("ny-escc-claimable-sibling");
    for (const slip of brothers.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": "117000", "5": "117000", "16": "117000" };
    const brother = brothers.family.dependants.find((child) => child.name === "Leo Moss")!;
    brothers.family.dependants = [brother, { ...structuredClone(brother), id: "d3", name: "Max Moss", birthDate: "2020-08-08" }];
    expect(["IT213.8", "IT213.9"].map((id) => line(brothers, id))).toEqual(["693", "0"]);
    expect(notes(brothers)).toEqual([expect.stringMatching(/^Taxi leaves Leo Moss out of New York's Empire State child credit\. Someone can claim you/), expect.stringMatching(/^Taxi leaves Max Moss out/)]);
  });

  it("counts a child with an ITIN, and only them, on lines 1 and 3 when the question isn't asked", () => {
    // Rosa (6, an ITIN, $500) and Leo (2, an SSN, $1,000): at $166,000 the $1,502 reduction takes both, so Leo isn't
    // asked, and line 3 counts Rosa alone, settled without the question (figures SUG-11288 §1.4). IT-213 isn't filed.
    const input = golden("ny-escc-phase-out-asked-itin-and-ssn");
    for (const slip of input.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": "166000", "5": "166000", "16": "166000" };
    delete input.family.dependants[1]!.answers!.nyCitizenOrNational;
    expect(["IT213.8", "NYS.esccAsked", "IT213.1", "IT213.3", "IT213.9"].map((id) => line(input, id))).toEqual(["1502", "0", "0", "1", "0"]);
    expect(asked(input)).toEqual([]);
    expect(evaluate(input).line("p1", "IT213.9").status).toBe("complete");
    expect(partTwo(input)).toEqual([]);
  });

  it("works out each separate return's own children, the question asked on the return that claims the child", () => {
    // Theo and Rosa file separately, Rosa claiming Noa: Rosa's return (no wages, no reduction) asks and counts Noa, and
    // lists her in Part 2; Theo's counts no one.
    const separate = golden("ny-escc-citizen-child-ssn");
    separate.family.filingStatus = "separate";
    const community = { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, earlierMarriageInCommunityState: false, registeredPartnerInCommunityState: false };
    Object.assign(separate.answers.p1!, community, { livedApartLastSixMonths: false, qualifiedOvertime: "0" });
    Object.assign(separate.answers.p2!, community, { livedApartLastSixMonths: false });
    separate.family.dependants[0]!.claimedBy = "p2";
    expect(["IT213.1", "IT213.9"].map((id) => line(separate, id, "p2"))).toEqual(["1", "1000"]);
    expect(["IT213.1", "IT213.9"].map((id) => line(separate, id, "p1"))).toEqual(["0", "0"]);
    expect(asked(separate)).toEqual(["Noa Lind"]);
  });

  it("counts a child adopted or placed with you during the year as having lived with you more than half of it, as the federal test does", () => {
    // (D)(ii) keeps the federal meaning (Tax Law 607(a); figures SUG-9187 §1, "the same" as the federal test): Noa,
    // adopted in August, has lived with Theo and Rosa the entire time since, so she counts, in 2026 and a year back. With
    // them for half the time since or less, she doesn't.
    const adopted = golden("ny-escc-citizen-child-ssn");
    Object.assign(adopted.family.dependants[0]!.answers!, { monthsWithYou: "5", placedInYear: "entireTime" });
    for (const input of [adopted, aYearBack(adopted)]) {
      expect(["IT213.1", "IT213.9"].map((id) => line(input, id)), String(input.year)).toEqual(["1", "1000"]);
      expect(asked(input), String(input.year)).toEqual(["Noa Lind"]);
    }
    adopted.family.dependants[0]!.answers!.placedInYear = "halfOrLess";
    expect(["IT213.1", "IT213.9"].map((id) => line(adopted, id))).toEqual(["0", "0"]);
    expect(asked(adopted)).toEqual([]);
  });

  it("shows the answer as missing on a return saved before it was asked, and never assumes citizenship", () => {
    const saved = golden("ny-escc-citizen-child-ssn");
    delete saved.family.dependants[0]!.answers!.nyCitizenOrNational;
    const result = evaluate(saved).result();
    expect(result.dependants[0]!.missing.map((each) => (each as { question?: string }).question)).toContain(QUESTION);
    expect(evaluate(saved).line("p1", "IT213.9").status).toBe("missing");
    expect(evaluate(saved).line("p1", "IT213.9").value).toBeNull();
  });

  it("ignores an answer that no longer applies", () => {
    // The child of 17, and a child of a filer whose credit is phased out: an answer given earlier changes nothing.
    const edges = golden("ny-escc-age-edges");
    edges.family.dependants[2]!.answers = { ...edges.family.dependants[2]!.answers, [QUESTION]: false };
    expect(asked(edges)).toEqual(["Zoe Brooks", "Kit Brooks"]);
    expect(["IT213.1", "IT213.3", "IT213.9"].map((id) => line(edges, id))).toEqual(["1", "1", "1500"]);
    const phased = golden("ny-escc-phase-out-not-asked");
    phased.family.dependants[0]!.answers = { ...phased.family.dependants[0]!.answers, [QUESTION]: false };
    expect(asked(phased)).toEqual([]);
    expect(notes(phased)).toEqual([]);
    // A child with an ITIN meets (vi) whatever the question would have said.
    const itin = golden("ny-escc-child-itin-nonresident-alien");
    itin.family.dependants[1]!.answers = { ...itin.family.dependants[1]!.answers, [QUESTION]: false };
    expect(line(itin, "IT213.3")).toBe("2");
  });

  it("counts the question as No in a what-if filed the other way, so the filing-status hint still shows", () => {
    // Theo ($120,000) and Rosa file separately, Theo claiming Noa, 2, with an SSN. Separately, his $1,073 reduction takes
    // the whole $1,000, so Noa isn't asked; jointly the reduction is $165, so the joint what-if reads the question. Counted
    // as No while unanswered (whatIf), the hint keeps its amount, as with a No given, instead of vanishing.
    const separate = golden("ny-escc-citizen-child-ssn");
    separate.family.filingStatus = "separate";
    for (const slip of separate.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": "120000", "5": "120000", "16": "120000" };
    const community = { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, earlierMarriageInCommunityState: false, registeredPartnerInCommunityState: false };
    Object.assign(separate.answers.p1!, community, { livedApartLastSixMonths: false, qualifiedOvertime: "0" });
    Object.assign(separate.answers.p2!, community);
    delete separate.family.dependants[0]!.answers!.nyCitizenOrNational;
    expect(["IT213.8", "NYS.esccAsked", "IT213.9"].map((id) => line(separate, id))).toEqual(["1073", "0", "0"]);
    expect(asked(separate)).toEqual([]);
    expect(evaluate(separate).result().people.flatMap((each) => each.missing)).toEqual([]);
    const fileJointly = (input: EngineInput) => findHints(rules[2026], input).filter((hint) => hint.id === "fileJointly").map((hint) => [hint.title, hint.effect]);
    const no = structuredClone(separate);
    no.family.dependants[0]!.answers!.nyCitizenOrNational = false;
    expect(fileJointly(separate)).toEqual([["Filing jointly would cost you less", "8340"]]);
    expect(fileJointly(no)).toEqual(fileJointly(separate));
    // Nothing is kept: the answer is still not given.
    expect(separate.family.dependants[0]!.answers).not.toHaveProperty(QUESTION);
  });

  it("asks which number was issued after the due date only of a `late` child whose credit is at stake, the children the cases answer it for", () => {
    for (const name of CASES) {
      const input = golden(name);
      const answered = input.family.dependants.filter((child) => LATE in (child.answers ?? {})).map((child) => child.name);
      expect(asked(input, LATE), name).toEqual(answered);
    }
    expect(asked(golden("ny-escc-late-itin-child"), LATE)).toEqual(["Bo Moss"]);
    // Either child's $500 alone is under Iris's $512 reduction, both together aren't: every `late` child counts as one
    // that could qualify until it is answered, so each is asked, and the child with the SSN then whether a U.S. citizen
    // or national.
    const together = golden("ny-escc-late-children-together");
    expect(asked(together, LATE)).toEqual(["Rosa Vale", "Leo Vale"]);
    expect(asked(together)).toEqual(["Leo Vale"]);
    // Never where the credit is 0 whatever it says, of an ITIN applied for by the due date (`itin`), of a child of 17, of a
    // sibling of a filer someone can claim (Q3), or where the filers' numbers fail.
    expect(asked(golden("ny-escc-late-phase-out-not-asked"), LATE)).toEqual([]);
    expect(asked(golden("ny-escc-itin-applied-in-time"), LATE)).toEqual([]);
    expect(asked(golden("ny-escc-itin-applied-in-time"))).toEqual([]);
    const edges = golden("ny-escc-age-edges");
    edges.family.dependants[2]!.answers = { ...edges.family.dependants[2]!.answers, hasSSN: false, dependantTin: "late" };
    expect(asked(edges, LATE)).toEqual([]);
    const claimable = golden("ny-escc-claimable-own-child-and-sibling");
    claimable.family.dependants[0]!.answers = { ...claimable.family.dependants[0]!.answers, hasSSN: false, dependantTin: "late", [LATE]: "ssn" };
    claimable.family.dependants[1]!.answers = { ...claimable.family.dependants[1]!.answers, hasSSN: false, dependantTin: "late" };
    expect(asked(claimable, LATE)).toEqual(["Tom Chen"]);
    expect(asked(claimable)).toEqual(["Tom Chen"]);
    expect(line(claimable, "IT213.9")).toBe("500");
    // Q3's note still says why the sister is left out, whichever number was issued late.
    expect(notes(claimable)).toEqual([expect.stringMatching(/^Taxi leaves Ivy Chen out of New York's Empire State child credit\. Someone can claim you/)]);
    const applying = golden("ny-escc-joint-spouse-applying");
    applying.family.dependants[0]!.answers = { ...applying.family.dependants[0]!.answers, hasSSN: false, dependantTin: "late" };
    expect(asked(applying, LATE)).toEqual([]);
  });

  it("reads a `late` child's number as that number issued in time: an ITIN counts, an SSN only for a U.S. citizen or national, an ATIN never", () => {
    // An ITIN: counted without the citizen-or-national question.
    expect(asked(golden("ny-escc-late-itin-child"))).toEqual(["Ari Moss"]);
    expect(notes(golden("ny-escc-late-itin-child"))).toEqual([]);
    // An SSN: every question a child with an SSN is asked, and point 4's note when neither a citizen nor a national.
    expect(asked(golden("ny-escc-late-ssn-citizen"))).toEqual(["Noa Lind"]);
    expect(asked(golden("ny-escc-late-ssn-not-citizen"))).toEqual(["Ana Quinn", "Lia Quinn", "Kai Quinn"]);
    expect(notes(golden("ny-escc-late-ssn-not-citizen"))).toEqual([
      expect.stringMatching(/^Taxi leaves Lia Quinn out/),
      expect.stringMatching(/^Taxi leaves Kai Quinn out of New York's Empire State child credit\. It counts a child who is a citizen or national/),
    ]);
    // An SSN answered No to "A U.S. citizen, U.S. national or U.S. resident alien" is out before point 4's question, as
    // any child with an SSN is.
    const alien = golden("ny-escc-late-ssn-citizen");
    alien.family.dependants[0]!.answers = { ...alien.family.dependants[0]!.answers, citizenOrResident: false, residentCanadaMexico: false, grossIncome: "0", supportedByYou: true, childMarried: false };
    expect(asked(alien)).toEqual([]);
    expect(["IT213.1", "IT213.9"].map((id) => line(alien, id))).toEqual(["0", "0"]);
    // An ATIN: never counted, and nothing to say.
    expect(asked(golden("ny-escc-late-atin-child"))).toEqual(["Max Hale"]);
    expect(notes(golden("ny-escc-late-atin-child"))).toEqual([]);
    // 2025's rule is the same rule: a year back, the child of 10 whose ITIN was issued late counts at 2025's $330.
    const back = aYearBack(golden("ny-escc-late-itin-child"));
    expect(asked(back, LATE)).toEqual(["Bo Moss"]);
    expect(["IT213.3", "IT213.9"].map((id) => line(back, id))).toEqual(["2", "660"]);
    expect(partTwo(back)).toEqual(["Ari Moss", "Bo Moss"]);
  });

  it("counts a number issued after the due date for you, and for your spouse on a joint return", () => {
    // IT-213 has no date test (figures SUG-9811 §3.3): the spouse's (us-2026/ny-escc-joint-spouse-late), and yours.
    expect(line(golden("ny-escc-joint-spouse-late"), "NYS.esccNumbers")).toBe("1");
    const own = golden("ny-escc-joint-spouse-late");
    own.answers.p1 = { ...own.answers.p1, hasValidSSN: false, tin: "late" };
    own.answers.p2 = { ...own.answers.p2, tin: "renewing" };
    expect(["NYS.esccNumbers", "IT213.1", "IT213.9"].map((id) => line(own, id))).toEqual(["1", "1", "1000"]);
  });

  it("shows which number was issued late as missing on a return saved before it was asked, and never counts the child until then", () => {
    const saved = golden("ny-escc-late-itin-child");
    delete saved.family.dependants[1]!.answers![LATE];
    const result = evaluate(saved).result();
    expect(result.dependants[1]!.missing.map((each) => (each as { question?: string }).question)).toContain(LATE);
    expect(evaluate(saved).line("p1", "IT213.9").status).toBe("missing");
    expect(evaluate(saved).line("p1", "IT213.9").value).toBeNull();
  });

  it("ignores which number was issued late once the number isn't `late`, or where the credit is 0 whatever it says", () => {
    const itin = golden("ny-escc-itin-applied-in-time");
    itin.family.dependants[0]!.answers![LATE] = "atin";
    expect(asked(itin, LATE)).toEqual([]);
    expect(line(itin, "IT213.9")).toBe("1000");
    const phased = golden("ny-escc-late-phase-out-not-asked");
    phased.family.dependants[0]!.answers![LATE] = "itin";
    expect(asked(phased, LATE)).toEqual([]);
    expect(["IT213.3", "IT213.9"].map((id) => line(phased, id))).toEqual(["0", "0"]);
    expect(notes(phased)).toEqual([]);
  });

  it("counts which number was issued late as an ATIN in a what-if filed the other way, so the filing-status hint still shows", () => {
    // As for the citizen-or-national question: Theo ($120,000) and Rosa file separately, Theo claiming Noa, 2, whose SSN
    // was issued late. Separately his $1,073 reduction takes the whole $1,000, so Noa isn't asked; jointly it is $165, so
    // the joint what-if reads the question, counted as an ATIN while unanswered.
    const separate = golden("ny-escc-late-ssn-citizen");
    separate.family.filingStatus = "separate";
    for (const slip of separate.slips) if (slip.person === "p1") slip.boxes = { ...slip.boxes, "1": "120000", "5": "120000", "16": "120000" };
    const community = { livedInCommunityState: false, spouseLivedInCommunityState: false, heldCommunityProperty: false, earlierMarriageInCommunityState: false, registeredPartnerInCommunityState: false };
    Object.assign(separate.answers.p1!, community, { livedApartLastSixMonths: false, qualifiedOvertime: "0" });
    Object.assign(separate.answers.p2!, community);
    delete separate.family.dependants[0]!.answers![LATE];
    delete separate.family.dependants[0]!.answers![QUESTION];
    expect(["IT213.8", "IT213.9"].map((id) => line(separate, id))).toEqual(["1073", "0"]);
    expect(asked(separate, LATE)).toEqual([]);
    expect(evaluate(separate).result().people.flatMap((each) => each.missing)).toEqual([]);
    const fileJointly = (input: EngineInput) => findHints(rules[2026], input).filter((hint) => hint.id === "fileJointly").map((hint) => [hint.title, hint.effect]);
    const atin = structuredClone(separate);
    atin.family.dependants[0]!.answers![LATE] = "atin";
    expect(fileJointly(separate)).toHaveLength(1);
    expect(fileJointly(separate)[0]![1]).toMatch(/^\d+$/);
    expect(fileJointly(separate)).toEqual(fileJointly(atin));
    expect(separate.family.dependants[0]!.answers).not.toHaveProperty(LATE);
  });

  it("counts a qualifying child of a filer someone can claim, no longer gated on claiming dependants (E1)", () => {
    const mother = golden("ny-escc-claimable-mother");
    expect(["US.claimable", "US.claimsDependants", "IT213.1", "IT213.9"].map((id) => line(mother, id))).toEqual(["1", "0", "1", "1000"]);
    // Item H and line 36 still list the federal return's dependents only.
    expect(line(mother, "IT201.36")).toBe("0");
  });
});
