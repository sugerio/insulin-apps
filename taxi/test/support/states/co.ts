import type { StateFixture } from "../state-fixtures.ts";

// Colorado's 2026 resident return, the DR 0104 (rules/us/2026/states/co/; Build SUG-6862, figures SUG-9739).
export default {
  code: "CO",
  name: "Colorado",
  task: "SUG-6862 (figures SUG-9739)",
  years: [2026],
  // DOR's substitute form approval (DR 4694) and its TY2026 2D barcode handbook, while DOR answers SUG-10856 (SUG-10763
  // §5, Chengjun Yuan's decision on SUG-10770).
  caution: "The Colorado Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Colorado's Form DR 0104",
    notOutDepartmentOfRevenue: "Colorado",
    canadaFromFederal: "Colorado",
  },
  // Colorado's questions with no default, for a Colorado resident from 2026 (SUG-6862): each No, for
  // cp-divorced-2025-account-from-arizona.
  rerun: { answers: { livedInStateAllYear: true, coOtherAdditions: false, coOtherSubtractions: false, coOtherCredits: false }, questions: /^co[A-Z]/ },
  alwaysZero: {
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
  },
} satisfies StateFixture;
