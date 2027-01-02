import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The low-income tax reductions of Newfoundland and Labrador, Nova Scotia, New Brunswick and Prince Edward Island for
// someone who moved to or from Canada in the year (SUG-11940). Nova Scotia and Prince Edward Island count each spouse's
// income as if resident in Canada all year, their net world income (NS ITA 35(2), PEI ITA 32(6)); New Brunswick and
// Newfoundland and Labrador keep line 23600. Each is only for someone resident in the province on December 31 (NL ITA
// 21.1(1)(b); NS ITA 35(1)(b); NB ITA 49.1(1); PEI ITA 32(1)(b)), and what is left of it goes to a spouse only as each Act
// says (NB 49.1(4) and PEI 32(4): only an eligible one; NL 21.1(4): any). Rules 2026 shares with 2025. Taxi Tax Analyst's
// figures for SUG-11565 (revision 1a7de838), sections 2, 3, 5 and 7, with Taxi Lead's decisions on SUG-11940. The
// amounts are the golden cases' (test/golden/ca-2026/*-low-income-reduction.json), or worked out below from each year's
// parameters with the forms' rounding. Fictional people.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];
type Province = "NL" | "NS" | "NB" | "PE";

const DEC31 = "residentDec31";
const ARRIVAL = "soldArrivalProperty";

const CASES = {
  nsNewcomer: "ns-newcomer-low-income-reduction",
  nsCouple: "ns-newcomer-couple-low-income-reduction",
  nsEmigrant: "ns-emigrant-low-income-reduction",
  nsFullYear: "ns-full-year-low-income-reduction",
  peNewcomer: "pe-newcomer-low-income-reduction",
  peEmigrant: "pe-emigrant-low-income-reduction",
  nlEmigrant: "nl-emigrant-low-income-reduction",
  nbEmigrant: "nb-emigrant-low-income-reduction",
  nbNewcomer: "nb-newcomer-low-income-reduction",
  nsSurvivor: "ns-survivor-low-income-reduction",
} as const;

/** Each province's reduction, the line that works it out before the December 31 test, and the unused part lines. */
const LINES: Record<Province, { reduction: string; family: string; fromSpouse: string; unused: string; income: string }> = {
  NL: { reduction: "NL428.104", family: "NL.familyReduction", fromSpouse: "NL428.86", unused: "NL428.108", income: "NL428.93" },
  NS: { reduction: "NS428.84", family: "NS.familyReduction", fromSpouse: "", unused: "", income: "NS428.70" },
  NB: { reduction: "NB428.86", family: "NB.familyReduction", fromSpouse: "NB428.68", unused: "NB428.90", income: "NB428.75" },
  PE: { reduction: "PE428.87", family: "PE.familyReduction", fromSpouse: "PE428.66", unused: "PE428.101", income: "PE428.73" },
};
const EMIGRANT: Record<Province, string> = { NL: CASES.nlEmigrant, NS: CASES.nsEmigrant, NB: CASES.nbEmigrant, PE: CASES.peEmigrant };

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
  const of = (personId: string) => result.people.find((each) => each.personId === personId)!;
  return {
    asked: (personId = "p1") => of(personId).questions,
    missing: (personId = "p1") => of(personId).missing.map((each) => each.question),
    refused: (personId = "p1") => of(personId).unhandled,
    value: (id: string, personId = "p1") => evaluation.line(personId, id).value?.toString() ?? null,
    status: (id: string, personId = "p1") => evaluation.line(personId, id).status,
    notes: (where: "finish" | "worksheet" = "finish", personId = "p1") => notesOf(rules, evaluation, personId, where).join("\n"),
  };
}

type Change = (input: EngineInput) => void;
const answering = (answers: Record<string, string | boolean>, personId = "p1"): Change => (input) => void Object.assign(input.answers[personId]!, answers);
const without = (question: string, personId = "p1"): Change => (input) => void delete input.answers[personId]![question];
const withChanges = (input: EngineInput, ...changes: Change[]) => {
  for (const change of changes) change(input);
  return input;
};
/** A sale of real estate at what it cost, so no gain changes line 23600. */
const soldRealEstate = (personId = "p1"): Change =>
  answering({ soldProperty: true, propertyUse: "personal_use", propertyProceeds: "50000", propertyCost: "50000", propertyOutlays: "0" }, personId);
