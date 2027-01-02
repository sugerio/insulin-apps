import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Newfoundland and Labrador's, Nova Scotia's and New Brunswick's low-income tax reductions count a cohabiting spouse or
// partner who died in the year as the survivor's qualified relation, with their net income for the year (NL ITA
// 21.1(1)(a), (c); NS ITA 35(1)(a), (d), (4); NB ITA 49.1 and guide 5004-PC line 78). Rules 2026 shares with 2025.
// Taxi Tax Analyst's figures for SUG-11526, section H and cases C7 to C9; Chengjun Yuan's yes to q4 on SUG-11519; Taxi
// Lead's decisions on SUG-11567; and, for a late spouse in Nova Scotia who moved to or from Canada with property, Taxi Tax
// Analyst's figures for SUG-14780 §1 and case C2, with Taxi Lead's decisions on SUG-14891. The amounts are the golden cases' (test/golden/ca-2026/*-survivor-low-income-*.json),
// or worked out below from each year's parameters with the forms' rounding. Fictional people.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
type Province = "NL" | "NS" | "NB";

const GATE = "maritalStatusChangedFrom";
const COHABITING = "lateSpouseCohabiting";
const IN_NOVA_SCOTIA = "lateSpouseInNovaScotia";
const INCOME = "formerSpouseIncome";
const NEW = [GATE, COHABITING, IN_NOVA_SCOTIA, INCOME];
/** Asked, in Nova Scotia, once the late spouse counts and the family's reduction is more than $0 (SUG-14891). */
const MOVED = "spouseArrivalProperty";

const CASES: Record<Province, string> = {
  NL: "nl-survivor-low-income-reduction",
  NS: "ns-survivor-low-income-reduction",
  NB: "nb-survivor-low-income-reduction",
};
/** Each province's reduction, the line that works it out, and its adjusted family income. */
const LINES: Record<Province, { reduction: string; income: string }> = {
  NL: { reduction: "NL428.104", income: "NL428.93" },
  NS: { reduction: "NS428.84", income: "NS428.70" },
  NB: { reduction: "NB428.86", income: "NB428.75" },
};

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
  const rules = rulesFor("ca", input.year)!;
  const evaluation = new Evaluation(rules, input);
  const result = evaluation.result();
  const person = result.people.find((each) => each.personId === "p1")!;
  return {
    asked: person.questions,
    missing: person.missing.map((each) => each.question),
    refused: person.unhandled,
    value: (id: string) => evaluation.line("p1", id).value?.toString() ?? null,
    status: (id: string) => evaluation.line("p1", id).status,
    notes: (where: "finish" | "worksheet" = "finish") => notesOf(rules, evaluation, "p1", where).join("\n"),
    /** A printed row of the province's form, or null when it isn't printed (2025's forms: 2026 prints none yet). */
    row: (form: string, key: string) =>
      fillForms(rules, evaluation, "p1", personalFacts(input, "p1"))
        .find((each) => each.form.id === form)!
        .amounts.find((amount) => amount.key === key)?.value.toString() ?? null,
  };
}

const answering = (answers: Record<string, string | boolean>) => (input: EngineInput) => void Object.assign(input.answers.p1!, answers);
const without = (...questions: string[]) => (input: EngineInput) => {
  for (const question of questions) delete input.answers.p1![question];
};
/** The person's income as interest alone (a T5's box 13), so their net income is exactly `amount`. */
const interestOnly = (amount: string) => (input: EngineInput) => {
  input.slips = [{ id: "s1", person: "p1", type: "T5", issuer: "Harbour Credit Union", boxes: { "13": amount } }];
};
const living = (province: string) => (input: EngineInput) => void (input.people[0]!.province = province as Province);
const status = (maritalStatus: EngineInput["family"]["maritalStatus"]) => (input: EngineInput) => void (input.family.maritalStatus = maritalStatus);
const withChanges = (input: EngineInput, ...changes: ((input: EngineInput) => void)[]) => {
  for (const change of changes) change(input);
  return input;
};

/** A param's value in cents, or a rate in whole percent, as the year's rules hold it. */
function params(year: Year) {
  const rules = rulesFor("ca", year)!;
  const value = (id: string) => Number(String(rules.params.get(id)!.value));
  return { cents: (id: string) => Math.round(value(id) * 100), percent: (id: string) => Math.round(value(id) * 100) };
}

