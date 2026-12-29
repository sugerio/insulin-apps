import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { findHints } from "../../src/app/shared/engine/hints.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The amount for an eligible dependant (Schedule 5, line 30400, and each province's and territory's line 58160) is
// claimed if its conditions held together at any time in the year (ITA 118(1)(b)), for one dependant (118(4)(a)), not
// on December 31 (SUG-11520; figures, SUG-11374). The person answers whether they held (eligibleDependantInYear, and
// maritalChangeInYear with a spouse or partner on December 31), and which dependant it is, with more than one; the
// dependant's age, relationship and infirmity decide the rest. The golden cases of ca-2026 hold the amounts; this file
// checks which questions are asked, and the refusals. Fictional people.

const golden = (name: string) => (JSON.parse(readFileSync(resolve(import.meta.dirname, `../golden/${name}.json`), "utf8")) as { input: EngineInput }).input;

const NEW_QUESTIONS = ["maritalChangeInYear", "eligibleDependantInYear", "eligibleDependantSupport"];
const DEPENDANT_QUESTIONS = ["eligibleDependant", "spouseEligibleDependant", "eligibleDependantRelation", "eligibleDependantInfirm"];

function evaluate(name: string, change: (input: EngineInput) => void = () => {}, year = 2026) {
  const input = structuredClone(golden(name));
  input.year = year;
  change(input);
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const result = evaluation.result();
  const asked = (personId: string) => result.people.find((person) => person.personId === personId)!.questions;
  const askedOf = (dependantId: string) => result.dependants.find((each) => each.dependantId === dependantId)?.questions ?? [];
  const value = (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null;
  const notes = (personId: string) => result.people.find((person) => person.personId === personId)!.unhandled;
  return { evaluation, result, asked, askedOf, value, notes };
}

/** A single parent in Ontario with Riley, who turned 18 on March 10 (G3 of the figures). */
const single = "ca-2026/on-eligible-dependant-child-turned-18";
/** Rowan, who married Jules in the year, and Mika (11), in Nunavut (G2). */
const couple = "ca-2026/nu-eligible-dependant-married-in-year";

const unanswered = (input: EngineInput) => {
  for (const answers of Object.values(input.answers)) for (const id of NEW_QUESTIONS) delete answers[id];
  for (const dependant of input.family.dependants) for (const id of DEPENDANT_QUESTIONS) delete dependant.answers?.[id];
};
const addChild = (input: EngineInput, birthDate: string, id = "d2") => {
  input.family.dependants.push({ id, name: "Sam Example", birthDate });
};

describe("the amount for an eligible dependant: who is asked", () => {
  for (const year of [2025, 2026]) {
    it(`asks nothing of a couple, or a single person, without dependants (${year})`, () => {
      for (const name of [couple, single]) {
        const { asked, result } = evaluate(name, (input) => (unanswered(input), (input.family.dependants = [])), year);
        for (const person of result.people) {
          for (const id of NEW_QUESTIONS) expect(asked(person.personId), `${name} ${id}`).not.toContain(id);
          expect(asked(person.personId)).not.toContain("dependantNetIncome");
        }
      }
    });

    it(`asks a single parent whether the conditions held, and with one dependant not which one (${year})`, () => {
      const { asked, askedOf } = evaluate(single, unanswered, year);
      expect(asked("p1")).toContain("eligibleDependantInYear");
      expect(asked("p1")).not.toContain("maritalChangeInYear");
      expect(asked("p1")).not.toContain("eligibleDependantSupport");
      expect(askedOf("d1")).not.toContain("eligibleDependant");
      expect(askedOf("d1")).not.toContain("eligibleDependantRelation");
    });

    it(`asks which dependant with more than one, of each of them, and none of it once the answer is no (${year})`, () => {
      const two = evaluate(single, (input) => (unanswered(input), addChild(input, `${year - 10}-05-05`)), year);
      expect(two.askedOf("d1")).toContain("eligibleDependant");
      expect(two.askedOf("d2")).toContain("eligibleDependant");
      expect(two.evaluation.line("p1", "T1.30400").status).toBe("missing");
      const no = evaluate(single, (input) => (unanswered(input), addChild(input, `${year - 10}-05-05`), (input.answers.p1!.eligibleDependantInYear = false)), year);
      expect(no.askedOf("d1")).not.toContain("eligibleDependant");
      expect(no.asked("p1")).not.toContain("dependantNetIncome");
      expect(no.value("p1", "T1.30400")).toBe("0");
      expect(no.value("p1", "ON428.16")).toBe("0");
    });

    it(`asks a couple with a dependant whether the year changed their status, and only then whether the conditions held (${year})`, () => {
      const { asked } = evaluate(couple, unanswered, year);
      for (const personId of ["p1", "p2"]) {
        expect(asked(personId)).toContain("maritalChangeInYear");
        expect(asked(personId)).not.toContain("eligibleDependantInYear");
      }
      const yes = evaluate(couple, (input) => (unanswered(input), (input.answers.p1!.maritalChangeInYear = true), (input.answers.p2!.maritalChangeInYear = false)), year);
      expect(yes.asked("p1")).toContain("eligibleDependantInYear");
      expect(yes.asked("p2")).not.toContain("eligibleDependantInYear");
    });

    it(`asks whether a dependant is infirm only where it changes the amount (${year})`, () => {
      // Your own child under 18 at the end of the year: line 30500, not here. A child 18 or older at its end: asked.
      const under18 = evaluate(single, (input) => (unanswered(input), (input.family.dependants[0]!.birthDate = `${year - 17}-03-10`)), year);
      expect(under18.askedOf("d1")).not.toContain("eligibleDependantInfirm");
      const turned18 = evaluate(single, (input) => (unanswered(input), (input.family.dependants[0]!.birthDate = `${year - 18}-03-10`)), year);
      expect(turned18.askedOf("d1")).toContain("eligibleDependantInfirm");
    });

    it(`asks how a dependant who isn't your child is related, once the amount is claimed for them (${year})`, () => {
      const { askedOf, evaluation } = evaluate(single, (input) => (unanswered(input), (input.family.dependants[0]!.relationship = "other_dependant")), year);
      expect(askedOf("d1")).toContain("eligibleDependantRelation");
      expect(evaluation.line("p1", "T1.30400").status).toBe("missing");
      const other = evaluate(single, (input) => {
        input.family.dependants[0]!.relationship = "other_dependant";
        input.family.dependants[0]!.answers = { eligibleDependantRelation: "other" };
      }, year);
      expect(other.value("p1", "T1.30400")).toBe("0");
      expect(other.value("p1", "ON428.16")).toBe("0");
      const relative = evaluate(single, (input) => {
        input.family.dependants[0]!.relationship = "other_dependant";
        input.family.dependants[0]!.answers = { eligibleDependantRelation: "relative", eligibleDependantInfirm: false };
      }, year);
      expect(relative.value("p1", "T1.30400")).toBe(evaluate(single, () => {}, year).value("p1", "T1.30400"));
      // A child in your custody and control (252(1)(b)) is your child: under 18 at the end of the year, not asked about an
      // impairment (line 30500 is for them).
      const raised = evaluate(single, (input) => {
        input.family.dependants[0]!.birthDate = `${year - 10}-03-10`;
        input.family.dependants[0]!.relationship = "other_dependant";
        input.family.dependants[0]!.answers = { eligibleDependantRelation: "child" };
      }, year);
      expect(raised.askedOf("d1")).not.toContain("eligibleDependantInfirm");
      expect(raised.notes("p1")).toEqual([]);
      expect(raised.evaluation.line("p1", "T1.30400").status).toBe("complete");
      // No infirmity amount for them, even with an answer stored from before: $16,452 (2025: $16,129) less $3,000.
      const infirm = evaluate(single, (input) => {
        input.family.dependants[0]!.birthDate = `${year - 10}-03-10`;
        input.family.dependants[0]!.relationship = "other_dependant";
        input.family.dependants[0]!.answers = { eligibleDependantRelation: "child", eligibleDependantInfirm: true };
      }, year);
      expect(infirm.value("p1", "T1.30400")).toBe(year === 2026 ? "13452" : "13129");
      // A grandchild, brother or sister under 18 with such an impairment adds it (ITA 118(1)(b), D(A)(II)).
      const sibling = evaluate(single, (input) => {
        input.family.dependants[0]!.birthDate = `${year - 10}-03-10`;
        input.family.dependants[0]!.relationship = "other_dependant";
        input.family.dependants[0]!.answers = { eligibleDependantRelation: "relative", eligibleDependantInfirm: true };
      }, year);
      expect(sibling.value("p1", "T1.30400")).toBe(year === 2026 ? "16192" : "15816");
      expect(sibling.value("p1", "T1.30425")).toBe("0");
    });

    it(`asks about support only of someone who claims the amount and made support payments (${year})`, () => {
      expect(evaluate(single, () => {}, year).asked("p1")).not.toContain("eligibleDependantSupport");
      const paid = evaluate(single, (input) => (input.answers.p1!.hasSupportPaid = true), year);
      expect(paid.asked("p1")).toContain("eligibleDependantSupport");
      const notClaimed = evaluate(single, (input) => ((input.answers.p1!.hasSupportPaid = true), (input.answers.p1!.eligibleDependantInYear = false)), year);
      expect(notClaimed.asked("p1")).not.toContain("eligibleDependantSupport");
    });

    it(`takes yes for an unanswered year as an estimate, as today's test did (${year})`, () => {
      const { evaluation, result } = evaluate(single, unanswered, year);
      expect(evaluation.line("p1", "T1.30400").status).toBe("estimate");
      expect(result.people[0]!.estimates.map((each) => each.question)).toContain("eligibleDependantInYear");
    });
  }

  it("counts a dependant under 18 at some time in the year: born after January 1, eighteen years before", () => {
    const amount = (birthDate: string) => evaluate(single, (input) => (input.family.dependants[0]!.birthDate = birthDate)).value("p1", "T1.30400");
    // 18 from the start of January 1, 2026 (Interpretation Act s.30): never under 18 in 2026, and not infirm.
    expect(amount("2008-01-01")).toBe("0");
    expect(amount("2008-01-02")).toBe("13452");
    expect(amount("2007-12-31")).toBe("0");
  });
});

describe("the amount for an eligible dependant: what it refuses", () => {
  it("claims it for one dependant only", () => {
    const { evaluation, notes } = evaluate(single, (input) => {
      addChild(input, "2016-05-05");
      input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, eligibleDependant: true };
      input.family.dependants[1]!.answers = { eligibleDependant: true };
    });
    expect(evaluation.line("p1", "T1.30400").status).toBe("missing");
    expect(notes("p1").join("\n")).toContain("claimed for one dependant only");
  });

  it("refuses both spouses claiming it for the same dependant, and not for two different ones", () => {
    const both = evaluate(couple, (input) => (input.answers.p2!.eligibleDependantInYear = true));
    for (const personId of ["p1", "p2"]) {
      expect(both.evaluation.line(personId, "T1.30400").status, personId).toBe("missing");
      expect(both.notes(personId).join("\n"), personId).toContain("Both of you claim the amount for an eligible dependant for the same dependant");
    }
    const different = evaluate(couple, (input) => {
      input.answers.p2!.eligibleDependantInYear = true;
      addChild(input, "2014-02-02");
      input.family.dependants[0]!.answers = { eligibleDependant: true, spouseEligibleDependant: false };
      input.family.dependants[1]!.answers = { eligibleDependant: false, spouseEligibleDependant: true };
    });
    expect(different.notes("p1")).toEqual([]);
    expect(different.value("p1", "T1.30400")).toBe("16452");
    expect(different.value("p2", "T1.30400")).toBe("16452");
    expect(different.value("p2", "NU428.16")).toBe("19659");
  });

  it("works out a married person's return when their spouse's isn't prepared here", () => {
    const { value, notes } = evaluate("ca-2026/bc-couple-one-return", (input) => {
      input.answers.p1!.maritalChangeInYear = true;
      input.answers.p1!.eligibleDependantInYear = true;
      input.answers.p1!.dependantNetIncome = "0";
    });
    expect(notes("p1")).toEqual([]);
    expect(value("p1", "ED.spouseInYear")).toBe("0");
    expect(value("p1", "ED.pursued")).toBe("1");
    expect(value("p1", "ED.claimed")).toBe("1");
    expect(value("p1", "T1.30400")).toBe(value("p1", "ED.amount"));
    expect(value("p1", "T1.30300")).toBe("0");
  });

  it("lets one spouse claim it for a dependant the other could too, when the other takes the spouse or partner amount", () => {
    // Rowan and Jules both lived with Mika before the wedding; Jules takes line 30300 instead.
    const { value, notes } = evaluate(couple, (input) => {
      input.answers.p2!.eligibleDependantInYear = true;
      input.answers.p2!.spouseOrDependant = "spouse";
    });
    expect(notes("p1")).toEqual([]);
    expect(notes("p2")).toEqual([]);
    expect(value("p1", "T1.30400")).toBe("16452");
    expect(value("p2", "T1.30400")).toBe("0");
  });

  it("refuses only the claim that is made: with the spouse or partner amount chosen, nothing about the dependant stops the return", () => {
    const drew = "ca-2026/mb-married-in-year-spouse-amount-better";
    const support = (input: EngineInput) => Object.assign(input.answers.p1!, { hasSupportPaid: true, supportPaid: "6000", childSupportPaid: "6000", eligibleDependantSupport: true });
    const chosen = evaluate(drew, support);
    expect(chosen.notes("p1")).toEqual([]);
    expect(chosen.value("p1", "T1.30300")).toBe("18192");
    // With the spouse or partner amount chosen, the support question isn't asked.
    const spouse = evaluate(drew, (input) => {
      Object.assign(input.answers.p1!, { hasSupportPaid: true, supportPaid: "6000", childSupportPaid: "6000", spouseOrDependant: "spouse" });
    });
    expect(spouse.asked("p1")).not.toContain("eligibleDependantSupport");
    expect(spouse.evaluation.line("p1", "T1.30300").status).toBe("complete");
    const dependant = evaluate(drew, (input) => (support(input), (input.answers.p1!.spouseOrDependant = "dependant")));
    expect(dependant.notes("p1").join("\n")).toContain("required to pay support for depends on exceptions");
  });

  it("takes the months under 6 of the child claimed, not another's, off Nova Scotia's amount for young children", () => {
    // Two children of a single parent in Nova Scotia: Kit, born in 2024 (12 months under 6 in 2026), claimed as the
    // eligible dependant, and Lee, 10 (none).
    const months = (claimKit: boolean) =>
      evaluate("ca-2026/ns-single-parent", (input) => {
        input.family.dependants = [
          { id: "d1", name: "Kit Example", birthDate: "2024-02-02", answers: { eligibleDependant: claimKit } },
          { id: "d2", name: "Lee Example", birthDate: "2016-02-02", answers: { eligibleDependant: !claimKit } },
        ];
      }).value("p1", "NS428.58229");
    expect(months(true)).toBe("0");
    expect(months(false)).toBe("12");
  });

  it("leaves the child the other spouse claims on line 58160 out of the child amounts claimed on this return", () => {
    // Rowan claims Mika as the eligible dependant for the time before the wedding; Sam (10) is the second child. The
    // child amounts go on Jules's return: Jules has the lower income in Saskatchewan and Nova Scotia, the higher in
    // Manitoba. A child claimed on line 58160 by anyone is left out (the CRA's information for Saskatchewan, line 58210;
    // Nova Scotia, line 58230: "by you or anyone else"; Manitoba, MB428-A line 9: "no one is claiming an amount ... on
    // their Form MB428").
    const married = (province: string, julesWages: string, mikaBorn: string, mikaIncome = "0") =>
      evaluate(couple, (input) => {
        for (const person of input.people) person.province = province;
        input.answers.p1!.dependantNetIncome = mikaIncome;
        input.family.dependants[0]!.birthDate = mikaBorn;
        input.family.dependants[0]!.answers = { eligibleDependant: true };
        input.family.dependants.push({ id: "d2", name: "Sam Example", birthDate: "2016-06-06", answers: { eligibleDependant: false } });
        input.slips.find((slip) => slip.person === "p2")!.boxes["14"] = julesWages;
      });
    const sk = married("SK", "50000.00", "2015-04-22");
    expect(sk.value("p1", "ED.claimed")).toBe("1");
    expect(sk.value("p1", "SK428.18")).toBe("0");
    expect(sk.value("p2", "SK428.18")).toBe("8358");
    const ns = married("NS", "50000.00", "2023-04-22");
    expect(ns.value("p1", "NS428.58229")).toBe("0");
    expect(ns.value("p2", "NS428.58229")).toBe("0");
    const mb = married("MB", "120000.00", "2015-04-22");
    expect(mb.value("p1", "MB428A.9")).toBe("0");
    expect(mb.value("p2", "MB428A.9")).toBe("2752");
    expect(mb.value("p2", "MB479.16")).toBe("26");
    // Mika's $12,000 leaves Rowan's Manitoba line 58160 at $0 ($9,134 less it), though line 30400 is $4,452: no amount is
    // claimed for Mika on Rowan's MB428, so Mika counts on Jules's line 9.
    const income = married("MB", "120000.00", "2010-04-22", "12000");
    expect([income.value("p1", "T1.30400"), income.value("p1", "MB428.16")]).toEqual(["4452", "0"]);
    expect(income.value("p2", "MB428A.9")).toBe("5504");
    // Rowan in Ontario files no MB428, so Mika counts on Jules's line 9 too.
    const ontario = evaluate(couple, (input) => {
      input.people[0]!.province = "ON";
      input.people[1]!.province = "MB";
      input.family.dependants[0]!.answers = { eligibleDependant: true };
      input.family.dependants.push({ id: "d2", name: "Sam Example", birthDate: "2016-06-06", answers: { eligibleDependant: false } });
      input.slips.find((slip) => slip.person === "p2")!.boxes["14"] = "120000.00";
    });
    expect(ontario.value("p1", "ON428.16")).not.toBe("0");
    expect(ontario.value("p2", "MB428A.9")).toBe("5504");
  });

  it("counts the child the other spouse claims as an eligible dependant when that spouse claims no line 58160 for them", () => {
    // Line 58160 is on a Form 428: a spouse who lived in Quebec on December 31 has none, and one whose province's amount
    // is $0 because of the child's income claims nothing on it. Then the child counts on Jules's return, which has the
    // lower net income.
    const withQuebec = (province: string, mikaBorn: string) =>
      evaluate(couple, (input) => {
        input.people[0]!.province = "QC";
        input.people[1]!.province = province;
        input.family.dependants[0]!.birthDate = mikaBorn;
        input.family.dependants[0]!.answers = { eligibleDependant: true };
        // Rowan's employer in Quebec: a T4 with QPP, and its RL-1.
        input.slips = input.slips.filter((slip) => slip.person !== "p1");
        input.slips.push(
          { id: "q1", person: "p1", type: "T4", issuer: "Example Employer", boxes: { "14": "90000.00", "17": "4479.30", "18": "895.70", "22": "14000.00", "55": "378.40", "56": "90000.00" } },
          { id: "q2", person: "p1", type: "RL1", issuer: "Example Employer", boxes: { A: "90000.00", B_A: "4479.30", C: "895.70", E: "11800.00", G: "90000.00", H: "378.40", I: "90000.00" } },
        );
        input.slips.find((slip) => slip.person === "p2")!.boxes["14"] = "50000.00";
      });
    const sk = withQuebec("SK", "2015-04-22");
    expect(sk.value("p1", "ED.claimed")).toBe("1");
    expect(sk.value("p1", "ED.provincial")).toBe("0");
    expect(sk.value("p2", "SK428.18")).toBe("8358");
    expect(withQuebec("NS", "2023-04-22").value("p2", "NS428.58229")).toBe("12");
    expect(withQuebec("NU", "2023-04-22").value("p2", "NU428.18")).toBe("1200");
    // Mika's $20,000 leaves Rowan's Nunavut line 58160 at $0 ($19,659 less it), and line 30400 too, which Rowan
    // chooses over the spouse amount all the same.
    const income = evaluate(couple, (input) => {
      Object.assign(input.answers.p1!, { dependantNetIncome: "20000", spouseOrDependant: "dependant" });
      input.family.dependants[0]!.birthDate = "2023-04-22";
      input.slips.find((slip) => slip.person === "p2")!.boxes["14"] = "50000.00";
    });
    expect([income.value("p1", "ED.claimed"), income.value("p1", "NU428.16")]).toEqual(["1", "0"]);
    expect(income.value("p2", "NU428.18")).toBe("1200");
  });

  it("leaves the child claimed on line 58160 out of Nunavut's amount for young children, on either spouse's return", () => {
    // The CRA's information for Nunavut, line 58230: "You cannot claim this amount if anyone made a claim for this child
    // as an eligible dependant on line 58160." Ellis claims Sila (under 6) on line 58160, and not Ari (1); then Rowan
    // claims Mika (3), and Jules, with the lower net income, claims line 58230 for the couple.
    for (const year of [2025, 2026]) {
      const single = evaluate("ca-2026/nu-single-parent", (input) => {
        input.family.dependants[0]!.answers = { eligibleDependant: true };
        input.family.dependants.push({ id: "d2", name: "Ari Qavvik", birthDate: `${year - 1}-03-03`, answers: { eligibleDependant: false } });
      }, year);
      expect(single.value("p1", "NU428.16"), `${year}`).not.toBe("0");
      expect(single.value("p1", "NU428.18"), `${year}`).toBe("1200");
      const married = evaluate(couple, (input) => {
        input.family.dependants[0]!.birthDate = `${year - 3}-04-22`;
        input.family.dependants[0]!.answers = { eligibleDependant: true };
        input.family.dependants.push({ id: "d2", name: "Ari Ipeelie", birthDate: `${year - 1}-06-06`, answers: { eligibleDependant: false } });
        input.slips.find((slip) => slip.person === "p2")!.boxes["14"] = "50000.00";
      }, year);
      expect(married.value("p1", "NU428.16"), `${year}`).not.toBe("0");
      expect([married.value("p1", "NU428.18"), married.value("p2", "NU428.18")], `${year}`).toEqual(["0", "1200"]);
    }
  });

  it("gives a married person who claims line 58160 in Manitoba the personal tax credit for a spouse, not also for an eligible dependant", () => {
    // MB479 line 13 can't be claimed beside the basic credit for a spouse on line 9; line 16 still leaves out Mika, whom
    // the family tax benefit doesn't count (the CRA's information for Manitoba, MB479 lines 13 to 16).
    const { value } = evaluate(couple, (input) => {
      for (const person of input.people) person.province = "MB";
    });
    expect(value("p1", "MB428.16")).not.toBe("0");
    expect(value("p1", "MB479.12")).toBe("195");
    expect(value("p1", "MB479.16")).toBe("0");
    expect(value("p1", "MB479.17")).toBe("390");
  });

  it("refuses a child the person is required to pay support for", () => {
    const { evaluation, notes } = evaluate(single, (input) => ((input.answers.p1!.hasSupportPaid = true), (input.answers.p1!.eligibleDependantSupport = true)));
    expect(evaluation.line("p1", "T1.30400").status).toBe("missing");
    expect(notes("p1").join("\n")).toContain("required to pay support for depends on exceptions");
    const no = evaluate(single, (input) => {
      Object.assign(input.answers.p1!, { hasSupportPaid: true, supportPaid: "6000", childSupportPaid: "6000", eligibleDependantSupport: false });
    });
    expect(no.value("p1", "T1.30400")).toBe("13452");
  });

  /** Taylor and Marion, an infirm parent of 62, in Yukon (G8), moved to another province or territory. */
  const infirmParent = (province: string, change: (input: EngineInput) => void = () => {}) =>
    evaluate("ca-2026/yt-eligible-dependant-infirm-parent", (input) => {
      input.people[0]!.province = province;
      change(input);
    });
  const withInfirmDependant = (input: EngineInput) => {
    Object.assign(input.answers.p1!, { hasInfirmDependant: true, infirmDependants: "1", infirmDependantIncome: "6000", infirmDependantHome: "with_you" });
  };

  it("refuses line 30450 beside an infirm adult eligible dependant, which may be the same person (Yukon)", () => {
    const { evaluation, notes } = infirmParent("YT", withInfirmDependant);
    expect(evaluation.line("p1", "T1.30400").status).toBe("missing");
    expect(notes("p1").join("\n")).toContain("Canada caregiver amount for other infirm dependants (line 30450) can't be claimed for the dependant you claim");
    expect(notes("p1").join("\n")).not.toContain("province");
  });

  it("refuses an infirm adult eligible dependant outside Yukon, Quebec and Manitoba, whose worksheet gives its own amount for them too", () => {
    // Each worksheet for a Form 428 but Yukon's gives its caregiver amount or amount for infirm dependants for the
    // eligible dependant, less line 58160 (tax check SUG-11773, point 5): refused until a figures task covers it.
    for (const province of ["NL", "PE", "NS", "NB", "ON", "SK", "AB", "BC", "NT", "NU"]) {
      const { evaluation, notes } = infirmParent(province);
      expect(evaluation.line("p1", "T1.30400").status, province).toBe("missing");
      expect(notes("p1").join("\n"), province).toContain("caregiver amount or amount for infirm dependants can also be claimed for the eligible dependant 18 or older with an impairment");
    }
    // In Manitoba, line 58200 beside line 58160 is $0 and line 58400 isn't worked out for anyone: the amount is claimed,
    // and only line 30450 beside it is refused, as in Yukon.
    const manitoba = infirmParent("MB");
    expect(manitoba.notes("p1")).toEqual([]);
    expect(manitoba.value("p1", "T1.30400")).toBe("13192");
    const both = infirmParent("MB", withInfirmDependant);
    expect(both.evaluation.line("p1", "T1.30400").status).toBe("missing");
    expect(both.notes("p1").join("\n")).toContain("Canada caregiver amount for other infirm dependants (line 30450) can't be claimed for the dependant you claim");
    expect(both.notes("p1").join("\n")).not.toContain("province");
  });

  it("refuses a parent or grandparent 65 or older as the eligible dependant in the nine with line 58400", () => {
    // Line 58400 of their worksheets also covers a parent or grandparent born in {year-65} or earlier, less line 58160
    // (tax check SUG-11773, point 5b). Marion ($6,000 of income) is 64 with no impairment, then 65, then 65 with an
    // impairment in Yukon and Manitoba.
    const parent = (province: string, birthDate: string, infirm = false) =>
      infirmParent(province, (input) => {
        input.family.dependants[0]!.birthDate = birthDate;
        input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, eligibleDependantInfirm: infirm };
      });
    for (const province of ["NL", "PE", "NS", "NB", "MB", "SK", "AB", "NT", "NU"]) {
      const younger = parent(province, "1962-12-31");
      expect(younger.notes("p1").join("\n"), province).not.toContain("line 58400");
      expect(younger.value("p1", "T1.30400"), province).toBe("10452");
      const senior = parent(province, "1961-12-31");
      expect(senior.evaluation.line("p1", "T1.30400").status, province).toBe("missing");
      expect(senior.notes("p1").join("\n"), province).toContain("caregiver amount (line 58400) can also be claimed for the parent or grandparent 65 or older");
    }
    for (const province of ["ON", "BC", "YT"]) {
      const senior = parent(province, "1961-12-31");
      expect(senior.notes("p1"), province).toEqual([]);
      expect(senior.value("p1", "T1.30400"), province).toBe("10452");
    }
    expect(parent("YT", "1961-12-31", true).value("p1", "T1.30400")).toBe("13192");
    expect(parent("MB", "1961-12-31", true).notes("p1").join("\n")).toContain("(line 58400)");
    // In 2025, born in 1960 or earlier.
    const in2025 = (birthDate: string) =>
      evaluate("ca-2026/yt-eligible-dependant-infirm-parent", (input) => {
        input.people[0]!.province = "AB";
        input.family.dependants[0]!.birthDate = birthDate;
        input.family.dependants[0]!.answers = { ...input.family.dependants[0]!.answers, eligibleDependantInfirm: false };
      }, 2025);
    expect(in2025("1960-12-31").notes("p1").join("\n")).toContain("(line 58400)");
    expect(in2025("1961-01-01").notes("p1")).toEqual([]);
    // Jules, the spouse, claims Rene (70) for the time before the wedding: the refusal is on Jules's return.
    const spouseClaims = (province: string) =>
      evaluate(couple, (input) => {
        for (const person of input.people) person.province = province;
        Object.assign(input.answers.p1!, { eligibleDependantInYear: false });
        Object.assign(input.answers.p2!, { eligibleDependantInYear: true, dependantNetIncome: "6000" });
        input.family.dependants = [
          { id: "d1", name: "Rene Ipeelie", birthDate: "1956-04-04", relationship: "other_dependant", answers: { eligibleDependantRelation: "parent", eligibleDependantInfirm: false } },
        ];
      });
    const alberta = spouseClaims("AB");
    expect(alberta.value("p2", "ED.kind")).toBe("3");
    expect(alberta.evaluation.line("p2", "T1.30400").status).toBe("missing");
    expect(alberta.notes("p2").join("\n")).toContain("(line 58400)");
    expect(alberta.notes("p1").join("\n")).not.toContain("(line 58400)");
    expect(spouseClaims("ON").value("p2", "T1.30400")).toBe("10452");
  });
});

