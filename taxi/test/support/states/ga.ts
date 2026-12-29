import type { StateFixture } from "../state-fixtures.ts";

// Georgia's 2026 resident return, Form 500 (rules/us/2026/states/ga/; Build SUG-7137, figures SUG-7129).
export default {
  code: "GA",
  name: "Georgia",
  task: "SUG-7137 (figures SUG-7129)",
  years: [2026],
  // Its 2026 Print and Electronic Returns Letter of Intent (SUG-8434, SUG-7137).
  caution: "The Georgia Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its approval.",
  docs: {
    returnForm: "Georgia's Form 500",
    notOutDepartmentOfRevenue: "Georgia",
    canadaOwnRule: "Georgia counts interest and dividends paid in Canada in its retirement income exclusion;",
  },
  alwaysZero: {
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
  },
} satisfies StateFixture;
