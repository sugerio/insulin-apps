import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import type { RuleSet } from "../../src/app/shared/engine/rules.ts";
import { readStatePart, rulesFromFiles, statePartOf, storeRules } from "../../src/app/shared/engine/stored.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { COMPILED_ROOT, GOLDEN_ROOT, RULES_ROOT, goldenGroup, planGoldenFolder, readGoldenFolder } from "../../scripts/rules-source.ts";
import { goldenCases, goldenFolders, type Golden } from "../support/golden.ts";
import { stateAlwaysZero } from "../support/state-fixtures.ts";

// Golden cases: an input and the expected lines, under test/golden/<country>-<year>/, packed one file per group (the
// first segment of a case's name: us-2026/ny), each person's answers stored against the pack's base
// (taxi/AGENTS.md, "Golden cases"). A new year or a new case adds a case, not test code: a loose file, which
// `npm run golden` packs. Every expected line must match to the cent, and be complete, and every line of the rules must
// be non-zero in at least one golden case, so no line goes untested: a test for each scope of a year's lines, its own
// files' and each state folder's (scopesOf, below). A case of something the app doesn't prepare (`refused`) gives each
// return's messages, and its expected lines may be null: not worked out.

/**
 * Lines no golden case makes non-zero, and why that is fine. Every other line must be non-zero in at least one. A state's
 * own lines are in its fixture (test/support/states/<code>.ts, `alwaysZero`), added below.
 */
