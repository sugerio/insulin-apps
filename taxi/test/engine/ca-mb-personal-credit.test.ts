import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Manitoba's personal tax credit (Form MB479 line 19) goes to no one less than 16 years old at the end of the year
// (The Income Tax Act (Manitoba) 5.7(1)(a)(i)), and to someone less than 19 then only if they are a parent, have a
// spouse or common-law partner, or are eligible for the homeowners affordability tax credit (5.7(1)(d)): a child of
// theirs on Personal info, a spouse or partner on December 31, or school taxes on a home they owned and lived in
// (5.4(1)), whether or not that credit is above $0. Nor do the homeowners and renters credits go to someone under 16
// (5.4(1) and 5.6.1(2), item 1). A couple where one spouse was under 16 is refused: their one claim (5.7(5)) needs both
// entitled. The people of the ca-2026/mb-personal-credit-* cases (the figures of SUG-13444, section 1). Fictional
// people.

const SINGLE = goldenInput("ca-2026/mb-personal-credit-17-not-eligible"); // Taylor, 17, $10,000, no child, no home
const PARENT = goldenInput("ca-2026/mb-personal-credit-16-parent"); // Jesse, 16, $11,000, baby Rowan on Personal info
const HOMEOWNER = goldenInput("ca-2026/mb-personal-credit-18-homeowner"); // Quinn, 18, $12,000, school taxes all advanced
const COUPLE = goldenInput("ca-2026/mb-personal-credit-17-common-law-couple"); // Avery, 17, and Sam, 20, common-law
const REFUSED = "Manitoba's personal tax credit for a couple where one of you was under 16 at the end of {year} isn't handled by this app";

/** A birth date written for 2026, moved to the same age at the end of `year`. */
const born = (date: string, year: number) => `${Number(date.slice(0, 4)) + year - 2026}${date.slice(4)}`;

function evaluate(base: EngineInput, year: number, change: (input: EngineInput) => void = () => {}) {
  const input = structuredClone(base);
  input.year = year;
  input.people = input.people.map((person) => ({ ...person, birthDate: born(person.birthDate, year) }));
  input.family.dependants = input.family.dependants.map((dependant) => ({ ...dependant, birthDate: born(dependant.birthDate, year) }));
  change(input);
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const people = evaluation.result().people;
  const of = (personId: string) => {
    const line = (id: string) => {
      const value = evaluation.line(personId, id).value;
      return value === null ? null : Number(value);
    };
    return { line, unhandled: people.find((person) => person.personId === personId)!.unhandled };
  };
  return {
    get p1() {
      return of("p1");
    },
    get p2() {
      return of("p2");
    },
  };
}

const birthDate = (date: string) => (input: EngineInput) => (input.people[0]!.birthDate = date);

