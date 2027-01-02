import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// The Form 479 credits whose Acts need residence in the province on December 31 (SUG-12192): Nova Scotia's volunteer
// firefighters and ground search and rescue credit (NS ITA 38A(3)(a), (3A)(a)) and children's sports and arts credit
// (38C(2)(a)), Newfoundland and Labrador's physical activity credit (NL ITA 17.5(2)(a)), and British Columbia's sales tax
// and renter's credits (BC ITA 8(1), 8.3(1)), which also count a part-year resident's income, and their spouse's, as if
// resident in Canada all year (BC ITA 8(1.2), 8.3(3)). Rules 2026 shares with 2025. Taxi Tax Analyst's figures for
// SUG-11939 (revision f5a6813d), verdicts 3a to 3d, §3, cases E1 to E3, and the hand-over's changes 4 and 5, with Taxi
// Lead's decisions on SUG-12192. The amounts are the golden cases' (test/golden/ca-2026/), or worked out below from each
// year's parameters with the forms' rounding. Fictional people.

const YEARS = [2025, 2026] as const;
type Year = (typeof YEARS)[number];

const DEC31 = "residentDec31";
const ARRIVAL = "soldArrivalProperty";

const CASES = {
  nsVolunteer: "ns-emigrant-volunteer-firefighter",
  bcEmigrant: "bc-emigrant-sales-tax-credit",
  bcNewcomer: "bc-newcomer-sales-tax-credit-world-income",
  nsFamily: "ns-young-family",
  nsCouple: "ns-couple-activity-fees-shared-cap",
  nlFamily: "nl-young-family",
  bcEmigrantHigh: "emigrant-bc",
} as const;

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
/** Someone who moved to or from Canada in the year: their days here, their income abroad, and their December 31. */
const moved = (personId: string, days: string, abroad: string, dec31?: boolean): Change => (input) => {
  input.people.find((each) => each.id === personId)!.residentAllYear = false;
  Object.assign(input.answers[personId]!, { daysResident: days, nonResidentIncome: abroad, nonResidentCanadianIncome: "0", departureProperty: false });
  if (dec31 !== undefined) input.answers[personId]![DEC31] = dec31;
  else delete input.answers[personId]![DEC31];
};
/**
 * A sale of real estate at what it cost, so no gain changes line 23600. Taxi can't tell where it is: a test that answers
 * the question about property owned on arriving Yes has it outside Canada, as the question leaves out real estate in
 * Canada (it keeps its cost on arriving, ITA 128.1(1)(b)(i); SUG-14891).
 */
const soldRealEstate = (personId = "p1"): Change =>
  answering({ soldProperty: true, propertyUse: "personal_use", propertyProceeds: "50000", propertyCost: "50000", propertyOutlays: "0", loggingTax: false }, personId);
/** The person's T4 wages, with the deductions at source worked out as the figures do (CPP 5.95% over $3,500, EI 1.63%). */
const wages = (amount: number, personId = "p1"): Change => (input) => {
  const boxes = {
    "14": amount.toFixed(2),
    "16": (Math.round(Math.max(0, amount - 3500) * 5.95) / 100).toFixed(2),
    "18": (Math.round(amount * 1.63) / 100).toFixed(2),
    "22": "0.00",
    "24": amount.toFixed(2),
    "26": amount.toFixed(2),
  };
  input.slips = input.slips.filter((each) => !(each.person === personId && each.type === "T4"));
  if (amount > 0) input.slips.push({ id: `${personId}-t4`, person: personId, type: "T4", issuer: "Tidewater Supply Co.", boxes });
};

/**
 * A British Columbia couple: E2's Kiri as p2, who left Canada on April 30 (120 days, the 90% rule met), and p1, Morgan,
 * resident all year with the wages given. Both returns prepared.
 */