const ALWAYS_ZERO: Record<string, string> = {
  "SCOPE.departure": "property deemed sold on leaving Canada is not handled: the line is zero or says so",
  "SCOPE.died": "a return for someone who has died is not prepared, in Canada or the United States: the line is zero or says so (died-*.json)",
  "SCOPE.crypto": "crypto-assets sold, traded, spent or given away are not worked out: the line is zero or says so (crypto-*.json)",
  "SCOPE.establishment": "a business with a permanent establishment outside the province or territory (Form T2203) is not worked out: the line is zero or says so (test/engine/ca-establishment.test.ts)",
  "SCOPE.logging": "the logging tax credits of a resident of British Columbia or Quebec are not worked out: the line is zero or says so (test/engine/ca-logging.test.ts)",
  "SCOPE.lateSpouseSplit": "a pension split with the final return of a spouse or partner who died is not prepared: the line is zero or says so (ca-2026/pension-split-with-late-spouse-refused-on, test/engine/ca-pension-split.test.ts)",
  "QC.scope": "the Quebec return's cases this app doesn't handle: the line is zero or says so",
  "QCD.check": "Schedule D answers that don't fit together: the line is zero or says so",
  "QC.newMeasures": "Quebec's measures for 2026 this app doesn't handle yet (farming or fishing income and the health services fund, the transfer duties credit): zero, or says so (test/engine/qc-2026.test.ts)",
  // United States: each SCOPE line is zero, or says what isn't handled (test/engine/us-scope.test.ts checks each says so).
  "SCOPE.return": "situations the US return doesn't handle yet: zero, or says so",
  "SCOPE.residency": "a nonresident or dual-status alien: zero, or says so",
  "SCOPE.widowed": "a spouse who died in 2025: zero, or says so",
  "SCOPE.kiddie": "the kiddie tax: zero, or says so",
  "SCOPE.care": "a household employee (Schedule H), or 2024 care paid in 2025: zero, or says so",
  "DEP.careAccountOver": "care a dependent care account paid for someone, more than their care: zero, or SCOPE.care says so (test/engine/care-account.test.ts)",
  "SCOPE.creditHistory": "a credit claimed during a ban the IRS told you or your spouse of: zero, or says so (us-2026 eic-ban-refused.json, ctc-ban-eic-claimed-refused.json, aotc-ban-refused.json, eic-fraud-ban-refused.json, joint-spouse-ctc-ban-refused.json)",
  "SCOPE.otherIncome": "other income (unemployment, rent and the like): zero, or says so",
  "SCOPE.investments": "1099-B summaries that need Form 8949: zero, or says so",
  "SCOPE.retirement": "Forms 1099-R this app doesn't work out: zero, or says so",
  "SCOPE.ira": "IRA contributions over the limit, or Roth contributions in the Roth phase-out: zero, or says so (ira-*.json, test/engine/us-2026.test.ts)",
  "US.ownIraScope": "one person's IRA contributions this app doesn't work out: zero, or says so",
  "US.spouseIraScope": "a spouse's IRA contributions this app doesn't work out, on a joint return: zero, or says so",
  "SCOPE.tips": "tips not reported to an employer (Form 4137, Form 1040 line 1c): zero, or says so (tips-not-reported.json)",
  "SCOPE.dividends": "qualified dividends on Forms 1099-DIV more than the ordinary dividends, Form 1099-OID and a seller-financed mortgage's interest, nominee amounts, nondividend distributions over the basis and REIT dividends held 45 days or less: zero, or says so (test/engine/us-help-checks.test.ts, us-interest-dividends-screening.test.ts; us-2026 oid-1099-refused.json, dividends-nominee-refused.json, dividends-nondividend-over-basis-refused.json, reit-dividends-short-held-refused.json)",
  "SCOPE.socialSecurity": "social security benefits repaid, more than the benefits (Pub. 915): zero, or says so (ss-repaid-more-than-benefits.json)",
  "SCOPE.w2": "W-2 box 12 codes and box 13's Statutory employee box this app doesn't work out: zero, or says so (us-2026 w2-*.json, joint-spouse-w2-*.json, statutory-employee-refused.json)",
  "SCOPE.w2Form": "railroad retirement in box 14 (14a from 2026), and Trump account contributions over $2,500 (2026): zero, or says so (us-2026 w2-rrta-refused.json, w2-trump-account-*.json)",
  "SCOPE.selfEmployment": "notary public fees in a business: zero, or says so (us-2026 sbiz-notary-refused.json, joint-spouse-notary-refused.json)",
  "SCOPE.medicaidWaiver": "Medicaid waiver payments in W-2 wages or a business: zero, or says so (us-2026 medicaid-waiver-w2-refused.json, joint-spouse-medicaid-waiver-refused.json)",
  "SCOPE.qcd": "a qualified charitable distribution from an IRA: zero, or says so (us-2026 ira-qcd-refused.json, joint-spouse-qcd-refused.json)",
  "SCOPE.rmd": "a required minimum distribution taken short: zero, or says so (us-2026 ira-missed-rmd-refused.json, joint-spouse-missed-rmd-refused.json)",
  "SCOPE.scholarship": "a scholarship or grant that is taxable (Schedule 1, line 8r): zero, or says so (us-2026 scholarship-over-tuition-refused.json)",
  "SCOPE.itemized": "a Schedule A item the US return doesn't take (the sales tax election, points not on a Form 1098, investment interest, a carryover, a casualty or theft loss, other itemized deductions): zero, or says so (us-2026 itemized-not-taken-refused.json, joint-spouse-itemized-not-taken-refused.json, disaster-loss-standard-deduction-refused.json)",
  "SCOPE.separateSpouse": "a separate return whose spouse has boxes on line 12d (no income, no return, not anyone's dependent): zero, or says so (us-2026 separate-spouse-boxes-refused.json)",
  "SCOPE.multipleSupport": "a dependant claimed under a multiple support agreement (Form 2120): zero, or says so (us-2026 multiple-support-refused.json)",
  "DEP.multipleSupport": "a dependant claimed under a multiple support agreement: 1 only where SCOPE.multipleSupport says so (us-2026 multiple-support-refused.json), and zero in every 2025 case",
  "SCOPE.schedule2": "another tax the person owes on Schedule 2: zero, or says so (us-2026 schedule-2-other-tax-refused.json, joint-spouse-schedule-2-other-tax-refused.json)",
  "SCOPE.disabilityPension": "a disability pension (Form 1099-R code 3) before the employer's minimum retirement age: zero, or says so (us-2026 pension-code-3-before-minimum-age-refused.json)",
  "SCOPE.inmateWages": "wages earned as an inmate in a penal institution: zero, or says so (us-2026 inmate-wages-refused.json, joint-spouse-inmate-wages-refused.json, ca-inmate-wages-refused.json)",
  "US.ownBrokerUnsupported": "one person's 1099-B summaries that need Form 8949: zero, or says so",
  "US.salesScope": "sales the return can't report yet (a 1099-B's checkboxes, a cost to correct, a qualified opportunity fund, sales not on a 1099-B): zero, or says so (test/engine/us-sales-screening.test.ts)",
  "US.ownRetirementScope": "one person's Forms 1099-R this app doesn't work out: zero, or says so",
  "SA.8b": "mortgage interest not on a Form 1098: zero, or says so",
  "US.hsaScope": "the HSA cases this app doesn't work out (money not spent on medical expenses, the unusual cases asked together): zero, or says so (test/engine/us-2025.test.ts)",
  "SCOPE.communityProperty": "community property this app doesn't divide (Form 8958): zero, or says so (cp-*.json)",
  "US.cpMarried": "a married person's community property questions: zero, or says so (cp-*.json)",
  "US.cpPartnerScope": "a registered domestic partner with a home in California, Nevada or Washington: zero, or says so (cp-registered-partner-*.json)",
  "SCOPE.marketplace": "advance payments of the premium tax credit (Form 8962): zero, or says so (marketplace-advance.json)",
  "SCOPE.digitalAssets": "digital assets sold, or received as income other than wages or business income: zero, or says so (digital-assets-*.json)",
  "SCOPE.foreign": "living outside the United States, what isn't handled (Canadian funds and pensions, another country's income), and a foreign trust: zero, or says so (test/engine/us-abroad.test.ts, us-interest-dividends-screening.test.ts)",
  "US.ownForeignScope": "one person's foreign situations this app doesn't work out: zero, or says so",
  "SCOPE.feie": "the foreign earned income exclusion cases this app doesn't work out (part of 2025, U.S. Government pay, with qualified dividends or capital gains, the AMT, with a tips or overtime deduction): zero, or says so (test/engine/us-abroad.test.ts, us-abroad-2026.test.ts)",
  "US.ownFeieScope": "one person's qualifying period of part of 2025, or U.S. Government pay: zero, or says so",
  "F1116G.16": "a loss in the passive category reducing general income: passive income is never less than its share of the deductions unless the deductions are more than all of the gross income, and then the tax is 0",
  "SCOPE.ftc": "Form 1116 cases this app doesn't work out (1099 foreign tax with Canadian tax, itemizing, interest expense, qualified dividends outside the exception): zero, or says so (test/engine/us-abroad.test.ts)",
  "SCOPE.provincialTuition": "provincial or territorial tuition designated to a spouse or partner who lived in another province or territory on December 31 (SUG-11756): zero, or says so (mb-tuition-to-spouse-in-bc-refused.json, test/engine/ca-tuition-transfer.test.ts)",
  "T1.46910": "the personal support workers tax credit (2026): zero, or says it isn't handled yet (test/engine/ca-2026.test.ts)",
  // The amount for an eligible dependant (SUG-11520): each refusal is zero, or says so (test/engine/ca-eligible-dependant.test.ts).
  "ED.scope": "the amount for an eligible dependant this app doesn't work out: zero, or says so",
  "ED.shared": "both spouses claiming the amount for an eligible dependant for one dependant: zero, or ED.scope says so",
  "EDX.shared": "both spouses claiming the amount for an eligible dependant for one dependant: zero, or ED.scope says so",
  "EDD.both": "both spouses claiming the amount for an eligible dependant for this dependant: zero, or ED.scope says so",
  // Line 30500 for a child its claimant is required to pay support for (SUG-12194): zero, or IC.scope says so
  // (test/engine/ca-infirm-children.test.ts).
  "IC.scope": "line 30500 for a child its claimant is required to pay support for: zero, or says so",
  "ICD.support": "whoever claims line 30500 for this child is required to pay support for them: zero, or IC.scope says so",
  "ICD.supportSelf": "the person preparing would claim line 30500 for this child and is required to pay support for them: zero, or IC.scope says so",
  "ICD.supportSpouse": "their spouse or partner would claim line 30500 for this child and is required to pay support for them: zero, or IC.scope says so",
  "ICX.support": "children the spouse or partner would claim line 30500 for and is required to pay support for: zero, or IC.scope says so",
  // A state's return Taxi prepares (2026, state-returns.yaml): each ST.scope line is zero, or says what that return doesn't
  // handle (test/engine/state-machinery.test.ts).
  "ST.scope": "situations the return of a state Taxi prepares doesn't handle: zero, or says so",
  "ST.scopeSpouse": "spouses filing jointly who lived in two states: zero, or says so",
  "ST.scopeResidency": "a part-year resident or nonresident of the state: zero, or says so",
  "ST.scopeOtherState": "wages or state tax withheld for another state: zero, or says so",
  "ST.scopeCanadianWages": "a Canadian employer's wages on a return that takes wages from Forms W-2 alone: zero, or says so",
  "ST.nonresident": "a state return that is a nonresident's (SUG-12310): read for the person's state on December 31, a resident's, it is zero; New York's Form IT-203 (SUG-12313) reads its own (us-2026 ny-nr-*.json; test/engine/state-machinery.test.ts, with Yarrow)",
};
for (const [id, why] of Object.entries(stateAlwaysZero())) {
  if (id in ALWAYS_ZERO) throw new Error(`${id} is both in ALWAYS_ZERO and in a state's fixture: keep it in the fixture`);
  ALWAYS_ZERO[id] = why;
}

