import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { GOLDEN_ROOT, planGoldenFolder, readGoldenFolder } from "../../scripts/rules-source.ts";
import { goldenCases, goldenFolders } from "../support/golden.ts";
import { stateAlwaysZero } from "../support/state-fixtures.ts";

// Golden cases: an input and the expected lines, under test/golden/<country>-<year>/, packed one file per group (the
// first segment of a case's name: us-2026/ny), each person's answers stored against the pack's base
// (taxi/AGENTS.md, "Golden cases"). A new year or a new case adds a case, not test code: a loose file, which
// `npm run golden` packs. Every expected line must match to the cent, and be complete, and every line of the rules must
// be non-zero in at least one golden case, so no line goes untested. A case of something the app doesn't prepare
// (`refused`) gives each return's messages, and its expected lines may be null: not worked out.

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
  "ST.nonresident": "a state return that is a nonresident's (SUG-12310): no state Taxi prepares has one yet, so zero (test/engine/state-machinery.test.ts, with Yarrow)",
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
    // 2026 writes again for its line 1, is tested for 2025 a year back in care-numbers.test.ts.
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
    // (SUG-11452): non-zero in us-2026's moved-to-us-*.json.
    // A net loss from U.S. sources on Form 1116 (the audit's foreign-G7, item 3, SUG-8971): non-zero in us-2026's
    // abroad-ftc-us-loss-refused.json.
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
      "CAL.careNightSchool",
      "US.ownAbroadSales",
      "US.ownRothConversion",
      "US.partYearAbroad",
      "F1116.usLoss",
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
    ),
    why: "lines 2026 shares with 2025, whose golden cases are ca-2026's",
  },
  // US 2026: a dependant's lifetime learning credit on an ITIN applied for with no other benefit claimed for them (SUG-8920
  // item 2, 2025's refusal). It is 0 in 2026, where a dependent student's lifetime learning credit needs their own social
  // security number (DEP.llc31) and a student who applies for an ITIN has none.
  // Kansas's credits (lines 14, 17 and 22): refused (interim R-KS5, KSSCOPE.ssnYear) until Chengjun Yuan decides whether Taxi
  // may ask when a social security number was issued (SUG-12278); the follow-up Fix brings their cases.
  "us-2026": {
    lines: only("DEP.llcItinAlone", "K40.14", "K40.17", "K40.22"),
    why: "2025's refusal of a dependant's lifetime learning credit on an ITIN, 0 in 2026; Kansas's credits, refused until the answer they need is decided",
  },
};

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

    it("make every line non-zero in at least one golden case", () => {
      const covered = new Set<string>();
      for (const { golden } of goldens) {
        const evaluation = new Evaluation(rules, golden.input);
        // An adult's lines on each return; a line worked out for each dependant, on each dependant.
        const dependants = (golden.input.family?.dependants ?? []).map((dependant) => dependant.id);
        for (const [id, line] of rules.lines) {
          // A line already covered, or excused (ALWAYS_ZERO, NOT_YET), is skipped: working out every line of every case took
          // us-2026 past this test's minute on CI once it held most states' lines.
          if (covered.has(id) || id in ALWAYS_ZERO || NOT_YET[folder]?.lines.test(id)) continue;
          const owners = line.each === "dependant" ? dependants : Object.keys(golden.expected);
          if (owners.some((owner) => !(evaluation.line(owner, id).value?.isZero() ?? true))) covered.add(id);
        }
      }
      const uncovered = [...rules.lines.keys()].filter((id) => !covered.has(id) && !(id in ALWAYS_ZERO) && !NOT_YET[folder]?.lines.test(id));
      expect(uncovered).toEqual([]);
    }, 60_000);
  });
}
