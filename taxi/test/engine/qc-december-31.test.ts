import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Quebec's tests that aren't December 31's alone, on the 2025 and 2026 TP-1 (rules 2026 shares with 2025): a spouse who
// died in the year while the couple lived together, whom Revenu Québec counts as the spouse on December 31 (refused,
// QC.scope); the dependent children of the drug insurance premium, which Schedule K counts by the Family Allowance for
// December and the line 367 transfer (QCK.children); and the amount for a severe and prolonged impairment in the year of
// the 18th birthday, prorated for the months of the supplement for handicapped children (TP1.376). Taxi Tax Analyst's
// figures for SUG-11527, sections J, L, N and P; the amounts are the golden cases' (test/golden/ca-2026/). Fictional
// people.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];

/** A 2026 golden case's input, moved to the year: its birth dates with it, and answers the year doesn't ask dropped. */
function inputOf(name: string, year: Year = 2026): EngineInput {
  const input = structuredClone(goldenInput(`ca-2026/${name}`));
  if (year === 2026) return input;
  const rules = rulesFor("ca", year)!;
  const shift = (date: string) => `${Number(date.slice(0, 4)) - (2026 - year)}${date.slice(4)}`;
  input.year = year;
  for (const person of input.people) person.birthDate = shift(person.birthDate);
  for (const dependant of input.family.dependants) dependant.birthDate = shift(dependant.birthDate);
  for (const answers of Object.values(input.answers)) for (const id of Object.keys(answers)) if (!rules.questions.has(id)) delete answers[id];
  return input;
}

function evaluate(input: EngineInput) {
  const evaluation = new Evaluation(rulesFor("ca", input.year)!, input);
  const result = evaluation.result();
  const person = (personId: string) => result.people.find((each) => each.personId === personId)!;
  return {
    evaluation,
    asked: (personId: string) => person(personId).questions,
    askedOf: (dependantId: string) => result.dependants.find((each) => each.dependantId === dependantId)?.questions ?? [],
    missing: (personId: string) => person(personId).missing.map((each) => each.question),
    missingOf: (dependantId: string) => result.dependants.find((each) => each.dependantId === dependantId)?.missing.map((each) => each.question) ?? [],
    notes: (personId: string) => person(personId).unhandled.join(" "),
    value: (personId: string, id: string) => evaluation.line(personId, id).value?.toString() ?? null,
    status: (personId: string, id: string) => evaluation.line(personId, id).status,
  };
}

const DIED = "qcSpouseDiedInYear";
const CHILD = "qcDrugDependentChild";
const SUPPLEMENT = "qcHandicappedSupplement";
const DIED_REFUSAL = (year: Year) =>
  `A Quebec return for someone whose spouse or partner died in ${year}, while they were living together, isn't prepared by this app yet. Revenu Québec counts a spouse who died in the year, if you were living together and had no new spouse on December 31, as your spouse on December 31 (TP-1 guide, line 12)`;

