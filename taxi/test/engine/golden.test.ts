import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenText } from "../../scripts/rules-source.ts";

// Golden cases: an input and the expected lines, one JSON file each under test/golden/<country>-<year>/. A new
// year or a new case adds files here, not test code. Every expected line must match to the cent, and be complete, and
// every line of the rules must be non-zero in at least one golden case, so no line goes untested. Each file is stored
// in the golden form (`goldenText`, scripts/rules-source.ts), which `npm run golden` writes. A case of something the
// app doesn't prepare (`refused`) gives each return's messages, and its expected lines may be null: not worked out.

const ROOT = resolve(import.meta.dirname, "../golden");

interface Golden {
  about: string;
  input: { year: number; family?: { dependants?: { id: string }[] } };
  expected: Record<string, Record<string, string | null>>;
  /** What each return says this app doesn't prepare (unsupported() reasons): it isn't printed. */
  refused?: Record<string, string[]>;
}

/** Lines no golden case makes non-zero, and why that is fine. Every other line must be non-zero in at least one. */
const ALWAYS_ZERO: Record<string, string> = {
  "SCOPE.departure": "property deemed sold on leaving Canada is not handled: the line is zero or says so",
  "SCOPE.died": "a return for someone who has died is not prepared, in Canada or the United States: the line is zero or says so (died-*.json)",
  "SCOPE.crypto": "crypto-assets sold, traded, spent or given away are not worked out: the line is zero or says so (crypto-*.json)",
  "SCOPE.establishment": "a business with a permanent establishment outside the province or territory (Form T2203) is not worked out: the line is zero or says so (test/engine/ca-establishment.test.ts)",
  "SCOPE.logging": "the logging tax credits of a resident of British Columbia or Quebec are not worked out: the line is zero or says so (test/engine/ca-logging.test.ts)",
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
  // California: each CALSCOPE line is zero, or says what the California return doesn't handle (test/engine/california.test.ts).
  "CALSCOPE.return": "situations the California return doesn't handle yet: zero, or says so",
  "CALSCOPE.agiLimitation": "a 2026 federal AGI over 2025's AGI limitation amount while 2026's isn't published: zero, or says so (ca-amt-property-tax.json, ca-high-income-itemized.json)",
  "CALSCOPE.residency": "a nonresident or part-year resident of California (Form 540NR): zero, or says so",
  "CALSCOPE.withholding": "state tax withheld for another state: zero, or says so",
  "CALSCOPE.coverage": "the health coverage penalty (FTB 3853): zero, or says so",
  "CALSCOPE.youngChild": "the Young Child Tax Credit with no earned income: zero, or says so",
  "CALSCOPE.militaryPay": "a Form 1099-R marked as a Form RRB-1099-R, or as a former spouse's share of retired pay at or under the AGI limit: zero, or says so (us-2026 ca-railroad-retirement-refused.json, test/engine/ca-2026-military-retirement.test.ts)",
  "CALSCOPE.hsa": "medical expenses paid from an HSA that Schedule CA, Part II, line 4, column C doesn't take (some not counted under IRC 213, or the limitation's two readings): zero, or says so (us-2026 ca-hsa-medical-*-refused.json)",
  // 2026 (rules/us/2026/states/ca/schedule-ca.yaml): Schedule CA items asked as a yes/no and refused on a Yes (SUG-9214).
  "CALSCOPE.scheduleCa": "Schedule CA (540) items this app doesn't ask about: zero, or says so",
  "CALSCOPE.onlyItemized": "itemized deductions California allows that this app doesn't work out: zero, or says so (us-2026 ca-only-itemized-deductions-refused.json)",
  "CALSCOPE.movingOrAlimony": "moving expenses for a new job, and alimony paid or received, that California counts: zero, or says so (us-2026 ca-moving-expenses-refused.json)",
  "CALSCOPE.usObligations": "dividends and interest from U.S. obligations California doesn't tax: zero, or says so (us-2026 ca-us-obligation-fund-dividends-refused.json)",
  "CALSCOPE.wageDifferences": "wage, business and treaty items California taxes differently: zero, or says so (us-2026 ca-ihss-wages-refused.json)",
  "CALSCOPE.basisDifferences": "a California basis or carryover that differs from the federal one: zero, or says so (us-2026 ca-ira-basis-difference-refused.json)",
  "CALSCOPE.kiddie": "a child's unearned income taxable by California over $2,700 (form FTB 3800), from 2026: zero, or says so (us-2026 ca-ftb3800-other-state-bonds.json)",
  "CALSCOPE.credits": "Form 540 line 43's Joint Custody and Senior Head of Household credits and the prior year AMT credit (FTB 3510), from 2026: zero, or says so (us-2026 ca-joint-custody-hoh-credit.json, ca-senior-hoh-credit.json, ca-prior-year-amt-credit.json)",
  // New York: each NYSCOPE line is zero, or says what the New York return doesn't handle (test/engine/new-york.test.ts).
  "NYSCOPE.return": "situations the New York return doesn't handle yet: zero, or says so",
  "NYSCOPE.careIndividuals": "someone New York's 2026 care credit may count differently from Form 2441: zero, or says so (ny-care-*-refused.json)",
  "NYSCOPE.residency": "a nonresident or part-year resident of New York (Form IT-203): zero, or says so",
  "NYSCOPE.locality": "a part-year New York City or Yonkers resident, a resident of both cities, or spouses in different places: zero, or says so (test/engine/new-york-city.test.ts)",
  "NYSCOPE.adjustments": "other New York additions and subtractions (Form IT-225): zero, or says so",
  "NYSCOPE.withholding": "state or local tax withheld for another state or place, or New York tax on a 1099-INT, 1099-DIV or 1099-NEC: zero, or says so",
  "NYSCOPE.mctmt": "self-employment earnings inside and outside the MCTMT zones (Form IT-203-A): zero, or says so",
  "NYSCOPE.realProperty": "the real property tax credit (Form IT-214): zero, or says so",
  "NYSCOPE.itemized": "IT-196's long-term care premiums over the medical expenses they are part of, and a New York City resident's gift to the Charitable Gifts Trust Fund: zero, or says so (test/engine/new-york.test.ts, nyc-gifts-trust-fund-refused.json)",
  "NYSCOPE.bondInterest": "Build America Bond interest more than the taxable interest it is part of: zero, or says so (test/engine/new-york-city.test.ts)",
  "NYSCOPE.care": "a married head of household's New York care credit, which isn't settled: zero, or says so (test/engine/new-york.test.ts)",
  "NYSCOPE.pension": "a pension from a nonqualified plan (Schedule 1, line 8t) at 59½ or older, with the line 29 exclusion under $20,000, income as the beneficiary of more than one person, and line 29's amounts more than what they are part of: zero, or says so (w2-box11-nqdc-new-york-59-refused.json, ny-beneficiary-several-decedents-refused.json, new-york.test.ts)",
  "NYS.ownOtherLocalTax": "local tax withheld for a place other than New York City or Yonkers: zero, or NYSCOPE.withholding says so",
  "NYS.own1099Withheld": "New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC, which no New York form takes to line 72: zero, or NYSCOPE.withholding says so",
  "T1.46910": "the personal support workers tax credit (2026): zero, or says it isn't handled yet (test/engine/ca-2026.test.ts)",
  // The amount for an eligible dependant (SUG-11520): each refusal is zero, or says so (test/engine/ca-eligible-dependant.test.ts).
  "ED.scope": "the amount for an eligible dependant this app doesn't work out: zero, or says so",
  "ED.shared": "both spouses claiming the amount for an eligible dependant for one dependant: zero, or ED.scope says so",
  "EDX.shared": "both spouses claiming the amount for an eligible dependant for one dependant: zero, or ED.scope says so",
  "EDD.both": "both spouses claiming the amount for an eligible dependant for this dependant: zero, or ED.scope says so",
  // A state's return Taxi prepares (2026, state-returns.yaml): each ST.scope line is zero, or says what that return doesn't
  // handle (test/engine/state-machinery.test.ts).
  "ST.scope": "situations the return of a state Taxi prepares doesn't handle: zero, or says so",
  "ST.scopeSpouse": "spouses filing jointly who lived in two states: zero, or says so",
  "ST.scopeResidency": "a part-year resident or nonresident of the state: zero, or says so",
  "ST.scopeOtherState": "wages or state tax withheld for another state: zero, or says so",
  "ST.scopeCanadianWages": "a Canadian employer's wages on a return that takes wages from Forms W-2 alone: zero, or says so",
  // Pennsylvania (2026, rules/us/2026/states/pa/scope.yaml): each PASCOPE line is zero, or says what the PA-40 doesn't
  // handle (test/engine/pennsylvania.test.ts checks each says so and stops the printing).
  "PASCOPE.return": "situations Taxi's Pennsylvania return doesn't handle: zero, or says so",
  "PASCOPE.w2": "a Form W-2 without Pennsylvania wages (box 16, the PA-40 W-2 RW): zero, or says so",
  "PASCOPE.earlyDistribution": "an early distribution from an IRA or plan (Form 1099-R, code 1 or 2; cost recovery): zero, or says so",
  "PASCOPE.pension": "a pension not from an employer plan retired from (cost recovery): zero, or says so",
  "PASCOPE.separate": "spouses who must file separate PA-40s with a joint federal return: zero, or says so",
  "PASCOPE.other": "Pennsylvania items the PA-40 doesn't cover (Schedules UE and OC, military pay and the rest): zero, or says so",
  "PASCOPE.forgiveness": "tax forgiveness on both spouses' income on separate returns (Schedule SP, Columns B and C): zero, or says so",
  // Illinois (2026, rules/us/2026/states/il/scope.yaml): each ILSCOPE line is zero, or says what the IL-1040 doesn't
  // handle (test/engine/illinois.test.ts checks each says so and stops the printing).
  "ILSCOPE.return": "situations Taxi's Illinois return doesn't handle: zero, or says so",
  "ILSCOPE.retirement": "retirement income Illinois treats apart from Form 1040 lines 4b, 5b and 6b (Publication 120): zero, or says so",
  "ILSCOPE.additions": "other Illinois additions (Schedule M, Step 2): zero, or says so",
  "ILSCOPE.subtractions": "other Illinois subtractions (Schedule M, Step 3): zero, or says so",
  "ILSCOPE.credits": "Illinois credits claimed with a certificate (Schedule 1299-C): zero, or says so",
  "ILSCOPE.useTax": "Illinois use tax over the limit, paid on Form ST-44: zero, or says so",
  "ILSCOPE.k12": "K-12 education expenses on both spouses' separate returns (one shared $750 credit): zero, or says so",
  "ILSCOPE.k12Shared": "K-12 education expenses another parent or legal guardian claims on a return not prepared here: zero, or says so",
  "ILSCOPE.claimable": "line C counting someone who can be claimed as a dependent but isn't, which changes line 10a: zero, or says so",
  "ILSCOPE.spouseExemptions": "a spouse with no gross income, whose exemptions a return that isn't joint could take: zero, or says so",
  // Virginia (2026): each VA.scope line is zero, or says what Virginia's return doesn't handle (test/engine/us-2026-va.test.ts).
  "VA.scope": "situations Virginia's return doesn't handle: zero, or says so",
  "VA.scopeCredits": "a Virginia credit on Schedule CR: zero, or says so",
  "VA.scopeSubtractions": "income Virginia subtracts that Taxi doesn't work out: zero, or says so",
  "VA.scopeChoice": "a choice between Virginia's age benefits and its low-income credits: zero, or says so",
  "VA.scopePublicBenefit": "a federal earned income credit with Schedule 3-A's public benefit taken back: zero, or says so",
  // New Jersey (2026, rules/us/2026/states/nj/scope.yaml): each NJ scope line is zero, or says what the NJ-1040 doesn't
  // handle (test/engine/new-jersey.test.ts checks each says so and stops the printing).
  "NJ.scope": "situations Taxi's New Jersey return doesn't handle (ST.scope and New Jersey's own refusals): zero, or says so",
  "NJSCOPE.partner": "a civil union couple, or a registered domestic partner claimed: zero, or says so",
  "NJSCOPE.other": "New Jersey items the NJ-1040 doesn't cover (the Special Exclusion, alimony, gambling and the rarer deductions and credits): zero, or says so",
  "NJSCOPE.hsa": "an HSA that earned interest, dividends or gains (nj-hsa-earnings.json): zero, or says so",
  "NJSCOPE.hcc": "the shared responsibility payment for months without health coverage (nj-no-health-coverage.json): zero, or says so",
  "NJSCOPE.seniorFreeze": "a Senior Freeze applicant's property tax deduction or credit: zero, or says so",
  "NJSCOPE.collegeSeparate": "spouses filing separately whose college deductions together pass the limits: zero, or says so",
  "NJSCOPE.publicBenefit": "the NJEITC with a federal public benefit paid back on Schedule 3-A (nj-public-benefit.json): zero, or says so",
  "NJSCOPE.eitcSeparated": "the NJEITC of a married person not filing jointly after a separation agreement without six months apart: zero, or says so",
  "NJSCOPE.hohSameHome": "a married head of household's property tax deduction or credit in a home kept with their spouse: zero, or says so",
  // Ohio (2026, rules/us/2026/states/oh/): each OH scope line is zero, or says what Ohio's IT 1040 doesn't handle
  // (test/engine/ohio.test.ts checks each says so and stops the printing).
  "OH.scope": "situations Ohio's return doesn't handle (ST.scope, Ohio's refusals and the spouse's): zero, or says so",
  "OH.ownScope": "the Ohio refusals of the person's own facts: zero, or says so",
  // Georgia (2026, rules/us/2026/states/ga/scope.yaml): each GASCOPE line is zero, or says what Form 500 doesn't handle
  // (test/engine/georgia.test.ts checks each says so and stops the printing).
  "GASCOPE.return": "situations Taxi's Georgia return doesn't handle: zero, or says so",
  "GASCOPE.own": "Georgia additions, subtractions and credits Form 500 doesn't cover, and a disabled person's military exclusion: zero, or says so",
  "GASCOPE.jointlyOwned": "income from property spouses own together, for the retirement income exclusion: zero, or says so",
  "GASCOPE.lowIncome": "the low income credit of a married person not filing jointly, where it could lower the tax: zero, or says so",
  "GASCOPE.capitalLoss": "a joint return's capital loss limited or carried over, shared for the retirement income exclusion: zero, or says so",
  "GASCOPE.unborn": "an unborn dependent claimed on both separate returns: zero, or says so",
  "GASCOPE.otherStateSalt": "other states' income taxes in itemized deductions with state and local taxes over Georgia's limit: zero, or says so",
  "GASCOPE.saltSurvivor": "a qualifying surviving spouse's state and local taxes over $10,000, which Georgia's limit doesn't name: zero, or says so",
  "GASCOPE.careBenefits": "a joint return's taxable dependent care benefits Taxi can't give to one spouse, with a retirement exclusion: zero, or says so",
  "GA.capitalShared": "a joint return's capital loss limited or carried over, with an exclusion: 1 only where GASCOPE.jointlyOwned asks (test/engine/georgia.test.ts)",
  "GA.youngChildAssigned": "a child under 6 whose other parent assigned the qualifying child credit: no golden case has one (test/engine/georgia.test.ts)",
  "GA.childCreditAssigned": "the note to attach a qualifying child credit's assignment: no golden case has one (test/engine/georgia.test.ts)",
  "GA.lowIncomeOpen": "a married person not filing jointly under the low income credit's limit: no golden case has one (test/engine/georgia.test.ts)",
  "GA.ownCapitalOpen": "a capital loss limit or carryover that could change the retirement income exclusion: 1 only where GASCOPE.capitalLoss says so (test/engine/georgia.test.ts)",
  "GA.splitChanges": "splitting income from property spouses own together could change the retirement income exclusion: 1 only where GASCOPE.jointlyOwned asks (test/engine/georgia.test.ts)",
  "GA.spouseRetDisabled": "the spouse's disability note on a joint return: no golden case has a disabled spouse under 62 (test/engine/georgia.test.ts)",
  // Arizona (2026, rules/us/2026/states/az/scope.yaml): each AZSCOPE line is zero, or says what Form 140 doesn't handle
  // (test/engine/arizona.test.ts).
  "AZSCOPE.return": "situations Taxi's Arizona return doesn't handle: zero, or says so",
  "AZSCOPE.separate": "a married person filing apart from their spouse in Arizona, a community property state: zero, or says so (az-married-filing-separately.json)",
  "AZSCOPE.own": "Arizona additions, subtractions, exemptions and credits Form 140 doesn't cover: zero, or says so",
  "AZSCOPE.creditForm": "an Arizona credit claimed with Form 301, by its form: zero, or says so",
  "AZSCOPE.excise": "a household where someone else claims the credit for increased excise taxes too: zero, or says so",
  "AZSCOPE.exciseJoint": "a joint return's credit for increased excise taxes where someone claims one spouse as a dependent: zero, or says so",
  "AZSCOPE.care": "care given in one year and paid for in another, for line X: zero, or says so (az-care-paid-next-year.json)",
  // North Carolina (2026, rules/us/2026/states/nc/scope.yaml): each NCSCOPE line is zero, or says what the D-400 doesn't
  // handle (test/engine/north-carolina.test.ts checks each says so and stops the printing).
  "NCSCOPE.return": "situations Taxi's North Carolina return doesn't handle (ST.scope and North Carolina's refusals): zero, or says so",
  "NCSCOPE.additions": "another North Carolina addition (Schedule S, Part A): zero, or says so",
  "NCSCOPE.deductions": "another North Carolina deduction (Schedule S, Part B): zero, or says so",
  "NCSCOPE.credits": "a North Carolina tax credit (Form D-400TC): zero, or says so",
  "NCSCOPE.limit": "the $20,000 limit spouses filing separately share, which Taxi can't divide: zero, or says so",
  "NCSCOPE.retirement": "Bailey or uniformed services benefits over the pensions, or North Carolina bond interest over the tax-exempt interest: zero, or says so",
  // Massachusetts (2026, rules/us/2026/states/ma/scope.yaml): each MASCOPE line is zero, or says what Form 1 doesn't
  // handle (test/engine/massachusetts.test.ts checks each says so and stops the printing).
  "MASCOPE.return": "situations Taxi's Massachusetts return doesn't handle: zero, or says so",
  "MASCOPE.w2": "a Form W-2 without Massachusetts wages (box 16), or with less in box 16 than in box 1: zero, or says so (ma-w2-without-box-16-refused.json)",
  "MASCOPE.pension": "another state's government pension, or a plan paid into with contributions Massachusetts taxed: zero, or says so",
  "MASCOPE.coverage": "health coverage short of Massachusetts's minimum all year (the Schedule HC penalty): zero, or says so (ma-uninsured-refused.json)",
  "MASCOPE.surtax": "a return with the 4% surtax, filed electronically only: zero, or says so (ma-surtax-*.json)",
  "MASCOPE.spouse": "a separate return of spouses who lived together, the spouse's return not prepared here: zero, or says so",
  "MASCOPE.other": "Massachusetts items Form 1 doesn't cover (Schedule CMS credits and the rest): zero, or says so",
  "MASCOPE.gifts": "gifts to charity over 50% of federal AGI (Schedule Y line 9c): zero, or says so (ma-gifts-over-half-of-agi-refused.json)",
  "MASCOPE.circuitBreaker": "a circuit breaker for part of a building or more than an acre, or more than one home: zero, or says so (ma-senior-moved-refused.json)",
  // Colorado (2026, rules/us/2026/states/co/scope.yaml): each COSCOPE line is zero, or says what the DR 0104 doesn't
  // handle (test/engine/colorado.test.ts checks each says so and stops the printing).
  "COSCOPE.return": "situations Taxi's Colorado return doesn't handle: zero, or says so",
  "COSCOPE.retirement": "retirement income Colorado subtracts on its own terms (DR 0104AD lines 3 to 8, 14 and 15): zero, or says so",
  "COSCOPE.additions": "other Colorado additions (DR 0104 lines 6, 7 and 9): zero, or says so",
  "COSCOPE.subtractions": "other Colorado subtractions (DR 0104AD): zero, or says so",
  "COSCOPE.collegeInvest": "CollegeInvest contributions for more than one beneficiary: zero, or says so",
  "COSCOPE.credits": "other Colorado credits (DR 0104CR): zero, or says so",
  "COSCOPE.amt": "Colorado alternative minimum tax (DR 0104AMT): zero, or says so",
  "COSCOPE.dependants": "more than five dependants, which Colorado requires to be filed electronically: zero, or says so",
  // Minnesota (2026, rules/us/2026/states/mn/scope.yaml): each MNSCOPE line is zero, or says what Form M1 doesn't handle
  // (test/engine/minnesota.test.ts checks each says so and stops the list). Form M1's lines always 0 in Taxi's scope
  // (SUG-9743 §10.4) are left blank on the list.
  "MNSCOPE.marriedHoh": "a married person filing as head of household because the spouse was a nonresident alien: zero, or says so",
  "MNSCOPE.return": "situations Taxi's Minnesota return doesn't handle (ST.scope and Minnesota's refusals): zero, or says so",
  "MNSCOPE.additions": "another Minnesota addition (Schedule M1M lines 3 to 11, Schedule M1MB): zero, or says so (mn-other-addition-refused.json)",
  "MNSCOPE.subtractions": "another Minnesota subtraction (Schedule M1M, Schedule M1MB): zero, or says so",
  "MNSCOPE.credits": "another Minnesota credit (Schedule M1C lines 5 to 18, Schedule M1REF lines 6 to 13): zero, or says so",
  "MNSCOPE.deductions": "a Minnesota itemized deduction Schedule M1SA's lines 13, 17 and 22 to 26 hold: zero, or says so",
  "MNSCOPE.advance": "advance payments of the Minnesota child tax credit: zero, or says so (mn-advance-ctc-refused.json)",
  "MNSCOPE.canada": "income a Canadian province or territory taxed (Schedule M1CR): zero, or says so",
  "MNSCOPE.rent": "a renter's credit with rent paid by Medical Assistance, a care facility or spouses apart: zero, or says so (mn-renter-special-refused.json)",
  "MNSCOPE.rentMarried": "a married person's renter's credit on a return that isn't joint: zero, or says so",
  "MNSCOPE.rentDivorced": "a renter's credit of someone divorced or separated in the year after living with the spouse: zero, or says so",
  "MNSCOPE.rentHomeowner": "a renter's credit of someone who owned a home on January 2 of the next year: zero, or says so",
  "MNSCOPE.disabled": "Schedule M1R's subtraction for someone under 65 who is disabled: zero, or says so",
  "MNSCOPE.amt": "private activity bond interest with other states' bond interest (Schedule M1MT line 5): zero, or says so",
  "MNSCOPE.military": "the military retirement subtraction with the credit for past military service: zero, or says so",
  "MNSCOPE.niit": "Minnesota's net investment income tax (Schedule NIIT): zero, or says so",
  "MN1.6": "a taxable state income tax refund is refused on the federal return",
  "MN1.14a": "M1HOME, the M1529 recapture, M1LS and the net investment income tax are refused (R-MN1, R-MN11)",
  "MN1.14b": "advance child tax credit payments are refused (R-MN5)",
  "MN1.18": "the Nongame Wildlife Fund donation isn't asked: the person may add it on the form",
  "MN1.27": "Schedule M15's penalty isn't worked out: Finish names Schedule M15 (formsToAdd.M15)",
  // Wisconsin (2026, rules/us/2026/states/wi/scope.yaml): each WISCOPE line is zero, or says what Form 1 doesn't handle
  // (test/engine/wisconsin.test.ts checks each says so and stops the printing).
  "WISCOPE.return": "situations Taxi's Wisconsin return doesn't handle: zero, or says so",
  "WISCOPE.additions": "other Wisconsin additions (Schedule AD, Schedule I): zero, or says so",
  "WISCOPE.subtractions": "other Wisconsin subtractions (Schedule SB): zero, or says so",
  "WISCOPE.credits": "Schedule CR, farmland preservation or the repayment credit: zero, or says so",
  "WISCOPE.medical": "insurance premiums subtracted on Schedule SB with medical expenses on Schedule A: zero, or says so",
  "WISCOPE.gifts": "gifts to charity over half of federal AGI for Wisconsin: zero, or says so",
  "WISCOPE.eic": "an earned income credit with a Schedule I adjustment (Schedule I, Part III): zero, or says so",
  "WISCOPE.veteran": "the veterans and surviving spouses credit with a homestead credit: zero, or says so",
  "WISCOPE.homestead": "a homestead credit over Schedule H's largest ($1,168): zero, or says so",
  "WI.ownNonqualified": "retirement income not from a qualified plan or an IRA, which the retirement income subtraction leaves out: no golden case has one (test/engine/wisconsin.test.ts)",
  "DEP.wiTuition": "a dependent child's tuition on Schedule SB, line 8: no golden case has one (test/engine/wisconsin.test.ts)",
  "WI.ownLongCarryover": "a Wisconsin long-term capital loss carryover: no golden case has one (test/engine/wisconsin.test.ts)",
  "WIWD.16": "Schedule WD, line 16, a Wisconsin long-term capital loss carryover: no golden case has one (test/engine/wisconsin.test.ts)",
  // South Carolina (2026, rules/us/2026/states/sc/): each SCSCOPE line is zero, or says what the SC1040 doesn't handle
  // (test/engine/south-carolina.test.ts checks each says so and stops the printing), and the SC1040's lines that are 0 in
  // Taxi's scope (Figures SUG-9744 §10).
  "SCSCOPE.return": "situations Taxi's South Carolina return doesn't handle (ST.scope and South Carolina's refusals): zero, or says so",
  "SCSCOPE.additions": "another South Carolina addition (Schedule ADJ): zero, or says so",
  "SCSCOPE.subtractions": "another South Carolina subtraction (Schedule ADJ): zero, or says so (sc-other-subtractions-refused.json)",
  "SCSCOPE.retirement": "retirement income South Carolina treats apart: zero, or says so (sc-retirement-other-refused.json)",
  "SCSCOPE.credits": "a South Carolina credit other than the earned income tax credit (SC1040TC, I-319, I-360, I-361, I-333, I-334): zero, or says so",
  "SCSCOPE.electronic": "South Carolina tax owed of $15,000 or more, which SCDOR's instructions say to file and pay electronically: zero, or says so",
  "SCSCOPE.careSeparate": "the care credit of a spouse filing separately while living apart, where South Carolina's instructions and statute disagree: zero, or says so",
  "SCSCOPE.hsa": "an HSA that qualifies only under the federal rules of 2026, which South Carolina doesn't follow: zero, or says so",
  "SC1040.7": "tax on a lump-sum distribution (SC4972): the federal return refuses Form 4972",
  "SC1040.8": "tax on active trade or business income (I-335): Taxi doesn't make the election, and a note says so",
  "SC1040.9": "tax on a catastrophe savings account withdrawal: refused with the other additions (R-SC1)",
  "SC1040.19": "a nonresident's sale of real estate (I-290): Taxi's SC1040 is a full-year resident's",
  "SC1040.21": "the tuition tax credit (I-319): refused (R-SC4)",
  "SC1040.22": "the other refundable credits (I-360, I-361, I-333, I-334): refused (R-SC4)",
  "SC1040.27": "an overpayment credited to next year's estimated tax: left to the person (disclosures)",
  "SC1040.28": "check-off contributions (I-330): left to the person (disclosures)",
  "SC1040.32": "late filing and payment penalties and interest: SCDOR figures them",
  "SC1040.33": "underpayment of estimated tax (SC2210): SCDOR figures it",
  "SCR.ownItin": "an ITIN in place of a Social Security number, for South Carolina's note: no golden case has one (test/engine/south-carolina.test.ts)",
  "SCR.itin": "the note to write an ITIN where the SC1040 asks for a Social Security number: no golden case has one (test/engine/south-carolina.test.ts)",
  "SCR.smallRefund": "a South Carolina refund under $5, which SCDOR doesn't issue by itself: no golden case has one (test/engine/south-carolina.test.ts)",
  // Alabama (2026, rules/us/2026/states/al/): each ALSCOPE line is zero, or says what the Form 40 doesn't handle
  // (test/engine/alabama.test.ts checks each says so and stops the printing), and the Form 40's lines that are 0 in Taxi's
  // scope (Figures SUG-11009 §10.3).
  "ALSCOPE.return": "situations Taxi's Alabama return doesn't handle (ST.scope, a Canadian employer's wages and Alabama's refusals): zero, or says so",
  "ALSCOPE.additions": "income Alabama taxes that the federal return doesn't (R-AL1): zero, or says so",
  "ALSCOPE.exclusions": "income Alabama exempts that Taxi doesn't take out (R-AL2): zero, or says so",
  "ALSCOPE.adjustments": "another Alabama adjustment to income (Form 40, Part II; R-AL3): zero, or says so",
  "ALSCOPE.itemized": "an Alabama itemized deduction Taxi doesn't work out (R-AL4): zero, or says so",
  "ALSCOPE.credits": "an Alabama credit on Schedule OC (R-AL5): zero, or says so (al-other-credits-refused.json)",
  "ALSCOPE.dependants": "an Alabama dependent who isn't a federal dependent (R-AL6): zero, or says so",
  "ALSCOPE.foreignTax": "income tax paid to another country (Schedule OC, Section B; R-AL7): zero, or says so (al-foreign-tax-refused.json)",
  "ALSCOPE.publicBenefit": "a federal public benefit taken back on Schedule 3-A, for the line 12 worksheet (R-AL8): zero, or says so (al-public-benefit-refused.json)",
  "ALSCOPE.feie": "a foreign earned income exclusion (R-AL9): zero, or says so",
  "ALSCOPE.apart": "spouses filing jointly who weren't living together on December 31 (R-AL10): zero, or says so",
  "ALSCOPE.ssn": "a joint return where a spouse has no social security number (R-AL11): zero, or says so (al-joint-itin-*-refused.json)",
  "ALSCOPE.overtime": "qualified overtime pay, for Alabama's 2026 deduction (R-AL12): zero, or says so (al-overtime-*.json)",
  "ALSCOPE.w2": "Alabama Forms W-2 with state wages in box 16 and others without: zero, or says so",
  "AL.ownMixedBox16": "Alabama Forms W-2 with state wages in box 16 and others without: 1 only where ALSCOPE.w2 says so (test/engine/alabama.test.ts)",
  "ALSCOPE.headOfFamily": "head of family through someone Alabama may not count (a grandchild, niece or nephew who isn't an Alabama dependent, or a parent who didn't live with the filer): zero, or says so",
  "ALSCOPE.gifts": "gifts to charity over the limits with Alabama AGI: zero, or says so",
  "ALSCOPE.longTermCare": "long-term care premiums more than the medical expenses they are part of: zero, or says so (test/engine/alabama.test.ts)",
  "DEP.alHofOpen": "someone who makes the filer head of household federally whom Alabama may not count: 1 only where ALSCOPE.headOfFamily says so (test/engine/alabama.test.ts)",
  "AL40P1.1": "alimony received: not in Taxi's federal scope",
  "AL40P1.5": "rents, royalties and partnerships (Schedule E): refused federally",
  "AL40P1.6": "farm income: refused federally",
  "AL40P1.7": "other income: refused (R-AL1, R-AL9)",
  "AL40P2.2": "Keogh and SEP contributions: not in Taxi's federal scope",
  "AL40P2.3": "the penalty on early withdrawal of savings: Taxi's federal return doesn't take it",
  "AL40P2.4": "alimony paid: refused (R-AL3)",
  "AL40P2.5": "adoption expenses: refused (R-AL3)",
  "AL40P2.6": "moving expenses: refused (R-AL3)",
  "AL40P2.7": "the self-employed health insurance deduction: not in Taxi's federal scope",
  "AL40P2.9": "a small employer's health insurance: refused (R-AL3)",
  "AL40P2.10": "retrofitting a home against wind or flood: refused (R-AL3)",
  "AL40P2.11": "a catastrophe savings account: refused (R-AL3)",
  "AL40P2.13": "a first-time home buyer savings account: refused (R-AL3)",
  "AL40P2.14": "a firefighter's cancer insurance: refused (R-AL3)",
  "AL40P2.15": "an ABLE account (and a portable benefit account): refused (R-AL3)",
  "ALSA.7": "railroad retirement tax: refused federally",
  "ALSA.10b": "mortgage interest not on a Form 1098: not in Taxi's federal scope",
  "ALSA.12": "points not on a Form 1098: not in Taxi's federal scope",
  "ALSA.13": "investment interest: not in Taxi's federal scope",
  "ALSA.17": "a carryover of gifts: not asked",
  "ALSA.19a": "casualty and theft losses: refused (R-AL4)",
  "ALSA.19b": "casualty and theft losses: refused (R-AL4)",
  "ALSA.19c": "casualty and theft losses: refused (R-AL4)",
  "ALSA.20": "unreimbursed employee expenses: refused (R-AL4)",
  "ALSA.21": "other expenses subject to the 2% limit: refused (R-AL4)",
  "ALSA.22": "the 2% limit's expenses: refused (R-AL4)",
  "ALSA.23": "2% of Alabama AGI, with nothing to limit: refused (R-AL4)",
  "ALSA.24": "miscellaneous deductions over 2% of Alabama AGI: refused (R-AL4)",
  "ALSA.25": "other miscellaneous deductions (gambling losses and the rest): refused (R-AL4)",
  "ALFIT.4d": "the refundable adoption credit: not in Taxi's federal scope",
  "ALFIT.4e": "Form 2439 credits: not in Taxi's federal scope",
  "AL40.20a": "the Alabama Election Campaign Fund: not asked (disclosures)",
  "AL40.20b": "the Alabama Election Campaign Fund: not asked (disclosures)",
  "AL40.24": "an amended return's amount paid with the original: Taxi prepares no amended return",
  "AL40.25": "refundable Schedule OC credits: refused (R-AL5)",
  "AL40.26": "pass-through entity payments (Schedule CP): K-1s aren't in Taxi's federal scope",
  "AL40.28": "an amended return's overpayment on the original: Taxi prepares no amended return",
  "AL40.31": "the estimated tax penalty (Form 2210AL): not worked out, a note names it",
  "AL40.33": "an amount applied to next year's estimated tax: not asked (disclosures)",
  "AL40.34": "donations (Schedule DC): not asked (disclosures)",
};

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
    ),
    why: "lines 2026 shares with 2025, whose golden cases are ca-2026's",
  },
  // US 2026: a dependant's lifetime learning credit on an ITIN applied for with no other benefit claimed for them (SUG-8920
  // item 2, 2025's refusal). It is 0 in 2026, where a dependent student's lifetime learning credit needs their own social
  // security number (DEP.llc31) and a student who applies for an ITIN has none.
  "us-2026": { lines: only("DEP.llcItinAlone"), why: "2025's refusal of a dependant's lifetime learning credit on an ITIN, 0 in 2026" },
};

