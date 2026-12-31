---
title: Everyday tasks
description: Step by step, how owners, admins and editors keep the cap table up to date once the company is set up.
order: 3
---

This page walks through the work of keeping a cap table current: stakeholders, option grants, exercises, terminations,
cancellations, 409A valuations, documents, reports and corrections. It is for people who record changes (owners,
admins, editors, or a custom role with **Record changes**). Someone whose custom role only views the cap table sees
everything described here but can't change anything. Holders see only their own holdings; see
[Roles and access](/docs/captable/roles-and-access#the-holder-view).

## How changes work

- **Review, then confirm.** Before anything is saved, Cap Table shows exactly what will change, including any problem
  that stops it. Some changes ask you to type the record's ID (such as `OPT-33`) to confirm.
- **Start from the record.** **+ New** at the top of the navigation records an approved option grant, signed or
  awaiting signatures. Most other changes start on the page of the thing they concern: record an exercise from the
  option, terminate someone from their stakeholder page, and so on.
- **Not your own holdings.** If you hold equity, someone else who manages the cap table records changes to it, so nobody
  approves their own transactions.
- **Exact numbers.** Quantities and amounts are never rounded behind your back. Percentages and money are rounded only
  for display. Dates are calendar dates in the company's time zone.
- **Tell people yourself.** Cap Table e-mails holders only about their exit, a recorded exercise, a correction of
  either, a Form 3921 ready (to those who consented) and a changed sign-in e-mail, and its Admins about its own
  problems. It sends a grant's agreement for signature through Esign once an app admin connects it, and takes no
  payments. For anything else, use your usual tools, and record the outcome here.
- **Everything is logged.** **Recent Activity** lists every change with what changed, who made it and when.

## Finding your way around

Cap Table has the two-column navigation every Insulin app shares. The first column lists Cap Table's sections; when
the section you open has pages of its own, the second column lists them, and the header above each page shows where
you are (for example **Cap Table › Share Classes**). The company workspace's sections, under **Essentials**:

- **Dashboard:** company totals, how much of each equity plan is granted, ownership by group, the largest
  stakeholders, recent activity, and **Needs attention** (securities awaiting signatures, by kind, scheduled
  terminations, ISO deadlines within 30 days, repurchase windows closing within 30 days, repurchase windows lapsed or
  not recorded, the state of your 409A valuation, expiry runs to confirm, and e-signature when it has stopped or its
  secret can't be opened).
- **Cap Table:** ownership by stakeholder and a tab for each kind of security. Beside it: **Share Classes**, **Equity
  Plans**, **Securities Status** (lists that need attention) and **Vesting** (the vesting schedules in use).
- **Compliance & Tax:** your 409A valuations, the 83(b) elections on record, and checks of records that may need
  counsel's attention.
- **Hire and Retain:** **Exercise Requests**, **Equity Plans** and **Stakeholder Portal** (what holders see).
- **Stakeholders.**
- **Company:** **Profile & Settings**, **Documents**, **Reports** and **Recent Activity**.
- **Certificates**, with **Legends** and **Terms**.

Then, for everyone:

- **Docs:** how to use Cap Table, what holders see, and the basics of equity.
- **Settings:** Cap Table's **People**, **Integrations**, **API access** and **Connect AI** pages. They are Insulin
  Apps' pages (`https://insulinapps.com/apps/captable/settings/...`), which open with Cap Table's navigation beside
  them; what you can change there follows your role.
- **The organization switcher** at the top: your organization, the others you belong to (choosing one opens Cap Table
  in it, with that organization's company), **All apps** (your home page on Insulin Apps) and a link to create one.
- **You**, at the bottom: your name and role ("Custom role" when your organization narrowed it), with **Account**,
  **Switch theme** and **Sign out**.

Each column collapses to its icons with the button at its edge, and the item names show as tooltips; Cap Table
remembers the choice in your browser. On a narrow screen, the menu button in the top bar opens both columns.

Each section also has an address of its own on Cap Table's host, which leads to that page of your organization's
company: `https://captable.insulinapps.com/vesting` opens **Vesting**, and `/portfolio/documents` a holder's
**Documents**.

## See the cap table as of a date

1. Open **Cap Table**.
2. Pick a date under **As of**. Cap Table replays the full history up to that day and shows the cap table as it stood.
3. Switch tabs for ownership by stakeholder, or for shares, options, SAFEs and warrants. Stakeholders who hold nothing
   on that date are hidden until you show them; the download always lists every stakeholder, with zeros.
4. Choose **Download** to save it as a spreadsheet.

![The Cap Table page of a fictional company, showing ownership by stakeholder with issued and fully diluted columns](/docs/assets/screenshots/captable-cap-table.png "The cap table, as of a chosen date")

**Share Classes** shows authorized and outstanding shares and each class's terms. **Equity Plans** shows plan size,
what is available to grant, outstanding and retired, the default exercise windows after someone leaves, the
return-to-pool rules, and the plan's amendments (the initial reserve, each later change of the reserve, and each
recording of its terms). Its **% shares calculator** shows how many options a percentage of the company's fully diluted
shares comes to, what they are worth at a preferred class's issue price, and what they cost to exercise at today's 409A
value; it records nothing. Both are view only: classes and plans come in with the import.

## Stakeholders

A stakeholder is anyone who holds, or held, equity: a person or an institution.

![The Stakeholders list of a fictional company with names, relationships and holdings](/docs/assets/screenshots/captable-stakeholders.png "Stakeholders: everyone who holds or held equity")

### Add a stakeholder

1. Open **Stakeholders** and choose **Add stakeholder**.
2. Choose individual or institution, and enter the legal name and the name to show.
3. Choose one or more relationships: founder, employee, officer, board member, advisor, consultant, investor or other.
4. Add any of: e-mail addresses, hire date, phone, address, country of tax residence, external ID.
5. Review and save.

### E-mail addresses

On a stakeholder's page, **Add e-mail** adds:

- the person's **own address**, which connects them to the holder view: it must be the e-mail address of their Insulin
  Apps account;
- an **authorized contact**, for an institution;
- a **representative**, for example for an estate, with a name, a role and the authorizing document.

**Use** says what the address is for: signing in, notices about the holder's equity, or both. The person's own address
does both unless you choose otherwise; a contact or a representative gets notices only unless you let them sign in.

If the holder lost access to their mailbox, tick **The holder lost access to their mailbox** and say how you confirmed
it's them: the new address signs in 24 hours later, unless an Admin chooses **Waive wait**.

**Change** replaces an individual's own address with a new one in one step, with a reason; the new address keeps what
the old one was for. **Remove** takes an address off. Cap Table tells the holder at the old addresses and the new one.
If the address is already on another stakeholder, Cap Table warns you and asks you to confirm.

When the company lists its e-mail domains (**Company › Profile & Settings**, set by an Admin), an address at one of
them signs in only as an individual's own address, and each individual has one company and one personal address.

### Invite holders to Cap Table

Holders see their holdings once they're invited to Cap Table on Insulin Apps. The **Access** column on **Stakeholders**
says who has signed in, who was invited and when, and who hasn't been; filter by it to find who to invite.

1. On **Stakeholders**, choose **Invite to Cap Table**. Holders never invited are picked; those invited before show the
   date. Holders with no address that signs in, or whose view the company's rules keep closed, aren't offered.
2. Review and choose **Record the invitation**.
3. Copy the addresses Cap Table lists, open Insulin Apps' **People** page from the link, and invite them as Viewers.
   Insulin Apps sends the e-mail.

Pick at most 30 holders at a time: Insulin Apps sends up to 30 invitation e-mails a day. Set the privacy notice first
(see [Set up the holder view](#set-up-the-holder-view)): the dialog warns when there is none. To invite one holder,
choose **Invite to Cap Table** in the Actions of their page.

While holder mail is on hold (**Company › System**, an Admin's), **Stakeholders** says so: exit summaries, exercise
notices and correction notices to holders wait until an Admin releases or discards them.

### Portal access and outside counsel

The stakeholder page's **Portal access** row says whether the holder sees their holdings, and why not if they don't.

- **Outside counsel:** choose **Edit** beside it to mark a stakeholder as outside counsel. They then see their holdings
  only while they hold vested shares or vested options. Nobody marks their own record.
- **Portal access:** an Admin chooses **Change** to keep a holder's view open after their holder window ends, or to
  close it. **By the company's rules** undoes either. Outside counsel can't be kept open.
- **The holder window** (**Company › Profile & Settings**, an Admin's) closes a former holder's view on April 30 of
  the year after their last holding ended. Needs attention lists **Holder access closing** 30 days ahead.

### Edit, leave of absence and duplicates

- **Edit stakeholder** changes the details; a new name shows everywhere at once. A change of owner isn't an edit but a
  transfer, which Cap Table doesn't record. "Ex-employee" is set by a termination: it can be changed here only when no
  termination is recorded or scheduled, for example on an imported record.
- **Shared sign-in address:** a badge, and a filter on **Stakeholders**, mark an address that is on more than one
  record. Related funds and rehires rightly share one.
- **Leave of absence** is recorded from **Edit stakeholder** (start, end, whether return is guaranteed). A long leave
  without a guaranteed return can move an ISO deadline.
- **Duplicates:** if the same person or institution appears twice, use **Merge into another stakeholder…**. The preview
  shows both records and the combined result. A merge never changes a number, and **Undo stakeholder merge** reverses
  it. A rehire keeps two records: the merge is refused when one record was terminated and the other was hired, or
  received equity, after that termination.

## Record an option grant

Use this for a grant the board has already approved, signed or not yet. Choose **+ New**, then **Options** (or
**Add options** in the cap table's actions). You'll need:

1. **The equity plan.** The form shows what's available; a grant can't exceed it.
2. **The stakeholder**, or add a new one on the spot.
3. **How many options.** To size a grant, enter a target percentage of the plan's pool or of the company's fully
   diluted shares on the grant date: the form works out the options (rounded down) and shows the cost to exercise them.
4. **Board approval:** the approval date and the signed board consent (PDF). A grant dated before the company's
   incorporation date gets a warning to check.
5. **Grant date:** the board approval date unless you give another one, with a reason.
6. **ISO or NSO.** An ISO needs the holder to be an employee on the grant date. You confirm whether they own more than
   10% of the voting power; if so, an ISO needs an exercise price of at least 110% of fair market value and a term of at
   most five years.
7. **Vesting:** a schedule or explicit tranches, the vesting start date, whether early exercise is allowed, and any
   acceleration terms. Tick that the table shown matches the signed agreement.
8. **Exercise price:** filled in from the 409A valuation valid on the grant date. Without a valid valuation, attach
   counsel's memo to go ahead. An ISO can't be priced below fair market value; an NSO priced below it also needs
   counsel's memo.
9. **Expiration:** ten years unless the agreement says otherwise (five for a 10% holder's ISO).
10. **Terms:** exercise windows after leaving (from the plan, or as the agreement says), securities-law exemptions,
    legends and the grant's ID.
11. **Signatures:** the agreement signed by both the holder and the company signatory, or, to record the grant at board
    approval before everyone has signed, who still has to sign (the holder, the company signatory or both) and the
    agreement as signed so far. It is kept as evidence, and it is required when only the company signatory has yet to
    sign.

Then choose **Record grant**. The grant is outstanding at once, and the plan's availability goes down.

![The record option grant form for a fictional company, with plan, stakeholder, quantity and vesting fields](/docs/assets/screenshots/captable-record-grant.png "Recording an option grant")

### Grants waiting for signatures

A grant can't be exercised while the holder's signature is missing; one that waits only for the company signatory's
can, and the exercise review says so. Such grants are listed under **Securities Status** (Execution pending), with who
they are waiting on. Once both sides have signed, choose **Mark executed**, upload the fully signed agreement with the
signature dates, and confirm. On a grant waiting for both, **Mark executed** can record one party's signature first
(**Who signed?**); the grant then waits for the other. If it will never be signed, cancel it with the reason "not
executed". Imported grants count as signed.

### Send a grant for signature

With e-signature on (**Company › Profile & Settings › E-signature**), a grant or share issuance waiting for signatures
can go to its signers through Esign: choose **Actions › Send for signature** on its page. A grant recorded awaiting
signatures opens it straight away.

1. **Upload document.** Choose a PDF, or drop it in; it uploads by itself and is kept with the security. A document
   already on the security or its plan can be chosen instead, or a template: the document it was made on opens with its
   boxes in place.
2. **Place the boxes.** Drag a signature and a date box to where each signer signs. On the same screen, check who signs:
   the holder's address, the company signatory (an active one with an e-mail, never the holder) and **Sign by**, which
   starts at the holder's exercise deadline if they have left, else 30 days from today. A signer Cap Table has never seen
   signed in at that address is named: invite them first (**Invite to Cap Table** for the holder; the platform's People
   page for a signatory).
3. **Send.** Cap Table asks whether another document goes too, before anything is sent. **No, send now** sends this one.
   **Add another document** goes back to the first screen to upload or choose the next (up to 10; the tenth is sent
   without asking for another), listing those going together; **Edit** opens one's boxes again, **Remove** takes it
   out, and **Send without another** sends them. A document left without boxes goes along for the signers to read.
   They go as one agreement, in the order you added them, so add them all now: once they sign, the security is
   marked executed and no more can be sent for it. To add one before that, void the agreement and send them all again.
4. **The signers sign.** The holder signs first, then the company signatory. Each is e-mailed when it's their turn, and signs in Cap
   Table, signed in at that address: Esign e-mails them a code to confirm it's them.

If a box is missing, Cap Table says what that means, and on which document when several go together, and asks before it
sends; **Send anyway** sends:

- **One signer has no box:** they aren't asked or e-mailed, and the security is marked executed without them once the
  other has filled in theirs.
- **A signer has boxes but none to sign**, such as only a date: they're e-mailed to fill those in, the document won't show
  their signature, and the security is marked executed without it.
- **A signer has signed already:** boxes placed for them are left out of this send, and kept only in a template.
- **Nobody has a box:** Cap Table adds a signature page at the end, where everyone signs and dates.
- **A signer has a signature box on one document, but only other boxes on another:** they fill those in, and that other
  document won't show their signature. The security is still executed as signed by them.
- **A signer has no date box:** the day they sign is recorded, but not shown beside the signature.

**Save template** keeps the document with its boxes to send again, and sends nothing. A file you just uploaded is
kept only as the template, not among the security's documents (it is archived there); one already there stays. It takes you back to
the first screen, where **Or use a template** lists it (**Manage templates**, there and on
**Documents**, opens them under **Company › Profile & Settings** to edit, rename or archive). Choosing a template opens the document it was made on, with its
boxes in place, ready to send; moving them there changes only that send. **Save template** then offers to update that template, or to save the boxes as a
new one. Updating it archives the template as it was. The signer sees that whole document, and Cap
Table warns if it is also filed with another holder.

The **E-signature** section of the security's page follows what was sent: each signer's progress, the e-mail telling
them their turn came (held while holder mail is on hold), and the sign-by date. **Check now** asks Esign at once; Cap
Table checks every few minutes anyway. **Void** withdraws it, saying why. Once everyone has signed, the signed copies
are kept with the security as evidence and Cap Table marks it executed with each signer's date, unless an AI app sent
it: then **Needs attention** lists it under **Signed in Esign** for an admin to mark executed. Nothing is marked
executed while the company is frozen. That holds when
only one signer had a box too: the security is executed without the other, and its page says who was asked. You never send or void on your own holdings.

## How vesting is worked out

- **Vesting** lists the schedules in use (percentage, cliff, how often it vests). Open one to preview it on a sample
  grant.
- Tranches fall on the same day of the month as the vesting start (or the month's last day). The running total is
  rounded down to the company's share unit (whole shares unless set otherwise), so the last tranche takes any remainder.
- Grants imported from Pulley keep Pulley's exact vesting dates and amounts. Grants from the spreadsheet template vest
  monthly, quarterly or annually from their vesting start date.
- Vesting stops when someone leaves. An acceleration is recorded during the termination, with the document that grants
  it.

## Record an exercise

Holders don't exercise inside the app: their **How to exercise** page walks them through sending a signed notice and
paying. Once both the notice and the full payment have arrived, open the option and choose **Record exercise**:

1. **Notice of exercise:** upload the signed notice and the date you received it.
2. **Payment:** the amount, the date it arrived, the method (ACH, wire, check or cash) and a reference.
3. **Exercise date:** the later of the notice date and the full-payment date. It can't be in the future. After the
   option's exercise deadline, only an app admin can record it, as a late exercise (below).
4. **Quantity:** at most what is vested and not yet exercised on that date. Unvested options can't be exercised.
5. **ISO check:** ISO shares exercised after the ISO deadline are recorded as NSO, and the page says so.
6. **Fair market value** on the exercise date, from the valuation valid that day. If none applies, enter it with its
   source and a document.
7. **Tax details:** the treatment (W-2, 1099-NEC, or non-US with local payroll) and the withholding collected. These
   are entered, not calculated.
8. **Resulting shares:** their ID. Cap Table creates them and generates their stock certificate. An exercise records
   no legends on them, so their certificates carry none.

Then choose **Record exercise**. The option goes down, the new shares appear, and the company's capital contribution
goes up. Cap Table e-mails the holder that the exercise was recorded, with the ID of their new shares.

**A late exercise.** When the notice or the full payment arrived after the option's exercise deadline, an app admin
can still record the exercise with its real dates, one option at a time. The page asks why, and the reason is kept with
the exercise and in Recent Activity. Extending the deadline doesn't help here: an extension starts on the day it is
recorded. If the option has already expired, reverse the expiry first, from the option's page. If the holder signed the
grant after the exercise date, mark it executed with the real signature dates first. The shares follow the usual ISO
rules (after the ISO deadline they are NSO), and nothing is exercised after the option's expiration date.

### Exercise requests

Holders can't request an exercise in the app. **Exercise Requests** has two tabs: **Exercises**, every exercise with its
quantities, cost, payment and tax treatment; and the exercise requests on record. The import doesn't create exercise
requests, so that tab is normally empty.

## Terminate a stakeholder

From the stakeholder's page, choose **Terminate stakeholder**:

1. **Termination details:** the termination date (today, a past date, or a future date to schedule it), the type
   (voluntary, involuntary, with cause, death, disability, retirement), the date vesting stops (the termination date
   unless you choose an earlier one; never later), and the new relationship (ex-employee unless you say otherwise). For
   disability, say whether it is permanent and total; that affects only the ISO deadline. For a person, you can also
   give their **personal e-mail for after they leave** (see below).
2. **Vesting outcome:** for each security, what has vested by the stop date and what will be cancelled. Add an
   acceleration here if the person is entitled to one, with the document.
3. **Exercise and repurchase windows:** for each option, the **exercise deadline** (from the grant or the plan, never
   past the option's expiration) and the **ISO deadline** (normally three months after the termination, twelve for a
   permanent and total disability, none after death, never later than the exercise deadline). Record an extension
   agreed in a separation agreement here, with that agreement.
4. **Review**, then **Terminate** or **Schedule termination**. The review lists the exit summary Cap Table e-mails the
   person, with their last vesting date and exercise deadlines; untick **E-mail the exit summary** to send none. A
   scheduled termination sends it on the date.

A **scheduled** termination shows the person as terminating until the date, and their vesting continues until then. It
is applied when due items are processed on or after the date. Until then you can cancel it, from the stakeholder's page
or from **Securities Status**. To undo a termination that has been applied, use **Reverse termination**.

### A leaver's sign-in

When the company lists its e-mail domains, a leaver's company address stops signing in when the termination takes
effect. To let them keep seeing their holdings, give their **personal e-mail for after they leave** in step 1: it is
added as their own address at once, even when the termination is scheduled. The review warns when the company address
would be the last that signs in. If they already have a personal address, Cap Table keeps it and doesn't ask. Without
company domains, nothing is removed, and the address you give is added beside the others.

Cap Table tells every address of each change. Afterwards, the stakeholder's page offers to invite the personal
address to Cap Table: record the invitation, then invite the address on Insulin Apps' **People** page.

When the leaver's company account is removed from the organization, Cap Table hears of it. If no one else signs in for
them, the dashboard's *Needs attention* lists **Holders who lost their sign-in**, and their **Access** cell on
**Stakeholders** says when their sign-in left (the **Sign-in left** filter lists them). Add or invite their personal
address; the line clears once they sign in at it.

## Record a repurchase

When a holder leaves with unvested restricted shares, the company may buy them back under the share's agreement. The
repurchase, the notice to the holder and the payment happen outside the app. Once it is done and paid, choose **Record
repurchase** on the share's page, or next to the lot under **Securities Status** › **Unvested shares from terminated
holders**:

1. **The repurchase date:** on or after the termination date, and not in the future.
2. **The quantity:** every share still unvested on that date. The vested shares stay with the holder as a new share lot.
3. **The price per share** the company paid.
4. **The payment:** the method (cash, check, wire, ACH or other), the date it was paid and a reference.
5. **The repurchase notice** sent to the holder (uploaded here).
6. **Counsel's authority**, when the repurchase is after the repurchase deadline or no deadline is recorded: a written
   authority from counsel, as a document of its own. A share whose agreement sets no deadline (recorded with the share,
   for example from the spreadsheet template's **No repurchase deadline** column) needs none: **Securities Status** shows
   it as "No deadline (per agreement)".

Review the change, type the share's ID to confirm, and record it. Repurchased shares go back to the plan's pool if its
rules say so. Cap Table doesn't tell the holder. If it was recorded wrongly, reverse it from the share's page.

## Cancel options or warrants

- **Cancel** from the security's page, from the cap table's actions (**Cancel options**, **Cancel warrants**, several at
  once), or from **Securities Status**. Give the date, the quantity (all or part), the reason (holder waiver, not
  executed, mutual agreement, or forfeiture under the agreement) and a document. The review shows what goes back to the
  pool.
- **A mistake is not a cancellation.** If something was recorded wrongly, reverse it instead (see
  [Correct a mistake](#correct-a-mistake)).
- Issued shares are never cancelled in Cap Table.

## Process due items

Two kinds of work fall due on a date:

- **scheduled terminations** whose date has arrived;
- **expiries:** options past their last exercise day, and warrants past their expiration date.

Opening the dashboard as someone who records changes processes anything that has fallen due (once expiry is automatic,
up to 10 expiries per visit). You can also choose **Process due items** on the dashboard's Needs attention card at any
time. It handles everything due and says what it did, for example "Due items processed: 1 scheduled termination
recorded, 2 expiries waiting for review." or "Nothing was due." It is always safe to run: it never does the same thing
twice.

**Every day, on schedule.** Under **Profile & Settings › Due items**, someone who records changes can have Cap Table
process due items every day after 00:15 company time, even when nobody opens it. It is off until turned on. Without it,
due items wait until someone opens the dashboard, so open it on or soon after important dates.

While an app admin has frozen the company's records, nothing is processed: due items wait until the freeze is lifted.

**Expiries are proposed first.** A new company starts in report-only mode: processing records what it would expire as an
**expiry run**, and the dashboard shows "Expiry run to confirm". Open it, review what would be cancelled, and confirm:
an owner or admin confirms a run. When they confirm, they can switch expiry to automatic; from then on, processing due
items cancels expired options and warrants itself. Anyone who records changes can switch back with **Switch to
report-only** on Expiry runs; only an owner or admin turns automatic expiry on again.

## Record a 409A valuation

**Compliance & Tax** has three tabs: **409A Valuations**, **83(b) elections** (the elections on record, with each lot's
status) and **Checks** (gaps worth closing, often with counsel: the company's EIN and address, securities imported
without a board approval date, a 409A in effect without the board's adoption, and restricted shares with no 83(b)
record). On **409A Valuations**:

1. Choose **Record FMV**.
2. Enter the provider, the effective date, the expiration date (twelve months later unless you change it), the fair
   market value per share class (common at least), and attach the report (PDF).
3. Review and save.

Each valuation shows a status: **presumptively valid**, **expiring soon** (60 days or less left), **review required**,
**superseded** (a later valuation took effect) or **expired**.

- **Flag a material event** (for example a new financing or a secondary sale) with its date and a description. The
  valuation then needs review, and new grants are blocked until you record a new valuation or use **Record written
  confirmation** to record that the provider or counsel confirmed the old one still holds. A flag raised by mistake can
  be reversed.
- A recorded valuation is never edited. If one is wrong, record a corrected valuation, or **Void valuation**.

## Documents and what holders see

### Upload and organize

- **Upload** PDF, Word (`.docx`), Excel (`.xlsx`), PNG, JPEG, CSV or plain-text files, up to 10 MiB each, on
  **Documents** or from the record a document belongs to. Each file is stored with a SHA-256 checksum in Cap Table's
  own database.
- On a document's page: **Link to a record** (a grant, a stakeholder, a valuation, a plan), **Move to a folder**, **Edit
  details**, **Upload new version** (earlier versions stay) and archive. **Create folder** is on the Documents page.
- Archiving hides a document from the lists and the holder view. It can be restored; nothing is ever deleted.
- A link is revoked once, with a reason, and stays in the history.
- **Freeze** (in a document's **Actions**, with its file name typed to confirm) makes its name, type, description and
  current links final, recorded with a SHA-256 checksum of all of them. Corrections are then new versions or new links.
  Recording a change that relies on a document, and signing one in Esign, freezes it too. A frozen document can still
  be moved, archived, linked to more records or given a new version.

### Who can see a document

- A document linked to one holder can be shown in that holder's view or hidden. A holder's own grant agreements, stock
  purchase agreements, notices of exercise and certificates are shown by default.
- A document for every holder (the plan, the notice of exercise form, an FAQ) is a company resource, published from
  **Stakeholder Portal**.
- A document linked to two or more holders can't be shown to holders, so one person's papers never reach another.
- A file that came with an import (the import's own archive and reconciliation report, the evidence linked to an import
  batch, and the files in a folder the import restricted) shows **App admins only**: other people with Cap Table access
  and holders never see it. An app admin can revoke a file's import link, once, with a reason; it then shows like any
  other document.
- A Form 3921 Copy B that Cap Table issued shows the holder's tax id, so only app admins and that holder see it.
- A file only app admins see never goes into a signing template or a packet: Esign shows its pages to everyone who
  reviews or signs it.

### Set up the holder view

**Stakeholder Portal** (under Hire and Retain) decides what holders see: the **company contact** shown on every page,
the **holder documents** (company resources), the **notice of exercise form** and **privacy notice**, and the text of
the **How to exercise** page. Holders are shown the privacy notice on their first visit, so set it before you invite
them. The **payment instructions** for exercises (bank details, check payee and the reference
to quote) are set on **Company › Profile & Settings**. Holders see them only inside the app.

A change to the payment instructions takes two steps, both by app admins. One chooses **Propose a change** and enters
the new details; holders keep seeing the old ones. Then an app admin, the same one or another, checks each changed
field against the bank's own letter, chooses **Review and confirm**, and types CONFIRM. Holders see the new details from
then on, and every app admin gets an e-mail saying who proposed and who confirmed the change (it holds no bank details).
Another app admin can **Reject** a proposed change, with a reason; whoever proposed it can **Withdraw** it. Only one
change waits at a time, and every earlier version is kept under **Earlier versions**. Account numbers and IBANs are
masked for everyone but app admins.

To keep every holder out for a while, for example while the records are checked before the company announces its
move, an Admin turns the holder view off on **Company › System**, and on again when it's ready. Holders are told it's
off.

If you hold equity yourself, **My portfolio** in the navigation shows your own holdings as you would see them as a
holder.

### Preview as stakeholder

Open any stakeholder and choose **Preview as stakeholder** to see their holdings, exercise instructions and documents
as they see them, with a banner saying "You are previewing the portal as" their name. Every portal action is disabled.
It is the quickest way to check a holder's view after an import or a change.

## Download reports

**Reports** offers:

| Report | Formats | Choose |
|---|---|---|
| Cap table | Excel | as of a date |
| Raw cap table (one row per security) | CSV or Excel | as of a date |
| Stakeholders | CSV or Excel | as of a date |
| Vesting details | Excel | as of a date |
| Exercise history (with the payroll details) | Excel | |
| Audit log | CSV | |

Each report except the audit log is also available as JSON through the API. Exports include personal details (e-mail
addresses, phone numbers, addresses); everyone who can open Reports is allowed to see them. Every download is recorded
in the activity log.

Each person can export 10 reports a minute and 100 an hour, and download 60 documents a minute. For someone with
View-only access, a document download counts as an export too. Over a limit, Cap Table says how long to wait. For a
company imported from Pulley, the raw cap table's provenance columns are named after Pulley, as before the move.

### Snapshots

A snapshot keeps the whole cap table as of a date, exactly as the ledger stood when it was taken. Under **Snapshots**,
someone who records changes chooses **Take snapshot**, picks the date (today or earlier) and the kind (**Month end**,
**Year end**, **For an export** or **Ad hoc**), and can add a note. The snapshot's JSON is kept as a frozen document:
it never changes, and Cap Table checks it against its SHA-256 every time it is downloaded. Each snapshot lists the
ledger position it was taken at, with a link to its document. Everyone who can open Reports can download one with
**Download JSON**, which counts as an export. A company imported from Pulley also has an **Import baseline** snapshot,
taken by the import.

## Correct a mistake

Cap Table never edits history. To correct something, someone who records changes **reverses** the change that recorded
it, giving a reason, and then records it again correctly if needed.

- A reversal undoes the whole change: reversing an exercise removes the exercise and the shares it created together.
- You can reverse a grant, an exercise, a termination, a cancellation, a recorded repurchase, a **Mark executed**, a
  merge, or an expiry. The buttons are on the security's page (**Reverse last transaction**, **Reverse the exercise**) and on the
  stakeholder's page (**Reverse termination**, **Undo stakeholder merge**). Reversing a cancellation or a repurchase
  takes back the pool capacity it returned, so it is refused once a later grant has used that capacity.
- If something later depends on it (an exercise from a grant, say), reverse that first. The reversal preview shows what
  depends on what.
- Once an expiry is reversed, automatic expiry doesn't redo it: a person decides what becomes of the option (a late
  exercise, say). A report-only expiry run still lists it. A new deadline (an extension, or a corrected termination)
  expires the option again once it passes.
- The original stays visible in the history, marked as reversed, with who reversed it, when and why.
- Reversing a termination or an exercise that e-mailed the holder sends a short correction notice to the same
  addresses, unless you untick it.
- A 409A valuation isn't reversed: record a corrected one, or void it.
- Imported history can't be reversed in the app.

## Certificates and company settings

### Stock certificates

Cap Table generates each share lot's **stock certificate** as a PDF: a lot it issues, such as the shares from an
exercise or the remainder of a repurchase, gets its certificate right after it is recorded, and a lot already on record
gets its own the first time someone downloads it. The certificate carries the company's legal name and state of
incorporation, the certificate number (the lot's ID), the holder's legal name (or their name when none is recorded), the
number of shares in figures and in words, the class and its par value, the issue date, the officers marked
**Certificate (primary)** and **Certificate (secondary)** under **Profile & Settings › Signatories** with a line each to
sign a printed copy, and, on a second page, the legends recorded on the lot. Download it with **Download PDF** on the
share's page; the holder downloads their own from their view of the share.

When the shares are later cancelled, repurchased, transferred or reversed, the certificate shows **Void**: it is kept,
and an admin can still download it, but the holder is no longer offered it. If that change is itself reversed, the
certificate is current again. While the records are frozen, no new certificate is generated.

### Company settings


- **Certificates** lists the certificates on record (number, holder, class, quantity, issue date, PDF, status): the ones
  Cap Table generated and those the import recorded for each share lot. **Legends** lists the legends used on shares,
  and **Terms** the certificate terms of each class. Cap Table doesn't sign or send certificates.
- **Company › Profile & Settings** has the **Company Profile** (company name, legal name, state of incorporation,
  incorporation date, time zone, fiscal year end, EIN, share unit, address), the **Company contact for holders**, the
  **Display** settings (how many decimals to show), the **Signatories** and the **Payment instructions**. An Admin adds
  a signatory, or edits one to give it the e-mail address the company's signing links go to; an active signatory with
  an address signs agreements for the company.
- **E-signature**, on the same page, is for app admins only. It connects the company to Esign, the platform's
  e-signature app, with an OAuth client of the company's organization (Esign › Settings › API access) whose role can
  send and manage envelopes. Cap Table asks Esign who the client is before saving it, and refuses a client of another
  organization. The secret is kept sealed and never shown again; leave it empty to keep it. Each change is e-mailed to
  every app admin. If Esign later refuses the client (deleted, or its secret rotated), sending stops and the app admins
  are told: save the client again, or press **Test** once it works.
- **Signing templates**, on the same page (also **Manage templates** on **Documents**), keep where the holder and the company signatory sign on a form, so a
  grant's documents can go for signature without placing boxes each time. Anyone who records changes makes one with
  **New template**: choose a PDF from the company's documents, place the boxes in Esign's editor (a signature and a date
  for each signer, titles and text if the form asks, and pre-filled boxes Cap Table fills from the grant, such as the
  holder's name or the number of options or shares), name the template and press **Save template**. No box is required,
  for any signer. **Update** opens the editor again to move, add or remove
  boxes; documents already sent keep the boxes they were sent with. Two templates in use can't have the same name,
  whatever its capitals (A to Z). If you save under a name already taken, Cap Table says who last updated that template and when:
  **Replace it** puts the new one in its place and archives the old one, or save under another name. Archive a template
  you no longer use; **Show archived templates** lists it, to restore it, under another name if its own was taken. The
  editor needs e-signature to be on; if it stays blank after an app admin turned it on, reload the page.
- The time zone decides when "today" starts for vesting and deadlines. The share unit can't change once the first record
  is in.
- **Recent Activity** lists every change: what changed (before and after), who made it, and when. Nothing in it can be
  edited or removed.

## The company archive

An app admin can export the whole company into one file, the company archive, and restore it into an organization that
has no company yet. Both happen on **Company › System › Company archive**, in your browser: the page reads the company
and writes the zip itself, and reads the zip itself when restoring.

- **What it holds:** every record of the company, with its history: stakeholders, securities, the ledger, the audit log,
  documents with their files, settings, mail, signing records and tax forms. Two things stay out: holders' tax ids
  (enter or import them again after a restore) and the Esign connection (connect it again). Everything else is in it,
  names, addresses and amounts included, so keep the file encrypted and share it as you would the records.
- **Export:** press **Export the archive** and keep the page open until it ends. Meanwhile the company is frozen:
  nothing can be changed, due items wait and no mail is sent. The zip is saved as `<company> archive <date>.zip`, and
  **Recent Activity** records the export with the archive's fingerprint (the SHA-256 of its `manifest.json`). If
  something stops it, the freeze is lifted at once and the page says why: export again. A page closed during an export
  keeps the company frozen for at most 10 minutes; another app admin can end that export sooner with **End the
  export**.
- **How often:** when no export has finished in 35 days, **Needs attention** on the dashboard reminds app admins.
- **Restore:** see [Restore from a Cap Table archive](/docs/captable/setting-up#restore-from-a-cap-table-archive).
  A restored company arrives frozen, with the holder-mail hold on. Check its cap table, documents and holders, then
  press **Release the company** here and type the company's name. The freeze ends, and mail stays held until you turn
  the hold off under **Mail**. If something is wrong, press **Abandon it** instead, typing the name: the restored company
  is archived, and a new restore of the same file gives it new ids.