/** A pattern that matches exactly these line ids. */
const only = (...ids: string[]) => new RegExp(`^(${ids.map((id) => id.replaceAll(".", "\\.")).join("|")})$`);

/**
 * Lines a year's golden cases don't test yet, by folder, and why. Each goes with the build that brings the year's cases
 * for them; or, for a line 2026 shares with 2025, is tested in us-2026 only, where nothing exempts it: the year in focus
 * is 2026, and a fix of a shared rule brings no new 2025 case (Chengjun Yuan's decision of 2026-12-23, SUG-9168).
 */
const NOT_YET: Record<string, { lines: RegExp; why: string }> = {
  "us-2025": {
    // Form 8960 line 9b (SUG-8957): non-zero in us-2026's f8960-9b-nyc.json and f8960-9b-salt-cap.json; 2025's rows of
    // them are printed from those cases a year back in us-forms.test.ts. A business's tips on Schedule 1-A line 5
    // (SUG-8954, incident SUG-8947 F1): non-zero in us-2026's s1a-business-tips-*.json and s1a-*-business-tips.json.
    // The IRA limits, excess contributions and Roth contributions (SUG-8916 D2) and the spouse's Form 8606 (D1): non-zero
    // in us-2026's ira-*.json.
    // SUG-8916 D4 and SUG-9157 CA7 (SUG-9798): a W-2 pension from a nonqualified plan (box NQ) on Schedule 1 line 8t,
    // New York's line 16 and FTB 3514 line 15: non-zero in us-2026's w2-*.json; 2025's printed rows of them are checked a
    // year back in us-forms.test.ts. A child under 6 whose number is to come, for CALSCOPE.youngChild (SUG-10056):
    // non-zero in us-2026's ca-eitc-child-atin.json and ca-eitc-child-itin-applying.json.
    // The care credit's numbers, a student spouse's 5 months and California's night school (incident SUG-8918 C1 and C4,
    // SUG-8922): non-zero in us-2026's care-*.json, ny-care-*.json and ca-care-*.json; New York's DEP.nyCareAtin, which
    // 2026 writes again for its line 1, is tested for 2025 a year back in care-numbers.test.ts, and DEP.nyCareLate (a
    // number issued late, refused as it may be an ATIN; SUG-9810) for both years in us-tin-due-date.test.ts.
    // Form 8862 and the bans (SUG-8979): non-zero in us-2026's f8862-*.json and *-ban-*.json; 2025's are tested a year back
    // in us-credit-history.test.ts.
    // Box 2a of a code G rollover to a Roth IRA (SUG-8916 D3): non-zero in us-2026's rollover-code-g-*.json; 2025's copy of
    // the line (box 7) is tested in new-york.test.ts, and its lines 4b and 5b in us-2025.test.ts. Its two amounts, New York
    // line 26's and the one the Roth IRA modified AGI leaves out (card 7351a7ae): non-zero in us-2026's
    // rollover-code-g-government-plan-*.json and roth-magi-rollover-to-roth-ira.json, and tested for 2025 in
    // code-g-answers.test.ts.
    // Medical expenses paid with HSA money on Schedule CA line 4, column C (SUG-9149, incident SUG-9142 CA2): non-zero in
    // us-2026's ca-hsa-medical-*.json.
    // A conversion of an IRA to a Roth IRA answered Yes (the audit's sch1-G8 (b), SUG-8977): non-zero in us-2026's
    // joint-spouse-roth-conversion.json.
    // The 1099-B sales of someone living outside the United States (the audit's foreign-G6, SUG-9846): non-zero in
    // us-2026's abroad-1099b-gain-refused.json. Someone in a state on December 31 who lived abroad for part of the year
    // (SUG-11452): non-zero in us-2026's moved-to-us-*.json. Form 8938's presence-abroad test met (SUG-11456, tax check
    // SUG-13755 M1): non-zero in us-2026's form-8938-abroad-all-year-test-met.json.
    // A net loss from U.S. sources on Form 1116 (the audit's foreign-G7, item 3, SUG-8971): non-zero in us-2026's
    // abroad-ftc-us-loss-refused.json.
    // Form 1116's attachments (SUG-4261, Figures SUG-11765): the overall foreign loss account and a foreign tax carryover
    // from earlier years with each category's room: non-zero in us-2026's ftc-attachments-feie-hoh-*.json and
    // ftc-prior-carryover-*.json. 2025's cases make the unused tax, the separate limitation loss and U.S. income non-zero.
    // The amount paid with an extension request, Schedule 3 line 10 (SUG-8973): non-zero in us-2026's
    // extension-payment-*.json; 2025's printed row of it is checked in test/server/us.test.ts.
    // New York's line 29 for a beneficiary (Form 1099-R code 4; SUG-9141, Figures SUG-9138 §B1): non-zero in us-2026's
    // ny-beneficiary-*.json; 2025's copy of the code 4 line (box 7) and the lines it leads to are tested in
    // new-york.test.ts.
    // New York's IT-196 lines 6, 8 and 41 (subtraction F) and California's Schedule CA line 6, column C (SUG-9144, Figures
    // SUG-9138 §D8 to §D10b): non-zero in us-2026's ny-itemized-*.json and ca-*foreign-real-estate-tax*.json.
    // New York City and Yonkers residents without a home there, Build America Bond interest and the Charitable Gifts Trust
    // Fund (SUG-9143, Figures SUG-9138 §C4, §C6 and §C7): non-zero in us-2026's *-statutory-resident*.json,
    // *-build-america-bond.json and *-gifts-trust-fund-*.json.
    // No standard deduction when the spouse itemizes on their own return (SUG-10891, IRC 63(c)(6)(A)): a married filer not
    // filing jointly whose nonresident-alien spouse itemizes, and the spouse filing separately of a head of household who
    // itemizes, both returns here: non-zero in us-2026's itemize-spouse-*.json and separate-spouse-hoh-apart-*.json.
    // A child with an SSN who is neither a U.S. citizen nor a U.S. national, not counted for New York's Empire State
    // child credit (incident SUG-9159, point 4; figures SUG-11288): non-zero in us-2026's ny-escc-resident-alien-child-ssn.json.
    // A child whose number was issued after the return's due date (dependantTin late, SUG-9810), asked which for that credit
    // (SUG-9189): non-zero in us-2026's ny-escc-late-*.json. A sibling a filer someone can claim leaves out of that credit,
    // weighed for the claimant note: non-zero in us-2026's ny-escc-claimable-sibling.json.
    // The saver's credit, Form 8880 to Schedule 3 line 4 (SUG-8956, incident SUG-8947 F3): non-zero in us-2026's
    // f8880-*.json (Figures SUG-9425); 2025's printed row of Schedule 3 line 4 is checked a year back in us-forms.test.ts.
    // Being listed on another taxpayer's New York return, IT-272 question 1 (SUG-9190, incident SUG-9159 E4): non-zero in
    // us-2026's ny-tuition-listed-on-parents-ny-return.json and ny-tuition-joint-spouse-listed-on-parents-ny-return.json.
    lines: only(
      "F8960.9b",
      "F8960.9d",
      "F8960.11",
      "US.ownBusinessTips",
      "US.ownLine5",
      "S1A.5",
      "US.spouseIraNondeductible",
      "US.ownRothContribution",
      "US.ownIraExcess",
      "US.ownRothExcess",
      "US.ownNqdcPension",
      "S1.8t",
      "IT201.16",
      "CAL.ownNqdcPension",
      "F3514.15",
      "US.ownRothRolloverTaxable",
      "NYS.ownGovernmentRothRollover",
      "US.ownRothIraRollover",
      "US.rothIraRollover",
      "DEP.calYoungChildToCome",
      "CAL.youngChildrenToCome",
      "SCA.4C",
      "US.eicHistory",
      "US.ctcHistory",
      "US.aotcHistory",
      "US.f8862Eic",
      "US.f8862Ctc",
      "US.f8862Aotc",
      "US.f8862",
      "DEP.careNoTin",
      "DEP.careNewbornNoTin",
      "US.careDeemedMonths",
      "DEP.nyCareAtin",
      "DEP.nyCareLate",
      "CAL.careNightSchool",
      "US.ownAbroadSales",
      "US.ownRothConversion",
      "US.partYearAbroad",
      "US.ownLivesAbroad8938",
      "US.livesAbroad8938",
      "F1116.usLoss",
      "F1116G.ofl",
      "F1116.priorCarryover",
      "F1116P.room",
      "F1116G.room",
      "S3.10",
      "US.ownInheritedTaxable",
      "NYS.inheritedPensionBase",
      "NYS.inheritedQualifying",
      "NYS.inheritedShareAsked",
      "NYS.inheritedCap",
      "US.foreignRealEstateTaxAsked",
      "US.ownForeignRealEstateTax",
      "US.foreignRealEstateTax",
      "IT196.8",
      "SCA.6C",
      "NYS.propertyTaxCreditsAsked",
      "NYS.ownPropertyTaxCredits",
      "NYS.longTermCareAsked",
      "NYS.ownLongTermCare",
      "NYS.ltcPremiums",
      "NYS.ltcRatio",
      "NYS.ltcAdjustment",
      "NYS.nycStatutory",
      "NYS.yonkersStatutory",
      "NYS.babCareChanges",
      "NYS.babAsked",
      "NYS.ownBabGiven",
      "NYS.ownBab",
      "NYS.babInterest",
      "NYS.ownGiftsTrustFund",
      "NYS.giftsTrustFund",
      "NYS.giftsTrustFundNote",
      "US.noStandard",
      "US.hohItemizes",
      "DEP.esccNotCitizen",
      "DEP.esccLate",
      "DEP.esccLateAsk",
      "DEP.esccClaimableLeft",
      "NYS.esccClaimableLeft",
      "US.ownAbleContribution",
      "US.ownSaverOther",
      "US.ownSaverDeferrals",
      "US.ownSaverStudent",
      "US.saverClaims",
      "US.ownSaverDistributions",
      "US.ownSaverNotJoint",
      "F8880.2",
      "F8880.4",
      "F8880.10",
      "F8880.11",
      "F8880.12",
      "US.spouseSaver1",
      "US.spouseSaver2",
      "US.spouseSaver3",
      "US.spouseSaver4",
      "US.spouseSaver5",
      "US.spouseSaver6",
      "S3.4",
      "NYS.ownClaimedOnNyReturn",
      "NYS.claimedOnNyReturn",
      // FTB 3532 (SUG-9232): lines 3a, 3b and 4 of someone 19 or older or with income, and line 5's half days with a
      // spouse in the home: non-zero in us-2026's ca-hoh-*.json; 2025's figures cases are run in its PR (SUG-9177 §5).
      "DEP.f3532SpouseInHome",
      "F3532.3a",
      "F3532.3b",
      "F3532.4",
    ),
    why: "lines 2026 shares with 2025, whose golden cases are us-2026's",
  },
  // Canada 2025: the amount for an eligible dependant at any time in the year (SUG-11520), a rule 2026 shares with 2025.
  // Its golden cases are ca-2026's (the spouse's claim, the infirmity amount, line 30425 for an eligible dependant); 2025's
  // cases carry the new answers.
  "ca-2025": {
    lines: only(
      "ED.spouseInYear",
      "ED.spousePursued",
      "EDD.spouseMonths",
      "EDX.months",
      "EDD.bySpouse",
      "EDD.infirm",
      "EDD.addition",
      "EDD.spouse",
      "EDD.spouseAge",
      "EDD.spouseKind",
      "EDX.count",
      "EDX.claim",
      "EDX.age",
      "EDX.kind",
      "ED.addition",
      "ED.care",
      // Line 30500 claimed for each child (SUG-12194): a child the spouse claims is in ca-2026's ab-infirm-*.json.
      "ED.spouseClaimed",
      "ICD.bySpouse",
      "ICX.count",
      // Manitoba's line 9 without the child who turned 18 named for line 58200 (SUG-13446): ca-2026's
      // mb-couple-infirm-child-turned-18-named-for-58200.json.
      "MBD.named",
      "MBX.named",
      // Quebec's work premium, a full-time student (SUG-11606): ca-2026's qc-work-premium-full-time-student.json,
      // qc-work-premium-student-parent.json, qc-adapted-work-premium-full-time-student.json and
      // qc-work-premium-couple-student-spouse.json; 2025's cases carry the new answers.
      "QCP.student",
      // The NL, NS and NB low-income tax reductions with a spouse or partner who died in the year (SUG-11567): ca-2026's
      // nl-survivor-low-income-reduction.json, ns-survivor-low-income-reduction*.json and
      // nb-survivor-low-income-reduction.json; 2025's are tested a year back in ca-late-spouse-reduction.test.ts.
      "HH.lateSpouse",
      "NS.lateSpouse",
      // Nova Scotia's and Prince Edward Island's reductions refuse a sale of property owned on coming to live in Canada in
      // the year (SUG-11940): ca-2026's ns-newcomer-arrival-property-refused.json; 2025's are tested a year back in
      // ca-part-year-reduction.test.ts.
      "RES.soldOnArrival",
      // The same reductions ask about a sale where the reduction could be more than $0 as if resident all year, and about
      // a spouse whose return isn't prepared here, or a late spouse, who moved with property (SUG-14891): ca-2026's
      // ns-newcomer-arrival-gain-band-refused.json, ns-survivor-arrival-property-refused.json and
      // pe-unprepared-spouse-arrival-property-refused.json; 2025's are tested a year back in ca-part-year-reduction.test.ts.
      "RES.soldSomething",
      "NS.movedGains",
      "NS.bandSale",
      "NS.spouseSoldOnArrival",
      "PE.movedGains",
      "PE.bandSale",
      "PE.spouseSoldOnArrival",
    ),
    why: "lines 2026 shares with 2025, whose golden cases are ca-2026's",
  },
  // US 2026: a dependant's lifetime learning credit on an ITIN applied for with no other benefit claimed for them (SUG-8920
  // item 2, 2025's refusal). It is 0 in 2026, where a dependent student's lifetime learning credit needs their own social
  // security number (DEP.llc31) and a student who applies for an ITIN has none.
  "us-2026": {
    lines: only("DEP.llcItinAlone"),
    why: "2025's refusal of a dependant's lifetime learning credit on an ITIN, 0 in 2026",
  },
};