/**
 * The last net income, in cents, at which the province's reduction with a spouse or partner who died in the year, at an
 * income of $0, is still more than $0, worked out from the year's figures with the form's rounding (half a cent up):
 * R − round(D × rate) > 0 while D × rate < R − ½ cent, D being the income over the threshold.
 */
function lastCent(province: Province, year: Year, children = 0): number {
  const { cents, percent } = params(year);
  const [most, base, rate] =
    province === "NL"
      ? [Math.min(cents("nlLowIncomeReductionMax"), cents("nlLowIncomeBasic") + cents("nlLowIncomeFamily")), cents("nlLowIncomeBaseFamily"), percent("nlLowIncomeRate")]
      : province === "NS"
        ? [Math.min(cents("nsTaxReductionMax"), 2 * cents("nsTaxReductionEach")) + children * cents("nsTaxReductionChild"), cents("nsTaxReductionBase"), percent("nsTaxReductionRate")]
        : [Math.min(cents("nbLowIncomeReductionMax"), 2 * cents("nbLowIncomeReduction")), cents("nbLowIncomeBase"), percent("nbLowIncomeRate")];
  return base + Math.ceil((100 * most - 50) / rate) - 1;
}
const dollars = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
/** An amount in cents as the engine writes it: no trailing zeros. */
const plain = (cents: number) => String(cents / 100);

