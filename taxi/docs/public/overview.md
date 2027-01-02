---
title: Taxi overview
description: What Taxi does, who it is for, what it doesn't do yet, and how it runs on Insulin Apps.
order: 1
---

Taxi prepares Canadian personal income tax returns, and United States federal returns with the California or New York
return. This
page explains what it does today, who it is for, and what it leaves out. Read it first if you are deciding whether Taxi suits you, or if you are an AI agent that
needs the big picture before calling its API.

## What Taxi does

Taxi prepares the T1 return of the profile's owner and, if they choose, of their spouse or common-law partner. It
never files with the CRA. When a return is done, you get the CRA's own forms, filled in, to sign and mail.
You can also copy the numbers into certified tax software.

You and your spouse or partner each have a return. You work on one return at a time, and switch to the other from the
return's name above its steps. Both returns are worked out together, so each can use the other's numbers. On a US
return filed jointly, there is one return: each of you still has your own steps, showing your own income and answers,
and the result is the joint return's.

Each return has seven steps:

1. **Personal info.** The facts no document shows.
2. **Upload documents.** Slips and receipts, read by AI. A slip with the other person's name goes to their return.
3. **Income.** Employment, investments and the rest: the slips found, open box by box to check, change or remove, and
   what else to add.
4. **Deductions.** RRSP and FHSA contributions, working from home, child care and moving expenses, and what your
   slips already deduct.
5. **Credits.** Tuition, medical expenses, donations, the net income of the dependant you claim the amount for an
   eligible dependant for (Personal info asks whether you claim it, at any time in the year), whether a resident of
   Nunavut over $60,000 was a single parent at any time in the year (for Nunavut's
   supplement on Form NU479), and what your slips already claim.
6. **Confirm.** Every number AI read, to check against the papers. Save and continue on Income, Deductions and Credits
   confirms the forms that step showed, so Confirm lists first what is still to check.
7. **Finish.** The refund or balance owing, what to check before filing, and hints: ways to pay less, such as claiming
   both spouses' donations on one return, each with what it saves. Apply one to change your answers; you can undo it.
   When the return is finished, download its forms: the CRA's T1 and provincial form with your amounts filled in, and
   a worksheet that shows how each amount was worked out. For a resident of Quebec, Taxi doesn't fill in Revenu
   Québec's forms: the download lists what to write on each line of the TP-1 and its schedules, to copy by hand onto
   Revenu Québec's own forms, or you file the TP-1 with software Revenu Québec has authorized. Taxi does the same for
   North Carolina's, Massachusetts's, Minnesota's, Delaware's, the District of Columbia's, Montana's, Rhode Island's, Kentucky's, Missouri's, Utah's, Mississippi's, Vermont's and Arkansas's 2026 returns: once the agency's forms are out (Minnesota's and Missouri's are), a list of each entry, to type into the agency's own fill-in forms, until each agency says whether its
   rules for tax software let Taxi fill in its forms. You then print, sign and mail the agency's forms, not the list.

A step that isn't done says at its top what is left. In Income, Deductions and Credits, add what you have; what you
don't add counts as none. Some items are groups: add self-employment, for example, and its card asks the kind of
income, what you earned and your expenses. An amount left empty in a card you added isn't taken as 0: it stays
unanswered, so when the return needs it, **Save and continue** saves the rest, stays on the step and goes to it, and
Finish waits for it (enter 0 if you have none, unless its help says otherwise: for the most capital cost allowance to
claim, 0 claims the most allowed). An amount the return asks for as a figure is on its step, with nothing to add, until
you enter it, 0 included.

> [!NOTE]
> The forms are filled in with what Taxi knows: in Step 1 of the T1 your name, date of birth, marital status and
> province, and your spouse's first name and net income; then every amount Taxi works out, on the T1, the schedules
> and forms your return uses (such as Schedule 9 for donations), and the provincial forms. Add your social insurance
> number (or the tax number the CRA gave you instead, or nothing if you have neither), address and the other Step 1 answers by hand,
> then sign and mail it, or copy the amounts into NETFILE-certified software.

