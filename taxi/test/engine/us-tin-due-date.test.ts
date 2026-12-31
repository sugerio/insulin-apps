import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// A number issued, or applied for with Form W-7, after the return's due date (incident SUG-8991, H1; figures, SUG-8992
// §1 and SUG-9811 §2 and §3), and the relatives who must live with you all year (H2; SUG-8992 §2). The credits that need
// a number by the due date (the credit for other dependents, the child tax credit's other spouse on a joint return, and
// 2025's education credits) take neither; the care credit, head of household, a qualifying surviving spouse, California's
// line 10 and New York's care credit take the number on the return whenever it was issued. The amounts are the golden
// cases' (us-2025/*-late, us-2026/*-late, us-2026/cousin-*, …).

const rules = { 2025: rulesFor("us", 2025)!, 2026: rulesFor("us", 2026)! };
const golden = (name: string) => goldenInput(name);
const year = (input: EngineInput) => rules[input.year as 2025 | 2026];
const evaluate = (input: EngineInput) => new Evaluation(year(input), input);
const line = (input: EngineInput, id: string, who = "p1") => evaluate(input).line(who, id).value?.toString() ?? null;
const asked = (input: EngineInput) => {
  const result = evaluate(input).result();
  return { person: result.people[0]!.questions, dependant: result.dependants.flatMap((each) => each.questions) };
};
const finish = (input: EngineInput) => notesOf(year(input), evaluate(input), "p1", "finish");
const added = (input: EngineInput) => formsToAdd(year(input), evaluate(input), "p1");
const withDependant = (input: EngineInput, answers: Record<string, string | boolean>) => {
  const changed = structuredClone(input);
  changed.family.dependants[0]!.answers = { ...changed.family.dependants[0]!.answers, ...answers };
  return changed;
};
const withAnswers = (input: EngineInput, personId: string, answers: Record<string, string | boolean>) => {
  const changed = structuredClone(input);
  changed.answers[personId] = { ...changed.answers[personId], ...answers };
  return changed;
};