describe("Quebec: a spouse or partner who died in the year while you were living together (TP-1 guide, line 12)", () => {
  for (const year of YEARS) {
    it(`asks someone widowed on December 31 in Quebec, a surviving common-law partner too, and waits for the answer (${year})`, () => {
      // Widowed covers a common-law partner who died, as the T1's box does: the same status, so the same question.
      const input = inputOf("qc-spouse-died-in-year-refused", year);
      delete input.answers.p1![DIED];
      const { asked, missing, status } = evaluate(input);
      expect(asked("p1")).toContain(DIED);
      expect(missing("p1")).toContain(DIED);
      // No answer is assumed: the TP-1 isn't worked out, the federal return is.
      expect(status("p1", "TP1.478")).toBe("missing");
      expect(status("p1", "T1.48400")).toBe("complete");
    });

    it(`refuses the TP-1 on a yes, and still works out the federal return (${year})`, () => {
      const { notes, status, value } = evaluate(inputOf("qc-spouse-died-in-year-refused", year));
      expect(notes("p1")).toContain(DIED_REFUSAL(year));
      for (const id of ["TP1.199", "TP1.275", "TP1.432", "TP1.478", "TP1.479"]) expect(status("p1", id), id).toBe("missing");
      expect(status("p1", "T1.48400")).toBe("complete");
      expect(value("p1", "T1.15000")).toBe("38900");
    });

    it(`asks nobody in Quebec before the year's marital status is chosen (${year})`, () => {
      // The status is saved on Personal info, with the province: until then nobody is known to be widowed.
      for (const name of ["qc-drug-premium-child-without-family-allowance", "couple-kids-qc"]) {
        const input = inputOf(name, year);
        input.family.maritalStatus = null;
        const { asked, missing } = evaluate(input);
        for (const { id } of input.people) {
          expect(asked(id), `${name} ${id}`).not.toContain(DIED);
          expect(missing(id), `${name} ${id}`).not.toContain(DIED);
        }
      }
    });

    it(`doesn't say the federal return is worked out, which another refusal may stop too (${year})`, () => {
      // A pension split with the late spouse's final return refuses both returns (SCOPE.lateSpouseSplit).
      const input = inputOf("qc-spouse-died-in-year-refused", year);
      input.answers.p1!.pensionSplitLateSpouse = true;
      const { notes, status } = evaluate(input);
      expect(notes("p1")).toContain(DIED_REFUSAL(year));
      expect(status("p1", "T1.48400")).toBe("missing");
      expect(notes("p1")).not.toContain("federal return is still worked out");
    });

    it(`keeps today's amounts for someone whose spouse died in an earlier year, who answers No (${year})`, () => {
      const input = inputOf("qc-widowed-spouse-died-before-year", year);
      const { value, status } = evaluate(input);
      expect(value("p1", "QC.scope")).toBe("0");
      expect(status("p1", "TP1.478")).not.toBe("missing");
      if (year === 2026) expect(value("p1", "TP1.478")).toBe("2098.56");
      // The answer changes nothing else: the same return without the question's branch, read as single.
      const single = structuredClone(input);
      single.family.maritalStatus = "single";
      delete single.answers.p1![DIED];
      expect(value("p1", "TP1.478")).toBe(evaluate(single).value("p1", "TP1.478"));
    });

    it(`doesn't ask someone with a spouse on December 31 (a new one included), someone not widowed, or anyone outside Quebec (${year})`, () => {
      // A couple in Quebec: married or common-law on December 31, so that spouse is the one counted.
      const couple = evaluate(inputOf("couple-kids-qc", year));
      for (const personId of ["p1", "p2"]) expect(couple.asked(personId)).not.toContain(DIED);
      const divorced = inputOf("qc-widowed-spouse-died-before-year", year);
      divorced.family.maritalStatus = "divorced";
      delete divorced.answers.p1![DIED];
      expect(evaluate(divorced).asked("p1")).not.toContain(DIED);
      // Widowed in Ontario: the federal return has no such test, and no TP-1 reads it.
      const ontario = inputOf("qc-spouse-died-in-year-refused", year);
      ontario.people[0]!.province = "ON";
      delete ontario.answers.p1![DIED];
      expect(evaluate(ontario).asked("p1")).not.toContain(DIED);
    });
  }
});

