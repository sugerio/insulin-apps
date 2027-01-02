---
title: How Taxi works
description: What Taxi stores, how profiles are kept apart, how it computes a return, how saves stay consistent, the usage it reports to Insulin Apps, and its limits.
order: 5
---

This page explains what happens behind Taxi's pages. It is for people who want to know what is stored and how,
and for AI agents answering questions about the app.

## What is stored

Taxi keeps its own database. Each person has one profile, kept under the e-mail address they sign in with (in lower
case), with:

- **People:** name, relationship and birth date.
- **Tax years:** for each year and country, who is in it, the marital status on December 31, and a revision number that
  changes with each save. A profile can hold the same year for Canada and the United States, each a year of its own.
  Both returns are prepared together when your spouse is in the year.
- **Returns:** for each adult and year, the province (a US year: the state, or outside the United States) on December 31
  and whether they lived in the country all year.
- **Slips:** each adult's slips for the year, box by box as printed, and whether someone confirmed them against the
  paper slip (who and when).
- **Answers:** each adult's answers to the year's questions, such as an RRSP deduction or whether they had rental
  income. From 2026, an adult of a US year who didn't live all of it in the state they lived in on December 31 also gives
  where they lived: each state (at most three) and the day they started living in each after the first, never an address.
  It is kept with the year's answers while they answer that they didn't, removed when they answer that they did or clear
  that answer, or when they are taken out of the year or out of the profile, and never written to a log or a usage count.
- **Uploaded files:** each file uploaded for a year, kept as it was uploaded, with its name, size and fingerprint
  (SHA-256), and what reading it found. Slips read from a file link to it.
- **Shares:** the address of each person the profile is shared with, their role, who shared it and when.
- **History:** who made each change and when.

Every read and write is scoped to the open profile: your own, or one shared with you, which Taxi checks against its
shares on every request. Nobody reaches a profile through an organization: no organization's role counts in Taxi.

Taxi never asks for a SIN, a home address or bank details, and none of its fields holds them. Where a state's tax depends
on the place you lived, Taxi asks only for that place's code as the state's form asks it, never an address:
Indiana's county on January 1, for its county tax, Maryland's county or Baltimore City on December 31, for its local tax and Iowa's county and school district on December 31, for its school district and EMS surtaxes. An uploaded file is kept
as it was uploaded, so the SIN and address printed on a slip are in it. Deleting the file removes it, and so does a
new version of it that Taxi reads.

## How AI reads a slip

Each uploaded file (PDF, PNG or JPEG, up to 10 MiB) is sent on its own to Anthropic's Claude, with Insulin Apps' own
Anthropic key for Taxi, which Insulin Apps keeps as one of the app's secrets. AI reads up to 100 files a day for each
profile, so that everyone using the one key gets their turn. Every file it reads counts, whatever becomes of it (read
again, replaced by one of the same name, not saved because its slips are already in the year, or deleted); past that, a
file is stored but not read, and says so.
Without the key, files are stored but not read, and slips can be typed in by hand.

With the file, Claude gets the year, the names of the people in the year, the slip types the app reads with their
boxes, and notes on reading the documents of the year's country (`reading` in `year.yaml`). On a US year these are
Forms W-2, 1099-INT, 1099-DIV, 1099-B, 1099-R, 1099-NEC, SSA-1099, 1098, 1098-T and 1098-E. A box that holds a code,
not an amount (a 1099-R's distribution code, the part of Form 8949 a 1099-B summary is for, a 1099-B's checked Ordinary,
Collectibles, QOF or box 7 checkbox), is kept only when the
code is one the form can have; any other is marked for a person to enter at Confirm. A box the form doesn't print, which
the person enters (on a W-2, how much of box 1 is a pension from a nonqualified plan), isn't asked of it, and anything
it returns there is dropped. It answers in a fixed shape: each slip's type, the name on it, the
issuer, its boxes and the boxes it couldn't read clearly. It is told never to return an identification number (a
social insurance, social security or employer identification number), and no field of the answer can hold one. Taxi then checks the answer itself: only known
slip types and boxes are kept, amounts must be numbers (with no sign: a futures 1099-B's loss in boxes 8 to 11 is read without
it, which is enough for Taxi to say it can't take those boxes yet), a slip for another year is left out (the message says which),
and a slip already in the year, or printed twice in the file, isn't added again. Slips are never merged: a reading is
left out when it adds nothing to a slip already here (or to a fuller copy in the same file) of the same type, person
and issuer, that is, it has at least one amount, each of its amounts is on that slip with the same value, and each box
it couldn't read is one that slip has. Any other reading is added as a slip of its own, even a fuller or a blurred
copy, since two partly read slips of one issuer can be different slips. When it may be the same slip as another (same
type, person and issuer, and no box holding different amounts), the message says so, and Confirm marks it for the
person to remove one or keep both. The boxes a question's help tells the person to lower from what is printed (a US
1099-DIV's boxes 1b and 7, a 1099-INT's box 6) aren't compared, so an edited slip and a copy as printed are still
marked. Receipts are never matched: two can hold the same amount from the same place.
Claude gives a file one year, so a file holding documents of different years (a T4 and last year's notice of
assessment, say) is best uploaded one document at a time. Each slip goes to the adult whose name is on it. A slip
naming someone else in the year, such as a child's T4, isn't added, since they have no return here, and the message
says whose it is; a receipt for them, such as a child's medical receipt, stays in the return it was uploaded in. A
slip whose name matches no one in the year stays there too, marked to check whose it is. Every slip read this way
starts unconfirmed: someone checks it against the paper slip, on the Income, Deductions or Credits step that shows it
(each slip shows open there; Save and continue saves any changes and confirms the slips the step shows; a slip
removed there leaves its file on Upload) or at Confirm, where **Download the original file** saves the
file it was read from (on Upload documents, a file's name downloads it). A box is marked to check in one of two ways.
One with **no amount** is a box AI couldn't read at all: it shows as couldn't be read, and the slip can't be confirmed
until that box is entered (0 when it is blank on the paper slip). One marked **with its amount**, shown with (check), is
a box AI wasn't sure of, or one whose amount isn't in the file's text (below): compare it with the document and change
it if it differs; the slip can be confirmed as it stands. Saving the slip's boxes (Edit, or Save and continue) takes the
mark off every box that has an amount; a box that couldn't be read stays marked until it is entered.

A PDF a program made, rather than a scan, holds the numbers it prints as text. Once AI has read such a file, Taxi reads
that text as well, in the app's own server with unpdf (Mozilla's PDF.js), and looks there for each amount AI read, by
its value: 60,000.00, 60000 and $60,000 are one amount, as are 45 000,00 (a space between thousands and a decimal comma,
as Quebec's RL slips print it), and (1,234.00) and -1,234.00 stand for 1,234.00. It finds whole numbers only (1234 isn't
found in 123456789, nor in 12-3456789), dollars and cents printed in separate boxes side by side as one amount, and a
filled-in fillable form's values in its fields. An amount that isn't in the file is marked, with its amount, for a person
to check: Taxi never changes an amount, and never takes a mark off. A slip is checked only when another of its amounts
is in the file (one with cents, or of 100 or more: smaller whole numbers, such as box numbers and days, are on any
page), so a slip that is a picture under a line of text isn't marked whole. A mark is a reason to look, not a proof: a
number in the file may belong to another box, slip or year, and an amount AI added up where the document prints no total
is marked, since AI is told to copy amounts, never to add them up. What Taxi reads from the file's text stays in memory
while the file is read: it is never stored, logged, put in a message or sent anywhere, AI included. The file itself is
handled as any upload is (above): kept as uploaded and sent to AI to be read.