/**
 * A part of a year's lines whose coverage is a test of its own: the year's own files, or one state's folder
 * (rules/us/2026/states/ny/), with the cases it tries first.
 */
interface Scope {
  /** Where its lines are defined, as its test names it. */
  name: string;
  /** Its lines, in the order of the rules. */
  lines: string[];
  /** Whether a case is one of its own: a state's are its group (`ny-…`, not `nyc-…`), the year's every other group. */
  own: (name: string) => boolean;
}

/** The year's own scope: every line no state's folder defines. */
const YEAR_SCOPE = "the year's own files";

/**
 * A year's lines split by where each is defined: a line a state's folder defines (rules/us/2026/states/ny/) is that
 * state's, whatever its prefix (California's DEP.caRelationshipByHand), and every other line, of the year's own files or
 * of the years it extends, is the year's. Read from the stored files rulesFor assembles the year's lines from
 * (node_modules/.taxi-rules/, engine/stored.ts assembleRules): the year's, read on the years it extends with their
 * states' parts, then each of its states' parts over it, by code, so a state's entry is the line's definition, and its
 * null removes the year's. A year without state folders is one scope.
 * What doesn't split, each naming its line or folder: a line of the rules in no scope or in two, a scope's line that
 * isn't a line of the rules, a state's folder without a part, and a part without a folder.
 */
