# Taxi

Taxi prepares Canadian and US personal income tax returns: yours, and your spouse's or common-law partner's if you
prepare them together. For Canada, that is the T1 with every province's and territory's forms, and Revenu Québec's TP-1
for a Quebec resident; for the United States, the federal return (Form 1040), with California's Form 540 for a
California resident and New York's Form IT-201 for a New York resident. It never files with the CRA, Revenu Québec, the
IRS or a state. When a return is done, you get each agency's own forms, filled in, to sign and mail, or, for a Canadian
return, numbers to copy into certified software; Revenu Québec's forms it never fills in, but lists what to copy onto
them by hand. A year is started for a country, and a profile can hold the same year
for both: a U.S. citizen living in Canada files both returns, and each can be filled from the other.

It is an Insulin app, and a personal one: everyone signed in to Insulin Apps uses it for themselves, with or without an
organization, and no organization's owners or admins can see or manage it. Each person's tax profile is theirs, by
their sign-in address, and they share it by address with their spouse or a tax professional. It brings its own
database.

**Status: early.** It is being built in parts. Today a year can be prepared from start to finish: the profile,
uploaded slips read by AI (or typed in), income, deductions, credits, the results, and the filled-in forms.

## What it does today

- **Tax years.** Start a year: 2025 or 2026, for Canada or the United States. For 2026, the T1, TP-1 and provincial
  forms aren't out yet, nor are all of the IRS's, California's and New York's, and of the 2026 forms Taxi prints only
  Virginia's, New Jersey's, New York's that are out (all but Form IT-201), Arizona's, Wisconsin's and Iowa's yet: a 2026
  return is worked out with the 2026 rules, Finish names those forms, and it downloads the worksheet alone, with
  Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out for a New York
  return, Arizona's Form 140 (with Arizona Schedule A) for an Arizona return, Wisconsin's for a Wisconsin return and
  Iowa's Form IA 1040 (with its Schedule 1) for an Iowa return, until they are. California's 2026 AGI limitation
  amounts aren't published yet: a California return they could change is refused until they are, and their source says
  so. You
  and your spouse or partner each have a return; the app shows one person at a time, with a switcher to the other (on a
  US joint return too: each spouse's steps show their own content, and the result is the joint return's). Each return
  has seven steps: personal info, upload documents, income, deductions, credits, confirm, finish. The steps run in a row above each page, with the return's estimate above them.
- **The profile.** Add yourself, your spouse or common-law partner, and your children and other dependants, with
  their birth dates, on the Profile page. Starting a year asks who is in it (only you, to begin with; change it later on
  the Tax years page or on Personal info): your spouse in it means both returns are
  prepared together. Each year then records your marital status on December 31, and each adult's province and whether
  they lived in Canada all year (for someone who moved, the days in Canada). The app says what is still missing.
- **The tax engine.** All tax rules are YAML files under `rules/`, one folder per year, each number with its source;
  a US state's rules for a year can have a folder of their own in it, `states/<code>/` (`rules/README.md`).
  The engine computes every return of the year from them, marks each number complete, estimated (a default stood in
  for an answer) or missing, and explains any number down to the slip boxes. The 2025 rules cover the T1 for
  employment, interest, dividends, trust income and capital gains (T4, T5, T3, T5008), RRSP, FHSA, RPP and union dues,
  the federal credits, transfers between spouses (Schedule 2), the Form 428 and 479 of every province and territory,
  and, for a resident of Quebec, the 5005-R and the TP-1 (`qc.yaml`, `qc-credits.yaml`). On a wide screen a column
  beside each step shows whose return it is, the refund or balance owing and every result line (selecting a line shows
  why); it collapses into a bar above the step, remembered in this browser. On a narrower screen that bar shows the result
  and Details opens the lines. On Finish the column keeps only the result.
- **Step 2, AI reading.** Upload a folder or files into a return; Claude reads each one into slips, receipts (RRSP, donation,
  medical) and last year's notice of assessment (a document with the other person's name goes to their return), using
  Insulin Apps' key for Taxi (the app secret `TAXI_ANTHROPIC_API_KEY`), up to 100 files a day per profile. A file with the same name as one in the
  return replaces it and its slips; the same content under another name, or the same slip, isn't saved twice. Every slip starts
  unconfirmed. A file can be deleted with the slips read from it, and one
  that couldn't be read can be read again.