**Not checked:** PNG and JPEG files; scans and photos, so a PDF holding a picture of 400 pixels or more each way (as a
scanned page or a photo is, and a logo stored that large), or with a page that has no number in its text (a blank or
scanned page), isn't checked at all, even behind a digital cover page that prints the totals; a PDF that is encrypted
(even one that opens without a password), is damaged or is an XFA form (the IRS's fillable forms are); one of more than
2 MiB or 50 pages, or of more than 2 MiB once what it holds compressed is inflated; one showing more text than Taxi
reads (100,000 pieces of text or 500,000 characters); a PDF built in a way that could make reading it take unbounded
time or memory in the app's server, which Taxi tells from the file's bytes before reading it: one that embeds its fonts
(as many programs' PDFs do) or has Type 3 fonts, is compressed other than the usual way, maps very many codes in its
fonts, or holds reusable drawings (form XObjects) when its pages draw anything from elsewhere in the file; a slip none
of whose other amounts is in the file, such as a slip with a single amount; codes (a W-2's box 12 code) and amounts of
0. A box AI left out, or a slip read as someone else's or as another kind, isn't caught either. A reading that adds
nothing to a slip already in the year isn't added (above), and a mark it would have had goes with it.

Receipts and last year's notice of assessment are read the same way: RRSP contribution receipts (the contributions made
after the previous year's RRSP deadline, up to the year's own, 60 days after the year ends), official donation
receipts, medical receipts, and the notice of assessment for the year before. Donation and medical
receipts are added to the amounts claimed; what is entered by hand is what isn't on an uploaded receipt. RRSP receipts
and the notice of assessment give a starting amount for the RRSP deduction (the contributions, up to the deduction
limit) and for unused tuition, which the person checks and saves. Two receipts with the same amount from the same place
are both kept: a receipt is skipped only when the same file is uploaded again.

A file with the name of one already in the same return is a new version, changed or not: once it is read into slips,
it replaces the earlier file and every slip read from it (those start unconfirmed again). If the new version can't be
read into slips, the earlier one is kept. Files of the same name in two people's returns don't replace each other. A
file with the same content (its SHA-256) as one under another name isn't read or saved again, and files uploaded or
read again at the same time are checked against each other too. A file and its slips are saved together once all of it
is stored, so an upload that fails part-way changes nothing. A file that couldn't be read can be read again from what
was stored. Deleting a file deletes every slip read from it, confirmed or not, in whichever return it is; slips typed
in by hand stay.

## How a return is computed

All tax knowledge is in rule files, one folder per country and year: the year's numbers (rates, brackets, amounts),
each return line as a formula, the questions a formula can ask, and the slip types with their boxes. Each number names
its source. The rules for a new year list only what changed from the year before. A note that quotes an amount or a
birth year names the number it quotes, so the notes a new year keeps give its own: a 2026 return's give 2026's amounts,
such as the income where the age amount starts to go down, and its birth years (born in 1961 or earlier for the age
amount). The rules are part of the app's code, checked when it is built, and every change to them is reviewed.

A formula reads like the CRA's worksheet line, for example `min(param.canadaEmploymentAmount, line.T1.10100)`. Formulas
use a small, fixed set of operations, and the engine reads them itself: a rule file can't run code.

The engine computes all of a year's returns together, because a couple's returns depend on each other. Nothing it
computes is stored: each time a year is read, it computes again from what was entered. Each number is:

- **Complete:** everything it needs was entered.
- **Estimated:** a question it needs has no answer yet, so the question's usual answer was used (for example, no RRSP
  deduction).
- **Missing:** a question it needs has no answer and no usual answer.

Some choices are the app's, not questions: on a US return filed separately with both spouses' returns here, whether
both of you itemize or both take the standard deduction (federally, and on California's and New York's returns, each
apart from the others; on New York's, only when both of you live in New York and neither is considered unmarried under
IRC 7703(b)); and federally, when one of you files as head of household living apart from the other, whether that
spouse itemizes, which leaves the spouse filing separately no standard deduction. The engine works the year out each way and keeps the one where the two of you pay less in all (refunds
less amounts owed, state returns included). Until both returns can be worked out, it takes whichever deducts more:
together for two spouses filing separately, or on the head of household's own return (with line 12f's gifts from 2026)
when one of you files as head of household living apart. On a Minnesota return, the app also chooses between the 529 credit and the 529 subtraction (Schedule
M1529), for each return on its own, and keeps the one that leaves you better off.

Any number can be explained: its formula, the values that went into it, and so on down to the answers and the slip
boxes. Money is computed exactly, without rounding errors, and rounded to the cent where the CRA rounds.

## Hints

Hints are checks on each return, in `rules/<country>/<year>/hints.yaml` next to the other rules. A hint shows when its condition
holds for the return. It is one of:

- **A saving:** a change of answers, such as claiming both spouses' donations on one return. The engine computes both
  returns again with the change, and the hint shows only when the combined refund, less any balance owing, of the year's returns goes up by
  $1 or more. The saving shown is that difference, never an estimate.
- **Something to know or check:** for example, that interest is taxable even without a T5, or that RRSP contributions
  are over the limit on last year's notice of assessment plus $2,000.

Applying a saving saves its answers, so the return explains the change like any other answer. The answers it changed
are kept, so **Undo** puts them back. If you later change one of the answers it set, the saving is no longer applied.
If it still saves something, it shows as a hint again, which you can apply or dismiss. Your newer answers stay. A dismissed hint can be shown again.

The Canadian hints: claim both spouses' donations on one return; claim the family's medical expenses on one return (usually
the lower income), unless some are from before the marriage or the common-law partnership; transfer this year's tuition
the student doesn't need to their spouse, and the most of the provincial or territorial tuition the student's Schedule
(S11) allows; deduct RRSP contributions in a
later year when this year's income is in the lowest bracket; RRSP contributions over the limit; and interest without a
T5. Moving claims between the returns works only when both spouses' returns are prepared here.

The US hints are something to know, on the return of the person preparing when it is a joint return:

- **Filing jointly or separately would cost less.** For a married couple, the engine works out the year again with the
  other filing status, from what is stored, and the hint shows only when the two of you would pay $1 or more less.
  Filed separately, whether you itemize is the app's choice above, whichever costs the two of you less, and every dependant is
  on your return. What you paid with an extension request counts once either way: filed jointly, what each of you
  entered for your separate returns, together; filed separately, the joint return's amount, on your return. You change
  the filing status on Personal info: it changes who is on each return, so the hint can't be applied for you. From
  2026, a question the year filed the other way asks that nobody has answered yet, Schedule 3-A's two, counts as No:
  its refunded part isn't counted. Where filing the other way would save only with a Yes on both, the hint says it may
  raise your refund, with no amount, and Taxi asks the questions if you switch. The choice to itemize or not counts them
  the same way. From 2026, the hint about filing jointly also says when filing separately keeps the earned income credit
  and the care credit, for spouses who lived apart.
- **A penalty for paying too little during the year** (Form 2210), when the amount owed is $1,000 or more and more
  than a tenth of the tax on the return. The app doesn't work out the penalty.
- **Interest without a 1099-INT**, which is taxable even when no form was sent.
- **Your spouse must itemize on their California return too.** Filing separately with only your return here, when your
  California return itemizes and you haven't said your spouse itemizes on theirs: if your spouse files a California
  return, they must itemize on it as well (Form 540, line 18).
- **Tax withheld on 1099s, counted for you.** When a 1099-INT, 1099-DIV, 1099-NEC or 1099-R shows state or local tax
  withheld and you also entered state and local income tax you paid, a reminder not to include that withholding in it:
  the question used to ask for the tax not on a W-2.

## Tax years and their forms

A tax year opens one country at a time. A year's rules (`rules/<country>/<year>/`) arrive over several releases, so a
year Taxi has rules for isn't offered until it is open for that country, once all of its rules there are in: the
federal return, and each state, province and territory Taxi prepares. Until then Returns doesn't offer it in that
country, starting it is refused, and every path that names it is refused: while the year is open in the other
country, saying Taxi doesn't prepare that year's returns there yet, and while it is open in neither, naming the years
Taxi prepares. Today 2025 and 2026 are open for Canada and the United States. For 2026, that is Canada's federal
return, every province and territory, and Quebec's TP-1; and the United States' federal return, with California's Form 540, New York's Form IT-201, Virginia's Form 760, Ohio's Form IT 1040, Oklahoma's Form 511, Pennsylvania's PA-40, Georgia's Form 500, North Carolina's Form D-400, Massachusetts's Form 1, Minnesota's Form M1, Delaware's Form PIT-RES, Illinois's Form IL-1040, New Jersey's NJ-1040, Arizona's Form 140, Colorado's Form DR 0104, Wisconsin's Form 1, Louisiana's Form IT-540, South Carolina's Form SC1040, the District of Columbia's Form D-40, Montana's Form 2, Nebraska's Form 1040N, Oregon's Form OR-40, Rhode Island's Form RI-1040, Hawaii's Form N-11, Kansas's Form K-40, Kentucky's Form 740, Missouri's Form MO-1040, New Mexico's Form PIT-1, West Virginia's Form IT-140, Indiana's Form IT-40, Utah's Form TC-40, Alabama's Form 40, Connecticut's Form CT-1040, Iowa's Form IA 1040, Mississippi's Form 80-105, North Dakota's Form ND-1, Maryland's Form 502, Vermont's Form IN-111 and Arkansas's Form AR1000F for their residents.

