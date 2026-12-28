import { readFileSync } from "node:fs";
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
import { APP_ROOT } from "../../scripts/rules-source.ts";

// Minnesota's 2026 Form M1 (rules/us/2026/states/mn/, SUG-6875; figures SUG-9743): what it refuses, each refusal
// stopping the list; the app's choice of the 529 credit or subtraction, both ways and on a tie; who is asked what; and
// the cases of Taxi Lead's Virginia checklist (SUG-11002 item 4) that the golden cases don't hold. The amounts are the
// golden cases' (test/golden/us-2026/mn-*.json); these start from them.

const rules = rulesFor("us", 2026)!;
const golden = (name: string): EngineInput => (JSON.parse(readFileSync(join(APP_ROOT, `test/golden/us-2026/${name}.json`), "utf8")) as { input: EngineInput }).input;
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

    it("but not a Canadian province's tax for a full-year resident (R-MN6): Taxi takes Canadian income only from someone living outside the United States", () => {
      // US.ownCanadianWages and the rest are 0 unless the person lived abroad on December 31, so mnCanadaProvinceTax is
      // never asked of a Minnesota resident; the refusal stands for when Taxi takes Canadian income from one.
      const input = changed("mn-single-renter", { answers: { p1: { hasCanadianIncome: true, canadianWages: "5000", mnCanadaProvinceTax: true } } });
      expect(unhandled(input)).toEqual([]);
      expect(line(input, "MNSCOPE.canada")).toBe("0");
    });
  });

  it("refuses a renter's credit it doesn't work out only where household income leaves room for one", () => {
    // Married filing separately with $140,000 of AGI: the credit's limit is $79,330 of household income, so the rent
    // isn't read and the return is prepared.
    const input = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "18000", mnRentSpecial: true } } });
    expect(unhandled(input)).toEqual([]);
    expect(line(input, "MNRENT.13")).toBe("0");
    // With $40,000 of wages the credit is within reach: refused.
    const lower = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "18000", mnRentSpecial: true } }, slips: lowerWages("mn-married-filing-separately", "p1-w2-0", "40000") });
    expect(unhandled(lower).join(" ")).toMatch(/renter's credit/);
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
    // $82,000 of household income under 65 and with no dependants: over the $79,330 limit, so no credit to refuse.
    const over = changed("mn-married-filing-separately", { answers: { p1: { mnCrpRent: "12000", mnRentSpecial: false } }, slips: lowerWages("mn-married-filing-separately", "p1-w2-0", "82000") });
    delete over.answers.p1!.mnLivedApartAllYear;
    expect(unhandled(over)).toEqual([]);
    expect(asked(over)).not.toContain("mnLivedApartAllYear");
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
      // AGI $400,000: Schedule M1R's subtraction (from $42,000 nothing) and the renter's credit (household income under
      // $79,330) can't apply, so neither spouse is asked about a disability, nor the person preparing about rent.
      const high = golden("mn-joint-high-income-exemptions");
      for (const answers of Object.values(high.answers)) {
        delete answers.mnDisabled;
        delete answers.mnCrpRent;
      }
      for (const personId of ["p1", "p2"]) expect(asked(high, personId)).not.toContain("mnDisabled");
      expect(asked(high, "p1")).not.toContain("mnCrpRent");
      // A parent is in no grade from kindergarten to 12.
      const withParent = golden("mn-hoh-two-children-k12-renter");
      const child = withParent.family.dependants[0]!;
      const { mnK12Grade: _grade, mnK12Expenses: _expenses, mnK12Tuition: _tuition, mnGrandchild: _grandchild, ...answers } = child.answers ?? {};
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

    it("4: someone who can be claimed as a dependent takes the dependent's standard deduction, no exemptions and no renter's or working family credit, claimed or not", () => {
      for (const claimed of [true, false]) {
        const student = changed("mn-dependent-student", { answers: { p1: { claimedAsDependent: claimed, mnCrpRent: "6000" } } });
        expect(line(student, "MN.standard")).toBe("3350");
        expect(line(student, "MN1.5")).toBe("0");
        expect(line(student, "MNRENT.13")).toBe("0");
        expect(line(student, "MNREF.2")).toBe("0");
      }
    });
  });

  it("married filing separately, both itemize or neither does, whichever deducts more together", () => {
    const both = golden("mn-married-filing-separately");
    expect([line(both, "MN.itemizes", "p1"), line(both, "MN.itemizes", "p2")]).toEqual(["0", "0"]);
  });

  it("is required of someone who can be claimed whose federal return is, for self-employment, under the dependent's income test", () => {
    // $3,000 of wages and $1,000 of fees: under the $4,279 dependent's standard deduction, but a federal return is
    // required from $400 of self-employment, so Minnesota's is too ([M1-I] p. 6: "must file a federal return").
    const business = Object.entries(golden("mn-freelancer-single").answers.p1!).filter(([id]) => id.startsWith("business"));
    const input = changed("mn-dependent-student", {
      answers: { p1: { hasSelfEmployment: true, notaryFees: false, ...Object.fromEntries(business.map(([id, value]) => [id, typeof value === "string" && /^\d/.test(value) ? "0" : value])) } },
      add: [{ id: "p1-nec-0", person: "p1", type: "NEC", issuer: "Acme Studio", boxes: { "1A": "1000" } }],
    });
    expect([line(input, "F1040.9"), line(input, "MN.standardDependent")]).toEqual(["4000", "4279"]);
    expect(line(input, "MN.required")).toBe("1");
    expect(line(golden("mn-dependent-student"), "MN.required")).toBe("0");
  });

  it("says once, in the words every state's return uses, that Minnesota's filing requirement doesn't ask for the return", () => {
    const evaluation = new Evaluation(rules, golden("mn-dependent-student"));
    const minnesota = rules.states.find((state) => state.code === "MN")!;
    const said = [...notesOf(rules, evaluation, "p1", "finish"), ...stateNotes(minnesota, (id) => evaluation.line("p1", id).value)];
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