describe("a number issued, or applied for, after the due date", () => {
  it("counts a number issued late for the care credit, a qualifying surviving spouse, California's line 10 and New York's care credit", () => {
    // The care credit: the child's ITIN issued late stays on Form 2441 (IRC 21(e)(10)), but gives no credit for other dependents.
    const care = golden("us-2026/care-dependant-itin-issued-late");
    expect(["F2441.9a", "S3.2", "S8812.6"].map((id) => line(care, id))).toEqual(["1110", "1110", "0"]);
    expect(["DEP.hasTin", "DEP.tinInTime", "DEP.odcDependent", "DEP.listed"].map((id) => line(care, id, "d1"))).toEqual(["1", "0", "0", "1"]);
    // A qualifying surviving spouse's child who isn't a dependent: a number already issued counts, whenever.
    const qss = withDependant(golden("us-2025/qss-child-gross-income"), { hasSSN: false, dependantTin: "late" });
    expect(line(qss, "US.qss")).toBe("1");
    // California's dependent exemption credit: the number on the return.
    expect(line(golden("us-2026/ca-dependant-itin-issued-late"), "F540.10box")).toBe("1");
    // New York's care credit, IT-216 column E: an ITIN the IRS has issued, whenever; not one applied for. (A qualifying
    // person's number issued late is refused all the same, as it may be an ATIN: below.)
    for (const name of ["us-2025/ny-nyc-hoh-care", "us-2026/ny-care-credit-over-750000-child-itin-applying"]) {
      const ny = (dependantTin: string) => line(withDependant(withAnswers(golden(name), "p1", { w7Mailed: "onTime" }), { hasSSN: false, dependantTin }), "DEP.nyCareNumber", "d1");
      expect([ny("late"), ny("applying")], name).toEqual(["1", "0"]);
    }
    const nyFiler = (tin: string) => line(withAnswers(golden("us-2025/ny-nyc-hoh-care"), "p1", { hasValidSSN: false, tin }), "NYS.ownCareNumber");
    expect([nyFiler("late"), nyFiler("applying")]).toEqual(["1", "0"]);
    // FTB 3514 needs the number by the due date: one issued later doesn't count (SUG-9811 §3.3).
    const ca = golden("us-2026/ca-dependant-itin-issued-late");
    expect(line(ca, "DEP.calEitcNumber", "d1")).toBe("0");
  });

  it("counts for Minnesota's child credits and Illinois's earned income credit only a number issued, or applied for, by the due date", () => {
    // Schedule M1DQC, step 2: an SSN, ITIN or ATIN issued by the due date, or applied for by then.
    const mn = (dependantTin: string, w7Mailed: string) =>
      ["DEP.mnNumber", "MNCW.8"].map((id) => line(withAnswers(withDependant(golden("us-2026/mn-itin-filer-cwfc"), { hasSSN: false, dependantTin }), "p1", { w7Mailed }), id, id.startsWith("DEP.") ? "d1" : "p1"));
    expect(mn("applying", "onTime")).toEqual(["1", "1800"]);
    expect(mn("applying", "late")).toEqual(["0", "0"]);
    expect(mn("late", "onTime")).toEqual(["0", "0"]);
    // Pub-132: a valid SSN or IRS-issued ITIN by the due date of the return, extensions included.
    const il = (tin: string) => ["IL.eitcNumbers", "IL1040.29"].map((id) => line(withAnswers(golden("us-2026/il-eitc-itin-filer"), "p1", { tin }), id));
    expect(il("itin")).toEqual(["1", "686"]);
    expect(il("late")).toEqual(["0", "0"]);
  });

  it("doesn't count a number issued late, or applied for with a Form W-7 mailed late, for the credit for other dependents, the joint child tax credit or the education credits", () => {
    // The credit for other dependents: the mother's ITIN issued late, or applied for and mailed late; renewed late still counts.
    expect(["S8812.6", "F1040.19"].map((id) => line(golden("us-2026/odc-parent-itin-issued-late"), id))).toEqual(["0", "0"]);
    expect(["S8812.6", "F1040.19"].map((id) => line(golden("us-2026/odc-parent-applying-late"), id))).toEqual(["0", "0"]);
    expect(["S8812.6", "F1040.19"].map((id) => line(golden("us-2026/odc-parent-renewing-late"), id))).toEqual(["1", "500"]);
    // The child tax credit on a joint return: the other spouse's ITIN issued late, as applied for late.
    const joint = withAnswers(golden("us-2026/ctc-joint-spouse-applying"), "p2", { tin: "late" });
    expect(["S8812.4", "F1040.19"].map((id) => line(joint, id))).toEqual(["0", "0"]);
    expect(["S8812.4", "F1040.19"].map((id) => line(golden("us-2026/ctc-joint-spouse-applying-late"), id))).toEqual(["0", "0"]);
    // 2025's American opportunity credit: your ITIN issued late, as applied for late; the lifetime learning credit too.
    const aotc = withAnswers(golden("us-2025/education-aotc-filer-itin-applying"), "p1", { tin: "late" });
    expect(["F8863.7", "S3.3"].map((id) => line(aotc, id))).toEqual(["0", "0"]);
    expect(["F8863.7", "S3.3"].map((id) => line(golden("us-2025/education-aotc-filer-itin-applying-late"), id))).toEqual(["0", "0"]);
    expect(["F8863.18", "S3.3"].map((id) => line(golden("us-2025/education-llc-dependant-itin-issued-late"), id))).toEqual(["0", "0"]);
    // 2026's education credits set no number and no date for the spouse without the SSN on a joint return.
    for (const name of ["us-2026/education-joint-spouse-itin-applying-late", "us-2026/education-joint-spouse-itin-issued-late"]) {
      expect(["F8863.7", "F8863.8"].map((id) => line(golden(name), id)), name).toEqual(["2500", "1000"]);
      // The lifetime learning credit for the same spouse's courses too (US.ownLlc31's 2026 override): 20% of $4,000.
      expect(line(withAnswers(golden(name), "p2", { educationCredit: "llc" }), "F8863.18"), name).toBe("800");
    }
  });

  it("refuses New York's care credit for a qualifying person whose number was issued late, as it may be an ATIN, in 2025 and 2026", () => {
    // `late` is a social security number, an ITIN or an ATIN, and Form IT-216 doesn't name the ATIN, which Taxi refuses
    // (DEP.nyCareAtin): an ATIN issued late passed as a number New York takes. ny-care-child-atin's household, Ivo's
    // number changed; 2025's lines taken a year back, as in care-numbers.test.ts. The Empire State child credit asks
    // which number it is (nyLateTin, SUG-9189), and the care credit doesn't yet read it (a follow-up, Taxi Lead's card
    // 5f9ba6ef on SUG-9189): the refusal stands, and its words stay true, once it's answered.
    const LATE =
      "A qualifying person for the care credit has a number issued after the return's due date. New York's Form IT-216 takes a social security number or an ITIN for each qualifying person and doesn't name the adoption taxpayer identification number (ATIN), and this app doesn't yet prepare New York's credit for a number issued after the due date";
    const ny2026 = (dependantTin: string) => withDependant(golden("us-2026/ny-care-child-atin"), { hasSSN: false, dependantTin });
    const ny2025 = (dependantTin: string) => {
      const input = structuredClone(goldenInput("us-2026/ny-care-child-atin"));
      for (const answers of Object.values(input.answers)) {
        if ("livedInStateAllYear" in answers) {
          answers.livedInNewYorkAllYear = answers.livedInStateAllYear!;
          delete answers.livedInStateAllYear;
        }
      }
      return withDependant({ ...input, year: 2025 }, { hasSSN: false, dependantTin });
    };
    const unhandled = (input: EngineInput) => evaluate(input).result().people.find((person) => person.personId === "p1")!.unhandled;
    // With another qualifying person whose ITIN is applied for, Finish doesn't say the credit waits only for that ITIN.
    const withApplying = (input: EngineInput) => {
      const ivo = input.family.dependants[0]!;
      input.family.dependants.push({ ...structuredClone(ivo), id: "d2", name: "Ada Quill", answers: { ...ivo.answers, dependantTin: "applying" } });
      return input;
    };
    const pending = (input: EngineInput) => finish(input).filter((note) => note.startsWith("New York's credit for child and dependent care needs"));
    for (const [year, ny] of [["2026", ny2026], ["2025", ny2025]] as const) {
      expect(line(ny("itin"), "IT216.14"), year).not.toBeNull();
      expect(line(ny("late"), "IT216.14"), year).toBeNull();
      expect(unhandled(ny("late")), year).toEqual([LATE]);
      expect(asked(ny("late")).dependant, year).toContain("nyLateTin");
      for (const nyLateTin of ["ssn", "itin", "atin"]) {
        const answered = withDependant(ny("late"), { nyLateTin, nyCitizenOrNational: true });
        // The child credit reads the answer (IT-213 line 3 counts Ivo but for an ATIN); the care credit doesn't yet.
        expect(line(answered, "IT213.3"), `${year} ${nyLateTin}`).toBe(nyLateTin === "atin" ? "0" : "1");
        expect(unhandled(answered), `${year} ${nyLateTin}`).toEqual([LATE]);
      }
      expect(pending(withApplying(ny("itin"))), year).toHaveLength(1);
      expect(unhandled(withApplying(ny("late"))), year).toEqual([LATE]);
      expect(pending(withApplying(ny("late"))), year).toEqual([]);
    }
  });

  it("lists on Nebraska's Form 1040N line 4c only the dependants the line counts", () => {
    // Line 4c counts Schedule 8812 lines 4 and 6: the child of ne-filer-without-ssn, with the filer's ITIN, unless it was
    // issued late or applied for with a Form W-7 mailed late. The names beside the count follow it.
    const line4c = (answers: Record<string, string | boolean>) => {
      const input = withAnswers(golden("us-2026/ne-filer-without-ssn"), "p1", answers);
      const evaluation = evaluate(input);
      const form = fillForms(rules[2026], evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "NE1040N")!;
      const name = form.marks.find((each) => each.key === "firstName@1");
      return [line(input, "NE1040.4c"), name === undefined || name.kind === "tick" ? null : name.text];
    };
    expect(line4c({})).toEqual(["1", "Lia"]);
    expect(line4c({ tin: "applying", w7Mailed: "onTime" })).toEqual(["1", "Lia"]);
    expect(line4c({ tin: "late" })).toEqual(["0", null]);
    expect(line4c({ tin: "applying", w7Mailed: "late" })).toEqual(["0", null]);
  });

  it("asks when the return is mailed only where a credit that needs the number by the due date rests on an ITIN applied for", () => {
    // Asked: a dependant counted for the credit for other dependents; you, with a dependant; your spouse's ITIN for the
    // joint child tax credit; 2025's American opportunity and lifetime learning credits.
    for (const name of ["us-2026/odc-dependant-applying", "us-2026/odc-filer-applying-late", "us-2026/ctc-joint-spouse-applying", "us-2025/education-aotc-filer-itin-applying", "us-2025/education-llc-filer-itin-applying"]) {
      expect(asked(golden(name)).person, name).toContain("w7Mailed");
    }
    // Not asked: an ITIN renewed (it counts whatever the date), or applied for where no such credit is in play: no
    // dependant and no education, or 2026's education credits on a joint return.
    expect(asked(golden("us-2026/odc-parent-renewing-late")).person).not.toContain("w7Mailed");
    const alone = withAnswers(golden("us-2025/education-aotc-filer-itin-applying"), "p1", { paidForEducation: false });
    expect(asked(alone).person).not.toContain("w7Mailed");
    expect(line(alone, "F1040.24")).not.toBeNull();
    expect(asked(golden("us-2026/education-joint-spouse-itin-applying-late")).person).not.toContain("w7Mailed");
    // Nor for a dependant resident in Canada or Mexico, whom the credit for other dependents never counts: Form W-7
    // can't go for them (no benefit), and Finish says so without the mailing.
    const canada = withDependant(golden("us-2026/odc-dependant-applying-late"), { citizenOrResident: false, residentCanadaMexico: true, childMarried: false });
    delete canada.answers.p1!.w7Mailed;
    expect(asked(canada).person).not.toContain("w7Mailed");
    expect(finish(canada).filter((note) => note.startsWith("Form W-7 for Tomas Vega can't go with this return. The IRS issues"))).toHaveLength(1);
    // Nor for your own ITIN applied for with only such a dependant.
    const own = withAnswers(canada, "p1", { hasValidSSN: false, tin: "applying" });
    expect(asked(own).person).not.toContain("w7Mailed");
    expect(added(own).find((each) => each.form.startsWith("Form W-7"))!.why).not.toContain("Mailed after");
    // Nor where your own number, or your spouse's, already loses the credit for other dependents whatever the date:
    // no number, or one issued late.
    for (const tin of ["none", "late"]) {
      const lost = withAnswers(golden("us-2026/odc-parent-applying-late"), "p1", { hasValidSSN: false, tin });
      delete lost.answers.p1!.w7Mailed;
      expect(asked(lost).person, tin).not.toContain("w7Mailed");
      expect(line(lost, "F1040.24"), tin).not.toBeNull();
      expect(finish(lost).filter((note) => note.startsWith("Mailed after the return's due date")), tin).toEqual([]);
    }
    // Nor for Form W-7's own sentences on a joint return, where the other spouse's number already loses both credits
    // (IRC 24(e)(2)): your spouse applying with your number issued late or missing, or you applying with theirs.
    for (const tin of ["none", "late"]) {
      for (const [applying, other] of [["p2", "p1"], ["p1", "p2"]] as const) {
        const both = withAnswers(withAnswers(golden("us-2026/ctc-joint-spouse-applying-late"), other, { hasValidSSN: false, tin }), applying, { hasValidSSN: false, tin: "applying" });
        delete both.answers.p1!.w7Mailed;
        expect(asked(both).person, `${applying} ${tin}`).not.toContain("w7Mailed");
        expect(["S8812.4", "S8812.6", "F1040.24"].map((id) => line(both, id)), `${applying} ${tin}`).toEqual(["0", "0", "2843"]);
        const postponed = withAnswers(both, "p1", { w7Mailed: "postponed" });
        expect(evaluate(postponed).result().people[0]!.unhandled, `${applying} ${tin}`).toEqual([]);
        expect(added(postponed).filter((each) => each.form.startsWith("Form W-7")).map((each) => each.why).join(" "), `${applying} ${tin}`).not.toContain("Mailed after");
      }
    }
    // Nor on a Utah return, whose qualifying dependents are the credit for other dependents', with only a dependant
    // resident in Canada or Mexico.
    const utah = withDependant(withAnswers(golden("us-2026/ut-filer-without-ssn"), "p1", { tin: "applying" }), { citizenOrResident: false, residentCanadaMexico: true });
    delete utah.answers.p1!.w7Mailed;
    expect(asked(utah).person).not.toContain("w7Mailed");
    expect(line(utah, "DEP.utQualifying", "d1")).toBe("0");
    // Nor on a Minnesota return, for a dependant applying who can't be a Schedule M1DQC child for their age, with no
    // number of your own: Minnesota reads the child's number last.
    const mn = withAnswers(golden("us-2026/mn-itin-filer-cwfc"), "p1", { tin: "none" });
    mn.family.dependants.push({
      id: "d2",
      name: "Ivo Rossi",
      birthDate: "1996-04-04",
      answers: { relationship: "sibling", monthsWithYou: "12", grossIncome: "0", supportedByYou: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, hasSSN: false, dependantTin: "applying", disabled: false, fullTimeStudent: false, mnK12Grade: "none", mnK12Expenses: "0", mnK12Tuition: "0", releasedToOther: false },
    });
    delete mn.answers.p1!.w7Mailed;
    expect(asked(mn).person).not.toContain("w7Mailed");
    expect(["MN.dqcChildren", "MNCW.8"].map((id) => line(mn, id))).toEqual(["2", "1800"]);
    // Nor for Form W-7's sentence on the credit for other dependents, where the dependant applying is a parent abroad
    // whom that credit never counts (head of household through her), and another parent keeps the credit.
    const abroad = withDependant(golden("us-2026/odc-parent-applying-late"), { monthsWithYou: "0", citizenOrResident: false, residentCanadaMexico: true, fatherOrMother: true, paidHalfOfParentHome: true });
    abroad.family.dependants.push({
      id: "d2",
      name: "Luis Moreno",
      birthDate: "1955-02-02",
      answers: { grossIncome: "0", supportedByYou: true, paidOwnSupport: false, filedJointReturn: false, citizenOrResident: true, hasSSN: true, relationship: "parent", monthsWithYou: "12", fatherOrMother: true },
    });
    delete abroad.answers.p1!.w7Mailed;
    expect(asked(abroad).person).not.toContain("w7Mailed");
    expect(line(abroad, "S8812.6")).toBe("1");
    expect(added(abroad).filter((each) => each.form.startsWith("Form W-7"))).toHaveLength(1);
    // A postponed deadline refuses the return: the sources checked don't say whether it moves the ITIN date.
    const postponed = evaluate(golden("us-2026/odc-parent-applying-postponed")).result().people[0]!;
    expect(postponed.unhandled.join(" ")).toMatch(/^Your deadline was postponed for a disaster or for service in a combat zone/);
  });

  it("sends Form W-7 for a dependant only with a benefit the return claims for them, and says why it can't go", () => {
    // Single, a child applying, mailed late: the credit for other dependents is lost, and nothing else is claimed for
    // the child, so no Form W-7 for them, no mailing to the ITIN Operation, and the child isn't listed.
    const none = golden("us-2026/odc-dependant-applying-late");
    expect(added(none).filter((each) => each.form.startsWith("Form W-7"))).toEqual([]);
    expect(finish(none).filter((note) => note.includes("ITIN Operation"))).toEqual([]);
    expect(["DEP.w7", "DEP.w7Benefit", "DEP.w7Sent", "DEP.listed"].map((id) => line(none, id, "d1"))).toEqual(["1", "0", "0", "0"]);
    expect(finish(none)).toContain(
      "Form W-7 for Tomas Vega can't go with this return. Mailed after its due date, an ITIN applied for with it is too late for the credit for other dependents, which needs one applied for by the due date (with extensions), and the IRS issues a dependent's ITIN only for a tax benefit the return claims for them (Instructions for Form W-7, Allowable tax benefit): this return claims none for Tomas Vega. So this return doesn't list Tomas Vega as a dependent",
    );
    // On time, with no number of your own: the credit for other dependents is lost to your number, and nothing else is
    // claimed for the child (SUG-9239).
    const noFiler = withAnswers(golden("us-2026/odc-dependant-applying"), "p1", { hasValidSSN: false, tin: "none" });
    expect(added(noFiler).filter((each) => each.form.startsWith("Form W-7"))).toEqual([]);
    expect(finish(noFiler).filter((note) => note.startsWith("Form W-7 for Tomas Vega can't go with this return. The IRS issues"))).toHaveLength(1);
    // Head of household through the mother keeps her Form W-7, mailed late: it says the credit for other dependents is lost.
    const hoh = golden("us-2026/odc-parent-applying-late");
    expect(added(hoh).filter((each) => each.form.startsWith("Form W-7"))).toHaveLength(1);
    expect(finish(hoh)).toContain(
      "Mailed after the return's due date, the Form W-7 for Rosa Moreno is too late for the credit for other dependents, which needs an ITIN applied for by the due date (with extensions), even on an amended return: this return doesn't claim it for Rosa Moreno. What the return still claims for Rosa Moreno, such as head of household or the credit for child care, uses Rosa Moreno's ITIN whenever it is mailed",
    );
    // With another dependant who keeps the credit for other dependents, her Form W-7 doesn't say it counts in time.
    const second = structuredClone(hoh);
    const { dependantTin: _applying, ...luis } = second.family.dependants[0]!.answers!;
    second.family.dependants.push({ ...structuredClone(second.family.dependants[0]!), id: "d2", name: "Luis Moreno", answers: { ...luis, hasSSN: true } });
    expect(line(second, "S8812.6")).toBe("1");
    const rosa = added(second).filter((each) => each.form.startsWith("Form W-7"));
    expect(rosa).toHaveLength(1);
    expect(rosa[0]!.why).not.toContain("counts as issued in time");
    // A renewal that can't go for want of a benefit keeps the ITIN already issued: the dependant stays listed (decision O4).
    const renewing = withDependant(golden("us-2026/odc-dependant-applying-late"), { citizenOrResident: false, residentCanadaMexico: true, childMarried: false, dependantTin: "renewing" });
    expect(added(renewing).filter((each) => each.form.startsWith("Form W-7"))).toEqual([]);
    expect(finish(renewing).filter((note) => note.includes("ITIN Operation"))).toEqual([]);
    expect(["DEP.w7", "DEP.w7Sent", "DEP.listed"].map((id) => line(renewing, id, "d1"))).toEqual(["1", "0", "1"]);
    expect(finish(renewing).filter((note) => note.startsWith("Form W-7 for Tomas Vega can't go"))).toEqual([]);
    expect(finish(renewing)).toContain(
      "Form W-7 to renew Tomas Vega's ITIN can't go with this return. The IRS renews a dependent's ITIN only for a tax benefit the return claims for them, such as head of household, qualifying surviving spouse, or the credits for child care or for other dependents (Instructions for Form W-7, Allowable tax benefit), and this return claims none for Tomas Vega. Write Tomas Vega's ITIN on the return as it is: the return still lists Tomas Vega as a dependent",
    );
    // Your own Form W-7, mailed late, says which credits it is too late for.
    const filer = added(golden("us-2026/odc-filer-applying-late")).find((each) => each.form.startsWith("Form W-7"))!;
    expect(filer.why).toContain("Mailed after the return's due date, this application is too late for the credit for other dependents");
    const spouse = added(golden("us-2026/ctc-joint-spouse-applying-late")).find((each) => each.form.startsWith("Form W-7"))!;
    expect(spouse.why).toContain("Mailed after the return's due date, this application is too late for the child tax credit, which needs your spouse's ITIN applied for by the due date");
    // A number issued late goes on the return: Finish says so.
    expect(finish(golden("us-2026/odc-parent-itin-issued-late"))).toContain(
      "Write Rosa Moreno's number on the return. Issued after the return's due date and not applied for by then, it doesn't count for the child tax credit, the credit for other dependents or the education credits. It still counts for head of household and for the credit for child care, whose other tests still apply",
    );
  });

  it("names the lifetime learning credit lost only to the date, in 2025, so it can be claimed knowingly", () => {
    const llc = (notes: string[]) => notes.filter((note) => note.startsWith("This return doesn't claim the lifetime learning credit"));
    const words = (whose: string, number: string) =>
      `This return doesn't claim the lifetime learning credit for ${whose} courses: ${number} was issued, or applied for, after the return's due date (extensions included), and the Instructions for Form 8863 need it by then (2025, Table 1 on p. 2, and "Who cannot claim a credit", item 5, on p. 3). The Internal Revenue Code asks only that the student's name and number be on the return (section 25A(g)(1)(A)); its due-date rule, section 25A(g)(1)(B), is for the American opportunity credit. You can choose to claim the credit yourself on Form 8863, knowing the IRS may apply its instructions and disallow it`;
    expect(llc(finish(golden("us-2025/education-llc-dependant-itin-applying-late")))).toEqual([words("Eli Pratt's", "Eli Pratt's number")]);
    expect(llc(finish(golden("us-2025/education-llc-dependant-itin-applying-late-single")))).toEqual([words("Eli Pratt's", "Eli Pratt's number")]);
    expect(llc(finish(golden("us-2025/education-llc-dependant-itin-issued-late")))).toEqual([words("Eli Pratt's", "Eli Pratt's number")]);
    expect(llc(finish(golden("us-2025/education-llc-filer-itin-applying-late")))).toEqual([words("your", "your number")]);
    expect(llc(finish(golden("us-2025/education-joint-llc-spouse-itin-applying-late")))).toEqual([words("your spouse's", "their number")]);
    // Not on time, nor where the return would refuse the credit on time (the lifetime learning credit the only benefit).
    expect(llc(finish(golden("us-2025/education-llc-dependant-itin-applying-on-time")))).toEqual([]);
    const alone = withAnswers(golden("us-2025/education-llc-dependant-itin-only-benefit"), "p1", { w7Mailed: "late" });
    expect(llc(finish(alone))).toEqual([]);
    expect(evaluate(alone).result().people[0]!.unhandled).toEqual([]);
    // Never in 2026, whose credits need a social security number.
    const notes = new Set(rules[2026].notes.map((note) => note.id));
    for (const id of ["LLCLATE", "LLCLATESPOUSE", "LLCLATEDEP", "W7LATEEDU", "W7SPOUSELATEEDU"]) expect(notes.has(id), id).toBe(false);
  });
});

