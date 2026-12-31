import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// Manitoba's family tax benefit (Schedule MB428-A) and personal tax credit (Form MB479) count an infirm dependant 18 or
// older (line 8, line 15) only when an amount is claimed for them on line 58200 of a Form MB428, which a spouse in another
// province or territory doesn't file (The Income Tax Act (Manitoba) 4.6(16.1)(c), 5.7(2)(c)); line 7 and line 14 count
// the spouse's disabled dependants only from a Form MB428 too. A dependant who turned 18 is counted on line 9 (line 16)
// or, as the adult named for line 58200, on line 8 (line 15), never both (4.6(16.1)(b), 5.7(2)(d)): Personal info asks
// (mbInfirmDependantIsThisChild). The people of the ca-2026/mb-*infirm* cases (figures, SUG-13287 §1; SUG-13446).
// Fictional people.

const SINGLE = goldenInput("ca-2026/mb-infirm-dependant-income-over-58200-limit"); // Dana, $24,000; brother Lee, $10,000
const COUPLE = goldenInput("ca-2026/mb-couple-infirm-dependant-income-over-58200-limit"); // Avery $40,000, Rowan $25,000
const CONTROL = goldenInput("ca-2026/mb-infirm-dependant-elsewhere-control"); // Sam, $40,000; aunt Pat, $5,000
const KIT = goldenInput("ca-2026/mb-couple-infirm-child-turned-18-named-for-58200"); // Avery and Rowan; Kit, 18, named by Rowan
const QUESTION = "mbInfirmDependantIsThisChild";

/** A birth date written for 2026, moved to the same age at the end of `year`. */
const born = (date: string, year: number) => `${Number(date.slice(0, 4)) + year - 2026}${date.slice(4)}`;

function evaluate(base: EngineInput, change: (input: EngineInput) => void = () => {}, year = 2026) {
  const input = structuredClone(base);
  input.year = year;
  input.people = input.people.map((person) => ({ ...person, birthDate: born(person.birthDate, year) }));
  input.family.dependants = input.family.dependants.map((dependant) => ({ ...dependant, birthDate: born(dependant.birthDate, year) }));
  change(input);
  const evaluation = new Evaluation(rulesFor("ca", year)!, input);
  const result = evaluation.result();
  const of = (personId: string) => ({
    line: (id: string) => {
      const value = evaluation.line(personId, id).value;
      return value === null ? null : Number(value);
    },
    status: (id: string) => evaluation.line(personId, id).status,
    unhandled: result.people.find((person) => person.personId === personId)!.unhandled,
  });
  const dependant = (id: string) => {
    const found = result.dependants.find((each) => each.dependantId === id);
    return { asked: found?.questions ?? [], missing: (found?.missing ?? []).map((each) => each.question) };
  };
  return {
    get p1() {
      return of("p1");
    },
    get p2() {
      return of("p2");
    },
    dependant,
  };
}

/** The answers that name an adult relative with an impairment on Credits. */
const names = (income: string) => ({ hasInfirmDependant: true, infirmDependants: "1", infirmDependantIncome: income, infirmDependantHome: "elsewhere" });