/** A T5008 for shares sold at what they cost. */
const soldShares = (personId = "p1"): Change => (input) => {
  input.answers[personId]!.hasSoldInvestments = true;
  input.slips.push({ id: `${personId}-t5008`, person: personId, type: "T5008", issuer: "Harbour Securities Inc.", boxes: { "20": "4000.00", "21": "4000.00" } });
};
/** The person's T4 wages, with the deductions at source worked out as the figures do (CPP 5.95% over $3,500, EI 1.63%). */
const wages = (amount: number, personId = "p1"): Change => (input) => {
  const slip = input.slips.find((each) => each.person === personId && each.type === "T4");
  const boxes = {
    "14": amount.toFixed(2),
    "16": (Math.round(Math.max(0, amount - 3500) * 5.95) / 100).toFixed(2),
    "18": (Math.round(amount * 1.63) / 100).toFixed(2),
    "22": "0.00",
    "24": amount.toFixed(2),
    "26": amount.toFixed(2),
  };
  if (slip) slip.boxes = boxes;
  else input.slips.push({ id: `${personId}-t4`, person: personId, type: "T4", issuer: "Tidewater Supply Co.", boxes });
};

/**
 * A couple in the province: the emigrant case's person as p2, who left Canada on April 30 (120 days), and p1 a
 * resident all year with $8,000 of wages, so p1 has less of the province's tax than p2. Both returns prepared.
 */
function couple(province: Province, year: Year, ...changes: Change[]): EngineInput {
  const input = inputOf(EMIGRANT[province], year);
  const emigrant = input.people[0]!;
  input.people = [
    { id: "p1", name: "Morgan Ellery", role: "self", birthDate: `${year - 40}-03-11`, province, residentAllYear: true },
    { ...emigrant, id: "p2", role: "spouse" },
  ];
  input.family.maritalStatus = "married";
  const answers = input.answers.p1!;
  const { daysResident, nonResidentIncome, nonResidentCanadianIncome, departureProperty, residentDec31, ...fullYear } = answers;
  void [daysResident, nonResidentIncome, nonResidentCanadianIncome, departureProperty, residentDec31];
  input.answers = { p1: { ...fullYear }, p2: { ...answers, spouseIncomeWhileResident: "2600" } };
  input.slips = input.slips.map((slip) => ({ ...slip, id: `p2-${slip.id}`, person: "p2" }));
  wages(8000)(input);
  return withChanges(input, ...changes);
}

/** A param's value in cents, or a rate in hundredths of a percent, as the year's rules hold it. */
function params(year: Year) {
  const rules = rulesFor("ca", year)!;
  const value = (id: string) => Number(String(rules.params.get(id)!.value));
  return { cents: (id: string) => Math.round(value(id) * 100), rate: (id: string) => Math.round(value(id) * 10_000) };
}
/** The reduction `most − rate × (income − base)`, in cents, with the forms' rounding (half a cent up), never below 0. */
const reduction = (most: number, income: number, base: number, rate: number) => Math.max(0, most - Math.floor((Math.max(0, income - base) * rate + 5_000) / 10_000));
/** An amount in cents as the engine writes it: no trailing zeros. */
const plain = (cents: number) => String(cents / 100);