describe("line 30300 or line 30400", () => {
  /** Drew, who married Sky in the year and raised Lane (16) alone before (G7): line 30300 is the larger. */
  const drew = "ca-2026/mb-married-in-year-spouse-amount-better";

  it("claims the larger with its line 30425, a tie going to line 30300, and the province follows", () => {
    const larger = evaluate(drew);
    expect([larger.value("p1", "T1.30300"), larger.value("p1", "T1.30400"), larger.value("p1", "MB428.13"), larger.value("p1", "MB428.16")]).toEqual(["18192", "0", "8134", "0"]);
    // The spouse's income makes the two equal: $16,452 + $2,740 - $7,740 against $16,452 - $5,000.
    const tie = evaluate(drew, (input) => (input.answers.p1!.spouseNetIncome = "7740"));
    expect([tie.value("p1", "T1.30300"), tie.value("p1", "T1.30400")]).toEqual(["11452", "0"]);
    const chosen = evaluate(drew, (input) => (input.answers.p1!.spouseOrDependant = "dependant"));
    expect([chosen.value("p1", "T1.30300"), chosen.value("p1", "T1.30400"), chosen.value("p1", "T1.30425")]).toEqual(["0", "11452", "0"]);
    expect([chosen.value("p1", "MB428.13"), chosen.value("p1", "MB428.16")]).toEqual(["0", "4134"]);
  });

  it("offers the other one when the year comes out better with it", () => {
    // Drew claims Rene, a parent of 62 with $6,400 of income and no impairment, and Sky had $9,134: federally line 30300
    // is $6 larger ($16,452 + $2,740 - $9,134 against $16,452 - $6,400), but Manitoba gives nothing for a spouse with
    // its base in income and $2,734 on line 58160.
    const input = structuredClone(golden(drew));
    input.family.dependants = [{ id: "d1", name: "Rene Kowalchuk", birthDate: "1964-04-04", relationship: "other_dependant", answers: { eligibleDependantRelation: "parent", eligibleDependantInfirm: false } }];
    Object.assign(input.answers.p1!, { dependantNetIncome: "6400", spouseNetIncome: "9134" });
    const rules = rulesFor("ca", 2026)!;
    const before = new Evaluation(rules, input);
    expect(before.line("p1", "T1.30300").value?.toString()).toBe("10058");
    expect(before.line("p1", "T1.30400").value?.toString()).toBe("0");
    expect(before.line("p1", "MB428.13").value?.toString()).toBe("0");
    const hint = findHints(rules, input).find((each) => each.id === "spouseOrDependantAmount");
    expect(hint?.change).toEqual([{ personId: "p1", question: "spouseOrDependant", value: "dependant" }]);
    expect(Number(hint?.effect)).toBeGreaterThan(0);
    // Without the dependant's claim there is no choice to offer.
    input.answers.p1!.eligibleDependantInYear = false;
    expect(findHints(rules, input).map((each) => each.id)).not.toContain("spouseOrDependantAmount");
  });
});