describe("who may claim Manitoba's personal tax credit (MB479 line 19)", () => {
  for (const year of [2025, 2026]) {
    it(`gives none to someone born January 1, ${year - 15} (15), even a parent, but does to a parent born December 31, ${year - 16} (16) (${year})`, () => {
      const fifteen = evaluate(PARENT, year, birthDate(`${year - 15}-01-01`)).p1;
      expect(fifteen.line("MB.personalCreditEligible")).toBe(0);
      expect(fifteen.line("MB.parent")).toBe(1);
      expect(fifteen.line("MB.personalCredit")).toBe(111);
      expect(fifteen.line("MB479.19")).toBe(0);
      expect(fifteen.unhandled).toEqual([]);
      const sixteen = evaluate(PARENT, year, birthDate(`${year - 16}-12-31`)).p1;
      expect(sixteen.line("MB.personalCreditEligible")).toBe(1);
      expect(sixteen.line("MB479.19")).toBe(111);
    });

    it(`gives none to a single person born January 1, ${year - 18} (18) with no child or home, but does to one born December 31, ${year - 19} (19) (${year})`, () => {
      const eighteen = evaluate(SINGLE, year, birthDate(`${year - 18}-01-01`)).p1;
      expect(eighteen.line("MB.personalCreditEligible")).toBe(0);
      expect(eighteen.line("MB479.19")).toBe(0);
      const nineteen = evaluate(SINGLE, year, birthDate(`${year - 19}-12-31`)).p1;
      expect(nineteen.line("MB.personalCreditEligible")).toBe(1);
      // $195 less 1% of $10,000 (Taylor's T4 shows no CPP; the golden case 19-control has it).
      expect(nineteen.line("MB479.19")).toBe(95);
    });

    it(`gives it to someone of 16 to 18 with any one of a spouse, a child on Personal info or the homeowner answers, and not with none (${year})`, () => {
      for (const age of [16, 17, 18]) {
        const at = birthDate(`${year - age}-06-15`);
        const none = evaluate(SINGLE, year, at).p1;
        expect(none.line("MB.personalCreditEligible"), `${age}, none`).toBe(0);
        expect(none.line("MB479.19"), `${age}, none`).toBe(0);
        expect(none.line("MB.personalCredit"), `${age}, none`).toBe(95);

        // A spouse or common-law partner on December 31 whose return isn't prepared here (the Canada workers benefit
        // refuses such a couple, for its own reason).
        const spouse = evaluate(SINGLE, year, (input) => {
          at(input);
          input.family.maritalStatus = "married";
          input.answers.p1!.spouseNetIncome = "5000";
        }).p1;
        expect(spouse.unhandled.join(), `${age}, a spouse`).not.toContain("Manitoba");
        expect(spouse.line("MB.parent"), `${age}, a spouse`).toBe(0);
        expect(spouse.line("MB.homeownerEligible"), `${age}, a spouse`).toBe(0);
        expect(spouse.line("MB.personalCreditEligible"), `${age}, a spouse`).toBe(1);
        // $195 and $195 for the spouse, less 1% of $15,000 of family income.
        expect(spouse.line("MB479.19"), `${age}, a spouse`).toBe(240);

        const child = evaluate(PARENT, year, birthDate(`${year - age}-06-15`)).p1;
        expect(child.line("MB.parent"), `${age}, a child`).toBe(1);
        expect(child.line("MB.personalCreditEligible"), `${age}, a child`).toBe(1);
        expect(child.line("MB479.19"), `${age}, a child`).toBe(111);

        const home = evaluate(HOMEOWNER, year, birthDate(`${year - age}-06-15`)).p1;
        expect(home.line("MB479.28"), `${age}, a home`).toBe(0);
        expect(home.line("MB.homeownerEligible"), `${age}, a home`).toBe(1);
        expect(home.line("MB.personalCreditEligible"), `${age}, a home`).toBe(1);
        expect(home.line("MB479.19"), `${age}, a home`).toBe(75);
      }
    });

    it(`counts a spouse on December 31 who is prepared here, and the spouse's own credit isn't refused (${year})`, () => {
      const { p1: avery, p2: sam } = evaluate(COUPLE, year);
      expect(avery.line("MB.personalCreditEligible")).toBe(1);
      expect(avery.line("MB479.19")).toBe(132.63);
      expect(sam.line("MB479.19")).toBe(0);
      expect(avery.unhandled).toEqual([]);
      expect(sam.unhandled).toEqual([]);
    });

    it(`doesn't count an other dependant on Personal info as a child, nor a home owned for no day of the year (${year})`, () => {
      const other = evaluate(PARENT, year, (input) => (input.family.dependants[0]!.relationship = "other_dependant")).p1;
      expect(other.line("MB.parent")).toBe(0);
      expect(other.line("MB.personalCreditEligible")).toBe(0);
      expect(other.line("MB479.19")).toBe(0);
      const noDays = evaluate(HOMEOWNER, year, (input) => (input.answers.p1!.homeOwnedDays = "0")).p1;
      expect(noDays.line("MB.homeownerEligible")).toBe(0);
      expect(noDays.line("MB.personalCreditEligible")).toBe(0);
      expect(noDays.line("MB479.19")).toBe(0);
    });

    it(`refuses line 19 on both returns of a couple where one was under 16 and the other's credit is above $0 (${year})`, () => {
      const message = REFUSED.replace("{year}", String(year));
      for (const younger of ["p1", "p2"]) {
        const { p1, p2 } = evaluate(COUPLE, year, (input) => {
          input.people = input.people.map((person) => (person.id === younger ? { ...person, birthDate: `${year - 15}-03-03` } : person));
        });
        for (const [who, person] of [["p1", p1], ["p2", p2]] as const) {
          expect(person.line("MB479.19"), `${younger} under 16, ${who}`).toBeNull();
          expect(person.unhandled, `${younger} under 16, ${who}`).toContain(message);
        }
      }
    });

    it(`gives a couple who were both under 16 no credit, and refuses nothing where the older one's credit is $0 (${year})`, () => {
      const both = evaluate(COUPLE, year, (input) => {
        input.people = input.people.map((person) => ({ ...person, birthDate: `${year - 15}-03-03` }));
      });
      for (const person of [both.p1, both.p2]) {
        expect(person.line("MB.personalCreditEligible")).toBe(0);
        expect(person.line("MB479.19")).toBe(0);
        expect(person.unhandled).toEqual([]);
      }
      // Sam, 20, earns $60,000: $390 less 1% of $76,000 of family income is $0.
      const high = evaluate(COUPLE, year, (input) => {
        input.people = input.people.map((person) => (person.id === "p1" ? { ...person, birthDate: `${year - 15}-03-03` } : person));
        input.slips = input.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, "14": "60000.00", "24": "60000.00", "26": "60000.00" } } : slip));
      });
      expect(high.p2.line("MB.personalCredit")).toBe(0);
      for (const person of [high.p1, high.p2]) {
        expect(person.line("MB479.19")).toBe(0);
        expect(person.unhandled).toEqual([]);
      }
      // The other way round: Sam under 16, and Avery, 17, earning $60,000.
      const reversed = evaluate(COUPLE, year, (input) => {
        input.people = input.people.map((person) => (person.id === "p2" ? { ...person, birthDate: `${year - 15}-03-03` } : person));
        input.slips = input.slips.map((slip) => (slip.person === "p1" ? { ...slip, boxes: { ...slip.boxes, "14": "60000.00", "24": "60000.00" } } : slip));
      });
      expect(reversed.p1.line("MB.personalCredit")).toBe(0);
      for (const person of [reversed.p1, reversed.p2]) {
        expect(person.line("MB479.19")).toBe(0);
        expect(person.unhandled).toEqual([]);
      }
    });

    it(`refuses from the first cent of the older spouse's credit: $390 less 1% of $39,000 is $0, of $38,999 is $0.01 (${year})`, () => {
      // Avery under 16 earns $16,000; Sam, 20, earns $23,000 or $22,999 with no CPP deducted, so no deduction for it.
      const sam = (wages: string) =>
        evaluate(COUPLE, year, (input) => {
          input.people = input.people.map((person) => (person.id === "p1" ? { ...person, birthDate: `${year - 15}-03-03` } : person));
          input.slips = input.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { "14": wages, "22": "250.00", "24": wages } } : slip));
        });
      const zero = sam("23000.00");
      expect(zero.p1.line("MB479.6")).toBe(39000);
      expect(zero.p2.line("MB.personalCredit")).toBe(0);
      for (const person of [zero.p1, zero.p2]) expect(person.unhandled.join()).not.toContain("Manitoba's personal tax credit");
      const cent = sam("22999.00");
      expect(cent.p2.line("MB.personalCredit")).toBe(0.01);
      for (const person of [cent.p1, cent.p2]) {
        expect(person.line("MB479.19")).toBeNull();
        expect(person.unhandled).toContain(REFUSED.replace("{year}", String(year)));
      }
    });

    it(`refuses nothing where the spouse under 16 lived in another province on December 31, whose return has no Manitoba credits (${year})`, () => {
      // Sam, 15, in Saskatchewan: each spouse's province decides their own return, so Avery's claim is as before.
      const { p1: avery, p2: sam } = evaluate(COUPLE, year, (input) => {
        input.people = input.people.map((person) => (person.id === "p2" ? { ...person, birthDate: `${year - 15}-03-03`, province: "SK" } : person));
      });
      expect(avery.unhandled.join()).not.toContain("Manitoba's personal tax credit");
      expect(avery.line("MB.personalCreditEligible")).toBe(1);
      expect(avery.line("MB479.19")).toBe(avery.line("MB.personalCredit"));
      expect(sam.unhandled.join()).not.toContain("Manitoba");
    });
  }
});