function scopesOf(folder: string, rules: RuleSet, files: Readonly<Record<string, unknown>>): { scopes: Scope[]; problems: string[] } {
  const [country, year] = folder.split("-") as [string, string];
  // The year without its own parts: its file is read on the years it extends with theirs, as each file holds what
  // differs from the year before as assembled.
  const base = rulesFromFiles(Object.fromEntries(Object.entries(files).filter(([name]) => statePartOf(name)?.year !== folder)), country, Number(year))!;
  const parts = Object.keys(files).filter((name) => statePartOf(name)?.year === folder).sort().map((name) => readStatePart(files[name]));
  const statesDir = join(RULES_ROOT, country, year, "states");
  const folders = existsSync(statesDir) ? readdirSync(statesDir, { withFileTypes: true }).filter((each) => each.isDirectory()).map((each) => each.name) : [];
  const stateScope = (code: string) => `rules/${country}/${year}/states/${code.toLowerCase()}/`;

  const claims = new Map<string, string[]>(Object.keys(base.lines).map((id) => [id, [YEAR_SCOPE]]));
  for (const part of parts) {
    for (const [id, entry] of Object.entries(part.lines)) {
      const others = (claims.get(id) ?? []).filter((scope) => scope !== YEAR_SCOPE);
      claims.set(id, entry === null ? others : [...others, stateScope(part.state)]);
    }
  }
  const problems: string[] = [];
  for (const id of rules.lines.keys()) {
    const by = claims.get(id) ?? [];
    if (by.length !== 1) problems.push(by.length === 0 ? `${id}: in no scope` : `${id}: in ${by.join(" and ")}`);
  }
  for (const [id, by] of claims) if (by.length > 0 && !rules.lines.has(id)) problems.push(`${id}: in ${by.join(" and ")}, not a line of the rules`);
  const codes = new Set(parts.map((part) => part.state.toLowerCase()));
  for (const code of folders) if (!codes.has(code)) problems.push(`${stateScope(code)}: no scope, as node_modules/.taxi-rules/ has no ${folder}-${code}.json (npm run rules)`);
  for (const code of codes) if (!folders.includes(code)) problems.push(`node_modules/.taxi-rules/${folder}-${code}.json: no folder ${stateScope(code)}`);

  const linesOf = (scope: string) => [...rules.lines.keys()].filter((id) => claims.get(id)?.includes(scope));
  const scopes: Scope[] = [
    { name: YEAR_SCOPE, lines: linesOf(YEAR_SCOPE), own: (name) => !codes.has(goldenGroup(name)) },
    ...parts.map((part) => {
      const code = part.state.toLowerCase();
      return { name: stateScope(code), lines: linesOf(stateScope(code)), own: (name: string) => goldenGroup(name) === code };
    }),
  ];
  return { scopes, problems };
}