A year's rules extend the year before's and list only what changed, except its forms: a year prints only the forms it
lists itself, each checked against its own year's PDF by its SHA-256, and never on an earlier year's PDF. The agencies
put out a year's forms from December to February. While a form the return needs isn't out yet for its year, Finish
says the return isn't ready to file and names each such form by agency (the IRS, California's Franchise Tax Board, New
York's Department of Taxation and Finance, the CRA, Revenu Québec, or another state's own agency). The download then holds the forms that are out,
filled in, and the worksheet, which names the missing forms first; with none out, it is the worksheet alone. Don't file
until every form is out. None of the 2026 Canadian forms is out yet: a 2026 Canadian return is worked out with the 2026
rules, every result line explained, and Finish and the worksheet name the forms not out yet by agency (the CRA's T1, its
schedules and the provincial and territorial forms; Revenu Québec's TP-1 and its schedules). A finished 2026 return
downloads the worksheet alone, with no form, until they are out; once Revenu Québec's 2026 forms are out, it lists what
to copy onto them by hand, as for 2025 (below), as Taxi fills in none of Revenu Québec's forms. What a 2025 Canadian return can't do it can't do for
2026 either (a return for someone who has died, a disposition of crypto-assets), in the 2026 return's own words, and a
person without a SIN gets the same cover letter, proof of identity and pointer to Form T1261. Where a 2026 return needs
an amount the CRA hasn't published for 2026 yet, such as the Canada workers benefit's for a resident of Quebec, Alberta
or Nunavut with a lower income, it says so and can't be finished until it is.

Not all of the IRS's and the states' 2026 forms are out yet either. The 2026 rules list the IRS's 2026 forms that were
final on December 28, 2026 (Form 1040 and Schedules 1, 1-A, 2, 3, C, D, SE, EIC and 8812, and Forms 1116, 2441, 6251,
2555, 8863, 8889, 8959 and 8960, each measured on its own 2026 PDF), and Virginia's, New Jersey's, New York's that are out (below), Arizona's, Indiana's, Kansas's, Wisconsin's, Iowa's, Oklahoma's and Nebraska's:
a 2026 US return is worked out with the 2026 rules, every result line explained, and Finish and the worksheet name the
forms not out yet by agency (the IRS's Schedule A and Form 8995, and Schedule 3-A, new for 2026, for the refundable
credits; California's Franchise Tax Board's Form 540 and its schedules; New York's Department of Taxation and Finance's
Form IT-201;
Ohio's Form IT 1040, Pennsylvania's PA-40, Georgia's Form 500, North Carolina's Form D-400 and its schedules, in their web-fill versions, Massachusetts's Form 1, Delaware's Form PIT-RES with Schedules PIT-RSA and PIT-RSS, Illinois's Form IL-1040, Colorado's Form DR 0104, Louisiana's Form IT-540, South Carolina's Form SC1040 with Schedule ADJ, the District of Columbia's Form D-40 and its schedules, Montana's Form 2 and Schedule I, Oregon's Form OR-40 with Schedules OR-ASC and OR-A, Rhode Island's Form RI-1040 and its schedules, Hawaii's Form N-11 and its schedules, Kentucky's Form 740 and its schedules, New Mexico's Form PIT-1 with Schedules PIT-ADJ and PIT-RC, West Virginia's Form IT-140 and its schedules, Utah's Form TC-40 and its schedules, Alabama's Form 40 with its schedules, Mississippi's Form 80-105 and its schedules, North Dakota's Form ND-1, Maryland's Form 502 and its forms, Vermont's Form IN-111 and its schedules and Arkansas's Form AR1000F and its schedules, by their own agencies). A form new in a year, which
no earlier year has, is named the same way, by the agency that publishes it, until Taxi prints it.
A finished 2026 US return downloads the IRS's 2026 forms it uses, filled in, then Virginia's forms, filled in, for a Virginia return, New Jersey's for a New Jersey return, New York's that are out for a New York return, Arizona's for an Arizona return, Indiana's for an Indiana return, Kansas's for a Kansas return, Wisconsin's for a Wisconsin return, Iowa's for an Iowa return, the list of Minnesota's entries for a Minnesota return, Oklahoma's for an Oklahoma return, the list of Connecticut's entries for a Connecticut return, the list of Missouri's entries for a Missouri return, and Nebraska's for a Nebraska return,
and the worksheet; a form not out yet is named there until Taxi adds it. On Form 1040, Taxi ticks Yes to the new
question about work authorization for each adult with a social security number valid for employment, and leaves both
boxes blank otherwise; Finish says which, for the person to confirm or tick before signing. On Schedule 1-A, it writes
the totals of the tips and overtime (lines 5, 7 and 17) and leaves the rows that list each employer or business to the
person, as Finish and the worksheet say. California's 2026 AGI
limitation amounts aren't published yet: a California return they could change (a federal AGI over 2025's amounts) isn't
worked out until they are, and their source, shown with the line that uses it and on the worksheet, says so.

## The CRA's forms

A finished return downloads as one PDF: the CRA's own T1, the schedules and forms the return uses (such as Schedule 9,
Schedule 11, Form T2125 or Form T778, each only when it applies), the provincial forms, then a worksheet. Finished means
nothing is left on Personal info (the marital status, the province on December 31 and whether the person lived in
Canada all year are given), every slip is there and confirmed (a kind of income added without its slip is missing),
every line is worked out from answers, and nothing is left that the app doesn't handle. Until then Finish lists what is
left under Before you file, and the download is refused.

- The forms are the CRA's print versions. The first time anyone prints a return on a form, Taxi downloads it from
  canada.ca and keeps it in its database, one copy for everyone. It checks each file against the one it was measured on, and refuses to fill
  a form the CRA has changed, rather than write amounts in the wrong places. When canada.ca doesn't send a form within
  15 seconds, the print is refused with a message to try again later. Finish says the forms
  are being prepared while they are, and shows that message if they can't be. The PDF is saved as a file, not opened in
  a new tab: the app can run in a frame inside Insulin Apps, which opens none.
- Each amount is written in its box, by row number, from the same lines as the estimate, in black ink. A box that is
  zero is left blank. A negative amount is in brackets on the CRA's, the IRS's and California's forms, and has a minus
  sign on New York's, and in the list for Revenu Québec's; New York's amounts have no commas either, as its instructions ask.
  Virginia's are whole dollars, one digit to a box with no comma, and a negative one has no sign but the LOSS box beside its line filled; its ovals are filled, not marked with an X. Oklahoma's are whole dollars, with a minus sign before a negative amount, no commas and words in capitals, as the Oklahoma Tax Commission's guidelines for software ask. Kansas's are whole dollars before the "00" each box prints, and a negative one has no sign but the minus box beside its line shaded. Indiana's are whole dollars, with a minus sign for a negative amount and no commas, as its instructions ask. Iowa's have a minus sign for a negative amount, and each amount's cents, "00" for a whole dollar amount, in a box of their own. The tax
  bracket tables are filled in the column of your bracket. A number of children or months is written as a whole number.
- The PDF asks to be printed at actual size (its print scaling is set to none), not shrunk to fit the paper, so each box
  stays where the agency drew it: keep that setting when you print.
- A name or employer too long for its box is written smaller, but never below 8 points, the smallest the IRS allows on
  a form. One that still doesn't fit is left blank, and the worksheet lists it under "Still to do by hand", with its
  form, page and box, for you to write in.
- Text prints as you typed it: in Helvetica, and the letters Helvetica lacks (Polish, Czech or Vietnamese letters,
  Greek, Cyrillic) in Noto Sans, a font Taxi includes. Taxi can't print other scripts, such as Chinese, Japanese or
  Korean writing, Arabic, Hebrew, Armenian, Georgian, Thai or the scripts of India, or emoji: a box on a form with such
  a character is left blank and listed under "Still to do by hand", and the worksheet and the list for Revenu Québec's
  forms show each such character as ◌, and say so under their title.
- Step 1 of the T1 gets the name (split at its last space into first and last name), date of birth, marital status,
  province of residence, the spouse's or partner's first name and net income, and the foreign property answer. Taxi
  never asks for a social insurance number, an address or bank details, so those boxes stay blank.