describe("Manitoba's line 8 and MB479 line 15 count a dependant claimed on line 58200 (2025 and 2026)", () => {
  for (const year of [2025, 2026]) {
    it(`counts a dependant whose net income is $8,719.99, and not one whose net income is $8,720 (${year})`, () => {
      const under = evaluate(SINGLE, (input) => (input.answers.p1!.infirmDependantIncome = "8719.99"), year).p1;
      expect(under.line("MB428.17")).toBe(0.01);
      expect(under.line("MB.infirmDependants")).toBe(1);
      expect(under.line("MB428A.8")).toBe(2752);
      expect(under.line("MB479.15")).toBe(62);
      const at = evaluate(SINGLE, (input) => (input.answers.p1!.infirmDependantIncome = "8720"), year).p1;
      expect(at.line("MB428.17")).toBe(0);
      expect(at.line("MB.infirmDependants")).toBe(0);
      expect(at.line("MB428A.8")).toBe(0);
      expect(at.line("MB479.15")).toBe(0);
      expect(at.unhandled).toEqual([]);
    });

    it(`counts 1 for a couple who each name a different relative when only one has line 58200 above $0 (${year})`, () => {
      // Rowan's sister has $9,000 (line 58200 $0); Avery names an uncle with $5,000 (line 58200 $3,605).
      const { p1: avery, p2: rowan } = evaluate(COUPLE, (input) => Object.assign(input.answers.p1!, names("5000")), year);
      expect(avery.line("MB428.17")).toBe(3605);
      expect(rowan.line("MB428.17")).toBe(0);
      expect(avery.line("MB.infirmDependants")).toBe(1);
      expect(rowan.line("MB.infirmDependants")).toBe(1);
      // Avery, with the higher net income, claims the family tax benefit and the personal tax credit.
      expect(avery.line("MB428A.8")).toBe(2752);
      expect(rowan.line("MB428A.8")).toBe(0);
      expect(avery.line("MB479.15")).toBe(62);
      // Both above $0: 2.
      const both = evaluate(COUPLE, (input) => {
        Object.assign(input.answers.p1!, names("5000"));
        input.answers.p2!.infirmDependantIncome = "3000";
      }, year).p1;
      expect(both.line("MB.infirmDependants")).toBe(2);
      expect(both.line("MB428A.8")).toBe(5504);
    });

    it(`counts neither the infirm dependant nor the disabled dependants of a spouse in another province (${year})`, () => {
      // Rowan's relative has $3,000 (line 58200 would be $3,605) and Rowan claims a dependant's disability amount.
      const disabled = { hasDisabledDependant: true, disabledChildren: "0", disabledAdults: "1", disabledChildCare: "0" };
      const spouseIn = (province: string) =>
        evaluate(COUPLE, (input) => {
          input.people[1]!.province = province;
          Object.assign(input.answers.p2!, { infirmDependantIncome: "3000" }, disabled);
        }, year).p1;
      const manitoba = spouseIn("MB");
      expect(manitoba.line("MB.infirmDependants")).toBe(1);
      expect(manitoba.line("MB428A.8")).toBe(2752);
      expect(manitoba.line("MB479.15")).toBe(62);
      expect(manitoba.line("MB.disabledDependants")).toBe(1);
      expect(manitoba.line("MB428A.7")).toBe(2752);
      expect(manitoba.line("MB479.14")).toBe(113);
      const ontario = spouseIn("ON");
      expect(ontario.line("MB.infirmDependants")).toBe(0);
      expect(ontario.line("MB428A.8")).toBe(0);
      expect(ontario.line("MB479.15")).toBe(0);
      expect(ontario.line("MB.disabledDependants")).toBe(0);
      expect(ontario.line("MB428A.7")).toBe(0);
      expect(ontario.line("MB479.14")).toBe(0);
      expect(ontario.unhandled).toEqual([]);
    });
  }

  it("keeps the control's line 8 and line 15", () => {
    const sam = evaluate(CONTROL).p1;
    expect(sam.line("MB.infirmDependants")).toBe(1);
    expect(sam.line("MB428A.8")).toBe(2752);
    expect(sam.line("MB479.15")).toBe(62);
  });
});

