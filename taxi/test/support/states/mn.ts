import type { StateFixture } from "../state-fixtures.ts";

// Minnesota's 2026 resident return, Form M1 and its schedules (rules/us/2026/states/mn/; Build SUG-6875, figures
// SUG-9743), its entries listed for the Department's own fill-in forms, not printed.
export default {
  code: "MN",
  name: "Minnesota",
  task: "SUG-6875 (figures SUG-9743)",
  years: [2026],
  // DOR's Software Providers page asks a provider of tax preparation software for Individual Income Tax to submit a
  // Letter of Intent to register it (SUG-6875; SUG-10763 §11.1). Its 2026 forms are out (SUG-6875): Form M1 and its
  // eighteen schedules, each listed, never printed (F10 on SUG-10860's #166).
  listed: {
    agency: "the Minnesota Department of Revenue",
    site: "revenue.state.mn.us",
    forms: ["MN1", "MNM", "MNSA", "MNW", "MNC", "MNMA", "MNMT", "MNLTI", "MNSLC", "MN529", "MNREF", "MNCD", "MNCWFC", "MNED", "MNRENT", "MNPSC", "MNR", "MNQPEN", "MNDQC"],
  },
  docs: {
    returnForm: "Minnesota's Form M1",
    listedPossessive: "Minnesota's",
    printedDownload: "the list of Minnesota's entries for a Minnesota return",
    canadaFromFederal: "Minnesota",
    canadaCreditProvince: "Minnesota",
  },
  alwaysZero: {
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
  },
} satisfies StateFixture;