function bcCouple(year: Year, morganWages: number, ...changes: Change[]): EngineInput {
  const input = inputOf(CASES.bcEmigrant, year);
  const kiri = input.people[0]!;
  input.people = [
    { id: "p1", name: "Morgan Ellery", role: "self", birthDate: `${year - 40}-03-11`, province: "BC", residentAllYear: true },
    { ...kiri, id: "p2", role: "spouse" },
  ];
  input.family.maritalStatus = "married";
  const answers = input.answers.p1!;
  const { daysResident, nonResidentIncome, nonResidentCanadianIncome, departureProperty, residentDec31, ...fullYear } = answers;
  void [daysResident, nonResidentIncome, nonResidentCanadianIncome, departureProperty, residentDec31];
  input.answers = { p1: { ...fullYear }, p2: { ...answers, spouseIncomeWhileResident: String(Math.round(morganWages / 3)) } };
  input.slips = input.slips.map((slip) => ({ ...slip, id: `p2-${slip.id}`, person: "p2" }));
  wages(morganWages)(input);
  return withChanges(input, ...changes);
}

/** A param's value in cents, or a rate in hundredths of a percent, as the year's rules hold it. */
function params(year: Year) {
  const rules = rulesFor("ca", year)!;
  const value = (id: string) => Number(String(rules.params.get(id)!.value));
  return { cents: (id: string) => Math.round(value(id) * 100), rate: (id: string) => Math.round(value(id) * 10_000) };
}
/** `most − rate × (income − base)`, in cents, with the forms' rounding (half a cent up), never below 0. */
const reduced = (most: number, income: number, base: number, rate: number) => Math.max(0, most - Math.floor((Math.max(0, income - base) * rate + 5_000) / 10_000));
/** An amount in cents as the engine writes it: no trailing zeros. */
const plain = (cents: number) => String(cents / 100);
const centsOf = (value: string | null) => Math.round(Number(value) * 100);