for (const folder of readdirSync(ROOT, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)) {
  const [country, year] = folder.split("-") as [Country, string];
  const rules = rulesFor(country, Number(year))!;
  const goldens = readdirSync(join(ROOT, folder))
    .filter((name) => name.endsWith(".json"))
    .map((file) => {
      const text = readFileSync(join(ROOT, folder, file), "utf8");
      return { file, text, golden: JSON.parse(text) as Golden };
    });

  describe(`golden cases ${folder}`, () => {
    for (const { file, golden } of goldens) {
      it(`${file}: ${golden.about}`, () => {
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

    it("are stored in the golden form (run npm run golden)", () => {
      for (const { file, text, golden } of goldens) expect(text, file).toBe(goldenText(golden));
    });

    it("make every line non-zero in at least one golden case", () => {
      const covered = new Set<string>();
      for (const { golden } of goldens) {
        const evaluation = new Evaluation(rules, golden.input);
        // An adult's lines on each return; a line worked out for each dependant, on each dependant.
        const dependants = (golden.input.family?.dependants ?? []).map((dependant) => dependant.id);
        for (const [id, line] of rules.lines) {
          const owners = line.each === "dependant" ? dependants : Object.keys(golden.expected);
          if (owners.some((owner) => !(evaluation.line(owner, id).value?.isZero() ?? true))) covered.add(id);
        }
      }
      const uncovered = [...rules.lines.keys()].filter((id) => !covered.has(id) && !(id in ALWAYS_ZERO) && !NOT_YET[folder]?.lines.test(id));
      expect(uncovered).toEqual([]);
    }, 60_000);
  });
}