/** A country's files in node_modules/.taxi-rules/ (us-2025, us-2026, us-2026-ny), by name, as rulesFor reads them. */
function storedFiles(country: string): Record<string, unknown> {
  const names = readdirSync(COMPILED_ROOT).filter((file) => file.endsWith(".json")).map((file) => file.slice(0, -".json".length));
  const read = (name: string): unknown => JSON.parse(readFileSync(join(COMPILED_ROOT, `${name}.json`), "utf8"));
  return Object.fromEntries(names.filter((name) => new RegExp(`^${country}-\\d{4}(-[a-z]{2})?$`).test(name)).map((name) => [name, read(name)]));
}

/**
 * Those of these lines no golden case makes non-zero: each case worked out afresh, the scope's own cases first, then the
 * others in name order, until every line is non-zero in one. A line counts for the people of a case's `expected`, or
 * for each of its dependants when it is worked out for each (`each: dependant`).
 */
function uncovered(rules: RuleSet, goldens: readonly { name: string; golden: Golden }[], lines: readonly string[], own: (name: string) => boolean): string[] {
  const left = new Set(lines);
  const cases = [...goldens.filter(({ name }) => own(name)), ...goldens.filter(({ name }) => !own(name))];
  for (const { golden } of cases) {
    if (left.size === 0) break;
    const evaluation = new Evaluation(rules, golden.input);
    const dependants = (golden.input.family?.dependants ?? []).map((dependant) => dependant.id);
    for (const id of left) {
      const owners = rules.lines.get(id)!.each === "dependant" ? dependants : Object.keys(golden.expected);
      if (owners.some((owner) => !(evaluation.line(owner, id).value?.isZero() ?? true))) left.delete(id);
    }
  }
  return [...left];
}