describe("the Form 479 credits that need residence in the province on December 31", () => {
  describe("2026's golden cases, as the figures work them out", () => {
    it("E1: a volunteer firefighter who left Nova Scotia and Canada gets no $500 credit (38A(3)(a)), but keeps line 31220", () => {
      const result = evaluate(inputOf(CASES.nsVolunteer));
      expect(result.asked()).toContain(DEC31);
      expect(["RES.dec31", "T1.31220", "NS479.1", "NS479.5", "T1.47900", "T1.48400"].map((id) => result.value(id))).toEqual(["0", "6000", "0", "0", "0", "203.89"]);
    });

    it("E2: someone who left British Columbia and Canada gets no sales tax credit (8(1)), asked and answered No", () => {
      const result = evaluate(inputOf(CASES.bcEmigrant));
      expect(result.asked()).toContain(DEC31);
      expect(result.value("BC.salesCreditIfEligible")).toBe("57.5");
      expect(["BC.eligible", "BC.claimsSalesCredit", "BC479.13", "BC479.45", "T1.48400"].map((id) => result.value(id))).toEqual(["0", "0", "0", "0", "800"]);
    });

    it("E3: a British Columbia newcomer's sales tax credit counts the income from abroad before arriving (8(1.2))", () => {
      const result = evaluate(inputOf(CASES.bcNewcomer));
      expect(result.asked()).toContain(DEC31);
      expect(["T1.23600", "RES.worldIncome", "BC479.5", "BC479.6", "BC479.8", "BC479.13", "T1.47900"].map((id) => result.value(id))).toEqual(["11915", "17915", "17915", "17915", "2915", "16.7", "16.7"]);
    });
  });

  for (const year of YEARS) {
    describe(`${year}`, () => {
      const { cents, rate } = params(year);
      /** The sales tax credit of a family income in cents, with the spouse's $75 or not. */
      const salesCredit = (income: number, spouse: boolean, couple = spouse) =>
        reduced(cents("bcSalesCreditAmount") * (spouse ? 2 : 1), income, cents(couple ? "bcSalesCreditBaseFamily" : "bcSalesCreditBaseSingle"), rate("bcSalesCreditRate"));

      it("a newcomer to Nova Scotia with volunteer service keeps the $500 (resident on December 31)", () => {
        const result = evaluate(withChanges(inputOf(CASES.nsVolunteer, year), answering({ [DEC31]: true })));
        expect(result.value("NS479.1")).toBe(plain(cents("nsVolunteerCredit")));
        expect(result.value("T1.47900")).toBe(plain(cents("nsVolunteerCredit")));
      });

      it("asks a part-year resident of Nova Scotia about December 31 only for volunteer service or sports and arts fees", () => {
        // Rowan with $40,000 of wages: no low-income tax reduction either way, so only the credits can ask.
        const high = (...changes: Change[]) => evaluate(withChanges(inputOf(CASES.nsVolunteer, year), wages(40000), without(DEC31), ...changes));
        expect(high().value("NS.familyReduction")).toBe("0");
        expect(high().asked()).toContain(DEC31);
        expect(high().missing()).toContain(DEC31);
        expect(high().status("NS479.1")).toBe("missing");
        // No volunteer service and no fees: not asked, and complete.
        const none = high(answering({ hasVolunteerService: false }));
        expect(none.asked()).not.toContain(DEC31);
        expect(none.status("T1.47900")).toBe("complete");
        expect(none.value("NS479.5")).toBe("0");
      });

      it("gives Nova Scotia's sports and arts credit only to a parent resident on December 31 (38C(2)(a))", () => {
        // Ns-young-family's parent, who left Canada in the year with $300 of fees.
        const left = evaluate(withChanges(inputOf(CASES.nsFamily, year), moved("p1", "273", "3000", false)));
        expect(left.asked()).toContain(DEC31);
        expect(left.value("NS479.2")).toBe("300");
        expect(left.value("NS479.4")).toBe("0");
        const stayed = evaluate(withChanges(inputOf(CASES.nsFamily, year), moved("p1", "273", "3000", true)));
        expect(stayed.value("NS479.4")).toBe(plain(Math.floor((30_000 * rate("nsActivityRate") + 5_000) / 10_000)));
        // A resident all year: never asked.
        expect(evaluate(inputOf(CASES.nsFamily, year)).asked()).not.toContain(DEC31);
      });

      it("a Nova Scotia spouse who left Canada doesn't share the children's limit: the other claims all of it", () => {
        // Both claim $400 for one child, $800 over the $500 limit; p2 left Canada in the year.
        const shared = evaluate(inputOf(CASES.nsCouple, year));
        expect(shared.value("NS479.2")).toBe("250");
        const result = evaluate(withChanges(inputOf(CASES.nsCouple, year), moved("p2", "200", "2000", false), answering({ spouseSameDays: false, spouseIncomeWhileResident: "0" }, "p2")));
        expect(result.asked("p2")).toContain(DEC31);
        expect(result.value("NS479.2")).toBe("400");
        expect(result.value("NS479.4")).toBe(plain(Math.floor((40_000 * rate("nsActivityRate") + 5_000) / 10_000)));
        expect(result.value("NS479.4", "p2")).toBe("0");
      });

      it("a Newfoundland and Labrador spouse who left Canada doesn't count in the family's $2,000: the other claims up to it", () => {
        // p1, resident all year, claims $2,500 of physical activity fees and p2, who left Canada in the year, $1,500: $4,000
        // together, over the family's $2,000, which counts only a spouse resident on December 31 (17.5(2)(a)).
        const nl = (...changes: Change[]) => {
          const input = withChanges(inputOf(CASES.nsCouple, year), moved("p2", "200", "2000", false), answering({ spouseSameDays: false, spouseIncomeWhileResident: "0" }, "p2"), answering({ physicalActivityFees: "2500" }), answering({ physicalActivityFees: "1500" }, "p2"), ...changes);
          for (const person of input.people) person.province = "NL";
          for (const answers of Object.values(input.answers)) answers.childActivityFees = "0";
          return evaluate(input);
        };
        const result = nl();
        expect(result.asked("p2")).toContain(DEC31);
        expect([result.value("NL479.5"), result.value("NL479.5", "p2")]).toEqual([plain(cents("nlPhysicalActivityMax")), "1500"]);
        expect([result.value("NL479.7"), result.value("NL479.7", "p2")]).toEqual([plain(Math.floor((cents("nlPhysicalActivityMax") * rate("nlPhysicalActivityRate") + 5_000) / 10_000)), "0"]);
        // Resident on December 31 after all: the family's $4,000 is refused on both returns, as before this change.
        const back = nl(answering({ [DEC31]: true }, "p2"));
        expect([back.status("NL479.5"), back.status("NL479.5", "p2")]).toEqual(["missing", "missing"]);
      });

      it("someone who left Newfoundland and Labrador with physical activity fees gets no credit (17.5(2)(a))", () => {
        const left = evaluate(withChanges(inputOf(CASES.nlFamily, year), moved("p1", "273", "3000", false)));
        expect(left.asked()).toContain(DEC31);
        expect(left.value("NL479.5")).toBe("500");
        expect(left.value("NL479.7")).toBe("0");
        expect(left.value("NL479.9")).toBe("0");
        const stayed = evaluate(withChanges(inputOf(CASES.nlFamily, year), moved("p1", "273", "3000", true)));
        expect(stayed.value("NL479.7")).toBe(plain(Math.floor((50_000 * rate("nlPhysicalActivityRate") + 5_000) / 10_000)));
        // Without fees, not asked for them.
        const noFees = evaluate(withChanges(inputOf(CASES.nlFamily, year), moved("p1", "273", "3000"), answering({ physicalActivityFees: "0" }), wages(60000)));
        expect(noFees.asked()).not.toContain(DEC31);
        expect(noFees.status("T1.47900")).toBe("complete");
      });

      it("a British Columbia couple where only the spouse left: the one resident claims, without the spouse's $75", () => {
        const result = evaluate(bcCouple(year, 2000));
        const family = centsOf(result.value("BC479.6"));
        expect(family).toBe(centsOf(result.value("BC479.5")) + centsOf(result.value("BC479.5", "p2")));
        expect(result.asked("p2")).toContain(DEC31);
        expect(result.asked()).not.toContain(DEC31);
        expect([result.value("BC.eligible"), result.value("BC.eligible", "p2")]).toEqual(["1", "0"]);
        expect([result.value("BC.claimsSalesCredit"), result.value("BC.claimsSalesCredit", "p2")]).toEqual(["1", "0"]);
        expect(result.value("BC.spouseQualified")).toBe("0");
        expect(result.value("BC479.10")).toBe("0");
        // Family income and the $18,000 follow the cohabiting spouse wherever they live (8(1), 8(4)(b)).
        expect(result.value("BC479.7")).toBe(plain(cents("bcSalesCreditBaseFamily")));
        expect(result.value("BC479.13")).toBe(plain(salesCredit(family, false, true)));
        expect(result.value("BC479.13", "p2")).toBe("0");
        // Resident on December 31 after all (they came back): the couple's $150, as before.
        const back = evaluate(bcCouple(year, 2000, answering({ [DEC31]: true }, "p2")));
        expect(back.value("BC479.10")).toBe(plain(cents("bcSalesCreditAmount")));
        expect(back.value("BC479.13")).toBe(plain(salesCredit(family, true)));
      });

      it("a British Columbia couple where only the person preparing left: the spouse claims, without their $75", () => {
        const input = bcCouple(year, 2000);
        // Swap who left: p1 now left on April 30 with Kiri's answers, and p2 lived in Canada all year.
        input.people[0]!.residentAllYear = false;
        input.people[1]!.residentAllYear = true;
        const kiri = input.answers.p2!;
        const { daysResident, nonResidentIncome, nonResidentCanadianIncome, departureProperty, residentDec31, spouseIncomeWhileResident, ...fullYear } = kiri;
        input.answers = { p1: { ...kiri }, p2: { ...fullYear } };
        void [daysResident, nonResidentIncome, nonResidentCanadianIncome, departureProperty, residentDec31, spouseIncomeWhileResident];
        const result = evaluate(input);
        expect(result.asked()).toContain(DEC31);
        expect(result.asked("p2")).not.toContain(DEC31);
        expect([result.value("BC.claimsSalesCredit"), result.value("BC.claimsSalesCredit", "p2")]).toEqual(["0", "1"]);
        expect(result.value("BC479.10", "p2")).toBe("0");
        expect(result.value("BC479.13")).toBe("0");
        expect(result.value("BC479.13", "p2")).toBe(plain(salesCredit(centsOf(result.value("BC479.6", "p2")), false, true)));
      });

      it("gives a British Columbia couple's one renter's credit to a spouse resident on December 31, asking only where it counts (8.3(7))", () => {
        const renting = (personId = "p1") => answering({ hasRentedHome: true, rentMonths: "12" }, personId);
        const renters = (result: ReturnType<typeof evaluate>) =>
          plain(reduced(cents("bcRenterCreditMax"), centsOf(result.value("BC479.6")), cents("bcRenterThreshold"), rate("bcRenterRate")));
        // Morgan, resident all year at $34,000, doesn't rent; Kiri, who left, rented: no sales tax credit, so only Kiri's
        // answer decides the renter's credit, and a No gives it to no one.
        const spouseRents = (...changes: Change[]) => evaluate(bcCouple(year, 34000, renting("p2"), ...changes));
        expect(spouseRents().value("BC.salesCreditIfEligible", "p2")).toBe("0");
        expect(spouseRents(without(DEC31, "p2")).asked("p2")).toContain(DEC31);
        expect(spouseRents(without(DEC31, "p2")).status("BC479.44", "p2")).toBe("missing");
        expect([spouseRents().value("BC479.44"), spouseRents().value("BC479.44", "p2")]).toEqual(["0", "0"]);
        const kiriBack = spouseRents(answering({ [DEC31]: true }, "p2"));
        expect(kiriBack.value("BC479.44", "p2")).toBe(renters(kiriBack));
        // Both rent, and Morgan left too: Kiri, back before the year ended, claims the couple's credit; if neither was
        // resident then, no one does.
        const preparerLeft = (...changes: Change[]) =>
          evaluate(bcCouple(year, 2000, renting(), renting("p2"), moved("p1", "120", "0", false), answering({ spouseSameDays: true }), answering({ spouseSameDays: true }, "p2"), ...changes));
        const kiriStayed = preparerLeft(answering({ [DEC31]: true }, "p2"));
        expect([kiriStayed.value("BC.claimsRentersCredit"), kiriStayed.value("BC.claimsRentersCredit", "p2")]).toEqual(["0", "1"]);
        expect([kiriStayed.value("BC479.44"), kiriStayed.value("BC479.44", "p2")]).toEqual(["0", renters(kiriStayed)]);
        const neither = preparerLeft();
        expect([neither.value("BC479.44"), neither.value("BC479.44", "p2")]).toEqual(["0", "0"]);
      });

      it("a newcomer couple in British Columbia: each spouse's income from abroad before arriving counts (8(1.2))", () => {
        // E3's Lucia as p1, and Tomas, who came with her on September 1 with $4,000 abroad before and no income here.
        const input = inputOf(CASES.bcNewcomer, year);
        input.people.push({ id: "p2", name: "Tomas Ferreira", role: "spouse", birthDate: `${year - 29}-05-02`, province: "BC", residentAllYear: false });
        input.family.maritalStatus = "married";
        input.answers.p1!.spouseSameDays = true;
        input.answers.p2 = { ...input.answers.p1!, nonResidentIncome: "4000", spouseSameDays: true };
        const result = evaluate(input);
        expect(result.missing("p2")).toEqual([]);
        expect(result.value("BC479.5", "p2")).toBe("4000");
        expect(result.value("BC479.6")).toBe("21915");
        expect(result.value("BC479.13")).toBe(plain(salesCredit(2_191_500, true)));
        expect(result.value("BC479.13")).toBe("71.7");
        // A spouse whose return isn't prepared here: their answered net income is world income already.
        const alone = inputOf(CASES.bcNewcomer, year);
        alone.family.maritalStatus = "married";
        Object.assign(alone.answers.p1!, { spouseNetIncome: "4000", spouseIncomeWhileResident: "0" });
        expect(evaluate(alone).value("BC479.6")).toBe("21915");
      });

      it("adds the income from abroad before BC479 line 5's floor, to the net income before it (8(1.2))", () => {
        // E3's Lucia with a $15,000 RRSP deduction, more than her income here, and $20,000 from abroad before arriving: her
        // net income before the floor is -$3,085, so her income as if resident all year is $16,915, not line 23600's $0 plus
        // the $20,000.
        const result = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), answering({ rrspDeduction: "15000", nonResidentIncome: "20000" })));
        expect(["T1.23400", "T1.23600", "RES.worldIncome", "BC479.5", "BC479.6"].map((id) => result.value(id))).toEqual(["-3085", "0", "20000", "16915", "16915"]);
        expect(result.status("BC479.13")).toBe("complete");
        expect(result.value("BC479.13")).toBe(plain(salesCredit(1_691_500, false)));
        // Finish and the worksheet give line 1 that income, the one lines 5 and 6 carry.
        expect(result.notes("worksheet")).toContain("Yours is $16,915");
      });

      it("a British Columbia couple who both left: the spouse is asked after the person preparing, only where their answer can count", () => {
        // Morgan earns $8,000 and left too: family income $23,830, so the couple's $150 less $116.60 is $33.40, and one $75
        // alone is $0.
        const both = (...changes: Change[]) =>
          evaluate(bcCouple(year, 8000, moved("p1", "120", "0", false), answering({ spouseSameDays: true }), answering({ spouseSameDays: true }, "p2"), ...changes));
        const left = both(without(DEC31, "p2"));
        expect(left.value("BC.salesCreditIfEligible")).toBe(plain(salesCredit(2_383_000, true)));
        expect(left.asked()).toContain(DEC31);
        expect(left.asked("p2")).not.toContain(DEC31);
        expect(left.missing("p2")).toEqual([]);
        expect([left.value("BC479.13"), left.value("BC479.13", "p2")]).toEqual(["0", "0"]);
        expect(left.status("BC479.13", "p2")).toBe("complete");
        // Morgan came back before the year ended: now Kiri's answer decides between $33.40 and $0, so Kiri is asked.
        const back = both(answering({ [DEC31]: true }), without(DEC31, "p2"));
        expect(back.asked("p2")).toContain(DEC31);
        expect(back.status("BC479.13")).toBe("missing");
        expect(both(answering({ [DEC31]: true }), answering({ [DEC31]: true }, "p2")).value("BC479.13")).toBe(plain(salesCredit(2_383_000, true)));
        // Morgan earns $2,000 instead: family income $17,875, so one $75 alone is more than $0. After Morgan's No, Kiri is
        // still asked, and only their Yes gives it.
        const low = (...changes: Change[]) =>
          evaluate(bcCouple(year, 2000, moved("p1", "120", "0", false), answering({ spouseSameDays: true }), answering({ spouseSameDays: true }, "p2"), ...changes));
        expect(low(without(DEC31, "p2")).asked("p2")).toContain(DEC31);
        expect(low(without(DEC31, "p2")).status("BC479.13", "p2")).toBe("missing");
        expect([low().value("BC479.13"), low().value("BC479.13", "p2")]).toEqual(["0", "0"]);
        const kiriBack = low(answering({ [DEC31]: true }, "p2"));
        expect(kiriBack.value("BC479.13", "p2")).toBe(plain(salesCredit(centsOf(kiriBack.value("BC479.6", "p2")), false, true)));
        // The renter's credit: with Morgan an eligible tenant, who claims the couple's one credit, Kiri isn't asked for it.
        const renters = evaluate(bcCouple(year, 40000, answering({ hasRentedHome: true, rentMonths: "12" }), answering({ hasRentedHome: true, rentMonths: "12" }, "p2"), without(DEC31, "p2")));
        expect(renters.value("BC.salesCreditIfEligible", "p2")).toBe("0");
        expect(Number(renters.value("BC.rentersCreditIfEligible", "p2"))).toBeGreaterThan(0);
        expect(renters.asked("p2")).not.toContain(DEC31);
        expect(Number(renters.value("BC479.44"))).toBeGreaterThan(0);
        expect(renters.value("BC479.44", "p2")).toBe("0");
      });

      it("refuses a spouse's sale of property owned on arriving only where the claimant's credit, with its qualified relation, is more than $0", () => {
        // Kiri left and isn't Morgan's qualified relation: at $8,000 Morgan's $75 alone is clawed back to $0, so the sale
        // isn't asked about; at $2,000 it is $75, and the sale counts.
        const high = evaluate(bcCouple(year, 8000, soldRealEstate("p2")));
        expect(high.asked("p2")).not.toContain(ARRIVAL);
        expect(high.status("BC479.13")).toBe("complete");
        expect(high.value("BC479.13")).toBe("0");
        const low = evaluate(bcCouple(year, 2000, soldRealEstate("p2")));
        expect(low.asked("p2")).toContain(ARRIVAL);
        expect(low.status("BC479.13")).toBe("missing");
      });

      it("never asks a spouse with no fees about December 31 for the Nova Scotia or Newfoundland and Labrador limit", () => {
        // p1 moved, has no fees and, at $60,000, no low-income tax reduction; p2, resident all year, claims $800.
        for (const [province, fees, line] of [["NS", "childActivityFees", "NS479.2"], ["NL", "physicalActivityFees", "NL479.5"]] as const) {
          const input = withChanges(inputOf(CASES.nsCouple, year), moved("p1", "200", "0"), wages(60000), answering({ [fees]: "0", hasVolunteerService: false, spouseSameDays: true }), answering({ [fees]: province === "NS" ? "800" : "2500" }, "p2"));
          for (const person of input.people) person.province = province;
          if (province === "NL") for (const answers of Object.values(input.answers)) answers.childActivityFees = "0";
          const result = evaluate(input);
          expect(result.asked(), province).not.toContain(DEC31);
          if (province === "NS") expect([result.value(line), result.value(line, "p2")]).toEqual(["0", "500"]);
          // Newfoundland and Labrador's $2,500 over the family's $2,000 is refused on both returns, as before this change:
          // the refusal asks them to split it, and p1's December 31 doesn't come into it.
          else expect([result.status(line), result.status(line, "p2")]).toEqual(["missing", "missing"]);
        }
      });

      it("asks about December 31 in British Columbia only where the sales tax or renter's credit could be more than $0", () => {
        // The existing emigrant cases, at $51,515: no sales tax credit and no rent, so not asked, and unchanged.
        const high = evaluate(withChanges(inputOf(CASES.bcEmigrantHigh, year), without(DEC31)));
        expect(high.value("BC.salesCreditIfEligible")).toBe("0");
        expect(high.asked()).not.toContain(DEC31);
        expect(high.status("BC479.45")).toBe("complete");
        // Renting for six months or more: the renter's credit could be, so asked, and a No gives none.
        const renting = (dec31?: boolean) =>
          evaluate(withChanges(inputOf(CASES.bcEmigrantHigh, year), answering({ hasRentedHome: true, rentMonths: "8" }), ...(dec31 === undefined ? [without(DEC31)] : [answering({ [DEC31]: dec31 })])));
        expect(renting().asked()).toContain(DEC31);
        expect(renting().status("BC479.44")).toBe("missing");
        expect(renting(false).value("BC479.44")).toBe("0");
        expect(renting(true).value("BC479.44")).toBe(plain(cents("bcRenterCreditMax")));
        // A resident all year with a sales tax credit: never asked.
        const fullYear = inputOf(CASES.bcNewcomer, year);
        fullYear.people[0]!.residentAllYear = true;
        const stayed = evaluate(fullYear);
        expect(Number(stayed.value("BC479.13"))).toBeGreaterThan(0);
        expect(stayed.asked()).not.toContain(DEC31);
      });

      it("keeps British Columbia's home renovation credit for someone who left: its Act tests the last day in Canada", () => {
        const result = evaluate(withChanges(inputOf(CASES.bcEmigrant, year), answering({ homeAccessibility: "2000" })));
        expect(result.value("BC479.13")).toBe("0");
        expect(result.value("BC479.14")).toBe(plain(Math.floor((200_000 * rate("bcRenovationRate") + 5_000) / 10_000)));
      });

      it("refuses British Columbia's credits after a sale of property owned on arriving, and asks only where they count", () => {
        const unanswered = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate()));
        expect(unanswered.asked()).toContain(ARRIVAL);
        expect(unanswered.status("BC479.13")).toBe("missing");
        const owned = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate(), answering({ [ARRIVAL]: "yes" })));
        expect(owned.status("BC479.13")).toBe("missing");
        expect(owned.refused().join("\n")).toContain(`British Columbia's sales tax credit for someone who sold in ${year} property they owned when they came (or came back) to live in Canada that year isn't handled by this app yet`);
        const bought = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate(), answering({ [ARRIVAL]: "no" })));
        expect(bought.status("BC479.13")).toBe("complete");
        expect(bought.value("BC479.13")).toBe(evaluate(inputOf(CASES.bcNewcomer, year)).value("BC479.13"));
        // The renter's credit too.
        const renter = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate(), answering({ [ARRIVAL]: "yes", hasRentedHome: true, rentMonths: "4" })));
        expect(renter.status("BC479.44")).toBe("complete");
        const renter6 = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate(), answering({ [ARRIVAL]: "yes", hasRentedHome: true, rentMonths: "6" })));
        expect(renter6.refused().join("\n")).toContain("British Columbia Income Tax Act, s. 8.3(3)");
        // Not asked with the credits $0 either way, or of a resident all year.
        const rich = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate(), wages(40000)));
        expect(rich.asked()).not.toContain(ARRIVAL);
        expect(rich.status("BC479.45")).toBe("complete");
        const fullYear = withChanges(inputOf(CASES.bcNewcomer, year), soldRealEstate());
        fullYear.people[0]!.residentAllYear = true;
        expect(evaluate(fullYear).asked()).not.toContain(ARRIVAL);
      });

      it("says on Finish and the worksheet that BC479 line 1 holds the net world income", () => {
        const result = evaluate(inputOf(CASES.bcNewcomer, year));
        expect(result.notes("worksheet")).toContain("Your British Columbia sales tax credit and renter's tax credit count each net income on Form BC479, line 1 (and so lines 5 and 6), as if you had lived in Canada all of");
        expect(result.notes()).toContain("Yours is $17,915");
        for (const name of [CASES.bcEmigrant, CASES.bcEmigrantHigh]) expect(evaluate(inputOf(name, year)).notes(), name).not.toContain("Form BC479, line 1");
        // World income, but no credit to claim at $40,000 of wages: no note.
        const rich = evaluate(withChanges(inputOf(CASES.bcNewcomer, year), wages(40000)));
        expect(rich.value("BC479.45")).toBe("0");
        expect(rich.notes("worksheet")).not.toContain("Form BC479, line 1");
        // Only the spouse has income from abroad: Lucia lived in Canada all year, and Tomas came on September 1 with $4,000.
        const couple = inputOf(CASES.bcNewcomer, year);
        couple.people[0]!.residentAllYear = true;
        couple.people.push({ id: "p2", name: "Tomas Ferreira", role: "spouse", birthDate: `${year - 29}-05-02`, province: "BC", residentAllYear: false });
        couple.family.maritalStatus = "married";
        couple.answers.p2 = { ...couple.answers.p1!, nonResidentIncome: "4000", spouseSameDays: false, spouseIncomeWhileResident: "4000" };
        const spouseOnly = evaluate(couple);
        expect(spouseOnly.missing("p2")).toEqual([]);
        expect(spouseOnly.notes("worksheet")).toContain("Yours is $11,915");
        expect(spouseOnly.notes("worksheet")).toContain("Your spouse's or partner's is $4,000");
      });

      it("asks the questions in their words", () => {
        const rules = rulesFor("ca", year)!;
        const text = (id: string) => rules.questions.get(id)!.help!.replace(/\s+/g, " ").replaceAll(String(year), "{year}");
        expect(text(DEC31)).toContain(
          "and so are Nova Scotia's volunteer firefighters and ground search and rescue credit and children's sports and arts credit, Newfoundland and Labrador's physical activity credit, and British Columbia's sales tax credit and renter's tax credit.",
        );
        expect(text(ARRIVAL)).toContain("and British Columbia's sales tax and renter's credits, count your income as if you had lived in Canada all year");
        // A mover claims only the part of the fees for their time resident where the Act says so: Nova Scotia's (38C(5)),
        // Prince Edward Island's (22(b)(i), for 11.1), Newfoundland and Labrador's (17.5(6)), Manitoba's (4.6(20)(l)(i)),
        // British Columbia's (143(1)) and Ontario's (103.0.1(6)). Saskatchewan's active families benefit has no such limit,
        // so the children's fees say it of Nova Scotia and Prince Edward Island only. 2025's own homeAccessibility, which
        // 2026 replaces, isn't changed (2025-only work, taxi-routine "Scope").
        expect(text("childActivityFees")).toContain("In Nova Scotia and Prince Edward Island, if you moved to or from Canada in {year}, only the part for the time you lived here.");
        for (const id of ["physicalActivityFees", "publicTransitPaid", ...(year === 2026 ? ["homeAccessibility"] : [])]) {
          expect(text(id), id).toContain("If you moved to or from Canada in {year}, only the part for the time you lived here.");
        }
      });
    });
  }
});