describe("Quebec: the dependent children of the drug insurance premium (Schedule K, lines 42 and 44)", () => {
  for (const year of YEARS) {
    it(`asks about each listed dependant where the premium is worked out, and waits for each answer (${year})`, () => {
      const input = inputOf("qc-drug-premium-adult-student-and-december-birthday", year);
      for (const dependant of input.family.dependants) delete dependant.answers![CHILD];
      const { askedOf, missingOf, status } = evaluate(input);
      for (const id of ["d1", "d2"]) {
        expect(askedOf(id), id).toContain(CHILD);
        expect(missingOf(id), id).toContain(CHILD);
      }
      expect(status("p1", "QCK.46")).toBe("missing");
      expect(status("p1", "TP1.478")).toBe("missing");
      expect(status("p1", "T1.15000")).toBe("complete");
    });

    it(`counts the dependants answered Yes, not those under 18 on December 31 (${year})`, () => {
      const exemption = year === 2026 ? { none: "20360", one: "33010", two: "37315" } : { none: "19890", one: "32240", two: "36460" };
      // An adult student who transfers an amount (line 367) and a child who turned 18 in December: both count.
      const both = evaluate(inputOf("qc-drug-premium-adult-student-and-december-birthday", year));
      expect(both.value("p1", "QCK.children")).toBe("2");
      expect(both.value("p1", "QCK.46")).toBe(exemption.two);
      const one = inputOf("qc-drug-premium-adult-student-and-december-birthday", year);
      one.family.dependants[1]!.answers![CHILD] = false;
      expect(evaluate(one).value("p1", "QCK.children")).toBe("1");
      expect(evaluate(one).value("p1", "QCK.46")).toBe(exemption.one);
      // A child under 18 whose December allowance went to their other parent: not counted.
      const none = evaluate(inputOf("qc-drug-premium-child-without-family-allowance", year));
      expect(none.value("p1", "QCK.children")).toBe("0");
      expect(none.value("p1", "QCK.46")).toBe(exemption.none);
    });

    it(`asks once for a couple, on the person preparing's return, and both Schedules K count the same children (${year})`, () => {
      const { value, askedOf, asked } = evaluate(inputOf("couple-kids-qc", year));
      for (const id of ["d1", "d2", "d3"]) expect(askedOf(id), id).toContain(CHILD);
      expect(value("p1", "QCK.children")).toBe("3");
      expect(value("p2", "QCK.children")).toBe("3");
      for (const personId of ["p1", "p2"]) expect(asked(personId)).not.toContain(CHILD);
    });

    it(`asks on the person preparing's Personal info when only their spouse lives in Quebec, whose TP-1 waits for it (${year})`, () => {
      // couple-kids-qc with the person preparing in Ontario, whose T4 comes from an Ontario employer (CPP and EI, no RL-1).
      const input = inputOf("couple-kids-qc", year);
      input.people[0]!.province = "ON";
      input.slips = input.slips.filter((slip) => slip.person !== "p1");
      input.slips.push({ id: "on1", person: "p1", type: "T4", issuer: "Maple Works Ltd.", boxes: { "14": "88000", "16": "4034.10", "16A": "396.00", "18": "1077.48", "22": "15000", "24": "65700", "26": "81200" } });
      const answered = evaluate(input);
      expect(answered.value("p2", "QCK.children")).toBe("3");
      for (const id of ["d1", "d2", "d3"]) expect(answered.askedOf(id), id).toContain(CHILD);
      for (const dependant of input.family.dependants) delete dependant.answers![CHILD];
      const { missingOf, status } = evaluate(input);
      for (const id of ["d1", "d2", "d3"]) expect(missingOf(id), id).toContain(CHILD);
      expect(status("p2", "TP1.478")).toBe("missing");
      expect(status("p1", "T1.48400")).toBe("complete");
    });

    it(`doesn't ask a household covered by a group plan all year, or one with no listed dependant (${year})`, () => {
      const covered = inputOf("qc-drug-premium-child-without-family-allowance", year);
      Object.assign(covered.answers.p1!, { qcGroupDrugPlan: true, qcDrugMonthsJanJun: "6", qcDrugMonthsJulDec: "6" });
      delete covered.family.dependants[0]!.answers![CHILD];
      const { askedOf, status } = evaluate(covered);
      expect(askedOf("d1")).not.toContain(CHILD);
      expect(status("p1", "TP1.478")).not.toBe("missing");
      // With no dependant listed there is no one to ask, a transfer on line 367 included: no child is counted.
      const alone = inputOf("qc-widowed-spouse-died-before-year", year);
      alone.answers.p1!.qcChildTransfer = "2000";
      const single = evaluate(alone);
      expect(single.value("p1", "TP1.367")).toBe("2000");
      expect(single.value("p1", "QCK.children")).toBe("0");
      expect(single.status("p1", "TP1.478")).not.toBe("missing");
    });

    it(`tells someone a student transfers an amount to that the student counts once listed as a dependant (${year})`, () => {
      // The transfer is entered on Credits, and a student not listed has no card to ask about them.
      expect(rulesFor("ca", year)!.questions.get("qcChildTransfer")!.help).toContain(
        "They count as a dependent child for the drug insurance premium (Schedule K): list them as a dependant on Personal info.",
      );
    });
  }
});

