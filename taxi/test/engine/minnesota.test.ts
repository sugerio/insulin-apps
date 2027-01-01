import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { byHandAmount, byHandList, byHandSheets, byHandWhere, byHandWrite } from "../../src/app/shared/engine/by-hand.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { decide } from "../../src/app/shared/engine/decide.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { balancesOf } from "../../src/app/shared/estimate.ts";
import { notesOf, printBlockers } from "../../src/app/shared/print.ts";
import type { Slip } from "../../src/app/shared/returns.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { stateNotes } from "../../src/app/server/lib/forms.ts";
import { goldenInput } from "../support/golden.ts";

// Minnesota's 2026 Form M1 (rules/us/2026/states/mn/, SUG-6875; figures SUG-9743): what it refuses, each refusal
// stopping the list; the app's choice of the 529 credit or subtraction, both ways and on a tie; who is asked what; and
// the cases of Taxi Lead's Virginia checklist (SUG-11002 item 4) that the golden cases don't hold. The amounts are the
// golden cases' (us-2026/mn-*); these start from them.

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

/** A golden case's slips with one W-2's wages (boxes 1 and 16) changed. */
function lowerWages(name: string, slipId: string, wages: string): InputSlip[] {
  return golden(name).slips.map((slip) => (slip.id === slipId ? { ...slip, boxes: { ...slip.boxes, "1": wages, "16": wages } } : slip)) as InputSlip[];
}

