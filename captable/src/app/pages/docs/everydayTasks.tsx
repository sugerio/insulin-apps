import { DocLink, DocTable, type DocTopic } from "./parts.tsx";

// Docs › Everyday tasks: what owners, admins and editors do once the company is set up. It follows docs/using-cap-table.md and
// the pages it describes (the grant, exercise and termination flows, Process due items, documents, reports, reversals
// and Preview as stakeholder).

export const everydayTasks: DocTopic = {
  slug: "everyday-tasks",
  title: "Everyday tasks",
  summary: "How owners, admins and editors keep the cap table up to date. A custom role that only views the cap table sees all of this, but can't change anything.",
  group: "app",
  sections: [
    {
      id: "how-changes-work",
      title: "How changes work",
      body: (
        <ul>
          <li><b>Review, then confirm.</b> Before anything is saved, Cap Table shows exactly what will change, including any problem that stops it.</li>
          <li><b>Start from the record.</b> <b>+ New</b> records an approved option grant. Most other changes start on the page of the thing they concern: record an exercise from the option, terminate someone from their stakeholder page, and so on.</li>
          <li><b>Not your own holdings.</b> If you hold equity, someone else who manages the cap table records changes to it, so nobody approves their own transactions.</li>
          <li><b>Exact numbers.</b> Quantities and amounts are never rounded behind your back; percentages and money are rounded only for display. Dates are calendar dates in the company's time zone.</li>
          <li><b>Tell people yourself.</b> Cap Table e-mails holders only about their exit, a recorded exercise, a correction of either, a Form 3921 ready (to those who consented) and a changed sign-in e-mail, and its Admins about its own problems. It sends a grant's agreement for signature through Esign once an app admin connects it, and takes no payments. For anything else, use your usual tools, and record the outcome here.</li>
          <li><b>Everything is logged.</b> <b>Recent Activity</b> lists every change with what changed, who made it and when.</li>
        </ul>
      ),
    },
    {
      id: "stakeholders",
      title: "Stakeholders and e-mail addresses",
      body: (
        <>
          <p>A stakeholder is anyone who holds, or held, equity: a person or an institution.</p>
          <ul>
            <li><b>Add stakeholder</b> (on <b>Stakeholders</b>): individual or institution, the legal name, the name to show, one or more relationships (founder, employee, officer, board member, advisor, consultant, investor, other), and optional details such as e-mail addresses, hire date, phone, address and country of tax residence.</li>
            <li><b>E-mail addresses.</b> On a stakeholder's page, <b>Add e-mail</b> adds the person's own address, an authorized contact for an institution, or a representative (for example for an estate), with what it's for: signing in, notices about their equity, or both. The own address does both and a contact or representative gets notices, unless you choose otherwise. An address that signs in connects the person to their holder view: it must be the e-mail address of their Insulin console account. If the address is already on another stakeholder, Cap Table warns you and asks you to confirm.</li>
            <li><b>Change or remove an address.</b> <b>Change</b> replaces an individual's own address with a new one in one step, with a reason, and keeps what it was for; <b>Remove</b> takes one off. Cap Table tells the holder at the old addresses and the new one.</li>
            <li><b>A holder who lost their mailbox.</b> Add the new address with <b>The holder lost access to their mailbox</b> ticked, and say how you confirmed it's them. It signs in 24 hours later, so the holder has a day to notice a change they didn't ask for; an admin can choose <b>Waive wait</b>, with a note.</li>
            <li><b>Company e-mail domains.</b> An admin can list the company's own e-mail domains in <b>Company › Profile &amp; Settings</b>. An address at one of them then signs in only as an individual's own address, never as an institution's contact or a representative, and each individual has one company and one personal address.</li>
            <li><b>Access and invitations.</b> The <b>Access</b> column on <b>Stakeholders</b> says whether each holder has signed in, was invited (and when), hasn't been, has no address that signs in, or has a view the company's rules keep closed. <b>Invite to Cap Table</b> (on <b>Stakeholders</b>, or in the Actions of a stakeholder's page) records the invitation of up to 30 holders, never your own record, and lists their sign-in addresses to copy and invite as Viewers on Insulin Apps' <b>People</b> page, which sends the e-mail (up to 30 a day for an organization). While holder mail is on hold, <b>Stakeholders</b> says so.</li>
            <li><b>Portal access and outside counsel.</b> The stakeholder page's <b>Portal access</b> row says whether the holder sees their holdings. Anyone who records changes can mark a stakeholder as outside counsel (never on their own record): they then see their holdings only while they hold vested shares or vested options. An admin can keep a holder's view open after their holder window ends, or close it; outside counsel can't be kept open.</li>
            <li><b>Edit stakeholder</b> changes the details; a new name shows everywhere at once. A change of owner isn't an edit but a transfer, which Cap Table doesn't record. "Ex-employee" is set by a termination: it can be changed here only when no termination is recorded or scheduled, for example on an imported record.</li>
            <li><b>Shared sign-in address:</b> a badge, and a filter on <b>Stakeholders</b>, mark an address that is on more than one record. Related funds and rehires rightly share one.</li>
            <li><b>Leave of absence</b> is recorded from <b>Edit stakeholder</b>. A long leave without a guaranteed return can move an ISO deadline.</li>
            <li><b>Duplicates:</b> if the same person or institution appears twice, an admin combines the records with <b>Merge into another stakeholder…</b> on one of them. A merge never changes a number, and <b>Undo stakeholder merge</b> reverses it. A rehire keeps two records: the merge is refused when one record was terminated and the other was hired, or received equity, after that termination.</li>
          </ul>
        </>
      ),
    },
    {
      id: "grants",
      title: "Recording an option grant",
      body: (
        <>
          <p>
            Use this for a grant the board has already approved, signed or not yet: choose <b>+ New</b>, then{" "}
            <b>Options</b>. You'll need:
          </p>
          <ol>
            <li><b>The equity plan.</b> The form shows what's available; a grant can't exceed it.</li>
            <li><b>The stakeholder</b>, or add a new one on the spot, and <b>how many options</b>. To size a grant, enter a target percentage of the plan's pool or of the company's fully diluted shares on the grant date: the form works out the options (rounded down to whole options) and shows the cost to exercise them.</li>
            <li><b>Board approval:</b> the approval date and the signed board consent. The grant date is the approval date unless you give another one, with a reason. A grant dated before the company's incorporation date gets a warning to check.</li>
            <li><b>ISO or NSO.</b> An ISO needs the holder to be an employee on the grant date, and you confirm whether they own more than 10% of the voting power (of the company or its parent or a subsidiary, counting shares attributed to them). For such a holder, an ISO needs an exercise price of at least 110% of fair market value and a term of at most five years.</li>
            <li><b>Vesting:</b> a schedule or explicit tranches, the vesting start date, whether early exercise is allowed, and any acceleration terms. Tick that the table shown matches the signed agreement.</li>
            <li><b>Exercise price:</b> filled in from the 409A valuation valid on the grant date. Without a valid valuation, attach counsel's memo to go ahead. An ISO can't be priced below fair market value; an NSO priced below it also needs counsel's memo.</li>
            <li><b>Expiration:</b> ten years unless the agreement says otherwise (five for a 10% holder's ISO), and the exercise windows after leaving, from the plan or as the agreement says.</li>
            <li><b>Signatures:</b> if the holder and the company signatory have both signed, upload the fully signed agreement. To record the grant at board approval before everyone has signed, say who still has to sign (the holder, the company signatory or both) and upload the agreement as signed so far: it is kept as evidence, and it is required when only the company signatory has yet to sign.</li>
          </ol>
          <p>
            Then choose <b>Record grant</b>. The grant is outstanding at once, and the plan's availability goes down.
          </p>
          <p>
            <b>Grants waiting for signatures.</b> A grant can't be exercised while the holder's signature is missing; one that waits
            only for the company signatory's can, and the exercise review says so. Such grants are listed under{" "}
            <b>Securities Status</b>, with who they are waiting on. Once both sides have signed, choose <b>Mark executed</b> and
            upload the fully signed agreement. On a grant waiting for both, <b>Mark executed</b> can also record one party's
            signature first (<b>Who signed?</b>), with the agreement as signed so far; the grant then waits for the other.
            Imported grants count as signed.
          </p>
          <p>
            <b>Send for signature.</b> With e-signature on, <b>Actions › Send for signature</b> on a grant or share issuance
            waiting for signatures sends it through Esign (a grant recorded awaiting signatures opens it straight away).
            <b>Upload document</b> uploads a PDF, then opens it to place the signature and date boxes, with who signs and by
            when on the same screen. <b>Send</b> first asks whether another document goes too: <b>No, send now</b> sends it, and
            <b>Add another document</b> takes you back to choose the next, up to 10, where <b>Edit</b> opens the boxes of one already added and
            <b>Remove</b> takes it out; <b>Send without another</b> sends them as they are. They go together as one agreement, in the
            order you added them, and one without boxes goes along to be read. Add them all before you send: once they sign,
            the security is marked executed and no more can be sent for it; before that, void the agreement and send them all again. The holder signs first, then the company signatory, each e-mailed
            on their turn, signed in to Cap Table at that address: a signer never seen signed in there is named, so invite
            them first. If a box is missing, Cap Table says what that means, naming the documents when several go together, and
            asks before it sends: anyone with a
            box of any kind is e-mailed to fill it in; a signer without one isn't asked, and the security is executed
            without them; and with no box for anyone, everyone signs on a page added at the end.
            <b>Save template</b> keeps the document with its boxes to send again, and takes you back
            to the first screen, where <b>Or use a template</b> lists it: choosing one opens the document it was made on,
            with its boxes in place, ready to send, and <b>Save template</b> then offers to update that template or save a new
            one. A file you just uploaded is kept only as the template.
          </p>
          <p>
            The <b>E-signature</b> section of the security's page follows each signer; <b>Check now</b> asks Esign at once
            and <b>Void</b> withdraws it, saying why. Once everyone has signed, the signed copies are kept with the security
            and Cap Table marks it executed, unless an AI app sent it (then <b>Needs attention</b> lists it under <b>Signed
            in Esign</b>) or the company is frozen. That holds when only one signer had a
            box too: the security is executed without the other.
          </p>
        </>
      ),
    },
    {
      id: "exercises",
      title: "Recording an exercise",
      body: (
        <>
          <p>
            Holders don't exercise inside the app: they follow the steps on their <b>How to exercise</b> page, sign the notice of
            exercise and pay outside the app. Once both the notice and the full payment have arrived, open the option and choose{" "}
            <b>Record exercise</b>:
          </p>
          <ol>
            <li><b>Notice of exercise:</b> upload the signed notice and the date you received it.</li>
            <li><b>Payment:</b> the amount, the date it arrived, the method (ACH, wire, check or cash) and a reference.</li>
            <li><b>Exercise date:</b> the later of the notice date and the full-payment date. It can't be in the future. After the option's exercise deadline, only an app admin can record it, as a late exercise (below).</li>
            <li><b>Quantity:</b> at most what is vested and not yet exercised on that date. ISO options exercised after the ISO deadline are recorded as NSO, and the page says so.</li>
            <li><b>Fair market value</b> on the exercise date, from the valuation valid that day, and the <b>tax details</b>: the treatment and the withholding collected. These are entered, not calculated.</li>
          </ol>
          <p>
            The option goes down, the new shares appear with their stock certificate (with no legends: an exercise records none on
            them), and the company's capital contribution goes up. Cap Table e-mails the holder that the exercise was recorded, with
            the ID of their new shares.
          </p>
          <p>
            <b>A late exercise.</b> When the notice or the full payment arrived after the option's exercise deadline, an app
            admin can still record the exercise with its real dates, one option at a time. The page asks why, and the reason is
            kept with the exercise and in Recent Activity. Extending the deadline doesn't help here: an extension starts on the
            day it is recorded. If the option has already expired, reverse the expiry first, from the option's page. If the
            holder signed the grant after the exercise date, mark it executed with the real signature dates first. The shares
            follow the usual ISO rules (after the ISO deadline they are NSO), and nothing is exercised after the option's
            expiration date.
          </p>
        </>
      ),
    },
    {
      id: "terminations",
      title: "Terminations and exercise windows",
      body: (
        <>
          <p>From the stakeholder's page, choose <b>Terminate stakeholder</b>:</p>
          <ol>
            <li><b>Termination details:</b> the termination date (today, a past date, or a future date to schedule it), the type (voluntary, involuntary, with cause, death, disability, retirement), the date vesting stops (never later than the termination date), and the new relationship. For a person, you can also give their <b>personal e-mail for after they leave</b>.</li>
            <li><b>Vesting outcome:</b> for each security, what has vested by the stop date and what will be cancelled. Add an acceleration here if the person is entitled to one, with the document that grants it.</li>
            <li><b>Exercise and repurchase windows:</b> for each option, the <b>exercise deadline</b> (from the grant or the plan, for this type of termination, never past the option's expiration) and the <b>ISO deadline</b> (normally three months after the termination, twelve for a permanent and total disability, none after death, and never later than the exercise deadline). An extension agreed in a separation agreement is recorded here, with that agreement.</li>
            <li><b>Review</b>, then <b>Terminate</b> or <b>Schedule termination</b>. The review lists the exit summary Cap Table e-mails the person, with their last vesting date and exercise deadlines; untick <b>E-mail the exit summary</b> to send none. A scheduled termination sends it on the date.</li>
          </ol>
          <p>
            A <b>scheduled</b> termination shows the person as terminating until the date, and their vesting continues until then.
            It takes effect when <DocLink to="everyday-tasks" section="due-items">due items are processed</DocLink> on or after that
            date. Until then you can cancel it. To undo a termination that has taken effect, use <b>Reverse termination</b> on the
            stakeholder's page. For what exercise windows mean, see <DocLink to="equity-basics" section="exercise-windows">Equity
            basics</DocLink>.
          </p>
          <p>
            <b>A leaver's sign-in.</b> When the company lists its e-mail domains, the leaver's company address stops signing in when
            the termination takes effect. The personal e-mail given in step 1 is added as their own address at once, even for a
            scheduled termination, unless they already have one; without domains it is added beside the others. Every address is
            told of each change, and the stakeholder's page then offers to invite the personal address to Cap Table. When their
            company account leaves the organization and no one else signs in for them, Needs attention lists them under
            <b>Holders who lost their sign-in</b> until someone signs in at their personal address.
          </p>
        </>
      ),
    },
    {
      id: "repurchases",
      title: "Recording a repurchase",
      body: (
        <>
          <p>
            When a holder leaves with unvested restricted shares, the company may buy them back under the share's agreement. The
            repurchase, the notice to the holder and the payment happen outside the app. Once it is done and paid, choose{" "}
            <b>Record repurchase</b> on the share's page, or next to the lot under <b>Securities Status</b> › <b>Unvested shares
            from terminated holders</b>:
          </p>
          <ol>
            <li><b>The repurchase date:</b> on or after the termination date, and not in the future.</li>
            <li><b>The quantity:</b> every share still unvested on that date. The vested shares stay with the holder as a new share lot.</li>
            <li><b>The price per share</b> the company paid, and the total.</li>
            <li><b>The payment:</b> the method (cash, check, wire, ACH or other), the date it was paid and a reference.</li>
            <li><b>The repurchase notice</b> sent to the holder, uploaded here.</li>
            <li><b>Counsel's authority</b>, when the repurchase is after the repurchase deadline or no deadline is recorded: a written authority from counsel, as a document of its own. A share whose agreement sets no deadline (recorded with the share, for example from the spreadsheet template) needs none: <b>Securities Status</b> shows it as "No deadline (per agreement)".</li>
          </ol>
          <p>
            Review the change, type the share's ID to confirm, and record it. The repurchased shares go back to the plan's pool if
            its rules say so. Cap Table doesn't tell the holder. If it was recorded wrongly, reverse it from the share's page.
          </p>
        </>
      ),
    },
    {
      id: "cancellations",
      title: "Cancellations and expiry",
      body: (
        <ul>
          <li><b>Cancel options or warrants</b> from the security's page, from the cap table's <b>Actions</b> (several at once), or from <b>Securities Status</b>: the date, the quantity, the reason (holder waiver, not executed, mutual agreement, or forfeiture under the agreement) and a document. The review shows what goes back to the pool.</li>
          <li><b>A mistake isn't a cancellation.</b> If something was recorded wrongly, reverse it instead (see <DocLink to="everyday-tasks" section="reversals">Correcting a mistake</DocLink>).</li>
          <li><b>Expiry:</b> options past their last exercise day and warrants past their expiration date are handled when due items are processed.</li>
          <li>Issued shares are never cancelled in Cap Table.</li>
        </ul>
      ),
    },
    {
      id: "due-items",
      title: "Process due items",
      body: (
        <>
          <p>
            Two kinds of work fall due on a date: <b>scheduled terminations</b> whose date has arrived, and <b>expiries</b>
            (options past their last exercise day and warrants past their expiration date).
          </p>
          <ul>
            <li><b>Opening the dashboard</b> as an owner, admin or editor processes what has fallen due. The dashboard is where Cap Table opens for everyone in the company workspace.</li>
            <li><b>Process due items</b>, on the dashboard's <b>Needs attention</b> card, handles everything due at any time and says what it did, or "Nothing was due." It's always safe to run: it never does the same thing twice.</li>
            <li><b>Every day, on schedule:</b> under <b>Profile &amp; Settings › Due items</b>, someone who records changes can have Cap Table process due items every day after 00:15 company time, even when nobody opens it. It is off until turned on; without it, due items wait until someone opens the dashboard.</li>
            <li><b>While the records are frozen</b> for an incident, nothing is processed until an admin lifts the freeze.</li>
            <li><b>Expiries are proposed first.</b> A new company starts by recording what it would expire as an <b>expiry run</b> to confirm. Review what would be cancelled and confirm; an owner or admin confirms, and can switch expiry to automatic then. Anyone who records changes can switch back with <b>Switch to report-only</b> on Expiry runs.</li>
          </ul>
        </>
      ),
    },
    {
      id: "valuations",
      title: "409A valuations",
      body: (
        <ul>
          <li><b>Compliance &amp; Tax</b> has three tabs: <b>409A Valuations</b>, <b>83(b) elections</b> (the elections on record, with each lot's status) and <b>Checks</b> (gaps worth closing, often with counsel: the company's EIN and address, securities imported without a board approval date, a 409A in effect without the board's adoption, and restricted shares with no 83(b) record). App admins also see <b>Tax forms</b>.</li>
          <li><b>Record FMV</b> (on <b>409A Valuations</b>) records a valuation: the provider, the effective date, the expiration date (twelve months later unless you change it), the fair market value per share class, and the report.</li>
          <li>Each valuation shows a status: <b>presumptively valid</b>, <b>expiring soon</b> (60 days or less left), <b>review required</b>, <b>superseded</b> (a later valuation took effect) or <b>expired</b>.</li>
          <li><b>Flag a material event</b>, such as a new financing, with its date and a description. The valuation then needs review, and new grants are blocked until you record a new valuation or record the provider's or counsel's written confirmation that the old one still holds.</li>
          <li>A recorded valuation is never edited. If one is wrong, record a corrected valuation, or void it.</li>
        </ul>
      ),
    },
    {
      id: "form-3921",
      title: "Form 3921",
      body: (
        <>
          <p><b>Compliance &amp; Tax › Tax forms</b> (app admins only) makes Form 3921 for each ISO exercise: Copy B for the employee by January 31, and Copy A for the IRS through the IRIS Taxpayer Portal by March 31.</p>
          <ul>
            <li><b>Tax ids:</b> enter each employee's SSN or ITIN on their stakeholder page, or <b>Import tax ids</b> from a CSV (<code>stakeholder</code>, <code>kind</code>, <code>tin</code>, and optionally the address columns), which your browser reads without uploading the file. Holders can enter their own under Tax forms. Only the last four digits are shown afterwards.</li>
            <li><b>Tax settings:</b> Box 6, only when the stock is another corporation's; and the consent disclosure your counsel approved, to deliver Copy B electronically. Without one, every Copy B goes on paper.</li>
            <li><b>Prepare</b> writes the drafts from the ledger, each with its checks (a missing tax id, address, FMV or exercise price, the company's EIN or address, a non-US holder). <b>Issue</b>, typing the year, issues those that pass, each with its Copy B: an e-mail to holders who consented, the <b>Print pack</b> for the rest.</li>
            <li><b>Export for IRIS</b>, typing the year and choosing the season's CSV template from the IRIS portal, saves the CSV to upload under your company's TCC. Delete it after the upload, and never upload it here as a document. Record each IRIS step with <b>Record status</b>.</li>
            <li>An issued form never changes: <b>Correct</b> issues a CORRECTED one with the same account number. A correction of a filed form is entered in the IRIS portal, then recorded here.</li>
            <li>A year whose forms were made outside Cap Table can be <b>marked as handled outside</b> before anything is issued for it; Needs attention then says when its forms change.</li>
          </ul>
        </>
      ),
    },
    {
      id: "certificates",
      title: "Certificates and legends",
      body: (
        <>
          <p>
            Cap Table generates each share lot's <b>stock certificate</b> as a PDF: a lot it issues, such as the shares from an
            exercise or the remainder of a repurchase, gets its certificate right after it is recorded, and a lot already on record
            gets its own the first time someone downloads it. The certificate carries the company's legal name and state of
            incorporation, the certificate number (the lot's ID), the holder's legal name (or their name when none is recorded), the
            number of shares in figures and in words, the class and its par value, the issue date, the officers marked
            <b> Certificate (primary)</b> and <b>Certificate (secondary)</b> under <b>Profile &amp; Settings › Signatories</b> with a line
            each to sign a printed copy, and, on a second page, the legends recorded on the lot. Download it with <b>Download PDF</b>
            on the share's page, in the Certificate row; the holder downloads their own from their view of the share.
          </p>
          <p>
            When the shares are later cancelled, repurchased, transferred or reversed, the certificate shows <b>Void</b>: it is kept,
            and you can still download it, but the holder is no longer offered it. If that change is itself reversed, the certificate is
            current again. While the records are frozen, no new certificate is generated.
          </p>
          <p>
            <b>Certificates</b> lists the certificates on record (number, holder, class, quantity, issue date, PDF and status): the
            ones Cap Table generated and those the import recorded for each share lot. <b>Legends</b> lists the legends used on
            shares, and <b>Terms</b> the certificate terms of each class. All three are view only, and Cap Table doesn't sign or send
            certificates.
          </p>
        </>
      ),
    },
    {
      id: "documents",
      title: "Documents",
      body: (
        <ul>
          <li><b>Upload</b> PDF, Word (.docx), Excel (.xlsx), PNG, JPEG, CSV or plain-text files, up to 10 MiB each, on <b>Documents</b> or from the record a document belongs to.</li>
          <li>On a document's page you can link it to a record (a grant, a stakeholder, a valuation, a plan), move it to a folder, edit its details, upload a new version (earlier versions stay) or archive it. Archived documents can be restored: nothing is ever deleted.</li>
          <li><b>Who can see it.</b> A document linked to one holder can be shown in that holder's view or hidden; their own grant agreements, stock purchase agreements, notices of exercise and certificates are shown by default. A document for every holder, such as the plan or the notice of exercise form, is a company resource, published from <b>Stakeholder Portal</b>. A document linked to two or more holders is never shown to holders, so one person's papers never reach another.</li>
        </ul>
      ),
    },
    {
      id: "reports",
      title: "Reports and exports",
      body: (
        <>
          <p>
            On <b>Cap Table</b>, pick any date under <b>As of</b> to see the cap table as it stood that day, and download it.
            Stakeholders who hold nothing on that date are hidden until you show them; the download lists every stakeholder,
            with zeros. On <b>Equity Plans</b>, the <b>% shares calculator</b> shows how many options a percentage of the
            company's fully diluted shares comes to, what they are worth at a preferred class's issue price, and what they
            cost to exercise at today's 409A value. It records nothing.{" "}
            <b>Reports</b> offers:
          </p>
          <DocTable
            label="Reports"
            columns={["Report", "Formats", "As of a date"]}
            rows={[
              ["Cap table", "Excel", "Yes"],
              ["Raw cap table (one row per security)", "CSV or Excel", "Yes"],
              ["Stakeholders", "CSV or Excel", "Yes"],
              ["Vesting details", "Excel", "Yes"],
              ["Exercise history", "Excel", "No: every exercise"],
              ["Audit log", "CSV", "No: every change"],
            ]}
          />
          <p>
            Every report except the audit log is also available as JSON. Exports include personal details such as e-mail addresses,
            phone numbers and addresses, and every download is recorded in the activity log.
          </p>
        </>
      ),
    },
    {
      id: "reversals",
      title: "Correcting a mistake: reversals",
      body: (
        <>
          <p>
            Cap Table never edits history. To correct something, an owner or admin <b>reverses</b> the change that recorded it,
            giving a reason, and then records it again correctly if needed.
          </p>
          <ul>
            <li>A reversal undoes the whole change: reversing an exercise removes the exercise and the shares it created together.</li>
            <li>You can reverse a grant, an exercise, a termination, a cancellation, a recorded repurchase, a Mark executed, a merge or an expiry: look for <b>Reverse last transaction</b> on a security's page, and <b>Reverse termination</b> or <b>Undo stakeholder merge</b> on a stakeholder's page. Reversing a cancellation or a repurchase takes back the pool capacity it returned, so it is refused once a later grant has used that capacity.</li>
            <li>If something later depends on it (an exercise from a grant, say), reverse that first. The preview shows what depends on what.</li>
            <li>Once an expiry is reversed, automatic expiry doesn't redo it: a person decides what becomes of the option (a late exercise, say). A report-only expiry run still lists it. A new deadline (an extension, or a corrected termination) expires the option again once it passes.</li>
            <li>The original stays visible in the history, marked as reversed, with who reversed it, when and why.</li>
            <li>Reversing a termination or an exercise that e-mailed the holder sends a short correction notice to the same addresses, unless you untick it.</li>
            <li>A 409A valuation isn't reversed: record a corrected one, or void it. Imported history can't be reversed in the app.</li>
          </ul>
        </>
      ),
    },
    {
      id: "preview-as-stakeholder",
      title: "Previewing as a stakeholder",
      body: (
        <p>
          Everyone in the company workspace can check a holder's view: choose <b>Preview as stakeholder</b> (the eye icon) next to a
          stakeholder in the list or on their page. The preview shows the holder's holdings, exercise instructions and documents
          as they see them, with a banner saying "You are previewing the portal as" their name, and every portal action is
          disabled. The holder's Docs entry isn't part of the preview. It's the quickest way to check a holder's view after an
          import or a change; to understand what they see, read <DocLink to="for-stakeholders">For stakeholders</DocLink>.
        </p>
      ),
    },
    {
      id: "settings",
      title: "Company settings and what holders see",
      body: (
        <ul>
          <li><b>Company › Profile &amp; Settings</b> has the company profile, the company contact for holders, the display decimals, the signatories (an Admin adds them, and gives each the e-mail address the company's signing links go to) and the payment instructions for exercises. Owners, admins and editors edit them; a custom role that only views the cap table sees them, with the payment details masked.</li>
          <li><b>E-signature</b>, on the same page, is for app admins only: it connects the company to Esign with an OAuth client of the company's organization (Esign › Settings › API access) whose role can send and manage envelopes. Cap Table asks Esign who the client is before saving it, keeps the secret sealed and never shows it again, and e-mails every app admin about each change. If Esign later refuses the client, sending stops until the client is saved again or a <b>Test</b> passes.</li>
          <li><b>Signing templates</b>, on the same page, keep where the holder and the company signatory sign on a form, so a grant's documents can go for signature without placing boxes each time. Anyone who records changes makes one with <b>New template</b>: choose a PDF from the company's documents, place the boxes in Esign's editor (a signature and a date for each signer, titles and text if the form asks, and pre-filled boxes Cap Table fills from the grant, such as the holder's name or the number of options or shares), name the template and press <b>Save template</b>. No box is required, for any signer. <b>Update</b> opens the editor again to move, add or remove boxes; documents already sent keep the boxes they were sent with. Two templates in use can't have the same name, whatever its capitals (A to Z). If you save under a name already taken, Cap Table says who last updated that template and when: <b>Replace it</b> puts the new one in its place and archives the old one, or save under another name. Archive a template you no longer use; <b>Show archived templates</b> lists it, to restore it, under another name if its own was taken. The editor needs e-signature to be on; if it stays blank after an app admin turned it on, reload the page.</li>
          <li>The time zone decides when "today" starts for vesting and deadlines. The share unit (the smallest fraction of a share) can't change once the first record is in.</li>
          <li><b>Stakeholder Portal</b> (under Hire and Retain) decides what holders see: the company contact, the company resources every holder can open, the notice of exercise form, the privacy notice (shown to each holder on their first visit, so set it before inviting holders), and the text of the How to exercise page.</li>
          <li><b>My portfolio.</b> If you hold equity yourself, <b>My portfolio</b> in the navigation shows your own holdings as a holder sees them. You still can't record changes to them.</li>
        </ul>
      ),
    },
    {
      id: "archive",
      title: "The company archive",
      body: (
        <>
          <p><b>Company › System › Company archive</b> (app admins only) exports the whole company into one zip file, made in your browser, and a restored company is released there.</p>
          <ul>
            <li><b>What it holds:</b> every record of the company, with its history and its documents' files. Holders' tax ids and the Esign connection stay out: enter or import them again after a restore. Everything else is in it, so keep the file encrypted.</li>
            <li><b>Export the archive</b> and keep the page open until it ends. Meanwhile the company is frozen: nothing can be changed, due items wait and no mail is sent. If something stops it, the freeze is lifted at once; export again. A page closed during an export keeps the company frozen for at most 10 minutes, or another app admin presses <b>End the export</b>.</li>
            <li>When no export has finished in 35 days, <b>Needs attention</b> reminds the app admins.</li>
            <li><b>Restore</b> from the first-run page of an organization with no company: see <DocLink to="getting-started" section="setting-up">Setting up</DocLink>. The restored company arrives frozen with the holder-mail hold on. Check it, then <b>Release the company</b>, typing its name; mail stays held until you turn the hold off. <b>Abandon it</b> instead, also typing the name, if something is wrong.</li>
          </ul>
        </>
      ),
    },
  ],
};
