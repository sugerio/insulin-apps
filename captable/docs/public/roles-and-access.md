---
title: Roles and access
description: What Admins, Editors and Viewers can do in Cap Table, how custom roles narrow it, and what holders see.
order: 4
---

This page explains who can see and change what in Cap Table. It is for organization owners and admins deciding what
access to give, for holders wondering why they see what they see, and for AI agents working out what their connection
allows. Cap Table has no accounts of its own: it uses the role each person has on Insulin Apps.

## Where roles come from

People, roles and invitations are managed on Insulin Apps, not in Cap Table:

- **An organization role** (Owner, Admin, Editor or Viewer) applies in every app of the organization, Cap Table
  included. Organization owners and admins are Admins in Cap Table.
- **Access to specific apps** gives someone a role in Cap Table alone: Admin, Editor, Viewer or one of Cap Table's
  custom roles.

The organization's people and roles are at `https://insulinapps.com/settings/users` and `/settings/roles`. Cap Table's
own people page is at `https://insulinapps.com/apps/captable/settings/users`: **Settings › People** in Cap Table's
navigation opens it, and `https://captable.insulinapps.com/settings/users` leads there too. See
[Organizations and roles](/docs/platform/organizations-and-roles).

## What each role sees in the navigation

| Who | Sections |
|---|---|
| Admins, Editors, and custom roles that view or manage the cap table | Under **Essentials**: Dashboard, Cap Table, Compliance & Tax, Hire and Retain, Stakeholders, Company and Certificates (with their pages in the second column), and **+ New** for those who record changes |
| Viewers who hold equity (the holder view) | Under **My equity**: Portfolio, How to exercise, Documents and Tax forms |
| Everyone, before setup too | **Docs** and **Settings** (People, Integrations, API access and Connect AI on Insulin Apps), the organization switcher, and their name and role |

The navigation follows what each person can use; it isn't what protects the data. Cap Table checks every request on
the server, whatever a page shows.

## What each role can do in Cap Table

| Role in Cap Table | What they see | What they can do |
|---|---|---|
| **Admin** (and organization Owners and Admins) | The whole company workspace | Everything: set up and import, stakeholders, grants, exercises, terminations, cancellations, valuations, documents, settings, reports and due items, and what only an Admin may do (below). On Insulin Apps, also Cap Table's people and integrations; organization Owners and Admins also manage its OAuth clients for API access. |
| **Editor** | The whole company workspace | The same changes as an Admin inside Cap Table, except what only an Admin may do. Not Cap Table's people or integrations, which belong to the platform. |
| **Viewer** | The holder view | See only their own holdings: the stakeholder records that carry the e-mail address of their account. |

> [!WARNING]
> An Editor changes the cap table just as an Admin does. Give the role only to people you would trust with the whole cap
> table. For read-only access to the whole cap table, use a custom role with **View the cap table** instead.

Some rules apply to everyone who records changes:

- **Making changes needs an e-mail address** on the person's profile, so that every change in the history names who made
  it.
- **Nobody records changes to their own holdings.** Cap Table refuses a change to a stakeholder, or to their holdings,
  when the record carries the e-mail address of the person making it. That includes editing the record (its portal
  access too), adding a stakeholder or an e-mail address with their own address, and uploading, linking or editing a
  document about that stakeholder. Someone else who manages the cap table has to record it, and the refusal is kept in
  the history.
- **People who manage the cap table see their own holdings in the cap table itself.** The holder view is for Viewers.

## Custom roles

An organization's owner can make custom roles for Cap Table on `https://insulinapps.com/settings/roles`, from the three
permissions Cap Table declares:

| Permission | Key | Least built-in role that has it | What it allows |
|---|---|---|---|
| **Record changes** | `captable.manage` | Editor | Record and reverse equity changes, run imports and manage documents. Includes viewing the whole cap table. |
| **View the cap table** | `captable.view` | Editor | See the whole cap table, stakeholders, reports and documents, read only. Personal details are shown; bank account numbers and the EIN are partly hidden. |
| **See own holdings** | `portfolio.view` | Viewer | See their own holdings in the holder view, matched by their e-mail address. |

Admins and Editors have all three permissions; Viewers have **See own holdings**. How custom roles behave:

- **Record changes** gives the full company workspace, read and write.
- **View the cap table** without **Record changes** opens the company workspace and changes nothing. Payment
  instructions are shown masked.
- **See own holdings** alone gives the holder view.
- **Admins and Editors who hold equity** also see their own holdings, under **My portfolio**, by the same rules as other
  holders, as long as their role keeps **See own holdings**. They still can't record changes to them.