- **Steps 3 to 7.** Income, Deductions and Credits, each a part of the return: what is on it (the slips found, each
  open to its boxes to change, with its own Save; amounts; groups such as self-employment or working from home, whose
  parts are asked in their card), what can be added, and what the slips already claim. The step's Save saves the slips
  changed there too. A slip, or an item with its slips, can be removed; its file stays on Upload. Save and continue
  stops at a choice not made, marks it and goes to it; each item the banner names goes to it. A case the app doesn't handle (property treated as sold
  when you leave Canada, a T4 with both CPP and QPP) is named, never ignored. Then Confirm (each slip entered box
  by box, then confirmed, or moved to the other return) and Finish (the refund or balance owing, the key lines with why,
  what to check before filing, hints, and the forms).
- **Hints.** Finish checks each return, like a tax program's "check and optimize": claiming both spouses' donations on
  one return, the family's medical expenses on the lower income, transferring tuition to a spouse, deducting RRSP
  contributions later, RRSP contributions over the limit, and interest without a T5. A saving is worked out on both
  returns with and without the change, never guessed (`rules/ca/2025/hints.yaml`); applying it saves answers, and it can
  be undone.
- **The CRA's forms.** A finished return (nothing left on Personal info, every slip there and confirmed, every line
  worked out; for a couple, the other's facts given and slips confirmed too) downloads as one PDF: the CRA's own T1
  and the Form 428 of the province or territory with the amounts written in, then a worksheet with the slips, the
  answers, the applied hints and how each line was worked out. The CRA's print PDFs come from canada.ca on first use
  and are kept in the database; they are never in the repository. Where each amount goes is measured from the PDFs by
  `npm run form-layout` (`rules/ca/2025/form-layout.yaml`); what goes there is in `rules/ca/2025/forms.yaml`. Revenu
  Québec's forms are never drawn on, in any year (`src/app/shared/engine/by-hand.ts`): for a resident of Quebec the PDF
  lists, after the CRA's forms, each entry of the TP-1 and its schedules with its page, line and column and what to
  write, in English or French, to copy by hand onto Revenu Québec's own forms; the compiler refuses a Revenu Québec form
  without the words its list needs (`byHand` in `forms.yaml`). A form the return needs that
  isn't printed (such as Revenu Québec's Schedule D) is named on Finish and the worksheet (`formsToAdd` in
  `forms.yaml`).
