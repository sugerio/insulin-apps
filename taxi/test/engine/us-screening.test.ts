import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, mailOf, notesOf, printBlockers } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";

// What the 2025 US return can't do yet, and the numbers its credits need (figures: SUG-4226 §1 to §4, SUG-7313 for
// community property). Each question is asked only where its answer changes the return, and an answer to a question the
// return no longer asks changes nothing: no line, message, form to add or note.

const rules = rulesFor("us", 2025)!;
/**
 * The note on every US return of the credits it doesn't take (forms.yaml notes.CREDITS, SUG-8975), and on every one with a
 * W-2 of educator expenses (notes.EDUCATOR, SUG-7739), left out where a test lists a return's own notes.
 */
const notOnEveryReturn = (note: string) =>
  !note.startsWith("This return doesn't claim these credits, which this app doesn't work out yet:") && !note.startsWith("Taxi doesn't take the deduction for educator expenses");
const golden = (name: string) => goldenInput(`us-2025/${name}`);
const withAnswers = (input: EngineInput, personId: string, answers: Record<string, string | boolean>): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
/** Everything a return shows, from each adult's side: its lines, what it needs, what it refuses, and what Finish names. */
const shown = (input: EngineInput) => {
  const evaluation = new Evaluation(rules, input);
  const result = evaluation.result();
  return {
    people: result.people.map(({ personId, lines, missing, estimates, unhandled }) => ({
      personId,
      lines,
      missing,
      estimates,
      unhandled,
      toAdd: formsToAdd(rules, evaluation, personId),
      finish: notesOf(rules, evaluation, personId, "finish").filter(notOnEveryReturn),
      worksheet: notesOf(rules, evaluation, personId, "worksheet").filter(notOnEveryReturn),
      mail: mailOf(rules, evaluation, personId),
    })),
    dependants: result.dependants.map(({ dependantId, missing, estimates }) => ({ dependantId, missing, estimates })),
  };
};
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const total = (input: EngineInput, personId = "p1") => person(input, personId).lines.find((line) => line.id === "F1040.24")?.value ?? null;
const refused = (input: EngineInput, personId = "p1") => person(input, personId).unhandled.join(" ");
const asked = (input: EngineInput, personId = "p1") => person(input, personId).questions;

