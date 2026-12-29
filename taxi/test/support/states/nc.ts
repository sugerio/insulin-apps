import type { StateFixture } from "../state-fixtures.ts";

// North Carolina's 2026 resident return, Form D-400 (rules/us/2026/states/nc/; Build SUG-7136, figures SUG-7128), its
// entries listed for the Department's own fill-in forms, not printed.
export default {
  code: "NC",
  name: "North Carolina",
  task: "SUG-7136 (figures SUG-7128)",
  years: [2026],
  // 17 NCAC 01C .0601 binds "Any person who reproduces a form of the Department for use by a taxpayer" (SUG-10763 §1.1,
  // SUG-7136). Its 2026 forms aren't out.
  listed: { agency: "the North Carolina Department of Revenue", site: "ncdor.gov", forms: [] },
  docs: {
    returnForm: "North Carolina's Form D-400",
    notOutDepartmentOfRevenue: "North Carolina",
    listedPossessive: "North Carolina's",
    "how-it-works.listedNotOut": "North Carolina's",
    canadaCreditAny: "North Carolina",
  },
  alwaysZero: {
    // North Carolina (2026, rules/us/2026/states/nc/scope.yaml): each NCSCOPE line is zero, or says what the D-400 doesn't
    // handle (test/engine/north-carolina.test.ts checks each says so and stops the printing).
    "NCSCOPE.return": "situations Taxi's North Carolina return doesn't handle (ST.scope and North Carolina's refusals): zero, or says so",
    "NCSCOPE.additions": "another North Carolina addition (Schedule S, Part A): zero, or says so",
    "NCSCOPE.deductions": "another North Carolina deduction (Schedule S, Part B): zero, or says so",
    "NCSCOPE.credits": "a North Carolina tax credit (Form D-400TC): zero, or says so",
    "NCSCOPE.limit": "the $20,000 limit spouses filing separately share, which Taxi can't divide: zero, or says so",
    "NCSCOPE.retirement": "Bailey or uniformed services benefits over the pensions, or North Carolina bond interest over the tax-exempt interest: zero, or says so",
    "NCSCOPE.canadaTax": "Canada's tax on income from Canada, which North Carolina may credit (Form D-400TC, Part 1): zero, or says so (test/engine/us-2026-foreign-income-states.test.ts)",
  },
} satisfies StateFixture;
