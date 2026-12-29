import type { StateFixture } from "../state-fixtures.ts";

// Ohio's 2026 resident return, Form IT 1040 (rules/us/2026/states/oh/; Build SUG-9751, figures SUG-9735).
export default {
  code: "OH",
  name: "Ohio",
  task: "SUG-9751 (figures SUG-9735)",
  years: [2026],
  // Its Approved Software Products (SUG-10745's verdicts, SUG-10757).
  caution: "The Ohio Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Ohio's Form IT 1040",
    "app.us-tax-basics.notOutAgencies": "the Ohio Department of Taxation,",
    "overview.alsoPrepares": "Ohio's (Form IT 1040)",
    canadaFromFederal: "Ohio",
  },
  alwaysZero: {
    // Ohio (2026, rules/us/2026/states/oh/): each OH scope line is zero, or says what Ohio's IT 1040 doesn't handle
    // (test/engine/ohio.test.ts checks each says so and stops the printing).
    "OH.scope": "situations Ohio's return doesn't handle (ST.scope, Ohio's refusals and the spouse's): zero, or says so",
    "OH.ownScope": "the Ohio refusals of the person's own facts: zero, or says so",
  },
} satisfies StateFixture;
