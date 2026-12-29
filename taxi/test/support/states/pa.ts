import type { StateFixture } from "../state-fixtures.ts";

// Pennsylvania's 2026 resident return, the PA-40 (rules/us/2026/states/pa/; Build SUG-7135, figures SUG-7127).
export default {
  code: "PA",
  name: "Pennsylvania",
  task: "SUG-7135 (figures SUG-7127)",
  years: [2026],
  // Its Approved Forms Software Vendors (SUG-10745's verdicts, SUG-10757).
  caution: "The Pennsylvania Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Pennsylvania's PA-40",
    notOutDepartmentOfRevenue: "Pennsylvania",
    "overview.alsoPrepares": "Pennsylvania's (PA-40)",
    canadaWages: "Pennsylvania (line 1a)",
  },
  alwaysZero: {
    // Pennsylvania (2026, rules/us/2026/states/pa/scope.yaml): each PASCOPE line is zero, or says what the PA-40 doesn't
    // handle (test/engine/pennsylvania.test.ts checks each says so and stops the printing).
    "PASCOPE.return": "situations Taxi's Pennsylvania return doesn't handle: zero, or says so",
    "PASCOPE.w2": "a Form W-2 without Pennsylvania wages (box 16, the PA-40 W-2 RW): zero, or says so",
    "PASCOPE.earlyDistribution": "an early distribution from an IRA or plan (Form 1099-R, code 1 or 2; cost recovery): zero, or says so",
    "PASCOPE.pension": "a pension not from an employer plan retired from (cost recovery): zero, or says so",
    "PASCOPE.separate": "spouses who must file separate PA-40s with a joint federal return: zero, or says so",
    "PASCOPE.other": "Pennsylvania items the PA-40 doesn't cover (Schedules UE and OC, military pay and the rest): zero, or says so",
    "PASCOPE.forgiveness": "tax forgiveness on both spouses' income on separate returns (Schedule SP, Columns B and C): zero, or says so",
  },
} satisfies StateFixture;
