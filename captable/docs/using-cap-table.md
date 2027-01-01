# Using Cap Table

Everyday tasks for owners, admins and editors. Someone with a custom role that only views the cap table (**View the cap
table** without **Record changes**) can see everything described here but can't change anything. Holders see only their
own holdings: see [The holder view](#the-holder-view).

To set up a company in the first place, see [Importing your cap table](importing.md).

- [Finding your way around](#finding-your-way-around)
- [Processing due items](#processing-due-items)
- [Stakeholders](#stakeholders)
- [Share classes and equity plans](#share-classes-and-equity-plans)
- [Recording an option grant](#recording-an-option-grant)
- [Vesting](#vesting)
- [Exercises and exercise requests](#exercises-and-exercise-requests)
- [Cancellations and expiry](#cancellations-and-expiry)
- [Terminations](#terminations)
- [409A valuations](#409a-valuations)
- [Form 3921](#form-3921)
- [Certificates](#certificates)
- [Documents](#documents)
- [Reports and exports](#reports-and-exports)
- [Recent activity](#recent-activity)
- [Correcting a mistake](#correcting-a-mistake)
- [The holder view](#the-holder-view)
- [Previewing as a stakeholder](#previewing-as-a-stakeholder)
- [Company settings](#company-settings)
- [The company archive](#the-company-archive)
- [Rules worth knowing](#rules-worth-knowing)

## Finding your way around

Cap Table has the two-column navigation every Insulin app shares (the repository's `.github/hosting/DESIGN.md`, §3.2).
The first column lists the sections; when the section you open has pages of its own, the second column lists them, and
the header above each page shows where you are (section › page). The company workspace's sections, under
**Essentials**:

- **Dashboard:** company totals, how much of each equity plan is granted, ownership by group, the largest
  stakeholders, recent activity, and **Needs attention**: securities awaiting signatures (by kind: option grants, share
  issuances), scheduled terminations, ISO deadlines within 30 days, repurchase windows closing within 30 days,
  repurchase windows lapsed or not recorded, the state of your 409A valuation, expiry runs to confirm, former holders
  whose holder view closes within 30 days, and e-signature when it has stopped or its secret can't be opened; for app
  admins also Forms 3921 to correct, a year handled outside Cap Table whose forms changed, and tax ids that can't be
  opened. While nothing is recorded yet, it offers **Import the cap table** instead.
- **Cap Table:** ownership by stakeholder, and a tab for each kind of security (shares, options, SAFEs, warrants). Pick
  any date under **As of** to see the cap table as it stood that day, and **Download** it as a spreadsheet. Beside it:
  **Share Classes**, **Equity Plans**, **Securities Status** (lists that need attention) and **Vesting** (the vesting
  schedules in use).
- **Compliance & Tax:** your 409A valuations, the 83(b) elections on record, checks of records that may need
  counsel's attention, and for app admins the Forms 3921 (**Tax forms**).
- **Hire and Retain:** **Exercise Requests**, **Equity Plans** and **Stakeholder Portal** (what holders see).
- **Stakeholders.**
- **Company:** **Profile & Settings**, **Documents**, **Reports** and **Recent Activity**.
- **Certificates**, with **Legends** and **Terms**.

Holders see **Portfolio**, **How to exercise**, **Documents** and **Tax forms**, under **My equity**. Then, for everyone:

- **Docs:** how to use Cap Table, what holders see, and the basics of equity (vesting, ISOs and NSOs, 409A valuations,
  SAFEs, dilution and more), with a glossary. The setup page links to it as **Learn about cap tables**.
- **Settings:** **People**, **Integrations**, **API access** and **Connect AI**, which are Insulin Apps' pages for Cap
  Table on insulinapps.com (`/apps/captable/settings/...`). In the console's preview they are listed without links.
- **The organization switcher** at the top. On insulinapps.com it lists your organizations (choosing one opens Cap
  Table in it) and links to creating one.
- **You**, at the bottom: your name and role ("Custom role" when your organization narrowed it), with **Switch theme**
  and, on insulinapps.com, **Account** and **Sign out**.

Each column collapses to its icons (the names show as tooltips), remembered in your browser; on a narrow screen, the
menu button in the top bar opens both. Each section also has an address on Cap Table's host that leads to the page in
your organization's company, such as `/vesting` or `/portfolio/documents`.

**+ New** at the top of the navigation records an approved option grant, signed or awaiting signatures. Most other
changes are made from the page of the thing they concern: record an exercise from the option, terminate someone from
their stakeholder page, and so on.
Before anything is saved, Cap Table shows a review of exactly what will change, including any problem that stops it.

If you also hold equity, you can't record changes to your own stakeholder record or holdings: someone else who manages
the cap table has to.

## Processing due items

Two kinds of work fall due on a date:

- **scheduled terminations** whose date has arrived;
- **expiries:** options past their last exercise day, and warrants past their expiration date.

Opening the dashboard as an owner, admin or editor processes anything that has fallen due (once expiry is automatic, up to 10
expiries per visit). You can also choose **Process due items** on the dashboard's Needs attention card at any time; it
handles everything due and says what it did ("Due items processed: 1 scheduled termination recorded, 2 expiries waiting
for review.", or "Nothing was due."). It's always safe to run: it never does the same thing twice.

**Every day, on schedule.** Under **Profile & Settings › Due items**, someone who records changes can have Cap Table
process due items every day after 00:15 company time, even when nobody opens it. It is off until turned on. Without it,
due items wait until someone opens the dashboard, so open it on or soon after important dates, such as a scheduled
termination. While an app admin has frozen the company's records, nothing is processed.

**Expiries are proposed first.** A new company starts in report-only mode: processing records what it would expire as an
**expiry run**, and the dashboard shows "Expiry run to confirm". Open it, review what would be cancelled, and confirm:
an owner or admin confirms a run. When they confirm, they can switch expiry to automatic; from then on, processing due
items cancels expired options and warrants itself. Anyone who records changes can switch back with **Switch to
report-only** on Expiry runs; only an owner or admin turns automatic expiry on again.

## Stakeholders

A stakeholder is anyone who holds, or held, equity: a person or an institution.

- **Add a stakeholder** (on **Stakeholders**): individual or institution, the legal name, the name to show, one or more
  relationships (founder, employee, officer, board member, advisor, consultant, investor, other), and any of: e-mail
  addresses, hire date, phone, address, country of tax residence, external ID.
- **E-mail addresses.** On a stakeholder's page, **Add e-mail** adds their own address, an authorized contact (for an
  institution), or a representative (for example for an estate, with a name, a role and the authorizing document),
  with what it's for: signing in, notices, or both (the own address does both, a contact or representative gets notices,
  unless you choose otherwise). An address that signs in connects the person to the holder view: it must be the address
  of their Insulin console account. **Change** replaces an individual's own address in one step; **Remove** takes one
  off. A recovery address, for a holder who lost their mailbox, signs in 24 hours after it's added unless an Admin
  waives the wait. With company e-mail domains set (an Admin's, in **Company › Profile & Settings**), a company address
  signs in only as an individual's own, and each individual has one company and one personal address. If the address is
  already on another stakeholder, Cap Table warns you and asks you to confirm.
- **Portal access and outside counsel.** The stakeholder page's **Portal access** row says whether the holder sees
  their holdings. Anyone who records changes can mark a stakeholder as outside counsel (never on their own record): they
  then see their holdings only while they hold vested shares or vested options. An Admin can keep a holder's view open
  after their holder window ends, or close it, except that outside counsel can't be kept open.
- **Access and invitations.** The **Access** column on **Stakeholders** says whether each holder has signed in, was
  invited (and when), hasn't been, has no address that signs in, or has a view the company's rules keep closed.
  **Invite to Cap Table** (on **Stakeholders**, or in the Actions of a stakeholder's page) records the invitation of up to
  30 holders, never your own record, and lists their sign-in addresses to copy and invite as Viewers on Insulin Apps'
  **People** page, which sends the e-mail (up to 30 a day for an organization). While holder mail is on hold,
  **Stakeholders** says so.
- **Edit stakeholder** changes the details; a name change shows everywhere at once. A change of owner is not an edit,
  it's a transfer, which the app doesn't record. "Ex-employee" is set by a termination: it can be changed here only when
  no termination is recorded or scheduled (an imported record, say); otherwise reverse or cancel the termination.
- **Shared sign-in address:** a badge, and a filter on **Stakeholders**, mark an address that is on more than one
  record. Related funds and rehires rightly share one.
- **Leave of absence:** record it from **Edit stakeholder** (start, end, whether return is guaranteed). A long leave
  without a guaranteed return can move an ISO deadline.
- **Duplicates:** if the same person or institution appears twice, use **Merge into another stakeholder…**. The preview
  shows both records and the combined result. A merge never changes a number: it is refused if it would. A rehire keeps
  two records: the merge is refused when one record was terminated and the other was hired, or received equity, after
  that termination. **Undo stakeholder merge** reverses it.

## Share classes and equity plans

- **Share Classes:** authorized and outstanding shares, what's reserved and what's left to issue, and each class's terms
  (type, par value, issue price, conversion ratio, liquidation preference, seniority, voting).
- **Equity Plans:** plan size, available to grant, outstanding and retired, the default exercise windows after someone
  leaves, and the **return-to-pool rules**: for each of cancelled unvested awards, expired vested options, repurchased
  unvested shares, repurchased vested shares and shares withheld for tax, whether they go back to the pool or are
  retired.
- An equity plan's page lists its amendments: the **initial reserve** set with the plan, each later change of the share
  reserve, and each recording of the plan's terms. **% shares calculator** shows how many options a percentage of the
  company's fully diluted shares comes to, what they are worth at a preferred class's issue price, and what they cost
  to exercise at today's 409A value; it records nothing.
- Both are view only. Share classes and plans, with their terms, come in with the import; the app has no forms to add or
  amend them.

## Recording an option grant

Use this for a grant the board has already approved, signed or not yet: **+ New**, then **Options** under "Add an
option grant to the cap table" (or **Add options** in the cap table's Actions). You'll need:

1. **The equity plan.** The form shows what's available; a grant can't exceed it.
2. **The stakeholder**, or add a new one on the spot.
3. **How many options.** To size a grant, enter a target percentage of the plan's pool or of the company's fully
   diluted shares on the grant date: the form works out the options (rounded down) and shows the cost to exercise them.
4. **Board approval:** the approval date and the signed board consent (PDF).
5. **Grant date:** the board approval date unless you give another one, with a reason. A grant dated before the
   company's incorporation date gets a warning to check.
6. **ISO or NSO.** An ISO needs the holder to be an employee on the grant date. For someone holding more than 10% of the
   voting power, an ISO needs an exercise price of at least 110% of fair market value and a term of at most five years.
7. **Vesting:** a schedule or explicit tranches, the vesting start date, whether early exercise is allowed, and any
   acceleration terms. Tick that the table shown matches the signed agreement.
8. **Exercise price:** filled in from the 409A valuation valid on the grant date. If no valuation is valid on that date,
   attach counsel's memo to go ahead. An ISO can't be priced below fair market value; an NSO priced below it also needs
   counsel's memo.
9. **Expiration:** ten years unless the agreement says otherwise (five for a 10% holder's ISO).
10. **Terms:** exercise windows after leaving (from the plan, or as the agreement says), securities-law exemptions,
    legends and the grant's ID.
11. **Signatures:** the agreement signed by both the holder and the company signatory, or, to record the grant at board
    approval before everyone has signed, who still has to sign (the holder, the company signatory or both) and the
    agreement as signed so far. It is kept as evidence, and it is required when only the company signatory has yet to
    sign.

Then **Record grant**. The grant is outstanding at once, and the plan's availability goes down.

## Vesting

- **Vesting** lists the schedules in use (percentage, cliff, how often it vests); open one to preview it on a sample
  grant.
- Vesting is calculated from each grant's schedule. Tranches fall on the same day of the month as the vesting start (or
  the month's last day), and the running total is rounded down to the company's share unit (whole shares unless you set
  otherwise), so the last tranche takes any remainder.
- Grants imported from Pulley keep Pulley's exact vesting dates and amounts; grants and vesting shares from the
  spreadsheet template vest monthly, quarterly or annually from their vesting start date. Each regular schedule an
  import finds becomes a template on **Vesting**, which new grants can use (see
  [Importing](importing.md#vesting-schedules-become-templates)).
- Vesting stops when someone leaves (see [Terminations](#terminations)). An acceleration is recorded during the
  termination, with the document that grants it.

## Exercises and exercise requests

### How a holder exercises

Holders don't exercise inside the app. Their **How to exercise** page walks them through it:

1. check how many options they can exercise and until when (shown on the page);
2. complete and sign the notice of exercise (the form you provide) and send it to the company contact;
3. pay the exercise price, and any tax withholding you confirm with them, by bank transfer or check, using the payment
   instructions shown on the page;
4. you record the exercise once both the notice and the full payment have arrived; the new shares then show in their
   portfolio.

### Recording an exercise

Open the option and choose **Record exercise**:

1. **Notice of exercise:** upload the signed notice and the date you received it.
2. **Payment:** the amount, the date it arrived, the method (ACH, wire, check or cash) and a reference.
3. **Exercise date:** Cap Table uses the later of the notice date and the full-payment date. It can't be in the future.
   After the option's exercise deadline, only an app admin can record it, as a late exercise (below).
4. **Quantity:** at most what is vested and not yet exercised on that date. Unvested options can't be exercised.
5. **ISO check:** ISO shares exercised after the ISO deadline are recorded as NSO, and the page says so.
6. **Fair market value** on the exercise date, from the valuation valid that day; if none applies, enter it with its
   source and a document.
7. **Tax details:** the treatment (W-2, 1099-NEC, or non-US with local payroll) and the withholding collected. These are
   entered, not calculated.
8. **Resulting shares:** their ID; Cap Table creates them and generates their stock certificate. An exercise records
   no legends on them, so their certificates carry none.

Then **Record exercise**. The option goes down, the new shares appear, and the company's capital contribution goes up.
Cap Table e-mails the holder that the exercise was recorded.

**A late exercise.** When the notice or the full payment arrived after the option's exercise deadline, an app admin
can still record the exercise with its real dates, one option at a time. The page asks why, and the reason is kept with
the exercise and in Recent Activity. Extending the deadline doesn't help here: an extension starts on the day it is
recorded. If the option has already expired, reverse the expiry first, from the option's page. If the holder signed the
grant after the exercise date, mark it executed with the real signature dates first. The shares follow the usual ISO
rules (after the ISO deadline they are NSO), and nothing is exercised after the option's expiration date.

### Grants waiting for signatures

A grant can't be exercised while the holder's signature is missing; one that waits only for the company signatory's
can, and the exercise review says so. Such grants are listed under **Securities Status** (Execution pending), with who
they are waiting on. Once both sides have signed, choose **Mark executed**, upload the fully signed agreement with the
signature dates, and confirm. On a grant waiting for both, **Mark executed** can record one party's signature first
(**Who signed?**); the grant then waits for the other. If it will never be signed, cancel it with the reason "not
executed". Imported grants count as signed.

### Exercise requests

Holders can't request an exercise in the app. **Exercise Requests** has two tabs: **Exercises**, every exercise with its
quantities, cost, payment and tax treatment; and the exercise requests on record, which the import doesn't create, so
that tab is normally empty.

## Repurchases

When a holder leaves with unvested restricted shares, the company may buy them back under the share's agreement. The
repurchase, the notice to the holder and the payment happen outside the app. Once it is done and paid, choose **Record
repurchase** on the share's page, or next to the lot under **Securities Status** › **Unvested shares from terminated
holders**, and give the repurchase date (on or after the termination, not in the future), the quantity (every share
still unvested on that date), the price per share paid, the payment (method, date paid, reference) and the repurchase
notice sent to the holder. After the repurchase deadline, or when no deadline is recorded, it also needs counsel's
written authority, as a document of its own; a share whose agreement sets no deadline (shown as "No deadline (per
agreement)") needs none. The vested shares stay with the holder as a new share lot, and the
repurchased ones go back to the pool if the plan's rules say so. Cap Table doesn't tell the holder.

## Cancellations and expiry

- **Cancel options or warrants** from the security's page (**Cancel**), from the cap table's Actions (**Cancel options**,
  **Cancel warrants**, several at once), or from Securities Status: the date, the quantity (all of it, or part), the
  reason (holder waiver, not executed, mutual agreement, or forfeiture under the agreement) and a document. The review
  shows what goes back to the pool.
- **A mistake is not a cancellation.** If something was recorded wrongly, reverse it (see
  [Correcting a mistake](#correcting-a-mistake)).
- **Expiry:** options past their last exercise day and warrants past their expiration date are handled when due items
  are processed (see [Processing due items](#processing-due-items)).
- Issued shares are never "cancelled" in Cap Table.

## Terminations

From the stakeholder's page, choose **Terminate stakeholder**:

1. **Termination details:** the termination date (today, a past date, or a future date to schedule it), the type
   (voluntary, involuntary, with cause, death, disability, retirement), the date vesting stops (the termination date
   unless you choose an earlier one; never later), and the new relationship (ex-employee unless you say otherwise). For
   disability, say whether it is permanent and total; that affects only the ISO deadline. For a person, you can also
   give their **personal e-mail for after they leave** (see below).
2. **Vesting outcome:** for each security, what has vested by the stop date and what will be cancelled. Add an
   acceleration here if the person is entitled to one, with the document.
3. **Exercise and repurchase windows:** for each option, the **exercise deadline** (from the grant or the plan, for this
   type of termination, never past the option's expiration) and the **ISO deadline** (normally three months after the
   termination, twelve for a permanent and total disability, none after death, and never later than the exercise
   deadline). An extension agreed in a separation agreement is recorded here with that agreement.
4. **Review**, then **Terminate** or **Schedule termination**.

A **scheduled** termination shows the person as terminating until the date. Their vesting continues until then. It is
applied when due items are processed on or after the date. Until then you can cancel it, from the stakeholder's page or
from Securities Status.

To undo a termination that has been applied, use **Reverse termination** on the stakeholder's page.

**A leaver's sign-in.** With company e-mail domains set, the leaver's company address stops signing in when the
termination takes effect, and the personal e-mail given in step 1 is added as their own address at once (even for a
scheduled termination), unless they already have one. Without domains, nothing is removed and the address is added
beside the others. Every address is told of each change, and the stakeholder's page then offers to invite the personal
address to Cap Table. The review warns when the company address would be the last that signs in. The personal address is given
in a browser only. When the person who signed in for a holder leaves the organization, or loses access to Cap Table,
and no one else signs in for them, *Needs attention* lists **Holders who lost their sign-in** until someone signs in at
another of their addresses; **Stakeholders** shows when, with a **Sign-in left** filter.

## 409A valuations

**Compliance & Tax** has three tabs: **409A Valuations**, **83(b) elections** (the elections on record, with each lot's
status) and **Checks** (gaps worth closing, often with counsel: the company's EIN and address, securities imported
without a board approval date, a 409A in effect without the board's adoption, and restricted shares with no 83(b)
record). App admins also see **Tax forms** (below). On **409A Valuations**:

- **Record FMV** records a valuation: the provider, the effective date, the expiration date (twelve months later unless
  you change it), the fair market value per share class (common at least), and the report (PDF).
- Each valuation shows a status: **presumptively valid**, **expiring soon** (60 days or less left), **review required**,
  **superseded** (a later valuation took effect) or **expired**.
- **Flag a material event** (for example a new financing or a secondary sale) with its date and a description. The
  valuation then needs review, and new grants are blocked until you record a new valuation or use **Record written
  confirmation** to record that the provider or counsel confirmed the old one still holds. A flag raised by mistake can be
  reversed.
- A recorded valuation is never edited. If one is wrong, record a corrected valuation, or **Void valuation**.

## Form 3921

**Compliance & Tax › Tax forms** (app admins only) makes Form 3921 for each ISO exercise: Copy B for the employee by
January 31, and Copy A for the IRS through the IRIS Taxpayer Portal by March 31. Pick the tax year at the top.

1. **Tax ids.** Enter each employee's SSN or ITIN on their stakeholder page (**Enter tax id**), or **Import tax ids**
   from a CSV with the columns `stakeholder` (e-mail or id), `kind` and `tin`, and optionally the address columns. Your
   browser reads the file and sends its rows; the file isn't kept. Holders can also enter their own, under **My
   portfolio › Tax forms**. Afterwards Cap Table shows only the last four digits.
2. **Tax settings.** Set Box 6 only when the stock is another corporation's (a parent's). To deliver Copy B
   electronically, set the consent disclosure your counsel approved (a template is offered) and name its version;
   holders consent to it in their portfolio. Changing the text needs their consent again. Without a disclosure, every
   Copy B goes on paper.
3. **Prepare** writes a draft per form from the ledger. Each draft lists its checks (a missing tax id, address, FMV or
   exercise price, the company's EIN or address, a non-US holder to handle with counsel). Fix them and prepare again.
4. **Issue** (typing the year) issues the drafts that pass their checks, each with its Copy B: holders who consented
   get an e-mail, and the others' Copy B is in the **Print pack**. Record each mailing with **Mailed**.
5. **Export for IRIS** (typing the year) needs the Form 3921 CSV template you download from the IRIS portal each
   season: Cap Table checks its header row, then saves the CSV of the forms not yet filed, with whole tax ids. Upload it
   in the IRIS portal under the company's TCC, delete it once the upload is done, and never upload it to Cap Table as a
   document. Then record each step with **Record status**: submitted with the receipt id, then IRIS's answer.
6. **Corrections.** An issued form never changes. When its exercise changes or is reversed, the holder's name or tax id
   changes, or IRIS finds an error, the form shows what happened and **Correct** issues a CORRECTED form with the same
   account number (zero amounts for a reversed exercise). A correction of a form already filed is entered in the IRIS
   portal by hand: it is listed under **Corrections for the IRIS portal** until you record its receipt id.

A tax year whose forms were made outside Cap Table (by hand, say) can be **marked as handled outside**, before anything
is issued for it. Cap Table keeps its list of that year's forms, and *Needs attention* says when the ledger's list
changes, so the difference is corrected outside too.

Cap Table deletes a tax id four years after the last tax year it was used on. This is not tax advice: the company's
accountant or counsel reviews Copy B and the consent text before the first issue.

## Certificates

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

**Certificates** lists the certificates on record (number, holder, class, quantity, issue date, PDF, status): the ones Cap
Table generated and those the import recorded for each share lot. **Legends** lists the legends used on shares, and
**Terms** the certificate terms of each class. Cap Table doesn't sign or send certificates.

## Documents

- **Upload** PDF, Word (.docx), Excel (.xlsx), PNG, JPEG, CSV or plain-text files, up to 10 MiB each, on **Documents** or
  from the record a document belongs to. Each file is stored with a SHA-256 checksum in the app's own database.
- On a document's page: **Link to a record** (a grant, a stakeholder, a valuation, a plan), **Move to a folder**, **Edit
  details**, **Upload new version** (the earlier versions stay) and archive. Archiving hides a document from the lists
  and the portal; it can be restored, and nothing is ever deleted. **Create folder** is on the Documents page. A link is
  revoked once, with a reason.
- **Freeze** makes a document's name, type, description and current links final, with a SHA-256 manifest of them;
  corrections are then new versions or new links. A command that relies on a document, and an Esign signature, freeze it
  too. The links captured by the freeze are permanent.
- **App admins only.** An import's own files (its archive and reconciliation report), files linked to an import batch
  as evidence, and the files in a folder the import restricted are hidden from everyone else with Cap Table access, and
  from holders. Revoking the import link (app admins, once, with a reason) shows the file like any other. A Form 3921
  Copy B that Cap Table issued shows the holder's tax id: only app admins and that holder see it. None of these goes into
  a signing template or a packet, as Esign shows its pages to everyone who reviews or signs it.
- **Who can see it.** A document linked to one holder can be shown in that holder's portal or hidden. A holder's own
  grant agreements, stock purchase agreements, notices of exercise and certificates are shown by default. A document for
  every holder (the plan, the notice of exercise form, an FAQ) is a company resource, published from **Stakeholder
  Portal**. A document linked to two or more holders can't be shown to holders, so one person's papers never reach
  another.

## Reports and exports

**Reports** offers:

| Report | Formats | Choose |
|---|---|---|
| Cap table | Excel | as of a date |
| Raw cap table (one row per security) | CSV or Excel | as of a date |
| Stakeholders | CSV or Excel | as of a date |
| Vesting details | Excel | as of a date |
| Exercise history (with the payroll details) | Excel | |
| Audit log | CSV | |

Each report except the audit log is also available as JSON. Exports include personal details (e-mail addresses, phone
numbers, addresses); everyone who can open Reports is allowed to see them. Every download is recorded in the activity
log.

Each person can export 10 reports a minute and 100 an hour, and download 60 documents a minute; a View-only person's
document download counts as an export too. Over a limit the answer is 429 with `Retry-After`. For a company imported
from Pulley, the raw cap table names Pulley in its provenance columns ("Pulley Object Type", "Pulley ID").

**Snapshots** keep the cap table as of a date. An owner, admin or editor takes one (**Take snapshot**: a date today or
earlier, the kind Month end, Year end, For an export or Ad hoc, and an optional note). Its JSON is stored as a frozen
statement document that never changes, together with the ledger position and head hash it was taken at and the
calculation engine's version. Everyone who can open Reports, View-only people included, lists snapshots and downloads
their JSON; each download is checked against the stored SHA-256, recorded in the activity log, and counted as an
export. An import from Pulley adds an Import baseline snapshot, which no one can take by hand.

## Recent activity

**Recent Activity** lists every change: what changed (before and after), who made it, and when. Imported records show as
imported. Nothing in it can be edited or removed.

## Correcting a mistake

Cap Table never edits history. To correct something, an owner, admin or editor **reverses** the change that recorded it, giving a
reason, and then records it again correctly if needed.

- A reversal undoes the whole change: reversing an exercise removes the exercise and the shares it created together.
- You can reverse a grant, an exercise, a termination, a cancellation, a recorded repurchase, a Mark executed, a merge,
  or an expiry. The buttons are on the security's page (**Reverse last transaction**, **Reverse the exercise**) and on the
  stakeholder's page (**Reverse termination**, **Undo stakeholder merge**). Reversing a cancellation or a repurchase
  takes back the pool capacity it returned, so it is refused once a later grant has used that capacity.
- If something later depends on it (an exercise from a grant, say), reverse that first. The reversal preview shows what
  depends on what.
- Once an expiry is reversed, automatic expiry doesn't redo it: a person decides what becomes of the option (a late
  exercise, say). A report-only expiry run still lists it. A new deadline (an extension, or a corrected termination)
  expires the option again once it passes.
- The original stays visible in the history, marked as reversed, with who reversed it, when and why.
- A 409A valuation isn't reversed: record a corrected one, or void it.
- Imported history isn't reversible in the app.

## The holder view

Holders sign in to Insulin and open Cap Table like everyone else. To give someone access:

1. make sure their stakeholder record has, as their own address that signs in, the e-mail address of their Insulin
   account;
2. choose **Invite to Cap Table**, then invite the addresses it lists on Insulin Apps' **People** page with the
   **Viewer** role (as an organization Viewer, or as a Viewer of Cap Table alone), or a custom role with
   **See own holdings**.

They then see their shares, options, warrants and SAFEs (each SAFE with its status and, once converted, the shares it
became); vesting progress and upcoming vesting dates; for each option what they can exercise now and until when, and
whose signature a grant still awaits; each holding's facts (board approval, acceleration, a vesting summary, holding
start, how shares are held, the share's stock certificate to download, the 83(b) election and any repurchase right); the **How to exercise** page, with the exact
cost of a number of options; their documents (searchable, with the grant each belongs to) and the company resources;
their Forms 3921, their tax id (which they can enter) and their consent to electronic tax forms; and **Docs**, which
opens for them on a topic
written for holders. They never see the cap table, other holders or ownership percentages. One person can be matched to
more than one stakeholder (for example someone who also manages an investing entity); they see all of them.

With the **holder window** on (an Admin's choice on **Company › Profile & Settings**; off unless turned on), a holder
sees their holdings while they hold a security and until April 30 of the year after their last one ended; Needs
attention lists **Holder access closing** for former holders whose window closes within 30 days. An Admin can turn the
whole **holder view** off on **Company › System**, for example while the records are checked before the company
announces its move: holders are then told it's off, and admins still preview. An admin or editor who holds equity sees
their own holdings under **My portfolio**, by the same rules.

**Stakeholder Portal** (under Hire and Retain) decides what holders see:

- the **company contact** shown on every page;
- the **holder documents**: company resources every holder can open, such as the plan;
- the **notice of exercise form** and the **privacy notice**, which a holder is shown on their first visit (the visit is
  recorded, with the notice shown), so set it before inviting holders;
- the text of the **How to exercise** page.

The **payment instructions** for exercises (bank details, check payee and the reference to quote) are set on **Company ›
Profile & Settings**. Holders see them only inside the app; everyone but an app admin sees the account number and IBAN
masked.

A change takes two steps, both by app admins and both in a browser. **Propose a change** records the new details as a
proposal; holders keep the active ones. **Review and confirm**, by any app admin, the proposer included, after typing
CONFIRM, makes the proposal active (the old version is kept as replaced) and e-mails every app admin Cap Table has seen,
without the bank details. **Reject** is for another app admin, with a reason; **Withdraw** is for the proposer. One
change waits at a time, a decision is made once, and every version stays listed under **Earlier versions**.

## Previewing as a stakeholder

Open any stakeholder and choose **Preview as stakeholder** to see their holdings, exercise instructions and documents as
they see them, with a banner saying "You are previewing the portal as" their name; every portal action is disabled. The
holder's **Docs** entry isn't part of the preview. It's the quickest way to check a holder's view after an import or a
change.

## Company settings

**Company › Profile & Settings** has the **Company Profile** (company name, legal name, state of incorporation,
incorporation date, time zone, fiscal year end, EIN, share unit, address), the **Company contact for holders**, the
**Display** settings (how many decimals to show for share quantities and prices), the **Signatories** and the
**Payment instructions**. Owners, admins and editors edit them, except the payment instructions, which app admins
change; a custom role that only views the cap table sees them.
The **Company e-mail domains**, the **Holder window** and the **Signatories** are an Admin's to change: **Add
signatory**, or **Edit** one (an imported one too) to give it the address e-signing sends the company's signing link
to, or to mark it inactive. An active signatory with an e-mail address signs agreements for the company.

**E-signature**, on the same page, is for app admins only. It connects the company to Esign, the platform's
e-signature app, with an OAuth client of the company's organization (Esign › Settings › API access) whose role can send
and manage envelopes. Cap Table asks Esign who the client is before saving it, and refuses a client of another
organization. The secret is kept sealed and never shown again; leave it empty to keep it. Each change is e-mailed to
every app admin. If Esign later refuses the client (deleted, or its secret rotated), sending stops and the app admins
are told: save the client again, or press **Test** once it works.

**Signing templates**, on the same page, keep where the holder and the company signatory sign on a form, so a
grant's documents can go for signature without placing boxes each time. A document sent once needs none: place its
boxes while sending it. Anyone who records changes makes one with
**New template**: choose a PDF from the company's documents, place the boxes in Esign's editor (a signature and a date
for each signer, titles and text if the form asks, and pre-filled boxes Cap Table fills from the grant, such as the
holder's name or the number of options or shares), name the template and press **Save template**. No box is required,
for any signer. **Update** opens the editor again to move, add or remove
boxes; documents already sent keep the boxes they were sent with. Two templates in use can't have the same name,
whatever its capitals (A to Z). If you save under a name already taken, Cap Table says who last updated that template and when:
**Replace it** puts the new one in its place and archives the old one, or save under another name. Archive a template
you no longer use; **Show archived templates** lists it, to restore it, under another name if its own was taken. The
editor needs e-signature to be on; if it stays blank after an app admin turned it on, reload the page.

The time zone decides when "today" starts for vesting and deadlines. The share unit (the smallest fraction of a share)
can't change once the first record is in.

## The company archive

App admins only, on **Company › System › Company archive**, in a browser. See
[architecture.md](architecture.md#the-company-archive) for the format and the checks.

- **Export the archive** makes one zip with every record and document of the company, built in the browser. Holders'
  tax ids and the Esign connection stay out. While it runs (keep the page open), the company is frozen: nothing can be
  changed, due items wait and no mail is sent. The zip is saved as `<company> archive <date>.zip`, and Recent Activity
  records the export with the SHA-256 of its manifest. If records change meanwhile, or the page fails, the export stops
  and the freeze is lifted at once. A closed page's export ends within 10 minutes, or sooner with **End the export**.
  When no export has finished in 35 days, Needs attention says so.
- **Restore from a Cap Table archive** is on the first-run page of an organization with no company. In an empty company,
  **Company › System** links to it.
  Pick the zip: the browser checks it against its manifest and shows what it holds. **Keep the archive's ids** for a
  database the company isn't in; **Give it new ids** beside the company it came from, or after an abandoned restore.
  The company is written step by step and checked against the archive. A page closed midway continues from the same
  file (**Continue the restore**), or is abandoned.
- A restored company arrives frozen, with the holder-mail hold on. Check it, then **Release the company** (typing its
  name): the freeze ends, and mail stays held until the hold is turned off under Mail. **Abandon it** (typing its name)
  archives the restored company instead. A restored company learns its app admins as they open it: admin notices go
  only to those seen since the restore, never to the people of the company it came from.

## Rules worth knowing

- **You can't record changes to your own holdings.** If you hold equity, someone else who manages the cap table records
  changes to it, so nobody approves their own transactions.
- **Making changes needs an e-mail address** on your profile.
- **AI agents and API clients** (on insulinapps.com) act with the role and permissions of the person who connected
  them, or the role the client was given; their changes are in the history like anyone else's. An agent sends or
  fetches a file through a one-time link it asks for, which works once, within 15 minutes, and is checked like the
  upload or download itself.
- **Numbers are exact.** Quantities and amounts are never rounded behind your back; percentages and money are rounded
  only for display.
- **Dates are calendar dates** in the company's time zone.
- **Nothing is sent by e-mail** and nothing is signed or paid in the app: tell people yourself, collect signatures with
  your usual tool, and record payments made outside the app.