describe("a dependant who turned 18, asked whether they are the adult named for line 58200 (2025 and 2026)", () => {
  /** A second dependant who turned 18 in the year, as Kit did. */
  const jules = (answers: Record<string, boolean>) => (input: EngineInput) =>
    input.family.dependants.push({ id: "d2", name: "Jules Lindqvist", birthDate: born("2008-11-02", input.year), answers });
  const answer = (value: boolean | undefined) => (input: EngineInput) => {
    input.family.dependants[0]!.answers = value === undefined ? {} : { [QUESTION]: value };
  };

  for (const year of [2025, 2026]) {
    it(`takes them out of line 9 and MB479 line 16 on a yes, keeps them on a no, and waits for an answer (${year})`, () => {
      const yes = evaluate(KIT, answer(true), year);
      expect(yes.dependant("d1").asked).toEqual([QUESTION]);
      expect(yes.p1.line("MB.children")).toBe(0);
      expect(yes.p1.line("MB428A.8")).toBe(2752);
      expect(yes.p1.line("MB428A.9")).toBe(0);
      expect(yes.p1.line("MB479.15")).toBe(62);
      expect(yes.p1.line("MB479.16")).toBe(0);
      expect(yes.p2.line("MB.children")).toBe(0);
      expect(yes.p2.line("MB479.16")).toBe(0);
      expect(yes.p1.unhandled).toEqual([]);

      const no = evaluate(KIT, answer(false), year);
      expect(no.p1.line("MB.children")).toBe(1);
      expect(no.p1.line("MB428A.8")).toBe(2752);
      expect(no.p1.line("MB428A.9")).toBe(2752);
      expect(no.p1.line("MB479.16")).toBe(26);
      expect(no.p2.line("MB479.16")).toBe(26);
      // $2,752 more family tax benefit at 10.8%, to the cent of each rounding (the golden case's Manitoba tax is $2,175.81).
      expect(yes.p1.line("MB428.65")! - no.p1.line("MB428.65")!).toBeCloseTo(297.21, 2);

      const unanswered = evaluate(KIT, answer(undefined), year);
      expect(unanswered.dependant("d1").missing).toEqual([QUESTION]);
      expect(unanswered.p1.status("MB.children")).toBe("missing");
      expect(unanswered.p1.status("MB428A.9")).toBe("missing");
      expect(unanswered.p1.status("MB428.65")).toBe("missing");
      expect(unanswered.p1.status("MB479.16")).toBe("missing");
    });

    it(`counts each candidate's own answer, and no more yeses than line 8 counts (${year})`, () => {
      const oneYes = evaluate(KIT, jules({ [QUESTION]: false }), year).p1;
      expect(oneYes.line("MB.children")).toBe(1);
      expect(oneYes.line("MB428A.9")).toBe(2752);
      // Two yeses with one dependant on line 8: only one comes off line 9.
      const bothYes = evaluate(KIT, jules({ [QUESTION]: true }), year).p1;
      expect(bothYes.line("MB.infirmDependants")).toBe(1);
      expect(bothYes.line("MBX.named")).toBe(2);
      expect(bothYes.line("MB.children")).toBe(1);
      expect(bothYes.line("MB428A.9")).toBe(2752);
      // Each spouse names one with line 58200 above $0: both come off.
      const twoNamed = evaluate(KIT, (input) => {
        jules({ [QUESTION]: true })(input);
        Object.assign(input.answers.p1!, names("2000"));
      }, year).p1;
      expect(twoNamed.line("MB.infirmDependants")).toBe(2);
      expect(twoNamed.line("MB428A.8")).toBe(5504);
      expect(twoNamed.line("MB.children")).toBe(0);
      expect(twoNamed.line("MB428A.9")).toBe(0);
    });

    it(`asks whichever spouse named the relative, on the person preparing's Personal info (${year})`, () => {
      // Avery, the person preparing, names Kit instead of Rowan.
      const { p1: avery, p2: rowan, dependant } = evaluate(KIT, (input) => {
        Object.assign(input.answers.p1!, names("3000"));
        Object.assign(input.answers.p2!, { hasInfirmDependant: false });
      }, year);
      expect(dependant("d1").asked).toEqual([QUESTION]);
      expect(avery.line("MB428.17")).toBe(3605);
      expect(rowan.line("MB428.17")).toBe(0);
      expect(avery.line("MB.children")).toBe(0);
      expect(avery.line("MB428A.8")).toBe(2752);
      expect(avery.line("MB428A.9")).toBe(0);
    });

    it(`doesn't ask when no amount is claimed on line 58200, or no dependant turned 18 (${year})`, () => {
      // Rowan's relative has $9,000: line 58200 is $0, so line 8 counts no one, and Kit stays on line 9.
      const over = evaluate(KIT, (input) => (input.answers.p2!.infirmDependantIncome = "9000"), year);
      expect(over.p1.line("MB.infirmDependants")).toBe(0);
      expect(over.dependant("d1").asked).not.toContain(QUESTION);
      expect(over.p1.line("MB.children")).toBe(1);
      expect(over.p1.line("MB428A.9")).toBe(2752);
      // Kit is 17 at the end of the year: line 8 counts only someone 18 or older, so Kit isn't the relative.
      const seventeen = evaluate(KIT, (input) => (input.family.dependants[0]!.birthDate = `${year - 17}-03-15`), year);
      expect(seventeen.dependant("d1").asked).not.toContain(QUESTION);
      expect(seventeen.p1.line("MB.children")).toBe(1);
      // Kit is 19: line 9 doesn't count them.
      const nineteen = evaluate(KIT, (input) => (input.family.dependants[0]!.birthDate = `${year - 19}-03-15`), year);
      expect(nineteen.dependant("d1").asked).not.toContain(QUESTION);
      expect(nineteen.p1.line("MB.children")).toBe(0);
    });

    it(`doesn't ask about the eligible dependant claimed on line 58160, whom line 9 leaves out already (${year})`, () => {
      // Sam, single, names their aunt Pat for line 58200 and claims line 30400 (and 58160) for Kit, who turned 18.
      const kit = { id: "d1", name: "Kit Okafor", birthDate: "2008-03-15" };
      const claimed = (eligibleDependantInYear: boolean) =>
        evaluate(CONTROL, (input) => {
          input.family.dependants = [{ ...kit, birthDate: born(kit.birthDate, year) }];
          Object.assign(input.answers.p1!, { eligibleDependantInYear, dependantNetIncome: "0", hasSupportPaid: false });
        }, year);
      const ed = claimed(true);
      expect(ed.p1.line("MB428.16")).toBeGreaterThan(0);
      expect(ed.p1.line("MB.eligibleDependantOut")).toBe(1);
      expect(ed.dependant("d1").asked).not.toContain(QUESTION);
      expect(ed.p1.line("MB.children")).toBe(0);
      expect(ed.p1.unhandled).toEqual([]);
      // Not claimed for Kit: Kit is on line 9, and asked about.
      const notEd = claimed(false);
      expect(notEd.p1.line("MB.eligibleDependantOut")).toBe(0);
      expect(notEd.dependant("d1").missing).toEqual([QUESTION]);

      // Rowan, married to Avery in the year, claims line 30400 (and 58160) for Kit: Rowan's eligible dependant.
      const spouse = evaluate(KIT, (input) => {
        input.family.dependants[0]!.answers = {};
        Object.assign(input.answers.p2!, { maritalChangeInYear: true, eligibleDependantInYear: true, dependantNetIncome: "0", hasSupportPaid: false });
      }, year);
      expect(spouse.p2.line("MB428.16")).toBeGreaterThan(0);
      expect(spouse.p1.line("MB.eligibleDependantOut")).toBe(2);
      expect(spouse.dependant("d1").asked).not.toContain(QUESTION);
      expect(spouse.p1.line("MB.children")).toBe(0);
    });

    it(`asks on a couple in two provinces only for the Manitoba return's line 58200 (${year})`, () => {
      const province = (p1: string, p2: string) => (input: EngineInput) => {
        input.people[0]!.province = p1;
        input.people[1]!.province = p2;
      };
      // Avery, the person preparing, lives in Ontario; Rowan, in Manitoba, names Kit: Rowan's return claims line 9 and
      // line 8, and the question is asked on Avery's Personal info, where Kit is.
      const ontarioPreparer = evaluate(KIT, province("ON", "MB"), year);
      expect(ontarioPreparer.p1.line("MB.infirmAsked")).toBe(1);
      expect(ontarioPreparer.dependant("d1").asked).toEqual([QUESTION]);
      expect(ontarioPreparer.p2.line("MB.higherIncome")).toBe(1);
      expect(ontarioPreparer.p2.line("MB.infirmDependants")).toBe(1);
      expect(ontarioPreparer.p2.line("MB428A.8")).toBe(2752);
      expect(ontarioPreparer.p2.line("MB.children")).toBe(0);
      expect(ontarioPreparer.p2.line("MB428A.9")).toBe(0);
      expect(ontarioPreparer.p2.line("MB479.16")).toBe(0);
      const ontarioPreparerNo = evaluate(KIT, (input) => {
        province("ON", "MB")(input);
        input.family.dependants[0]!.answers = { [QUESTION]: false };
      }, year);
      expect(ontarioPreparerNo.p2.line("MB428A.9")).toBe(2752);

      // Avery lives in Manitoba; Rowan, in Ontario, names Kit for Ontario's line 58200, not Manitoba's: Avery's line 8
      // counts no one, so nothing is asked and Kit stays on line 9.
      const ontarioSpouse = evaluate(KIT, (input) => {
        province("MB", "ON")(input);
        input.family.dependants[0]!.answers = {};
      }, year);
      expect(ontarioSpouse.p1.line("MB.infirmAsked")).toBe(0);
      expect(ontarioSpouse.p1.line("MB.infirmDependants")).toBe(0);
      expect(ontarioSpouse.dependant("d1").asked).not.toContain(QUESTION);
      expect(ontarioSpouse.p1.line("MB.children")).toBe(1);
      expect(ontarioSpouse.p1.line("MB428A.9")).toBe(2752);

      // Avery, in Manitoba, names Kit instead, and Rowan, in Ontario, claims line 30400 for Kit: Rowan files no MB428, so
      // line 9 doesn't take Kit out as an eligible dependant, and the question is asked.
      const ontarioEligibleDependant = evaluate(KIT, (input) => {
        province("MB", "ON")(input);
        Object.assign(input.answers.p1!, names("3000"));
        Object.assign(input.answers.p2!, { hasInfirmDependant: false, maritalChangeInYear: true, eligibleDependantInYear: true, dependantNetIncome: "0", hasSupportPaid: false });
      }, year);
      expect(ontarioEligibleDependant.p2.line("T1.30400")).toBeGreaterThan(0);
      expect(ontarioEligibleDependant.p1.line("MB.eligibleDependantOut")).toBe(0);
      expect(ontarioEligibleDependant.dependant("d1").asked).toContain(QUESTION);
      expect(ontarioEligibleDependant.p1.line("MB428A.8")).toBe(2752);
      expect(ontarioEligibleDependant.p1.line("MB.children")).toBe(0);
    });

    it(`gives MB479 line 16 the same count on the return that claims the personal tax credit, when it isn't the one claiming line 9 (${year})`, () => {
      // Avery, 71 and with the disability amount, has the higher net income and claims line 9, but transfers amounts to
      // Rowan on Schedule MB(S2): Rowan claims the personal tax credit for both (MB.claimsPersonalCredit).
      const low = (kitAnswer: boolean) =>
        evaluate(KIT, (input) => {
          input.people[0]!.birthDate = born("1955-04-02", year);
          input.answers.p1!.hasDisability = true;
          input.slips = [
            { id: "s1", person: "p1", type: "T4", issuer: "Assiniboine Freight Ltd.", boxes: { "14": "16000", "16": "0", "18": "260.80", "24": "16000.00", "26": "0" } },
            { id: "s2", person: "p2", type: "T4", issuer: "Gimli Marina Inc.", boxes: { "14": "12000", "16": "505.75", "18": "195.60", "24": "12000.00", "26": "12000.00" } },
          ];
          input.family.dependants[0]!.answers = { [QUESTION]: kitAnswer };
        }, year);
      const yes = low(true);
      expect(yes.p1.line("MB.higherIncome")).toBe(1);
      expect(yes.p1.line("MB.claimsPersonalCredit")).toBe(0);
      expect(yes.p2.line("MB.claimsPersonalCredit")).toBe(1);
      expect(yes.p1.line("MB428A.9")).toBe(0);
      expect(yes.p2.line("MB479.16")).toBe(0);
      const no = low(false);
      expect(no.p1.line("MB428A.9")).toBe(2752);
      expect(no.p2.line("MB479.16")).toBe(26);
      expect(no.p2.line("MB479.19")! - yes.p2.line("MB479.19")!).toBe(26);
      expect(yes.p2.line("MB479.19")).toBeGreaterThan(0);
      expect(yes.p1.unhandled).toEqual([]);
      expect(yes.p2.unhandled).toEqual([]);
    });
  }
});