describe("the Atlantic low-income tax reductions of people who moved to or from Canada", () => {
  describe("2026's golden cases, as the figures work them out", () => {
    it("C1: a Nova Scotia newcomer's reduction counts the income from abroad before arriving (35(2))", () => {
      const result = evaluate(inputOf(CASES.nsNewcomer));
      expect(result.asked()).toContain(DEC31);
      expect(["RES.worldIncome", "NS428.70", "NS.familyReduction", "NS.eligible", "NS428.84", "NS428.99"].map((id) => result.value(id))).toEqual(["18895", "18895", "105.25", "1", "105.25", "699.81"]);
    });

    it("C2: a Nova Scotia couple's adjusted income counts both spouses' world income, on both returns", () => {
      const result = evaluate(inputOf(CASES.nsCouple));
      expect(result.value("HH.spouseWorldIncome")).toBe("3000");
      expect(result.value("NS428.70")).toBe("21895");
      expect(result.value("NS428.70", "p2")).toBe("21895");
      expect([result.value("NS428.84"), result.value("NS428.84", "p2")]).toEqual(["255.25", "0"]);
    });

    it("C3, C6 to C8: someone who left Canada gets no reduction, asked and answered No", () => {
      for (const province of ["NS", "PE", "NL", "NB"] as const) {
        const result = evaluate(inputOf(EMIGRANT[province]));
        expect(result.asked(), province).toContain(DEC31);
        expect(Number(result.value(LINES[province].family)), province).toBeGreaterThan(0);
        expect(result.value(`${province}.eligible`), province).toBe("0");
        expect(result.value(LINES[province].reduction), province).toBe("0");
        expect(result.status(LINES[province].reduction), province).toBe("complete");
      }
    });

    it("C9: New Brunswick keeps line 23600, the reading NB428 and 5004-PC give (Taxi Lead's decision 2)", () => {
      const result = evaluate(inputOf(CASES.nbNewcomer));
      expect(result.value("RES.worldIncome")).toBe("33895");
      expect(["NB428.75", "NB428.86", "NB428.87"].map((id) => result.value(id))).toEqual(["13895", "818", "0"]);
    });
  });

  for (const year of YEARS) {
    describe(`${year}`, () => {
      const { cents, rate } = params(year);

      it("asks about December 31 only of a part-year resident whose family's reduction would be more than $0", () => {
        // A resident all year: never asked, and eligible.
        const fullYear = evaluate(inputOf(CASES.nsFullYear, year));
        expect(fullYear.asked()).not.toContain(DEC31);
        expect(fullYear.value("NS.eligible")).toBe("1");
        // Unanswered, the newcomer's and the emigrant's reduction wait for it: never taken as Yes or No.
        for (const name of [CASES.nsNewcomer, CASES.nsEmigrant]) {
          const unanswered = evaluate(withChanges(inputOf(name, year), without(DEC31)));
          expect(unanswered.asked(), name).toContain(DEC31);
          expect(unanswered.missing(), name).toContain(DEC31);
          expect(unanswered.status("NS428.84"), name).toBe("missing");
        }
        // With $40,000 of wages, the reduction is $0 whatever the answer: not asked, and the return is complete.
        const high = evaluate(withChanges(inputOf(CASES.nsNewcomer, year), without(DEC31), wages(40000)));
        expect(high.value("NS.familyReduction")).toBe("0");
        expect(high.asked()).not.toContain(DEC31);
        expect(high.status("NS428.84")).toBe("complete");
        expect(high.value("NS428.84")).toBe("0");
        // The same in each province.
        for (const province of ["NL", "NB", "PE"] as const) {
          const over = evaluate(withChanges(inputOf(EMIGRANT[province], year), without(DEC31), wages(60000)));
          expect(over.value(LINES[province].family), province).toBe("0");
          expect(over.asked(), province).not.toContain(DEC31);
          expect(over.status(LINES[province].reduction), province).toBe("complete");
        }
      });

      it("gives the reduction to someone who left and came back, at world income in Nova Scotia and Prince Edward Island", () => {
        // Ellis left on April 30 and came back before the year ended: resident on December 31, with $4,000 abroad.
        const ns = evaluate(withChanges(inputOf(CASES.nsEmigrant, year), answering({ [DEC31]: true })));
        expect(ns.value("NS428.70")).toBe("15915");
        expect(ns.value("NS428.84")).toBe(plain(reduction(cents("nsTaxReductionEach"), 1_591_500, cents("nsTaxReductionBase"), rate("nsTaxReductionRate"))));
        // Priya, with $14,000 abroad while away.
        const pe = evaluate(withChanges(inputOf(CASES.peEmigrant, year), answering({ [DEC31]: true, nonResidentIncome: "14000" })));
        expect(pe.value("PE428.73")).toBe("26014");
        expect(pe.value("PE428.87")).toBe(plain(reduction(cents("peTaxReductionBasic"), 2_601_400, cents("peTaxReductionBase"), rate("peTaxReductionRate"))));
        // Newfoundland and Labrador and New Brunswick: line 23600.
        const nl = evaluate(withChanges(inputOf(CASES.nlEmigrant, year), answering({ [DEC31]: true })));
        expect(nl.value("NL428.93")).toBe("12014");
        expect(nl.value("NL428.104")).toBe(nl.value("NL.familyReduction"));
        expect(Number(nl.value("NL428.104"))).toBeGreaterThan(0);
        const nb = evaluate(withChanges(inputOf(CASES.nbEmigrant, year), answering({ [DEC31]: true })));
        expect(nb.value("NB428.75")).toBe("12014");
        expect(nb.value("NB428.86")).toBe(plain(Math.min(cents("nbLowIncomeReduction"), reduction(cents("nbLowIncomeReduction"), 1_201_400, cents("nbLowIncomeBase"), rate("nbLowIncomeRate")))));
      });

      for (const province of ["NB", "PE"] as const) {
        const { reduction: line, family, fromSpouse, unused } = LINES[province];
        it(`${province}: the eligible spouse claims it, and the emigrant with more tax gets neither it nor what is left of it`, () => {
          const result = evaluate(couple(province, year));
          expect(Number(result.value(`${province}428.${province === "NB" ? "67" : "63"}`, "p2"))).toBeGreaterThan(Number(result.value(`${province}428.${province === "NB" ? "67" : "63"}`)));
          expect(result.asked("p2")).toContain(DEC31);
          expect([result.value(`${province}.eligible`), result.value(`${province}.eligible`, "p2")]).toEqual(["1", "0"]);
          expect([result.value(`${province}.claimsReduction`), result.value(`${province}.claimsReduction`, "p2")]).toEqual(["1", "0"]);
          expect(Number(result.value(line))).toBeGreaterThan(0);
          expect(result.value(line)).toBe(result.value(family));
          // p1 has no tax to reduce, so all of it is left over; the emigrant can't take it (NB 49.1(4), PEI 32(4)).
          expect(result.value(unused)).toBe(result.value(line));
          expect(result.value(line, "p2")).toBe("0");
          expect(result.value(fromSpouse, "p2")).toBe("0");
          expect(result.status(fromSpouse, "p2")).toBe("complete");
        });
      }

      it("NL: the eligible spouse claims it, and the emigrant spouse may take what is left of it (21.1(4))", () => {
        const result = evaluate(couple("NL", year));
        expect([result.value("NL.eligible"), result.value("NL.eligible", "p2")]).toEqual(["1", "0"]);
        expect([result.value("NL.claimsReduction"), result.value("NL.claimsReduction", "p2")]).toEqual(["1", "0"]);
        expect(result.value("NL428.104", "p2")).toBe("0");
        expect(Number(result.value("NL428.108"))).toBeGreaterThan(0);
        expect(result.value("NL428.86", "p2")).toBe(result.value("NL428.108"));
      });

      it("asks the spouse with less tax about December 31 only where their answer changes who claims it or what is left of it", () => {
        // C2's couple: Sami, resident on December 31, has more of the province's tax than Lina, whose answer is left out.
        const c2In = (province: Province, ...changes: Change[]) => {
          const input = withChanges(inputOf(CASES.nsCouple, year), without(DEC31, "p2"), ...changes);
          for (const person of input.people) person.province = province;
          return evaluate(input);
        };
        // Nova Scotia's can't move to Lina, and Newfoundland and Labrador's unused part goes to her whatever her answer.
        for (const province of ["NS", "NL"] as const) {
          const { reduction: line, family, fromSpouse, unused } = LINES[province];
          const result = c2In(province);
          expect(result.asked("p2"), province).not.toContain(DEC31);
          expect([result.value(`${province}.claimsReduction`), result.value(`${province}.claimsReduction`, "p2")], province).toEqual(["1", "0"]);
          expect(Number(result.value(line)), province).toBeGreaterThan(0);
          expect(result.value(line), province).toBe(result.value(family));
          expect(result.status(line, "p2"), province).toBe("complete");
          if (fromSpouse) expect(result.value(fromSpouse, "p2"), province).toBe(result.value(unused));
        }
        // New Brunswick and Prince Edward Island: what Sami's tax leaves of it goes to Lina only if she is eligible, so she is
        // asked while some is left, and not once his tax takes all of it.
        for (const [province, more] of [["NB", 35000], ["PE", 20000]] as const) {
          const { reduction: line, unused, fromSpouse } = LINES[province];
          const left = c2In(province);
          expect(Number(left.value(unused)), province).toBeGreaterThan(0);
          expect(left.asked("p2"), province).toContain(DEC31);
          const none = c2In(province, wages(more));
          expect(Number(none.value(line)), province).toBeGreaterThan(0);
          expect(none.value(unused), province).toBe("0");
          expect(none.asked("p2"), province).not.toContain(DEC31);
          expect(none.status(fromSpouse, "p2"), province).toBe("complete");
          expect(none.value(fromSpouse, "p2"), province).toBe("0");
        }
      });

      it("a couple who both left Canada: no reduction on either return, and nothing left over", () => {
        for (const province of ["NL", "NS", "NB", "PE"] as const) {
          const input = couple(province, year);
          input.people[0]!.residentAllYear = false;
          Object.assign(input.answers.p1!, { daysResident: "120", nonResidentIncome: "2000", nonResidentCanadianIncome: "0", departureProperty: false, [DEC31]: false, spouseSameDays: true });
          input.answers.p2!.spouseSameDays = true;
          const result = evaluate(input);
          const { reduction: line, family, fromSpouse } = LINES[province];
          expect(Number(result.value(family)), province).toBeGreaterThan(0);
          for (const person of ["p1", "p2"]) {
            expect(result.value(`${province}.claimsReduction`, person), `${province} ${person}`).toBe("0");
            expect(result.value(line, person), `${province} ${person}`).toBe("0");
            if (fromSpouse) expect(result.value(fromSpouse, person), `${province} ${person}`).toBe("0");
          }
        }
      });

      it("refuses Nova Scotia's and Prince Edward Island's reduction after a sale of property owned on arriving, and asks only where it counts", () => {
        // Real estate or shares, asked; unanswered, the reduction waits.
        for (const sale of [soldRealEstate(), soldShares()]) {
          const unanswered = evaluate(withChanges(inputOf(CASES.nsNewcomer, year), sale));
          expect(unanswered.asked()).toContain(ARRIVAL);
          expect(unanswered.missing()).toContain(ARRIVAL);
          expect(unanswered.status("NS428.84")).toBe("missing");
        }
        const owned = evaluate(withChanges(inputOf(CASES.nsNewcomer, year), soldRealEstate(), answering({ [ARRIVAL]: "yes" })));
        expect(owned.status("NS428.84")).toBe("missing");
        expect(owned.refused().join("\n")).toContain("Nova Scotia's low-income tax reduction for someone who sold in " + year + " property they owned when they came (or came back) to live in Canada that year isn't handled by this app yet");
        // Only property bought after arriving: worked out.
        const bought = evaluate(withChanges(inputOf(CASES.nsNewcomer, year), soldRealEstate(), answering({ [ARRIVAL]: "no" })));
        expect(bought.status("NS428.84")).toBe("complete");
        expect(bought.value("NS428.84")).toBe(evaluate(inputOf(CASES.nsNewcomer, year)).value("NS428.84"));
        // Prince Edward Island, the same (32(6)).
        const pe = evaluate(withChanges(inputOf(CASES.peNewcomer, year), soldShares(), answering({ [ARRIVAL]: "yes" })));
        expect(pe.status("PE428.87")).toBe("missing");
        expect(pe.refused().join("\n")).toContain("Prince Edward Island Income Tax Act, s. 32(6)");
        // Not asked: no sale; a resident all year; a reduction of $0 either way; Newfoundland and Labrador or New Brunswick.
        expect(evaluate(inputOf(CASES.nsNewcomer, year)).asked()).not.toContain(ARRIVAL);
        expect(evaluate(withChanges(inputOf(CASES.nsFullYear, year), soldRealEstate())).asked()).not.toContain(ARRIVAL);
        const high = evaluate(withChanges(inputOf(CASES.nsNewcomer, year), soldRealEstate(), wages(40000)));
        expect(high.asked()).not.toContain(ARRIVAL);
        expect(high.status("NS428.84")).toBe("complete");
        for (const name of [CASES.nbNewcomer, CASES.nlEmigrant]) expect(evaluate(withChanges(inputOf(name, year), soldRealEstate(), answering({ [DEC31]: true }))).asked(), name).not.toContain(ARRIVAL);
      });

      it("refuses it too when the spouse who doesn't claim it sold such property: their income counts for the family", () => {
        const result = evaluate(withChanges(inputOf(CASES.nsCouple, year), soldRealEstate("p2"), answering({ [ARRIVAL]: "yes" }, "p2")));
        expect(result.asked("p2")).toContain(ARRIVAL);
        expect(result.status("NS428.84")).toBe("missing");
        expect(result.refused().join("\n")).toContain("as if you had lived in Canada all year (Nova Scotia Income Tax Act, s. 35(2))");
        const bought = evaluate(withChanges(inputOf(CASES.nsCouple, year), soldRealEstate("p2"), answering({ [ARRIVAL]: "no" }, "p2")));
        expect(bought.status("NS428.84")).toBe("complete");
      });

      it("counts a Nova Scotia survivor's late spouse who came to Canada in the year with the world income the help asks for", () => {
        const input = withChanges(inputOf(CASES.nsSurvivor, year), answering({ formerSpouseIncome: "9000" }));
        const result = evaluate(input);
        expect(Number(result.value("NS428.70"))).toBe(Number(result.value("RES.worldIncome")) + 9000);
        const help = rulesFor("ca", year)!.questions.get("formerSpouseIncome")!.help!.replace(/\s+/g, " ");
        expect(help).toContain(`In Nova Scotia, if they didn't live in Canada all of ${year}: their net world income for ${year}, as if they had lived in Canada all year, including their income from outside Canada (Nova Scotia Income Tax Act, s. 35(2)).`);
      });

      it("asks a Nova Scotia widow or widower about a late spouse only where the reduction could be more than $0 on their world income", () => {
        // Noor, widowed, with $40,000 abroad before arriving: even with a late spouse earning $0, the $600 is clawed back.
        const widowed = (abroad: string) => {
          const input = withChanges(inputOf(CASES.nsNewcomer, year), answering({ nonResidentIncome: abroad }));
          input.family.maritalStatus = "widowed";
          return evaluate(input);
        };
        expect(widowed("40000").value("NS.lateSpousePossible")).toBe("0");
        expect(widowed("40000").asked()).not.toContain("maritalStatusChangedFrom");
        // With $5,000 abroad, it could be: asked.
        expect(widowed("5000").value("NS.lateSpousePossible")).toBe("1");
        expect(widowed("5000").asked()).toContain("maritalStatusChangedFrom");
      });

      it("counts the net world income a spouse whose return isn't prepared here is asked for, and the person's own December 31", () => {
        const input = withChanges(inputOf(CASES.nsNewcomer, year), answering({ spouseNetIncome: "2000", spouseIncomeWhileResident: "500" }));
        input.family.maritalStatus = "married";
        const result = evaluate(input);
        expect(result.value("NS428.70")).toBe("20895");
        expect(result.value("NS.claimsReduction")).toBe("1");
        expect(result.value("NS428.84")).toBe(plain(reduction(2 * cents("nsTaxReductionEach"), 2_089_500, cents("nsTaxReductionBase"), rate("nsTaxReductionRate"))));
        const left = evaluate(withChanges(structuredClone(input), answering({ [DEC31]: false })));
        expect(left.value("NS428.84")).toBe("0");
      });

      it("spouses in two provinces: each province's test is its own resident's", () => {
        // p2 left New Brunswick and Canada; p1, Nova Scotia's newcomer, claims Nova Scotia's reduction on both incomes.
        const input = couple("NB", year);
        input.people[0] = { ...input.people[0]!, province: "NS", residentAllYear: false };
        Object.assign(input.answers.p1!, { daysResident: "122", nonResidentIncome: "1000", nonResidentCanadianIncome: "0", departureProperty: false, [DEC31]: true, spouseSameDays: false, spouseIncomeWhileResident: "0" });
        input.answers.p2!.spouseSameDays = false;
        const result = evaluate(input);
        expect(result.value("NS.claimsReduction")).toBe("1");
        expect(result.asked()).toContain(DEC31);
        expect(result.value("NS.eligible")).toBe("1");
        expect(result.value("NS428.70")).toBe(String(Number(result.value("RES.worldIncome")) + Number(result.value("RES.worldIncome", "p2"))));
        expect(Number(result.value("NS428.84"))).toBeGreaterThan(0);
        expect(result.value("NB.eligible", "p2")).toBe("0");
        expect(result.value("NB428.86", "p2")).toBe("0");
        expect(result.value("NB428.68", "p2")).toBe("0");
      });

      it("says on Finish and the worksheet that line 65 or 68 holds the net world income", () => {
        const ns = evaluate(inputOf(CASES.nsNewcomer, year));
        expect(ns.notes("worksheet")).toContain("Your Nova Scotia low-income tax reduction counts each net income on Form NS428, line 65 (and so lines 70 and 79), as if you had lived in Canada all of");
        expect(ns.notes()).toContain("Yours is $18,895");
        const couple = evaluate(inputOf(CASES.nsCouple, year));
        expect(couple.notes()).toContain("Your spouse's or partner's is $3,000");
        expect(couple.notes("finish", "p2")).not.toContain("Form NS428, line 65");
        const pe = evaluate(inputOf(CASES.peNewcomer, year));
        expect(pe.notes("worksheet")).toContain("Form PE428, line 68 (and so lines 73 and 82)");
        expect(pe.notes()).toContain("Yours is $26,390");
        for (const name of [CASES.nsFullYear, CASES.nbNewcomer, CASES.nsEmigrant]) expect(evaluate(inputOf(name, year)).notes(), name).not.toContain("net world income, not line 23600");
      });

      it("asks the questions in their words", () => {
        const rules = rulesFor("ca", year)!;
        const text = (id: string, field: "ask" | "help") => rules.questions.get(id)![field]!.replace(/\s+/g, " ").replaceAll(String(year), "{year}");
        expect(rules.questions.get(DEC31)).toMatchObject({ type: "boolean", module: "about" });
        expect(rules.questions.get(DEC31)!.default).toBeUndefined();
        expect(text(DEC31, "ask")).toBe("You were a resident of Canada on December 31, {year}");
        expect(text(DEC31, "help")).toContain("No if you left Canada in {year} and didn't come back to live here before the year ended.");
        expect(rules.questions.get(ARRIVAL)).toMatchObject({ type: "choice", module: "income", options: ["yes", "no"] });
        expect(rules.questions.get(ARRIVAL)!.default).toBeUndefined();
        expect(text(ARRIVAL, "ask")).toBe("Did you own any of the property you sold in {year} when you came (or came back) to live in Canada in {year}?");
        expect(text("nonResidentIncome", "help")).toContain("Your net income while you weren't a resident, from anywhere, in Canadian dollars: the income less the deductions it would have had in Canada.");
        expect(text("nonResidentCanadianIncome", "help")).toContain("The part of it reported on this return (line 23600)");
      });
    });
  }
});