- A couple's returns read each other (the spouse amount reads the other's net income), so what is left on the other
  person's Personal info, their slips not confirmed or missing, and what the app doesn't handle on their return hold
  this return's forms too, as does a question left on their return that a line of this one waits on. On a joint return,
  every question left on the spouse's part holds the forms, even one no line reads (which number the spouse has, which
  decides Form W-7 and where the return is mailed). Finish names each under the other person, with a link to it.
- A row Taxi doesn't know (a dependant's details, each expense category, a property's address) is left blank. The
  worksheet lists the slips, the answers the return uses ("Answers this return uses"; on a joint return, each spouse's
  under their name), the hints applied and every line with its formula. It never lists an answer about which number a
  person has, nor about a registered domestic partnership, a partner who isn't a spouse or an earlier marriage. Nor does
  it list an answer the return doesn't read: one kept from an earlier run in another state or province, one under a
  question answered no, or one only your spouse's or partner's own return reads. Each stays saved. The first two change
  nothing, and the steps don't show them until a return asks their question again; the last changes the other return,
  and your steps still show it. Each answer or amount is on the right, beside its question; one too long to fit there
  goes on a line of its own under the question (on more than one line if it needs them), never over it. A question and
  its answer go on the same page, unless together they are longer than a page.
- A US return prints on the IRS's own forms: Form 1040, then each schedule and form the return uses, in the order the
  IRS asks them attached (Schedules 1, 1-A, 2, 3, A, C, D and SE, Form 1116 for each category, Forms 2441, 6251 and
  2555, Schedule EIC, Schedule 8812, and Forms 8863, 8889, 8995, 8959 and 8960). On a joint return each spouse with a business gets their own Schedule C
  and SE, and each spouse with an HSA their own Form 8889. Form 6251 prints when there is an AMT to pay; for 2026, as the
  Instructions for Form 6251 ask (Who Must File), when its line 7 is more than line 10, even with no AMT to pay, or when
  lines 2c through 3 add up to less than zero and line 7 would be more than line 10 without them. Form 8863 has
  one page 2 for each student: Taxi fills it in for one student (you, else your spouse, else the first dependant), and
  the worksheet asks for a copy for each other student. Lines 6 and 17 of Form 8863 are decimals: the digit before the
  point and the three after it are written in their own boxes.
  Taxi downloads them from irs.gov the first time, and checks each file the same way. Form 1040 gets the names, the
  filing status, the digital asset answer (Yes on a joint return when either of you answered Yes), the standard deduction
  boxes, and each dependent's name, relationship and boxes (four at most; the
  worksheet lists the others for the statement the IRS asks for). Each schedule gets the names on the return. On a
  joint return there is one PDF, the person preparing's. The social security numbers, the address and the questions
  Taxi doesn't ask stay blank, as do the care providers on Form 2441.
- A California return prints after the federal forms on the Franchise Tax Board's own forms: Form 540, then Schedule
  CA (540) when California changes an amount or Form 540 itemizes, Schedule P (540) when there is a California AMT or
  the care credit is limited by it, form FTB 3506 for the care credit and form FTB 3514 for the California earned
  income, Young Child and Foster Youth tax credits. Taxi downloads them from ftb.ca.gov and checks each file the same
  way. FTB's fill-in fields carry their line in a tooltip, which places each row; FTB's forms are in whole dollars, with
  the cents printed. Lines 7 and 9 of form FTB 3506 are decimals: their two digits are written in the boxes after the
  point printed on the form. Lines 26, 27, 37 and 38 of form FTB 3514 are decimals too, with the decimal point printed
  on the form: the whole part goes in the box before it (0 when under 1) and the two digits after the point in the box
  after it, so 15.70 is written 15 and 70. Form 540 gets the names, the filing status, the exemption boxes and up to
  three dependents. Form FTB 3514's Part III gets the name of each qualifying child, up to three, the youngest first, as
  a child under 6 must be listed there; their other details stay blank. On form FTB 3514's Part IX, the Foster Youth
  Tax Credit, Taxi checks line 31's box for each person
  who claims the credit: a (Primary Taxpayer) for the person preparing, whose name Form 540 lists first, and b
  (Spouse/RDP) for the spouse on a joint return. It never fills in line 32 (a name in foster care different from the
  one on the return) or line 33 (each claimant's own consent for the California Department of Social Services to
  confirm their eligibility to the Franchise Tax Board, or else a letter from a county or state agency, or other proof,
  attached to the return). The worksheet says where to mail Form 540 (apart from the federal return) and what is left
  to fill in, Part IX's lines 32 and 33 included when there is a Foster Youth Tax Credit. Finish and the worksheet also
  say, once, that the Franchise Tax Board hasn't confirmed whether a return printed this way (its own forms, filled in
  by Taxi) needs its approval: software developers need the FTB's written approval for the substitute forms they use
  (FTB Publication 1345), and the FTB hasn't said whether its own form, filled in by software, is one.
- A nonresident's New York return (Form IT-203, not out for 2026) prints Form IT-203-B's Schedule A when some workdays were
  outside New York State (its fields are named by their line's letter and the job's column: `aA` is line 1a; the days are
  whole numbers, line 1n a decimal to the fourth place, such as 0.8712), or blank for Schedule B with item H's Yes; Form IT-2;
  and, with a joint return where only one spouse had New York income, Form IT-203-C (the current 12/24 edition, with the
  tax year written in).