describe("the 2025 US screening", () => {
  // A single filer in Florida with $30,000 of wages (died-in-year.json and the like, with every answer No).
  const single = () => golden("marketplace-no-advance");
  const answers = (extra: Record<string, string | boolean>) => withAnswers(single(), "p1", { hasMarketplace: false, ...extra });

  it("refuse what the return can't do yet, with the figures' words, and give a total otherwise", () => {
    const cases: [string, EngineInput, RegExp][] = [
      ["someone who died in 2025", answers({ died: "inYear" }), /someone who has died isn't prepared by this app yet.*may need Form 1310/],
      ["someone who died in 2026, before the 2025 return was filed", answers({ died: "afterYear" }), /someone who has died isn't prepared by this app yet/],
      ["advance payments of the premium tax credit", answers({ hasMarketplace: true, marketplaceAdvance: "yes" }), /must include Form 8962, which this app doesn't prepare yet/],
      ["a digital asset sold", answers({ digitalAssets: true, digitalAssetsDisposed: "yes" }), /Form 8949 and Schedule D/],
      ["digital assets from staking", answers({ digitalAssets: true, digitalAssetsRewards: "yes" }), /Schedule 1, line 8v/],
    ];
    for (const [what, input, message] of cases) {
      expect(total(input), what).toBeNull();
      expect(refused(input), what).toMatch(message);
    }
    const handled: Record<string, string | boolean>[] = [{ died: "no" }, { hasMarketplace: true, marketplaceAdvance: "no" }, { digitalAssets: true, digitalAssetsWages: "yes" }, { digitalAssets: true, digitalAssetsBusiness: "yes" }, { digitalAssets: true, digitalAssetsGift: "yes" }];
    for (const extra of handled) {
      expect(total(answers(extra)), JSON.stringify(extra)).toBe("1475");
      expect(refused(answers(extra))).toBe("");
    }
  });

  it("refuse a joint return when either spouse has died, or either one's digital assets aren't worked out", () => {
    const joint = golden("cp-texas-joint");
    expect(total(joint)).toBe("7746");
    expect(refused(withAnswers(joint, "p2", { died: "inYear" }))).toMatch(/someone who has died/);
    expect(refused(withAnswers(joint, "p2", { digitalAssets: true, digitalAssetsDisposed: "yes" }))).toMatch(/Form 8949/);
  });

  it("note Marketplace coverage without advance payments, name nothing for it, and ask neither question of someone who can be claimed", () => {
    const [coverage] = shown(answers({ hasMarketplace: true, marketplaceAdvance: "no" })).people;
    expect(coverage!.finish).toEqual([expect.stringMatching(/^This return doesn't claim the premium tax credit for the Marketplace coverage/)]);
    expect(coverage!.worksheet).toEqual(coverage!.finish);
    expect(coverage!.toAdd.map((each) => each.form).join(" ")).not.toMatch(/8962/);
    const claimable = answers({ canBeClaimed: true, hasMarketplace: true, marketplaceAdvance: "yes" });
    expect(asked(claimable)).not.toContain("hasMarketplace");
    expect(asked(claimable)).not.toContain("marketplaceAdvance");
    expect(refused(claimable)).toBe("");
    // Asked once for a joint return, on the person preparing's: the spouse's page reads it.
    const joint = withAnswers(golden("cp-texas-joint"), "p1", { hasMarketplace: true, marketplaceAdvance: "yes" });
    expect(asked(joint, "p2")).not.toContain("hasMarketplace");
    expect(refused(joint)).toMatch(/Form 8962/);
  });

  it("ask the digital-asset question of everyone, with no usual answer, and what happened only after a yes", () => {
    const unanswered = single();
    delete unanswered.answers.p1!.digitalAssets;
    expect(person(unanswered).missing.map((item) => item.question)).toContain("digitalAssets");
    expect(total(unanswered)).toBeNull();
    expect(asked(single())).toContain("digitalAssets");
    expect(asked(single())).not.toContain("digitalAssetsDisposed");
    expect(asked(answers({ digitalAssets: true }))).toEqual(expect.arrayContaining(["digitalAssetsDisposed", "digitalAssetsGift", "digitalAssetsWages", "digitalAssetsBusiness", "digitalAssetsRewards"]));
    const [gift] = shown(answers({ digitalAssets: true, digitalAssetsGift: "yes", digitalAssetsWages: "yes" })).people;
    expect(gift!.toAdd).toEqual([{ form: "Form 709, United States Gift (and Generation-Skipping Transfer) Tax Return", why: "because you gave a digital asset as a gift: you may need to file it. It isn't part of this return" }]);
    expect(gift!.finish).toEqual(["Digital assets paid to you as wages are already in box 1 of your W-2"]);
  });

  it("change nothing with an answer to a question no longer asked", () => {
    // What happened with digital assets after the question is No; advance payments after Marketplace coverage is No.
    expect(shown(answers({ digitalAssets: false, digitalAssetsDisposed: "yes", digitalAssetsGift: "yes", digitalAssetsWages: "yes" }))).toEqual(shown(answers({ digitalAssets: false })));
    expect(shown(answers({ hasMarketplace: false, marketplaceAdvance: "yes" }))).toEqual(shown(answers({ hasMarketplace: false })));
    // An ITIN after the person has a valid social security number.
    for (const tin of ["ssn", "itin", "renewing", "applying", "none"]) expect(shown(answers({ tin })), tin).toEqual(shown(answers({})));
    const parent = golden("filer-without-ssn");
    const valid = withAnswers(parent, "p1", { hasValidSSN: true });
    delete valid.answers.p1!.tin;
    for (const tin of ["ssn", "itin", "renewing", "applying", "none"]) expect(shown(withAnswers(valid, "p1", { tin })), tin).toEqual(shown(valid));
    // A dependant's number once they have a social security number.
    const child = golden("odc-dependant-itin");
    const withSsn = structuredClone(child);
    withSsn.family.dependants[0]!.answers = { ...withSsn.family.dependants[0]!.answers, hasSSN: true };
    delete withSsn.family.dependants[0]!.answers!.dependantTin;
    const stale = structuredClone(withSsn);
    stale.family.dependants[0]!.answers!.dependantTin = "applying";
    expect(shown(stale)).toEqual(shown(withSsn));
  });

  describe("an ITIN and Form W-7", () => {
    it("ask the number only once the person has no valid social security number, and a dependant's once they have none", () => {
      const unanswered = single();
      delete unanswered.answers.p1!.hasValidSSN;
      expect(asked(unanswered)).toContain("hasValidSSN");
      expect(asked(unanswered)).not.toContain("tin");
      expect(asked(answers({ hasValidSSN: true }))).not.toContain("tin");
      expect(asked(answers({ hasValidSSN: false, tin: "itin" }))).toContain("tin");
      const result = (input: EngineInput) => new Evaluation(rules, input).result().dependants[0]!.questions;
      expect(result(golden("odc-dependant-itin"))).toContain("dependantTin");
      const withSsn = golden("odc-dependant-itin");
      withSsn.family.dependants[0]!.answers = { ...withSsn.family.dependants[0]!.answers, hasSSN: true };
      expect(result(withSsn)).not.toContain("dependantTin");
    });

    it("name Form W-7 for each person applying or renewing, with the ITIN Operation's address in place of the usual one", () => {
      const [adult] = shown(answers({ hasValidSSN: false, tin: "applying" })).people;
      expect(adult!.toAdd).toEqual([{ form: expect.stringMatching(/^Form W-7, Application for IRS Individual Taxpayer Identification Number/), why: expect.stringMatching(/^because you are applying for an ITIN: attach each Form W-7 to the front of this return/) }]);
      expect(adult!.mail).toMatch(/^Mail the return, with each Form W-7 and its documents, to: Internal Revenue Service, ITIN Operation, P\.O\. Box 149342, Austin, TX 78714-9342\. Don't use the address on irs\.gov\/WhereToFile$/);
      const [renewing] = shown(answers({ hasValidSSN: false, tin: "renewing" })).people;
      expect(renewing!.toAdd[0]!.why).toMatch(/^because your ITIN has expired: attach Form W-7, marked as a renewal/);
      expect(renewing!.mail).toMatch(/ITIN Operation/);
      // With an ITIN: no Form W-7, the usual mailing line, and a note on Finish only.
      const [itin] = shown(answers({ hasValidSSN: false, tin: "itin" })).people;
      expect(itin!.toAdd).toEqual([]);
      expect(itin!.mail).toBeNull();
      expect(itin!.finish).toEqual(["Write your ITIN where the return asks for a social security number"]);
      expect(itin!.worksheet).toEqual([]);
    });

    it("say for each spouse and dependant which credit needs their ITIN, only when the return claims it", () => {
      // G1 with the dependant applying: the credit for other dependents needs Tomas's ITIN.
      const dependant = golden("odc-dependant-applying");
      const [rosa] = shown(dependant).people;
      expect(rosa!.toAdd).toEqual([
        {
          form: expect.stringMatching(/^Form W-7/),
          why: expect.stringMatching(/^because Tomas Vega is applying for an ITIN: .* The IRS issues or renews an ITIN for a spouse or dependant only when .*\. The credit for other dependents on this return needs Tomas Vega's ITIN\. It counts as issued in time if this application is made by the return's due date \(with extensions\) and the IRS issues the ITIN from it$/),
        },
      ]);
      expect(rosa!.mail).toMatch(/ITIN Operation/);
      // G4 with the spouse renewing: the child tax credit needs Mina's ITIN, and may not be allowed unless renewed.
      const [leo] = shown(golden("ctc-joint-spouse-renewing")).people;
      expect(leo!.toAdd.map((each) => each.why)).toEqual([expect.stringMatching(/^because your spouse's ITIN has expired: .*\. The child tax credit on this return needs your spouse's ITIN, and may not be allowed unless the IRS renews it$/)]);
      // Applying with no credit claimed (no dependants): no credit sentence.
      expect(shown(answers({ hasValidSSN: false, tin: "applying" })).people[0]!.toAdd[0]!.why).not.toMatch(/credit/);
      // With no number: no Form W-7, and the note says which credit the return doesn't claim.
      const [kai] = shown(golden("odc-filer-no-number")).people;
      expect(kai!.toAdd).toEqual([]);
      expect(kai!.finish).toEqual([expect.stringMatching(/^If you don't have a social security number and can't get one, the IRS asks you to apply for an ITIN .*Without an SSN or ITIN for you, this return doesn't claim the credit for other dependents$/)]);
      const [park] = shown(golden("ctc-joint-spouse-no-number")).people;
      expect(park!.finish).toEqual([expect.stringMatching(/^If your spouse doesn't have a social security number .*this return doesn't claim the child tax credit or the credit for other dependents$/)]);
      const [vega] = shown(golden("odc-dependant-no-number")).people;
      expect(vega!.finish).toEqual([expect.stringMatching(/^Tomas Vega needs a social security number, an ITIN or an ATIN.*Without one, Taxi leaves Tomas Vega out of that credit$/)]);
      // None of these notes is on the printed worksheet.
      for (const each of [kai, park, vega]) expect(each!.worksheet).toEqual([]);
    });

    it("wait on a joint return for the spouse's number, though only the W-7 line and the mailing line read it", () => {
      // No dependants, so no line reads Jamie's number: unanswered, the return must not print with the usual address.
      const joint = withAnswers(golden("cp-texas-joint"), "p2", { hasValidSSN: false });
      const [taylor, jamie] = new Evaluation(rules, joint).result().people;
      expect(taylor!.lines.every((line) => line.status === "complete")).toBe(true);
      const year = { rules, issues: [], answers: joint.answers as Record<string, Record<string, string | boolean>>, slips: [] };
      expect(printBlockers(year, taylor!, { name: "Jamie Brooks", result: jamie!, joint: true })).toContainEqual({
        text: "Jamie Brooks: needed: The number the IRS knows you by.",
        question: "tin",
        personId: "p2",
      });
    });

    it("name no Form W-7 for a dependant, nor say anything of their number, on a return that can't claim dependants", () => {
      // Someone who can be claimed as a dependent claims no one (US.claimsDependants): Tomas isn't on this return.
      const claimable = withAnswers(golden("odc-dependant-applying"), "p1", { canBeClaimed: true, claimerRefundOnly: false });
      const [rosa] = shown(claimable).people;
      expect(rosa!.toAdd).toEqual([]);
      expect(rosa!.mail).toBeNull();
      const none = withAnswers(golden("odc-dependant-no-number"), "p1", { canBeClaimed: true });
      expect(shown(none).people[0]!.finish).toEqual([]);
      expect(new Evaluation(rules, claimable).result().dependants[0]!.questions).not.toContain("dependantTin");
    });
  });

  describe("wages in another state", () => {
    /** One W-2 reported to `state`, with `withheld` of its tax in box 17, for a resident of `home`. */
    const working = (home: string, state: string, withheld: string) => {
      const input = answers({});
      input.people[0] = { ...input.people[0]!, province: home };
      input.slips = [{ ...input.slips[0]!, boxes: { ...input.slips[0]!.boxes, 15: state, 16: "30000", 17: withheld } }];
      return shown(input).people[0]!;
    };

    it("name the other state's nonresident return where it taxes the wages, and its tax withheld is settled there", () => {
      const texas = working("TX", "NY", "900");
      expect(texas.toAdd).toEqual([
        {
          form: "New York's nonresident return",
          why: "because a W-2 shows wages reported to New York, which taxes wages a nonresident earned there: you may need to file it, depending on New York's rules, and it's where New York tax withheld (box 17) is settled. Taxi doesn't prepare it. If you kept a permanent place of abode in New York State for substantially all of 2025 and spent 184 days or more there, you may be a New York resident for 2025 (a statutory resident) unless you were in active military service. New York then taxes you on Form IT-201, not its nonresident return, though your home is in another state. Taxi prepares Form IT-201 only for someone whose home is in New York",
        },
      ]);
      // A resident of a state with its own income tax that Taxi doesn't prepare: its return may give a credit.
      expect(working("GA", "AL", "0").toAdd[0]!.why).toMatch(/\. Your Georgia return may give a credit for tax paid to Alabama$/);
      // DC taxes its residents too, though it taxes no nonresident's wages: its return takes the place of its line.
      expect(working("DC", "PA", "300").toAdd[0]!.why).toMatch(/\. Your DC return may give a credit for tax paid to Pennsylvania$/);
      // Arizona taxes a Virginia resident's wages: no agreement, only an election not to withhold.
      expect(working("VA", "AZ", "200").toAdd.map((each) => each.form)).toEqual(["Arizona's nonresident return"]);
    });

    it("note an agreement between the two states, naming its refund form only when its tax was withheld", () => {
      const ohio = working("OH", "IN", "300");
      expect(ohio.toAdd).toEqual([]);
      expect(ohio.finish).toEqual([
        "Under the agreement between Ohio and Indiana, Indiana generally doesn't tax an Ohio resident's wages; conditions apply. To get back Indiana tax withheld on them (box 17), you file Indiana's Form IT-40RNR, which Taxi doesn't prepare. If you qualify, your employer can stop the withholding when you give it Indiana's Form WH-47. Indiana county tax may still apply",
      ]);
      expect(ohio.worksheet).toEqual(ohio.finish);
      expect(working("OH", "IN", "0").finish).toEqual(["Under the agreement between Ohio and Indiana, Indiana generally doesn't tax an Ohio resident's wages; conditions apply. Indiana county tax may still apply"]);
      expect(working("PA", "MD", "0").finish).toEqual(["Under the agreement between Pennsylvania and Maryland, Maryland generally doesn't tax a Pennsylvania resident's wages; conditions apply. Maryland may still tax them at its county rate"]);
      expect(working("VA", "DC", "500").finish).toEqual([
        "DC doesn't tax the wages of someone who wasn't a DC resident in 2025: not domiciled in DC, and without a home there for 183 days or more. If that was you, to get back DC tax withheld on them (box 17 of the W-2), you file DC Form D-40B, which Taxi doesn't prepare",
      ]);
    });

    it("say nothing of a state with no income tax on wages, nor of the person's own state", () => {
      for (const [home, state] of [["FL", "TX"], ["OH", "OH"]] as const) {
        const each = working(home, state, "0");
        expect([each.toAdd, each.finish], `${home} ${state}`).toEqual([[], []]);
      }
    });

    it("say where California's and New York's returns claim the credit for tax paid to the other state", () => {
      expect(working("CA", "OR", "0").toAdd[0]!.why).toMatch(/\. Your California return includes these wages; the credit is claimed on Oregon's nonresident return, not on Schedule S$/);
      expect(working("CA", "CO", "0").toAdd[0]!.why).toMatch(/\. Your California return includes these wages; a credit for tax paid to Colorado, if one applies, is claimed on Schedule S$/);
      expect(working("NY", "NJ", "0").toAdd[0]!.why).toMatch(/\. Your New York return includes these wages; a credit for tax paid to New Jersey, if one applies, is claimed on Form IT-112-R$/);
    });

    it("name a spouse's on a joint return, with the spouse's own state", () => {
      const input = golden("cp-texas-joint");
      input.people[1] = { ...input.people[1]!, province: "OH" };
      input.slips = input.slips.map((slip) => (slip.person === "p2" ? { ...slip, boxes: { ...slip.boxes, 15: "MI", 17: "0" } } : slip));
      const [taylor] = shown(input).people;
      expect(taylor!.finish).toEqual(["Your spouse's W-2: Under the agreement between Ohio and Michigan, Michigan generally doesn't tax an Ohio resident's wages; conditions apply"]);
    });
  });

  describe("community property", () => {
    const separate = () => golden("married-filing-separately");
    const m3a = /^Your spouse's permanent legal home, or a former spouse's, was in a community property state/;

    it("wait for the spouse's own answer, with the spouse's return here, and never count it as No", () => {
      const unanswered = separate();
      delete unanswered.answers.p2!.livedInCommunityState;
      expect(total(unanswered, "p1")).toBeNull();
      expect(person(unanswered, "p2").missing.map((item) => item.question)).toContain("livedInCommunityState");
      expect(person(unanswered, "p1").missing.map((item) => item.question)).not.toContain("livedInCommunityState");
      const yes = withAnswers(separate(), "p2", { livedInCommunityState: true });
      expect(person(yes, "p1").unhandled).toEqual([expect.stringMatching(m3a)]);
      expect(person(yes, "p2").unhandled).toEqual([expect.stringMatching(/^Your permanent legal home was in a community property state while you were married in 2025, so some income, deductions and tax withheld from that time, yours and your spouse's, may/)]);
      expect(total(separate(), "p1")).not.toBeNull();
    });

    it("read the spouse's state and answers, never the spouse's own result, so the returns don't read each other in a circle", () => {
      for (const id of ["SCOPE.communityProperty", "US.cpMarried", "US.cpPartnerScope", "US.cpPartners", "US.cpEarlier"]) {
        expect(rules.lines.get(id)!.text, id).not.toMatch(/spouse\.line\.(SCOPE|US\.cpMarried|US\.cpPartnerScope)/);
      }
      // The state on December 31 refuses on its own, before any question: the spouse's question isn't read then.
      const california = separate();
      california.people[1] = { ...california.people[1]!, province: "CA" };
      delete california.answers.p2!.livedInCommunityState;
      expect(person(california, "p1").unhandled).toEqual([expect.stringMatching(/^With your spouse living in a community property state/)]);
      expect(person(california, "p2").unhandled).toEqual([expect.stringMatching(/^Filing separately while you live in a community property state/)]);
    });

    it("ask each question only where its answer can still change the return", () => {
      const joint = golden("cp-texas-joint");
      for (const question of ["livedInCommunityState", "spouseLivedInCommunityState", "heldCommunityProperty", "registeredPartnerInCommunityState"]) {
        expect(asked(joint, "p1"), question).not.toContain(question);
      }
      expect(asked(joint, "p1")).toEqual(expect.arrayContaining(["partnerNotMarried", "earlierMarriageInCommunityState"]));
      // On the spouse's page of a joint return, Q4 and Q5 are read from the person preparing's.
      expect(asked(joint, "p2")).not.toContain("partnerNotMarried");
      expect(asked(joint, "p2")).not.toContain("earlierMarriageInCommunityState");
      // Q5 isn't asked once Q4 is Yes.
      expect(asked(withAnswers(joint, "p1", { partnerNotMarried: true }), "p1")).not.toContain("earlierMarriageInCommunityState");
      // Single or widowed: only Q3.
      const single = golden("cp-registered-partner-oregon");
      expect(asked(single).filter((id) => /CommunityState|partnerNotMarried|heldCommunityProperty|earlierMarriage/.test(id))).toEqual(["registeredPartnerInCommunityState"]);
      // Filing separately: Q4, Q1, Q2, Q6, Q3, each after the one before is No; none after a state of the nine refuses.
      const asks = (input: EngineInput) => asked(input).filter((id) => /CommunityState|partnerNotMarried|heldCommunityProperty|earlierMarriage/.test(id));
      expect(asks(golden("cp-separate-earlier-partnership-washington"))).toEqual(["partnerNotMarried", "livedInCommunityState", "spouseLivedInCommunityState", "heldCommunityProperty", "registeredPartnerInCommunityState"]);
      expect(asks(golden("cp-move-texas-to-florida-separate"))).toEqual(["partnerNotMarried", "livedInCommunityState"]);
      expect(asks(golden("cp-spouse-california-oregon-separate"))).toEqual([]);
      // With the spouse's return here, Q2 is asked (for a former spouse) once the spouse's state and own Q1 are No.
      expect(asks(separate())).toEqual(["partnerNotMarried", "livedInCommunityState", "spouseLivedInCommunityState", "heldCommunityProperty", "registeredPartnerInCommunityState"]);
      expect(asks(withAnswers(separate(), "p2", { livedInCommunityState: true }))).toEqual(["partnerNotMarried", "livedInCommunityState"]);
      // Divorced or legally separated: Q1, Q2, Q6, Q3, without Q4.
      expect(asks(golden("cp-divorced-2020-texas"))).toEqual(["livedInCommunityState", "spouseLivedInCommunityState", "heldCommunityProperty", "registeredPartnerInCommunityState"]);
    });

    it("change nothing with an answer whose question no longer applies", () => {
      const joint = golden("cp-texas-joint");
      const stale = { livedInCommunityState: true, spouseLivedInCommunityState: true, heldCommunityProperty: true, registeredPartnerInCommunityState: true };
      // Q1, Q2, Q6 and Q3 on a joint return.
      expect(shown(withAnswers(withAnswers(joint, "p1", stale), "p2", stale))).toEqual(shown(joint));
      // Q5 on a separate return.
      expect(shown(withAnswers(separate(), "p1", { earlierMarriageInCommunityState: true }))).toEqual(shown(separate()));
      // Q1, Q2, Q6 and Q5 of a single filer, and Q4 once the partner is removed.
      const single = golden("cp-registered-partner-oregon");
      expect(shown(withAnswers(single, "p1", { ...stale, registeredPartnerInCommunityState: false, partnerNotMarried: true, earlierMarriageInCommunityState: true }))).toEqual(shown(single));
      // The spouse's Q1 once the spouse's state is one of the nine: the state refuses on its own.
      const california = separate();
      california.people[1] = { ...california.people[1]!, province: "CA" };
      expect(shown(withAnswers(california, "p2", { livedInCommunityState: true }))).toEqual(shown(california));
    });

    it("read each separate return's income question on its own return only", () => {
      // The spouse's Q6 unanswered leaves this return worked out; the spouse's Yes refuses only the spouse's.
      const unanswered = separate();
      delete unanswered.answers.p2!.heldCommunityProperty;
      expect(total(unanswered, "p1")).not.toBeNull();
      expect(total(unanswered, "p2")).toBeNull();
      const yes = withAnswers(separate(), "p2", { heldCommunityProperty: true });
      expect(refused(yes, "p1")).toBe("");
      expect(refused(yes, "p2")).toMatch(/^Income in 2025, while you were married, from a pension/);
    });
  });
});
