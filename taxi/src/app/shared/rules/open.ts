import type { Country } from "../people.ts";

// The years open for each country: offered on Returns (`GET /api/years`), started and reached by the year routes. A
// year's rules land over several builds, and each merge is a release, so compiling a year doesn't open it: it opens
// for a country once all its rules there are in (federal, and each state, province and territory Taxi prepares).
// Until then only the tests, `npm run rules:try`, the golden cases and a test stack (index.ts) compute it. Every open
// year is compiled. An open year can still lack its forms: until an agency puts out a year's forms, the year lists none
// of its own, and the year before's are its `formsNotOut`, with the forms new in it (Finish and the worksheet name them, and the PDF holds the
// forms that are out and the worksheet). Canada's 2026 is open with its federal, provincial and territorial rules and
// Quebec's (rules/ca/2026/, with what it doesn't change from 2025), before its T1, TP-1 and provincial forms are out.
// The United States' 2026 is open with its federal rules and its states' (rules/us/2026/, with California's and New
// York's folders states/ca/ and states/ny/ and the other states' own, and what they don't change from 2025), before
// the IRS's and the states' 2026 forms are out. It is a module of its own so that the tests of the switch
// (test-open-years) can stand in a compiled year that is still closed, as there is none once every compiled year opens.
export const OPEN: Record<Country, readonly number[]> = { ca: [2025, 2026], us: [2025, 2026] };
