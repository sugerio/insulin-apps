import type { StateFixture } from "../state-fixtures.ts";

// Illinois's 2026 resident return, Form IL-1040 (rules/us/2026/states/il/; Build SUG-7133, figures SUG-7125). It has no
// caution: Illinois's substitute forms rule exempts a copy of its public form (SUG-7133, SUG-10745).
export default {
  code: "IL",
  name: "Illinois",
  task: "SUG-7133 (figures SUG-7125)",
  years: [2026],
  docs: {
    returnForm: "Illinois's Form IL-1040",
    notOutDepartmentOfRevenue: "Illinois",
    canadaFromFederal: "Illinois",
  },
  alwaysZero: {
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
  },
} satisfies StateFixture;