describe("the mailing answer", () => {
  it("is never listed on the worksheet, as it says someone applies for an ITIN", () => {
    for (const each of [2025, 2026] as const) expect(rules[each].questions.get("w7Mailed")!.identifier, String(each)).toBe(true);
  });
});

describe("relatives who must live with you all year", () => {
  it("asks how a relative is related only where it decides, and never reads an unanswered one as related as listed", () => {
    // A stored `relative` from before relativeKind: asked, and until answered the return isn't worked out.
    const stored = golden("us-2026/cousin-8-months");
    delete stored.family.dependants[0]!.answers!.relativeKind;
    expect(asked(stored).dependant).toContain("relativeKind");
    expect(line(stored, "DEP.relatedListed", "d1")).toBeNull();
    expect(line(stored, "F1040.24")).toBeNull();
    // Answered: a cousin of 8 months is no dependent, an aunt is one wherever she lives.
    expect(["US.hoh", "S8812.6"].map((id) => line(golden("us-2026/cousin-8-months"), id))).toEqual(["0", "0"]);
    expect(line(withDependant(golden("us-2026/cousin-8-months"), { relativeKind: "auntUncle" }), "US.hoh")).toBe("1");
    // Not asked where another test decides first: over the income limit, or a qualifying child.
    expect(asked(golden("us-2026/relative-over-the-income-limit")).dependant).not.toContain("descendantKind");
    expect(asked(golden("us-2026/hoh-sibling-grandchild")).dependant).not.toContain("descendantKind");
  });
});