**Tax years.** Taxi prepares 2025 and 2026 returns, for Canada and the United States. For 2026, that is the T1 with
every province's and territory's forms, and Revenu Québec's TP-1 for a Quebec resident; and the federal return (Form
1040), with California's Form 540, New York's Form IT-201, Virginia's Form 760, Ohio's Form IT 1040, Oklahoma's Form 511, Pennsylvania's PA-40, Georgia's Form 500, North Carolina's Form D-400, Massachusetts's Form 1, Minnesota's Form M1, Delaware's Form PIT-RES, Illinois's Form IL-1040, New Jersey's NJ-1040, Arizona's Form 140, Colorado's Form DR 0104, Wisconsin's Form 1, Louisiana's Form IT-540, South Carolina's Form SC1040, the District of Columbia's Form D-40, Montana's Form 2, Nebraska's Form 1040N, Oregon's Form OR-40, Rhode Island's Form RI-1040, Hawaii's Form N-11, Kansas's Form K-40, Kentucky's Form 740, Missouri's Form MO-1040, New Mexico's Form PIT-1, West Virginia's Form IT-140, Indiana's Form IT-40, Utah's Form TC-40, Alabama's Form 40, Connecticut's Form CT-1040, Iowa's Form IA 1040, Mississippi's Form 80-105, North Dakota's Form ND-1, Maryland's Form 502, Vermont's Form IN-111 and Arkansas's Form AR1000F for their residents, worked out with the 2026 rules. A
new tax year opens one country at a time, once all of its rules for that country are in. Each year prints only on its
own year's forms: while some of them aren't out yet, Finish names them by agency, and the download holds the forms
that are out and the worksheet. The 2026 Canadian forms (the T1, the TP-1 and the provincial and territorial forms)
aren't out yet, nor are California's 2026 forms, all of New York's, and the IRS's Schedule A, Form 8995 and Schedule
3-A, and of the states' 2026 forms Taxi prints only Virginia's, New Jersey's, New York's that are out (all but Forms IT-201 and IT-203), Arizona's, Indiana's, Kansas's, Wisconsin's, Iowa's, Oklahoma's and Nebraska's yet. A 2026 US return prints on the IRS's
2026 forms that are out (Form 1040 and Schedules 1, 1-A, 2, 3, C, D, SE, EIC and 8812, and Forms 1116, 2441, 6251, 2555,
8863, 8889, 8959 and 8960), with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out for a New York return, Arizona's Form 140 for an Arizona return, Indiana's for an Indiana return, Kansas's Form K-40 for a Kansas return, Wisconsin's for a Wisconsin return, Iowa's Form IA 1040 for an Iowa return, the list of Minnesota's entries for a Minnesota return, Oklahoma's for an Oklahoma return, the list of Connecticut's entries for a Connecticut return, the list of Missouri's entries for a Missouri return and Nebraska's Form 1040N for a Nebraska return: Finish names the others the return needs as not out yet, and
the download holds the forms that are out and the worksheet, until they are. A 2026 Canadian return is worked out, but
Finish names its forms as not out yet and the download is the worksheet alone until they are; once Revenu Québec's 2026
forms are out, the download lists what to copy onto them by hand, as for 2025. California's 2026 AGI limitation amounts aren't published yet either, so a California return they could change
(a federal AGI over 2025's amounts, $252,203 filing single) isn't worked out until they are. A 2026 California return
also asks with a yes or no about the Schedule CA (540) items Taxi doesn't work out (California-only itemized
deductions, moving expenses and alimony, U.S. obligations, wage, business and treaty items California taxes differently, a
different basis or carryover), each only where it can change the return, and a yes isn't worked out. Don't file until every form
is out. See
[2026 Canadian returns](/docs/taxi/tax-basics#2026-canadian-returns) for Quebec's changes for 2026, and
[2026 US returns](/docs/taxi/tax-basics#2026-us-returns) for the federal ones.

## Who it is for

Residents of every Canadian province and territory, including people who moved to or from Canada during the year,
except in Quebec. For a resident of Quebec, Taxi prepares both returns: the federal return and Revenu Québec's TP-1;
a Quebec return for the year of a move to or from Canada isn't handled yet, nor one with Quebec's measures for forest
producers: income averaging for forest producers (form TP-726.30-V) and the property tax refund for forest producers.
Deductions asks every resident of Quebec whether one of them applies, with no answer assumed, so the Quebec return
isn't worked out until it is answered; a yes is refused, saying so.

The returns cover:

- Income: employment, pensions (OAS, CPP or QPP, workplace pensions, annuities, RRIFs and RRSP withdrawals), EI and
  parental benefits, investments, self-employment (including farming and fishing), rental income with capital cost
  allowance, income earned abroad, support payments, scholarships and the sale of real estate. Capital cost allowance
  is worked out for one class, and a building (class 1) at 4% only: once class 1 is chosen, Income asks whether the
  building is in a separate class you chose for it, whether it is a building for manufacturing or processing bought or
  built in the year, and for a rental whether it is a new purpose-built rental building, and a yes is refused, saying
  so (as general information: those buildings can get more than 4%).
- Deductions: RRSP and FHSA contributions, pension income splitting, child care, moving and home-office expenses,
  support payments, carrying charges, disability supports and losses of other years.
- Credits: tuition, donations, medical expenses, the disability and caregiver amounts, the home buyers' and home
  accessibility amounts, adoption, student loan interest, the Canada workers benefit, and the credits of each
  province and territory.

Tuition comes from the T2202 of each school in Canada; fees paid to a school outside Canada (TL11A, TL11C or TL11D)
aren't taken. A student who transfers tuition to their spouse or common-law partner designates two amounts on the back
of the T2202: (1) the federal amount and (2) the provincial or territorial amount, which can differ because each
province's or territory's Schedule (S11) works out its own maximum. In Nunavut, the Northwest Territories, Yukon, New
Brunswick, Newfoundland and Labrador, Nova Scotia, Prince Edward Island, British Columbia and Manitoba, Credits asks for
line (2) wherever the schedule has an amount to transfer: the most the schedule allows, the federal amount (line 24 of
the federal Schedule 11, at most what its line 23 allows) up to that, or none, each shown with its amount (another
amount is refused). Until it is answered, the return takes the federal amount as an estimate and isn't printed. In
Manitoba it is asked only with a federal amount transferred, as Manitoba's Income Tax Act moves a Manitoba amount only
to the person the federal amount goes to (section 4.6(14.1)). In British Columbia, an amount for a spouse who gets no
federal amount on Schedule 2 is refused: British Columbia's Act allows the transfer to a spouse entitled to the federal
one (section 4.65), and whether that needs a federal amount isn't settled. For a spouse who lived in another province
or territory on December 31, where the T2202 says special rules may apply, only none is taken: an amount is refused. A
parent or grandparent enters both amounts a student designated to them; the provincial or territorial one (line 58600
of Form 428) is asked even when the federal one is $0, except in Manitoba, where line 58600 needs a federal amount from
the same student (Manitoba's Income Tax Act, section 4.6(15)): there it is asked only with a federal amount, and the
parent or grandparent enters only the Manitoba amounts of the students who also transferred a federal amount, as Taxi
takes one total and can't check each student. With a provincial or territorial amount, Credits also asks whether the
student (each student, if the amount is for more than one) resided in the person's province or territory on December
31: where they normally live, so a student away at school usually still resides there. A No is refused, as special
rules may apply; until it is answered, the return takes Yes as an estimate and isn't printed. Yukon's
Schedule YT(S11) starts from the fees before the Canada training credit, as the form does.

Nunavut's supplement for single parents (Form NU479, lines 9 to 13) goes to whoever was a single parent at any time in
the year, as Nunavut's Income Tax Act says, not only to someone with no spouse on December 31 and a child under 18.
Credits asks a resident of Nunavut whose adjusted net income is over $60,000, the only case where it can change the return;
until it is answered, the return takes no as an estimate and isn't printed (see
[Canadian tax basics](/docs/taxi/tax-basics#nunavuts-supplement-for-single-parents)).

Taxi doesn't prepare a return for someone who has died, whether a final return or a return for the year before the
death, and doesn't work out crypto-assets sold, traded, spent or given away. It doesn't handle a few rare cases either,
such as property that is treated as sold when you leave Canada, and business and investment tax credits. Nor does it
handle a business with a permanent establishment (a fixed place of business, such as an office, a shop or a woodlot)
outside the province or territory where you lived at the end of the year, or outside Canada: its income may have to be
allocated on Form T2203, which replaces Form 428, and Quebec's tax worked out on form TP-22-V or TP-25-V. Income asks
every return with self-employment, with no answer assumed, so the return isn't worked out until it is answered; a yes
is refused, saying so. Nor does it work out the logging tax credits of someone who owes British Columbia's or Quebec's
logging tax, or has an earlier year's Quebec logging tax still to deduct: the federal logging tax credit, British
Columbia's logging tax credit (line 81 of Form BC428) and Quebec's deduction for logging tax (line 17 of Schedule E,
carried to line 432 of the TP-1). Income asks a resident of British
Columbia or Quebec whose return has self-employment or a sale of real estate, with no answer assumed; a yes is refused,
saying so. The app says so when a case it doesn't handle applies, and doesn't print that return. For a resident of Quebec who owned, received
or used crypto-assets, Finish names Revenu Québec's Cryptoasset Return (form TP-21.4.39-V) to fill in yourself.

Someone without a social insurance number can file too. Personal info asks whether you have a SIN, another number from
the CRA instead, or neither, never the number. With neither, Finish and the worksheet name what the CRA asks to send
with a paper return: a cover letter and a certified copy of a proof of identity (see
[Canadian tax basics](/docs/taxi/tax-basics#filing-without-a-sin)).

**A 2025 Canadian return with tuition, Nunavut's supplement for single parents or the amount for an eligible dependant,
printed earlier.** Taxi used to work these out differently from what this page says:

- **Tuition from a child or grandchild (line 58600 of Form 428):** outside Manitoba, Taxi gave the provincial or
  territorial amount only with a federal amount from the student, though a student can designate it alone, so a
  parent's or grandparent's tax could be too high. For a time after that changed, it gave Manitoba's line 58600 with no
  federal amount too, which Manitoba's Income Tax Act doesn't allow, so Manitoba tax could be too low. It also took the
  amount wherever the student resided on December 31: it now asks, and refuses the amount of a student who resided in a
  province or territory other than yours (where they normally live: a student away at school usually still resides in
  yours).
- **Tuition transferred to a spouse or common-law partner (line 59200 of the provincial or territorial Schedule
  (S11)):** in Nunavut, the Northwest Territories, Yukon, New Brunswick, Newfoundland and Labrador, Nova Scotia and
  Prince Edward Island, Taxi transferred the student's federal amount where the schedule asks for the provincial or
  territorial one, so the spouse's provincial or territorial tax could be too high or too low. That federal amount could
  also be more than the student can transfer federally (line 24 of the federal Schedule 11, at most its line 23), so the
  spouse's provincial or territorial tax could be too low. In British Columbia and Manitoba, it transferred all the
  schedule allows whenever tuition was transferred federally, not the amount the student designated, so the spouse's
  provincial tax could be too low; in British Columbia, it transferred nothing without a federal tuition amount, so the
  spouse's provincial tax could be too high. For a spouse who lived in a province or territory other than the student's
  on December 31, it could transfer an amount: only none is taken now.
- **Yukon tuition with the Canada training credit (line 45350):** Schedule YT(S11) started from the fees after the
  credit, not before it, so Yukon tax could be too high.
- **Nunavut's supplement for single parents (Form NU479, lines 9 to 13):** Taxi tested it on December 31 (no spouse
  and a child under 18), not at any time in the year, so a resident of Nunavut whose adjusted net income was over
  $60,000 could get too little or too much: too little after marrying later in the year or separating fewer than 90
  days before its end, or with a child who turned 18 or an infirm adult child; too much while caring for the child less
  than half the time, or with a child not wholly dependent on them.
- **The amount for an eligible dependant (federal line 30400, and each province's and territory's line 58160):** Taxi
  tested it on December 31 (no spouse and a child under 18), not at any time in the year, so tax could be too high or
  too low. It can now be claimed in the year a child turns 18, in the year of a marriage or a separation, and for a
  parent or grandparent, or an infirm adult child, grandchild, brother or sister, who lived with you; it can't be for a
  dependant you have to pay support for, a child who lived with their other parent, or a dependant someone else claims.

If you printed a 2025 Canadian return before this changed and one of these applies to you, answer the new questions
and print it again; where the return is now refused, Taxi says so and doesn't print it. A return already filed is
corrected with the CRA: Change my return in your CRA account, ReFILE in certified tax software if you filed it with
certified tax software, or Form T1-ADJ by mail. Taxi doesn't prepare these.

## United States

When you start a year, you choose Canada or the United States, and you can start the same year for the other too: a
U.S. citizen living in Canada files both. A US year prepares the federal Form 1040 of a U.S. citizen or resident alien
for the whole year, and Personal info asks each person's state on December 31, or Outside the United States. For a California resident, Taxi also prepares the California return (Form 540), and for a New York
resident the New York return (Form IT-201; for 2026, printed on New York's 2026 forms that are out, all but Form IT-201
itself). For 2026, it also prepares Virginia's return (Form 760, printed on Virginia's own 2026 forms), Ohio's (Form IT 1040), Oklahoma's (Form 511, printed on the Oklahoma Tax Commission's own 2026 forms), Pennsylvania's (PA-40), New Jersey's (Form NJ-1040, and Form NJ-1040NR for a nonresident or the rest of a mover's year, printed on the Division of Taxation's own 2026 forms), Arizona's (Form 140, printed on the Arizona Department of Revenue's own 2026 forms), Wisconsin's (Form 1, printed on the Wisconsin Department of Revenue's own 2026 forms), Nebraska's (Form 1040N, printed on the Nebraska Department of Revenue's own 2026 forms), Kansas's (Form K-40, printed on the Kansas Department of Revenue's own 2026 forms), Indiana's (Form IT-40, printed on the Indiana Department of Revenue's own 2026 forms) and Iowa's (Form IA 1040, printed on the Iowa Department of Revenue's own 2026 forms) for
their full-year residents, and a state's part-year resident or nonresident return where its section says so.
For another state, Taxi prepares the federal return only, and says to file the state return with other software. A state with no income tax
return (such as Texas or Florida) needs none.

For 2026, Taxi prepares Pennsylvania's return (the PA-40) for a full-year Pennsylvania resident, with the federal return, with tax forgiveness, the care credit and Pennsylvania's deductions, and names the local earned income tax return and Philadelphia's taxes, which it doesn't prepare. For 2026, Taxi also prepares Colorado's return (Form DR 0104) for a full-year Colorado resident, from federal taxable income, with Colorado's refundable child tax, child care and earned income credits, and names the cities' occupational privilege taxes, which it doesn't prepare. For 2026, Taxi also prepares Louisiana's return (Form IT-540, with Schedule E and Schedule J when you need them) for a full-year Louisiana resident: Louisiana starts from your federal adjusted gross income, exempts your social security, federal and Louisiana public pensions and, from 65, up to $12,324 of other retirement income, takes off its standard deduction ($12,838, or $25,676 for a couple or a head of household) and taxes the rest at 3%, and you owe no Louisiana income tax if you don't have to file a federal return. Taxi works out Louisiana's earned income and child care credits; it doesn't prepare a part-year or nonresident return (IT-540B), the credit for taxes paid to another state, Louisiana's other exemptions and credits (START and ABLE accounts, school expenses, the school readiness credit and the like), or a separate return of a married couple, which Louisiana's community property rules divide. Its 2026 forms come out from January 2027. For 2026, Taxi also prepares South Carolina's return (Form SC1040, with Schedule ADJ and, for the earned income tax credit, Form SC1040TC) for a full-year South Carolina resident: from federal adjusted gross income, at 1.99% up to $30,000 and 5.21% (less $966) from there, after its own deduction (the SCIAD, which shrinks as income rises) and $5,040 for each dependant, with its retirement, military retirement, age 65 and capital gain deductions and its care, two wage earner and earned income credits. For 2026, Taxi also prepares Oregon's return (Form OR-40, with Schedules OR-ASC and OR-A when they apply) for a full-year Oregon resident: from federal adjusted gross income, less the federal income tax (up to $8,750), taxable social security and its other subtractions, after the larger of its itemized deductions and its standard deduction, at 4.75% to 9.9%, with its $263 exemption credit and its refundable earned income credit and Oregon Kids Credit. It names Oregon's local taxes, which it doesn't prepare. For 2026, Taxi also prepares Hawaii's return (Form N-11, with Schedule X, Form N-311, Form N-356 and Schedule CR when you need them) for a full-year Hawaii resident: from federal adjusted gross income, with Hawaii's standard deduction or its own itemized deductions, its $1,144 exemptions and its tips deduction, at 1.4% to 11% (7.25% on long-term capital gains), and with its refundable food/excise tax, renters', child care, car seat and earned income tax credits. For 2026, Taxi also prepares New Mexico's return (Form PIT-1, with Schedules PIT-ADJ and PIT-RC) for a full-year New Mexico resident: from federal adjusted gross income and the federal standard or itemized deduction, less $4,000 for each dependant after the first, its low- and middle-income exemption and its exemptions for being 65 or older or blind, taxable social security, military retirement pay and capital gains, at 1.5% to 5.9%, with its working families tax credit, child income tax credit, low income comprehensive tax rebate and medical care credit for persons 65 or older. For 2026, Taxi also prepares Alabama's return (Form 40, with Schedules W-2, A, B, D, RS and DS where they apply) for a full-year Alabama resident: Alabama's own income, without social security, exempt pensions, or U.S. and Alabama bond interest; the larger of Alabama's itemized deductions (the FICA tax withheld from your pay included) and its standard deduction; the deduction for your federal income tax, the personal and dependent exemptions and the $6,000 retirement exclusion at 65; and the tax from Alabama's 2%, 4% and 5% rates. For 2026, Taxi also prepares North Dakota's return (Form ND-1) for a full-year North Dakota resident: from federal taxable income, less U.S. bond interest, 40% of long-term capital gains and qualified dividends, taxable social security, military pay and retirement, a retired peace officer's pension and College SAVE contributions, at 0%, 1.95% and 2.5%, with the marriage penalty credit for a joint return. For 2026, Taxi also prepares Maryland's return (Form 502, with Forms 502B, 502SU, 502CR, 502CG and 502R where it needs them) for a full-year Maryland resident: from federal adjusted gross income, with Maryland's additions and subtractions, the standard deduction or itemized deductions and the exemptions, at 2% to 6.5%, with the 2% tax on net capital gain over $350,000 of federal adjusted gross income, and the county or Baltimore City tax at the rate of where you lived on December 31, with its earned income, poverty level, senior, child and dependent care, and child tax credits. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For a full-year Oklahoma resident, Taxi prepares Form 511 with its schedules (511-A to 511-D, 511-F and 511-G), Form
511-EIC and Form 538-S, with the federal return, and prints them on the Oklahoma Tax Commission's own 2026 forms.
Oklahoma starts from your federal adjusted gross income, adds back interest on other states' bonds, takes off your
social security, military retirement and federal civil service (CSRS) retirement paid instead of social security, up
to $10,000 a person of other retirement income, your active-duty pay and Oklahoma 529 contributions, then its own
standard deduction ($6,350, or $12,700 for a couple, $9,350 for a head of household) or itemized deductions (capped at
$17,000 besides medical bills and gifts), and $1,000 for each exemption, and taxes the rest at 0% to 4.5%; Taxi works
out the child care/child tax credit, the earned income credit (on the 2020 federal rules) and the sales tax relief
credit. A joint federal return gets a joint Form 511, and spouses filing separately get a Form 511 each. It doesn't
prepare a part-year or nonresident return (Form 511-NR), the credit for tax paid to another state (Form 511-TX), income
from property or a business in another state, Oklahoma's other subtractions, additions, adjustments and credits (Form
511-CR, the property tax credit of Form 538-H and the like), or yet a credit Oklahoma prorates because your Oklahoma
AGI is less than your federal AGI or your federal AGI is $0 or less, or a special exemption for 65 or older that a
conversion to a Roth IRA could decide, or a qualifying surviving spouse's, or a married head of household's exemption
for their spouse, or the sales tax relief credit of a married filer not filing jointly whose spouse 65 or older could
raise its limit, or of someone whose dependent or claimed spouse lived outside Oklahoma for part of the year. See
[Tax basics](/docs/taxi/tax-basics#oklahomas-form-511-2026).

For 2026, Taxi prepares Georgia's return (Form 500, with Schedule 1 and the IND-CR credit forms it needs) for a
full-year Georgia resident. It works out the 4.99% tax on your federal adjusted gross income after Georgia's
adjustments: the retirement income exclusion from age 62 (or when disabled), the military retirement exclusion, social
security, U.S. bond interest, Path2College contributions, and up to $1,750 each of overtime and tips. It then takes the
standard deduction or your itemized deductions and $5,000 for each dependent, and applies the low income, eligible
itemizer, child and dependent care, and qualifying child credits. It doesn't prepare a part-year or nonresident return
(Schedule 3), the credit for tax paid to another state, credits that must be filed electronically (Schedule 2), other
IND-CR credits, or the underpayment penalty (Form 500 UET), which the Department of Revenue may bill. See
[Tax basics](/docs/taxi/tax-basics#georgias-form-500-2026).

For a full-year Arizona resident, Taxi prepares Arizona Form 140, with Arizona's Schedule A when it changes your itemized
deductions. It works out the
2.5% tax on your federal adjusted gross income after Arizona's additions, subtractions and exemptions, and the dependent tax
credit, the family income tax credit and the credit for increased excise taxes. It prints them on the Arizona Department of Revenue's own forms. Its subtraction for
child and dependent care (page 6, line X) is all the care you paid for the people the federal credit counts, less what
your employer's dependent care benefits paid and less the federal credit, with no $3,000 or $6,000 limit and no earned
income limit: that is Taxi's reading of the new Arizona law, as the Department of Revenue hasn't published a worksheet
for the line. It doesn't prepare a part-year or nonresident return (Form 140PY or 140NR), separate returns for a married
couple (Arizona is a community property state), or the credits for taxes paid to another state (Form 309), for
donations and school fees (Form 301) or for property tax (Form 140PTC). See
[Tax basics](/docs/taxi/tax-basics#arizonas-form-140-2026).

For 2026, Taxi prepares North Carolina's return (Form D-400, with Schedule S and, when you itemize, Schedule A) for a
full-year North Carolina resident, from the federal adjusted gross income, with North Carolina's deductions, the child
deduction and its flat 3.99% tax. It doesn't fill in the North Carolina Department of Revenue's forms, as the
Department's rules require its approval before tax software uses them (17 NCAC 01C .0601, and its page for software
developers). Until the North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in
its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ncdor.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then
Finish names them as not out yet, in their web-fill versions, by the North Carolina Department of Revenue. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Massachusetts's return (Form 1) for a full-year Massachusetts resident, with the federal return,
with its own income parts, deductions, exemptions and credits, the senior circuit breaker and Schedule HC, but doesn't
fill in the Massachusetts Department of Revenue's forms. Until the Massachusetts Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from mass.gov, then print, sign and mail those forms, not Taxi's list. Until the Department's final 2026 forms are out, Finish
names Form 1 as not out yet.

For 2026, Taxi prepares Minnesota's Form M1 for a full-year Minnesota resident, with the schedules that apply: Schedule
M1M's additions and subtractions (other states' bond interest, social security, U.S. bond interest, the K-12 education
and 529 subtractions, the age 65 subtraction, military pay and pensions, public pensions), Minnesota's standard
deduction or Schedule M1SA, the dependent exemptions, the alternative minimum tax, and the marriage, long-term care,
past military service, 529 and student loan credits. It also works out the refundable credits: child and dependent
care, the child tax credit and working family credit, K-12 education, the renter's credit from your Certificate of Rent
Paid, and the credit for parents of stillborn children. It doesn't prepare Schedule M1NR (part-year residents and
nonresidents), the credit for tax paid to another state or a Canadian province (Schedule M1CR or M1RCR), business
additions and credits, or the reconciliation of advance child tax credit payments; homeowners claim their property tax
refund on Form M1PR, which Taxi doesn't prepare. It doesn't fill in the Minnesota Department of Revenue's forms, as the
Department asks software for its individual income tax to be registered with it. Until the Minnesota Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from revenue.state.mn.us, then print, sign and mail those forms, not Taxi's list. Minnesota's 2026 forms are out,
so the download lists their entries, after the IRS's 2026 forms the return uses; Finish names those of the IRS's that
aren't out yet (Schedule A, Form 8995 and Schedule 3-A) when the return needs one. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Missouri's Form MO-1040 for a full-year Missouri resident, with Form MO-A, Form 5695, the
property tax credit (Forms MO-PTS and MO-CRP) and the Working Family Tax Credit (Form MO-WFTC) where they apply. On a
married couple's combined return it divides your income between you and taxes each share on its own, as Missouri does.
It doesn't prepare a part-year or nonresident return (Form MO-NRI), the credit for tax paid to another state (Form
MO-CR), the credits on Form MO-TC, or Kansas City's and St. Louis's earnings tax returns. Until the Missouri Department of
Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them
into the Department's own fill-in forms from dor.mo.gov, then print, sign and mail those forms, not Taxi's list. Its
2026 forms are out, so the download lists their entries, after the IRS's 2026 forms the return uses; Finish names those
of the IRS's that aren't out yet (Schedule A, Form 8995 and Schedule 3-A) when the return needs one. See [Tax
basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Delaware's return (Form PIT-RES, with Schedule PIT-RSA when you itemize and Schedule PIT-RSS) for
a full-year Delaware resident, with the federal return. Delaware starts from your federal adjusted gross income, adds
other states' bond interest, takes off your taxable social security, U.S. bond interest, a pension exclusion (up to
$2,000, or $12,500 of a U.S. military pension, under 60), DE529 and ABLE contributions, then its $3,250 standard
deduction ($6,500 for a couple filing jointly, $2,500 more at 65 or blind) or your Delaware itemized deductions, and
taxes the rest at 2.2% to 6.6%. A couple filing jointly federally gets whichever of a joint return and a combined
separate one (on the standard deduction) leaves them better off, with half of the income from accounts they hold
jointly counted as each spouse's, and where Delaware's rules leave it to the couple how to divide an amount between
their two columns, Taxi divides it by its own rules and says so (where it can't divide an amount of the federal return
between them, or where capital losses meet a jointly held account, it prepares the joint return without comparing, or,
rarely, doesn't prepare the Delaware return yet). Taxi works
out the $110 personal credits, the child care credit (half the federal one), the volunteer firefighter credit and the
earned income tax credit (4.5% refundable or 20%), but not a part-year or nonresident return, the credit for tax paid to
another state, the credits of Form PIT-CRS, or the City of Wilmington's earned income tax, which is a separate return to
the City. A 2026 law asks 3 years of Delaware domicile for the pension exclusion at 60 or older: Taxi asks it, and
doesn't prepare the Delaware return yet of someone 60 or older with a pension or retirement income who hasn't lived in
Delaware that long, until the Division says how it counts the 3 years on 2026 returns. It doesn't fill in the
Delaware Division of Revenue's forms, as the Division's rules ask each form of a Delaware return in tax software to get
its approval. Until the Delaware Division of Revenue says whether its rules for tax software let Taxi fill in its forms,
Taxi lists each entry instead: type them into the Division's own fill-in forms from revenue.delaware.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then
Finish names them as not out yet, in their fill-in versions, by the Delaware Division of Revenue. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Illinois's return (Form IL-1040, with Schedules M, IL-E/EITC, ICR and IL-WIT) for a full-year
Illinois resident, with the federal return: the 4.95% tax on the federal AGI after Illinois's additions, subtractions
and exemptions, with the retirement income subtraction, the Illinois earned income credit and child tax credit (with an
ITIN too), and the property tax, K-12 education expense and volunteer emergency worker credits. It doesn't prepare
Schedule NR, Schedule CR, Schedule 1299-C, the subtraction of interest on U.S. territories' bonds (Schedule M, line
36), or the underpayment penalty (Form IL-2210), which the Illinois Department of
Revenue works out and bills. A joint federal return gets a joint Illinois return: the separate returns an injured
spouse may choose aren't offered. See [Tax basics](/docs/taxi/tax-basics#illinoiss-form-il-1040-2026).

For 2026, Taxi prepares New Jersey's return (the NJ-1040) for a New Jersey resident, with the federal return:
New Jersey's own income categories, the pension and retirement income exclusions, the exemptions, medical expenses, the
property tax deduction or credit, the college deductions, and the earned income tax credit, the child and dependent
care credit and the Child Tax Credit. A resident whose wages another state taxed (a part-year resident's, of the months lived in New Jersey) gets Schedule NJ-COJ, New Jersey's
credit for that state's tax, worked out from the tax and the income the other state's return shows: for New York, the
Form IT-203 Taxi prepares for a nonresident (or, when it refuses it or doesn't prepare it, the two amounts Taxi asks for); for another state, the two amounts Taxi asks for, as it doesn't prepare that return yet;
and Taxi asks whether that state taxed income other than wages; Pennsylvania wages are taxed by New Jersey alone under the two states'
agreement, with no credit, and Taxi names Pennsylvania's refund of any Pennsylvania tax withheld. Someone who moved into or out of New Jersey in 2026 gets the NJ-1040 for the months they lived there, the dates printed at its top, with only the
income they received while a resident, which Taxi asks for, and its exemptions, deductions and credits prorated by
those months (a month counting with 15 days or more). Someone who lived in another state and earned wages in New
Jersey, or kept a New Jersey job after moving away, gets the NJ-1040NR, New Jersey's nonresident return, which taxes
income from everywhere as a resident's and keeps New Jersey's share of it; a mover who needs both gets both, each with
its own balance and mailing, the dates they lived in New Jersey printed on both, and the New Jersey tax withheld split between them. Taxi looks for a New Jersey return of
someone outside New Jersey on December 31 only when a W-2 of theirs, or of their spouse's filing jointly, reports New
Jersey wages or tax; without one, someone who told Taxi they lived in New Jersey for part of the year is told on Finish that they may have to file its part-year resident return, which Taxi didn't prepare. A couple filing jointly, one a New Jersey resident all year and the other living in another state
all year, chooses their New Jersey return: Taxi prepares the resident's separate NJ-1040, not the joint one that taxes
them both as residents. A married couple who both lived outside New Jersey all of 2026 and filed a joint federal return, only one of them with New Jersey income, chooses between a separate NJ-1040NR for that spouse, with income and exemptions as if they had filed separate federal returns, and a joint NJ-1040NR with both incomes in column A, when that spouse is the one preparing the return: either can cost less, Taxi prepares the one they choose, and it says when the other would cost less, where it can work that out from what they entered. When the spouse with New Jersey income is the other one, Taxi prepares the joint NJ-1040NR and, where the separate one could cost less, says it is also allowed. Taxi doesn't prepare the separate one when they claim dependants, live in a community property state, have interest or dividends from accounts they hold together, or the other spouse has business income or sales. Someone who moved into or out of New Jersey gets, on the NJ-1040NR for the months they lived elsewhere, the medical expenses they paid in those months, and the NJBEST, NJCLASS and tuition deductions prorated by those months. A Pennsylvania resident's New Jersey wages aren't taxed by New Jersey under the agreement, and
Taxi names the NJ-1040NR that gets back any New Jersey tax withheld, with the signed Statement of NJ Nonresidency. It doesn't prepare
a part-year resident's business, sales, pensions or retirement income exclusion, two New Jersey periods in one year, a
part-year resident's child care or Child Tax Credit when the Division's instructions leave its amount unclear, an
NJ-1040NR with income other than wages, interest and dividends, or of someone who kept a home in New Jersey or
telecommuted for a New Jersey employer, a part-year resident's New Jersey wages of the months they lived in Pennsylvania, the joint NJ-1040 of spouses who lived in different states (or the separate one
with dependants, the earned income or care credit, or the other spouse's New Jersey income), the credit for wages two or
more other states taxed or for other income taxed
elsewhere, a return with a local income tax on a W-2 for a place other than New York City or Yonkers, such as
Philadelphia's wage tax (it printed those returns without the credit before), a full-year resident's return with a W-2 that doesn't show the State wages New Jersey takes from box 16 (no New Jersey line, such as one with only a New York or Pennsylvania line, or a New Jersey line without box 16, or one employer's W-2s where Taxi can't tell which W-2 a second state line is on), a part-year resident's NJ-1040 or an NJ-1040NR with a W-2 that names no state, that shows tax withheld for a state with no income tax, such as Texas, or that shows Yonkers tax on wages other than the New York wages (it printed some of these before), the shared responsibility payment for
months without health coverage, or New Jersey's rarer deductions and credits. Two returns wait for New Jersey to say how it treats them: one whose HSA earned
interest, dividends or gains (New Jersey doesn't treat an HSA as tax-free), and one whose federal Schedule 3-A pays back
part of the earned income credit (New Jersey's instructions don't say whether its earned income tax credit counts the
credit before or after that); Taxi doesn't prepare either yet. Nor does it prepare two returns of a married person
filing apart from their spouse that New Jersey's instructions leave open: one whose federal earned income credit comes
from a separation agreement without six months apart, and a married head of household's property tax deduction or
credit for a home kept with the spouse. Spouses filing apart share the college deductions' limits, so Taxi asks whether
a spouse whose return it doesn't prepare takes them too. Taxi tells you about, but doesn't prepare, the ANCHOR and Stay
NJ property tax relief applications, which are filed separately.

For 2026, Taxi prepares Wisconsin's return (Form 1, with Schedules I, AD, SB, WD and WI-2441 where they apply) for a
full-year Wisconsin resident, with the federal return, and prints it on the Wisconsin Department of Revenue's own 2026
forms. It works out the standard deduction, exemptions and tax from the Department's tables, the age-67 retirement
income subtraction (only when it beats the credits it gives up), and the school property tax, itemized deduction,
married couple, child and dependent care, earned income, stillborn child, blind worker and veterans property tax
credits. It doesn't prepare Form 1NPR (part-year residents and nonresidents), the credit for tax paid to another state
(Wisconsin gives none for tax paid to Canada), Schedule CR's business credits or farmland preservation, or the
homestead credit, which you work out on your own Schedule H and enter (it can't be claimed with the retirement income
subtraction, so the app compares the two). Your Schedule PS and Schedule CS are yours to fill in and attach too.
Married couples who file separately aren't prepared, because Wisconsin's marital property law may divide their income
between them. Interest from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands and
American Samoa isn't taxed by Wisconsin, as federal law bars any state from taxing it. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares the District of Columbia's return (Form D-40, with Schedules S and I when they apply) for a
full-year DC resident: federal adjusted gross income with DC Schedule I's additions and subtractions for other states'
bond interest, U.S. government interest, DC College Savings Plan contributions, social security and government survivor
benefits; DC's own standard deduction (or your federal itemized deductions as DC adjusts them), with the federal tips,
overtime, car loan interest and senior deductions; the tax, comparing a joint return with married filing separately on
the same return for couples; the credit for child and dependent care and the DC earned income tax credit, ITIN filers
included. Until the Office of Tax and Revenue publishes its 2026 phase-out amount, it doesn't prepare a return claiming
the credit for filers without a qualifying child with income between $22,021 and $39,999. It doesn't fill in the Office
of Tax and Revenue's forms, as the Office requires every tax software provider to register and its substitute forms to
be approved in advance. Until the Office of Tax and Revenue says whether its rules for tax software let Taxi fill in its
forms, Taxi lists each entry instead: type them into the Office's own fill-in forms from otr.cfo.dc.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then
Finish names them as not out yet, by the Office of Tax and Revenue. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Montana's return (Form 2, with Schedule I when it has an addition or a subtraction) for a
full-year Montana resident: it starts from federal taxable income without the qualified business income deduction,
adds other states' bond interest and the state income tax in itemized deductions, subtracts interest on U.S.
obligations and $5,810 for each of you 65 or older, taxes net long-term capital gains at 3% and 4.1% and the rest at
4.7% and 5.65%, and adds Montana's earned income credit (20% of the federal credit). It doesn't prepare part-year,
nonresident or mixed-residency returns (Schedule II), the Elderly Homeowner/Renter Credit (Schedule 2EC), Schedule III's
credits, Schedule I subtractions such as exempt tribal income, military pay or 529 contributions, or gains Montana taxes at
0% under the Entrepreneur Magnet Act. It doesn't fill in
the Montana Department of Revenue's forms, as the Department asks every company that reproduces its forms, software
using its official form included, to register them each year (its Income Tax Letter of Intent). Until the Montana
Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry
instead: type them into the Department's own fill-in forms from revenue.mt.gov, then print, sign and mail those forms,
not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then Finish names them as not out
yet, by the Montana Department of Revenue. See [Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For a full-year Nebraska resident, Taxi prepares Form 1040N, with Schedule I, Form 2441N and Form PTC when you need them,
and prints them on the Nebraska Department of Revenue's own 2026 forms. It starts from your federal AGI, takes Nebraska's
standard deduction or your federal itemized deductions less state income taxes, subtracts your social security, U.S. bond
interest, military retirement pay, Civil Service Retirement System annuities and NEST contributions, works out the tax at
Nebraska's 2026 rates (2.46% to 4.55%), its personal exemption and child care credits, and the refundable earned income,
community college property tax and Child Care Tax credits. It doesn't prepare a part-year or nonresident return (Schedule
III), the credit for tax paid to another state (Schedule II), the special capital gains deduction (Form 4797N), or the
other credits that need a certificate from the Department of Revenue, such as Form 3800N's. Nebraska adds interest from
other states' bonds, not from bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands or American
Samoa, which federal law also exempts from state tax: Taxi leaves it off Schedule I and gives the statement that says why. See [Tax basics](/docs/taxi/tax-basics#nebraskas-form-1040n-2026).

For 2026, Taxi prepares Rhode Island's return (Form RI-1040, with RI Schedules W and E, and RI Schedule M when your
income has a modification) for a full-year Rhode Island resident, from the federal adjusted gross income, with Rhode
Island's modifications, its standard deduction and exemptions, its tax at 3.75%, 4.75% and 5.99%, the credit for child
and dependent care and the Rhode Island earned income credit. It doesn't fill in the Rhode Island Division of Taxation's
forms, as the Division's rules for software developers say forms that don't follow its specifications may be rejected
(its Form Specifications). Until the Rhode Island Division of Taxation says whether its rules for tax software let Taxi
fill in its forms, Taxi lists each entry instead: type them into the Division's own fill-in forms from tax.ri.gov, then
print, sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until
then Finish names them as not out yet, by the Rhode Island Division of Taxation. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For a full-year Kansas resident, Taxi prepares Form K-40 with Schedule S and Kansas Schedule A. Kansas starts from your
federal adjusted gross income, takes off your social security, U.S. bond interest, the retirement pay Kansas exempts
(federal, military, KPERS and other Kansas public pensions) and up to $3,000 of 529 contributions per beneficiary. Then
it subtracts its standard deduction ($3,605, $8,240 for a couple, $6,180 for a head of household), or your Kansas
itemized deductions (allowed even if you don't itemize federally), and an exemption allowance of $9,160 ($18,320 for a
couple) plus $2,320 for each dependant, each disabled veteran and each certificate of stillbirth, and taxes the rest at
5.2% and 5.58%; someone Kansas doesn't require to file owes no Kansas tax, and Taxi prints line 8 as $0. Kansas's credit for child and dependent care (half the federal one) and its earned income tax credit
(17% of the federal one) need social security numbers for you, your spouse and your dependants, yours had all year
(filing jointly, one of you having had theirs all year is enough): where a credit can matter, Taxi asks whether yours was
issued during the year or after it. Taxi prints the return on the Kansas Department of Revenue's own forms. It doesn't prepare a
part-year or nonresident return, the credit for tax paid to another state, Kansas's other credits and less common
Schedule S items, or the Homestead and property tax refunds. See
[Tax basics](/docs/taxi/tax-basics#kansass-form-k-40-2026).

For 2026, Taxi prepares Kentucky's return (Form 740, with Schedules M, A, ITC and KW-2 where they apply) for a full-year
Kentucky resident, from the federal adjusted gross income, with Kentucky's additions and subtractions, the $3,360
standard deduction or Kentucky's own itemized deductions, its flat 3.5% tax, and its personal, family size and child
care credits; a couple who file a joint federal return get whichever of a joint Kentucky return and a combined one, with
a column for each spouse, owes less. It doesn't fill in the Kentucky Department of Revenue's forms, as the Department
expects software to be approved before it prints them (its instructions' "approved software package", and its rules for
substitute forms). Until the Kentucky Department of Revenue says whether its rules for tax software let Taxi fill in its
forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from revenue.ky.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then
Finish names them as not out yet, by the Kentucky Department of Revenue. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares West Virginia's return (Form IT-140, with Schedule M, the Tax Credit Recap Schedule and Schedule
FTC-1 where they apply) for a full-year West Virginia resident, from the federal adjusted gross income: it subtracts what
West Virginia doesn't tax (social security, military retirement, U.S. savings bond interest, up to $2,000 of a West
Virginia or federal public pension, and up to $8,000 of income for people 65 or older or disabled), adds other states' bond
interest, takes off $2,000 for each exemption, and taxes the rest at 2026's rates (2.11% to 4.58%), with the Family Tax
Credit, the child and dependent care credit and the motor vehicle property tax credit from your MV-1 letter. It doesn't
fill in the West Virginia Tax Division's forms, as the Division's rules require its approval before tax software makes
them (its Substitute Tax Form Requirements). Until the West Virginia Tax Division says whether its rules for tax
software let Taxi fill in its forms, Taxi lists each entry instead: write them on the Tax Division's own forms from
tax.wv.gov, in black ink and capital letters, then sign and mail those forms, not Taxi's list. Finish and the worksheet
say so once its 2026 forms are out; until then Finish names them as not out yet, by the West Virginia Tax Division. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Indiana's return (Form IT-40, with Schedules 1 to 7, Schedule CT-40 and the other schedules that
apply) for a full-year Indiana resident, with the federal return, and prints it on the Indiana Department of Revenue's
own 2026 forms, in whole dollars, with a minus sign for a negative amount and no commas, as the Department asks. It works
out the 2.95% state tax and the county tax at the rate of the county you lived in on January 1 (even if you moved later
in the year), the exemptions, the renter's and property tax deductions, the 2026 tips, overtime and car loan interest
deductions, the military and civil service annuity deductions, Indiana's earned income credit, the unified tax credit
for the elderly, the Lake County residential income tax credit, and the 529, ABLE, college and educator credits. It
doesn't prepare Form IT-40PNR (part-year residents and nonresidents), the credit for tax paid to another state or
country, a joint return of spouses who lived in two Indiana counties on January 1, or a return that isn't joint when
your spouse had no income (Indiana's $1,000 exemption for that spouse has no line on Form IT-40). Nor does it prepare a
return with Indiana's other add-backs, deductions or credits, a 529 or ABLE credit taken back (Schedule IN-CR), or a
city or county income tax paid outside Indiana. See [Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Utah's return (Form TC-40, with Schedules TC-40_A and TC-40_W and the worksheets of Form TC-150)
for a full-year Utah resident, from the federal adjusted gross income, with Utah's flat 4.45% tax less its taxpayer tax
credit, and its credits. It doesn't fill in the Utah State Tax Commission's forms, as the Commission's rules require its
approval before substitute forms are distributed, and say it may have a return re-filed on its own forms (its Substitute
Tax Forms Guide). Until the Utah State Tax Commission says whether its rules for tax software let Taxi fill in its
forms, Taxi lists each entry instead: type them into the Commission's own fill-in forms from tax.utah.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then
Finish names them as not out yet, by the Utah State Tax Commission. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Connecticut's Form CT-1040 for a full-year Connecticut resident: Schedule 1's modifications
(social security, pensions and IRAs, military and teachers' retirement, CHET and ABLE contributions, interest), the
property tax credit (Schedule 3), use tax (Schedule 4) and the Connecticut earned income tax credit (Schedule CT-EITC).
It doesn't prepare a part-year or nonresident return (Form CT-1040NR/PY), the credit for tax paid to another state
(Schedule 2), the Connecticut alternative minimum tax (Form CT-6251), or the credits of Schedule CT-IT Credit. It
doesn't fill in the Connecticut Department of Revenue Services' forms, as the Department's agreement for substitute and
computer-generated forms asks tax software developers to submit their forms for its approval first. Until the
Connecticut Department of Revenue Services says whether its rules for tax software let Taxi fill in its forms, Taxi lists
each entry instead: write them in blue or black ink on the Department's own forms, printed from portal.ct.gov, then
sign and mail those forms, not Taxi's list. The Department's 2026 forms are out, so the download lists Form CT-1040,
Schedule CT-EITC and Schedule CT-Dependent after the federal forms. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For a full-year Iowa resident, Taxi prepares Form IA 1040 with its Schedule 1, and prints it on the Iowa Department of
Revenue's own 2026 fill-in IA 1040. It starts from your federal taxable income, adds and subtracts what Iowa treats
differently (it doesn't tax social security, or retirement income once you're 55, and it subtracts College Savings Iowa
contributions and, at 65, health insurance premiums), works out the 3.8% tax or Iowa's low-income exemption, alternate
tax or tax reduction, the exemption and K-12 tuition credits, your school district's surtax and your county's EMS
surtax, and Iowa's refundable earned income and child care credits. Personal info asks the Iowa county and school
district you lived in on December 31, which set the two surtaxes, and Taxi prints their numbers on the IA 1040. It
doesn't prepare a part-year or nonresident return (IA 126), the out-of-state tax credit (IA 130), the capital gain
deduction (IA 100), or the credits on the IA 148 schedule. See
[Tax basics](/docs/taxi/tax-basics#iowas-form-ia-1040-2026).

For 2026, Taxi prepares Mississippi's return (Form 80-105, with Forms 80-107, 80-108 and 80-401) for a full-year
Mississippi resident. It builds Mississippi income from your W-2 wages, business income, capital gains, interest and
dividends, leaving out social security, retirement income from pensions and IRAs, and U.S. government, U.S. territory and Mississippi
bond interest, and taxing other states' bond interest and early distributions. It takes off Mississippi's standard
deduction or itemized deductions and its exemptions, and taxes each spouse's income at 0% on the first $10,000 and 4%
above, with the dependent care credit. It doesn't fill in the Mississippi Department of Revenue's forms, as the
Department's rules make a form produced by software a substitute form it approves each year (35 Miss. Admin. Code Pt.
I, 03-102). Until the Mississippi Department of Revenue says whether its rules for tax software let Taxi fill in its
forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from dor.ms.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then
Finish names them as not out yet, by the Mississippi Department of Revenue. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Vermont's return (Form IN-111, with Schedules IN-112, IN-153 and IN-119 where they apply) for a
full-year Vermont resident: it starts from federal adjusted gross income, adds other states' bond interest, subtracts
interest on U.S. obligations, the social security Vermont excludes, $5,000 of capital gains, medical expenses over
Vermont's deduction and student loan interest not deducted federally, takes Vermont's own standard deduction and $5,400
exemptions, taxes the rest at 3.35% to 8.75%, and works out the charitable credit and the refundable child and dependent
care, child tax, earned income and veteran credits. It doesn't fill in the Vermont Department of Taxes's forms, as the
Department certifies the software that prints them and rejects forms that miss its specifications. Until the Vermont
Department of Taxes says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead:
type them into the Department's own fill-in forms from tax.vermont.gov, then print, sign and mail those forms, not
Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then Finish names them as not out yet,
by the Vermont Department of Taxes. See [Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

For 2026, Taxi prepares Arkansas's return (Form AR1000F, with AR1000ADJ, AR1000D, AR3, AR4, AR2441 and AR1000TC where they
apply) for a full-year Arkansas resident. It adds up your income as Arkansas counts it: wages, interest (but U.S. and Arkansas
bond interest), dividends, half of your net long-term capital gains, business profit, and your pension and IRA income less
$6,000 each, leaving out social security and active-duty military pay. Then it takes the AR1000ADJ adjustments, the standard
deduction or Arkansas's own itemized deductions (Form AR3), the tax table, the personal and dependant credits, the child care
credit (AR2441) and the additional credit for qualified individuals. For a married couple filing jointly, it works out both a
joint Arkansas return and one with a column for each spouse, and prepares the one that owes less. It doesn't fill in the
Arkansas Department of Finance and Administration's forms, as the Department's rules have it approve forms produced by tax
software. Until the Arkansas Department of Finance and Administration says whether its rules for tax software let Taxi fill in
its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from dfa.arkansas.gov, then print,
sign and mail those forms, not Taxi's list. Finish and the worksheet say so once its 2026 forms are out; until then Finish names
them as not out yet, by the Arkansas Department of Finance and Administration. See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

**State returns.** A state's return is prepared beside the federal one for a full-year resident of a state whose rules
Taxi has for the year (and for a part-year resident or nonresident where the state's section says so): its result and refund or amount owed are on the summary and on Finish, and its forms print after
the federal ones (North Carolina's, Massachusetts's, Minnesota's, Delaware's, the District of Columbia's, Montana's, Rhode Island's, Kentucky's, Missouri's, Utah's, Mississippi's, Vermont's and Arkansas's are listed instead, to type in, and Connecticut's to write by
hand, above), with where to mail them. The state tax withheld on W-2s (boxes 15 to 17) and in the state boxes of
1099s goes to the state you lived in on December 31, except New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC:
no New York form takes it, so the New York return says so instead, and isn't printed (check with the payer whether it
was paid to New York). Taxi asks whether you lived in that state all year, and, unless the state's section says Taxi prepares that return too, says what
it doesn't prepare, and doesn't print the return, when:

- you or your spouse didn't live in the state all year: the state's part-year or nonresident return;
- a W-2 or 1099 shows state tax withheld for another state, or for no state named: the credit for tax paid to another
  state on your state's return. The other state's nonresident return is named too, as above;
- a married couple filing jointly lived in two states on December 31.

From 2026, a state's return (California's and New York's included, each with its own 2026 rules) also stops at a W-2
with wages for another state, or for no state named, and names any reciprocity agreement between the two states; and
for a state whose rules in Taxi say when its filing requirement asks for your return, Finish says so when it doesn't:
you file it to get back tax withheld, or, when it shows tax due, to pay that tax, which you owe all the same. A state's
form for the year can come out after its rules: Finish then names it as not out yet, by the agency that publishes it,
and the download holds the forms that are out and the worksheet.
Until every form is out, Finish and the worksheet don't say how to file the state's return or where to mail it. Finish
still says what Taxi leaves out of the return that can change its amounts, and the worksheet still gives the state's
notes on your return, with any steps they name. From 2026, box 20 of a W-2, the locality, is kept as printed for any
place (a Pennsylvania municipality or school district, say); Taxi works out only New York City's and Yonkers's
taxes and Indiana's county tax (Schedule CT-40), at the rate of the county you lived in on January 1, not box 20's.

Virginia, Ohio, Oklahoma, Pennsylvania, Georgia, New Jersey, Arizona, Colorado, Wisconsin, Louisiana, South Carolina, Nebraska, Oregon, Hawaii, Kansas, New Mexico, Indiana, Alabama, North Dakota and Maryland, like California and New York (below), approve returns or
forms that
software prints for them, and none says whether its own form, filled in by software, needs that approval. So once every 2026 form of the
return is out, the state's and the IRS's, and Taxi prints them, Finish and the worksheet say so, once:

- the Virginia Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: software companies agree to submit their computer-generated Virginia forms for its
  approval, and not to let them be printed until it approves them (its 2026 Tax Software Provider Letter of Intent);
- the Ohio Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi)
  needs its approval: it approves the software that produces paper Ohio returns with a 2D barcode (its Approved
  Software Products list), and Taxi adds none;
- the Oklahoma Tax Commission hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi)
  needs its approval: its 2026 Software Developer Guidelines require its approval of every form software reproduces
  ("Forms that have not been approved by the OTC may not be used"), and publish no exception for its own form filled in
  by software;
- the Pennsylvania Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it approves the forms software prints, vendor by vendor and form by form (its Approved Forms
  Software Vendors lists);
- the Georgia Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: software that prints Form 500 must be approved and print a 2D barcode (its 2026 Print and
  Electronic Returns Letter of Intent), and Taxi adds none;
- the New Jersey Division of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it approves software to produce its paper NJ-1040 after testing it;
- the Arizona Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it asks that locally-produced or computer-generated forms be approved in advance (its GTP
  96-2), and Taxi has written to ask whether its own fill-in Form 140, filled in by software, is one;
- the Colorado Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it approves substitute tax forms that software generates (form DR 4694), and its 2026
  handbook asks for a 2D barcode on a DR 0104 filed on paper using tax software, which Taxi doesn't add;
- the Wisconsin Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it accepts reproductions of its barcoded official forms, Form 1 among them, only with its prior
  approval, and no published rule says whether its own fill-in Form 1, filled in by software, is one;
- the Louisiana Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it approves the software that prints its returns, vendor by vendor and form by form, its
  paper IT-540-2D included (its Approved Software Vendors page);
- the South Carolina Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in
  by Taxi) needs its approval: software companies agree to submit their computer-generated South Carolina forms for its
  approval, and not to let forms be printed until it approves them (its 2026 Software Developer Letter of Intent), which
  counts its own PDFs, supplied by software, among the ways of providing them;
- the Nebraska Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: its Guidelines for Substitute Nebraska Tax Forms (7-203) ask for its written approval of any
  computer-produced Nebraska form it doesn't furnish, and don't say whether its own fill-in Form 1040N, filled in by
  software, is one;
- the Oregon Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: its rule on substitute tax forms (OAR 150-314-0169) says they must be approved before they
  are used, asks for a 2D barcode on forms software generates, which Taxi doesn't add, and says a return on a form that
  doesn't meet it may be rejected;
- the Hawaii Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it accepts only reproduced forms approved through its Forms Reproduction Program, every year
  (its Publication EF-4), and publishes no exception for its own writeable Form N-11 filled in by software;
- the Kansas Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it asks for an original preprinted form or an approved computer-generated version, and says
  nothing of its own fill-in form filled in by software;
- the New Mexico Taxation and Revenue Department hasn't confirmed whether a return printed this way (its own forms,
  filled in by Taxi) needs its approval: its instructions say forms a software product generates must first be approved,
  while its regulation lets an exact reproduction of its forms be used without approval;
- the Indiana Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it certifies software vendors' substitute forms, the IT-40's included (its Certified
  Software Developers page), and has vendors submit their substitute forms' PDFs for review (its Portal Guide for
  Software Vendors);
- the Alabama Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: it requires its approval of privately designed and printed substitute tax forms, approves
  software companies' paper forms ("Form Content and Barcode") each year, and its own fill-in Form 40 draws a barcode
  Taxi's print doesn't have. Taxi's printed Form 40 has no direct deposit details either, so expect any refund as a
  paper check, if the Department accepts and processes the return;
- the North Dakota Office of State Tax Commissioner hasn't confirmed whether a return printed this way (its own forms,
  filled in by Taxi) needs its approval: its only public words on it are that software developers with an approved
  Letter of Intent find its substitute forms on its State Exchange System, which neither exempt software that fills in
  its own published Form ND-1 nor say it needs approval;
- the Comptroller of Maryland hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs
  its approval: its rules let a person fill in its official forms by computer without approval, but give each software
  vendor its own barcode on Form 502, exempt from approval only forms without a barcode, and its booklet says a
  computer-prepared form needs advance approval.

**Washington.** Washington has no income tax return for wages and interest, but taxes long-term capital gains over a
yearly deduction on a return of its own, the capital gains excise tax return, filed online in the Washington Department
of Revenue's My DOR. For a full-year Washington resident, from 2026, Taxi works that return out from the long-term
capital gains on Schedule D, line 15, and Finish and the worksheet list each entry to type into My DOR, page by page,
with the tax to pay; the federal return prints as before. Where Taxi can't work it out (a part-year resident, spouses in
two states, Washington's other exemptions, deductions and credits), Finish says why, and the federal return still
prints. See
[US tax basics](/docs/taxi/tax-basics#the-us-federal-return).

The US return covers (the amounts below are 2025's; what changes for 2026 is under
[2026 US returns](/docs/taxi/tax-basics#2026-us-returns)):

- Income: wages on Form W-2, and interest on Form 1099-INT (with savings bond and Treasury interest, and tax-exempt
  interest). Everyone is asked about financial accounts outside the United States, wherever they live: a Yes names
  Schedule B (Part III) and FinCEN Form 114 (the FBAR) as forms to file. Everyone is also asked whether their foreign
  accounts and assets were over Form 8938's threshold (more than $50,000 living in the United States, $100,000 for a couple
  filing jointly, asked once; more than $200,000 living abroad with a tax home there and its presence-abroad test met): a
  Yes names Form 8938.
- Investments: dividends on Form 1099-DIV, and sales of stocks, bonds and funds on Form 1099-B. A broker's 1099-B is
  entered as one summary for each part of Form 8949 (box A, B, D or E). Sales whose basis was reported to the IRS (box A
  or D) and that need no adjustment go on Schedule D, lines 1a and 8a. A capital loss is deducted up to $3,000 ($1,500
  filing separately, or as head of household only because your spouse was a nonresident alien), and a loss carried over
  from the year before is asked. Qualified dividends and long-term gains are taxed at
  0%, 15% or 20% (the Qualified Dividends and Capital Gain Tax Worksheet). Foreign tax on these forms of $300 or less
  ($600 jointly) is a credit, without Form 1116, when all the income from outside the United States is interest and
  dividends on Forms 1099: someone living in the United States with such tax is asked whether they had any other.
  Income asks each adult about a qualified opportunity fund, and about sales not on a broker's 1099-B or a loan they
  made or a stock or bond they owned that became worthless; and someone with a 1099-B about shares from an employer
  plan or a sale on a 1099-B that needs a correction the 1099-B doesn't make. A 1099-B also takes its Ordinary,
  Collectibles, QOF and "loss not allowed" checkboxes (boxes 2, 3 and 7) and its futures boxes 8 to 11. Each of these
  is refused, below.
- Living in Canada: Canadian wages, interest and dividends in US dollars, and the foreign tax credit for the Canadian
  income tax on Form 1116 (the general and passive categories, the high-tax kickout), or the foreign earned income
  exclusion on Form 2555 for a qualifying period of the whole tax year (with Form 6251 line 7 from its Foreign Earned
  Income Tax Worksheet), with hints when the other way would cost less this
  year (whoever claims the exclusion is asked whether any of the wages are pay as an employee of the U.S. Government,
  which can't be excluded). The earned income credit needs a main home in the United States; a spouse who wasn't a U.S.
  citizen or resident allows head of household, with the net investment income tax from $125,000 of modified AGI. Accounts and assets abroad add Schedule B, the FBAR and Form 8938 (at the abroad thresholds only with a tax home abroad and Form 8938's presence-abroad test met, which is asked between the two thresholds) as forms to file, and
  state tax withheld a state's nonresident return. With Form 1116, Finish names its statements to attach: the deductions
  on lines 3a and 3b, how the Canadian amounts were converted into US dollars and the foreign loss accounts a general
  category loss creates; and Schedule B (Form 1116) for each category with Canadian tax left unused, which carries back
  one year and forward ten, and for unused foreign tax from the 10 years before, which Credits asks about and Taxi
  doesn't put on line 10. Someone with wages from work abroad
  who doesn't claim the exclusion is asked whether they claimed it for an earlier year and haven't revoked it: Finish
  then names the statement that revokes it.
- Retirement income: IRA distributions and pensions on Form 1099-R, with the taxable amount in box 2a and the
  distribution code in box 7 (7a from 2026: codes 1, 2, 3, 4 and 7, and direct rollovers G and H). A direct rollover
  with code G is taxed by its box 2a: 0 when it went to another plan or a traditional IRA, the taxable amount when it
  went to a Roth IRA or a Roth account in the same plan, as for employer contributions you chose to make Roth, which
  have code G too (a form without box 2a waits until you enter it). Code H, from a Roth account to a Roth IRA, has 0.
  An early distribution (code 1) adds the 10% additional tax; a rollover doesn't. Social security benefits on Form
  SSA-1099 are taxed by the Social Security Benefits Worksheet: none, up to 50% or up to 85% of them.
- Self-employment: one business for each person, as a sole proprietor (Schedule C). Its income is each Form 1099-NEC
  you add plus what you enter, and its expenses are asked line by line, with half of business meals. The app works out
  the self-employment tax (Schedule SE), deducts half of it (Schedule 1), and takes the qualified business income
  deduction (Form 8995) when taxable income is at or below $197,300 ($394,600 jointly), without the business's tips
  deducted on Schedule 1-A. The profit counts as earned
  income for the earned income credit, the child tax credit and the care credit. A loss, depreciation, a home office,
  inventory and more than one business come in later versions.
- Filing status: single, married filing jointly, married filing separately, head of household, or qualifying
  surviving spouse. A married couple chooses on Personal info. Jointly, both spouses are on one return, the person
  preparing's: each enters their own W-2s and answers on it. Separately, each spouse prepared here gets their own
  return. Head of household and qualifying surviving spouse apply when the dependants and answers say so, head of
  household also for a married person filing separately who is considered unmarried (a spouse who was a nonresident
  alien for some or all of the year, wherever you live, or living apart all of the last 6 months of the year with your
  child). A dependant who lives in Canada or Mexico counts as a dependent, but not for the child tax credit or the credit
  for other dependents.
- Dependants: each dependant in the year gets a few questions on Personal info (relationship, months with you, school,
  support, social security number). The app works out who is a qualifying child or qualifying relative, the child tax
  credit ($2,200 for each child under 17 with a social security number), the credit for other dependents ($500), the
  reduction over $200,000 ($400,000 jointly) of modified AGI, and the additional child tax credit, with Part II-B of
  Schedule 8812 for three or more children.
- The earned income credit, with or without qualifying children, as the IRS's EIC Table gives it: the steps of
  who can take it, the line 27a instructions' tests (income, investment income, valid SSNs, a spouse who was a
  nonresident alien, someone else's qualifying child, age and a main home in the United States without a child,
  someone who can be claimed without a child, and the special rule for separated spouses filing separately or as head of
  household, a written separation agreement included), and the smaller of the credits on earned income and on AGI when
  the worksheet asks for both. A qualifying child must be younger than you (or your spouse filing jointly) unless
  disabled, and have lived with you in the United States for more than half the year, or for more than half the time
  since an adoption or placement in the year. When none of your qualifying children has a valid SSN, the credit is the
  one for no qualifying child (the self-only credit), with Schedule EIC listing the first of them as Child 1. Line 27c is checked where the instructions say
  so, and for a spouse who was a nonresident alien Finish says that the law may allow the credit Taxi doesn't claim.
- The credit for child and dependent care expenses (Form 2441): care for a child under 13, or for a dependant who
  can't care for themselves, so you could work. The care for each person is asked on their card, and its help says what
  Form 2441's instructions leave out: summer school, tutoring, overnight camp and school from kindergarten up;
  transportation the care provider doesn't give; food or clothing, unless it is a small part of the care and can't be priced apart; child support; care a state social service agency paid back; an
  expense also deducted as a medical expense; and care outside your home of someone 13 or older who doesn't spend at
  least 8 hours a day in it. Your share of the employment taxes on a care provider's wages counts. The credit is 35% to
  20% of up to $3,000 of care ($6,000 for two or more people), limited by the earned income of each spouse. It is
  taken before the child tax credit, so more of that one can be refunded. Dependent care benefits from an employer
  (box 10 of the W-2) are excluded up to $5,000 for 2025 and $7,500 for 2026, and the rest is taxed as wages; so are
  the benefits from the year before used in the grace period (Form 2441, line 13), asked once you paid for care, with
  or without box 10. Credits asks each person whose W-2s have box 10 whether some or all of it is over their plan's
  exclusion, or already in their wages in box 1: Form 2441 then leaves it out of line 12, or enters no more than the
  plan's maximum on line 21, which Taxi doesn't work out, so it doesn't prepare such a return and says so; nor one with
  box 10 over the law's limit. With box 10 or benefits from the year before, Taxi asks on each person's card how much of
  their care the account paid or reimbursed (offering the smaller of their care and the benefits when one person is in
  care): it can't be more than their care, and Taxi warns you when the answers don't add up to the benefits.
  Line 2 of Form 2441 shows each person's care less their share of the excluded benefits (line 28),
  so the column adds up to line 30; when the answers add up to less than line 28, Taxi shares it by each person's care.
  Line 2 lists every qualifying person the credit counts, and no one else, with 0.00 for one with no care paid (as the
  instructions' "-0-"); with more than three, the form takes the three with the highest care in column (d), its box is
  checked, and the worksheet gives the others' name, column (c) and amount for the statement to attach, with your name
  and SSN on it. A child who can't care for themselves is a qualifying person at any age, counted once, even when you could be claimed
  as someone else's dependent; a child under 13 who can care for themselves isn't one then, unless the person who can
  claim you needn't file and files none, or one only to get back tax withheld or estimated tax paid. Filing jointly,
  benefits from the year before used in the grace period with no box 10 on either W-2 and partly taxed aren't worked
  out: Taxi says so.
  Care given the year before and paid for in the year (line 9b) is asked whenever the return has a dependant or a W-2
  has box 10, with no care of the year paid too. With benefits, Credits asks whether some of the year's care is paid for
  the next year (it counts against the benefits on line 16, not for the year's credit) where that could exclude more,
  and whether your plan's maximum is less than box 10 and the grace period's benefits together (line 21) where the
  benefits excluded could be more than box 10; someone with a business of their own is asked whether they received
  benefits from its own plan (lines 12, 22 and 24). A Yes to any of them is said on the return, which isn't printed.
  Married and filing separately, or married as head of household, without living apart from your spouse all of the last
  6 months of the year, there is no credit, and the benefits are excluded only up to your spouse's earned income (pay in
  their U.S. gross income) and $2,500 (a spouse who was a full-time student or couldn't care for themselves counts as
  earning at least $250 or $500 a month there, which Taxi doesn't work out yet: Credits asks where that could raise
  what is excluded, and a Yes is said on the return); Taxi then doesn't prepare a New York return with care or benefits for a married
  head of household, as New York's instructions let a head of household claim its credit and which rule applies isn't
  settled.
  A child is 13 from their 13th birthday, so one born on January 1 thirteen years before the year is 13 all of it and
  isn't a qualifying person as a child under 13 (one who can't care for themselves still is, at any age). Each qualifying person needs a social security number, an ITIN or an ATIN written on Form
  2441, whenever it was issued; an ITIN applied for or renewed with Form W-7 sent with the return counts only for a
  dependent the return lists. Taxi asks each qualifying person's number, dependent or not, and leaves off line 2 anyone
  without one: they count for neither the $6,000 limit nor the $500 a month. Finish says how they can count: a
  dependent through an ITIN applied for with Form W-7 sent with the return, and anyone on an amended return (Form
  1040-X) once they have a number; for a dependent born in the year, it adds that one born and died in the year counts,
  with "Died" written for the number, which Taxi doesn't prepare. With dependent care benefits and care paid for such
  a person, or, with care paid for the others, such a person who would make two qualifying persons while a spouse counts
  as earning income as a student (Part III of Form 2441 counts them, the credit doesn't), or a child born in the year
  with no number and care paid for them, Taxi doesn't work the credit out, and says so.
  Filing jointly, a spouse with no wages who was a full-time student for some part of each of 5 or more months of the
  year counts as earning $250 ($500 with two or more qualifying persons on line 2) for each of those months, and with
  fewer than 5 months, none. Each spouse is asked the months as a full-time student and the months unable to care for
  themselves, apart; a spouse who couldn't care for themselves is a qualifying person on line 2, which Taxi doesn't list
  yet, and says so.
- The education credits (Form 8863), for you, your spouse filing jointly, or a dependant 14 or older. You enter each
  student's tuition and the fees they had to pay the school, less tax-free scholarships and grants and less refunds of
  these expenses received in the year, or after it but before you file (box 1 of the Forms 1098-T, less boxes 5 and 10,
  an insurer's being its own form, already leaves out the school's refunds in the year of that year's payments, its
  scholarships and grants, and an insurer's refunds: don't take those off again), and choose the credit. Books, supplies
  and equipment for the courses count for the American opportunity credit wherever they were bought, and for the
  lifetime learning credit only if they had to be paid to the school: the expenses are asked before the credit is
  chosen, so the help says both. Either credit needs a Form 1098-T from the school, unless it doesn't have to send one,
  or didn't though it was asked for one after its deadline and before you file, and given what it needed (then keep
  proof of the enrollment and of what was paid).
  The American opportunity
  credit is all of the first $2,000 and 25% of the next $2,000 for each student, and 40% of it is refundable. The
  lifetime learning credit is 20% of up to $10,000 for the return. Both are smaller from $80,000 of modified AGI
  ($160,000 jointly), and none is left at $90,000 ($180,000). They come after the care credit and before the child tax
  credit. A married person takes them only on a joint return, or as head of household when they lived apart from their
  spouse all of the last 6 months of the year, paid over half the cost of their home and their child, whom they can
  claim or released to their other parent, lived there more than half the year: not filing separately, and not when
  their spouse was a nonresident alien at any time in the year, living apart or not (the instructions for Form 8863,
  unless they chose to treat the spouse as a resident on a joint return). If someone claims you as a dependent on their
  return, you can't take them either. If someone
  can claim you, you claim no one (unless the person who can claim you needn't file and files none, or one only to get
  back tax withheld or estimated tax paid), so your return counts no dependant's courses; your own still count unless someone
  does claim you. For 2025, the American opportunity credit needs a social security number or an ITIN for you (and your
  spouse, filing jointly) and a number for the student (a social security number, an ITIN or, for a dependant, an
  ATIN); the lifetime learning credit needs only the student's. Each must be issued by the return's due date, with
  extensions: an ITIN applied for by then, or renewed with the return, counts once the IRS issues it. A credit left out
  for a number missing, or one that rests on an ITIN applied for with Form W-7, is said on Finish.
- Deductions: the standard deduction, with the additional amounts at 65 or older (born before January 2, 1961: the
  IRS counts 65 as reached on the day before the birthday) and for blindness, the smaller
  deduction of someone who can be claimed as a dependent, or itemized deductions (Schedule A) when they are larger:
  medical expenses over 7.5% of AGI (all of them at an AGI of zero or less), state and local taxes up to the 2025 limit of $40,000 (half
  of it, reduced from half the income, filing separately or as head of household only because your spouse was a
  nonresident alien; less at a higher income:
  the income tax withheld on each W-2, 1099-INT, 1099-DIV, 1099-NEC and 1099-R is counted, and you add what you paid and
  what other forms show; only property tax paid to a U.S. state, the District of Columbia, a U.S. territory such as Puerto
  Rico or Guam, or a local government in one of them, as foreign real estate and personal property taxes aren't
  deductible; New York's and California's returns deduct foreign real estate taxes, below), mortgage interest and
  points on Form 1098, and gifts to charity. Medical expenses
  leave out premiums taken from pay before tax, and count long-term care premiums only up to the limit for the covered
  person's age. Married and not filing jointly, you get no standard deduction when your spouse itemizes deductions on
  their own U.S. return (Form 1040-NR included), and from 2026 you may still take line 12f's cash gifts without
  itemizing: filing separately, and as head of household when you count as unmarried only because your spouse was a
  nonresident alien, not when you lived apart from your spouse all of the last 6 months of the year, in a home you paid
  over half the cost of, where your child lived more than half the year. With only your return here, Personal info asks
  whether your spouse itemizes on their own U.S. return. With both returns prepared here, Taxi works out your two
  returns each way and keeps whichever costs the two of you less in tax, state returns included: both of you itemizing
  or both taking the standard deduction; or, when one of you files as head of household living apart from the other,
  whether that spouse itemizes, which leaves the spouse filing separately no standard deduction (they take their own
  Schedule A or, from 2026, line 12f's gifts, whichever is more). The head of household's return then says when it takes
  the standard deduction for that reason. Also the deductions on Schedule 1-A: for seniors (each 65 or older with their own valid social security number), for
  qualified tips (up to $25,000 for the return: an employee's, and those included in your own business's income, up to
  its net profit less the deductible half of its self-employment tax), for the "half" of time-and-a-half overtime pay
  (up to $12,500, or $25,000 jointly), and for interest on a loan for a new car assembled in the U.S. (up to $10,000;
  not interest deducted on Schedule C, E or F, or on the part of the loan for liability insurance, a trailer or a
  traded-in car's debt; Finish and the worksheet remind you to write each car's VIN on Schedule 1-A).
  Each is smaller at a higher income. A married person takes the deductions for seniors, tips and overtime only on a
  joint return: not filing separately, nor as head of household only because their spouse was a nonresident alien,
  unless they lived apart from their spouse all of the last 6 months of the year, paid over half the cost of their
  home and their child, whom they can claim or released to their other parent, lived there more than half the year
  (they are then considered unmarried for these deductions
  too). An employee's tips start from box 7 of the W-2: only tips in your income count. A business's tips when the
  tips deduction is limited (more than $25,000 of tips, or modified AGI of $151,000 or more, $301,000 jointly) aren't
  worked out: the return says so. Such a head of household, married to a nonresident alien and not living apart that
  way, also has married filing separately's limits on state and local taxes, on a capital loss, on mortgage debt
  ($375,000) and, from 2026, on mortgage insurance premiums, and on the alternative minimum tax's 26% band; the
  standard deduction, the tax rates, the AMT exemption and student loan interest stay head of household's.
- Student loan interest: up to $2,500 (Schedule 1, line 21), smaller from $85,000 of modified AGI ($170,000 jointly).
  It lowers the AGI. Filing separately, or if someone claims you (or your spouse, filing jointly) as a dependent on
  their return, you can't deduct it; someone who could claim you but doesn't takes nothing away.
- Adjustments: contributions to a traditional IRA (up to $7,000, $8,000 at 50 or older, and at most your compensation;
  filing jointly, the spouse with less compensation has the spousal limit, on both compensations less the other's
  traditional and Roth IRA contributions), smaller in the phase-out when you or your spouse are covered by a retirement
  plan at work (filing separately while you lived together, it is gone at $10,000 of modified AGI), with social security
  benefits counted in that modified AGI as Pub. 590-A, Appendix B, works them out; Deductions also asks about Roth IRA
  contributions, which share the limit (and, with a Form 1099-R with code G, how much of box 2a went into a Roth IRA
  when that can change the Roth limit: the Roth phase-out's modified AGI leaves it out, but not an in-plan Roth
  rollover or employer contributions made Roth; a qualified rollover from a 529 plan to a Roth IRA counts with the Roth
  contributions, and the return says Taxi doesn't take it apart from them where the income limit would reduce them), and
  Finish names Form 8606 for contributions within the limit you can't deduct;
  and contributions to a health savings account made by you, or by someone else for
  you such as a parent, but not by your employer (Form 8889, line 2), up to the year's limit less what your employer put in (box 12 of the W-2, code W, which alone puts the
  HSA on your return), with money taken out of it for qualified medical expenses on Form 8889, Part II. When both spouses can
  contribute and either has family coverage, they share the family limit, half each unless they agree on another
  split, whatever their filing status, a married head of household's included (with only your return here, Deductions
  asks about your spouse's). Someone who can be claimed as a dependent, or wasn't eligible for an HSA in any month of
  2025, gets no HSA deduction. Deductions also asks everyone with an HSA about contributions to an Archer MSA (Form
  8889, line 4), which Taxi doesn't work out.
- Tax: the IRS Tax Table under $100,000 and the Tax Computation Worksheet from $100,000, the capital gain rates, the
  alternative minimum tax (Form 6251, with private activity bond interest; its 26% band is half as wide filing
  separately or as head of household only because your spouse was a nonresident alien), the Additional Medicare Tax, the net
  investment income tax on interest, dividends and gains (less, if you itemize, the share of your state and local
  income tax that line 8 of Form 8960 is of your AGI, on line 9b), and a credit for excess social security tax withheld
  by two or more employers.
- Payments: federal income tax withheld, estimated tax (Form 1040, line 26) and what you paid with an extension request
  (Form 4868 or Form 2350, or to get the automatic extension: Schedule 3, line 10, on Form 1040, line 31), asked once for
  each return, so a joint return asks it once for both of you.

These come in later versions: allocated tips (box 8 of the W-2) and unreported tips (Form 4137), the W-2's box 12 codes
A, B, H, K, M, N, Q, R, T, Z and II, its Statutory employee box (box 13) and railroad retirement (RRTA) in box 14 (14a
from 2026), employer contributions to Trump accounts over $2,500 a person (code TA, from 2026), elective deferrals over
a plan's limit and moving expenses that differ from code P (both asked where the W-2 shows them), bond premium on a
1099-INT (boxes 11 to 13), original issue discount on a Form 1099-OID and a seller-financed mortgage's interest,
interest or dividends received as a nominee (Schedule B's Nominee Distribution), nondividend distributions more than
the basis left in the shares they were paid on (a No is a note that they lower it), section 199A dividends on shares
held 45 days or less or owed to someone else (not qualified REIT dividends for Form 8995), a distribution from, or being a grantor of or transferor to, a foreign
trust (Form 3520; a Canadian RRSP, RRIF or other Canadian retirement plan, which needs none, doesn't count), accrued interest, savings bond interest reported in an earlier year, the Form 8815 exclusion and
frozen deposits (named in the interest help, not taken), notary public fees in a business, a loss carried forward to Form 8995 from last year,
nontaxable Medicaid waiver payments in W-2 wages or a business's income (Schedule 1, line 8s), wages earned as an
inmate in a penal institution (Schedule 1, line 8u), a plan's disability pension (Form 1099-R, code 3) received before
the employer's minimum retirement age (earned income on line 1h), Forms RRB-1099 and RRB-1099-R from the Railroad
Retirement Board, another tax you owe on Schedule 2 (asked on Credits), a qualified charitable distribution from an IRA
(asked of someone 70½ or older with a taxed IRA distribution), a required minimum distribution taken short (Form 5329,
Part IX: asked of someone who reached 73 by the end of the year before, with a Form 1099-R or traditional IRA
contributions), taxable scholarships or grants, which paid for room, board or other costs or went to someone not
working toward a degree (Schedule 1, line 8r: asked where box 5 of the Forms 1098-T is more than box 1), mortgage interest on a loan someone else (not a spouse
you file jointly with) was also liable for and paid, or on mortgages over the home's fair market value (both asked
with a Form 1098), a spouse who was a full-time student or disabled on Form 2441's line 19 when you file separately
with dependent care benefits (asked on Credits), a Canadian employer's wages for days worked in the United States
(asked where Form 1116 or Form 2555 takes the Canadian wages), sales on a 1099-B of someone living outside the United
States, an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year (asked
on Credits of each adult of a return with Form 1116) and a net loss from U.S. sources with Form 1116 (both on its line
16; from 2026, cash gifts deducted on Form 1040 line 12f make one when they are larger than what is left of the U.S.
income), the additional foreign tax credit the treaty gives a U.S. citizen living in Canada for Canada's tax on U.S. interest
and dividends (Pub. 514's worksheet), a business loss, a
household employee (Schedule H), other income (unemployment,
rent, alimony and the like: asked on Income), sales that need Form 8949 (among them a 1099-B with box 2's Ordinary,
box 3's Collectibles or QOF, or box 7 checked, and shares from an employer plan or a sale on a 1099-B that needs a
correction the 1099-B doesn't make), an investment in a qualified opportunity fund (Form 8997, with Form 8949), sales
and exchanges not on a broker's 1099-B (real estate, a home with a Form 1099-S or a gain you can't exclude in full,
collectibles and other personal items, business property on Form 4797, installment sales on Form 6252, like-kind
exchanges on Form 8824, a fund's undistributed gain on Form 2439, a gain on property destroyed, stolen or condemned,
on Form 4684 for a casualty or theft), a loan you made or a stock or bond you owned that became worthless (Form 8949),
futures and other section 1256 contracts (Form 6781, a 1099-B's boxes 8 to 11), the 28% and section 1250 rates (the Schedule D
Tax Worksheet), foreign tax on Forms 1099 over $300 without Canadian tax (Form 1116 is prepared only for Canadian tax),
Canadian pensions, RRSP and RRIF withdrawals, CPP and OAS, Canadian mutual funds (Form 8621), self-employment abroad,
income from a country other than Canada, a foreign employer's pay for work done in the United States, foreign funds and
10% of a foreign company, Canada's tax above the treaty's rate, itemized deductions with Form 1116, a qualifying period of part of the year for
Form 2555, pay as an employee of the U.S. Government excluded on Form 2555, the exclusion on a return with a qualified
tips or overtime deduction, foreign tax on Forms 1099 with Canadian income or other income from outside the United
States (Form 1116), a 1099-R code other than those above or a taxable amount the payer
didn't figure, social security benefits repaid in the year more than those paid (Form SSA-1099, box 4 over box 3),
qualified dividends more than the ordinary dividends on Forms 1099-DIV (box 1b over box 1a), preparing Form 8606 for
nondeductible IRA contributions (Finish names it, with the amount) and a traditional IRA distribution in a year with
them, IRA contributions over the limit, traditional or Roth (an excess contribution, Form 5329: the return says so, with
the amount), Roth IRA contributions with a modified AGI over the start of the Roth phase-out (a reduced Roth limit,
Pub. 590-A Worksheet 2-2), the earnings taken out with a contribution (income for the year it was made in,
and under 59½ on Form 5329 with exception 21), a
conversion to a Roth IRA (Form 8606, Part II: Income asks about it where an IRA's 1099-R has code 2 or 7, and Finish
names that part to attach), the statement Form 1040's instructions ask for when an IRA paid money directly into an
employer's plan (code G on the IRA's 1099-R: Finish names it), an exception to the 10% tax (Form 5329), HSA coverage for
part of the year or coverage that changed between self-only and family, HSA contributions over the limit, by someone
who wasn't eligible in any month of 2025 or by someone who can be claimed as a dependent (an excess contribution, Form
5329), HSA money not spent on qualified medical expenses,
the HSA cases Deductions asks about together (box 12, code W, with another year's contributions, money moved from an
IRA, excess contributions from earlier years, a failed testing period), contributions to an Archer MSA with an HSA (Form
8889, line 4, and Form 8853), medical expenses paid from an HSA that Schedule A doesn't count when California
itemizes with them, or where California's limit on itemized deductions takes them two ways, mortgage interest on more
than $750,000 of debt ($375,000 filing separately, or as head of household only because your spouse was a nonresident
alien), noncash gifts over $500 (Form 8283), gifts
to charity over 60% of AGI in cash or 20% otherwise, which may be limited and carried over (a 2025 return with an AGI
below zero stops there even with no gifts, as each limit is then below zero), and the
alternative minimum tax of someone married filing separately whose alternative minimum taxable income is over $900,350
(Form 6251 then adds part of the exemption back on line 4), the alternative minimum tax foreign tax credit with Form 1116
when Form 6251 line 7 is more than line 10 (a Form 1116 for the AMT), and the alternative minimum tax with the exclusion
on Form 2555. The app says so when one of them applies, instead of giving
a wrong amount. A finished US return downloads as one PDF: the
IRS's Form 1040 and the schedules and forms it uses (Schedules 1, 1-A, 2, 3, A, C, D, SE, 8812 and EIC, and Forms 1116,
2441, 6251, 2555, 8863, 8889, 8995, 8959 and 8960), filled in, then a worksheet. Schedule B (more than $1,500 of interest or
dividends, or a financial account outside the United States) is named on the worksheet for you to fill in.

Taxi also asks, where the answer changes the return, so it can say what it doesn't do yet. A return for someone who has
died, in the year or after it but before it was filed, isn't prepared. Marketplace coverage (Form 1095-A) with advance
payments of the premium tax credit needs Form 8962, which Taxi doesn't prepare; without them, the return doesn't claim
the credit, says so, and prints. The digital-asset question on page 1 of Form 1040 is asked, and printed: a sale or
other disposal, and income such as staking or mining, aren't worked out yet; a gift names Form 709. Other income
(unemployment, rent, alimony and the like, and work income without a W-2, such as a household employee's wages, tips
not reported to an employer, Form 8919 wages or strike benefits, and a taxable scholarship, fellowship grant or stipend
not on a W-2, and railroad retirement benefits on a Form RRB-1099 or RRB-1099-R) keeps the return from printing until
Taxi works it out. Finish and the worksheet of every US return name the credits it doesn't claim yet (the residential
clean energy credit, the general business credit, the credit for prior year minimum tax, the adoption credit, the credit
for the elderly or disabled, the clean vehicle credits, the mortgage interest credit, the District of Columbia
first-time homebuyer credit, the credit for federal tax on fuels, and the other credits of Schedule 3, lines 6 and 13);
a credit left out makes the tax higher, never lower, so the return still prints.
Where a W-2 shows them, Income asks whether your elective deferrals (box 12 codes D, E, F, G, S, AA, BB and EE, when
they add up to more than the lowest plan limit and aren't all designated Roth contributions) were more than your plan's
limit, and whether your moving expenses
differ from code P; with W-2 wages or a business, whether you received Medicaid waiver payments for caring for someone
who lived in your home with you; with W-2 wages, whether some were for work you did as an inmate in a penal
institution; with a plan's Form 1099-R with code 3, whether you hadn't reached your employer's minimum retirement age;
with a business, whether some of its income is notary public fees; Deductions,
wherever Form
8995 applies, whether last year's Form 8995 carried a loss forward, with itemized deductions, whether you have a
Schedule A item Taxi doesn't take (general sales taxes instead of income taxes, points not on a Form 1098, investment
interest, gifts carried over from an earlier year, a casualty or theft loss, or another itemized deduction, a net
qualified disaster loss added to the standard deduction included), and with car loan interest that another car's could
raise, whether you also paid interest on a loan for another car that qualifies; and Credits, whether you owe another tax listed on
Schedule 2. A Yes to any of them keeps the return from printing
until Taxi works it out. Credits also asks, for each of the earned income credit, the child tax credits (with the credit
for other dependents) and the American opportunity credit the return claims, whether the IRS reduced or disallowed it
for an earlier year, other than for a math or clerical error, by a decision final before you file; after a yes, a ban
the IRS has told you of keeps the return from printing, and otherwise Finish names Form 8862 with that credit's part,
unless the IRS allowed the credit again after Form 8862 (or other documents) and it hasn't been reduced or disallowed again since (other than for a
math or clerical error), or, for the earned income credit without a qualifying child, a child was the only reason before. Filing jointly, each spouse answers for their own. A W-2 with wages
reported to another state names that state's nonresident return as one you may need, or says what an agreement between
the two states means; for a state you lived in for part of the year, it names that state's part-year resident return instead. Without such a W-2, Finish also names each state you said you lived in before the December 31 one whose return Taxi didn't prepare, with the days you lived there: you may have to file its part-year resident return. Someone without a social security number valid for employment says which number the IRS knows them
by instead, never the number: Taxi names Form W-7 for each person applying for an ITIN or renewing one, with the ITIN
Operation's address instead of the usual one, and the credit for other dependents, the child tax credit and the
education credits follow the numbers each needs. An ITIN applied for with Form W-7 sent with the return asks when the
return is mailed, only where a credit that needs the number by the due date rests on it: mailed after the due date
(with extensions), it no longer counts for the credit for other dependents, the child tax credit on a joint return or,
for 2025, the education credits, and Finish says so; a deadline postponed for a disaster or a combat zone isn't worked
out, as the sources don't say whether it moves that date. A number issued after the due date, and not applied for by
then, is an answer of its own: it goes on the return, and counts for head of household, a qualifying surviving spouse
and the credit for child care, but not for those credits; a 2025 lifetime learning credit lost only to the date says
how the Code and the Instructions for Form 8863 differ, so you can claim it yourself knowingly. Form W-7 for a
dependant goes only with a benefit the return claims for them (head of household, a qualifying surviving spouse, the
credit for child care, the credit for other dependents or, for 2025, the American opportunity credit); without one,
Finish says why, and a dependant applying for an ITIN isn't listed on Form 1040 (one renewing keeps the ITIN already issued). A dependant's lifetime learning credit that rests on an ITIN applied for
or renewed with the return, when the return claims nothing else for them (such as the credit for other dependents or
head of household status), isn't worked out: the IRS issues a dependant's ITIN only for such a benefit, so Taxi says so.
A relative who is an aunt, uncle, in-law, cousin or other relative, a grandchild, niece, nephew or other descendant, or a
parent, grandparent or stepparent, is asked how they are related where it decides: a cousin, a great-aunt or
great-uncle, an aunt's or uncle's husband or wife, a sibling's grandchild who isn't your qualifying child, a
step-grandparent or a foster parent is a dependent only after living with you all year, and never makes you head of
household.
Someone with tips or overtime is asked whether some of their tips as an employee weren't reported to their employer:
those are income on Form 1040, line 1c, with Form 4137 for cash and charge tips of $20 or more in a month, which Taxi
doesn't prepare yet, so the return says so. A business's tips are part of its income, not these.

**A US return printed earlier, with the help this change corrects.** Taxi's question help used to leave out that
property tax paid to another country isn't deductible, that premiums taken from pay before tax aren't medical expenses
and long-term care premiums are limited by age, that only tips in your income count, that the capital loss carryover is
the Capital Loss Carryover Worksheet's (line 8 and 13, worked from the year before's return, not that return's Schedule D
lines 6 and 14), which dividends in box 1b aren't qualified, and that joint estimated tax is divided between separate
returns as the spouses agree (or, if they can't agree, in proportion to each one's tax on the separate returns). Nor did
Taxi stop at tips not reported to an employer (Form 1040, line 1c, and Form 4137), a Form 1099-DIV whose box 1b is
more than box 1a, or a Form SSA-1099 whose box 4 is more than box 3 (box 5 typed without its parentheses was taxed).
If you printed a US return before this changed and one of these applies to you, check that answer or slip and print it
again; for tips not reported, or benefits repaid over those paid, Taxi now says so and doesn't print the return. A
return already filed is corrected with Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return printed earlier.** Taxi used to count every age from the birthday, so it counted someone born on
January 1 a year too young for the tests that count from the day before ("Ages" in
[The US federal return](/docs/taxi/tax-basics#the-us-federal-return)). If you printed a 2025 US return before this
changed and you or your spouse was born on January 1, or someone 65 or older on it has no valid social security number,
print it again and compare. Print it again too if you itemized and a 1099-INT, 1099-DIV, 1099-NEC or 1099-R showed
state or local tax withheld, if you and your spouse both had an HSA and either had family coverage, if you had $1,000
more at 55 or older without being married with family coverage (that $1,000 is now on line 3 of Form 8889), or if you
filed a joint New York return with more than $5,000 of 529 contributions from one of you: Taxi now works these out as
described here. If you had added the tax withheld on one of those 1099s yourself to the state and local income tax you
paid (Deductions), take it out there first, or it counts twice: the return warns you. Leave in what other forms
withheld, such as a 1099-G: Taxi doesn't count it for you. If you took money out of an HSA in 2025, add the HSA on
Deductions if it isn't on your return (Taxi used to ask only about money you put in yourself), say what you took out,
then print it again: Form 8889 now has Part II.

**A 2025 US return printed earlier with IRA or workplace retirement savings.** Taxi used to leave out the saver's
credit (Form 8880, Schedule 3 line 4): a return with traditional or Roth IRA contributions, an ABLE account or a
401(k), 403(b) or similar plan at work, and adjusted gross income of $39,500 or less ($59,250 head of household,
$79,000 filing jointly), could show more tax than it should. Print it again: Schedule 3 lines 4 and 8 and Form 1040
lines 20 to 24 can change, the child tax credit can move to the additional child tax credit, and Finish names Form 8880
to attach. If you already mailed it, a return already filed is corrected with Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return with an education credit printed earlier.** Taxi used to give the education credits (Form 8863) for
a student with no social security number, ITIN or ATIN, the American opportunity credit when you, or your spouse filing
jointly, had neither a social security number nor an ITIN, and a dependant's education credit on the return of someone
who can be claimed as a dependent. None of these is allowed: such a return claimed too much. If you printed a 2025 US
return with Form 8863 before this changed and any of these was yours, print it again: Form 8863, Schedule 3 line 3 and
Form 1040 line 29 can be lower or gone, and the refund smaller. If you already mailed it, a return already filed is
corrected with Form 1040-X, which Taxi doesn't prepare.

**A US return printed earlier with a step-grandparent or a foster parent as a dependant.** Taxi used to count a
step-grandparent or a foster parent, answered as a parent, grandparent or stepparent, as a relative who doesn't have to
live with you: as your dependent after living with you less than all year, and as making you head of household, even
after living with you all year; for the credit for child care, such a person who can't care for themselves counted
without living with you all year too. A return where that made them your dependent or your qualifying person for the
credit for child care, or made you head of household, claimed too much. If you printed a 2025 or 2026 US return before
this changed with a parent, grandparent or stepparent as a dependant, answer the new question on their card where
Personal info asks it (how they are related to you) and print it again: for a step-grandparent or a foster parent, the
filing status, the credit for other dependents, the credit for child care and the refund or amount owed can change, and
so can the state returns that count your federal dependents. If you already mailed it, a return already filed is
corrected with Form 1040-X, which Taxi doesn't prepare.

**A US return printed earlier with an ITIN applied for, a number issued late, or a relative who didn't live with you all
year.** Taxi used to count an ITIN applied for with Form W-7 for the credit for other dependents, the child tax credit
on a joint return and, for 2025, the education credits, however late the return was mailed; it had no answer for a
number issued after the due date; it sent Form W-7 for a dependant the return claimed no benefit for; and it counted a
cousin, a great-aunt or great-uncle, an aunt's or uncle's husband or wife, a sibling's grandchild, a stepsibling's child
or grandchild, or another such relative who didn't live with you all year and wasn't your qualifying child as your
dependent, and made you head of household through any of them who wasn't your qualifying child, even one who lived
with you all year. Such a return claimed too much. If you printed a 2025 or 2026 US return before this changed and one of these was yours, answer the new questions on Personal info and print it again: the credit for
other dependents, the child tax credit, the education credits and the filing status can change, and Form W-7 for a
dependant can be gone. If you already mailed it, a return already filed is corrected with Form 1040-X, which Taxi
doesn't prepare.

**A US return printed earlier by someone who can be claimed as a dependent, with a dependant.** Taxi used to let no one
who can be claimed as a dependent claim a dependant, even when the person who can claim them needn't file and files no
return, or one only to get back tax withheld or estimated tax paid. Such a return claimed too little: the child tax
credit, the credit for other dependents, head of household, the care and education credits for a dependant, and, where
the state follows the federal dependents, the state return's exemptions and credits for dependents. If you printed a 2025 or 2026 US return before this changed and
someone can claim you, answer the new question on Personal info and print it again. If you already mailed it, a return
already filed is corrected with Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return with child care printed earlier, with a qualifying person who had no number, a student spouse or a
child born on January 1, 2012.** Taxi used to count for the care credit a qualifying person with no social security
number, ITIN or ATIN, a spouse who was a full-time student in fewer than 5 months as earning $250 ($500) a month, and a
child born on January 1, 2012 as under 13 in 2025: such a return claimed too much. If you printed a 2025 US return
with Form 2441 before this changed and any of these was yours, answer the new questions on Personal info and print it
again: the care credit (Form 2441, Schedule 3 line 2), New York's Form IT-216 and California's form FTB 3506 can be
lower or gone. If you already mailed it, a return already filed is corrected with Form 1040-X (and New York's Form
IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't prepare.

**A 2025 US return with tips from your own business, printed earlier.** Taxi used to deduct tips received in your own
business as an employee's tips (Schedule 1-A, line 4c), without the limit of the business's net income (line 5), and
left them in the business's qualified business income (Form 8995), so the deduction could be too large and the tax too
low. If you printed such a 2025 return, move those tips from the employee's tips to the business's tips on the tips
card, and print it again. If you already mailed it, a return already filed is corrected with Form 1040-X, which Taxi
doesn't prepare.

**A 2025 US return with care, education or an HSA, printed earlier.** The help of these questions used to leave out
what the credits and deductions don't count, or count: summer school, tutoring, transportation, child support and the
rest of what isn't care (above); that books count for the lifetime learning credit only if paid to the school, and that
refunds reduce the education expenses (those not already out of box 1 of the Forms 1098-T less boxes 5 and 10, above);
and HSA contributions someone else made for you. If you printed a 2025 US return
before this changed and counted care or education expenses these credits don't count, take them out, print it again and
compare: the care credit (Form 2441) or the education credit (Form 8863) may have been too high and, with dependent care
benefits from your employer (box 10 of your W-2), the benefits taxed on Form 1040 line 1e too low. If someone else put
money into your HSA for 2025 and you left it out, add it, print it again and compare: the HSA deduction (Form 8889, line
13) may have been too low. If you already mailed it and it differs, a return already filed is corrected with Form 1040-X
(and New York's Form IT-201-X, or California's Form 540 with Schedule X, when it changes them), which Taxi doesn't
prepare. An education expense refunded after you filed is different: it doesn't change that return, and the part of the
credit it undoes is added to the tax of the year you received the refund (Form 1040, line 16, "ECR"), which Taxi doesn't
work out yet.

**A 2025 US return of a married head of household with an HSA and family coverage, printed earlier.** Taxi used to ask
whether your spouse has an HSA of their own only when you filed separately, so a married person filing as head of
household, living apart from their spouse or with a spouse who is a nonresident alien, in the United States or abroad,
kept their own coverage's whole HSA limit on Form 8889, and had the $1,000 at 55 or older on line 3 instead of line 7.
Spouses who can both contribute share the family limit whatever their filing status. If you printed a 2025 US return as
head of household while married, with an HSA, and you or your spouse had family coverage, check Deductions (with only
your return here, answer the questions about your spouse's HSA) and print it again: Form 8889's lines 1, 3, 6, 7 and 8
can change, and if what went into your HSA is more than your share, the return now says it's an excess contribution
(Form 5329), which Taxi doesn't work out, instead of deducting it. Deductions now also asks everyone with an HSA about
contributions to an Archer MSA (line 4): a return saved before has that question left to answer, and with a Yes it isn't
worked out. If you already mailed it and your HSA deduction (Schedule 1, line 13) was more than your share, a return
already filed is corrected with Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return filed separately with a high income, printed earlier.** Taxi used to work out the alternative
minimum tax of a married person filing separately with alternative minimum taxable income over $900,350 (Form 6251,
line 4) without adding back the part of the exemption the IRS's instructions for that line add back, so it could be too
low, or none where some was due. Taxi now says it doesn't work this case out. If you printed such a 2025 return, check
Form 6251 line 4 against the IRS's Instructions for Form 6251; if you already mailed it, a return already filed is
corrected with Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return with the net investment income tax, printed earlier.** Taxi used to take nothing off your investment
income on Form 8960 line 9b, so a 2025 return that itemized state or local income tax and owed the net investment
income tax could have paid too much of it. If you printed such a return before this changed, print it again: Form 8960 now
fills in lines 9b, 9d and 11, and its lines 12 and 17, Schedule 2 line 12 and the tax can be lower. If you already mailed it, a return already filed is corrected with
Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return with child care printed earlier.** Taxi used to count care paid through a dependent care account in
New York's Form IT-216 line 3 and in each person's amount on line 2 of Form 2441, to leave out 2024 benefits used in
2025's grace period when your W-2s had no box 10, and to leave out a child 13 or under who can't care for themselves
when you could be claimed as someone else's dependent. If you printed a 2025 return before this changed and you had
dependent care benefits (box 10 of a W-2), 2024 benefits used in 2025's grace period, or a child who can't care for
themselves while you could be claimed, answer the new questions on each person's card and print it again, even if it had
no Form 2441 then: the care credit (Form 2441, Schedule 3 line 2), your income (Form 1040, line 1e), New York's credits
on Form IT-216 (lines 14, 24 and 25, and line 64 of Form IT-201) and California's on FTB 3506 can change. If you already
mailed it and they differ, a return already filed is corrected with Form 1040-X (and New York's Form IT-201-X, or
California's Form 540 with Schedule X), which Taxi doesn't prepare.

**A 2025 US return with a parent or a child living elsewhere, printed earlier.** Taxi used to make you head of household
through a parent who didn't live with you whenever you paid over half the cost of your own home, for a grandparent or
stepparent too, instead of only through your father or mother when you paid over half the cost of their home; to count
as your dependent someone who lived more than half the year with another person who could count them as a qualifying
child, such as a child who lived mostly with their other parent; and to give the child tax credit, or the credit for
other dependents, to a parent who had released their child to the other parent on Form 8332. A child released to you got
at most the credit for other dependents, never the child tax credit. If you printed a 2025 US return before this changed
with a parent, grandparent or stepparent who lived with you half the year or less, a dependant who lived with you half
the year or less, an aunt, uncle, cousin, in-law or other relative, or an unrelated dependant, or if you released your
child to their other parent, answer the new questions on each dependant's card and print it again: the filing status,
the credits on lines 19 and 28 of Form 1040, and the refund or amount owed can change, and so can the New York and
California returns, which count your federal dependents. Answers saved before keep the months you entered, and the new
questions don't change them: if a dependant died in 2025, check their months, counting only the part of 2025 they were
alive (12 if your home was theirs all of that time, 7 if it was theirs more than half of that time, and otherwise the
months they lived with you, or 0 for a child also born in 2025). A grandparent or stepparent who didn't legally adopt
you and lived with you until they died makes you head of household only when their months say so. If you already mailed
it and the amounts differ, a return already filed is corrected with Form 1040-X (and New York's Form IT-201-X, or
California's Form 540 with Schedule X), which Taxi doesn't prepare.

**A 2025 US return with income from abroad, printed earlier.** Taxi used to take foreign tax on Forms 1099-DIV and
1099-INT of $300 or less ($600 jointly) as a credit without Form 1116 even when you, or your spouse filing jointly, had
Canadian wages, a W-2's wages for work in Canada, or interest or dividends paid in Canada, or other income from outside
the United States; to exclude wages on Form 2555 without asking whether they were pay as an employee of the U.S.
Government, which can't be excluded; to take the exclusion together with a qualified tips or overtime deduction
(Schedule 1-A); and to start the net investment income tax at $200,000 of modified AGI for a head of household married to
a nonresident alien, where it starts at $125,000. If you printed a 2025 US return before this changed and any of these
was yours, answer the new questions on Income and print it again. For the first three, Taxi now says it doesn't work the
return out (with only U.S. Government pay from work in Canada, answer No to excluding it: the return is worked out
without the exclusion, and the tax can be higher). For the last, Form 8960 line 14 is now $125,000, so the net investment
income tax (Schedule 2, line 12) and the total tax can be higher. If you already mailed it, a return already filed is corrected with Form 1040-X, which Taxi doesn't prepare.

**A 2025 US return with a direct rollover to a Roth IRA, printed earlier.** Taxi used to leave box 2a of a Form 1099-R
with code G in box 7 off Form 1040 lines 4b and 5b, so a direct rollover from a 401(k), 403(b) or other plan to a Roth
IRA, an in-plan Roth rollover, or employer contributions made Roth, went untaxed. Taxi now counts box 2a of a code G
form (0 for a direct rollover to another plan or a traditional IRA), and refuses one without box 2a until you enter it
at Confirm. If you printed a 2025 US return with such a form before this changed, print it again: lines 4b or 5b, your
AGI, the tax and the amount owed can be higher (there is still no 10% additional tax on it). A New York return carries
it on line 9 or 10, but not in the pension and annuity exclusion on line 29, and subtracts on line 26 a rollover to a
Roth IRA from a government plan whose pension New York subtracts on line 26 (of New York State or a New York local
government, certain New York public authorities, the federal government, a U.S. territory or possession, or the
District of Columbia; not a 457 plan). If you already mailed it, a return already filed is corrected with Form 1040-X (and New York's Form IT-201-X, or California's Form 540 with Schedule X), which Taxi
doesn't prepare.

**A 2025 US return with Form 1116 or Form 2555 (income from abroad), printed earlier.** Taxi used to take the
alternative minimum tax foreign tax credit (Form 6251, line 8) of a return with Form 1116 as the credit of Schedule 3,
line 1, which only the credit without Form 1116 is, and to work out Form 6251 line 7 of a return with Form 2555 without
the Foreign Earned Income Tax Worksheet of the IRS's Instructions for Form 6251. Either could leave out an alternative
minimum tax that was due: Taxi printed such a return only with no alternative minimum tax, and without Form 6251. Taxi
now says it doesn't work out a return with Form 1116 whose Form 6251 line 7 is more than line 10, or the exclusion with
an alternative minimum tax to pay. If you printed a 2025 US return with Form 1116 or Form 2555 before this changed, open
it again: if it now says so, fill in Form 6251 by the IRS's Instructions for Form 6251 (lines 7 and 8) to see whether an
alternative minimum tax is due. If you already mailed it, a return already filed is corrected with Form 1040-X, which
Taxi doesn't prepare.

**A 2025 US return printed earlier with a filing status Taxi refused.** Taxi used to refuse head of household to a married
person who lived apart from their spouse all of the last 6 months of the year with their child, and, in the United
States, to a person whose spouse was a nonresident alien; to a person whose stepchild or other dependant lived in Canada
or Mexico; and to a person someone else can claim, living with their own child. It refused qualifying surviving spouse
when the child had too much income or filed a joint return, or the widow or widower could be claimed. It also gave a
married head of household who didn't live apart from their spouse the credit for child care, and excluded their
dependent care benefits up to $5,000 instead of up to their spouse's earned income and $2,500. And it gave head of
household through a parent or another relative, and qualifying surviving spouse, when that person or child had no SSN,
ITIN or ATIN and none was applied for, or when the widow or widower couldn't have filed jointly for the year their
spouse died, and it listed a dependant with no number and none applied for in Form 1040's Dependents. If you printed a
2025 US return before this changed in any of these situations, answer the new questions (whether a dependant lives in
Canada or Mexico, whether a child was married, whether you could have filed jointly for the year your spouse died,
whether your spouse was a nonresident alien, whether you lived apart from your spouse all of the last 6 months of the
year, whether you paid over half the cost of your home) and print it again: the filing status, the standard deduction, the tax, the credits and the refund or amount owed can
change, and a New York return of a married head of household with care isn't prepared until the rule New York applies is
settled. If you already mailed it and they differ, a return already filed is corrected with Form 1040-X (and New York's
Form IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't prepare.

**A 2025 US return of a married head of household with the senior, tips or overtime deduction or an education credit,
printed earlier.** Taxi used to give the enhanced deduction for seniors, the qualified tips deduction (an employee's
tips and a business's) and the qualified overtime deduction (Schedule 1-A), and the education credits (the American
opportunity and lifetime learning credits, Form 8863), to a married person filing as head of household because their
spouse was a nonresident alien. A married person gets these deductions and credits only on a joint return, and being
considered unmarried because of a nonresident-alien spouse is for head of household only, so such a return deducted or
credited too much and its tax could be too low. A married head of household who lived apart from their spouse all of the
last 6 months of 2025, paid over half the cost of their home, and whose child, whom they can claim or released to their
other parent, lived there more than half the year still gets the deductions, whether or not the spouse was a nonresident
alien, and the education credits only if the spouse wasn't (next paragraph). If
you printed a 2025 US return as head of household married to a nonresident alien, with the deduction for seniors (65 or
older), qualified tips, qualified overtime or an education credit, check it: answer on Personal info whether you lived
apart from your spouse all of the last 6 months of 2025 if it asks, and print it again. Schedule 1-A, Form 1040 line
13b, Form 8863, Schedule 3 line 3, Form 1040 line 29, the tax and the refund or amount owed can change, and with tips
from your own business Form 8995 too. If you already mailed it, a return already filed is corrected with Form 1040-X,
which Taxi doesn't prepare.

**A 2025 US return of a head of household married to a nonresident alien, with itemized deductions, a capital loss, the
alternative minimum tax or an education credit, printed earlier.** Where the law gives a married person filing a
separate return limits of their own, Taxi used to give a married person filing as head of household only because their
spouse was a nonresident alien head of household's instead: the limit on state and local taxes ($20,000 for 2025,
reduced from $250,000 of modified AGI, where head of household's is $40,000 from $500,000), the capital loss deducted
($1,500, not $3,000), the mortgage debt whose interest is deducted ($375,000, not $750,000) and the alternative minimum
tax's 26% band ($119,550, not $239,100). It also gave the education credits to a head of household who lived apart from
a nonresident-alien spouse with their child, where the instructions for Form 8863 allow none when the spouse was a
nonresident alien at any time in the year. Such a return could deduct or credit too much, and its tax be too low. If you
printed a 2025 US return as head of household married to a nonresident alien, check it if it has state and local taxes
over $5,000 or mortgage interest on more than $375,000 of debt on Schedule A, a capital loss over $1,500 (and so the loss
you carry over to 2026), or the alternative minimum tax or none with alternative minimum taxable income (Form 6251, line
4, with Form 2555 the income it excludes added) over $207,650 (the $88,100 exemption and the separate return's $119,550
band), where the narrower band can add it, unless you lived apart from your spouse all of the last 6 months
of 2025, paid over half the cost of your home and your child lived there more than half the year; and if it has an
education credit, check it whether or not you lived apart. Answer on Personal info whether you lived apart from your
spouse if it asks, and print it again: Schedule A, Schedule D, Form 6251, Form 8863, Schedule 3 line 3, Form 1040 line
29, the tax and the refund or amount owed can change. With mortgage debt over $375,000, Taxi now says the interest is
limited with Pub. 936, which it doesn't work out. If you already mailed it, a return already filed is corrected with Form
1040-X, which Taxi doesn't prepare.

**A US return printed earlier, married and not filing jointly, whose spouse itemized on their own return.** Taxi used to
give the standard deduction to two returns that get none when the spouse itemizes (IRC 63(c)(6)(A)), so their tax could
be too low: a 2025 or 2026 return of a head of household married to a nonresident alien, or filed separately with one,
whose spouse filed Form 1040-NR (or a dual-status return) and itemized deductions on its Schedule A, as Taxi didn't ask;
and, with both of your returns prepared here, the return of the one of you filing separately when the other, a head of
household living apart, itemized. Taxi also used to make a 2026 return filed separately whose spouse itemizes itemize
even when line 12f's cash gifts, which go with not itemizing, came to more than Schedule A, so its tax could be too high.
If one of these was yours and the return isn't filed yet, answer on Personal info whether your spouse itemizes on their
own U.S. return if it asks, and print it again; with both of your returns here, print both again, as Taxi now also works
out whether the head of household itemizing costs the two of you less. Form 1040 lines 12b, 12e and 12f, Schedule A,
the state return's deduction, the tax and the refund or amount owed can change. A return already filed is corrected
with Form 1040-X, which Taxi doesn't prepare. Where a return took a standard deduction it didn't have, its standard
deduction is corrected to zero. Whether a return itemizes can also be changed after it is filed (Pub. 501, Changing
your mind). But when your spouse filed a separate return, the change is allowed only if your spouse makes a consistent
change on their own return and the two of you file a written consent to the assessment of any additional tax
attributable to it (IRC 63(e)(3); Treas. Reg. 1.63-1(c)). A change that claims a refund must still be made in time,
generally within 3 years after the return was filed or 2 years after the tax was paid, whichever is later (Treas. Reg.
1.63-1(b); IRC 6511). With both of your returns here, where the head of household itemized and the spouse filing
separately took the standard deduction, compare the two returns Taxi now works out: they show whether the head of
household taking the standard deduction instead costs the two of you less. Whether a head of household living apart
needs the other spouse's consent to change after filing isn't settled, so ask the IRS before amending that way.

**Form 2441's line 2 and New York's Form IT-216 line 3, printed earlier.** Taxi used to list on these lines only the
people with care paid, in the order Profile lists them (children before other dependants, the oldest first), three at
most on Form IT-216 with no mark in column D, and to
leave out of Form IT-216 anyone past the third, without a sheet. They now list every qualifying person in the forms'
order and format (above, and under New York below). Print a 2025 US return again if you printed it before this changed
and its Form 2441 or Form IT-216 had any of these: a qualifying person with no care paid; more than three qualifying
persons; on Form IT-216, a person who can't care for themselves, or two or more people not listed youngest first; or,
when you could be claimed as someone else's dependent, a child listed who can care for themselves and wasn't counted. The credits and every amount stay the same:
only the lists, and the sheet or statement for the people past the form's rows, change.

**A 2025 US return with an IRA contribution or student loan interest, printed earlier.** Taxi used to leave social
security benefits out of the modified AGI of the IRA phase-out, so someone covered by a retirement plan at work could
deduct too much (and had the deduction refused when their other income was already over the start of the phase-out); to
give the spousal IRA limit to the spouse who earns more too; and to deny the student loan interest deduction to someone
who could be claimed as a dependent but wasn't. If you printed a 2025 US return before this changed, check it again: the
IRA deduction (Schedule 1, line 20), the student loan interest deduction (line 21), the taxable social security benefits
(Form 1040, line 6b) and the refund or amount owed can change. Deductions now also asks about Roth IRA contributions,
even if you said No about a traditional IRA, and Personal info whether someone claims you as a dependent when someone
can and you paid student loan interest: the return isn't finished until you answer. Finish now names Form 8606 for
traditional IRA contributions you can't deduct, and the return says it isn't worked out, and doesn't print, when IRA
contributions are over the limit (traditional or Roth), when there are Roth IRA contributions with a modified AGI over
the start of the Roth phase-out, or when a traditional IRA distribution comes in a year with nondeductible
contributions. If you already mailed it and the amounts differ, a return already filed is corrected with Form 1040-X
(and New York's Form IT-201-X, or California's Form 540 with Schedule X, when it changes them), which Taxi doesn't
prepare.

**A 2025 US return with the earned income credit or a child adopted or placed in the year, printed earlier.** Taxi used
to count as a qualifying child a brother, sister or other relative who wasn't younger than you (or your spouse filing
jointly) and wasn't permanently and totally disabled, for the earned income credit, head of household, the child tax
credit and the credit for child care; to refuse the earned income credit to anyone who could be claimed as a dependent,
a parent with their own qualifying child too; to give it to someone who could be another person's qualifying child, such
as a student living with a parent; to give nothing to a filer whose only qualifying children had no valid social
security number, where the credit for no qualifying child applies, unless they met that credit's own tests (25 to 64, a
main home in the United States, not someone's dependent, and not married filing separately or as head of household), and
then to leave off Schedule EIC; to give the credit with a qualifying child to someone filing separately or as head of
household who lived apart from a spouse who was a nonresident alien (Taxi now follows the Form 1040 instructions there,
and Finish says that the law may allow it); to give nothing to a married person filing separately under a written
separation agreement who shared a home with their spouse in the last 6 months, or on a joint return with a qualifying
child when one spouse's main home was outside the United States; to leave out a child adopted, or placed with you for
adoption or as a foster child, during the year who lived with you more than half the time since but under 7 months (for
head of household and the credits too), and, for a qualifying surviving spouse, one who lived with you the entire time
since; to leave line 27c blank where the line 27a instructions say to check it; and, for someone living outside the
United States on December 31, to count a child's months with them abroad. If you printed a 2025 US return before this
changed and any of these was yours, answer the new questions on Personal info and print it again: the filing status, the
credits on lines 19, 27a and 28 of Form 1040, Schedule EIC and line 27c, and the refund or amount owed can change, and
so can the New York and California returns. If you already mailed it and the amounts differ, a return already filed is
corrected with Form 1040-X (and New York's Form IT-201-X, or California's Form 540 with Schedule X), which Taxi doesn't
prepare.

### California

For a person who lived in California all year, Taxi also prepares Form 540, from the federal return:

- Schedule CA (540): what California taxes differently. It subtracts social security benefits and interest on U.S.
  savings bonds and Treasury obligations. It adds the tax-exempt interest California taxes: you say how much of yours it
  doesn't tax (from bonds of California or its cities, counties and districts, or of Puerto Rico, Guam, the U.S. Virgin
  Islands, the Northern Mariana Islands or American Samoa, whose bonds issued after October 16, 2004 and industrial
  development bonds no state may tax, and a fund's part from them or U.S. obligations when at least half of its assets
  were in them at the end of each quarter), and the rest is added, other states' bonds and American Samoa's other bonds
  issued before October 17, 2004 included. The worksheet asks you to check an answer given before Taxi asked about
  American Samoa's bonds. It also adds the health savings account: the HSA deduction, your employer's contributions and what the HSA
  earned. Itemized deductions leave out the state income tax and have no $40,000 limit. They add real estate taxes paid
  to another country, which the federal return doesn't deduct and California does (line 6, column C, asked on
  Deductions of whoever itemizes; Schedule P's line 3 adds them back for the alternative minimum tax). Taxi used to
  leave them out: print a California return that has them again. The 2025 Schedule CA Taxi prints leaves them off line
  6 and line 7, column C, though line 17, column C, includes them: write them there before you sign. As California doesn't treat an
  HSA as tax-free, they also take the medical expenses paid with HSA money: with your other medical expenses, over the
  same 7.5% of federal AGI (line 4, column C; Schedule P's line 2 keeps the federal amount). Only those Schedule A
  counts: not medicine bought without a prescription (other than insulin), menstrual products, or care paid in an
  earlier year. When California itemizes and they add to its medical deduction, Deductions asks whether all of them
  count.
- The California standard deduction ($5,706, or $11,412 jointly or as head of household), or itemized deductions when
  they are larger, whatever the federal return does; when only California itemizes, federal Schedule A is printed with
  the federal forms, and Finish says to attach a copy to Form 540, as FTB asks. Both are limited over $252,203 of
  federal AGI ($504,411 jointly).
  Filing separately, both spouses itemize on their California returns or both take the standard deduction: with both
  returns here, Taxi takes whichever deducts more for the two of you together (once both returns can be worked out, it
  works them out both ways and keeps whichever costs the two of you less); with only yours, Personal info asks whether
  your spouse itemizes on their California return. Taxi doesn't finish a separate return in California yet, though: it needs Form 8958
  (below).
- The tax from the California Tax Table or Tax Rate Schedules, the exemption credits ($153 each, $475 for each
  dependent, smaller at a high income), the Behavioral Health Services Tax over $1,000,000, the 2.5% tax on an early
  retirement distribution, and the California alternative minimum tax (Schedule P). Someone with gross receipts of less
  than $1,000,000 from all their businesses (Schedule C, both spouses' on a joint return) leaves the business's income
  out of it (line 17). For someone under 24 who doesn't file jointly, its exemption is at most their earned income plus
  $9,750 ($10,000 for 2026) when at least one of their parents was alive at the end of the year and they were under 18,
  or 18, or a full-time student, and, from 18, their earned income was not more than half of their support (line 22):
  Personal info asks these where they can change line 22, and whether someone can claim them doesn't matter. The
  earned income is California's, with the pay it taxes that the federal return doesn't, such as an employer's HSA
  contributions (and, for 2026, dependent care benefits over California's $5,000). Line 10's dependent credit counts a
  dependent only with their number on the return: a social security number, an ITIN (one renewed with the return too)
  or an ATIN. A dependent applying for an ITIN with Form W-7, or with no number, gets none, and Finish says how to claim
  it once they have one (an amended Form 540 with Schedule X).
- Credits: the renter's credit (below); the child and
  dependent care credit (form FTB 3506, up to $100,000 of federal AGI, for care in California, with line 7's decimal
  from FTB's own chart, read on the federal AGI in whole dollars as Form 540, line 13 holds it, counting the qualifying
  persons Form 2441 counts but a dependent whose ITIN is applied for with Form W-7, as California counts an ITIN only
  once it is issued; Finish says how to claim it then. With dependent care benefits then, or a spouse's months as a
  full-time student partly only at a night school, which California doesn't count, Taxi doesn't work it out); and the refundable
  California earned income tax credit, Young Child Tax Credit and Foster Youth Tax Credit (form FTB 3514). The Foster
  Youth Tax Credit, for a return that gets the California earned income tax credit, is $1,189 for each person on the
  return who claims it, less $21.71 for every $100 of California earned income over $27,425. When both spouses claim
  it, FTB 3514 works the reduction out once for the couple: line 37 times $43.42, cut (not rounded) to the cent on
  line 38. Line 39 is what is left, rounded to the dollar ($1 if it is under $1). The three credits need a number for
  you, and for your spouse on a joint return: a social security number (any, even one not valid for employment) or an
  ITIN that hasn't expired. A qualifying child needs one too, never an ATIN, and a parent whose children don't count can
  still get the credit for a worker without a qualifying child, from 18 with no upper age. An ITIN applied for with
  Form W-7 sent with the return isn't counted on it: Finish says how to claim the credits once the IRS issues it by
  October 15 of the next year (an amended Form 540 with Schedule X), or to wait to file. An expired ITIN renewed with
  the return counts, which is Taxi's reading of FTB's instructions, and Finish says by when the IRS must renew it. A baby
  born and died in the year who never got a number still counts, but Taxi can't count them yet. Part III of FTB 3514
  lists up to three qualifying children, the youngest first, as a child under 6 must be listed there. As for the federal
  credit, a brother, sister or other relative is a qualifying child only when younger than you (or your spouse, filing
  jointly), unless permanently and totally disabled, and someone who can be claimed as a dependent gets the California
  earned income tax credit with a qualifying child (and the Young Child Tax Credit with one under 6). Without a
  qualifying child they get none of the three credits, even when the person who can claim them files only to get back
  tax withheld, which the federal credit allows; filing jointly, a couple someone can claim isn't stopped, though the
  federal credit stops them. Someone else's qualifying
  child (a parent's, say) gets none of the three, with a child of their own or without, unless that person needn't file
  and files none, or one only to get back tax withheld: Personal info asks it wherever California's credits depend on
  it, from 18 without a child too, and never filing jointly.
- The renter's credit: $60, or $120 jointly or as head of household, under an income limit, for rent on your main home
  in California, or on the land under a mobile home you own there, for at least half the year. There is none if you or
  your spouse had the homeowner's property tax exemption at any time in the year, with one exception: you lived apart
  all year, and only one of you had it, on a home of their own. Then a joint return gets $60 when the other one rented,
  and a separate return $60 when it was your spouse who had it. Filing jointly, your
  spouse is asked too whether they rented (when you didn't, or had the exemption) and, once one of you did, each of you
  whether you had the exemption; whether you lived apart all year is asked only when one of you had it.
- Payments: California tax withheld on each W-2 and 1099 whose state box says CA, and California estimated payments.
  The use tax is asked, as Form 540 can't leave it blank.

**A 2025 California return printed earlier.** Taxi used to count every dependent on Form 540, line 10, whatever their
number; to ask only for the tax-exempt interest from California's bonds, so that interest from the bonds of Puerto Rico,
Guam, the U.S. Virgin Islands and the Northern Mariana Islands was added on Schedule CA, and to add American Samoa's
bonds issued after October 16, 2004 and its industrial development bonds, which no state may tax either; and to give the
renter's credit by one answer, with the homeowner's property tax exemption folded into it. If you printed a 2025
California return before this changed and had a dependent with no number or applying for an ITIN, tax-exempt interest
from those bonds or from a fund that holds them, or a renter's credit when you or your spouse had the homeowner's
property tax exemption, answer the questions again and print it again: lines 10, 16 and 46, and the refund or amount
owed, can change. The printed 2025 Form 540 still lists every dependent by name on line 10, though its count and credit
leave out one without a number: cross that name out before you sign. If you already mailed it and it differs, a return
already filed is corrected with Form 540 and Schedule X, which Taxi doesn't prepare. Taxi also used to leave medical
expenses paid with HSA money out of California's itemized deductions: if you took money out of an HSA for them, print
the return again, as lines 18 and 19 and the refund or amount owed can change.

Community property (California, Texas and seven other states) may divide a married couple's income, deductions and tax
withheld between their separate returns on Form 8958, which Taxi doesn't prepare. The federal return says so when you
file separately and your home or your spouse's was in one of those states at some time in the year while you were
married, or you had income that year from a pension or property from such a time or from real estate there, and when you
were divorced or legally separated after such a time that year. Filing jointly, it says so when either of you had
another marriage or registered domestic partnership that ended in the year, with a home in one of those states during
it. Registered domestic partners aren't spouses for the federal return, but those with a home in California, Nevada or
Washington may divide community income in the same way, so the return says so for them too. California's return may have
to be filed as married/RDP. Taxi asks only about these nine states. It doesn't check community property under another
country's law, which may also divide income between spouses' separate returns. On the California return, Taxi says so instead of giving a wrong
amount for: a part-year resident or a spouse in another state (Form 540NR), tax withheld for another state, a year
without health coverage (form FTB 3853), gifts to charity over 50% of federal AGI, which carry over (at an AGI of zero or
less, any gift), medical expenses paid with HSA money that Schedule A doesn't count when California itemizes with them,
those expenses over the federal AGI where California limits itemized deductions when FTB's worksheet and the law it
follows give different limits and either would have California itemize, a business's income left out of the
alternative minimum tax (Schedule P, line 17) where the instructions don't say how much of it your other deductions,
adjustments and losses take and the two readings give a different alternative minimum tax or care credit, unearned
income taxable by California over $2,700 of someone with a parent alive who was under 18, or 18 without earned income of
more than half of their support, or a full-time student of 19 to 23, not filing jointly (form FTB 3800, which taxes it at a
parent's rate), and the Young Child Tax Credit with no
California earned income (when W-2s show wages but none for California, it asks you to check their state boxes, 15 and
16). The California forms are
printed after the federal ones, from ftb.ca.gov: Form 540, Schedule CA (540), Schedule P (540), FTB 3506 and FTB 3514.
The Franchise Tax Board hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi) needs its
approval, and Finish and the worksheet say so on a return Taxi prints.
A head of household's California return also needs form FTB 3532, Head of Household Filing Status Schedule, attached
right after Form 540: without it, the FTB denies the status. Taxi doesn't print it yet. Finish and the worksheet name it
on every California head of household return Taxi prepares, for the person who qualifies you, with the year's form at ftb.ca.gov and
what goes on each line: line 1's box for your marital status (a divorced filer is asked how the marriage ended), the
box for your relationship on line 2, lines 3a and 3b only for someone 19 or older, their gross income (line 4) and the
days they lived with you (line 5). California counts days, not months: someone who lives with you qualifies you only
if your home was theirs at least 183 days of the year or, for someone born or who died in the year who was alive half
of it or less, all of the time they were alive; line 5 is 365 for someone born or who died in the year. A father or
mother who lived in their own home needs no days with you. A great-grandparent or more remote ancestor goes in box e:
the law California follows (R&TC 17042 and 17056, which adopt IRC sections 2(b) and 152) counts any ancestor, but FTB's
guide (Pub. 1540) and box e name only a grandparent, so the FTB may ask about it. With more than one such person, Taxi names the youngest
who passes California's test, and asks only where the months don't already settle it: the days (of someone not born in the year with
1 to 11 months, and of a baby born in the first half of the year with exactly 7 months), whether someone died (never a baby) and
whether a baby born in the second half of the year was home since the birth. It doesn't prepare the California return when no one passes that test (it
asks one day more than California does of a baby born on July 1), nor when your spouse or former spouse lived in your
home with the person who qualifies you and you were divorced in the year or legally separated, where FTB 3532 may count
only half of those days: neither means you don't qualify. You write your SSN or ITIN at the top and theirs on line 3.
On a 2026 California return, Finish and the worksheet also name what California asks Form 540 to carry that Taxi
doesn't print, each only when it applies: form FTB 3805P with the tax on an early distribution (line 63), a copy of the
federal return when it has forms or schedules other than Schedules A and B, a statement of a couple's estimated tax
payments made under each of their numbers (line 72), and the doctor's statement for the first year of the blind
exemption credit (line 8). The worksheet's notes on the California return say what is left to write by hand: line 5's
year for a qualifying surviving spouse, line 10's relationship for a dependent other than a child or foster child,
FTB 3506's line 2 (its five columns for each qualifying person) and Part I, FTB 3514's line 1b (and 18a to 18e
with business income), and where an HSA's gains go on Schedule CA.
FTB 3514's line 1a, whether the IRS has disallowed your federal earned income credit before, comes from your answers,
and the worksheet says which box to check: Yes when you, or your spouse on a joint return, answered Yes to the federal
question about the earned income credit (Form 8862's). Otherwise, as that question leaves out a math or clerical error
and years before 1997, and isn't asked without the federal credit, Taxi asks California's own question of you, and of
your spouse on a joint return unless your answer is Yes: whether the IRS ever disallowed your federal earned income
credit, in whole or in part, for any year and any reason, a math or clerical error included. A question left
unanswered is one the return waits for.
With the Foster Youth Tax Credit, Taxi checks line 31's box on FTB 3514 for each of you who claims it (a for you, the
first name on Form 540; b for your spouse on a joint return). Line 32 and line 33 are yours: line 32 only if your name
while in foster care was different from the one on the return, and line 33's box if you consent to the California
Department of Social Services confirming your eligibility to the Franchise Tax Board (consent is optional, and each of
you may only consent for yourself); without it, attach a letter from a county or state agency, or other proof,
confirming that you were in foster care at or after age 13. The worksheet says so.

**A 2025 California return printed earlier.** If Part III's lines 7 and 9 on Side 1 of your printed form FTB 3506 are
blank, print it again: Taxi used to put those two decimals on Side 2, on lines 7 and 9 of the worksheet for 2024
expenses. The credit itself (lines 8, 10 and 12) was right. If lines 26, 27, 37 or 38 of your printed form FTB 3514
(the reduction of the Young Child and Foster Youth tax credits) show a decimal with a point of its own before the point
printed on the form, and nothing in the box after that point (15.75 where Taxi now writes 15 and 75), print it again.
This change is to how those lines are written; it doesn't change lines 28 and 39. If you claimed the Foster Youth Tax
Credit, check Part IX of your FTB 3514 before you mail it: line 31's box for each of you who claims it, line 32 if a
name in foster care was different, and line 33 or the proof.

**A 2025 California return with a child or a filer without a number.** Taxi used to count a child with an ATIN, with
no number or applying for an ITIN as a qualifying child for the California earned income tax credit and the Young Child
Tax Credit, and to give the three credits of FTB 3514 to someone with no social security number or ITIN (or one applied
for), or whose spouse filing jointly had none. If you printed such a return, open it and print it again: lines 20, 28
and 39 of form FTB 3514, and the refund, could be too high, or the amount you owe too low. A return already mailed is
corrected with Form 540 and Schedule X, which Taxi doesn't prepare.

**A 2025 California return of someone who can be claimed, or of someone else's qualifying child.** Taxi used to give
none of the three credits of FTB 3514 to someone who can be claimed as a dependent, a parent with a qualifying child
and a couple filing jointly included, and to give them to someone who could be another person's qualifying child, or
with a brother, sister or other relative who wasn't younger than them as a qualifying child. If you printed such a
return, open it and print it again: lines 20, 28 and 39 of form FTB 3514, and the refund, could be too low for someone
who can be claimed, or too high for the others (or the amount you owe too low). A return already mailed is corrected
with Form 540 and Schedule X, which Taxi doesn't prepare.

**A 2025 California return with a California alternative minimum tax or a care credit.** Taxi used to leave Schedule
P's line 17 out, to limit line 22 for anyone under 24 whom someone could claim, whatever the three conditions, to read
FTB 3506's line 7 on the federal AGI with its cents, and to work out a return that needs FTB 3800 without it. If you
printed a 2025 California return with business income and a California alternative minimum tax or care credit, with a California
alternative minimum tax or unearned income taxable by California over $2,700 at under 24, or with a care credit and a
federal AGI with cents, open it and print it again: the alternative minimum tax (line 61), the care credit (line 40) and
the refund or the amount you owe can change. A return already mailed is corrected with Form 540 and Schedule X, which
Taxi doesn't prepare.

**A 2025 joint California return where both spouses claim the Foster Youth Tax Credit.** Taxi used to work out line 38
of form FTB 3514 as twice one spouse's reduction, each cut to the cent, instead of line 37 times $43.42 cut once. With
California earned income from $27,426 to $32,900, line 38 could be a cent too low and line 39 a dollar too high. Form
540's line 77 and its total payments (line 78) follow line 39, so the refund could be a dollar too high, or the amount you
owe a dollar too low. If you printed such a return, check line 39 of form FTB 3514 and print the return again.

### New York

For a person who lived in New York State all year, Taxi also prepares Form IT-201, from the federal return. It includes
the New York City tax for a New York City resident and the Yonkers surcharge for a Yonkers resident. Personal info asks
where in New York you lived. When your home was elsewhere in New York, it asks whether you or your spouse kept living
quarters in New York City (and in Yonkers), the days you were there, and whether you kept a permanent place of abode
there for substantially all of the year: with 184 days or more and that home, you are a resident of the city for the
year, and its tax is on your return, unless you were in active service in the military. Write the days on item E(2) of
Form IT-201 yourself.

- Additions and subtractions: interest from other states' and the District of Columbia's bonds is added, not from New
  York's or the U.S. territories' (Puerto Rico, Guam, the U.S. Virgin Islands, the Northern Mariana Islands, and American
  Samoa's issued after October 16, 2004 and its industrial development bonds): you say how much of your tax-exempt
  interest is from those, a fund's share included, and the worksheet asks you to check an answer given before Taxi
  asked about the territories' bonds. 414(h) retirement contributions of a public employee are added too. Social
  security benefits, interest on U.S. obligations, a
  government pension (of New York State or a New York local government, certain New York public authorities, the
  federal government, a U.S. territory or possession, or the District of Columbia), and New York 529 contributions (up
  to $5,000, or $10,000 on a joint return whichever of you contributed) are
  subtracted. The government pension leaves out the part from working for another employer (such as a private
  university) or from a supplemental annuity funded through salary reduction (but not the plans the Tax Department lists
  as local government plans, such as the New York City Teachers' Retirement System's 403(b) plan), and distributions
  from a government 457 deferred compensation plan. Someone who was 59½ or older can exclude up to $20,000 of their own
  qualifying pension, annuity and IRA income, which Income asks for (someone who turned 59½ during the year, the part
  received after that day): a pension's periodic payments, an IRA's payments, lump sums included, and periodic
  distributions from a 401(k), a 403(b) an employer bought, a government 457 plan or a cafeteria plan, but not a lump sum
  from one of those plans, an annuity bought with your own money, payments to a former spouse under a QDRO, a direct
  rollover to a Roth IRA or a Roth account, or employer contributions made Roth (code G on Form 1099-R), which stay taxed, unless a government plan whose
  pension New York subtracts on line 26 (of New York State or a New York local government, certain New York public
  authorities, the federal government, a U.S. territory or possession, or the District of Columbia) made the rollover:
  that is subtracted on line 26,
  and Income asks how much of box 2a it is, kept apart from the government pension (an amount left empty is never taken
  as 0). Counting an in-plan Roth rollover in such a plan there, and keeping such a plan's employer contributions made
  Roth taxed, is Taxi's reading: New York hasn't ruled on either.
- New York's pension exclusion for a beneficiary: pension or IRA income received as a beneficiary (code 4 on Form 1099-R)
  counts by the person who died, whatever your own age (Form IT-201, line 29). Income asks when they turned 59½, or
  would have, the part of it that qualifies, and where it can change the exclusion, your share of what they left to all
  their beneficiaries and any exclusion they took on their own New York return that year. Your exclusion on it is your
  share of their $20,000 less what they took, and your own and theirs together stay within $20,000. A government pension
  you received as a beneficiary goes on line 26, as your own would: Taxi takes line 26 off your pension and IRA income as
  a whole, not off your own or what you inherited first, and each qualifying amount you enter leaves it out. Taxi keeps
  your answers only, nothing about the person who died, and doesn't prepare the New York return of someone with such
  income from more than one person (unless all their pension and IRA income is a government pension on line 26). A
  qualifying amount more than what it is part of, or the qualifying amounts together more than what line 26 leaves,
  stops the return until it is corrected. Someone who turned 59½ during the year and answered the earlier
  question, the income received after that day, is asked again for the qualifying part, and their return doesn't print
  until it is answered.
- The New York standard deduction ($8,000, $16,050 jointly, $11,200 as head of household, $3,100 for someone another
  person can claim), or Form IT-196 itemized deductions when they are larger, whatever the federal return does. A
  husband and wife both required to file New York returns may itemize only if both do, unless one of them is a head of
  household considered unmarried under IRC 7703(b) (they lived apart from the other for the last 6 months of the year
  and paid over half the cost of the home their child lived in): then each takes the larger. Otherwise, filing
  separately with both New York returns here (Form IT-201, or Form IT-203 for a spouse who lived in another state or in
  New York for part of the year, when New York requires it), both of you itemize or neither does, whichever costs the two
  of you less; with a Form IT-203 New York doesn't require, each of you takes the larger. Married and not filing
  jointly (filing separately, or as a head of household married to a nonresident alien) with your spouse's New York return
  not prepared here (their return isn't in the year, or Taxi prepares no New York return for them), a return whose Form
  IT-196 is larger is asked on Deductions
  whether the spouse is required to file a New York return and whether they itemize on it, or files as a head of
  household considered unmarried under IRC 7703(b), and takes the New York standard deduction only when the spouse is
  required to file and takes the New York standard deduction there; a return whose Form IT-196 isn't larger takes the
  standard deduction without being asked. Taxi refuses the head of household answer when your spouse's return is in the
  year, or you answered that your spouse was a nonresident alien, who can't file as head of household. Either way, the federal return's
  choice doesn't decide New York's, and the answer changes nothing on the federal return. Form IT-196 has no limit on property taxes, leaves out income taxes,
  uses a floor of 10% of federal AGI for medical expenses (0 at an AGI of zero or less), and is limited at a high
  income. It takes the STAR credit and other New York property tax credits and rebates received in the year off the
  real estate taxes (line 6), adds real estate taxes paid to another country (line 8, with the type "Foreign real
  estate tax" on the 2026 form; the 2025 form Taxi prints leaves line 8 blank, though line 9 includes it, for you to
  write before you sign), and takes back the long-term care insurance premiums in the medical expenses that the federal return
  deducted (line 41, subtraction F: the premiums' share of Schedule A line 1, to four decimal places, times line 4).
  Deductions asks for the foreign real estate taxes of whoever itemizes, and for the credits and the premiums only
  where they can change the return: with real estate taxes or medical expenses over the federal floor, when Form IT-196
  could be more than the standard deduction without them, and whatever Form IT-196 comes to with a federal AGI over
  line 40's amount, or when you and your spouse don't file jointly and both of your New York returns are prepared here
  and required (Form IT-201, or a Form IT-203 New York requires), unless one of you is a head of household considered
  unmarried under IRC 7703(b) (the two of you itemize or neither does). Taxi used to leave all three out: if you printed a New York return with any of them,
  print it again. Premiums more than the medical expenses they are part of
  stop the New York return until corrected. New York's long-term care insurance credit (Form IT-249, 20% of the
  premiums, up to $1,500, and on Form IT-203 times its income percentage first) isn't prepared: Finish and the worksheet name it when premiums are taken off. Taxi doesn't work out gifts to charity over 50% of federal AGI: it says so (at an AGI of zero or less, for any
  gift). Each dependent gives a $1,000 exemption.
- The New York State tax from the Tax Table, the tax rate schedule, or the tax computation worksheets over $107,650 of
  New York AGI. The New York City tax from its own table and rate schedule.
- Credits: the household credits, on federal AGI less any Build America Bond interest (Income asks for it when you
  have taxable interest on a Form 1099-INT and taking it off federal AGI could change a credit) and, filing separately, on both
  spouses' federal AGI, which can be 0 or less (Personal info takes your spouse's as a negative amount, with a minus
  sign, when their return isn't prepared here); the Empire State child credit ($1,000 for each child under 4, $330 for each child of 4
  to 16 for 2025 and $500 from 2026, Form IT-213), for New York's own qualifying child: under 17, a U.S. citizen or national
  or a child with an ITIN, with a social security number or ITIN, whenever it was issued (not an ATIN, nor an ITIN
  applied for until it is issued), as you and your spouse on a joint return need. Personal info asks which number a child's
  is when it was issued after the return's due date, and whether a child with a social security number is a U.S. citizen
  or national, each only where the credit, counting every child who could qualify, is more than 0, and keeps only the
  answers: unlike New York's 2026 care credit, which counts a U.S. resident alien as any federal dependent, it doesn't count a resident-alien child with no ITIN. Someone
  another person can claim as a dependent gets it, for their own or foster child only. Where a credit is still at stake,
  Finish says why it leaves out a sibling or grandchild of such a filer, a child who isn't a U.S. citizen or national, or one whose ITIN is applied for; the earned income
  credits (30% of the federal credit for New York State, 10% to 30% for New York
  City, Form IT-215); the child and dependent care credits (Form IT-216: none, and no IT-216, while an ITIN is applied
  for with Form W-7 for someone it needs a number for: for 2025 you, your spouse on a joint return or a qualifying person
  on its line 3, and from 2026 only a qualifying individual on its line 1. Finish then says to claim the credit on an amended return once the number comes or to extend
  the return with Form IT-370 (for 2026, where the number is all the credit waits for). For 2025, with no number for you
  or your spouse on a joint return, none either, and Finish says to claim it on an amended return once you have one. Not
  worked out for a qualifying person with an ATIN); the college tuition credit (Form IT-272, on
  undergraduate tuition at a college, university or occupational school New York's Board of Regents approves or a
  nationally recognized accrediting agency or association the Regents accept accredits, and that offers a course of study
  leading to a post-secondary degree, certificate or diploma, whether or not it takes part in federal student aid, less
  financial aid, an employer's reimbursement and refunds, up to $10,000 for each student: you,
  your spouse and each dependent you claim, whatever their age. Tuition paid by you, by the student, by someone else for
  them (such as a relative) or from a 529 account counts as New York treats it: paid by the student, or by whoever claims
  the student as a dependent. A student the federal education answers already count is asked only the New York amount;
  any other is first asked whether such tuition was paid, then, only on Yes, the amount: yours on Credits, a dependent's
  on Personal info, under their name. Married and not filing jointly, Credits asks what you paid for your spouse's
  courses, and for those the return counts only what you paid. Someone another person can claim as a dependent gets it
  unless another taxpayer lists them as a dependent on a New York return (Form IT-272, question 1), which Credits asks
  them once the return has such tuition; filing jointly, Taxi gives no credit if either of you is listed); the
  New York City school tax credits; and the New York City income tax elimination credit (Form IT-270).
- The MCTMT for net earnings from self-employment over $50,000 in New York City or the seven counties near it (over
  $150,000 in each zone from 2026).
- Payments: the New York State tax withheld on each W-2 and 1099-R whose state box says NY, and the New York City and
  Yonkers tax withheld (box 19 of a W-2 with box 20 NYC or YONKERS, box 17 of a 1099-R with box 18), each amount in
  whole dollars as it is entered on Forms IT-2 and IT-1099-R: lines 72 to 74 are the totals of those entries. And New
  York estimated payments, with MCTMT estimated tax. The sales or use tax is asked, as Form IT-201 can't leave it blank.

On the New York return, Taxi says so instead of giving a wrong amount for: a couple filing jointly one of whom lived in New
York all year and the other in another state or in New York for only part of the year (New York requires separate returns,
Form IT-201 and Form IT-203, unless both choose one joint Form IT-201), a part-year New York City or Yonkers resident (Form IT-360.1), a resident of both New York City and
Yonkers, spouses who lived in different places (or were residents of different places), a New York City resident's gift
to the New York Charitable Gifts Trust Fund deducted on Form IT-196 (the Line 47 worksheet adds it back; elsewhere
nothing changes, and Finish and the worksheet say to fill in IT-196's line 16b by hand), Build America Bond interest more
than the taxable interest on your Forms 1099-INT, what the resident credit below doesn't take (Form IT-112-R), New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC (no
New York form takes it: check with the payer whether it was paid to New York), Yonkers earnings of a nonresident (Form
Y-203), a business both
inside and outside the MCTMT zones, other additions and subtractions (Form IT-225, such as a New York City public
employer's flexible benefits program, IRC 125, in box 14 of a W-2), and the real property tax credit
(Form IT-214). The New York forms are printed after the federal ones, from tax.ny.gov: Form IT-201, Forms IT-196, IT-213,
IT-215, IT-216, IT-270 and IT-272 when they apply, and Form IT-2 with a record for each W-2 (and Form IT-1099-R for each
1099-R with New York tax withheld). The New York State Department of Taxation and Finance hasn't confirmed whether a
return printed this way (its own forms, filled in by Taxi) needs its approval, and Finish and the worksheet say so on a
return Taxi prints.

**Living in New York and working in another state (Form IT-112-R).** When a W-2 of a New York resident all year shows wages or
tax for one other state that taxes a nonresident's wages there, such as New Jersey, Taxi works out New York's resident credit on
Form IT-112-R: the smaller of the other state's tax on those wages and New York's tax on them (its tax, less the household credit,
times the share of the New York adjusted gross income the other state taxed, to four decimals). Line 41 of Form IT-201 takes it.
The other state's tax (after its credits, before its payments) and the wages it taxed come from that state's return when Taxi
prepares it; otherwise Credits asks them, from your return there, and never takes a blank as 0. When that state's wages count
more than New York's (a 403(b) deferral it taxes, say), the credit takes only its tax on the wages New York taxes. Credits also
asks the payments you made to that state besides the tax withheld from your wages (Part 4), whether it taxed income of yours
other than wages, or pay for work done outside it, and whether it took you as its resident too. Write the other state's
two-letter abbreviation on line 23 yourself, and keep a copy of your return there. Taxi says so instead of giving a wrong amount
for: wages taxed by more than one other state, income other than wages the other state taxed, a city's or county's tax there,
pay taxed there for work done elsewhere (such as days worked at home under its convenience of the employer rule), dual
residency (a resident of the other state under its own law too), tax withheld for a state that doesn't tax your wages there
(such as one with no income tax), another state's tax withheld with no wages for it, and federal adjustments to income that the
other state may have allowed against those wages when they could change the credit. For a part-year resident, New York's credit
for the resident period (on Form IT-203) isn't worked out yet.

**Living in another state and working in New York (Form IT-203).** For someone who lived all year in another state and earned wages in New York State, Taxi prepares New York's
nonresident return, Form IT-203, using their Forms W-2 that show New York and, when some workdays were outside New York,
Form IT-203-B's day counts. Its tax is a full-year resident's tax on all the income, times the share New York taxes: the
New York wages over the New York adjusted gross income, to four decimals (line 45). The New York wages are box 1 of a job's
W-2 when every workday was in New York State, or Form IT-203-B's Schedule A when some were elsewhere, never box 16 alone:
Income asks whether any of the job's work was outside New York, your home included, and then the days (days employed, the
days you didn't work, the days outside New York and, of those, the normal workdays at home, which count as New York days
when your office is your employer's office in New York State: the convenience of the employer). It asks once whether you
worked in New York for a job whose W-2 doesn't show New York, or were paid in the year for earlier New York work there
(such as severance or deferred pay), and Personal info whether you kept living quarters in New
York State (item H), then whether you kept a permanent place of abode there for substantially all of the year and spent 184
days or more there: someone who did is a New York resident (a statutory resident) who files Form IT-201, which Taxi doesn't
prepare for them. Interest, dividends, pensions and social security aren't taxed by New York for a nonresident. Itemizing
on Form IT-196, a nonresident is asked, as a resident is, for the STAR credit and other New York property tax credits and
for the long-term care insurance premiums where they can change the return (lines 6 and 41), and Finish names Form
IT-249 with Form IT-203-ATT for the premiums. Taxi used to ask neither of a nonresident, which made the New York tax too
low: if you itemize on Form IT-203, answer the new questions on Deductions and check your New York amounts again. A New
Jersey resident's Schedule NJ-COJ reads the New York tax on Form IT-203 (line 50) and the income it is on (or, when Taxi
refuses the IT-203 or doesn't prepare it, asks them). It says so instead of giving a
wrong amount for: someone who lived all year outside New York but moved between two other states, a statutory resident, the Yonkers nonresident earnings tax (Form Y-203) and a W-2 that names Yonkers, more
than one W-2 that shows New York when some workdays were outside New York (or, on a joint return, the spouse's job with such
days), a home office that is your employer's own office, a W-2's New York line entered without its federal boxes, work in
New York for a job whose W-2 doesn't show it (or pay for earlier New York work there), a business or other income, taxable dependent care benefits, an IRA deduction
or the tips subtraction with wages only partly New York's, 414(h) retirement contributions when some workdays
outside New York weren't days at home counted back to New York (Schedule A, line 1k), college tuition when itemizing,
New York tax withheld on a 1099-INT,
1099-DIV or 1099-NEC, and income New York allocates otherwise (Income asks whether your New York wages include income from a
termination agreement, a covenant not to compete, a stock option, restricted stock or restricted stock units, or a stock
appreciation right, which go on Form IT-203-F, commissions for sales made partly in New York, split by the volume of
business, or pay for an earlier year's work, such as a bonus, split by that year's workdays when some of that job's
workdays then or in the year were outside New York). Form IT-203 itself isn't out for 2026: Finish names it among the forms not out yet, and prints Form IT-203-B
(with Schedule A, or blank for Schedule B when you had living quarters in New York State), Form IT-2 and, with a joint
return where only one of you had New York income, Form IT-203-C for the other spouse to complete and sign.

**Moving into or out of New York (Form IT-203).** For someone who moved into or out of New York State during the year, outside
New York City and Yonkers, Taxi prepares the same Form IT-203, as a part-year resident's return, when you lived in New York on
December 31, or elsewhere in the United States with a W-2 of yours that shows New York: someone who moved out of New York
with no such W-2 (only interest from the months there, say), or who moved abroad, gets no New York return from Taxi, though
New York may still require one. Personal info asks where you
lived: the state on January 1, the state you moved to and the day you moved. The tax is a full-year resident's tax on all the
income, times the share New York taxes: everything you received while you lived in New York, and New York's income of the
rest of the year. A W-2 doesn't say when its wages were earned, so Income asks your wages and your interest received while you
lived in New York and, for a job whose W-2 shows New York, its wages for the time you lived elsewhere (split by Form
IT-203-B's days when some of those workdays were outside New York). Pay you had earned or been awarded before you moved out of
New York counts in the time you lived there, even if it was paid after the move, later in the year; if you moved in, pay for
work outside New York fixed before the move doesn't, while pay for work in New York (normal workdays at home for a job based
at a New York office included) counts when you received it. Income from stock options, restricted stock and stock
appreciation rights counts when it is taxed federally. Income asks whether you have pay or interest that accrued at the
move but that you receive only after the year (if you moved out, pay or interest earned or awarded before the move; if you
moved in, pay for work outside New York, or interest, fixed before the move), which New York's Form IT-203 counts in its
Federal amount column, and for a move out in its New York State amount column too (Tax Law 639): Taxi stops the return for
it, and Finish says so. It asks whether your New York wages include income New York allocates otherwise (Form IT-203-F,
such as stock options, as for a nonresident) when you moved out of New York or your New York job paid you for the time you
lived elsewhere. Personal info asks item H and the statutory residency test, as of a nonresident, and Credits whether another state
taxed wages you earned while you lived in New York, when a W-2 shows such a state. Another state's credit for New York's tax
(New Jersey's Schedule NJ-COJ) reads only the New York tax on your income of the time you lived elsewhere: line 50's share
on it. Taxi says so instead of giving a wrong amount for: a New York City or Yonkers resident for part of the year (Form
IT-360.1), a part-year resident's income other than wages and interest, adjustments to income and New York's additions and
subtractions, a Canadian employer's wages, the earned income credit (part of it is refundable, on Form IT-215), wages
another state taxed while you lived in New York (Form IT-112-R), three states in the year or two separate times in New
York, amounts entered that are more than the federal ones, pay or interest accrued at the move and received only after
the year, income New York allocates otherwise, and a couple filing jointly either of whom was a part-year
resident (their joint Form IT-203). Taxi doesn't fill in the dates of your move at item G: write them in yourself.

**A 2025 New York return printed earlier.** Taxi used to write the amounts of a W-2 or 1099-R on Forms IT-2 and
IT-1099-R with their cents and a decimal point of its own, before the ".00" printed on the form, so wages of $60,000.67
read 60000.67 .00. And lines 72 to 74 of Form IT-201 rounded the total of the tax withheld with its cents. New York asks
for whole dollars on both forms, and for lines 72 to 74 to total those whole-dollar entries. If you printed a 2025 New
York return with a W-2 or 1099-R that has cents before this changed, print it again:

- each of those amounts on Forms IT-2 and IT-1099-R is now in whole dollars, with cents under 50 left out and 50 cents
  or more rounded up;
- lines 72 to 74 can be a few dollars different when a line takes two or more amounts with cents, and the refund or the
  amount you owe (lines 76 to 80) with them.

If you already mailed it and lines 72 to 80 of the new print differ from the return you mailed, New York corrects a
return already filed with Form IT-201-X, the amended resident return, which Taxi doesn't prepare.

**A 2025 New York return with tax-exempt interest, printed earlier.** Taxi used to ask only for the tax-exempt interest
from New York's bonds, so that interest from the bonds of Puerto Rico, Guam, the U.S. Virgin Islands, the Northern
Mariana Islands and American Samoa (its bonds issued after October 16, 2004, and its industrial development bonds),
which no state may tax, was added on Form IT-201, line 20, and so was a fund's share from them. If you printed a 2025
New York return with tax-exempt interest from those bonds or from a fund that holds them, answer again on Income and
print it again: lines 20, 24 and 33, the tax, and the refund or amount owed can change. If you already mailed it and it
differs, New York corrects a return already filed with Form IT-201-X, which Taxi doesn't prepare.

**A New York return with the college tuition credit, printed earlier.** Taxi used to count only the tuition you (or,
filing jointly, your spouse) paid, and to ask for New York tuition only of a student whose federal education credit it
worked out. So it left out tuition paid for a student by someone else (a parent, a grandparent or the student, for
example) or from a 529 account, and tuition at a school outside federal student aid, or of a student it didn't ask about
(a dependent under 14, or one with no federal education amount). If one of these is yours and you printed a 2025 or 2026
New York return before this changed, check the New York tuition you entered before for your own courses (filing jointly,
your spouse's own courses too) and for each dependent, and add what someone else or a 529 account paid for them (filing separately, not what your spouse paid for your
courses, which goes on their return), answer the new questions (your own on Credits, a dependent's on Personal info) and
print it again: Form IT-272 and line 68 of Form IT-201 can be higher, and the refund with them. If you already mailed it
and it differs, New York corrects a return already filed with Form IT-201-X, the amended resident return, which Taxi
doesn't prepare.

**A New York return of a student someone can claim, printed earlier.** Taxi used to give no college tuition credit to
anyone another person could claim as a dependent, even when no one listed them as a dependent on a New York return. If
that is you, with undergraduate tuition, and you printed a 2025 or 2026 New York return before this changed, answer the
new questions on Credits and print it again: Form IT-272 and line 68 of Form IT-201 can be higher, and the refund with
them. The 2025 Form IT-272 Taxi prints leaves question 1 blank for someone another person can claim: mark its "No" box
before you sign. If you already mailed the return and it differs, New York corrects a return already filed with Form
IT-201-X, the amended resident return, which Taxi doesn't prepare.

**A New York return of a married person not filing jointly, printed earlier.** Taxi used to leave out of the college
tuition credit what a married person filing separately, or as a head of household, paid for the spouse's courses. It
also used to choose New York's deduction without the rule that a husband and wife both required to file New York returns
may itemize only if both do, in these cases:

- a head of household married to a nonresident alien, not considered unmarried under IRC 7703(b), whose spouse's return
  isn't here: Taxi took the larger deduction, whatever the spouse did;
- married filing separately, with the spouse's return not here: Taxi took the federal return's choice, whatever Form
  IT-196 and the spouse did;
- married and not filing jointly, with the spouse's return here but the spouse not living in New York: Taxi took the
  larger deduction, whatever the spouse did.

And with both returns here and both of you in New York, when one of you is a head of household considered unmarried
under IRC 7703(b), the spouse filing separately followed the choice for both of you (both itemize or neither, whichever
costs the two of you less), when each of you takes the larger. If you printed such a 2025 or 2026 New York return before
this changed, answer the new questions and print it again: on Personal info, "You and your spouse lived apart all of the
last 6 months of the year" (a married head of household with a child), on Credits, the tuition you paid for your
spouse's courses, and on Deductions, when your Form IT-196 is more than the standard deduction, whether your spouse is
required to file a New York return. Line 68 and the refund can be higher, and line 34 higher or lower (the standard
deduction where the return itemized, or Form IT-196 where it took the standard deduction), with the tax and the refund
or amount owed after it. If you already mailed it and they differ, a return already filed is corrected with Form
IT-201-X, which Taxi doesn't prepare.

Taxi also used to add New York tax withheld on a 1099-INT, 1099-DIV or 1099-NEC to line 72, whether or not any amount
had cents. It no longer does, and such a return isn't printed: Taxi says so instead. If a 2025 New York return you
printed earlier had that tax, check with the payer whether it was paid to New York; if you already mailed it, its line
72 included that amount.

If you printed a 2025 US return with New York's Form IT-270 before this changed, its line 5, the share of the New York
City income tax elimination credit, is rounded to two decimals (0.67 for 0.6686, or 1 for 0.9986) where the form asks
for four: print it again. The credit on line 11 doesn't change.

Taxi also used to write what you paid for a qualifying person's care on line 3 of Form IT-216 with its cents and a
decimal point of its own, before the ".00" printed on the form, so $3,000.50 read 3000.50 .00. Each person's amount is
now in whole dollars, line 3a is their total, and line 23, which only a New York City resident with federal AGI of
$30,000 or less fills in, is the total for the persons under 4, so Taxi no longer asks what you paid for children
under 4. If you printed a 2025 New York return with Form IT-216 and care paid with cents
before this changed, print it again: lines 3a and 23 can be a few dollars different when two or more people's care had
cents, and the care credits after them (lines 14, 24 and 25, and line 64 of Form IT-201) with them. If you already
mailed it and those lines differ, a return already filed is corrected with Form IT-201-X, New York's amended resident
return, which Taxi doesn't prepare.

A 2026 New York return prints on the nine 2026 forms the Department of Taxation and Finance has put out, each that your
return needs: Form IT-196 (itemized deductions), IT-225 (New York's modifications, for the qualified tips subtracted on
Form IT-201, line 31), IT-213, IT-215, IT-216, IT-270 and IT-272 (the credits), and IT-2 and IT-1099-R (your W-2s and
1099-Rs), in whole dollars. Form IT-201 itself isn't out for 2026 yet: **Finish** names it as not out yet, the return
isn't ready to file, and Taxi adds it once it is out. On the 2026 forms Taxi also prints what it left to you on 2025's:
on Form IT-215, line 3 (Yes on a separate return), line 4's Full-time student and Person with disability boxes as on
Schedule EIC, and line 8, your business income from Earned Income Credit Worksheet B; on Form IT-216, New York's own
credit on its 2026 lines, with its New York City lines only when you qualify for the city's credit; on Form IT-270, Part
1's answers; on Form IT-272, each student in Part 1, and your spouse's name on a separate return; on Form IT-196, line
48 as 0 and the box above line 40; on Form IT-2, box 12a with code W (your employer's contributions to a health savings
account); and a Form IT-1099-R record for a 1099-R with only New York City or Yonkers tax withheld. A seventh child on
Form IT-213, a sixth qualifying individual on Form IT-216 and a fourth student on Form IT-272 are listed on the
worksheet, for Form IT-213-ATT, the separate sheet or the statement each form asks for. The relationship of a
grandchild, niece or nephew on Form IT-215, line 4, is left for you to write, as on Schedule EIC.

On the 2025 Form IT-216, line 13, the New York State limitation decimal for your New York AGI, is printed with the three decimals
of the limitation table in the form's instructions: 1.100, 1.099, 1.000 or 0.476. If you printed a 2025 US return with
New York's Form IT-216 before this changed, its line 13 is rounded to two decimals (1.10 for 1.099, 0.48 for 0.476, or
1 for 1.000): print it again. The credit on line 14 doesn't change, as it was always worked out with all three.

**Care paid through a dependent care account, on Form IT-216.** Line 3, column C leaves out all the care a dependent
care account paid for each person, as the instructions (IT-216-I) say, taxable benefits included, so line 3a and line
23 do too. Line 3b follows IT-216-I's Worksheet 1: its line 13 is the smallest of the benefits or the care (federal
line 17), your and your spouse's New York earned income (taxable benefits included) and line 11. This is Taxi's
position: New York's law makes its credit a share of the federal credit, which takes off only the excluded benefits, so
the two differ only when some benefits are taxed or an earned income is low. Line 11 is taken as $5,000 ($2,500 married
filing separately), the most a plan may exclude: with 2024 benefits used in 2025's grace period, the worksheet says to use
your plan's maximum instead if it is less. A child under 4 who can't care for themselves counts for New York City's
credit (line 23), also when you could be claimed as someone else's dependent.

**Who Form IT-216's line 3 lists.** Every qualifying person federal Form 2441 counts, and no one else, youngest first
as the instructions ask (by the latest date of birth; people born the same day stay in the order Profile lists them,
children before other dependants and then the order you entered them, which is Taxi's choice), in the form's five rows.
Column C is each person's amount in whole dollars, with 0 for a person
with no care paid or one the account paid for in full; column D's "Person with disability" is marked for a person who
can't care for themselves, at any age. With more than five, the worksheet lists the others, still youngest first, for
the separate sheet New York asks for: each one's columns A to D as the form would print them, with columns E and F for
you. Write your name and SSN on the sheet and submit it with Form IT-216; line 3's count and line 3a already include
them. Columns E and F (each person's social security number and date of birth) stay for you to fill in, on the form and
on the sheet.

AI reads the US forms you upload: Forms W-2, 1099-INT, 1099-DIV, 1099-B (a broker's summary, one for each part of Form
8949), 1099-R, 1099-NEC, SSA-1099, 1098, 1098-T and 1098-E, with their state boxes. It leaves a Form 1099-OID out:
Income asks about original issue discount instead. Each one goes to the return of the person named on it. A 1098-E is added to the student loan interest. A 1098-T is not added to the
credit as it is: its box 1, less boxes 5 and 10, is offered as the start of that person's education expenses on
Personal info. A 1098-T for a dependant is not added, because a dependant has no return here: enter its amounts on the
dependant's card. You can also type each form in on Income or Confirm.

Hints on Finish for a US year: what filing jointly or separately would save a married couple, worked out from what you
entered (you change the filing status on Personal info); a possible penalty for paying too little tax during the year;
and interest that is taxable without a 1099-INT.

## What it stores

For each person: their name, their relationship to you and their birth date. For each tax year: who is in it (your
spouse in it means both returns are prepared together), the marital status on December 31, each adult's province (or
US state) and whether they lived in the country all year, their slips and their answers. Every change records who made it and when. An answer never holds a number that
identifies someone: on a Canadian return, Personal info asks only whether you have a SIN or another number from the CRA,
and that answer isn't printed on the worksheet, logged or counted.

Taxi never asks for a social insurance number (SIN), a social security number, an ITIN or an ATIN, a home address
or bank details, and none of its fields holds them: for a US year it stores only whether a person has a number, which
kind, or that they are applying for one. You write those on the paper return when you sign it. Where a state's tax
depends on the place you lived, Taxi asks only for that place's code as the state's form asks it, never an address:
Indiana's county on January 1, for its county tax, Maryland's county or Baltimore City on December 31, for its local tax and Iowa's county and school district on December 31, for its school district and EMS surtaxes. An uploaded slip is kept as it was uploaded, so the SIN
and address printed on it are in the file until you delete it or upload a new version that Taxi reads.

## On Insulin Apps

Taxi runs at `https://taxi.insulinapps.com`. It is a personal app: sign in to Insulin Apps (no organization needed)
and open it, and your tax profile is yours, by the address you signed in with. No organization's owners or admins can
see it. Share it with your spouse or a tax professional as Admin, Editor or Viewer, and open the profiles shared with
you; see [Sharing and access](/docs/taxi/roles-and-access). AI agents and API clients can't connect to Taxi yet; its API
is described in [Taxi API](/docs/taxi/api).

Taxi's navigation has **Returns** and **Profile**, then **Docs** and **Settings**. Settings opens **Sharing**, the
first of its pages, which a second column lists; it isn't a page of its own. Insulin Apps' own settings pages
(Integrations, API access and Connect AI) appear there, after Sharing, only once Taxi offers them; a personal app has no
People page.