- **Permissions only narrow.** A custom role can never give more than the built-in role it is based on.
- Cap Table shows "Custom role" under the person's name for anyone whose role was narrowed this way.

## What only an Admin may do

Some changes are for Cap Table Admins only: organization Owners and Admins, and people given Cap Table's Admin role. A
custom role never counts, whatever its permissions. Editors don't see these actions, and Cap Table refuses them to
anyone else:

- reversing a transaction, undoing a merge, and merging stakeholders;
- extending an exercise deadline, and setting a plan's terms;
- reversing a scheduled termination;
- pricing a grant on counsel's memo when no 409A valuation covers its date, recording a repurchase after its deadline,
  and recording an exercise after the option's exercise deadline (a late exercise);
- linking an admin's address to a stakeholder, and removing that link;
- adding a company signatory, and changing one (its e-mail decides who receives the company's signing link);
- waiving a recovery address's 24-hour wait, and setting the company's e-mail domains;
- keeping a holder's view open or closing it (**Portal access**), and turning the holder window on or off;
- proposing, confirming, rejecting and withdrawing a change to the payment instructions (only app admins see the
  account numbers and IBANs unmasked);
- connecting the company to Esign for e-signature, and testing that connection (only app admins see it);
- everything on **Compliance & Tax › Tax forms** (only app admins see it): stakeholders' tax ids, entered or imported,
  the tax settings and the consent disclosure, and preparing, issuing, correcting, exporting and filing Form 3921;
- confirming an expiry run, and turning on automatic expiry (anyone who records changes can switch it back to
  report-only);
- **Company › System**: freezing the company's records for an incident and lifting the freeze, turning the holder view
  off and on, the holder-mail hold, releasing, discarding and resending mail, the approved staff list, the daily ledger checks, verifying the ledger now,
  and the scheduled jobs;
- the company archive: exporting it, ending another admin's export, restoring a company from one on the first-run page,
  and releasing or abandoning a restored company. All of it happens in a browser only.

Every other change, the first-run setup and the import included, needs **Record changes**.

## Approved staff

Everyone with an organization role, a Viewer included, sees the organization's people page, which lists the company's
holders. Roles are set on Insulin Apps, so Cap Table can't stop someone being given more than they should have, but it
can notice.

- **The list.** On **Company › System**, an Admin lists who may hold staff access, by the address they sign in with,
  with the most each may hold: a Cap Table role, and an organization role or none. Saving it is done in the browser,
  and works while the records are frozen. **Approve…** beside someone seen adds them as they are. Addresses are
  matched exactly as Insulin Apps sends them, internationalized ones included: `ida@bücher.test` and its punycode
  spelling `ida@xn--bcher-kva.test` are two different addresses. A typed address holding an invisible character, such
  as a zero-width space a paste brought along, is refused unless it is on the list already or someone seen has it, so
  someone whose address really holds one is added with **Approve…** once Cap Table has seen them. The zero-width
  joiners some internationalized domains need are taken as typed.
- **The check is off until you first save the list.** Then anyone seen with Admin or Editor access in Cap Table, or
  with any organization role, who isn't on the list, or holds more than their entry allows, is listed under Needs
  attention, and each Admin Cap Table has seen gets one e-mail about them. Saving the list itself sends nothing.
- **Who is seen.** Cap Table sees people when they use it, and learns of role changes, arrivals and departures from
  the platform within minutes. Someone it has only heard about is checked from their first visit, which carries their
  address. Once someone has visited, their entry stays with them, even if the address later passes to someone else.
- **What to do about someone flagged.** If the access wasn't meant, ask an organization Owner or Admin to change the
  role on Insulin Apps. If it was, approve them on the list.

## The holder view

Employees, former employees, advisors and investors open Cap Table like everyone else, with their Insulin Apps account.
With the Viewer role (or a custom role with **See own holdings**), they see:

- **Portfolio:** a summary of their shares, options, warrants and SAFEs, vesting status and upcoming vesting dates, a
  short explanation of vesting and exercising, a table of their grants and shares with what each can exercise now and a
  **How to exercise** link, and the company resources. Each SAFE shows its status and, once converted, the shares it
  became. A grant not yet signed says whose signature is missing (theirs, the company's, or both).
- **Signing:** an agreement the company sent them for signature, under **Signing**, signed inside Cap Table when their
  turn comes. Esign's signing page opens for the address they sign in with, which must be the one the company sent it
  to. This works even when their access to their holdings is closed. A company signatory signs there too.
- **A grant's page:** granted, vested, unvested, exercised and exercisable now, the exercise price, ISO or NSO, the
  expiration date, the board approval date and acceleration terms, a one-line vesting summary and a vesting timeline,
  the ISO/NSO split, the exercise windows after leaving, the exercise history and the grant's documents.
- **A share lot's page:** the price paid, the holding start date, how the shares are held, the stock certificate to
  download as a PDF (while the shares are theirs; a void one is named but not offered), legends, the 83(b) election ("Not recorded" for shares that vest over time without one on record) and any repurchase
  right, with its deadline.
- **How to exercise:** the company's instructions, the notice of exercise form, who to send it to, a calculator of the
  exact cost for a number of options (or the most they can exercise), and how to pay once the equity team has confirmed
  the amount due.
- **Documents:** their own documents, newest first and searchable, each with the grants or shares it belongs to, and the
  company resources.
- **Tax forms:** their Forms 3921, to download; their tax id, which they can enter or replace (shown afterwards by its
  last four digits only); and, when the company offers it, their consent to getting tax forms electronically, which
  they can withdraw at any time. The admin's preview doesn't show this page's contents.
- **Docs:** what they see and how to read it, how exercising works, and the basics of equity.

![The holder view of a fictional employee: their options, vesting progress and upcoming vesting dates](/docs/assets/screenshots/captable-holder-view.png "What a Viewer sees: their own holdings, and nothing else")

They never see the cap table, other holders or ownership percentages. If they have left the company, a banner says how
many vested options they can still exercise and until when.

### How holders are matched

- A Viewer sees a stakeholder record when one of its live addresses is the e-mail address of their account and that
  address is for signing in. Capital letters don't matter.
- **What each address is for** is chosen when it's added: **Signs in, gets notices**, **Signs in only**, or **Notices
  only**. The person's own address does both unless you choose otherwise; an institution's contact or a representative
  gets notices only, unless you let them sign in too. An address that only gets notices never opens the holder view.
- **Company e-mail domains.** When an Admin lists the company's own domains (**Company › Profile & Settings**), an
  address at one of them signs in only as an individual's own address, never as an institution's contact or a
  representative, and outside counsel never sign in with one. Each individual then has at most one company and one
  personal address: change one instead of adding a second. Without domains, none of this applies.
- **A recovery address**, added for a holder who lost access to their mailbox, signs in 24 hours after it's added, so
  the holder has a day to notice a change they didn't ask for. You note how you confirmed it's them. An Admin can
  waive the wait, with a note of why.
- One person can match several records, for example someone who holds equity personally and through a trust. They see
  all of them and can switch between them.
- **On their first visit**, a holder is shown the company's privacy notice, if one is set on **Stakeholder Portal**, and
  Cap Table records the visit and the notice shown. Set the notice before you invite holders: a holder who first visits
  before it's set isn't shown it later, though it's always linked at the bottom of every page.
- Someone who matches no record sees **No access**, with a note to ask the company to add their e-mail address to
  their stakeholder record.

### When a holder sees their holdings

A matched holder sees their holdings unless one of these rules closes their view. Their stakeholder page says which
applies, under **Portal access**.

- **The holder window**, an Admin's choice on **Company › Profile & Settings**, is off unless turned on: holders keep
  access. With it on, a holder sees their holdings while they hold a security (an open exercise or repurchase window
  counts), and until April 30 of the year after their last one ended, so they can still fetch their tax documents.
  Someone who has never held a security sees nothing until they do. Needs attention lists **Holder access closing**
  for former holders whose window closes within 30 days.
- **Outside counsel** see their holdings only while they hold vested shares or vested options, whatever the window,
  and never sign in with a company address. Anyone who records changes marks a stakeholder as outside counsel on their
  page, in the browser, but never on their own record.
- **Portal access.** An Admin can keep a holder's view open after their window ends, or close it whatever the rules
  allow, on the holder's page. Outside counsel can't be kept open.
- **The holder view switch** on **Company › System** turns every holder's view off at once, for example while the
  records are checked before the company announces its move. Holders are then told the holder view is off; admins still
  use **Preview as stakeholder**.

### Give a holder access

1. On the holder's stakeholder page, choose **Add e-mail** and add, as their own address that signs in, the e-mail
   address of their Insulin Apps account. If they have a new address, choose **Change** on the old one instead.
2. Choose **Preview as stakeholder** on their page to check what they will see.
3. On **Stakeholders**, choose **Invite to Cap Table** (or **Invite to Cap Table** in the Actions of their page), pick
   the holders, and record the invitation. Cap Table lists their addresses that sign in, with a button to copy them.
4. On Insulin Apps' **People** page (the link is in the list), invite those addresses with the Viewer role: as
   organization Viewers, or with access to Cap Table alone as Viewers. Insulin Apps sends the invitation e-mail. See
   [Getting started](/docs/platform/getting-started).

Insulin Apps sends up to 30 invitation e-mails a day for an organization, so pick at most 30 holders at a time. Nobody
invites their own record: another admin does.

The **Access** column on **Stakeholders** says, from Cap Table's own records, whether each holder uses it:

- **Signed in:** they have visited their holdings, or work in Cap Table, at an address that signs in;
- **Invited**, with the date of the latest invitation;
- **Not invited**;
- **No sign-in address:** add one first;
- **Closed:** the company's rules keep their view closed (an Admin closed it, their holder window ended, or outside
  counsel with nothing vested). They aren't offered for an invitation.

When the person who signed in for a holder leaves the organization or loses access to Cap Table, and no one else signs
in for them, the cell also says **Sign-in left** with the date, and *Needs attention* counts them until someone signs in
at another of their addresses.

Cap Table tells the holder when a sign-in e-mail is added, changed or removed, at the old addresses and the new one.

## AI agents and API clients

On Insulin Apps, anyone who can use Cap Table can connect an AI agent, such as Claude Code or Codex, to
`https://captable.insulinapps.com/mcp`, with the setup on Cap Table's **Connect AI** page. The organization's owners and
admins can create OAuth clients for other systems on Cap Table's **API access** tab.

- **An AI agent acts with the role and permissions of the person who connected it**, re-checked on every request. If
  the person is demoted or removed, their agent loses that access at once.
- **An OAuth client has the role an owner or admin gave it** (Admin, Editor, Viewer or a custom role). An OAuth client
  with only **See own holdings** sees nothing, because no stakeholder carries its address; give it **View the cap
  table** for read-only access, or **Record changes** to make changes.
- **The same rules apply as in the browser.** Neither can do anything its role can't, and an agent can't record
  changes to its person's own holdings any more than the person can.
- **Some things stay in the browser,** even for an Admin's agent: they change who can sign in, or what a person
  attests. An agent or OAuth client can't link an admin's address to a stakeholder, add, change or remove a
  stakeholder's e-mail address (or give a new stakeholder one), waive a recovery address's wait, change the company's
  e-mail domains, mark an agreement executed, propose or decide a change to the payment instructions, add or change a
  company signatory, or
  connect the company to Esign or test that connection, make or change a signing template, or review a packet's boxes
  (boxes are placed in Esign's editor, a page a person uses), or open the signing page to sign. It can list the
  signing templates, prepare a grant's documents for signature and send them, check or void what it sent, and list
  what waits for its person's signature. A grant an agent or OAuth client sent is never marked executed by Cap Table
  when it is signed: a person marks it executed. Nor can it set portal access or outside
  counsel, add a leaver's future sign-in address, attest a disability, or make an ISO's attestations or record a grant
  as already executed. No agent or OAuth client sends or receives a whole tax id, or issues or files a tax form:
  entering or importing tax ids, the tax settings, a holder's consent, and preparing, issuing, correcting, filing and
  marking Form 3921 stay in the browser too, while an Admin's agent can read the Tax forms page's figures. Cap Table
  answers with the reason, and doesn't list these in what the connection can call.
- **An agent sends and fetches files through one-time links.** Its tools carry no files, so it asks Cap Table for a
  link to one download (a document, a report or a snapshot) or one upload, and its own HTTP tool uses it. Cap Table
  checks the link as the route it stands for, when it is issued and again when it is used: once, within 15 minutes,
  while the person is still a member, and never with more than their access had when they asked. The audit log records
  each link issued, used or refused.
- **Their changes are in the history** under the person's or the OAuth client's name, like any other change.

See [AI agents](/docs/platform/ai-agents), [API access with OAuth clients](/docs/platform/api-and-service-accounts) and
[Cap Table's API](/docs/captable/api).

## Before the company is set up

- The first person who can record changes sees **Set up your company**. See [Setting up](/docs/captable/setting-up).
- Everyone else sees **Cap Table isn't set up yet**, with a link to the Docs.
- **Docs** is open to every role at all times, before setup too. It covers getting started, importing, everyday tasks,
  what holders see, equity basics and a glossary.

![Cap Table's built-in Docs, with the list of topics and the Getting started topic open](/docs/assets/screenshots/captable-docs.png "The built-in Docs, open to every role")