describe("Quebec: the children's activities credit reads the year of birth alone (TP-1 guide, line 462, point 25)", () => {
  // Today's reading, which nothing here changes (figures, SUG-11527 §N): an eligible child is born from the year less 16
  // to the year less 6, a January 1 birthday included. Each of N1's two children alone, so the case can't pass either way.
  for (const year of YEARS) {
    it(`counts a child born on January 1 of the year less 16, and not one born on January 1 of the year less 5 (${year})`, () => {
      const only = (id: string) => {
        const input = inputOf("qc-children-activities-january-1-birthdays", year);
        input.family.dependants = input.family.dependants.filter((each) => each.id === id);
        return evaluate(input).value("p1", "QC.childActivities");
      };
      expect(only("d1")).toBe("100");
      expect(only("d2")).toBe("0");
    });
  }
});

describe("Quebec: the amount for a severe and prolonged impairment in the year of the 18th birthday (TP-1 line 376)", () => {
  const AMOUNT = { 2025: 4123, 2026: 4208 } as const;
  const MONTHLY = { 2025: 343.58, 2026: 350.67 } as const;
  const cents = (amount: number) => String(Math.round(amount * 100) / 100);

  for (const year of YEARS) {
    it(`is reduced for each month from January to the birthday when the supplement was paid until then (${year})`, () => {
      const { value } = evaluate(inputOf("qc-impairment-amount-turned-18", year));
      // Born on July 15: 7 months, as the guide's work chart rounds them.
      expect(value("p1", "TP1.376")).toBe(cents(AMOUNT[year] - 7 * MONTHLY[year]));
      if (year === 2026) expect(value("p1", "TP1.376")).toBe("1753.31");
      if (year === 2025) expect(value("p1", "TP1.376")).toBe("1717.94");
      // A December birthday leaves nothing but the chart's rounding: 12 × $343.58 is 4 cents short of $4,123 in 2025.
      const december = inputOf("qc-impairment-amount-turned-18", year);
      december.people[0]!.birthDate = `${year - 18}-12-31`;
      expect(evaluate(december).value("p1", "TP1.376")).toBe(year === 2025 ? "0.04" : "0");
    });

    it(`is the full amount when no supplement was paid, or at 19 or older, and 0 without the disability tax credit (${year})`, () => {
      const none = inputOf("qc-impairment-amount-turned-18", year);
      none.answers.p1![SUPPLEMENT] = "no";
      expect(evaluate(none).value("p1", "TP1.376")).toBe(String(AMOUNT[year]));
      const older = inputOf("qc-impairment-amount-turned-18", year);
      older.people[0]!.birthDate = `${year - 19}-07-15`;
      delete older.answers.p1![SUPPLEMENT];
      const nineteen = evaluate(older);
      expect(nineteen.value("p1", "TP1.376")).toBe(String(AMOUNT[year]));
      expect(nineteen.asked("p1")).not.toContain(SUPPLEMENT);
      const without = inputOf("qc-impairment-amount-turned-18", year);
      without.answers.p1!.hasDisability = false;
      delete without.answers.p1![SUPPLEMENT];
      expect(evaluate(without).value("p1", "TP1.376")).toBe("0");
      expect(evaluate(without).asked("p1")).not.toContain(SUPPLEMENT);
    });

    it(`asks only a resident of Quebec who turned 18, and waits for the answer (${year})`, () => {
      const input = inputOf("qc-impairment-amount-turned-18", year);
      delete input.answers.p1![SUPPLEMENT];
      const { asked, missing, status } = evaluate(input);
      expect(asked("p1")).toContain(SUPPLEMENT);
      expect(missing("p1")).toContain(SUPPLEMENT);
      expect(status("p1", "TP1.376")).toBe("missing");
      const ontario = structuredClone(input);
      ontario.people[0]!.province = "ON";
      expect(evaluate(ontario).asked("p1")).not.toContain(SUPPLEMENT);
    });

    it(`keeps Schedule P's adapted work premium when the proration leaves nothing on line 376, for you or your spouse (${year})`, () => {
      // Column 2 tests the certified impairment, not line 376's amount (Taxation Act s. 1029.8.116.5.0.1, second paragraph,
      // c; Taxi Tax Analyst, SUG-14184). Born on December 15: 12 months of the supplement.
      const { value } = evaluate(inputOf("qc-adapted-work-premium-turned-18-in-december", year));
      expect(value("p1", "TP1.376")).toBe(year === 2025 ? "0.04" : "0");
      expect(value("p1", "QCP.adapted")).toBe("1");
      expect(value("p1", "QCP.87")).toBe(value("p1", "QCP.84_2"));
      // But the supplement is part of the Family Allowance, received for them for December, the month they turned 18: not
      // an eligible individual (Taxation Act 1029.8.116.1, paragraph a; qcCountedAsChildChoice, SUG-11606 and SUG-14394), so
      // no premium.
      if (year === 2026) expect(value("p1", "QCP.87")).toBe("1196.8");
      expect(value("p1", "QCP.eligible")).toBe("0");
      expect(value("p1", "TP1.456")).toBe("0");
      // The spouse with the impairment turned 18 in December, and the one who works claims the premium.
      const couple = inputOf("qc-couple-adapted-work-premium", year);
      const before = evaluate(couple).value("p1", "QCP.84_2");
      couple.people[1]!.birthDate = `${year - 18}-12-10`;
      couple.answers.p2![SUPPLEMENT] = "untilBirthday";
      // The Family Allowance received for the spouse for December counts them as a parent's child, so the one who works
      // claims it whatever their work incomes (SUG-11606). Until the spouse answers, neither line is worked out (SUG-14394).
      const unanswered = evaluate(couple);
      expect(unanswered.missing("p2")).toEqual(["qcCountedAsChildChoice"]);
      expect([unanswered.status("p1", "TP1.456"), unanswered.status("p2", "TP1.456")]).toEqual(["missing", "missing"]);
      couple.answers.p2!.qcCountedAsChildChoice = "yes";
      const turned18 = evaluate(couple);
      expect(turned18.value("p2", "TP1.376")).toBe(year === 2025 ? "0.04" : "0");
      expect(turned18.value("p1", "QCP.adapted")).toBe("1");
      expect(turned18.value("p1", "QCP.84_2")).toBe(before);
      if (year === 2026) expect(turned18.value("p1", "TP1.456")).toBe("497.62");
    });

    it(`refuses "some of those months": the months would be a number (${year})`, () => {
      const input = inputOf("qc-impairment-amount-turned-18", year);
      input.answers.p1![SUPPLEMENT] = "someMonths";
      const { notes, status } = evaluate(input);
      expect(notes("p1")).toContain(
        `The amount for a severe and prolonged impairment (line 376) in the year you turned 18, when the supplement for handicapped children was paid for you for only some of the months until your birthday, isn't worked out by this app yet: it is reduced by $${MONTHLY[year].toFixed(2)} for each month it was paid`,
      );
      expect(status("p1", "TP1.376")).toBe("missing");
      expect(status("p1", "TP1.478")).toBe("missing");
      expect(status("p1", "T1.48400")).toBe("complete");
    });
  }

  it("is one rule for both years: 2026 keeps 2025's line with its own figures", () => {
    const [previous, current] = YEARS.map((year) => rulesFor("ca", year)!);
    // The same formula, its reason naming each year's monthly amount.
    expect(current!.lines.get("TP1.376")!.text.replace("$350.67", "$343.58")).toBe(previous!.lines.get("TP1.376")!.text);
    expect(previous!.params.get("qcImpairmentMonthly")!.value.toString()).toBe("343.58");
    expect(current!.params.get("qcImpairmentMonthly")!.value.toString()).toBe("350.67");
  });
});