describe("the scopes of a year's lines", () => {
  // A year's file holds what differs from the year before as rulesFor assembles it, its states' parts included: a year
  // that extends us-2026 and changes none of its lines has every one of them as its own, its states' too.
  it("are read on the year before with its states' parts, as rulesFor reads them", () => {
    const files = storedFiles("us");
    const us2026 = rulesFromFiles(files, "us", 2026)!;
    const later = { ...files, "us-2126": storeRules({ ...us2026, year: 2126 }, us2026) };
    const { scopes, problems } = scopesOf("us-2126", rulesFor("us", 2026)!, later);
    expect(problems).toEqual([]);
    expect(scopes.map((scope) => [scope.name, scope.lines.length])).toEqual([[YEAR_SCOPE, Object.keys(us2026.lines).length]]);
  });
});

for (const folder of goldenFolders()) {
  const [country, year] = folder.split("-") as [Country, string];
  const rules = rulesFor(country, Number(year))!;
  const goldens = goldenCases(folder);

  describe(`golden cases ${folder}`, () => {
    for (const { name, golden } of goldens) {
      it(`${name}.json: ${golden.about}`, () => {
        const evaluation = new Evaluation(rules, golden.input);
        for (const [personId, lines] of Object.entries(golden.expected)) {
          const actual = Object.fromEntries(Object.keys(lines).map((id) => [id, evaluation.line(personId, id).value?.toString() ?? null]));
          expect(actual).toEqual(lines);
          for (const [id, value] of Object.entries(lines)) if (value !== null) expect(evaluation.line(personId, id).status, id).toBe("complete");
        }
        const result = evaluation.result();
        for (const [personId, refused] of Object.entries(golden.refused ?? {})) {
          expect(result.people.find((person) => person.personId === personId)?.unhandled, personId).toEqual(refused);
        }
        // A case with lines that aren't worked out says why.
        const unworked = Object.entries(golden.expected).filter(([, lines]) => Object.values(lines).includes(null)).map(([personId]) => personId);
        for (const personId of unworked) expect(golden.refused?.[personId]?.length ?? 0, personId).toBeGreaterThan(0);
      });
    }

    it("are packed, each pack in the golden form (run npm run golden)", () => {
      const dir = join(GOLDEN_ROOT, folder);
      const loose = [...readGoldenFolder(dir).loose.values()].map(({ file }) => file);
      expect(loose, `loose cases in test/golden/${folder}/: run npm run golden to pack them`).toEqual([]);
      const plan = planGoldenFolder(dir);
      expect(plan.problems).toEqual([]);
      expect([...plan.write, ...plan.remove], `packs in test/golden/${folder}/ not in the golden form: run npm run golden`).toEqual([]);
    });

    // A test for each scope of the year's lines (scopesOf), each trying its own cases first. One test of every line,
    // trying the cases in name order, worked each state's lines out in every case before that state's own, so it grew
    // with the states and the cases and timed us-2026 out at a minute on CI (SUG-13466). The year's own lines take a few
    // seconds, as some are made non-zero only late in the cases; a state's a few hundredths.
    const { scopes, problems } = scopesOf(folder, rules, storedFiles(country));
    if (scopes.length > 1 || problems.length > 0) {
      it("split every line into one scope: the year's own files, or a state's folder", () => {
        expect(problems).toEqual([]);
      });
    }
    for (const scope of scopes) {
      const lines = scope.lines.filter((id) => !(id in ALWAYS_ZERO) && !NOT_YET[folder]?.lines.test(id));
      const name = scopes.length === 1 ? "make every line non-zero in at least one golden case" : `make every line of ${scope.name} non-zero in at least one golden case, its own cases first`;
      it(name, () => expect(uncovered(rules, goldens, lines, scope.own)).toEqual([]), scope.name === YEAR_SCOPE ? 30_000 : undefined);
    }
  });
}
