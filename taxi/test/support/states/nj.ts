import type { StateFixture } from "../state-fixtures.ts";

// New Jersey's 2026 resident return, the NJ-1040 (rules/us/2026/states/nj/; Build SUG-9752, figures SUG-9736), printed on
// the Division of Taxation's own forms.
export default {
  code: "NJ",
  name: "New Jersey",
  task: "SUG-9752 (figures SUG-9736)",
  years: [2026],
  // The Division of Taxation approves software "to produce the paper 2025 Income Tax Forms, NJ-1040" after testing it
  // (SUG-10763 §2.1; Chengjun Yuan's card c2f39cee on SUG-10770).
  caution: "The New Jersey Division of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "New Jersey's NJ-1040",
    printed: "New Jersey's",
    "app.getting-started.printedForms": "New Jersey's",
    printedDownload: "New Jersey's for a New Jersey return",
    "overview.alsoPrepares": "New Jersey's (Form NJ-1040, printed on the Division of Taxation's own 2026 forms)",
    canadaWages: "New Jersey (line 15)",
  },
  alwaysZero: {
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
    // Schedule NJ-COJ's refusals (rules/us/2026/states/nj/coj.yaml; SUG-12312, figures SUG-13783 §11).
    "NJSCOPE.coj1": "telecommuting in New Jersey for an employer outside it, Schedule NJ-COJ line 10 (nj-coj-telecommute-refused.json): zero, or says so",
    "NJSCOPE.coj2": "wages taxed by two or more other states (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.coj3": "income other than wages taxed by the other state (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.cojOtherIncome": "income other than wages taxed by the other state, as answered (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.coj4": "a local income tax on a W-2 for a place other than New York City or Yonkers (nj-coj-local-tax-refused.json): zero, or says so",
    "NJSCOPE.coj7": "Yonkers tax on wages other than the New York wages (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.cojWages": "another state's tax withheld with no wages reported to it, on Schedule NJ-COJ (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.cojOtherTax": "state tax withheld on a W-2 for a state whose tax no credit counts, such as Texas (test/engine/new-jersey-coj.test.ts): zero, or says so",
    "NJSCOPE.w2Lines": "a W-2 with no New Jersey line (no state line, or only another state's) or its New Jersey line without box 16 (test/engine/new-jersey-coj.test.ts): zero, or says so",
  },
} satisfies StateFixture;
