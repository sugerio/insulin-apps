import type { StateFixture } from "../state-fixtures.ts";

// Iowa's 2026 resident return, Form IA 1040 with its Schedule 1 and the school district and EMS surtaxes
// (rules/us/2026/states/ia/; Build SUG-12280, figures SUG-11015), printed on the Iowa Department of Revenue's own
// fill-in IA 1040.
export default {
  code: "IA",
  name: "Iowa",
  task: "SUG-12280 (figures SUG-11015)",
  years: [2026],
  // No caution: IAC 701—8.3(2)(a) lets "an exact copy of a department form" be used without prior approval (SUG-11015
  // §9.1; test/engine/state-caution.test.ts checks that no Iowa text says it).
  docs: {
    returnForm: "Iowa's Form IA 1040",
    printed: "Iowa's",
    "app.getting-started.printedForms": "Iowa's",
    printedDownload: "Iowa's Form IA 1040 for an Iowa return",
    "overview.alsoPrepares": "Iowa's (Form IA 1040, printed on the Iowa Department of Revenue's own 2026 forms)",
    canadaFromFederal: "Iowa",
    canadaCreditAny: "Iowa",
  },
  writtenYears: {
    "questions.iaSpouseNetIncomeBelowZero": "an Iowa net operating loss carried over from before 2023 (Iowa Code 422.9, 41-145 line 1g): the law's date",
  },
  alwaysZero: {
    // Iowa (2026, rules/us/2026/states/ia/scope.yaml): each IASCOPE line is zero, or says what the IA 1040 doesn't
    // handle (SUG-11015 §8); test/engine/iowa.test.ts makes each refuse.
    "IASCOPE.return": "situations Taxi's Iowa return doesn't handle (ST.scope and Iowa's refusals): zero, or says so",
    "IASCOPE.retirement": "retirement income Iowa excludes before 55 on other grounds (Schedule 1 lines 4 and 7): zero, or says so (ia-pension-under-55-refused.json)",
    "IASCOPE.additions": "other Iowa additions (Schedule 1 lines 3, 10 and 11): zero, or says so",
    "IASCOPE.subtractions": "other Iowa subtractions (Schedule 1 lines 2B, 6, 8 and 16 to 19): zero, or says so",
    "IASCOPE.credits": "other Iowa credits (lines 10, 17, 23, 24's early childhood credit and 26): zero, or says so",
    "IASCOPE.healthInsurance": "health insurance premiums partly in the federal medical deduction (Schedule 1 line 15's ratio): zero, or says so",
    "IASCOPE.spouse": "a separate return or a married head of household whose spouse's net income could change Iowa's low-income rules: zero, or says so",
    "IASCOPE.spouseLoss": "a separate couple's alternate tax over $0 when one spouse's net income is below zero (41-145's share): zero, or says so",
    "IASCOPE.spouseHoh": "a separate return whose spouse files as a married head of household, where the couple's alternate tax would be used (41-145's share): zero, or says so (test/engine/iowa.test.ts)",
    "IASCOPE.districts": "spouses filing jointly who lived in different Iowa counties or school districts on December 31 (line 19's surtaxes): zero, or says so",
    "IASCOPE.foreign": "foreign tax paid, for Iowa's out-of-state tax credit (IA 130): zero, or says so",
    "IASCOPE.canadaTax": "Canada's tax on income from Canada, which Iowa may credit (IA 130): zero, or says so (test/engine/iowa.test.ts)",
    "IA.spouseBlind": "a spouse who is blind on a joint IA 1040 (Step 3b): no golden case has one (test/engine/iowa.test.ts)",
  },
} satisfies StateFixture;