describe("the printed rows (2025)", () => {
  it("print Schedule 5's line 30400 with the infirmity amount, line 30425 for the eligible dependant, and the 428's dependant income", () => {
    const input = structuredClone(golden("ca-2026/yt-eligible-dependant-infirm-parent-caregiver-amount"));
    input.year = 2025;
    input.people[0]!.province = "MB";
    const rules = rulesFor("ca", 2025)!;
    const evaluation = new Evaluation(rules, input);
    const forms = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1"));
    const rows = (form: string, keys: string[]) => {
      const filled = forms.find((each) => each.form.id === form)!;
      return Object.fromEntries(keys.map((key) => [key, filled.amounts.find((amount) => amount.key === key)?.value.toString() ?? null]));
    };
    // 2025: $16,129 + $2,687 - $12,000 = $6,816; line 30425: the lesser of $8,601 and $28,798 - $12,000, less $6,816.
    expect(rows("S5", ["1", "4", "5", "p4:1", "p4:2", "p4:3", "p4:4", "p4:5", "p4:2.2", "p4:3.2", "p4:4.2", "p4:5.2"])).toEqual({
      "1": null,
      "4": null,
      "5": null,
      "p4:1": "16129",
      "p4:2": "2687",
      "p4:3": "18816",
      "p4:4": "12000",
      "p4:5": "6816",
      "p4:2.2": "12000",
      "p4:3.2": "8601",
      "p4:4.2": "6816",
      "p4:5.2": "1785",
    });
    // Manitoba's line 58160 is $0: $9,134 less $12,000.
    expect(rows("MB428", ["13", "15", "16"])).toEqual({ "13": null, "15": "12000", "16": null });
  });

  it("print the Prince Edward Island and Nova Scotia reductions, and Manitoba's personal tax credit, as they are worked out", () => {
    const rules = rulesFor("ca", 2025)!;
    const rows = (input: EngineInput, form: string, keys: string[]) => {
      const evaluation = new Evaluation(rules, input);
      const filled = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === form)!;
      return Object.fromEntries(keys.map((key) => [key, filled.amounts.find((amount) => amount.key === key)?.value.toString() ?? null]));
    };
    // Pat claims their mother (63), not one of the two children, so both children count on PE428 line 80: $350 + $350 +
    // $600.
    const pe = structuredClone(golden("ca-2025/pe-single-parent"));
    for (const dependant of pe.family.dependants) dependant.answers = { eligibleDependant: false };
    pe.family.dependants.push({
      id: "d3",
      name: "Lou Arsenault",
      birthDate: "1962-03-03",
      relationship: "other_dependant",
      answers: { eligibleDependant: true, eligibleDependantRelation: "parent", eligibleDependantInfirm: false },
    });
    expect(rows(pe, "PE428", ["79", "80", "81"])).toEqual({ "79": "350", "80": "600", "81": "1300" });
    // Rowan, married in the year, claims Mika on line 58160 and the reduction for a spouse (NS428 line 72), so not the one
    // for an eligible dependant (line 73). Line 58160 is $12,618 less $874, up to $11,744.
    const ns = structuredClone(golden("ca-2026/nu-eligible-dependant-married-in-year"));
    ns.year = 2025;
    for (const person of ns.people) person.province = "NS";
    for (const slip of ns.slips) slip.boxes = { "14": slip.person === "p1" ? "12000.00" : "3000.00", "22": "0.00" };
    expect(rows(ns, "NS428", ["16", "72", "73", "74"])).toEqual({ "16": "11744", "72": "300", "73": null, "74": "600" });
    // In Prince Edward Island, the same: line 77 for the spouse, not line 79, and Mika, claimed on line 58160 but not on
    // line 79, counts on line 80.
    const pe2 = structuredClone(ns);
    for (const person of pe2.people) person.province = "PE";
    expect(rows(pe2, "PE428", ["77", "79", "80"])).toEqual({ "77": "350", "79": null, "80": "300" });
    // In Manitoba, Rowan claims the personal tax credit for both: line 9 for the spouse, not line 13 beside it, and no
    // line 16 for Mika.
    const mb = structuredClone(ns);
    for (const person of mb.people) person.province = "MB";
    expect(rows(mb, "MB479", ["9", "12", "13", "16", "17"])).toEqual({ "9": "195", "12": "195", "13": null, "16": null, "17": "390" });
  });
});