describe("the NL, NS and NB low-income tax reductions with a spouse or partner who died in the year", () => {
  describe("2026's golden cases, as the figures work them out", () => {
    it("C7: Newfoundland and Labrador's family amount, threshold and income end Robin's reduction", () => {
      const result = evaluate(inputOf(CASES.NL));
      expect(result.asked).toEqual(expect.arrayContaining([GATE, COHABITING, INCOME]));
      expect(result.asked).not.toContain(IN_NOVA_SCOTIA);
      expect(["NL428.93", "NL428.98", "NL428.100", "NL428.104", "NL428.105"].map(result.value)).toEqual(["51815", "1405", "40906", "0", "647.86"]);
    });

    it("C8: Nova Scotia adds the spouse's $300 and income, which end Morgan's reduction", () => {
      const result = evaluate(inputOf(CASES.NS));
      expect(result.asked).toEqual(expect.arrayContaining([GATE, COHABITING, IN_NOVA_SCOTIA, INCOME]));
      expect(["NS428.70", "NS428.74", "NS428.84", "NS428.85"].map(result.value)).toEqual(["37855", "600", "0", "431.75"]);
    });

    it("C9: New Brunswick's line 78 for the late spouse, on both incomes, gives Jo more than the single reduction", () => {
      const result = evaluate(inputOf(CASES.NB));
      expect(["NB428.75", "NB428.80", "NB428.86", "NB428.87"].map(result.value)).toEqual(["59635", "1636", "517.69", "1692.46"]);
    });

    it("a Nova Scotia survivor with a child keeps the child in line 75's count: line 73 isn't claimed with a qualified relation", () => {
      const result = evaluate(inputOf(`${CASES.NS}-with-child`));
      expect(["NS428.16", "NS428.74", "NS428.75", "NS428.84"].map(result.value)).toEqual(["11932", "600", "165", "77.25"]);
    });
  });

  for (const year of YEARS) {
    describe(`${year}`, () => {
      const { cents } = params(year);

      it("counts the late spouse with the year's family amounts and their income", () => {
        const nl = evaluate(inputOf(CASES.NL, year));
        expect(nl.value("NL428.93")).toBe("51815");
        expect(nl.value("NL428.98")).toBe(plain(Math.min(cents("nlLowIncomeReductionMax"), cents("nlLowIncomeBasic") + cents("nlLowIncomeFamily"))));
        expect(nl.value("NL428.100")).toBe(plain(cents("nlLowIncomeBaseFamily")));
        expect(nl.status("NL428.105")).toBe("complete");
        const nb = evaluate(inputOf(CASES.NB, year));
        expect(nb.value("NB428.75")).toBe("59635");
        expect(nb.value("NB428.80")).toBe(plain(Math.min(cents("nbLowIncomeReductionMax"), 2 * cents("nbLowIncomeReduction"))));
        const ns = evaluate(inputOf(`${CASES.NS}-with-child`, year));
        expect(ns.value("NS428.70")).toBe("28755");
        expect(ns.value("NS428.74")).toBe(plain(2 * cents("nsTaxReductionEach")));
        expect(ns.value("NS428.75")).toBe(plain(cents("nsTaxReductionChild")));
      });

      for (const province of ["NL", "NS", "NB"] as const) {
        const { reduction, income } = LINES[province];
        const last = lastCent(province, year);

        it(`${province}: asks at the last cent where the reduction could be more than $0, and not a cent above`, () => {
          const under = evaluate(withChanges(inputOf(CASES[province], year), interestOnly(dollars(last))));
          expect(under.value("T1.23600")).toBe(plain(last));
          expect(under.asked).toEqual(expect.arrayContaining([GATE, COHABITING, INCOME]));
          // With the late spouse's income at $0, the reduction is a cent or more there: in Nova Scotia, the late spouse's
          // move with property is asked then (answered No here).
          const atZero = evaluate(withChanges(inputOf(CASES[province], year), interestOnly(dollars(last)), answering({ [INCOME]: "0", ...(province === "NS" ? { [MOVED]: "no" } : {}) })));
          expect(Number(atZero.value(reduction))).toBeGreaterThan(0);
          if (province === "NS") expect(atZero.asked).toContain(MOVED);
          else expect(atZero.asked).not.toContain(MOVED);

          const over = evaluate(withChanges(inputOf(CASES[province], year), interestOnly(dollars(last + 1))));
          for (const question of [...NEW, MOVED]) expect(over.asked).not.toContain(question);
          // Above it, the reduction is $0 either way: the single one is what the return gives.
          expect(over.value(reduction)).toBe("0");
          expect(over.value(income)).toBe(plain(last + 1));
          expect(over.status(reduction)).toBe("complete");
        });

        it(`${province}: asks the gate first, the living together next, and the income only after a yes`, () => {
          const unanswered = evaluate(withChanges(inputOf(CASES[province], year), without(...NEW)));
          expect(unanswered.asked).toContain(GATE);
          expect(unanswered.asked).not.toContain(COHABITING);
          expect(unanswered.missing).toContain(GATE);
          expect(unanswered.status(reduction)).toBe("missing");

          // After a Yes, living together is waited for: unanswered is never taken as No, which gives the single reduction.
          const waiting = evaluate(withChanges(inputOf(CASES[province], year), without(...NEW), answering({ [GATE]: true })));
          expect(waiting.missing).toContain(COHABITING);
          for (const question of [IN_NOVA_SCOTIA, INCOME]) expect(waiting.asked).not.toContain(question);
          expect(waiting.status(reduction)).toBe("missing");

          const gateNo = evaluate(withChanges(inputOf(CASES[province], year), without(...NEW), answering({ [GATE]: false })));
          for (const question of [COHABITING, IN_NOVA_SCOTIA, INCOME]) expect(gateNo.asked).not.toContain(question);
          expect(gateNo.status(reduction)).toBe("complete");

          const apart = evaluate(withChanges(inputOf(CASES[province], year), without(...NEW), answering({ [GATE]: true, [COHABITING]: "no" })));
          for (const question of [IN_NOVA_SCOTIA, INCOME]) expect(apart.asked).not.toContain(question);
          // No: the single reduction, on the survivor's income alone.
          expect(apart.value(income)).toBe(apart.value("T1.23600"));
          expect(apart.status(reduction)).toBe("complete");
          expect(gateNo.value(reduction)).toBe(apart.value(reduction));
        });
      }

      it("NS: counts every child in the bound where the late spouse would be the qualified relation", () => {
        const last = lastCent("NS", year, 1);
        const under = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), interestOnly(dollars(last))));
        expect(under.asked).toEqual(expect.arrayContaining([GATE, COHABITING, IN_NOVA_SCOTIA, INCOME]));
        const over = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), interestOnly(dollars(last + 1))));
        for (const question of NEW) expect(over.asked).not.toContain(question);
        expect(over.value("NS428.84")).toBe("0");
      });

      it("NS: waits for the residence answer before asking the income, and for the income before asking about a move", () => {
        const unanswered = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), without(IN_NOVA_SCOTIA, INCOME, MOVED)));
        expect(unanswered.missing).toContain(IN_NOVA_SCOTIA);
        for (const question of [INCOME, MOVED]) expect(unanswered.asked).not.toContain(question);
        expect(unanswered.status("NS428.84")).toBe("missing");
        // Resident in Nova Scotia: the income is asked, and the move only once the income gives a reduction of more than $0.
        const noIncome = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), without(INCOME, MOVED)));
        expect(noIncome.missing).toContain(INCOME);
        expect(noIncome.asked).not.toContain(MOVED);
        expect(noIncome.status("NS428.84")).toBe("missing");
        const withIncome = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), without(MOVED)));
        expect(withIncome.missing).toEqual([MOVED]);
      });

      it("NS: asks whether the late spouse moved with property only where the family's reduction is more than $0, to the last cent, and a Yes refuses", () => {
        // Morgan with $20,000 of interest, whose reduction with a late spouse at $0 is more than $0: the late spouse's
        // income moved to the last cent at which the family's reduction is a cent or more, and to a cent above it.
        const last = lastCent("NS", year) - 2_000_000;
        const at = evaluate(withChanges(inputOf(CASES.NS, year), interestOnly("20000"), answering({ [INCOME]: dollars(last) })));
        expect(at.value("NS.familyReduction")).toBe("0.01");
        expect(at.asked).toContain(MOVED);
        expect(at.missing).toContain(MOVED);
        expect(at.status("NS428.84")).toBe("missing");
        const above = evaluate(withChanges(inputOf(CASES.NS, year), interestOnly("20000"), answering({ [INCOME]: dollars(last + 1) })));
        expect(above.value("NS.familyReduction")).toBe("0");
        expect(above.asked).toEqual(expect.arrayContaining([GATE, COHABITING, IN_NOVA_SCOTIA, INCOME]));
        expect(above.asked).not.toContain(MOVED);
        expect(above.status("NS428.84")).toBe("complete");
        // The survivor with a child: a Yes refuses the reduction, a No works it out ($77.25 in 2026).
        const yes = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), answering({ [MOVED]: "yes" })));
        expect(yes.status("NS428.84")).toBe("missing");
        expect(yes.refused.join("\n")).toContain("(Nova Scotia Income Tax Act, s. 35(2)), and the gain or loss on such property is worked out with its value on the day they moved");
        const no = evaluate(inputOf(`${CASES.NS}-with-child`, year));
        expect(no.value("NS428.84")).toBe(no.value("NS.familyReduction"));
        expect(Number(no.value("NS428.84"))).toBeGreaterThan(0);
        // Not asked where the late spouse doesn't count for Nova Scotia's reduction, nor with no Nova Scotia tax to reduce.
        const notResident = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), without(MOVED), answering({ [IN_NOVA_SCOTIA]: "no" })));
        expect(notResident.asked).not.toContain(MOVED);
        const noTax = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), without(MOVED), interestOnly("10000")));
        expect(noTax.value("NS428.64")).toBe("0");
        expect(Number(noTax.value("NS.familyReduction"))).toBeGreaterThan(0);
        expect(noTax.asked).not.toContain(MOVED);
        expect(noTax.status("NS428.84")).toBe("complete");
      });

      it("asks Nova Scotia's own yes/no only of a Nova Scotia resident, and a no gives the single Nova Scotia reduction", () => {
        for (const province of ["NL", "NB"] as const) {
          expect(evaluate(inputOf(CASES[province], year)).asked).not.toContain(IN_NOVA_SCOTIA);
        }
        const notResident = evaluate(withChanges(inputOf(`${CASES.NS}-with-child`, year), without(INCOME), answering({ [IN_NOVA_SCOTIA]: "no" })));
        expect(notResident.asked).toContain(COHABITING);
        expect(notResident.asked).not.toContain(INCOME);
        // lateSpouseCohabiting keeps its answer: the late spouse still counts, but not for Nova Scotia's reduction.
        expect([notResident.value("HH.lateSpouse"), notResident.value("NS.lateSpouse")]).toEqual(["1", "0"]);
        // The single reduction: line 73 for the child claimed on line 58160, who leaves line 75's count.
        expect(["NS428.70", "NS428.74", "NS428.75"].map(notResident.value)).toEqual([
          "27755",
          plain(2 * cents("nsTaxReductionEach")),
          "0",
        ]);
        expect(notResident.status("NS428.84")).toBe("complete");
      });

      if (year === 2025) {
        it("prints line 96, 78 or 72 for the late spouse, and not line 97, 79 or 73 for an eligible dependant", () => {
          // A survivor with a child claimed on line 58160 or 30400, whose reduction is more than $0 either way. The
          // reduction's cap hides a second amount in the lines' totals, so the printed rows show which one is claimed.
          const withChild = (input: EngineInput) => {
            if (input.family.dependants.length === 0) input.family.dependants.push({ id: "d1", name: "Avery Pike", birthDate: "2014-09-01" });
            Object.assign(input.answers.p1!, { eligibleDependantInYear: true, dependantNetIncome: "0", [INCOME]: "2000" });
          };
          const rows = { NL: ["NL428", "96", "97"], NB: ["NB428", "78", "79"], NS: ["NS428", "72", "73"] } as const;
          for (const province of ["NL", "NS", "NB"] as const) {
            const [form, spouse, dependant] = rows[province];
            const name = province === "NS" ? `${CASES.NS}-with-child` : CASES[province];
            const counted = evaluate(withChanges(inputOf(name, year), interestOnly("18000"), withChild));
            expect(Number(counted.value(LINES[province].reduction)), province).toBeGreaterThan(0);
            expect(counted.row(form, spouse), province).not.toBeNull();
            expect(counted.row(form, spouse), province).not.toBe("0");
            expect(counted.row(form, dependant) ?? "0", province).toBe("0");
            const apart = evaluate(withChanges(inputOf(name, year), interestOnly("18000"), withChild, answering({ [COHABITING]: "no" })));
            expect(Number(apart.value(LINES[province].reduction)), province).toBeGreaterThan(0);
            expect(apart.row(form, spouse) ?? "0", province).toBe("0");
            expect(apart.row(form, dependant), province).not.toBeNull();
            expect(apart.row(form, dependant), province).not.toBe("0");
          }
        });

        it("prints New Brunswick's lines 88 to 90 for a spouse on December 31 only: Finish names what the final return may claim", () => {
          // NB428's part introduction and 5004-PC give lines 88 to 90 to a spouse or common-law partner on December 31;
          // the final return's claim comes from NB ITA 49.1(4) (the tax check, SUG-14675 §4). Jo with $20,000 of interest
          // and a late spouse's $5,000: line 86 $1,511.60, line 67 $620.78, line 90 $890.82 (the check's hand values).
          const low = evaluate(withChanges(inputOf(CASES.NB, year), interestOnly("20000"), answering({ [INCOME]: "5000" })));
          expect([low.value("NB428.86"), low.value("NB428.67"), low.value("NB428.90")]).toEqual(["1511.6", "620.78", "890.82"]);
          for (const row of ["88", "89", "90"]) expect(low.row("NB428", row), row).toBeNull();
          expect(low.notes()).toContain("their final return may claim the part this return doesn't use: $890.82");
          // A spouse on December 31 still gets them: a couple whose reduction is more than the first one's tax.
          const couple = evaluate(withChanges(inputOf("nb-senior-couple", year), (input) => void (input.slips = input.slips.filter((slip) => slip.person === "p1"))));
          expect(Number(couple.value("NB428.90"))).toBeGreaterThan(0);
          expect(["88", "89", "90"].map((row) => couple.row("NB428", row))).toEqual([couple.value("NB428.86"), couple.value("NB428.67"), couple.value("NB428.90")]);
        });
      }

      it("asks for the late spouse's whole net income for the year, and gives separated its 90 days", () => {
        // The tax check, SUG-14675 §2 and §3: ITA 122.6 and the CRA's "separated" need 90 days apart, days before the year
        // included, so someone apart for less until the death answers Yes; the Acts take the late spouse's income for the
        // year, including before a marriage that began in it (Folio S1-F4-C2 ¶2.17).
        const rules = rulesFor("ca", year)!;
        const text = (id: string, field: "ask" | "help") => rules.questions.get(id)![field]!.replace(/\s+/g, " ").replaceAll(String(year), "{year}");
        expect(text(GATE, "help")).toContain("Separated means living apart because your relationship broke down for at least 90 days in a row, days before {year} included");
        expect(text(GATE, "help")).toContain("Living apart for less than 90 days, until you got back together or until your spouse or partner died, doesn't make you separated here.");
        expect(text(GATE, "help")).not.toContain("No if you were living apart because your relationship broke down all of {year}");
        expect(text(INCOME, "ask")).toBe("Their net income for {year} (if you were living apart at the end of {year} because your relationship broke down, only for the time you were together)");
        expect(text(INCOME, "help")).toContain("all their net income for {year}, line 23600 of their final return, including any from before your marriage or partnership began in {year}");
        expect(text(INCOME, "help")).not.toContain("only before the separation");
      });

      it("asks nothing outside Newfoundland and Labrador, Nova Scotia and New Brunswick, or of someone not widowed", () => {
        for (const province of ["PE", "ON", "QC", "MB", "YT"]) {
          const result = evaluate(withChanges(inputOf(CASES.NL, year), without(...NEW), living(province)));
          for (const question of [...NEW, MOVED]) expect(result.asked, province).not.toContain(question);
        }
        for (const maritalStatus of ["single", "divorced", "separated"] as const) {
          for (const province of ["NL", "NS", "NB"] as const) {
            const result = evaluate(withChanges(inputOf(CASES[province], year), without(...NEW), status(maritalStatus)));
            for (const question of [...NEW, MOVED]) expect(result.asked, `${maritalStatus} ${province}`).not.toContain(question);
          }
        }
      });

      it("says on Finish and the worksheet that the reduction is claimed here, and what the final return may still use", () => {
        // Jo's reduction, $517.69, covers none of Jo's New Brunswick tax: none is left for the final return.
        const nb = evaluate(inputOf(CASES.NB, year));
        expect(nb.notes()).toContain("Your New Brunswick low-income tax reduction counts your spouse or partner who died in");
        expect(nb.notes("worksheet")).toContain("(Form NB428, line 86): it can't also be claimed on their final return");
        expect(nb.notes()).not.toContain("final return may claim");
        // With less tax than the reduction, the rest is the final return's (NL ITA 21.1(4)); in New Brunswick only if they were
        // resident there on the day they died (NB ITA 49.1(4): the qualified relation is also an eligible individual).
        const low = evaluate(withChanges(inputOf(CASES.NB, year), interestOnly("20000"), answering({ [INCOME]: "5000" })));
        const left = Number(low.value("NB428.86")) - Number(low.value("NB428.67"));
        expect(left).toBeGreaterThan(0);
        expect(low.value("NB428.90")).toBe(String(Math.round(left * 100) / 100));
        // Explain says the same of line 90.
        expect(rulesFor("ca", year)!.lines.get("NB428.90")!.source).toContain("what their final return may claim if they were resident in New Brunswick on the day they died");
        expect(low.notes()).toMatch(/If they were resident in New Brunswick on the day they died, their final return may claim the part this return doesn't use: \$[\d,.]+, line 86 less the New Brunswick tax it reduced/);
        const nl = evaluate(withChanges(inputOf(CASES.NL, year), interestOnly("20000"), answering({ [INCOME]: "5000" })));
        expect(Number(nl.value("NL428.108"))).toBeGreaterThan(0);
        expect(nl.notes()).toContain("(Form NL428, line 104): it can't also be claimed on their final return");
        expect(nl.notes()).toContain("line 104 less the Newfoundland and Labrador tax it reduced");
        const ns = evaluate(inputOf(`${CASES.NS}-with-child`, year));
        expect(ns.notes()).toContain("Your Nova Scotia low-income tax reduction counts your spouse or partner who died in");
        // Robin's and Morgan's reductions are $0: nothing is claimed, and nothing is said.
        for (const name of [CASES.NL, CASES.NS]) expect(evaluate(inputOf(name, year)).notes()).not.toContain("low-income tax reduction counts your spouse");
      });
    });
  }
});
