import type { StateFixture } from "../state-fixtures.ts";

// Massachusetts's 2026 resident return, Form 1 (rules/us/2026/states/ma/; Build SUG-9753, figures SUG-9737), its entries
// listed for the Department's own fill-in forms, not printed.
export default {
  code: "MA",
  name: "Massachusetts",
  task: "SUG-9753 (figures SUG-9737)",
  years: [2026],
  // TIR 21-9 and the Handbook for Reproduction of DOR Forms, §3, reach any software, and say the Department may reject a
  // return produced by software (SUG-9753; SUG-10763 §3.1). Its 2026 forms aren't out.
  listed: { agency: "the Massachusetts Department of Revenue", site: "mass.gov", forms: [] },
  docs: {
    returnForm: "Massachusetts's Form 1",
    notOutDepartmentOfRevenue: "Massachusetts",
    listedPossessive: "Massachusetts's",
    "how-it-works.listedNotOut": "Massachusetts's",
    canadaWages: "Massachusetts (line 3)",
    canadaCreditUnused: "Massachusetts",
  },
  writtenYears: {
    "lines.MASCOPE.gifts": "Massachusetts deducts gifts under the Code as of January 1, 2024, whose 60% limit ends with 2025",
  },
  alwaysZero: {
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
    "MASCOPE.canadaTax": "Canada's tax on income from Canada the federal foreign tax credit leaves unused (Form 1, line 30, code FC): zero, or says so (test/engine/us-2026-foreign-income-states.test.ts)",
  },
} satisfies StateFixture;