describe("the question about an adult relative with an impairment", () => {
  it("says who must be resident in Canada, and that only one of a couple names them, with each year's income limit", () => {
    const help = (year: number) => rulesFor("ca", year)!.questions.get("hasInfirmDependant")!.help!;
    for (const [year, limit] of [[2025, "$28,798"], [2026, "$29,374"]] as const) {
      expect(help(year), String(year)).toContain(`with a net income under ${limit}, other than the dependant you claim the amount for an eligible dependant for.`);
      expect(help(year), String(year)).toContain(
        `A relative other than your (or your spouse's or partner's) child or grandchild must have been resident in Canada at some time in ${year}.`,
      );
      expect(help(year), String(year)).toContain(
        "If your spouse or partner also supports them, only one of you names them here: this app doesn't split the claim between you.",
      );
    }
  });

  it("asks about a dependant who turned 18 with a yes or a no and no default, on Personal info", () => {
    for (const year of [2025, 2026]) {
      const question = rulesFor("ca", year)!.questions.get(QUESTION)!;
      expect(question).toMatchObject({ type: "boolean", module: "about", dependant: true });
      expect(question.default).toBeUndefined();
      expect(question.ask).toBe("They are the adult relative with an impairment you or your spouse named for Manitoba's amount for infirm dependants (line 58200)");
      // A yes takes them off line 9 even when line 8 doesn't count them, so the help says when it is yes: a couple can each
      // name a relative, one with line 58200 at $0 (their net income reached $8,720) or named by a spouse in another
      // province, while line 8 counts the other.
      expect(question.help, String(year)).toContain(
        `Answer yes if this dependant is the relative with an impairment that you or your spouse or partner named on Credits while living in Manitoba on December 31, and Manitoba's amount for infirm dependants (line 58200) is above $0 for them: it is $0 once their net income reaches $8,720, or less if the one of you who names them lived in Canada for only part of ${year}.`,
      );
      expect(question.help, String(year)).toContain("Answer no if it is someone else, or if that amount is $0: line 9 then counts them as a child.");
    }
  });
});