/** mn-cwfc-two-children-renter-k12 as a married person filing as head of household, with the spouse's return not here. */
function marriedHoh(answers: Record<string, string | boolean>): EngineInput {
  const input = golden("mn-cwfc-two-children-renter-k12");
  input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
  input.answers.p1 = { ...input.answers.p1, paidHalfOfHome: true, partnerNotMarried: false, qualifiedOvertime: "0", livedInCommunityState: false, legalSeparationApart: false, ...answers };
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

const unhandled = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!.unhandled;
const line = (input: EngineInput, id: string, personId = "p1") => new Evaluation(rules, input).line(personId, id).value?.toString();
const minnesotaQuestions = (ids: readonly string[]) => ids.filter((id) => /^mn[A-Z0-9]/.test(id));
const asked = (input: EngineInput, personId = "p1") => {
  const person = new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
  return minnesotaQuestions([...person.missing, ...person.estimates].map((each) => each.question));
};

/** What Finish says of p1's return: its notes and the state's. */
function finishSays(input: EngineInput): string[] {
  const evaluation = new Evaluation(rules, input);
  const minnesota = rules.states.find((state) => state.code === "MN")!;
  return [...notesOf(rules, evaluation, "p1", "finish"), ...stateNotes(minnesota, (id) => evaluation.line("p1", id).value)];
}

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

describe("Minnesota's 2026 Form M1", () => {
  it("is prepared for a full-year resident beside the federal return, with its own balance", () => {
    const evaluation = new Evaluation(rules, golden("mn-single-renter"));
    const person = evaluation.result().people[0]!;
    expect(balancesOf(rules, person.lines).map((balance) => [balance.name, balance.refund.value, balance.owing.value])).toEqual([
      ["Federal", expect.any(String), expect.any(String)],
      ["Minnesota", "1220", "0"],
    ]);
    expect(blockers(golden("mn-single-renter")).p1).toEqual([]);
    // A Florida resident with the same W-2 gets no Form M1, and isn't asked Minnesota's questions.
    const florida = golden("mn-single-renter");
    florida.people[0]!.province = "FL";
    for (const id of Object.keys(florida.answers.p1!)) if (/^mn[A-Z0-9]/.test(id)) delete florida.answers.p1![id];
    florida.slips = florida.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "15": "FL", "17": "0" } } : slip));
    const elsewhere = new Evaluation(rules, florida).result().people[0]!;
    expect(elsewhere.lines.some((each) => each.id.startsWith("MN"))).toBe(false);
    expect(asked(florida)).toEqual([]);
  });

  describe("refuses, and stops the list,", () => {
    const cases: [string, EngineInput, string][] = [
      [
        "another Minnesota addition (R-MN1)",
        changed("mn-single-renter", { answers: { p1: { mnOtherAdditions: true } } }),
        "You have a Minnesota addition to income Taxi doesn't work out (on Schedule M1M, lines 3 to 9, or Schedule M1MB), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "a spouse's other Minnesota addition on a joint return (R-MN1)",
        changed("mn-joint-children-k12-529", { answers: { p2: { mnOtherAdditions: true } } }),
        "Your spouse has a Minnesota addition to income Taxi doesn't work out (on Schedule M1M, lines 3 to 9, or Schedule M1MB), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "another Minnesota subtraction (R-MN2)",
        changed("mn-single-renter", { answers: { p1: { mnOtherSubtractions: true } } }),
        "You have a Minnesota subtraction from income Taxi doesn't work out (on Schedule M1M or Schedule M1MB), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "another Minnesota credit (R-MN3)",
        changed("mn-single-renter", { answers: { p1: { mnOtherCredits: true } } }),
        "You claim a Minnesota credit Taxi doesn't work out (on Schedule M1C lines 5 to 18, or Schedule M1REF lines 6 to 13), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "an itemized deduction Schedule M1SA's other lines hold (R-MN4)",
        changed("mn-amt-itemizer", { answers: { p1: { mnOtherDeductions: true } } }),
        "You have a Minnesota itemized deduction Taxi doesn't work out (investment interest, a gift carryover, casualty losses on Schedule M1CAT, employee expenses on Schedule M1UE, or other miscellaneous deductions), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "advance payments of the child tax credit (R-MN5)",
        changed("mn-hoh-two-children-k12-renter", { answers: { p1: { mnAdvanceCtc: true } } }),
        "You received advance payments of your 2026 Minnesota child tax credit: Taxi doesn't reconcile them on Schedule M1CWFC (lines A to C and 17 to 27), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "rent paid by Medical Assistance, a care facility, or spouses apart (R-MN7)",
        changed("mn-single-renter", { answers: { p1: { mnRentSpecial: true } } }),
        "Your renter's credit needs a part of Schedule M1RENT Taxi doesn't work out (rent paid by Medical Assistance on line A of your CRP, a care facility, or, filing jointly, spouses who didn't live in one rental unit all year), so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "a married person's renter's credit on a separate return, the spouses having lived together (the Virginia checklist, item 2)",
        changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "12000", mnRentSpecial: false, mnLivedApartAllYear: false } }, slips: lowerWages("mn-married-filing-separately", "p1-w2-0", "40000") }),
        "Married and not filing jointly, your renter's credit (Schedule M1RENT) counts your spouse's income for the time you lived together, which Taxi doesn't work out, so Taxi doesn't prepare your Minnesota Form M1",
      ],
      [
        "someone under 65 who is disabled, under Schedule M1R's limit (R-MN8)",
        changed("mn-itin-filer-cwfc", { answers: { p1: { mnDisabled: true } } }),
        "Schedule M1R may give a subtraction to someone under 65 who is permanently and totally disabled and receives federally taxable disability income, which Taxi doesn't work out",
      ],
      [
        "private activity bond interest with other states' bond interest (R-MN9)",
        changed("mn-amt-private-activity-bonds", { answers: { p1: { mnExemptInterestNotAdded: "0" } } }),
        "You have private activity bond interest and other states' bond interest: Taxi doesn't split them for Minnesota's alternative minimum tax (Schedule M1MT, line 5)",
      ],
      [
        "military retirement pay with the credit for past military service (R-MN10)",
        changed("mn-military-retirement", {
          answers: { p1: { mnPastMilitary: true } },
          slips: golden("mn-military-retirement").slips.filter((slip) => slip.type === "R"),
        }),
        "You can claim Minnesota's subtraction for military retirement pay or the credit for past military service, not both: Taxi doesn't compare them",
      ],
      [
        "net investment income over $1,000,000 (R-MN11)",
        changed("mn-single-renter", { add: [{ id: "p1-int-1", person: "p1", type: "INT", issuer: "Big Bank", boxes: { "1": "1200000" } }] }),
        "Your net investment income is over $1,000,000: Minnesota's net investment income tax (Schedule NIIT) isn't worked out by Taxi",
      ],
    ];
    for (const [name, input, message] of cases) {
      it(name, () => {
        expect(unhandled(input)).toContain(message);
        expect(blockers(input).p1).toContain(message);
        expect(new Evaluation(rules, input).result().people[0]!.lines.find((each) => each.id === "MN1.24")!.value).toBeNull();
      });
    }

    it("and a Canadian province's tax on a full-year resident's income from Canada (R-MN6), which the federal return takes", () => {
      // The US return asks each adult in a state about their income from Canada (hasForeignIncomeOrFunds, SUG-11455), so
      // a Minnesota resident's Canadian wages reach federal AGI and Form M1, line 1, and mnCanadaProvinceTax is asked.
      const canadian = {
        hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianWages: "5000", canadianInterest: "0", canadianDividends: "0",
        canadianQualifiedDividends: "0", canadianWagesTax: "0", canadianInvestmentTax: "0", hasCanadianFunds: false, hasCanadianPension: false,
        canadianWagesWorkInUs: "no", claimForeignExclusion: false, hasOtherForeignIncome: false, w2WagesWorkInCanada: "0",
      };
      const base = golden("mn-single-renter");
      delete base.answers.p1!.mnCanadaProvinceTax;
      const unanswered = changed("mn-single-renter", { answers: { p1: canadian } });
      delete unanswered.answers.p1!.mnCanadaProvinceTax;
      expect(asked(unanswered)).toContain("mnCanadaProvinceTax");
      const untaxed = changed("mn-single-renter", { answers: { p1: { ...canadian, mnCanadaProvinceTax: false } } });
      expect(blockers(untaxed).p1).toEqual([]);
      expect(line(untaxed, "MN1.1")).toBe(String(Number(line(base, "MN1.1")) + 5000));
      expect(line(untaxed, "MNSCOPE.canada")).toBe("0");
      const taxed = changed("mn-single-renter", { answers: { p1: { ...canadian, canadianWagesTax: "900", mnCanadaProvinceTax: true } } });
      expect(unhandled(taxed)).toContain("A Canadian province or territory taxed some of your income: Minnesota gives a credit for it on Schedule M1CR, which Taxi doesn't prepare");
      // Without the gate's Yes there is no income from Canada, and the question isn't asked.
      expect(asked(base)).not.toContain("mnCanadaProvinceTax");
    });

    it("and asks it of someone whose U.S. employer paid them for work done in Canada (R-MN6), a spouse on a joint return too", () => {
      // A Form W-2's wages for days worked in Canada are income from Canada as well (US.ownGeneralForeign), which the
      // province where the work was done taxes.
      const workInCanada = {
        hasForeignIncomeOrFunds: true, hasCanadianIncome: true, canadianWages: "0", canadianInterest: "0", canadianDividends: "0",
        canadianQualifiedDividends: "0", canadianWagesTax: "900", canadianInvestmentTax: "0", hasCanadianFunds: false, hasCanadianPension: false,
        claimForeignExclusion: false, hasOtherForeignIncome: false, w2WagesWorkInCanada: "5000",
      };
      const unanswered = changed("mn-single-renter", { answers: { p1: workInCanada } });
      delete unanswered.answers.p1!.mnCanadaProvinceTax;
      expect(asked(unanswered)).toContain("mnCanadaProvinceTax");
      const message = "A Canadian province or territory taxed some of your income: Minnesota gives a credit for it on Schedule M1CR, which Taxi doesn't prepare";
      const taxed = changed("mn-single-renter", { answers: { p1: { ...workInCanada, mnCanadaProvinceTax: true } } });
      expect(unhandled(taxed)).toContain(message);
      expect(blockers(taxed).p1).toContain(message);
      const spouse = changed("mn-joint-children-k12-529", { answers: { p2: { ...workInCanada, mnCanadaProvinceTax: true } } });
      expect(unhandled(spouse)).toContain(
        "A Canadian province or territory taxed some of your spouse's income: Minnesota gives a credit for it on Schedule M1CR, which Taxi doesn't prepare",
      );
    });
  });

  it("refuses a renter's credit it doesn't work out where household income leaves room for one", () => {
    // Single with $140,000 of wages: household income is the return's own, over the credit's $79,330 limit, so R-MN7
    // isn't read and the return is prepared.
    const high = changed("mn-single-renter", { answers: { p1: { mnCrpRent: "18000", mnRentSpecial: true } }, slips: lowerWages("mn-single-renter", "p1-w2-0", "140000") });
    delete high.answers.p1!.mnRentSpecial;
    expect(asked(high)).not.toContain("mnRentSpecial");
    high.answers.p1!.mnRentSpecial = true;
    expect(unhandled(high)).toEqual([]);
    expect(line(high, "MNRENT.13")).toBe("0");
    // With $40,000 of wages the credit is within reach: refused.
    expect(unhandled(changed("mn-single-renter", { answers: { p1: { mnCrpRent: "18000", mnRentSpecial: true } } })).join(" ")).toMatch(/renter's credit/);
  });

  it("asks about rent at any AGI on a joint return: spouses who didn't live in one rental unit count one spouse's income", () => {
    // M1RENT p. 2: filing jointly and living apart, line 1 is the renting spouse's income. $120,000 of joint AGI with a
    // renter's $30,000 and three dependants is $9,330 of household income and $1,733 of credit, which Taxi doesn't work
    // out (R-MN7): refused, where the joint AGI alone would have given $0 (SUG-11514 R1).
    const swapped = golden("mn-joint-children-k12-529").slips.map((slip) => ({ ...slip, person: slip.person === "p1" ? "p2" : "p1" })) as InputSlip[];
    const joint = changed("mn-joint-children-k12-529", { answers: { p1: { mnCrpRent: "12000", mnRentSpecial: true } }, slips: swapped });
    expect(line(joint, "MN1.1")).toBe("120000");
    expect(unhandled(joint).join(" ")).toMatch(/^Your renter's credit needs a part of Schedule M1RENT/);
    const unanswered = golden("mn-joint-children-k12-529");
    delete unanswered.answers.p1!.mnCrpRent;
    expect(asked(unanswered)).toContain("mnCrpRent");
  });

  it("refuses a renter's credit of someone divorced or separated in the year who lived with the spouse for part of it", () => {
    // M1RENT p. 3: only one of them claims the rent for the time they were married and living together, with both
    // incomes (SUG-11514 R2). Lived apart, their own income: the golden case's $899.
    const divorced = (answer?: boolean) => {
      const input = changed("mn-single-renter", answer === undefined ? {} : { answers: { p1: { mnRentFormerSpouse: answer } } });
      input.family = { ...input.family, maritalStatus: "divorced" };
      if (answer === undefined) delete input.answers.p1!.mnRentFormerSpouse;
      return input;
    };
    expect(asked(divorced())).toContain("mnRentFormerSpouse");
    expect(unhandled(divorced(true)).join(" ")).toMatch(/^Divorced or separated in 2026 from a spouse you lived with/);
    expect(unhandled(divorced(false))).toEqual([]);
    expect(line(divorced(false), "MNRENT.13")).toBe("899");
    const separated = changed("mn-single-renter", { answers: { p1: { mnRentFormerSpouse: true } } });
    separated.family = { ...separated.family, maritalStatus: "separated" };
    expect(unhandled(separated).join(" ")).toMatch(/^Divorced or separated in 2026/);
    // Married filing separately and apart all year from the spouse: an earlier marriage may have ended in the year (with
    // the spouse for part of the year, the married refusal stands).
    const remarried = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "12000", mnLivedApartAllYear: true } }, slips: lowerWages("mn-married-filing-separately", "p1-w2-0", "52000") });
    delete remarried.answers.p1!.mnRentFormerSpouse;
    expect(asked(remarried)).toContain("mnRentFormerSpouse");
    remarried.answers.p1!.mnRentFormerSpouse = true;
    expect(unhandled(remarried).join(" ")).toMatch(/^Divorced or separated in 2026/);
    // Never married, or with no rent: not asked.
    const single = golden("mn-single-renter");
    delete single.answers.p1!.mnRentFormerSpouse;
    expect(asked(single)).not.toContain("mnRentFormerSpouse");
    const noRent = divorced();
    noRent.answers.p1!.mnCrpRent = "0";
    expect(asked(noRent)).not.toContain("mnRentFormerSpouse");
  });

  it("refuses a renter's credit of someone who owned and lived in a home on January 2 of the next year", () => {
    // M1RENT p. 3: then only the income received while a renter counts (SUG-11514 R3). Asked of every renter, at any AGI.
    expect(unhandled(changed("mn-single-renter", { answers: { p1: { mnRentHomeowner: true } } })).join(" ")).toMatch(/^Having rented in 2026 and owned and lived in your home on January 2, 2027/);
    expect(line(changed("mn-single-renter", { answers: { p1: { mnRentHomeowner: false } } }), "MNRENT.13")).toBe("899");
    const high = changed("mn-single-renter", { slips: lowerWages("mn-single-renter", "p1-w2-0", "140000") });
    delete high.answers.p1!.mnRentHomeowner;
    expect(asked(high)).toContain("mnRentHomeowner");
    const noRent = golden("mn-single-renter");
    noRent.answers.p1!.mnCrpRent = "0";
    delete noRent.answers.p1!.mnRentHomeowner;
    expect(asked(noRent)).not.toContain("mnRentHomeowner");
  });

  it("refuses a married head of household whose spouse lived in the home, a nonresident alien: Minnesota counts them as married", () => {
    // Head of household only through a nonresident-alien spouse (IRC 2(b)(2)(B)), married under 7703: no child and
    // working family credits (M1CWFC p. 3) or K-12 credit (290.0674 subd. 2(b)), and married filing separately's
    // amounts in places Taxi doesn't work out yet (SUG-11476 B1).
    const routeOne = marriedHoh({ livedApartLastSixMonths: false, spouseNonresidentAlien: true });
    expect(line(routeOne, "US.hoh")).toBe("1");
    expect(unhandled(routeOne).join(" ")).toMatch(/nonresident alien/);
    expect([line(routeOne, "MN.cwfc"), line(routeOne, "MN.k12Credit")]).toEqual(["0", "0"]);
    // Considered unmarried, having lived apart the last six months, all year with the renter's credit: the credits
    // stand.
    const routeTwo = marriedHoh({ livedApartLastSixMonths: true, spouseNonresidentAlien: false, mnLivedApartAllYear: true });
    expect(unhandled(routeTwo)).toEqual([]);
    expect([line(routeTwo, "MNCW.15"), line(routeTwo, "MNED.12"), line(routeTwo, "MNRENT.13")]).toEqual(["3988", "675", "1495"]);
  });

  it("asks a married filer not filing jointly whether the spouse is a nonresident alien only where the credits could apply", () => {
    // Without a qualifying child, the child and working family credits are 0 either way on a married return not filed
    // jointly, so the immigration-status question isn't asked for them.
    const alone = withoutSpouse("mn-married-filing-separately");
    delete alone.answers.p1!.spouseNonresidentAlien;
    const missing = new Evaluation(rules, alone).result().people.find((each) => each.personId === "p1")!.missing.map((each) => each.question);
    expect(missing).not.toContain("spouseNonresidentAlien");
  });

  it("gives a married renter not filing jointly their own renter's credit only if they lived apart all year", () => {
    // M1RENT p. 3: spouses filing separately who lived apart the entire year each claim on their own income; $12,000 of
    // rent and $52,000 of household income is $661 ([M1-I] p. 30). Living together for some of the year, the spouse's
    // income counts, whatever the filing status (290.0693 subd. 1(g)-(h)): refused (SUG-11476 B2).
    const wages = lowerWages("mn-married-filing-separately", "p1-w2-0", "52000");
    const apart = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "12000", mnRentSpecial: false, mnLivedApartAllYear: true } }, slips: wages });
    expect(unhandled(apart)).toEqual([]);
    expect(line(apart, "MNRENT.13")).toBe("661");
    const together = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "12000", mnRentSpecial: false, mnLivedApartAllYear: false } }, slips: wages });
    expect(unhandled(together).join(" ")).toMatch(/^Married and not filing jointly, your renter's credit/);
    expect(unhandled(marriedHoh({ livedApartLastSixMonths: true, spouseNonresidentAlien: false, mnLivedApartAllYear: false })).join(" ")).toMatch(/^Married and not filing jointly, your renter's credit/);
    // $82,000 of their own: over the $79,330 limit, but the spouse's income for the time together may be negative, so
    // the question is asked and living together refused all the same (SUG-11514 R1).
    const over = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "12000", mnRentSpecial: false } }, slips: lowerWages("mn-married-filing-separately", "p1-w2-0", "82000") });
    delete over.answers.p1!.mnLivedApartAllYear;
    expect(asked(over)).toContain("mnLivedApartAllYear");
    over.answers.p1!.mnLivedApartAllYear = false;
    expect(unhandled(over).join(" ")).toMatch(/^Married and not filing jointly, your renter's credit/);
  });

  it("refuses private activity bond interest that isn't all from Minnesota bonds (R-MN9): its AMT takes the others' out", () => {
    // M1MT's Worksheet for Line 5, step 2: the non-Minnesota bond interest in Form 6251 line 2g, the territories' too
    // (48 USC 745), which Taxi can't split (SUG-11476 B3).
    const bonds = golden("mn-amt-private-activity-bonds");
    expect(unhandled(bonds)).toEqual([]);
    delete bonds.answers.p1!.mnPrivateBondsMinnesota;
    expect(asked(bonds)).toContain("mnPrivateBondsMinnesota");
    expect(unhandled(changed("mn-amt-private-activity-bonds", { answers: { p1: { mnPrivateBondsMinnesota: false } } })).join(" ")).toMatch(/private activity bond interest/);
    // On a joint return, each spouse with private activity bond interest of their own is asked, and either's No refuses.
    const joint = changed("mn-capital-gains-joint", {
      answers: { p1: { mnPrivateBondsMinnesota: true }, p2: { mnExemptInterestNotAdded: "300000" } },
      add: [{ id: "p2-int-9", person: "p2", type: "INT", issuer: "Commonwealth Fund", boxes: { "1": "0", "8": "300000", "9": "300000" } }],
    });
    delete joint.answers.p2!.mnPrivateBondsMinnesota;
    expect(asked(joint, "p2")).toContain("mnPrivateBondsMinnesota");
    expect(asked(joint, "p1")).not.toContain("mnPrivateBondsMinnesota");
    joint.answers.p2 = { ...joint.answers.p2, mnPrivateBondsMinnesota: false };
    expect(unhandled(joint).join(" ")).toMatch(/private activity bond interest/);
  });

  describe("chooses the 529 credit or the subtraction (Schedule M1529), whichever leaves the return better off", () => {
    const without = (name: string) => {
      const input = golden(name);
      for (const answers of Object.values(input.answers)) delete answers.mn529Credit;
      return input;
    };

    it("the credit, where it saves more", () => {
      const decided = decide(rules, without("mn-joint-children-k12-529"));
      expect(decided.input.answers.p1!.mn529Credit).toBe(true);
      expect(decided.line("p1", "MN529.5").value?.toString()).toBe("284");
      expect(decided.line("p1", "MNM.17").value?.toString()).toBe("0");
      // The subtraction's $2,500 (at most $3,000) saves $170 at 6.80%: less than the credit's $284.
      const subtraction = new Evaluation(rules, without("mn-joint-children-k12-529"));
      expect(subtraction.line("p1", "MNM.17").value?.toString()).toBe("2500");
      expect(decided.line("p1", "MN.outcome").value!.sub(subtraction.line("p1", "MN.outcome").value!).toString()).toBe("114");
    });

    it("the subtraction, where the AGI leaves no credit", () => {
      const decided = decide(rules, without("mn-joint-high-earners-marriage-part2"));
      expect(decided.input.answers.p1!.mn529Credit).toBeUndefined();
      expect(decided.line("p1", "MNM.17").value?.toString()).toBe("3000");
      expect(decided.line("p1", "MN529.5").value?.toString()).toBe("0");
    });

    it("the subtraction on a tie: with no tax, neither changes the balance", () => {
      const input = changed("mn-cwfc-two-children-renter-k12", { answers: { p1: { mn529Contributions: "1000" } } });
      expect(new Evaluation(rules, changed("mn-cwfc-two-children-renter-k12", { answers: { p1: { mn529Contributions: "1000", mn529Credit: true } } })).line("p1", "MN.outcome").value?.toString())
        .toBe(new Evaluation(rules, input).line("p1", "MN.outcome").value?.toString());
      const decided = decide(rules, input);
      expect(decided.input.answers.p1!.mn529Credit).toBeUndefined();
      expect(decided.line("p1", "MN529.4").value?.toString()).toBe("1000");
    });

    it("on separate returns, for each spouse apart: one may take the subtraction and the other the credit", () => {
      // $3,000 each: the $140,000 AGI leaves p1 no credit, so the subtraction; p2's credit ($500) saves more than
      // theirs.
      const input = changed("mn-married-filing-separately", { answers: { p1: { mn529Contributions: "3000" }, p2: { mn529Contributions: "3000" } } });
      const decided = decide(rules, input);
      expect(decided.input.answers.p1!.mn529Credit ?? false).toBe(false);
      expect(decided.line("p1", "MNM.17").value?.toString()).toBe("1500");
      expect(decided.input.answers.p2!.mn529Credit).toBe(true);
      expect(decided.line("p2", "MN529.5").value?.toString()).toBe("500");
      expect(decided.line("p2", "MNM.17").value?.toString()).toBe("0");
    });

    it("beside the couple's federal choice, which stays one for both: both itemize, though p2 alone would take the standard deduction", () => {
      const items = (gifts: string) => ({ hasItemized: true, itemMedical: "0", itemStateTax: "0", itemRealEstateTax: "5000", itemPersonalPropertyTax: "0", itemMortgageOther: "0", itemCashGifts: gifts, itemNoncashGifts: "0", cashGiftsNot12f: "no", mn529Contributions: "3000", mnOtherDeductions: false });
      const decided = decide(rules, changed("mn-married-filing-separately", { answers: { p1: items("20000"), p2: items("6000") } }));
      expect([decided.line("p1", "US.itemizes").value?.toString(), decided.line("p2", "US.itemizes").value?.toString()]).toEqual(["1", "1"]);
      expect(decided.input.answers.p1!.itemizeTogether).toBe(decided.input.answers.p2!.itemizeTogether);
      expect([decided.line("p1", "MNM.17").value?.toString(), decided.line("p2", "MN529.5").value?.toString()]).toEqual(["1500", "500"]);
    });

    it("is the app's: never asked, and an answer given to it is set aside", () => {
      expect(asked(without("mn-joint-children-k12-529"))).not.toContain("mn529Credit");
      // Answered "the subtraction" where the credit saves more: the app still claims the credit.
      const answered = changed("mn-joint-children-k12-529", { answers: { p1: { mn529Credit: false } } });
      expect(decide(rules, answered).input.answers.p1!.mn529Credit).toBe(true);
      expect(decide(rules, answered).line("p1", "MN529.5").value?.toString()).toBe("284");
      // No 529 credit for someone who can be claimed as a dependent: the choice isn't read.
      const claimable = changed("mn-dependent-student", { answers: { p1: { mn529Contributions: "1000" } } });
      expect(new Evaluation(rules, claimable).answersRead("p1", "MN.outcome").map((read) => read.question)).not.toContain("mn529Credit");
    });
  });

  describe("asks", () => {
    it("Minnesota's questions only where they change the return", () => {
      // The golden cases answer every question a Minnesota return may read; a single renter is asked none it doesn't read.
      const input = golden("mn-single-renter");
      for (const id of ["mnLtcInMedical", "mnLivedApartAllYear", "mnSpouseItemizes", "mnK12Computer"]) delete input.answers.p1![id];
      expect(asked(input)).toEqual([]);
    });

    it("whether the spouse itemizes only of a married person filing separately whose spouse's return Taxi doesn't read", () => {
      const alone = withoutSpouse("mn-married-filing-separately");
      expect(asked(alone)).toContain("mnSpouseItemizes");
      expect(asked(golden("mn-married-filing-separately"))).not.toContain("mnSpouseItemizes");
      // Then the return itemizes, even with less on Schedule M1SA than the standard deduction ([M1-I] p. 12).
      const itemizing = withoutSpouse("mn-married-filing-separately", { mnSpouseItemizes: true });
      expect(line(itemizing, "MN.itemizes")).toBe("1");
      expect(line(itemizing, "MN1.4")).toBe(line(itemizing, "MNSA.29"));
    });

    it("whether spouses filing separately lived apart only where Schedule M1R could give a subtraction", () => {
      const seniors = golden("mn-married-filing-separately");
      for (const person of seniors.people) person.birthDate = "1958-04-04";
      // p2's $52,000 AGI is over the $21,000 from which Schedule M1R gives a separate filer nothing.
      expect(asked(seniors, "p2")).not.toContain("mnLivedApartAllYear");
      seniors.slips = seniors.slips.map((slip) => (slip.id === "p2-w2-0" ? { ...slip, boxes: { ...slip.boxes, "1": "12000", "16": "12000" } } : slip));
      expect(asked(seniors, "p2")).toContain("mnLivedApartAllYear");
      expect(asked(golden("mn-married-filing-separately"), "p2")).not.toContain("mnLivedApartAllYear");
    });

    it("nothing whose answer its income or its dependant rules out", () => {
      // AGI $400,000: Schedule M1R's subtraction (from $42,000 nothing) can't apply, so neither spouse is asked about a
      // disability.
      const high = golden("mn-joint-high-income-exemptions");
      for (const answers of Object.values(high.answers)) delete answers.mnDisabled;
      for (const personId of ["p1", "p2"]) expect(asked(high, personId)).not.toContain("mnDisabled");
      // Nor with rent: household income over the renter's credit's limit with Schedule M1RENT line 6's $5,300 too, so the
      // disability can't change line 10.
      high.answers.p1!.mnCrpRent = "18000";
      for (const personId of ["p1", "p2"]) expect(asked(high, personId)).not.toContain("mnDisabled");
      const renter = changed("mn-single-renter", { answers: { p1: { mnCrpRent: "18000" } }, slips: lowerWages("mn-single-renter", "p1-w2-0", "140000") });
      delete renter.answers.p1!.mnDisabled;
      expect(asked(renter)).not.toContain("mnDisabled");
      expect(line(renter, "MNRENT.13")).toBe("0");
      // Under the limit, line 6 can change it: asked.
      const lower = golden("mn-single-renter");
      delete lower.answers.p1!.mnDisabled;
      expect(asked(lower)).toContain("mnDisabled");
      // A parent is in no grade from kindergarten to 12.
      const withParent = golden("mn-hoh-two-children-k12-renter");
      const child = withParent.family.dependants[0]!;
      const { mnK12Grade: _grade, mnK12Expenses: _expenses, mnK12Tuition: _tuition, ...answers } = child.answers ?? {};
      withParent.family.dependants.push({ ...child, id: "d9", name: "Luis Moreno", birthDate: "1948-07-07", answers: { ...answers, relationship: "parent" } });
      const parent = new Evaluation(rules, withParent).result().dependants.find((each) => each.dependantId === "d9")!;
      expect(minnesotaQuestions([...parent.missing, ...parent.estimates].map((each) => each.question))).not.toContain("mnK12Grade");
    });

    it("the military and public pension amounts only of someone with a taxable pension, not an IRA's", () => {
      // An IRA distribution is no military retirement pay or qualified public pension (Schedule M1M line 27, M1QPEN).
      const input = golden("mn-retirees-joint-ltc");
      input.slips = input.slips.filter((slip) => !(slip.person === "p1" && slip.type === "R"));
      for (const answers of Object.values(input.answers)) {
        delete answers.mnMilitaryRetirement;
        delete answers.mnQualifiedPublicPension;
      }
      expect(asked(input, "p2")).not.toEqual(expect.arrayContaining(["mnMilitaryRetirement"]));
      expect(asked(input, "p2")).not.toEqual(expect.arrayContaining(["mnQualifiedPublicPension"]));
      input.answers.p2 = { ...input.answers.p2, mnMilitaryRetirement: "20000", mnQualifiedPublicPension: "13850" };
      expect([line(input, "MNM.27"), line(input, "MNM.31")]).toEqual(["0", "0"]);
    });
  });

  describe("the Virginia checklist (SUG-11002 item 4)", () => {
    it("1: a married head of household files with the head of household figures, as the federal return does", () => {
      // Considered unmarried (living apart the last six months of {year}, paying over half the cost of the home), with
      // the spouse's return not here: Minnesota uses the federal status, and having lived apart all year, the renter's
      // credit is the person's own claim (M1RENT p. 3).
      const married = golden("mn-hoh-two-children-k12-renter");
      married.family = { ...married.family, maritalStatus: "married", filingStatus: "separate" };
      married.answers.p1 = { ...married.answers.p1, livedApartLastSixMonths: true, paidHalfOfHome: true, spouseNonresidentAlien: false, partnerNotMarried: false, qualifiedOvertime: "0", mnLivedApartAllYear: true };
      const evaluation = new Evaluation(rules, married);
      expect(evaluation.line("p1", "US.hoh").value?.toString()).toBe("1");
      expect(evaluation.line("p1", "MN.standardTable").value?.toString()).toBe("23000");
      expect(evaluation.line("p1", "MN1.10").value?.toString()).toBe(line(golden("mn-hoh-two-children-k12-renter"), "MN1.10"));
      expect(unhandled(married)).toEqual([]);
      expect(evaluation.line("p1", "MNRENT.13").value?.toString()).toBe("1159");
    });

    it("2: married filing separately at a low income gets no K-12 education credit, and the child and working family credits only with the exception", () => {
      const separate = golden("mn-married-filing-separately");
      expect(line(separate, "MN.k12Credit", "p2")).toBe("0");
      expect(line(separate, "MN.cwfc", "p2")).toBe("0");
    });

    it("4: someone who can be claimed as a dependent takes the dependent's standard deduction, and no exemptions or renter's or working family credit when the person who can claim them must file, claimed or not", () => {
      for (const claimed of [true, false]) {
        const student = changed("mn-dependent-student", { answers: { p1: { claimedAsDependent: claimed, mnCrpRent: "6000" } } });
        expect(line(student, "MN.standard")).toBe("3350");
        expect(line(student, "MN1.5")).toBe("0");
        expect(line(student, "MNRENT.13")).toBe("0");
        expect(line(student, "MNREF.2")).toBe("0");
      }
    });
  });

  // Incident SUG-9532, figures SUG-13881 (Taxi Lead's decision (A) on SUG-13866): someone who can be claimed, whose every
  // claimer needn't file and files none or only for a refund, claims their dependents federally (#282), so Minnesota's
  // line 5 counts them (Minn. Stat. 290.0121, subd. 1(a)(1)) and Schedule M1CWFC follows the federal earned income credit
  // (290.0671, subd. 1(a)). The amounts are the golden cases' (us-2026/mn-claimable-*).
  describe("someone who can be claimed, whose every claimer needn't file and files none or only for a refund", () => {
    const missing = (input: EngineInput) =>
      new Evaluation(rules, input).result().people.find((each) => each.personId === "p1")!.missing.map((each) => each.question);

    it("counts their dependents on line 5, as the federal return claims them, and not when a claimer must file", () => {
      expect([line(golden("mn-claimable-hoh-refund-only"), "US.claimsDependants"), line(golden("mn-claimable-hoh-refund-only"), "MN1.5")]).toEqual(["1", "5300"]);
      expect([line(golden("mn-claimable-hoh"), "US.claimsDependants"), line(golden("mn-claimable-hoh"), "MN1.5")]).toEqual(["0", "0"]);
      // Line 4 stays the Worksheet for Line 4 - Dependent Standard Deduction either way (290.0123, subd. 3; SUG-8967 (A)).
      for (const name of ["mn-claimable-hoh-refund-only", "mn-claimable-hoh"]) expect(line(golden(name), "MN1.4")).toBe(line(golden(name), "MN.standardDependent"));
    });

    it("says on the worksheet why line 5 and Schedule M1CWFC differ from the instructions, and names the statute's reading where Taxi follows the schedule", () => {
      const minnesota = rules.states.find((state) => state.code === "MN")!;
      const notes = (name: string) => {
        const evaluation = new Evaluation(rules, golden(name));
        return stateNotes(minnesota, (id) => evaluation.line("p1", id).value);
      };
      const exemption = /^Someone can claim you as a dependent, but each person who can needn't file a 2026 return .* line 5 counts them, because Minnesota's exemption counts your dependents as sections 151 and 152 of the Internal Revenue Code define them \(Minn\. Stat\. 290\.0121, subd\. 1\)\./;
      const credit = /^Taxi includes Schedule M1CWFC's credit though someone can claim you as a dependent: each person who can needn't file a 2026 return/;
      const law = /^Schedule M1CWFC says a dependent of another person isn't eligible for the child tax credit and working family credit, and Taxi follows it: .* Ask the Minnesota Department of Revenue or a tax professional before claiming them\.$/;
      const said = (name: string) => notes(name).filter((text) => [exemption, credit, law].some((each) => each.test(text)));
      expect(said("mn-claimable-hoh-refund-only")).toEqual([expect.stringMatching(exemption), expect.stringMatching(credit)]);
      expect(said("mn-claimable-wfc-refund-only")).toEqual([expect.stringMatching(credit)]);
      expect(said("mn-claimable-child-claimer-files")).toEqual([expect.stringMatching(law)]);
      for (const name of ["mn-claimable-hoh", "mn-claimable-wfc", "mn-dependent-student", "mn-cwfc-two-children-renter-k12"]) expect(said(name)).toEqual([]);
    });

    it("asks whether the claimer files only for a refund of someone with no dependant only where it decides Schedule M1CWFC", () => {
      // At 21 with no dependant the federal return doesn't ask it (no earned income credit before 25): Minnesota does.
      const unanswered = (change: (input: EngineInput) => void = () => {}) => {
        const input = golden("mn-claimable-wfc-refund-only");
        delete input.answers.p1!.claimerRefundOnly;
        change(input);
        return input;
      };
      expect(missing(unanswered())).toContain("claimerRefundOnly");
      expect(line(unanswered(), "MN.cwfc")).toBeUndefined();
      // Not at 65 or over, nor of someone else's qualifying child: the credit's other tests rule it out first.
      expect(missing(unanswered((input) => { input.people[0]!.birthDate = "1958-06-06"; }))).not.toContain("claimerRefundOnly");
      expect(missing(unanswered((input) => { input.answers.p1!.qualifyingChildOfOther = "taxpayer"; }))).not.toContain("claimerRefundOnly");
      // Nor of someone who can't be claimed.
      expect(missing(unanswered((input) => { input.answers.p1!.canBeClaimed = false; }))).not.toContain("claimerRefundOnly");
      // Nor where the working family credit, 4% of earned income less 12% of income over $32,680, is 0 whatever the
      // answer: no earned income, or income past the phase-out. Just below it, it is asked.
      expect(missing(unanswered((input) => { input.slips = [{ id: "p1-int-1", person: "p1", type: "INT", issuer: "Big Bank", boxes: { "1": "1000" } }]; }))).not.toContain("claimerRefundOnly");
      expect(missing(unanswered((input) => { input.slips = lowerWages("mn-claimable-wfc-refund-only", "p1-w2-0", "37000"); }))).not.toContain("claimerRefundOnly");
      expect(missing(unanswered((input) => { input.slips = lowerWages("mn-claimable-wfc-refund-only", "p1-w2-0", "34000"); }))).toContain("claimerRefundOnly");
      // Nor of someone married who doesn't file jointly, whom Schedule M1CWFC gives nothing without a qualifying child.
      const separate = unanswered((input) => {
        input.family = { ...input.family, maritalStatus: "married", filingStatus: "separate" };
        delete input.answers.p1!.qualifyingChildOfOther;
      });
      expect(missing(separate).filter((question) => ["qualifyingChildOfOther", "claimerRefundOnly"].includes(question))).toEqual([]);
      expect(line(separate, "MN.cwfc")).toBe("0");
      // Nor, under 19 or at 65 or over, whether they are someone else's qualifying child, which the federal return doesn't
      // ask them either; at 21 it is asked first.
      for (const birthDate of ["2009-06-06", "1958-06-06"]) {
        const input = unanswered((each) => { each.people[0]!.birthDate = birthDate; delete each.answers.p1!.qualifyingChildOfOther; });
        expect(missing(input)).toEqual([]);
        expect(line(input, "MN.cwfc")).toBe("0");
      }
      expect(missing(unanswered((input) => { delete input.answers.p1!.qualifyingChildOfOther; }))).toEqual(["qualifyingChildOfOther"]);
    });

    it("works out the working family credit with no qualifying child as Schedule M1CWFC's lines 2 to 15 do, to ask only where it decides", () => {
      // MN.cwfcNoChild repeats the schedule for MN.cwfc to read first: single and joint, past each phase-out, with AGI over
      // earned income, it gives line 15 wherever the schedule is worked out with no child.
      let compared = 0;
      for (const name of ["mn-claimable-wfc-refund-only", "mn-joint-children-k12-529"]) {
        for (const wages of ["0", "4000", "9690", "20000", "34000", "35800", "35920", "36500", "41000", "42100"]) {
          for (const interest of ["0", "2500"]) {
            const input = golden(name);
            input.family.dependants = [];
            for (const answers of Object.values(input.answers)) answers.canBeClaimed = false;
            input.slips = input.slips.map((slip) => (slip.type === "W2" ? { ...slip, boxes: { ...slip.boxes, "1": slip.person === "p1" ? wages : "0", "16": slip.person === "p1" ? wages : "0" } } : slip)) as InputSlip[];
            if (interest !== "0") {
              input.answers.p1 = { ...input.answers.p1, hasInterest: true };
              input.slips.push({ id: "p1-int-1", person: "p1", type: "INT", issuer: "Big Bank", boxes: { "1": interest } });
            }
            if (line(input, "MN.cwfc") !== "1") continue;
            compared++;
            expect(line(input, "MN.cwfcNoChild"), `${name} at ${wages} and ${interest}`).toBe(line(input, "MNCW.15"));
          }
        }
      }
      expect(compared).toBeGreaterThan(30);
    });

    it("gives a joint return where a spouse can be claimed no line 5 and no Schedule M1CWFC, and doesn't ask", () => {
      // A couple someone can claim claims no one (SUG-9533 Q1 (a)), and [M1CWFC] p. 3's dependency bullet applies to every
      // filer; Pub. 596 (2026), Rule 12, Joint returns.
      for (const claimerRefundOnly of [true, undefined]) {
        const input = changed("mn-joint-children-k12-529", { answers: { p1: { canBeClaimed: true } } });
        if (claimerRefundOnly !== undefined) input.answers.p1!.claimerRefundOnly = claimerRefundOnly;
        expect(missing(input)).not.toContain("claimerRefundOnly");
        expect(["US.claimsDependants", "MN1.5", "MN.cwfc", "MNCW.15", "MN.exemptionNote", "MN.cwfcNote", "MN.cwfcLawNote"].map((id) => line(input, id))).toEqual(["0", "0", "0", "0", "0", "0", "0"]);
      }
    });
  });

  describe("the K-12 education subtraction (Schedule M1M, line 15)", () => {
    const hoh = (child: Record<string, string>, answers: Record<string, string> = {}, wages?: string) => {
      const input = changed("mn-hoh-two-children-k12-renter", { answers: { p1: answers }, ...(wages ? { slips: lowerWages("mn-hoh-two-children-k12-renter", "p1-w2-0", wages) } : {}) });
      const first = input.family.dependants[0]!;
      first.answers = { ...first.answers, ...child };
      if (wages) input.slips = input.slips.map((slip) => (slip.id === "p1-w2-0" ? { ...slip, boxes: { ...slip.boxes, "5": wages } } : slip));
      return input;
    };

    it("counts a sibling, niece or nephew as the credit does: the qualifying child of IRC 32(c)(3)", () => {
      // 290.0132 subd. 4(c), 290.0674 subd. 1a(d), Schedule M1DQC and DOR's K-12 page; only M1M p. 5's list is narrower
      // (SUG-11514 R4). $2,000 of tuition for the 8-year-old: $1,625, kindergarten to grade 6's limit, and a $3,618 refund.
      for (const relationship of ["child", "descendant", "sibling"]) {
        const input = hoh({ relationship, mnK12Tuition: "2000" });
        expect([relationship, line(input, "MNM.15"), line(input, "MN1.24")]).toEqual([relationship, "1625", "3618"]);
      }
    });

    it("takes the computer expenses the credit didn't use, up to $200 (Worksheet for Line 15, steps 2 and 6)", () => {
      // AGI $83,000 with one child in kindergarten to grade 6 and no other expenses: Schedule M1ED line 11 limits the
      // credit to $137, so step 6 is $200 less $183 = $17 of line 8's computer expenses (SUG-11514 (b)).
      const subtracted = (computer: string) => line(hoh({ mnK12Expenses: "0" }, { mnK12Computer: computer }, "83000"), "MNM.15");
      expect([subtracted("200"), subtracted("300"), subtracted("400")]).toEqual(["17", "117", "200"]);
    });
  });

  it("married filing separately, both itemize or neither does, whichever deducts more together", () => {
    const both = golden("mn-married-filing-separately");
    expect([line(both, "MN.itemizes", "p1"), line(both, "MN.itemizes", "p2")]).toEqual(["0", "0"]);
  });

  it("is required of someone who can be claimed, and of anyone whose federal return is required for self-employment", () => {
    // Someone who can be claimed counts as required, as Colorado reads Chart B (MN.federalRequired), so Finish says nothing
    // of a student with $3,000 of wages. Not claimed, $3,000 of wages and $1,000 of fees are under every income test, but
    // a federal return is required from $400 of self-employment, so Minnesota's is too ([M1-I] p. 6: "must file a federal
    // return").
    const student = golden("mn-dependent-student");
    expect([line(student, "US.claimable"), line(student, "F1040.9"), line(student, "MN.required")]).toEqual(["1", "3000", "1"]);
    const business = Object.entries(golden("mn-freelancer-single").answers.p1!).filter(([id]) => id.startsWith("business"));
    const input = changed("mn-dependent-student", {
      answers: { p1: { canBeClaimed: false, hasSelfEmployment: true, notaryFees: false, ...Object.fromEntries(business.map(([id, value]) => [id, typeof value === "string" && /^\d/.test(value) ? "0" : value])) } },
      add: [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "1000" } }],
    });
    expect([line(input, "US.claimable"), line(input, "S1.3"), line(input, "MN.grossIncome"), line(input, "MN.required")]).toEqual(["0", "1000", "4000", "1"]);
  });

  it("tests Minnesota gross income for the filing requirement: other states' bond interest added, U.S. bond interest taken off", () => {
    // 289A.08 subd. 1(c) and 290.01 subd. 20 (SUG-11514 (c)): $10,000 of wages and $20,000 of another state's bond
    // interest is $30,000, over the $15,300 single amount; with $6,000 of U.S. bond interest instead it is $10,000.
    const wages = lowerWages("mn-single-renter", "p1-w2-0", "10000").filter((slip) => slip.type === "W2");
    const bonds = (boxes: Record<string, string>) => changed("mn-single-renter", { answers: { p1: { mnCrpRent: "0", mnExemptInterestNotAdded: "0" } }, slips: [...wages, { id: "p1-int-1", person: "p1", type: "INT", issuer: "Muni Fund", boxes }] });
    const other = bonds({ "1": "0", "8": "20000" });
    expect([line(other, "MNM.1"), line(other, "MN.required")]).toEqual(["20000", "1"]);
    expect(finishSays(other).filter((text) => /doesn't ask you to file/.test(text))).toEqual([]);
    const federal = bonds({ "1": "0", "3": "6000" });
    expect([line(federal, "MNM.16"), line(federal, "MN.required")]).toEqual(["6000", "0"]);
  });

  describe("is required wherever the federal return is (289A.08 subd. 1(a): IRC 6012), tested as Colorado's CO.required tests it and on a business's gross income", () => {
    // SUG-11891 F1 (SUG-11928): Minnesota asks for Form M1 wherever the federal return is required, which Taxi tests on
    // Form 1040 line 9 against Chart A's amount, a Form 1099-B (gross income counts each gain, which a loss nets on line
    // 7), and Colorado's other flags. Minnesota tax is $0 in each case here, so only Finish's sentence was wrong. Line 9
    // holds U.S. bond interest, which Minnesota gross income takes off (Schedule M1M line 16).
    const usBonds = (amount: string): InputSlip => ({ id: "p1-int-1", person: "p1", type: "INT", issuer: "Treasury Direct", boxes: { "1": "0", "3": amount } });
    const single = (wages: string, add: InputSlip[]) =>
      changed("mn-single-renter", { answers: { p1: { mnCrpRent: "0" } }, slips: lowerWages("mn-single-renter", "p1-w2-0", wages).filter((slip) => slip.type === "W2"), add });
    const saysNotRequired = (input: EngineInput) => finishSays(input).filter((text) => /doesn't ask you to file/.test(text));

    it("joint, both under 65, $28,000 of wages and $5,000 of U.S. bond interest: line 9's $33,000 reaches Chart A's $32,200", () => {
      const input = changed("mn-capital-gains-joint", { slips: lowerWages("mn-capital-gains-joint", "p1-w2-0", "28000").filter((slip) => slip.id === "p1-w2-0"), add: [usBonds("5000")] });
      expect([line(input, "F1040.9"), line(input, "MN.grossIncome"), line(input, "MN.filingThreshold")]).toEqual(["33000", "28000", "30600"]);
      expect([line(input, "MN.required"), line(input, "MN1.10")]).toEqual(["1", "0"]);
      expect(saysNotRequired(input)).toEqual([]);
    });

    it("single under 65, $10,000 of wages, an $8,000 gain and an $8,000 loss on Forms 1099-B: gross income counts the gain", () => {
      const input = single("10000", [
        { id: "p1-b-0", person: "p1", type: "B", issuer: "Big Broker", boxes: { CAT: "A", "1D": "18000", "1E": "10000" } },
        { id: "p1-b-1", person: "p1", type: "B", issuer: "Big Broker", boxes: { CAT: "A", "1D": "2000", "1E": "10000" } },
      ]);
      expect([line(input, "F1040.7a"), line(input, "F1040.9"), line(input, "MN.grossIncome")]).toEqual(["0", "10000", "10000"]);
      expect([line(input, "MN.required"), line(input, "MN1.10")]).toEqual(["1", "0"]);
      expect(saysNotRequired(input)).toEqual([]);
    });

    it("single 65 or older, $16,000 of wages and $3,000 of U.S. bond interest: line 9's $19,000 reaches Chart A's $18,150", () => {
      const input = single("16000", [usBonds("3000")]);
      input.people[0] = { ...input.people[0]!, birthDate: "1960-06-01" };
      expect([line(input, "F1040.9"), line(input, "MN.grossIncome"), line(input, "MN.filingThreshold")]).toEqual(["19000", "16000", "17300"]);
      expect([line(input, "MN.required"), line(input, "MN1.10")]).toEqual(["1", "0"]);
      expect(saysNotRequired(input)).toEqual([]);
    });

    it("by Chart A's amount for the age: line 9's $17,000 reaches it under 65, and not at 65 or older", () => {
      // $14,000 of wages and $3,000 of U.S. bond interest: Minnesota gross income $14,000 is under both of the table's
      // single amounts ($15,300, $17,300), and line 9 is between Chart A's $16,100 and $18,150.
      const younger = single("14000", [usBonds("3000")]);
      const older = single("14000", [usBonds("3000")]);
      older.people[0] = { ...older.people[0]!, birthDate: "1960-06-01" };
      expect([line(younger, "F1040.9"), line(younger, "MN.grossIncome"), line(younger, "MN.required")]).toEqual(["17000", "14000", "1"]);
      expect([line(older, "F1040.9"), line(older, "MN.grossIncome"), line(older, "MN.required")]).toEqual(["17000", "14000", "0"]);
      expect(saysNotRequired(older)).toHaveLength(1);
    });

    it("a business whose expenses take all its receipts: Chart A counts its gross income (Schedule C line 7), not its net profit", () => {
      // Line 9 and Schedule 1 line 3 hold the $0 net profit and there is no self-employment tax, so only the business's
      // gross income shows that the federal return is required: alone, or as the spouse's on a joint return.
      const business = (receipts: string) => ({
        hasSelfEmployment: true,
        notaryFees: false,
        ...Object.fromEntries(Object.entries(golden("mn-freelancer-single").answers.p1!).filter(([id]) => id.startsWith("business")).map(([id, value]) => [id, typeof value === "string" && /^\d/.test(value) ? "0" : value])),
        businessIncome: receipts,
        businessSupplies: receipts,
      });
      const alone = changed("mn-freelancer-single", { answers: { p1: { mnEstimatedPayments: "0", ...business("20000") } }, slips: [] });
      expect([line(alone, "SC.7"), line(alone, "S1.3"), line(alone, "F1040.9"), line(alone, "F1040.23")]).toEqual(["20000", "0", "0", "0"]);
      expect([line(alone, "MN.required"), line(alone, "MN1.10")]).toEqual(["1", "0"]);
      expect(saysNotRequired(alone)).toEqual([]);
      const w2 = golden("mn-marriage-credit-self-employed").slips.filter((slip) => slip.type === "W2").map((slip) => ({ ...slip, boxes: { ...slip.boxes, "1": "10000" } }));
      const spouse = changed("mn-marriage-credit-self-employed", { answers: { p1: { hasSelfEmployment: false, wantsPublicBenefit: "no" }, p2: business("40000") }, slips: w2 as InputSlip[] });
      expect([line(spouse, "SC.7"), line(spouse, "S1.3"), line(spouse, "F1040.9"), line(spouse, "MN.grossIncome")]).toEqual(["0", "0", "10000", "10000"]);
      expect([line(spouse, "MN.required"), line(spouse, "MN1.10")]).toEqual(["1", "0"]);
      expect(saysNotRequired(spouse)).toEqual([]);
    });

    it("single, $12,000 of wages and $5,000 of U.S. bond interest (the review's C2): 1, as 289A.08 subd. 1(a)(2)'s relief isn't built", () => {
      // Under (a)(2) a resident whose Minnesota gross income is under the single amount ($15,300) needn't file even where
      // the federal return is required. Taxi doesn't build it (SUG-11891: "a single individual" at 65 is an open
      // reading), so it says nothing here, as DOR's instructions (p. 6) would.
      const input = single("12000", [usBonds("5000")]);
      expect([line(input, "F1040.9"), line(input, "MN.grossIncome")]).toEqual(["17000", "12000"]);
      expect([line(input, "MN.required"), line(input, "MN1.10")]).toEqual(["1", "0"]);
      expect(saysNotRequired(input)).toEqual([]);
    });

    it("but not under every threshold: single and under 65 with $10,000 of wages, it stays 0, and Finish says so", () => {
      const input = single("10000", []);
      expect([line(input, "F1040.9"), line(input, "MN.grossIncome"), line(input, "MN.required")]).toEqual(["10000", "10000", "0"]);
      expect(saysNotRequired(input)).toHaveLength(1);
    });
  });

  it("says once, in the words every state's return uses, that Minnesota's filing requirement doesn't ask for the return", () => {
    const wages = lowerWages("mn-single-renter", "p1-w2-0", "10000").filter((slip) => slip.type === "W2");
    const said = finishSays(changed("mn-single-renter", { answers: { p1: { mnCrpRent: "0" } }, slips: wages }));
    expect(said.filter((text) => /file Form M1|file a Minnesota return/.test(text))).toEqual([
      "Minnesota's filing requirement doesn't ask you to file Form M1 for 2026: Taxi prepared it all the same. File it to get back Minnesota tax withheld, or a refundable Minnesota credit, on it",
    ]);
  });

  describe("lists its forms for the Department's own fill-in forms, never drawn on (SUG-10770)", () => {
    const listOf = (input: EngineInput) => {
      const evaluation = new Evaluation(rules, input);
      const joint = input.family.filingStatus === "joint";
      return byHandList(fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint })));
    };
    const rowsOf = (input: EngineInput, form: string) =>
      listOf(input).find((each) => each.form.id === form)!.rows.map((row) => [byHandWhere(row, "en"), byHandWrite(row, "en")]);

    it("a joint return with dependants: Form M1 and the schedules it uses, in Minnesota's style, names in capitals", () => {
      const input = golden("mn-joint-children-k12-529");
      const listed = listOf(input);
      // Every form the return gets is listed: the IRS's 2026 forms aren't out, and Minnesota's are never drawn on.
      expect(listed.map((each) => each.form.id)).toEqual(["MN1", "MNM", "MNW", "MNC", "MN529", "MNDQC"]);
      const m1 = rowsOf(input, "MN1");
      const [first, last] = [input.people[0]!.name.split(" ")[0]!, input.people[0]!.name.split(" ").at(-1)!];
      expect(m1).toContainEqual(["Page 1, Your first name and initial", first.toUpperCase()]);
      expect(m1).toContainEqual(["Page 1, Your last name", last.toUpperCase()]);
      expect(m1).toContainEqual(["Page 1, Filing status (2) Married Filing Jointly", "Tick the box"]);
      expect(m1).toContainEqual(["Page 1, Line A, wages, salaries, tips, etc.", "120000"]);
      expect(m1).toContainEqual(["Page 1, line 1", "120000"]);
      expect(m1).toContainEqual(["Page 1, line 5", "15900"]);
      expect(m1).toContainEqual(["Page 2, line 16", "284"]);
      expect(m1).toContainEqual(["Page 2, line 24", "2827"]);
      // Zero lines are left out ([M1-I] p. 9): line 2 has no additions, line 11 no alternative minimum tax.
      expect(m1.map(([where]) => where)).not.toContain("Page 1, line 2");
      expect(m1.map(([where]) => where)).not.toContain("Page 1, line 11");
      // Schedule M1W's row for the W-2, and Schedule M1DQC's three children by name, with their boxes.
      expect(rowsOf(input, "MNW")).toContainEqual(["Page 1, Line 1, column C, State Wages, column \"first row\"", expect.stringMatching(/^\d+$/)]);
      const dqc = rowsOf(input, "MNDQC");
      expect(dqc).toContainEqual(["Page 1, First name and middle initial, column \"A, Child 1\"", expect.stringMatching(/^[A-Z]+$/)]);
      expect(dqc.filter(([where]) => where!.startsWith("Page 1, Check the box if they are a qualifying child"))).toHaveLength(3);
      // The list's page: the US agency's title and intro, and each form's fill-in PDF to open.
      const [sheet, ...others] = byHandSheets(listed, { name: input.people[0]!.name, year: 2026, language: "en" });
      expect(others).toEqual([]);
      expect(sheet!.title).toBe(`${input.people[0]!.name}: your 2026 Minnesota Department of Revenue forms, to type into its fill-in forms`);
      expect(sheet!.intro[0]).toMatch(/^Taxi doesn't fill in the Minnesota Department of Revenue's forms until it says whether its rules for tax software let Taxi do so/);
      expect(sheet!.sections.map((section) => section.rows[0]!.text)).toEqual(
        listed.map((each) => `Fill-in form to open: ${each.form.url}`),
      );
      for (const each of listed) expect(new URL(each.form.url).hostname).toBe("www.revenue.state.mn.us");
    });

    it("lists Schedule M1MA's Part 2 step by step where the smaller income is $125,000 or more", () => {
      const rows = rowsOf(golden("mn-joint-high-earners-marriage-part2"), "MNMA");
      const lines = Object.fromEntries(rows.filter(([where]) => /^Page 1, line \d+$/.test(where!)).map(([where, write]) => [where!.replace("Page 1, line ", ""), write]));
      expect(Object.keys(lines)).toEqual(expect.arrayContaining(["6", "7", "9", "11", "12", "13", "14", "15", "16", "17", "18", "19"]));
      expect(lines["19"]).toBe("1096");
      expect(Number(lines["17"]) - Number(lines["18"])).toBe(1096);
      expect(lines["11"]).toBe(String(Number(lines["9"]) - 15300));
    });

    it("lists every line of Schedules M1SLC, M1R and M1RENT it works out, as a line not in the list stays blank", () => {
      // Schedule M1SLC, column A: lines 1 to 11, 13 and 14 (line 12 is the printed $500), each from the one before.
      const slc = Object.fromEntries(
        rowsOf(golden("mn-student-loan-credit"), "MNSLC").flatMap(([where, write]) => {
          const number = /, Line (\d+), column A,/.exec(where!)?.[1];
          return number === undefined ? [] : [[number, Number(write)]];
        }),
      );
      expect(Object.keys(slc).map(Number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14]);
      expect(slc["3"]).toBe(slc["2"]! - 10000);
      expect(slc["5"]).toBe(slc["1"]! - slc["4"]!);
      expect(slc["10"]).toBe(slc["8"]! + slc["9"]!);
      expect(slc["11"]).toBe(Math.min(slc["5"]!, slc["6"]!, slc["10"]!));
      expect(slc["14"]).toBe(slc["13"]);
      // Column B, the spouse's own loans on a joint return: $3,000 paid on a $20,000 loan, $800 of it interest.
      const joint = changed("mn-dependent-care-phase-out", { answers: { p2: { mnStudentLoanPaid: "3000", mnStudentLoanOriginal: "20000", mnStudentLoanInterest: "800" } } });
      const spouse = Object.fromEntries(
        rowsOf(joint, "MNSLC").flatMap(([where, write]) => {
          const number = /, Line (\d+), column B,/.exec(where!)?.[1];
          return number === undefined ? [] : [[number, Number(write)]];
        }),
      );
      expect(Object.keys(spouse).map(Number).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14]);
      expect([spouse["1"], spouse["7"], spouse["8"], spouse["9"], spouse["10"]]).toEqual([3000, 5000, 500, 800, 1300]);
      expect(spouse["3"]).toBe(spouse["2"]! - 10000);
      expect(spouse["4"]).toBe(Math.round(spouse["3"]! / 10));
      expect(spouse["5"]).toBe(spouse["1"]! - spouse["4"]!);
      expect(spouse["11"]).toBe(Math.min(spouse["5"]!, spouse["6"]!, spouse["10"]!));
      expect([spouse["13"], spouse["14"]]).toEqual([Math.min(spouse["11"]!, 500), Math.min(spouse["11"]!, 500)]);
      // Only the spouse has loans here: line 15, columns A and B added, is column B's credit.
      expect(rowsOf(joint, "MNSLC")).toContainEqual(["Page 1, line 15", String(spouse["13"])]);
      // Schedule M1R's lines 5a, 5b and 9a (line 5 is 5a less 5b, line 9 is 9a less 9b), and Schedule M1RENT's line 3.
      const retiree = golden("mn-retiree-m1r-renter");
      expect(rowsOf(retiree, "MNR")).toEqual(expect.arrayContaining([["Page 1, line 5a", "6000"], ["Page 1, line 5", "6000"], ["Page 1, line 9a", "20000"], ["Page 1, line 9", "20000"]]));
      // $4,000 of social security beside a $24,000 pension: $500 of it taxable.
      const taxed = changed("mn-retiree-m1r-renter", {
        slips: golden("mn-retiree-m1r-renter").slips.map((slip) => ({ ...slip, boxes: slip.type === "SSA" ? { ...slip.boxes, "5": "4000" } : { ...slip.boxes, "1": "24000", "2A": "24000" } })),
      });
      expect(rowsOf(taxed, "MNR")).toEqual(expect.arrayContaining([["Page 1, line 5a", "4000"], ["Page 1, line 5b", "500"], ["Page 1, line 5", "3500"]]));
      const rent = rowsOf(retiree, "MNRENT");
      expect(rent).toContainEqual(["Page 1, line 3", rent.find(([where]) => where === "Page 1, line 1")![1]]);
    });

    it("ticks Schedule M1DQC's row 6 only for a dependent the federal return claims, as line 5 counts them (figures SUG-13881 §4)", () => {
      // Each case's one child, a qualifying child (row 11) listed either way; row 6 only where someone who can be claimed
      // claims him, as their every claimer needn't file and files none or only for a refund ([M1DQC] p. 2, row 6).
      const boxes = (name: string) => {
        const rows = rowsOf(golden(name), "MNDQC").map(([where]) => where!);
        return ["Page 1, Check the box if you are claiming them as a dependent", "Page 1, Check the box if they are a qualifying child"].map(
          (box) => rows.filter((where) => where.startsWith(box)).length,
        );
      };
      expect(boxes("mn-claimable-hoh-refund-only")).toEqual([1, 1]);
      expect(boxes("mn-claimable-hoh")).toEqual([0, 1]);
      expect(boxes("mn-claimable-child-claimer-files")).toEqual([0, 1]);
    });

    it("lists a dependent who is no qualifying child on Schedule M1DQC only where the federal return claims them", () => {
      // mn-claimable-hoh-refund-only with her father or mother, a qualifying relative living with her all year: listed,
      // row 6 checked and counted on line 5 with the exception; left off M1DQC when her claimer must file, as the federal
      // return claims neither (M1DQC p. 2).
      const withParent = (claimerRefundOnly: boolean) => {
        const input = changed("mn-claimable-hoh-refund-only", { answers: { p1: { claimerRefundOnly } } });
        input.family.dependants.push({
          id: "d3", name: "Iris Vang", birthDate: "1962-09-09",
          answers: { relationship: "parent", parentKind: "fatherMother", monthsWithYou: "12", grossIncome: "0", supportedByYou: true, filedJointReturn: false, citizenOrResident: true, hasSSN: true },
        });
        return input;
      };
      const count = (input: EngineInput, box: string) => rowsOf(input, "MNDQC").filter(([where]) => where!.startsWith(box)).length;
      for (const [claimerRefundOnly, listed, dependents, exemptions] of [[true, 2, 2, "10600"], [false, 1, 0, "0"]] as const) {
        const input = withParent(claimerRefundOnly);
        expect(count(input, "Page 1, First name and middle initial")).toBe(listed);
        expect(count(input, "Page 1, Check the box if you are claiming them as a dependent")).toBe(dependents);
        expect(line(input, "MN1.5")).toBe(exemptions);
      }
    });

    it("lists Schedule M1PSC with what to type for each stillborn child, and no line 8, a part-year resident's", () => {
      const listed = listOf(golden("mn-cwfc-one-child-k12-stillbirth")).find((each) => each.form.id === "MNPSC")!;
      expect(listed.rows).toEqual([]);
      expect(listed.form.byHand!.notes![0]).toMatch(/^Fill in one Schedule M1PSC for each stillborn child: .* type lines 1 to 6 .* leave it blank/);
    });

    it("lists up to five W-2s on one Schedule M1W, as many as its line 1 has rows for, and names a sixth for another copy", () => {
      const withW2s = (count: number) =>
        changed("mn-joint-children-k12-529", {
          add: ["Fabrikam", "Litware", "Tailspin", "Wingtip"].slice(0, count - 2).map((issuer, index) => ({
            id: `p1-w2-${index + 1}`,
            person: "p1",
            type: "W2",
            issuer,
            boxes: { "1": "4000", "2": "100", "4": "248", "5": "4000", "6": "58", "15": "MN", "16": "4000", "17": "150" },
          })),
        });
      const left = (input: EngineInput) => {
        const evaluation = new Evaluation(rules, input);
        return fillForms(rules, evaluation, "p1", personalFacts(evaluation.input, "p1", { joint: true })).find((each) => each.form.id === "MNW")!.slipsLeft;
      };
      expect(left(withW2s(5))).toEqual([]);
      const wages = rowsOf(withW2s(5), "MNW").filter(([where]) => where!.startsWith("Page 1, Line 1, column C, State Wages"));
      expect(wages.map(([, write]) => write).sort()).toEqual(["30000", "4000", "4000", "4000", "90000"]);
      expect(left(withW2s(6))).toHaveLength(1);
    });

    it("writes amounts in whole dollars, with a minus sign and no commas (SUG-10763 §11.5)", () => {
      const m1 = rules.forms.get("MN1")!;
      expect(byHandAmount(m1, "en", { value: Dec.from("41250") })).toBe("41250");
      expect(byHandAmount(m1, "en", { value: Dec.from("-3750") })).toBe("-3750");
      for (const form of rules.forms.values()) if (form.url.includes("revenue.state.mn.us")) expect(form.capitals, form.id).toBe(true);
    });

    it("leaves lines 9 and 17 out when they are 0 (\"If zero or less, leave blank\")", () => {
      const input = golden("mn-cwfc-two-children-renter-k12");
      expect([line(input, "MN1.9"), line(input, "MN1.17")]).toEqual(["0", "0"]);
      const wheres = rowsOf(input, "MN1").map(([where]) => where);
      expect(wheres).not.toContain("Page 1, line 9");
      expect(wheres).not.toContain("Page 2, line 17");
      expect(wheres).toContain("Page 2, line 22");
      // The renter's credit's schedule and the child and working family credits' are listed with it.
      expect(listOf(input).map((each) => each.form.id)).toEqual(expect.arrayContaining(["MNREF", "MNCWFC", "MNRENT", "MNED", "MNDQC"]));
    });
  });
});