- **The IRS's forms.** A finished US return prints the same way on the IRS's Form 1040 and the schedules and forms it
  uses. The IRS publishes fill-in PDFs, so nothing is measured from the drawing: `npm run form-layout` reads each
  field's box and the label the IRS gives it (`scripts/form-irs.ts`), and finds a row by the line number the label
  starts with (`rules/us/2025/form-layout.yaml`). A form's table of dependants (`dependants` in `forms.yaml`) fills
  one column for each dependant (from the column `start` gives, after the return's own people, on New York's 2026 Form
  IT-272), and a table of slips (`slips`) one for each slip (New York's Form IT-2 has a record for each W-2; its `which`
  can be a list, any of which takes a slip, and a field can `write` the form's own words beside a slip's amount). California's forms (ftb.ca.gov) are placed the same way, from each field's tooltip ("Line 13.", "Line 2b.
  Column B."), and New York's (tax.ny.gov) from each field's name ("Line33"); both are in whole dollars with the cents
  printed (`wholeDollars`). Virginia's (tax.virginia.gov) are placed from their tooltips too ("1. Federal Adjusted
  Gross Income"). A field that isn't an amount (a box of one-character cells, a box for words) keeps its line
  number: an amount on a later page that would take it is refused until the script names the place meant
  (`IRS_PLACES`) or documents an exemption (`IRS_EXEMPT`), and a box of cells holds no more digits than it has cells.
- **Sharing.** Your profile is yours; on the Sharing page you share it by e-mail address as Admin (prepares and shares),
  Editor (prepares) or Viewer (sees everything, changes nothing), change a role or remove someone, and the person is
  told by e-mail. A profile shared with you opens from the switcher at the top of the navigation, and you can leave it.
- **Built-in Docs.** **Docs**, in everyone's navigation, explains the app and covers Canadian and US tax basics in plain
  words, with a glossary.

## Who it's for

Residents of every Canadian province and territory, for the 2025 and 2026 tax years, including people who moved to or from Canada
during the year, except in Quebec. A resident of Quebec gets both returns: the federal return (5005-R) and Revenu
Québec's TP-1, from the RL slips. The returns cover employment, pension, benefit, investment, self-employment (with
farming and fishing), rental and foreign income, the sale of real estate, the usual deductions (RRSP, FHSA, pension
splitting, child care, moving, home office, support) and the federal, provincial and territorial credits a family
claims. Not handled, and said so when it applies: property treated as sold when you leave Canada, business and
investment tax credits, a business with a permanent establishment outside the province or territory, or outside Canada
(Form T2203; asked of every return with self-employment), the logging tax credits (the federal one, BC428 line 81 and
Quebec's Schedule E line 17; asked of a resident of British Columbia or Quebec with self-employment or a property sale),
and a few Quebec cases (a Quebec return for the year of a move to or from Canada; a T-slip
without the RL slip issued with it, such as a T4 for work outside Quebec or a T2202 from a school outside Quebec;
on the TP-1, rental and foreign income, scholarships, RDSP income, taxable FHSA withdrawals and workers'
compensation).

United States, for the 2025 and 2026 tax years (`rules/us/2026/` extends 2025's): the federal Form 1040 of a U.S.
citizen or resident alien for the whole year, filing single, married
filing jointly (one return with both spouses on it), married filing separately, head of household or qualifying
surviving spouse; dependants with the child tax credit, the credit for other dependents and the additional child tax
credit (Part II-B too); the earned income credit; the credit for child and dependent care expenses and dependent
care benefits (Form 2441); wages (W-2), interest (1099-INT) and one business for each person (1099-NEC, Schedules C
and SE, Schedule 1, Form 8995), the standard deduction (with the 2025 deduction
for seniors), the Tax Table and Tax Computation Worksheet, the Additional Medicare Tax, the net investment income tax
and excess social security tax; the 2025 deductions for qualified tips, overtime pay and car loan interest
(Schedule 1-A); the education credits (Form 8863) and the student loan interest deduction; printed on the IRS's
forms; dividends and capital gains (1099-DIV, 1099-B, Schedule D and the capital gain rates), IRA, pension and
social security income (1099-R, SSA-1099), the IRA and HSA deductions, itemized deductions (Schedule A) and the
alternative minimum tax (Form 6251). AI reads Forms W-2, 1099, 1098 and SSA-1099, and Finish shows US hints (filing
jointly or separately, the estimated tax penalty). Each person's state on December 31 is asked; for a California
resident the return adds Form 540 (`rules/us/2025/california.yaml`, and for 2026 `rules/us/2026/states/ca/`): Schedule CA, the California Tax Table and rates,
exemption credits, Schedule P, the renter's credit, FTB 3506 and FTB 3514 (the CalEITC, Young Child and Foster Youth
tax credits), with its own refund or amount owed; for a New York resident it adds Form IT-201
(`rules/us/2025/new-york.yaml`, and for 2026 `rules/us/2026/states/ny/`): New York's additions and subtractions, the standard deduction or Form IT-196, the Tax
Table, rates and tax computation worksheets, the household credits, IT-213, IT-215, IT-216, IT-270 and IT-272, the
New York City tax and credits, the Yonkers surcharge and the MCTMT, printed with Form IT-2 for 2025, and for 2026 on
the nine 2026 forms New York has put out (Forms IT-196, IT-225, IT-213, IT-215, IT-216, IT-270, IT-272, IT-2 and
IT-1099-R, `states/ny/forms.yaml`), with Form IT-201 named as not out yet until it is. For 2026 it also prepares Virginia's Form 760 (`rules/us/2026/states/va/`, printed on Virginia's own
2026 Form 760, Schedule ADJ and Schedule A: whole dollars one digit to a box, a loss with its LOSS box filled, filled
ovals), Ohio's Form IT 1040 (`states/oh/`), Pennsylvania's PA-40 (`states/pa/`), Georgia's Form 500 (`states/ga/`),
Illinois's Form IL-1040 (`states/il/`), New Jersey's NJ-1040, printed on the Division of Taxation's own forms
(`states/nj/`), Arizona's Form 140, printed on the Arizona Department of Revenue's own 2026 Form 140 and Arizona
Schedule A (`states/az/`: whole dollars, the counts of boxes 8 to 10b as numbers), Colorado's Form DR 0104
(`states/co/`), Wisconsin's Form 1, printed on the Wisconsin Department of Revenue's own forms with Schedules I,
AD, SB, WD and WI-2441 (`states/wi/`), South Carolina's Form SC1040 (`states/sc/`) and Iowa's Form IA 1040 with its
Schedule 1 and the school district and EMS surtaxes, printed on the Iowa Department of Revenue's own 2026 IA 1040
(`states/ia/`: the county and school district numbers from the person's answer), for a full-year resident, and North
Carolina's Form D-400 (`states/nc/`) and Massachusetts's Form 1 (`states/ma/`), their entries listed for each agency's
own fill-in forms, not printed.
Another state's return isn't prepared. A U.S. citizen living in Canada (the state "Outside the United States", `rules/us/2025/foreign.yaml`) enters
Canadian wages, interest and dividends in US dollars, and gets the foreign tax credit for the Canadian tax on Form 1116
(`ftc.yaml`: general and passive categories, the high-tax kickout, printed) or the foreign earned income exclusion on
Form 2555 (`feie.yaml`, with the Foreign Earned Income Tax Worksheet and info hints comparing the two); a spouse who is a
nonresident alien allows head of household. Someone without a social security number valid for employment says which
number the IRS knows them by (never the number): Finish names Form W-7 for an ITIN applied for or renewed, with the
ITIN Operation's address. A W-2 from another state names its nonresident return, or what an agreement between the two
states means (`rules/us/2025/other-states.yaml`). With both countries' 2025 in the profile, Income offers each return's
foreign income from the other (`src/app/shared/crossBorder.ts`). Allocated tips, a household employee, Form 8949 adjustments, other income, community property (Form 8958), a
return for someone who has died, Marketplace coverage with advance payments (Form 8962), digital assets sold or received
from staking or mining, a part-year California or New York resident, and abroad: Canadian pensions, RRSP, RRIF, CPP
and OAS, Canadian funds (PFICs), self-employment, a third country's income, itemized deductions with Form 1116 and a
part-year Form 2555 say so when they apply.

## Good to know

- **No SIN, address or bank details in Taxi's fields.** You write them on the paper return when you sign it. An
  uploaded file is kept as it was uploaded, so a slip's printed SIN and address are in it until the file is deleted or a new version of it is read.
- **Hourly usage counts.** On insulinapps.com, the platform calls Taxi every five minutes, and once an hour it
  sends the app's totals, everyone's together (profiles, people, tax years, returns, files, bytes stored, shares) and
  the database's size. Nothing per person; never names, addresses, birth dates, amounts or documents.
- **General information, not advice.** The Docs explain tax terms in general; they are not tax advice.

## Run it

```bash
npm ci
npm run dev        # http://localhost:3000, as a stand-in owner
npm test
npm run typecheck
npm run rules      # check the YAML, write the compiled JSON (not in git: dev, test, typecheck and build run it first)
npm run golden     # after adding or changing a golden case: write it in the golden form
npm run rules:try -- test/golden/ca-2025/single-employee-on.json
TAXI_TEST_OPEN_YEARS=us:2027 npm run dev   # also offer a year that is compiled but not open yet (local and test stacks only)
```

A year's rules are compiled before the year opens for people, so its builds can be tested end to end first: on a local
or test stack, `TAXI_TEST_OPEN_YEARS=us:2027` opens the United States' 2027 once it is compiled (`/e2e-test` sets it on
its stack for a change in a year not yet open; every compiled year is open today). Production ignores it; `AGENTS.md`
says how.

`AGENTS.md` has the layout, the access rules and what to run before finishing a change.
