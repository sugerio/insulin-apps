---
title: Sending envelopes
description: Send a template to one signer per role, set a sign-by day, follow statuses, void an envelope and let due work finish the rest.
order: 4
---

An envelope is a template sent to named signers, one for each role, who sign in order. This page covers sending one step
by step, what each field does, the statuses an envelope and its signers go through, voiding, declines, deadlines, due
work and contacts. It is for people who send and for AI agents acting for them.

## Before you send

- You need a template you see: yours, or one shared with you. See [Templates and fields](/docs/esign/templates).
- Your role needs **Send and manage envelopes** (owners, admins and editors have it). See
  [Roles and access](/docs/esign/roles-and-access).
- Signing needs to be set up on the deployment. If it isn't, the **Envelopes** page says so; you can still send, but
  nobody can sign.

## Send an envelope

1. On **Envelopes**, choose **New envelope** › **From a template**. Or, on **Templates**, choose **Use** next to a template (a draft template
   can't be used until it is saved as ready).
2. Under **Template**, choose the template.
3. Under **Signers**, fill in one block for each role, numbered in signing order (for example **1. partner**,
   **2. seller**). **Name** and **Email** are required; a role with a
   [default signer](/docs/esign/templates#default-signers) has them filled in. As you type two or more characters in either, matching
   [contacts](#contacts) are suggested; choose one (or use the arrow keys and Enter) to fill in the signer.
4. Under **Document**, add what signers should see about the document, and a sign-by day if there is one. All optional.
5. Choose **Send for signature**. If something is missing (a signer's email, say, or a required pre-filled field), the
   page says what beside the button and takes you to the field.

The envelope's page opens. It is **Out for signature**, and the first signer is **Asked to sign**.

![The New envelope form with two signers](/docs/assets/screenshots/esign-new-envelope.png "New envelope: one signer for each role, in signing order")

If sending fails, for example because the connection drops, choose **Send for signature** again. The retry carries the
same request key, so the envelope is never sent twice.

**Save draft** keeps the form as it is, unfinished even, to send later: nobody is asked to sign, and no contact is added,
until it is sent. The page becomes the draft's (**Draft envelope**); **Save draft** saves it again, and **Send for
signature** checks it as any envelope and sends it. Drafts appear on **Envelopes** with the others, marked **Draft** (or alone, with **Status**: **Draft**), each with
**Continue** to go on with it and, in its **⋯** menu, **Discard**, which deletes it after asking.

### Send later

The arrow beside **Send for signature** has **Send later…**: choose a day and a time, in your time zone, at least five
minutes and at most 400 days ahead and before the sign-by day if there is one, then **Schedule**. The envelope is checked
as if you sent it now, and stays a draft until then; Esign sends it, as you, within a few minutes of that time. On
**Envelopes** it shows **Sends** and the time. **Continue** opens it: **Send now** sends it at once, **Send later** picks
another time, and **Save draft** cancels the scheduled send. **Discard** deletes it.

If it can't be sent then (its template was made a draft, a signer no longer matches it, or you can no longer send it:
you left the organization or Esign, your role there no longer sends, or your account was suspended), it stays a draft,
no longer scheduled, and **Envelopes** says **Not sent** and why. Fix it, then send or schedule it again. Esign asks the
platform who can use it at that time; while the platform can't be asked, or your organization is suspended, the
envelope waits for the next try. If Insulin Apps hasn't yet confirmed that your organization uses Esign (rare, and only
just after an upgrade of the platform), **Envelopes** says **Waiting since** its time, and the draft says why. Opening
Esign confirms it; Esign tries again every ten minutes, and sends it then.

## Upload and send

To send a PDF of your own without making a template, choose **New envelope** › **Upload and send** on **Envelopes**. Three steps:

1. **Document and signers.** Choose the PDF (up to 5 MiB and 100 pages; Esign prepares it for signing as
   [What Esign does to a PDF](/docs/esign/templates#what-esign-does-to-a-pdf) says, and tells you what it changed) and
   its **Document name**. Add the signers in signing order (**Add signer**, and the arrows to reorder), each
   with a **Role** you name, such as `partner` or `co-signer` (English letters, digits, hyphens `-` and underscores
   `_`, no spaces, different for each), their **Name** and **Email**, and an optional title and company. A message and
   a sign-by day are optional. **Next: place fields**.
2. **Fields.** The field editor opens on the PDF, with a role for each signer ("partner — Pat Partner"). Place each
   signer's fields as on a template (see [Place fields](/docs/esign/templates#place-fields)): at least one required
   **Signature** each. **Next: review**.
3. **Review and send.** Check the document, each signer and how many fields they have, the message and the deadline,
   and choose **Send for signature**.

It is a draft from the first step on: **Save draft**, on any step, keeps it (with the fields placed so far), and it is
listed on **Envelopes** as a draft, where **Continue** opens it again on this page. **Send later** on the review step
schedules it, as above; saving it as a draft again (also by going back to its fields) cancels that. Choosing another PDF replaces the one
uploaded and clears the fields placed on it; an editor still open on the earlier PDF, in another tab, saves nothing and says
to open it again. The envelope has no template: its document and fields are its own.

To send the same document again, make it a template. Tick **Also save as a template** on the review step (it is
named as the document, with the same roles), or, once it is sent, choose **Save as template** on the envelope's page or
in its **⋯** menu on **Envelopes**: give it a name, rename each role if you like (its signer is shown beside it), and tick
**Keep these people as the default signers** to have them filled in each time. The template is yours and ready to use;
the envelope is not changed.

### Signer fields

| Field | What it does |
| --- | --- |
| **Name** | The signer's name, shown on their signing page and recorded with the signature. It must use characters the signature page's font (Helvetica) can draw, and fit at its size; otherwise sending is refused. |
| **Email** | Where their verification code and, at the end, their signed copy (attached when it can be, and always with a link to it) are sent. Only someone who can read this mailbox can sign. After sending, it changes only when you change who signs, before they sign (`POST /api/envelopes/{id}/tasks/{taskId}/recipient`). |
| **Title (optional)** | Shown on the signing page and recorded with the signature. |
| **Signs for company (optional)** | The company they sign for. The signer must then give their title and confirm "I'm authorized to sign for" that company. |
| **Email subject** and **Message to** *the signer* (optional) | Their own message, shown when **Write a different message to each signer** is chosen (below). |

### Document fields

| Field | What it does |
| --- | --- |
| **Pre-filled fields** | Shown only when the template has some: one box each, with its default filled in. Required ones must be filled in. The values are drawn on the document before anyone signs. |
| **Document name** | Shown to signers, named in the statement they agree to when they sign, and the name of the signed PDF. Filled in with the template's name (on **Upload and send**, the PDF's file name), which you can change; left empty, the template's is used, else "Document" and the day. Sent through the API without one, signers see "the document". |
| **Version** and **Published (YYYY-MM-DD)** | Which version of the document this is, and when it was published. |
| **Sender name** and **Sender company** | Who sent it, shown on the signing page. |
| **Sign by (optional)** | If a signer hasn't signed by the end of this day (in your time zone), the envelope expires and nobody can sign it. Up to 400 days ahead. |
| **Email subject** and **Message to the signers** (optional) | Your message, shown on the signing page next to the document, and the subject and text of the invitations Esign emails. Without a subject, an invitation's is "Please sign:" and the document's name. Choose **Write a different message to each signer** to give each their own instead. |

## Who sees an envelope

An envelope is yours when you send it, and nobody else sees it, your organization's owners and admins included, until
you share it: **Who sees it** on its page shares it by email, as Viewer, Editor (who may also void it and resend
invitations) or Admin (who may also share it), or, with **General access**, with everyone in your organization, as Viewer or Editor. Tags you give it, on the form or on its page, are yours alone, along with
yours on its template, which the form shows as **From the template** and a saved draft keeps; **Envelopes** filters by them (**Tags**), and by **Sent by me** or **Shared with me** (**Sender**). See
[Roles and access](/docs/esign/roles-and-access#who-sees-each-template-and-envelope).

## Signing order

Signers sign one at a time, in the template's role order. Only the signer whose turn it is can open the signing page.
When they have signed, their signature is drawn into the PDF, and the next signer signs that result. So every signer signs
exactly what the signer before them produced.

When it is someone's turn, Esign emails them an invitation, and they open the signing page from it. A signer whose email
went astray can be sent a new one with **Resend invitation** on the envelope's page, which replaces the earlier link.
The envelope's page never opens a signer's page itself. See [Signing](/docs/esign/signing).

## Follow an envelope

The envelope's page shows:

- the document's name as its title, then the status, the envelope id and when it was created;
- **Signers**: each one's order, name and email, role and status, when they were invited, when they opened the signing page and their deadline;
- **Metadata**, when the sender's system gave the envelope any: its keys and values, as given (never shown to signers);
- **Audit trail**: every event with its time, the signer and the IP address.

The page refreshes by itself every few seconds while the envelope is out for signature or finishing.

## The Envelopes list

**Envelopes** lists the envelopes you own or that are shared with you, newest first, a page at a time (**Per page**, and
the arrows for the next and previous pages). Each row shows:

- the document's name, and **To:** its signers;
- where it stands: out for signature, a bar of how many have signed, **Waiting for** whose turn it is (point at it for
  every signer and their status) and "1 of 2 signed"; otherwise its status;
- its owner, and its **Last change** (its latest event);
- one action that fits: **Resend** to the signer whose turn it is, when Esign invites them by email; **Download** the
  signed PDF with its certificate once completed; otherwise **View**. Its **⋯** menu has **View**, **Void** (out for
  signature), **Tags** and **Share**, for the roles in it that may.

Above the list:

- **Search envelopes**: the envelopes whose document name, or a signer's name or email, contains what you type (or whose
  id it is), as you pause typing or press Enter.
- **Date**: created in the last 24 hours, 7 or 30 days, 6 or 12 months.
- **Status**: In progress (which includes the few seconds an envelope spends finishing), Completed, Declined, Voided,
  Expired. A status has its own address, such as `/envelopes?status=completed`, to bookmark or share.
- **Sender**: **Sent by me** (yours) or **Shared with me**.
- **Quick views**: **Waiting for others** (yours, out for signature) and **Expiring soon** (the signer whose turn it is
  has a deadline within 7 days).
- **Tags**: your own tags, picked from those you use, one click each; the list shows envelopes with all of those picked.

Each filter in use shows as a chip under them, which removes it; **Clear all** removes them all.

![An envelope's page with its signers and audit trail](/docs/assets/screenshots/esign-envelope.png "An envelope out for signature: signers in order and the audit trail")

## Statuses

### Envelope statuses

| Status | API value | What it means |
| --- | --- | --- |
| **Draft** | `DRAFT` | Saved, not sent: it has no signers' tasks yet, scheduled to be sent later or not. Listed on **Envelopes** with the others; the API lists drafts only when `status` asks for `DRAFT`. |
| **Out for signature** | `IN_PROGRESS` | Signers are signing in turn. The only status in which anyone can sign, decline or void. |
| **Finishing** | `FINALIZING` | Everyone has signed, and Esign is sealing the signed PDF. This usually takes seconds. |
| **Completed** | `COMPLETED` | Sealed. The signed PDF and the certificate can be downloaded, and each signer is emailed their copy, attached when it can be, and always with a link to it. |
| **Voided** | `VOIDED` | Someone who manages envelopes withdrew it before everyone had signed. |
| **Declined** | `DECLINED` | The signer whose turn it was declined to sign, with a reason. |
| **Expired** | `EXPIRED` | A signer's sign-by deadline passed before they signed. |

### Signer statuses

| Status | API value | What it means |
| --- | --- | --- |
| **Waiting for an earlier signer** | `PENDING` | Someone before them hasn't signed yet. |
| **Asked to sign** | `ACTIVE` | It is their turn. The page also shows when they opened the signing page, and their deadline if there is one. |
| **Signed** | `SIGNED` | Their signature is recorded. |

When an envelope ends early (voided, declined or expired), signers who hadn't signed keep the status they had; the
envelope's status says why it ended, and the audit trail says who, when and, for a void or a decline, the reason.

## Void an envelope

To withdraw an envelope that is out for signature:

1. On the envelope's page, choose **Void envelope**.
2. Optionally, give a **Reason (optional, kept in the audit trail)**, up to 500 characters.
3. Choose **Void envelope** again to confirm, or **Keep it** to go back.

Signers who haven't signed can no longer open, verify or sign it. Voiding can't be undone; to try again, send a new
envelope. An envelope that is finishing, completed, declined or expired can't be voided.

## Declines

A signer who doesn't want to sign chooses **Decline to sign** on the signing page and gives a reason. They confirm it is
them with the emailed code first. The envelope then ends for everyone: its status becomes **Declined**, nobody can sign
it any more, and the audit trail records who declined, why and when. A host product that embeds the signing page is told
the signer declined.

## Sign-by deadlines

A sign-by day applies to every signer of the envelope. If a signer who hasn't signed passes it, the envelope expires. A
signer who has already signed is past their deadline's reach. Esign applies an expiry when someone next opens the
envelope, and when due work runs. Through the API, each signer can have a deadline of their own (`expiresAt`).

## Due work

Esign usually finishes an envelope right after its last signature, without making the signer wait. If that can't
happen, for example after a time limit or an outage, the envelope stays **Finishing** until due work runs.

Due work:

- sends the drafts scheduled with **Send later** whose time has come (up to 25 a run);
- expires envelopes past a deadline;
- finishes envelopes left half done (a signature not yet drawn, or an envelope not yet sealed);
- retries the signed-copy emails (for a week after the envelope was sent or completed) and the signers' invitations
  that didn't go out.

**The platform runs it every five minutes for every organization**, so there is nothing to schedule. To run it at once
for your organization, call `POST /api/process-due` with an OAuth client or an AI agent whose role can send and manage
envelopes.

One run looks at up to 25 envelopes to finish and 25 owing signed copies, so a backlog takes several runs.

## Contacts

**Contacts** is your organization's address book. Everyone an envelope names as a signer is added, or refreshed with the
name, title and company you gave this time, and listed most recently used first, with how many envelopes named them since they were added.
Search it by name or email. Everyone in the organization who can use Esign sees every contact, Viewers included, also
the signers of envelopes only others see; a contact's own page lists only the envelopes you see.

- To add someone before you send to them, choose **Add contact**. Adding an email that is already there changes that
  contact.
- To delete a contact, choose **Delete** on their row, then **Delete for good**. The next envelope you send them adds them
  again.
- To change a contact, open them. Their page also lists the envelopes you see that name them (those from before they
  were added too, at most 50), and can delete them.
- When you send, a contact suggested under **Name** or **Email** as you type fills in the signer's name, email, title and
  company.
- A contact's page lists only the envelopes you see.

A contact only fills in the form. An envelope keeps the name and email it was sent with: changing or deleting a contact
changes no envelope. Everyone in your organization who can see envelopes sees the contacts; those who send can change them.

## Send from another system

A host product, or an AI agent someone connects, sends with `POST /api/envelopes` and an `Idempotency-Key` header, a
fresh random value for each new envelope. A retry with the same key and the same request returns the same envelope; the
same key with a different request is refused with `409 idempotency_conflict`. See [API](/docs/esign/api) for the request
and an example.
