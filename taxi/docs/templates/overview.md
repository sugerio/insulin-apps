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
   {{list listedPossessive}} 2026 returns: once the agency's forms are out ({{list listedOut}} are), a list of each entry, to type into the agency's own fill-in forms, until each agency says whether its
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
1040), with {{list returnForm}} for their residents, worked out with the 2026 rules. A
new tax year opens one country at a time, once all of its rules for that country are in. Each year prints only on its
own year's forms: while some of them aren't out yet, Finish names them by agency, and the download holds the forms
that are out and the worksheet. The 2026 Canadian forms (the T1, the TP-1 and the provincial and territorial forms)
aren't out yet, nor are California's 2026 forms, all of New York's, and the IRS's Schedule A, Form 8995 and Schedule
3-A, and of the states' 2026 forms Taxi prints only {{list overview.printed}} yet. A 2026 US return prints on the IRS's
2026 forms that are out (Form 1040 and Schedules 1, 1-A, 2, 3, C, D, SE, EIC and 8812, and Forms 1116, 2441, 6251, 2555,
8863, 8889, 8959 and 8960), with {{list printedDownload}}: Finish names the others the return needs as not out yet, and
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
itself). For 2026, it also prepares {{list overview.alsoPrepares}} for
their full-year residents, and a state's part-year resident or nonresident return where its section says so.
For another state, Taxi prepares the federal return only, and says to file the state return with other software. A state with no income tax
return (such as Texas or Florida) needs none.

{{run overview.shortParagraph}} See
[Tax basics](/docs/taxi/tax-basics#the-us-federal-return).

{{blocks overview.paragraphs}}

**State returns.** A state's return is prepared beside the federal one for a full-year resident of a state whose rules
Taxi has for the year (and for a part-year resident or nonresident where the state's section says so): its result and refund or amount owed are on the summary and on Finish, and its forms print after
the federal ones ({{list listedPossessive}} are listed instead, to type in, and {{list listedByHandPossessive}} to write by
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
taxes and {{list localTaxes}}.

{{list approvalStates}}, like California and New York (below), approve returns or
forms that
software prints for them, and none says whether its own form, filled in by software, needs that approval. So once every 2026 form of the
return is out, the state's and the IRS's, and Taxi prints them, Finish and the worksheet say so, once:

{{items overview.approvalItems}}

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
  inventory and more than one business come in later versions. Deductions asks the owner of a business with a profit
  about health insurance they paid for (Schedule 1, line 17) and about contributions to a SEP, a SIMPLE IRA or a solo
  401(k) for themselves (line 16): Taxi doesn't work out either yet, and a Yes says so on the return.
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
the self-employed health insurance deduction (Schedule 1, line 17, Form 7206), contributions to a SEP, SIMPLE or
qualified plan for yourself (line 16),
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
a credit left out makes the tax higher, never lower, so the return still prints. Taxi doesn't ask about educator
expenses (Schedule 1, line 11, and from 2026 the itemized deduction for them on Schedule A): a return with a Form W-2
says so on Finish and on the worksheet, and names the instructions that say who can take the deduction.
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

{{blocks overview.stateParts}}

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
{{list localityCode}}. An uploaded slip is kept as it was uploaded, so the SIN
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
