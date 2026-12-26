import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The interest, dividend and foreign account conditions the US return doesn't take, named instead of left out (SUG-8980,
// from the 2025 audit's gaps schd-G9, schd-G12, schd-G13, schd-G14, sbiz-G10 and s1a23-G12, SUG-8913): Form 1099-OID and
// a seller-financed mortgage's interest, amounts received as a nominee, nondividend distributions over the basis, REIT
// dividends on shares held 45 days or less, a foreign trust, and foreign accounts of someone living in the United States.
// The rules are 2025's (rules/us/2025/), which 2026 extends; the cases are 2026's. Each question is asked only where its
// answer changes the return, and an answer to a question the return no longer asks changes nothing: no line, message,
// form to add or note.

const rules = rulesFor("us", 2026)!;
const golden = (name: string) => structuredClone((JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026", `${name}.json`), "utf8")) as { input: EngineInput }).input);
const withAnswers = (input: EngineInput, personId: string, answers: Record<string, string | boolean>): EngineInput => ({
  ...input,
  answers: { ...input.answers, [personId]: { ...input.answers[personId], ...answers } },
});
const withBoxes = (input: EngineInput, slipId: string, boxes: Record<string, string>): EngineInput => ({
  ...input,
  slips: input.slips.map((slip) => (slip.id === slipId ? { ...slip, boxes: { ...slip.boxes, ...boxes } } : slip)),
});
/** The input with one slip moved to another person's return. */
const movedTo = (input: EngineInput, slipId: string, personId: string): EngineInput => ({
  ...input,
  slips: input.slips.map((slip) => (slip.id === slipId ? { ...slip, person: personId } : slip)),
});
const person = (input: EngineInput, personId = "p1") => new Evaluation(rules, input).result().people.find((each) => each.personId === personId)!;
const refused = (input: EngineInput, personId = "p1") => person(input, personId).unhandled;
const asked = (input: EngineInput, personId = "p1") => person(input, personId).questions;
/** Everything one return shows: its lines, what it needs, refuses and assumes, and what Finish and the worksheet name. */
const shown = (input: EngineInput, personId = "p1") => {
  const evaluation = new Evaluation(rules, input);
  const { lines, missing, unhandled } = evaluation.result().people.find((each) => each.personId === personId)!;
  return {
    lines,
    missing,
    unhandled,
    toAdd: formsToAdd(rules, evaluation, personId),
    finish: notesOf(rules, evaluation, personId, "finish"),
    worksheet: notesOf(rules, evaluation, personId, "worksheet"),
  };
};
const total = (input: EngineInput, personId = "p1") => person(input, personId).lines.find((each) => each.id === "F1040.24")?.value ?? null;
const forms = (input: EngineInput, personId = "p1") => formsToAdd(rules, new Evaluation(rules, input), personId).map((each) => each.form);
const help = (id: string, year = 2026) => rulesFor("us", year)!.questions.get(id)!.help ?? "";

const OTHER_INTEREST = /^Original issue discount \(Form 1099-OID\) and interest on a mortgage you hold for property you sold go on Schedule B, Part I/;
const OTHER_INTEREST_SPOUSE = /^Your spouse's original issue discount \(Form 1099-OID\) or interest on a mortgage they hold for property they sold goes on Schedule B, Part I/;
const NOMINEE = /^Interest or dividends you received as a nominee come out of the totals on Schedule B \(a Nominee Distribution in Part I or II\), which is then required whatever the totals, and you give the owner a Form 1099-INT or 1099-DIV unless the owner is your spouse/;
const NOMINEE_SPOUSE = /^Your spouse received interest or dividends as a nominee, which come out of the totals on Schedule B/;
const NONDIVIDEND = /^Nondividend distributions \(box 3 of a Form 1099-DIV\) more than your basis in the shares they were paid on are a capital gain, reported on Form 8949 and Schedule D/;
const NONDIVIDEND_SPOUSE = /^Your spouse's nondividend distributions \(box 3 of a Form 1099-DIV\) more than their basis in the shares they were paid on are a capital gain/;
const REIT = /^Section 199A dividends \(box 5 of a Form 1099-DIV\) on shares held 45 days or less, or that you must pay to someone else, aren't qualified REIT dividends for the qualified business income deduction \(Form 8995, line 6\)/;
const REIT_SPOUSE = /^Some of your spouse's section 199A dividends \(box 5 of a Form 1099-DIV\) are on shares held 45 days or less, or must be paid to someone else/;
const TRUST = /^A distribution from a foreign trust, or being its grantor or a transferor to it, is reported on Schedule B, line 8, and Form 3520/;
const TRUST_SPOUSE = /^Your spouse received a distribution from, or was a grantor of or a transferor to, a foreign trust/;

describe("the 2026 US return's interest and dividends it doesn't take", () => {
  // Single, Florida, $40,000 of wages and $120 of interest: Form 1040 line 24 is $2,635.
  const single = () => golden("single-wages-interest");
  // Single, Florida, $60,000 of wages and a fund's 1099-DIV with $300 of REIT dividends (box 5) and $45 of foreign tax.
  const dividends = () => golden("dividends-qualified-single");
  // Married filing jointly, Florida: Omar's 1099-DIV and 1099-B summaries, and Lena's W-2. Line 24 is $26,525.
  const joint = () => golden("capital-gains-broker-joint");
  const omarsDiv = "p1-div-0";

  it("ask every adult about Form 1099-OID and a seller-financed mortgage's interest, refuse a Yes, and change nothing on No", () => {
    expect(asked(single())).toContain("hasOtherInterest");
    expect(asked(joint(), "p2")).toContain("hasOtherInterest");
    expect(total(single())).toBe("2635");
    const no = withAnswers(single(), "p1", { hasOtherInterest: false });
    expect(shown(no)).toEqual(shown(single()));
    const yes = withAnswers(single(), "p1", { hasOtherInterest: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(OTHER_INTEREST)]);
    // The spouse's is named as the spouse's on the joint return.
    const theirs = withAnswers(joint(), "p2", { hasOtherInterest: true });
    expect(refused(theirs, "p1")).toEqual([expect.stringMatching(OTHER_INTEREST_SPOUSE)]);
  });

  it("ask about nominee amounts only with interest or dividends on a 1099, refuse a Yes, and change nothing on No", () => {
    const none = { ...single(), slips: single().slips.filter((slip) => slip.type !== "INT") };
    expect(asked(none)).not.toContain("nomineeAmounts");
    // An answer left from before the 1099-INT was removed changes nothing.
    expect(shown(withAnswers(none, "p1", { nomineeAmounts: true }))).toEqual(shown(none));
    expect(asked(single())).toContain("nomineeAmounts");
    expect(asked(dividends())).toContain("nomineeAmounts");
    expect(shown(withAnswers(single(), "p1", { nomineeAmounts: false }))).toEqual(shown(single()));
    const yes = withAnswers(dividends(), "p1", { nomineeAmounts: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(NOMINEE)]);
    // Lena has no 1099: she isn't asked; Omar's 1099-DIV, moved to her, makes her asked, and her Yes is named as hers.
    expect(asked(joint(), "p2")).not.toContain("nomineeAmounts");
    const hers = withAnswers(movedTo(joint(), omarsDiv, "p2"), "p2", { nomineeAmounts: true });
    expect(asked(hers, "p2")).toContain("nomineeAmounts");
    expect(refused(hers, "p1")).toEqual([expect.stringMatching(NOMINEE_SPOUSE)]);
  });

  it("ask about nondividend distributions over the basis only with box 3, refuse a Yes, and note the basis on No", () => {
    expect(asked(dividends())).not.toContain("nondividendOverBasis");
    const box3 = withBoxes(dividends(), "p1-div-0", { 3: "2000" });
    expect(asked(box3)).toContain("nondividendOverBasis");
    const yes = withAnswers(box3, "p1", { nondividendOverBasis: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(NONDIVIDEND)]);
    // No: the lines are those without box 3, and Finish and the worksheet say the basis is lower.
    const no = withAnswers(box3, "p1", { nondividendOverBasis: false });
    expect(shown(no).lines).toEqual(shown(dividends()).lines);
    const note = /^The nondividend distributions in box 3 of your Forms 1099-DIV aren't on this return: they lower your basis in the shares/;
    expect(shown(no).finish).toContainEqual(expect.stringMatching(note));
    expect(shown(no).worksheet).toContainEqual(expect.stringMatching(note));
    expect(shown(dividends()).finish).not.toContainEqual(expect.stringMatching(note));
    // An answer left from before box 3 was emptied changes nothing.
    expect(shown(withAnswers(dividends(), "p1", { nondividendOverBasis: true }))).toEqual(shown(dividends()));
    // On a joint return, the spouse's box 3: her Yes is named as hers, her No is a note of hers.
    const hers = withBoxes(movedTo(joint(), omarsDiv, "p2"), omarsDiv, { 3: "500" });
    expect(asked(hers, "p2")).toContain("nondividendOverBasis");
    expect(refused(withAnswers(hers, "p2", { nondividendOverBasis: true }), "p1")).toEqual([expect.stringMatching(NONDIVIDEND_SPOUSE)]);
    const spouseNote = /^The nondividend distributions in box 3 of your spouse's Forms 1099-DIV aren't on this return: they lower their basis in the shares/;
    expect(shown(withAnswers(hers, "p2", { nondividendOverBasis: false })).finish).toContainEqual(expect.stringMatching(spouseNote));
    expect(shown(withAnswers(hers, "p2", { nondividendOverBasis: false })).worksheet).toContainEqual(expect.stringMatching(spouseNote));
  });

  it("ask about REIT dividends on shares held 45 days or less only with box 5, refuse a Yes, and change nothing on No", () => {
    expect(asked(dividends())).toContain("reitShortHeld");
    expect(asked(single())).not.toContain("reitShortHeld");
    expect(asked(joint())).not.toContain("reitShortHeld");
    expect(shown(withAnswers(dividends(), "p1", { reitShortHeld: false }))).toEqual(shown(dividends()));
    const yes = withAnswers(dividends(), "p1", { reitShortHeld: true });
    expect(total(yes)).toBeNull();
    expect(refused(yes)).toEqual([expect.stringMatching(REIT)]);
    const hers = withAnswers(withBoxes(movedTo(joint(), omarsDiv, "p2"), omarsDiv, { 5: "400" }), "p2", { reitShortHeld: true });
    expect(refused(hers, "p1")).toEqual([expect.stringMatching(REIT_SPOUSE)]);
    expect(shown(withAnswers(single(), "p1", { reitShortHeld: true }))).toEqual(shown(single()));
  });

  it("ask every adult about foreign accounts and a foreign trust: accounts name Schedule B and the FBAR, a trust is refused", () => {
    // Living in Florida (schd-G13's case): asked, and No changes nothing.
    expect(asked(single())).toEqual(expect.arrayContaining(["hasForeignAccounts", "foreignTrust"]));
    expect(asked(joint(), "p2")).toEqual(expect.arrayContaining(["hasForeignAccounts", "foreignTrust"]));
    expect(forms(single())).toEqual([]);
    expect(shown(withAnswers(single(), "p1", { hasForeignAccounts: false, foreignTrust: false }))).toEqual(shown(single()));
    const accounts = withAnswers(single(), "p1", { hasForeignAccounts: true });
    expect(total(accounts)).toBe("2635");
    expect(forms(accounts)).toEqual(["Schedule B (Form 1040), Interest and Ordinary Dividends", "FinCEN Form 114, Report of Foreign Bank and Financial Accounts (the FBAR)"]);
    expect(shown(accounts).toAdd.find((each) => each.form.startsWith("Schedule B"))!.why).toMatch(/or you had a financial account in a foreign country/);
    // On a joint return, the spouse's accounts name them on the return of the couple.
    const hers = withAnswers(joint(), "p2", { hasForeignAccounts: true });
    expect(forms(hers)).toEqual(expect.arrayContaining(["FinCEN Form 114, Report of Foreign Bank and Financial Accounts (the FBAR)"]));
    expect(forms(joint())).not.toContain("FinCEN Form 114, Report of Foreign Bank and Financial Accounts (the FBAR)");
    const trust = withAnswers(single(), "p1", { foreignTrust: true });
    expect(total(trust)).toBeNull();
    expect(refused(trust)).toEqual([expect.stringMatching(TRUST)]);
    expect(refused(withAnswers(joint(), "p2", { foreignTrust: true }), "p1")).toEqual([expect.stringMatching(TRUST_SPOUSE)]);
    // Married filing separately: each spouse's answer is on their own return.
    const separate = withAnswers(golden("married-filing-separately"), "p2", { foreignTrust: true, hasForeignAccounts: true });
    expect(refused(separate, "p1")).toEqual([]);
    expect(forms(separate, "p1")).not.toContain("FinCEN Form 114, Report of Foreign Bank and Financial Accounts (the FBAR)");
    expect(refused(separate, "p2")).toEqual([expect.stringMatching(TRUST)]);
  });

  it("name each spouse's own FBAR, for the total of their own accounts, and Form 114a when both have accounts", () => {
    // The FBAR is each U.S. person's, and its $10,000 is each person's own total (FinCEN's instructions; tax check
    // SUG-10638 §4).
    const FBAR = "FinCEN Form 114, Report of Foreign Bank and Financial Accounts (the FBAR)";
    const fbars = (input: EngineInput, personId = "p1") => shown(input, personId).toAdd.filter((each) => each.form === FBAR).map((each) => each.why);
    const MINE = /^because you had a financial interest in or signature authority over accounts outside the United States: answer Yes on Schedule B, line 7a, Question 1\. When the total of your accounts \(a joint account counted at its full value\) was over \$10,000 at any time in 2026, file your FBAR online with FinCEN \(bsaefiling\.fincen\.treas\.gov\) by April 15, 2027 \(October 15 automatically\), unless an exception in its instructions applies\. It isn't mailed with the return$/;
    const HERS = /^because your spouse had a financial interest in or signature authority over accounts outside the United States: answer Yes on Schedule B, line 7a, Question 1\. When the total of your spouse's accounts \(a joint account counted at its full value\) was over \$10,000 at any time in 2026, your spouse files their own FBAR online with FinCEN \(bsaefiling\.fincen\.treas\.gov\) by April 15, 2027 \(October 15 automatically\) if they are a U\.S\. citizen or resident/;
    const FORM_114A = /\. When all the accounts one of you must report are jointly owned with the other, that spouse doesn't file a separate FBAR if the other reports the joint accounts on a timely filed FBAR and you both sign FinCEN Form 114a, which you keep with your records$/;
    expect(fbars(withAnswers(single(), "p1", { hasForeignAccounts: true }))).toEqual([expect.stringMatching(MINE)]);
    // Joint, only the spouse's accounts: the spouse's own FBAR, not the filer's.
    const hers = fbars(withAnswers(joint(), "p2", { hasForeignAccounts: true }));
    expect(hers).toEqual([expect.stringMatching(HERS)]);
    expect(hers[0]).not.toMatch(FORM_114A);
    // Joint, only the filer's accounts.
    expect(fbars(withAnswers(joint(), "p1", { hasForeignAccounts: true }))).toEqual([expect.stringMatching(MINE)]);
    // Both: one FBAR each, and Form 114a for accounts they own jointly.
    const both = withAnswers(withAnswers(joint(), "p1", { hasForeignAccounts: true }), "p2", { hasForeignAccounts: true });
    expect(fbars(both)).toEqual([expect.stringMatching(MINE), expect.stringMatching(HERS)]);
    expect(fbars(both)[1]).toMatch(FORM_114A);
    // Married filing separately: each FBAR is named on its own person's return.
    const separate = withAnswers(golden("married-filing-separately"), "p2", { hasForeignAccounts: true });
    expect(fbars(separate, "p1")).toEqual([]);
    expect(fbars(separate, "p2")).toEqual([expect.stringMatching(MINE)]);
  });

  it("ask a U.S. citizen living in Canada about a foreign trust, and refuse a Yes", () => {
    // Single, living in Canada, a W-2 from New York, with accounts abroad and no foreign trust (as an RRSP holder answers,
    // the help says): the return prints.
    const canada = golden("abroad-commuter-new-york-w2");
    expect(asked(canada)).toEqual(expect.arrayContaining(["hasForeignAccounts", "foreignTrust"]));
    const trust = withAnswers(canada, "p1", { foreignTrust: true });
    expect(total(canada)).not.toBeNull();
    expect(total(trust)).toBeNull();
    expect(refused(trust)).toEqual([expect.stringMatching(TRUST)]);
  });

  it("help names Form 1099-OID, the adjustments not taken, the REIT holding period and the foreign tax that counts", () => {
    for (const year of [2025, 2026]) {
      expect(help("hasInterest", year)).toMatch(/Form 1099-OID/);
      for (const id of ["hasInterest", "hasDividends"]) {
        // schd-G14: what Schedule B and Form 8815 adjust, which Taxi doesn't take.
        expect(help(id, year), id).toMatch(/received as a nominee/);
      }
      expect(help("hasInterest", year)).toMatch(/accrued interest .*savings bond interest already reported in an earlier year.*\(a frozen deposit\).*\(Form 8815\)/);
      // Lowered, box 1 or 3 leaves out the Schedule B the IRS requires; as printed, it overstates the interest: neither is
      // right yet (tax check SUG-10638 §2).
      expect(help("hasInterest", year)).toMatch(/Don't lower box 1 or 3 for them: with one of them, or to claim the exclusion, the return Taxi prepares isn't right for you yet\.$/);
      // A joint return is taxed on both spouses' income, so a spouse's share isn't a nominee amount (tax check SUG-10638 §5).
      expect(help("nomineeAmounts", year)).toMatch(/On a joint return, a share that is your spouse's isn't someone else's: both of your incomes are on the return, so answer No for it\. Filing separately, the part that belongs to your spouse under your state's law is a nominee amount\./);
      // sbiz-G10: only REIT dividends on shares held more than 45 days count for Form 8995.
      expect(help("hasDividends", year)).toMatch(/Box 5, section 199A dividends, counts for the qualified business income deduction only on shares held more than 45 days/);
      // s1a23-G12 and foreign-G9: the foreign tax that counts (i1040gi, Schedule 3, line 1, Exception, conditions 3 and 5).
      for (const [id, box] of [["hasDividends", "box 7"], ["hasInterest", "box 6"]] as const) {
        expect(help(id, year), id).toMatch(new RegExp(`Foreign tax in ${box} counts only when you held the (shares|bonds or other property) at least 16\\s+days of the 31 days that began 15 days before`));
        expect(help(id, year), id).toMatch(/legally owed and not refundable or reduced under a tax treaty/);
      }
      // A nondividend distribution is compared with the basis of the shares it was paid on; REIT dividends fail on related
      // payments too; a trust is foreign unless it meets the court and control tests (the second opinion's findings).
      expect(rulesFor("us", year)!.questions.get("nondividendOverBasis")!.ask).toMatch(/more than the basis left in the shares they were paid on$/);
      expect(help("nondividendOverBasis", year)).toMatch(/the basis of other shares doesn't count\.$/);
      expect(rulesFor("us", year)!.questions.get("reitShortHeld")!.ask).toMatch(/held 45 days or less, or you must pay them to someone else$/);
      expect(help("foreignTrust", year)).toMatch(/^A trust is foreign unless a court in the United States can exercise primary supervision over its\s+administration and U\.S\. persons control all of its substantial decisions\./);
      // A Canadian RRSP, RRIF or other Canadian retirement plan needs no Form 3520 (Rev. Proc. 2014-55), so it isn't a Yes.
      expect(help("foreignTrust", year)).toMatch(/Don't count a Canadian RRSP, RRIF or other Canadian retirement plan here: it needs no\s+Form 3520 \(Rev\. Proc\. 2014-55\), though Schedule B, line 8, still asks about it\./);
      expect(help("hasDividends", year)).toMatch(/\(more for some preferred stock\), not counting days your risk of loss was reduced/);
      // Interest too: IRC 901(l)(4) applies rules like 901(k)(5)'s, so IRC 246(c)(4)'s days of reduced risk of loss don't count.
      expect(help("hasInterest", year)).toMatch(/before your right to the interest arose, not counting days your risk of loss was reduced,/);
      // Each words its year from the rule set.
      expect(help("hasInterest", year)).not.toMatch(/20\d\d/);
    }
  });

  it("ask the same questions on a 2025 return, which shares the rules", () => {
    // 2025 shares the rules: a Yes refuses the 2025 return as it does the 2026 one.
    const rules2025 = rulesFor("us", 2025)!;
    for (const id of ["hasOtherInterest", "nomineeAmounts", "nondividendOverBasis", "reitShortHeld", "foreignTrust", "hasForeignAccounts"]) {
      expect(rules2025.questions.get(id)?.ask, id).toBe(rules.questions.get(id)?.ask.replaceAll("2026", "2025"));
    }
  });
});