- A New York return prints after the federal forms on the Department of Taxation and Finance's own forms: Form IT-201,
  then Form IT-196 when the New York return itemizes, Forms IT-213, IT-215, IT-216, IT-270 and IT-272 when their credit
  applies, and Form IT-2 (and Form IT-1099-R for a 1099-R with New York tax withheld) last. Taxi downloads them from
  tax.ny.gov and checks each file the same way. New York's fill-in fields are named for their line (`Line33`, `6
  dollars15`), which places each row; the forms are in whole dollars, with the cents printed. Line 5 of Form IT-270, the
  share of the New York City income tax elimination credit, is a decimal written to the fourth place, as the form asks:
  0.6686, or 1.0000 when the whole credit applies. Form IT-201 gets the names,
  the filing status, items B and C, the months in New York City or Yonkers, and up to seven dependents. Form IT-216's
  line 3 lists every qualifying person federal Form 2441 counts, and no one else, youngest first (by the latest date of
  birth; people born the same day in the order Profile lists them, children before other dependants and then the order
  you entered them, Taxi's choice), in its five rows: column C is what
  was paid for their care less what a dependent care account paid, in whole dollars, with 0 for a person with no care
  paid or one the account paid for in full, and column D's "Person with disability" is marked for one who can't care
  for themselves, at any age. With more than five, the worksheet lists the others for the separate sheet New York asks
  for, each with columns A to D as the form would print them, and says to write your name and SSN on it and submit it
  with Form IT-216. Columns E and F (the social security number and date of birth) stay for you to fill in, on the
  form and on the sheet. Line 3a is the total of every qualifying person's whole-dollar amount, the sheet's too; line
  23, which only a New York City resident with federal AGI of $30,000 or less fills in, is the total of those amounts
  for the persons under 4. Form 2441's line 2 lists every qualifying person the form counts, and no one else: column
  (d) is each person's care less their share of the excluded benefits (line 28), to the cent, so it adds up to line 30,
  with 0.00 for a person with no care paid or one whose care their share of line 28 covers in full, and column (c) is
  ticked for one 14 or older who can't care for themselves. With more than three, the form takes the three with the
  highest column (d) (equal amounts in the order Profile lists them: children before other dependants, the oldest first,
  then the order you entered them) and its box on line 2 is checked; the worksheet
  lists the others for the statement the IRS asks for, with columns (a), (c) and (d), and says to put your name and
  SSN on it. Column (b), the social security number, stays for you. Part III is printed whole, its zeros too, when
  there are dependent care benefits for 2025 or carried over from 2024. The 2025 Form IT-216's line 13, the New York
  State limitation decimal for the New York AGI, is written with the three decimals of the limitation table in
  IT-216-I: 1.100, 1.099, 1.000 or 0.476, and line 14 multiplies by all three. Form IT-2 gets a
  record for each W-2, two to a form: the employer, boxes 1, 8, 10 and 11, and the state and local boxes. Form IT-1099-R
  gets a record for each 1099-R with New York tax withheld, three to a form: the payer, boxes 1, 2a and 7, and the state
  and local boxes (14 and 16 to 19). On both, each amount of a W-2 or 1099-R is written in whole dollars, as New York
  asks: cents under 50 are left out, and 50 cents or more round up to the next dollar. Lines 72 to 74 of Form IT-201
  are the totals of those entries. The worksheet asks for another
  copy when there are more (filled in the same way, in whole dollars), says where to mail Form IT-201 (apart from the
  federal return), and what is left to fill in. Finish and the worksheet also say, once, that the New York State
  Department of Taxation and Finance hasn't confirmed whether a return printed this way (its own forms, filled in by
  Taxi) needs its approval: software vendors need its approval for the substitute forms they produce (its Publication
  75), which doesn't say whether its own form, filled in by software, is one.
- A 2026 New York return prints on the nine 2026 forms the Department has put out, each when the return needs it, in
  this order: Form IT-196, IT-225 (code S-145 on line 10a for the qualified tips of Form IT-201, line 31, with its totals),
  IT-213, IT-215, IT-216, IT-270 and IT-272, then IT-2 and IT-1099-R. Form IT-201 isn't out for 2026 yet: Finish and the
  worksheet name it as not out yet, and the return isn't ready to file until Taxi prints it. The 2026 forms also print
  what 2025's left to the person: Form IT-215's line 3 (Yes on a separate return), line 4's Full-time student and Person
  with disability boxes (as on Schedule EIC, lines 4a and 4b), its relationship only where one word is true (Child,
  Foster child or Sibling; a grandchild's, niece's or nephew's is left to write) and line 8, the business income of
  Earned Income Credit Worksheet B (Schedule C's net profit less the deductible part of self-employment tax); Form
  IT-216's 2026 lines (line 1's count and table of qualifying individuals, lines 2 to 16, line 9 and line 18 to the fourth
  decimal place), its line A on a separate return that meets the special conditions, and its New York City lines 17 to
  21 only for a filer who qualifies for the city's credit; Form IT-270's Part 1, A to E; Form IT-272's Part 1, each
  student with lines D, G, H and I (you, then your spouse, then each dependent), and the spouse's name on a separate
  return; Form IT-196's gifts on lines 16a to 19, line 48 as 0 and the box above line 40 (over $209,850, for every filing
  status); Form IT-2's box 8a and box 12a with code W, and its local boxes only for New York City or Yonkers; and a Form
  IT-1099-R record for each 1099-R with New York State, New York City or Yonkers tax, its local boxes only for New York
  City or Yonkers. A seventh qualifying child (Form IT-213), a sixth qualifying individual (Form IT-216) and a fourth
  student (Form IT-272) are listed on the worksheet, for Form IT-213-ATT, the separate sheet and the statement each form
  asks for.
- A 2026 Virginia return prints on Virginia's own 2026 forms (Form 760, with Schedule ADJ and Virginia Schedule A when the return has them), written in as Virginia asks: whole dollars, each amount one digit to a box with no comma, a negative amount without a sign and the LOSS box beside its line filled, ovals filled, and the first four letters of each last name in capitals, one to a box, beside the Social Security numbers. The pages are otherwise as Virginia prints them, its barcode included. Schedule ADJ's table of the family above its line 10 is left to the person, with the Social Security numbers, the address, the locality code and the dates of birth. A 2026 Oklahoma return prints on the Oklahoma Tax Commission's own 2026 forms: Form 511 with the schedule pages the return uses (Schedules 511-A to 511-D, 511-F and 511-G), Form 511-EIC with the Oklahoma earned income credit and Form 538-S with the sales tax relief credit, written in as the Commission's guidelines for software ask: whole dollars, a minus sign for a negative amount, no commas, and capitals. A 2026 New Jersey return prints on the Division of Taxation's own NJ-1040 and its schedules, out since December 7, 2026: each amount one digit to a box, its cents in the cents boxes, with nothing the form prints (no comma or point), "0" and "00" on line 51 when no use tax is due, and never a loss: the NJ-1040 takes none, so a negative amount on it stops the printing. Its schedules (NJ-BUS-1, NJ-BUS-2, NJ-DOP and NJ-HCC) have each amount's dollars and cents in boxes of their own, and Schedule NJ-COJ its amounts in whole dollars, with line 3 as the percentage it prints (seven decimals of the ratio). Taxi prints their totals, and the worksheet says what's left to write: each business's row on NJ-BUS-1, each sale on NJ-DOP's line 1, the other state's name and jurisdiction code on Schedule NJ-COJ's line 1 (and the code on the NJ-1040's line 44), and on the NJ-1040 a qualifying widow(er)'s year of the spouse's death (line 5), or the spouse's social security number of someone filing separately (line 3). The NJ-1040NR has each amount's dollars and cents in boxes of their own, column A (everywhere) beside column B (New Jersey sources), and line 41 the income percentage before the "%" it prints; Taxi answers its question of a dwelling in New Jersey Yes for someone who lived there part of the year, and the worksheet says to write by hand that home in Part IV. A part-year resident's NJ-1040 has the dates they lived in New Jersey at its top, each month and day in its two boxes, and the NJ-1040NR the same dates under NJ Residency Status (as 01/01/26 to 04/30/26). A 2026 Arizona return prints on the Arizona Department of Revenue's own Form 140, out since December 15, 2026, in whole dollars (the form prints the "00"), with "0" on lines 20 to 23 where there is nothing, and the number in boxes 8 to 10b, never a check mark: pages 1 and 2 always, pages 3 and 4 together when either has something on it (the charitable increase on page 3, dependents past the third on page 4), and page 6 when it has the other subtractions; page 5, the other additions, which Taxi refuses, never. Arizona's Schedule A prints when Arizona itemizes and it changes the federal amount. A 2026 Wisconsin return prints on the Wisconsin Department of Revenue's own 2026 forms: all five pages of Form 1, as Wisconsin asks, and Schedules I, AD, SB, WD and WI-2441 when the return has them, each amount in whole dollars, as the forms ask ("NO COMMAS; NO CENTS"). The schedules you fill in yourself, Schedule H or H-EZ for the homestead credit, Schedule PS and Schedule CS, are named on Finish and the worksheet to attach when the return uses them. A 2026 Nebraska return prints on the Nebraska Department of Revenue's own 2026 forms: all three pages of Form 1040N, and Schedule I, Form 2441N, Form PTC and the Form 1040N-V payment voucher when the return has them, in whole dollars beside the "00" the forms print, a negative amount with a minus sign, line 5 and line 59 written even when they are 0, and both questions at the top of page 1 answered. The high school district code, the Social Security numbers and Form PTC's parcels are left to the person. A 2026 Kansas return prints on the Kansas Department of Revenue's own 2026 forms (Form K-40, with Schedule S when line 2 has a modification and Kansas Schedule A when you itemize for Kansas), written in as Kansas asks: whole dollars before the printed "00", a negative amount without a sign and the minus box beside its line shaded, the exemptions' counts as numbers, an X in each box, and names in capitals. The pages are otherwise as Kansas prints them, their QR code and form numbers included. The first four letters of each last name, the Social Security numbers, the address, the school district number and county abbreviation and each dependant's date of birth are left to the person. A 2026 Indiana return prints on the Indiana Department of Revenue's own 2026 forms, Form IT-40 (both pages), Schedules 3 and 7 and Schedule CT-40 always, and the other schedules when they have a line, in the Department's sequence order: in whole dollars, a negative amount with a minus sign, no commas, and CT-40's county rate as the digits after the "0." the form prints. The Social Security numbers, the address and the code of the county where each of you worked on January 1 are left to the person, as the worksheet says. A 2026 Iowa return prints on the Iowa Department of Revenue's own 2026 fill-in Form IA 1040, all six pages (its Schedule 1 on page 5), each page after the first with the names, an X in each box it ticks, and the county number in two digits and the school district number in four, zeros included, from the county and school district you lived in on December 31. Taxi adds nothing else to the pages: no barcode or text of its own. The Social Security numbers, the address, the dates of birth, the phone and driver's license numbers and the direct deposit are left to the person, who signs it. Iowa lets an exact copy of a Department form be used without its approval (Iowa Administrative Code 701—8.3(2)(a)), so Finish and the worksheet say nothing of approval for an Iowa return. An Ohio, Pennsylvania, Georgia, Colorado, Louisiana, South Carolina, Oregon, Hawaii, New Mexico, Alabama, North Dakota or Maryland
  return isn't printed on the state's own forms until its 2026 forms are out and Taxi adds them: until then Finish and
  the worksheet name them as not out yet. Until every 2026 form of the return is
  out, the IRS's too, Finish and the worksheet don't say how to file the state's return or where to mail it. Once they
  are and Taxi prints them, Finish and the worksheet also say, once, what the state's agency hasn't confirmed:
  - the Virginia Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: software companies agree to submit their computer-generated Virginia forms for its
    approval, and not to let them be printed until it approves them (its 2026 Tax Software Provider Letter of Intent);
  - the Ohio Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it approves the software that produces paper Ohio returns with a 2D barcode (its Approved
    Software Products list, with each product's paper forms approval), and Taxi adds none;
  - the Oklahoma Tax Commission hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi)
    needs its approval: its 2026 Software Developer Guidelines require its approval of every form software reproduces
    ("Forms that have not been approved by the OTC may not be used");
  - the Pennsylvania Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in
    by Taxi) needs its approval: it approves the forms software prints, vendor by vendor and form by form, the PA-40
    included (its Approved Forms Software Vendors lists);
  - the Georgia Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: software that prints Form 500 must be approved and print a 2D barcode (its 2026 Print and
    Electronic Returns Letter of Intent), and Taxi adds none;
  - the New Jersey Division of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it approves software to produce its paper NJ-1040 after testing it;
  - the Arizona Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it asks that locally-produced or computer-generated forms be approved in advance (its GTP
    96-2);
  - the Colorado Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it approves substitute tax forms that software generates (form DR 4694), and its 2026
    handbook asks for a 2D barcode on a DR 0104 filed on paper using tax software, which Taxi doesn't add;
  - the Wisconsin Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it accepts reproductions of its barcoded official forms, Form 1 among them, only with its prior
    approval, and no published rule says whether its own fill-in Form 1, filled in by software, is one;
  - the Louisiana Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it approves the software that prints its returns, vendor by vendor and form by form, its
    paper IT-540-2D included (its Approved Software Vendors page);
  - the South Carolina Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled
    in by Taxi) needs its approval: software companies agree to submit their computer-generated South Carolina forms for
    its approval, and not to let forms be printed until it approves them (its 2026 Software Developer Letter of Intent),
    which counts its own PDFs, supplied by software, among the ways of providing them;
  - the Nebraska Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: its Guidelines for Substitute Nebraska Tax Forms (7-203) ask for its written approval of
    any computer-produced Nebraska form it doesn't furnish;
  - the Oregon Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: its rule on substitute tax forms (OAR 150-314-0169) says they must be approved before
    they are used, asks for a 2D barcode on forms software generates, which Taxi doesn't add, and says a return on a
    form that doesn't meet it may be rejected;
  - the Hawaii Department of Taxation hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it accepts only reproduced forms approved through its Forms Reproduction Program, every
    year (its Publication EF-4), and publishes no exception for its own writeable Form N-11 filled in by software;
  - the Kansas Department of Revenue hasn't confirmed whether a return printed this way (its own forms, filled in by
    Taxi) needs its approval: it asks for an original preprinted form or an approved computer-generated version;
  - the New Mexico Taxation and Revenue Department hasn't confirmed whether a return printed this way (its own forms,
    filled in by Taxi) needs its approval: its instructions say forms a software product generates must first be
    approved, while its regulation lets an exact reproduction of its forms be used without approval;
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
  - the Comptroller of Maryland hasn't confirmed whether a return printed this way (its own forms, filled in by Taxi)
    needs its approval: its rules let a person fill in its official forms by computer without approval, but give each
    software vendor its own barcode on Form 502, exempt from approval only forms without a barcode, and its booklet says
    a computer-prepared form needs advance approval.

  None of the 20 says whether its own form, filled in by software, needs that approval.
- A 2026 North Carolina return isn't printed on the North Carolina Department of Revenue's forms: the Department's
  rules require its approval before tax software uses them ("Any person who reproduces a form of the Department for use
  by a taxpayer", 17 NCAC 01C .0601), so Taxi doesn't fill them in until the Department answers whether they reach
  Taxi. Until the North Carolina Department of Revenue says whether its rules for tax software let Taxi fill in its
  forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from ncdor.gov, then print,
  sign and mail those forms, not Taxi's list. Finish and the worksheet say so, and where to mail the forms, once North
  Carolina's 2026 forms are out; until then they name Form D-400 and its schedules, the web-fill versions, as not out
  yet.
- A 2026 Massachusetts return is never printed on the Massachusetts Department of Revenue's forms: its rules for tax
  software reach any software that produces its forms, and say it may reject a paper Form 1 produced by software without
  its 2D barcode, so Taxi doesn't draw on them until the Department answers. Until the Massachusetts Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from mass.gov, then print, sign and mail those forms, not Taxi's list.
  Until the Department's final 2026 forms are out, Finish and the worksheet name Form 1 as not out yet.
- A 2026 Minnesota return is never printed on the Minnesota Department of Revenue's forms: the Department asks a provider
  of tax preparation software for its individual income tax to submit a Letter of Intent to register the software, so
  Taxi doesn't draw on them until the Department answers. Until the Minnesota Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from revenue.state.mn.us, then print, sign and mail those forms, not Taxi's list.
  Minnesota's 2026 forms are out: the download lists their entries, after the forms that are out and before the
  worksheet.
- A 2026 Missouri return is never printed on the Missouri Department of Revenue's forms: its guidelines for reproduced
  forms (Form 5629) make every developer that reproduces them register (Form 4349) and put its own vendor code in each
  page's barcode, so Taxi doesn't draw on them until the Department answers. Until the Missouri Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms from dor.mo.gov, then print, sign and mail those forms, not Taxi's list.
  Its 2026 forms are out: the download lists their entries, after the forms that are out and before the worksheet.
- A 2026 Delaware return is never printed on the Delaware Division of Revenue's forms: the Division's rules ask each form
  of a Delaware return in a software package to get its approval ("To include a Delaware tax return in your software
  package, each form must receive OCR Approval by the Delaware Division of Revenue"), and say it may reject the returns
  submitted using a software company's products, so Taxi doesn't draw on them until the Division answers. Until the
  Delaware Division of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry
  instead: type them into the Division's own fill-in forms from revenue.delaware.gov, then print, sign and mail those
  forms, not Taxi's list. Finish and the worksheet say so, and where to mail the forms, once Delaware's 2026 forms are
  out; until then they name Form PIT-RES and Schedules PIT-RSA and PIT-RSS, the fill-in versions, as not out yet.
- A 2026 Illinois return isn't printed on Illinois's own forms until its final 2026 forms are out (expected in
  January 2027) and Taxi adds them: until then Finish and the worksheet name Form IL-1040 as not out yet, by the
  Illinois Department of Revenue, and don't say how to file it or where to mail it.
- A 2026 District of Columbia return isn't printed on the Office of Tax and Revenue's forms: the Office requires "All
  software providers who offer tax preparation software for electronic and paper tax forms" to register, and a substitute
  form to be approved in advance, so Taxi doesn't fill them in until the Office answers whether that reaches Taxi. Until
  the Office of Tax and Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry
  instead: type them into the Office's own fill-in forms from otr.cfo.dc.gov, then print, sign and mail those forms, not
  Taxi's list. Finish and the worksheet say so, and where to mail the forms, once the District of Columbia's 2026 forms
  are out; until then they name Form D-40 and its schedules as not out yet.
- A 2026 Montana return isn't printed on the Montana Department of Revenue's forms: the Department asks every company
  that reproduces its forms, software using its official form included, to register them each year ("All companies
  that will reproduce State of Montana tax forms must complete substitute form registration annually", its 2026 Income
  Tax Letter of Intent), so Taxi doesn't fill them in until the Department answers whether this reaches Taxi. Until the
  Montana Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each
  entry instead: type them into the Department's own fill-in forms from revenue.mt.gov, then print, sign and mail those
  forms, not Taxi's list. Finish and the worksheet say so, and where to mail the forms, once Montana's 2026 forms are
  out; until then they name Form 2 and Schedule I as not out yet.
- A 2026 Rhode Island return isn't printed on the Rhode Island Division of Taxation's forms: the Division's Form
  Specifications bind software developers, and say forms that don't follow them "may result in completed tax forms
  submitted by the public, being rejected by the Rhode Island Division of Taxation", so Taxi doesn't fill them in until
  the Division answers whether they reach Taxi. Until the Rhode Island Division of Taxation says whether its rules for
  tax software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Division's own fill-in forms
  from tax.ri.gov, then print, sign and mail those forms, not Taxi's list. Finish and the worksheet say so, and where to
  mail the forms, once Rhode Island's 2026 forms are out; until then they name Form RI-1040 and its schedules as not out
  yet.
- A 2026 Kentucky return isn't printed on the Kentucky Department of Revenue's forms: the Department expects a return
  printed by software to come from "an approved software package", and its rules for substitute forms need its approval
  each year, so Taxi doesn't fill them in until the Department answers whether they reach Taxi. Until the Kentucky
  Department of Revenue says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry
  instead: type them into the Department's own fill-in forms from revenue.ky.gov, then print, sign and mail those forms,
  not Taxi's list. Finish and the worksheet say so, and where to mail the forms, once Kentucky's 2026 forms are out;
  until then they name Form 740 and its schedules as not out yet.
- A 2026 West Virginia return isn't printed on the West Virginia Tax Division's forms: the Division's rules require
  its approval before tax software makes them ("All software developers must receive approval by the Tax Division to
  develop substitute tax forms", every year), so Taxi doesn't fill them in until the Division answers whether they reach
  Taxi, and its 2025 forms have no fill-in fields. Until the West Virginia Tax Division says whether its rules for tax
  software let Taxi fill in its forms, Taxi lists each entry instead: write them on the Tax Division's own forms from
  tax.wv.gov, in black ink and capital letters, then sign and mail those forms, not Taxi's list. Finish and the
  worksheet say so, and where to mail the forms, once West Virginia's 2026 forms are out; until then they name Form
  IT-140 and its schedules as not out yet.
- A 2026 Utah return isn't printed on the Utah State Tax Commission's forms: the Commission's rules require its approval
  before substitute forms are distributed, and say it may have a return filed on unapproved forms re-filed on its own,
  and fine each such form $50 (its Substitute Tax Forms Guide), so Taxi doesn't fill them in until the Commission answers
  whether they reach Taxi. Until the Utah State Tax Commission says whether its rules for tax software let Taxi fill in
  its forms, Taxi lists each entry instead: type them into the Commission's own fill-in forms from tax.utah.gov, then
  print, sign and mail those forms, not Taxi's list. Finish and the worksheet say so, and where to mail the forms, once
  Utah's 2026 forms are out; until then they name Form TC-40 and its schedules as not out yet.
- A 2026 Connecticut return isn't printed on the Connecticut Department of Revenue Services' forms: the Department's
  agreement for substitute and computer-generated forms asks tax software developers to "Submit all substitute CT forms"
  for its approval first, so Taxi doesn't fill them in until the Department answers whether that reaches Taxi. Its 2026
  forms aren't fill-in forms, so the list is written by hand, not typed in. Until the Connecticut Department of Revenue
  Services says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: write them
  in blue or black ink on the Department's own forms, printed from portal.ct.gov, then sign and mail those forms, not
  Taxi's list. The download holds, after the IRS's forms and before the worksheet, Form CT-1040, Schedule CT-EITC and
  Schedule CT-Dependent, each with the address of its blank PDF and one row per entry: where it goes, and what to write
  there (whole dollars, a minus sign below zero, the zeros the form asks for, such as line 15's use tax, or "Tick the
  box"). Finish and the worksheet say where to mail the forms.
- A 2026 Mississippi return isn't printed on the Mississippi Department of Revenue's forms: the Department's rules make
  "Any form, other than an official Department form, that is printed, or computer produced/programmed" a substitute
  form that it approves each year (35 Miss. Admin. Code Pt. I, 03-102), so Taxi doesn't fill them in until the
  Department answers whether they reach Taxi. Until the Mississippi Department of Revenue says whether its rules for tax
  software let Taxi fill in its forms, Taxi lists each entry instead: type them into the Department's own fill-in forms
  from dor.ms.gov, then print, sign and mail those forms, not Taxi's list. Finish and the worksheet say so, and where to
  mail the forms, once Mississippi's 2026 forms are out; until then they name Form 80-105 and its schedules as not out
  yet.
- A 2026 Vermont return isn't printed on the Vermont Department of Taxes's forms: the Department "certifies vendors of
  both electronic software and paper tax forms", and rejects substitute forms that don't meet its specifications, so
  Taxi doesn't fill them in until the Department answers whether that reaches Taxi. Until the Vermont Department of
  Taxes says whether its rules for tax software let Taxi fill in its forms, Taxi lists each entry instead: type them
  into the Department's own fill-in forms from tax.vermont.gov, then print, sign and mail those forms, not Taxi's list.
  Finish and the worksheet say so, and where to mail the forms, once Vermont's 2026 forms are out; until then they name
  Form IN-111 and its schedules as not out yet.
- A 2026 Arkansas return isn't printed on the Arkansas Department of Finance and Administration's forms: the Department's
  Regulation 1991-12 says substitute forms that are "computer produced, computer programmed" "must be pre-approved", and names
  tax software developers, so Taxi doesn't fill them in until the Department answers whether that reaches Taxi. Until the
  Arkansas Department of Finance and Administration says whether its rules for tax software let Taxi fill in its forms, Taxi
  lists each entry instead: type them into the Department's own fill-in forms from dfa.arkansas.gov, then print, sign and mail
  those forms, not Taxi's list. Finish and the worksheet say so, and where to mail the forms, once Arkansas's 2026 forms are
  out; until then they name Form AR1000F and its schedules as not out yet.
- A form the return needs that Taxi doesn't print is named under "Forms to fill in yourself", on Finish and on the
  worksheet: for a US return, Schedule B when the taxable interest or the ordinary dividends are more than $1,500, or when
  you, or your spouse on a joint return, had a financial account outside the United States; Revenu Québec's Schedule D (the solidarity tax credit) for a resident of Quebec; Schedule 6 for residents
  of Quebec, Alberta or Nunavut (5005-S6, 5009-S6, 5014-S6) when the return gets the Canada workers benefit or reports
  its advance payments from an RC210 slip, even with no benefit; Schedule MB428-A for Manitoba's family tax benefit;
  and Schedule ON(S11), BC(S11) or SK(S11) for provincial tuition amounts.

## Revenu Québec's forms: a list to copy by hand

Taxi doesn't fill in Revenu Québec's forms, in any year. Revenu Québec's guide asks a return filled in with software
and mailed on paper for software Revenu Québec has authorized, a barcode page and an authorization number, and Taxi has
none of them. So for a resident of Quebec, the download holds, after the CRA's forms and before the worksheet, a list:

- each Revenu Québec form the return needs, in Revenu Québec's order (the TP-1, then Schedules B, C, F, G, J, K, L, P,
  Q, R, T and U, each only when it applies), with its title and the address of its blank PDF on revenuquebec.ca, to
  print;
- under each form, one row per entry Taxi works out for it: the page, the line as the form prints it (such as line
  199 on page 2, and again on page 3; or line 377.1), the column for a line with several (such as "Your spouse" on
  Schedule B's work chart), or what a box asks (such as line 12's "Box 1, No"), and what to write there: an amount as
  Revenu Québec asks for it (a negative one with a minus sign, and the zero lines it asks for, such as line 51), a
  date as its boxes take it (year, month, day), a number, a name in full, or "Tick the box".

Copy each row onto Revenu Québec's form by hand; a line that isn't in the list stays blank, unless the worksheet asks
you to fill it in yourself (such as your social insurance number and address). Then sign the TP-1 and mail it with its
schedules to Revenu Québec, apart from the federal return. Or file the TP-1 with software Revenu Québec has authorized:
its list for people filing their own return is "Logiciels autorisés pour la production de la déclaration de revenus des
particuliers – Grand public", on
[revenuquebec.ca](https://www.revenuquebec.ca/fr/partenaires/produits-autorises/logiciels-autorises/declaration-de-revenus-des-particuliers-grand-public/).
On Finish, choose English or French for the list, for Revenu Québec's English or French forms; the CRA's forms and the
worksheet stay in English. Taxi downloads none of Revenu Québec's forms. Its 2026 forms aren't out yet: until they are,
Finish and the worksheet name them as not out, and the download has no list for them.

## North Carolina's, Massachusetts's, Minnesota's, Delaware's, the District of Columbia's, Montana's, Rhode Island's, Kentucky's, Missouri's, Utah's, Mississippi's, Vermont's and Arkansas's forms: a list to type in

Taxi does the same for North Carolina's, Massachusetts's, Minnesota's, Delaware's, the District of Columbia's, Montana's, Rhode Island's, Kentucky's, Missouri's, Utah's, Mississippi's, Vermont's and Arkansas's 2026 returns. The North Carolina, Massachusetts, Minnesota, Montana, Kentucky, Missouri and Mississippi Departments of Revenue and
the Utah State Tax Commission each have rules for tax software that may reach
Taxi, or say they may reject a return that software produced, and none has said yet whether its own fill-in forms,
filled in by Taxi, are allowed. Until each says so, Taxi doesn't fill in that agency's forms: the download holds, after
the IRS's forms and before the worksheet, a list of what goes on each of them, to type into the agency's own fill-in
forms:

- each of the agency's forms the return needs, with the address of its fill-in PDF on the agency's site, to open, and
  what the agency says about that form (such as a page to leave out);
- under each form, one row per entry: where it goes, as for Revenu Québec's list, and what to type there, as that form
  asks for it: its amounts' sign and separators (such as `-3750.00` with a minus sign and no commas), the zeros it
  asks for, a name in capitals where it wants capitals, "Fill in the circle" where its boxes are circles, and for a loss
  on a line that marks one in a box beside it, the amount without its sign and which box to mark, and how.

Type each row into the agency's fill-in form, and the entries the list doesn't have (the social security numbers, your
address and the others the worksheet names): some of these forms say not to write anything on them by hand. Then print
the forms as the agency's printing instructions say, sign them and mail them to the agency, not the list. North Carolina's, Massachusetts's, Delaware's, the District of Columbia's, Montana's, Rhode Island's, Kentucky's, Utah's, Mississippi's, Vermont's and Arkansas's 2026 forms aren't out yet: until they are, Finish and the worksheet name them as not
out, and the download has no list for them. Minnesota's are out: its list writes each amount in whole dollars, with a minus sign and no commas (`41250`, `-3750`), names in capitals, and no line that is 0. Missouri's are out: its list writes each amount in whole dollars, with a minus sign and no commas, and 0 where the form asks for it.

## How saves stay consistent

Each change is written in one step with its history entry: either all of it is saved, or none of it. A year's personal
info is saved under the year's revision. A save based on an older revision is refused, so two people editing the same
year never overwrite each other without knowing. At Confirm, a slip being changed stays open while the slips load again
after the year changed (saving and confirming wait for them); if someone else changed that slip meanwhile, the form
shows what is stored instead of what was typed, and says so (a slip opened on Income, Deductions or Credits does the
same, dropping why its last save was refused), and if it was removed, the form closes and says so.

## Usage reports

Once an hour, Taxi sends Insulin Apps its totals, everyone's together: the number of profiles, people, tax years (a
year started for both countries counts twice), returns and uploaded files (`profiles`, `people`, `tax_years`, `returns`, `documents`), the bytes stored, the files and
the copies of the official forms (`storage_bytes`), the people profiles are shared with and the profiles shared
(`shares`, `shared_profiles`), and the size of its database, so that Insulin Apps can watch usage and plan capacity.
Nothing is counted per person or per organization, and it never sends a name, an address, a birth date, an amount or a
document.

## Limits today

- The forms leave the social insurance number, address, signature and the other Step 1 answers to fill in by hand.
  Taxi doesn't print Schedule 7 (RRSP contributions), Form T1135, a few worksheets (such as ON428-A), or the forms
  it names under "Forms to fill in yourself" (above).
- The rules cover one or two adults in every province and territory:
  - the T1, or the 5005-R for a resident of Quebec, with Schedules 2, 3, 5, 6, 8, 9, 11 and 12 and Forms T2125, T2042,
    T2121, T776, T777, T778, T1-M, T1032, T2091(IND), T2204, T2209, T2036 and T2222;
  - the Form 428 of each province and territory, with its S2 and S11 schedules and its Form 479 credits;
  - for a resident of Quebec, Revenu Québec's TP-1 with Schedules B, C, F, G, J, K, L, P, Q, R, T and U, from the RL
    slips, and Schedule D (the solidarity tax credit) named to fill in yourself, with the box to tick on its line 12.
    Taxi doesn't fill in Revenu Québec's forms (see "Revenu Québec's forms: a list to copy by hand", above). When the T4s show more employment income
    (box 14) than the RL-1s (box A, less the health plan benefit in box J), Income asks for the benefits on the T4s
    that Quebec doesn't tax, such as a monthly public transit pass the employer provided for getting to work. Enter
    the whole difference, to the cent, if all of it is such benefits; otherwise the difference is an RL-1 missing, or
    employment outside Quebec, and isn't handled;
  - people who moved to or from Canada during the year, outside Quebec: the personal amounts are reduced by the days in
    Canada, unless they had income for the rest of the year and at least 90% of it came from Canada, and each spouse
    amount is limited to what a full-year resident could claim, on the spouse's net world income for the whole year
    (Income Tax Act, s. 118.91). In Newfoundland and Labrador, Nova Scotia, New Brunswick and Prince Edward Island, the
    low-income tax reduction is only for someone resident in the province on December 31 (Personal info asks, where it
    would be more than $0), and Nova Scotia's and Prince Edward Island's count each spouse's net world income for the
    year (NS Income Tax Act, s. 35(2); PEI Income Tax Act, s. 32(6));
  - pension income splitting (Form T1032) in a year the couple weren't married or common-law partners all year:
    Personal info asks the spouse who splits, then the months they were, even for a day (line 18), and the split is
    held to half the eligible pension income times those months over 12. Revenu Québec's Schedule Q takes the same
    amount (Québec allows up to half, without months).
- Not handled, and said so when it applies: a pension split when either spouse wasn't a resident of Canada on December
  31, a split with the final return of a spouse or common-law partner who died (Personal info asks someone widowed on
  December 31; a survivor who married again, or became a common-law partner, in the year of the death isn't asked, and
  such a split isn't handled for them either), property treated as sold when you leave Canada (Forms T1243 and T1161),
  Nova Scotia's and Prince Edward Island's low-income tax reduction after a sale of property owned on coming to live in
  Canada in the year, a T4 with both CPP and QPP (Form RC381), capital cost allowance for more than one class, a class 1
  building in a separate class chosen for it (Income Tax Regulations 1101(5b.1), with an extra 6% or 2%), a building for
  manufacturing or processing bought or built in the year after November 3, 2025 (with a first-year deduction of up to
  100%), a new purpose-built rental building on Form T776 (1101(1ac.1), with an extra 6%), a farming loss, an amount in a
  slip box the app doesn't read (such as a T5's foreign income, box 15, or a T4A's fees for services, box 048), and on
  the TP-1 the year of a move to or from Canada, the year a spouse or common-law partner died while you were living
  together (Personal info asks someone widowed on December 31), the amount for a severe and prolonged impairment in the
  year you turned 18 when the supplement for handicapped children was paid for only some of the months until your
  birthday, a T-slip without the RL slip issued with it (a T4, T5, T3 or T2202,
  or a pension, annuity, RRSP or RRIF slip; so employment outside Quebec, or tuition at a school outside Quebec,
  which issues no RL-8), scholarships, RDSP income and other income on a T4A, RRSP amounts other than withdrawals and
  annuity payments (such as a refund of excess contributions), taxable FHSA withdrawals, workers' compensation, the
  security option and Canadian Forces deductions on a T4, rental and foreign income, moving expenses and an OAS
  overpayment recovered.
- A T5008 without its cost (box 20), which brokers often leave blank, can't be counted until the cost is typed in at
  Confirm.
- Not handled and not asked: electing to stop CPP contributions (Form CPT30), a CPP disability pension (which changes
  the months of CPP), business, investment, mining and similar tax credits, and the choice to put a building bought in
  the year in a separate class (Income Tax Regulations 1101(5b.1)), which can only be made on that year's return, even
  when no capital cost allowance is claimed, and a new purpose-built rental building whose rent is business income
  (Form T2125).
- When the rules meet a case they don't handle, the number is shown as missing with the reason, never guessed.
- The 2025 and 2026 tax years, for Canada and the United States (the 2026 forms aren't in Taxi yet). A new year opens
  one country at a time (see "Tax years and their forms", above).