describe("Manitoba's homeowners and renters credits under 16 (MB479 lines 28 and 39)", () => {
  for (const year of [2025, 2026]) {
    it(`gives neither to someone born January 1, ${year - 15} (15), and both to someone born December 31, ${year - 16} (16) (${year})`, () => {
      const homeowner = (date: string) =>
        evaluate(HOMEOWNER, year, (input) => {
          birthDate(date)(input);
          input.answers.p1!.schoolTaxAdvance = "0";
        }).p1;
      expect(homeowner(`${year - 15}-01-01`).line("MB479.28")).toBe(0);
      expect(homeowner(`${year - 16}-12-31`).line("MB479.28")).toBe(1400);

      const renter = (date: string) =>
        evaluate(SINGLE, year, (input) => {
          birthDate(date)(input);
          Object.assign(input.answers.p1!, { hasRentedHome: true, rentPaid: "6000", rentMonths: "12" });
        }).p1;
      expect(renter(`${year - 15}-01-01`).line("MB479.39")).toBe(0);
      expect(renter(`${year - 16}-12-31`).line("MB479.39")).toBeGreaterThan(0);
    });
  }
});

describe("the printed Form MB479's personal tax credit rows (2025)", () => {
  // MB479 prints in 2025 only (2026 lists it as not out yet). A renter's MB479 prints for the renters credit; lines 8 to
  // 18 work out line 19, so they print only where line 19 is claimed, or the form would show 195 less 100 and no line 19.
  const ROWS = ["8", "9", "10", "11", "60900", "12", "13", "14", "15", "16", "17", "18", "19", "39"];
  const printed = (date: string) => {
    const rules = rulesFor("ca", 2025)!;
    const input = structuredClone(SINGLE);
    input.year = 2025;
    input.people[0]!.birthDate = date;
    Object.assign(input.answers.p1!, { hasRentedHome: true, rentPaid: "6000", rentMonths: "12" });
    const evaluation = new Evaluation(rules, input);
    const form = fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1")).find((each) => each.form.id === "MB479")!;
    return Object.fromEntries(ROWS.map((key) => [key, form.amounts.find((amount) => amount.key === key)?.value.toString() ?? null]));
  };

  it("leaves lines 8 to 19 blank for a renter of 17 with no spouse, child or home, and fills them in at 19", () => {
    const blank = Object.fromEntries(ROWS.map((key) => [key, null]));
    expect(printed("2008-03-14")).toEqual({ ...blank, "39": "574.92" });
    expect(printed("2006-03-14")).toEqual({ ...blank, "17": "195", "18": "100", "19": "95", "39": "574.92" });
  });
});
