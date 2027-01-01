---
title: Cap Table API
description: Cap Table's HTTP API for AI agents and OAuth clients, every endpoint with the access it needs, and how changes are made safely.
order: 5
---

This page describes Cap Table's API: how to reach it, every endpoint grouped by area with the access it needs, how
changes are reviewed and retried safely, and what errors look like. It is for developers connecting another system with
an OAuth client, and for AI agents connected over MCP. The authoritative list for any caller is `GET /api/catalog`,
which returns only what that caller may use right now.

## Base URL and authentication

The base URL is `https://captable.insulinapps.com`, and every endpoint is under `/api/`. There are two ways in besides
the browser:

- **AI agents over MCP.** Connect an MCP client to `https://captable.insulinapps.com/mcp`. Cap Table's **Connect AI**
  page (`https://insulinapps.com/apps/captable/settings/connect-ai`, or **Settings › Connect AI** in Cap Table) has the
  command for Claude Code, Codex, Gemini CLI and opencode, and the steps for Claude.ai and ChatGPT. The agent signs in as
  you and acts with your role. Its `endpoints` tool shows this app's catalog, `read` sends a GET, and `change` sends a
  POST, PUT, PATCH or DELETE with a JSON body. See [AI agents](/docs/platform/ai-agents).
- **OAuth clients.** An owner or admin of the organization creates an OAuth client, with a role, on Cap Table's **API
  access** page (`https://insulinapps.com/apps/captable/settings/api`, or **Settings › API access** in Cap Table), which
  also shows the token URL and a curl example. Your program gets a token with the client-credentials grant and sends it
  as a Bearer token. **Rotate secret** keeps the previous secret working for 24 hours, so the program can switch over. See
  [API access with OAuth clients](/docs/platform/api-and-service-accounts).

```bash
# Get an access token (it lasts an hour), then ask what this OAuth client may call.
TOKEN=$(curl -s https://insulinapps.com/oauth/token \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d grant_type=client_credentials \
  -d resource=https://captable.insulinapps.com | jq -r .access_token)

curl -s https://captable.insulinapps.com/api/catalog -H "Authorization: Bearer $TOKEN"
```

A person's MCP token works only on `/mcp`, and an OAuth client's token only on `/api/*`. Either way, Cap Table sees
the same identity and role checks as in the browser, and every change appears in the history under the person's or the
OAuth client's name.

## Finding your way

1. **Call `GET /api/me`.** It says who you are, your role and effective permissions, how you arrived (`browser`, `mcp`
   or `api`), your access level (`admin_rw`, `admin_ro`, `holder` or `none`), the company (or `null` before setup) and
   the stakeholders you hold equity as.
2. **Take the company id.** Most paths contain `{orgId}`: the Cap Table company's id, a UUID, from `company.id` in
   `GET /api/me` or from `GET /api/orgs`. It is not your Insulin Apps organization's id.
3. **Call `GET /api/catalog`** for the endpoints your access allows, with their query and body JSON Schemas.

Every id in a path is a UUID; anything else is a 404. Amounts and quantities travel as decimal strings (such as
`"48000"` or `"0.25"`), never as floating-point numbers, and dates as `YYYY-MM-DD` in the company's time zone.

## The catalog

`GET /api/catalog` returns `{ "endpoints": [...] }`. Each entry has the `method`, the `path` with `{param}`
placeholders, a `summary`, the `query` and `body` as JSON Schema (or `null`), and `idempotencyKey`: whether a change
needs an `Idempotency-Key` header. What it lists depends on your access:

| Your access | What the catalog lists |
|---|---|
| Record changes, before a company exists | `GET /api/me`, `GET /api/catalog`, `POST /api/orgs` (first-run setup) and the import endpoints |
| Record changes (`admin_rw`) | Everything for the company, except the first-run setup |
| View the cap table only (`admin_ro`) | The company's read endpoints, and the vesting preview |
| See own holdings, with a match (`holder`) | `GET /api/me`, `GET /api/catalog` and the holder endpoints |
| None of these | `GET /api/me` and `GET /api/catalog` |

An abridged example, for someone who records changes:

```json
{
  "endpoints": [
    {
      "method": "GET",
      "path": "/api/me",
      "summary": "Console identity, company access and holder matches",
      "query": null,
      "body": null,
      "idempotencyKey": false
    },
    {
      "method": "GET",
      "path": "/api/orgs/{orgId}/cap-table",
      "summary": "The cap table as of a date and as known at a seq, by tab",
      "query": {
        "type": "object",
        "properties": {
          "asOf": { "type": "string" },
          "asKnownAt": { "type": "integer", "minimum": 0 },
          "tab": { "type": "string", "enum": ["ownership", "shares", "options", "safes", "warrants"], "default": "ownership" }
        }
      },
      "body": null,
      "idempotencyKey": false
    },
    {
      "method": "POST",
      "path": "/api/orgs/{orgId}/stakeholders",
      "summary": "Create a stakeholder with e-mail addresses",
      "query": null,
      "body": { "type": "object", "properties": { "kind": { "type": "string", "enum": ["individual", "institution"] } } },
      "idempotencyKey": true
    }
  ]
}
```

The real schemas are complete; the ones above are shortened.

## Endpoints

The **Access** column uses these names:

- **Anyone**: any signed-in caller of the app.
- **Read**: **View the cap table** or **Record changes** (Admins and Editors have both).
- **Record changes**: the **Record changes** permission (`captable.manage`).
- **Admin**: Cap Table's Admin role: organization Owners and Admins, and people given Cap Table's Admin role (see
  [Roles and access](/docs/captable/roles-and-access)). Editors and custom roles get 403.
- **Holder**: **See own holdings**, for a caller whose e-mail address matches a stakeholder. A caller without a match
  gets 404 on every holder endpoint.

### Identity and setup

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/me` | Identity, role, permissions, company access and holder matches | Anyone |
| GET | `/api/catalog` | The endpoints the caller may use, with their schemas | Anyone |
| GET | `/api/signing` | Agreements waiting for the caller's signature, by the address they sign in with | Anyone |
| POST | `/api/signing/{id}/view` | Open Esign's signing page for the caller's turn, to frame in Cap Table; in a browser only | Anyone |
| GET | `/api/orgs` | The organization's active company, when one exists | Read |
| POST | `/api/orgs` | First-run company setup with an empty ledger | Record changes, before a company exists |
| GET | `/api/import/template` | Download the blank Cap Table spreadsheet template | Record changes |
| POST | `/api/import/preview` | Check Pulley reports or a filled spreadsheet (multipart form); no idempotency key | Record changes |
| POST | `/api/import/runs/{runId}/commit` | Import the files that produced a reviewed preview (multipart form) | Record changes |
| GET | `/api/import/runs/{runId}` | An import run's status and counts | Record changes |

### Company

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}` | Profile, settings and ledger head | Read |
| PATCH | `/api/orgs/{orgId}` | Change the profile and company settings | Record changes |
| GET | `/api/orgs/{orgId}/signatories` | The company's signatories, with the address each one's signing links go to | Read |
| POST | `/api/orgs/{orgId}/signatories` | Add an officer who signs for the company; in a browser only | Admin |
| PATCH | `/api/orgs/{orgId}/signatories/{id}` | Change a signatory: name, title, e-mail, or whether they're active; in a browser only | Admin |
| GET | `/api/orgs/{orgId}/admin-links` | Links between admins and stakeholders, which block self-dealing | Read |
| POST | `/api/orgs/{orgId}/admin-links` | Link an admin's address to a stakeholder: the address exactly as Insulin Apps sends it, an internationalized one included | Admin |
| POST | `/api/orgs/{orgId}/admin-links/{id}/remove` | Remove an admin link | Admin |
| GET | `/api/orgs/{orgId}/payment-instructions` | The active payment instructions, a change waiting for confirmation, and earlier versions; account numbers and IBANs masked except for app admins | Read |
| POST | `/api/orgs/{orgId}/payment-instructions` | Propose new payment instructions (`details`); one change waits at a time; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/payment-instructions/{id}/confirm` | Confirm a proposal (`version`, `confirmation`: `CONFIRM`), the proposer included; every app admin is e-mailed; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/payment-instructions/{id}/reject` | Reject another app admin's proposal (`version`, `note`); in a browser only | Admin |
| POST | `/api/orgs/{orgId}/payment-instructions/{id}/withdraw` | Withdraw your own proposal (`version`); in a browser only | Admin |
| GET | `/api/orgs/{orgId}/esign/connection` | The company's connection to Esign: its OAuth client (never the secret), whether sending is on, and its last test | Admin |
| PUT | `/api/orgs/{orgId}/esign/connection` | Save the Esign OAuth client (`version`, `clientId`, `clientSecret` the first time, `enabled`, `confirmation` `CONFIRM`), tested with Esign first; every app admin is told; works while frozen; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/esign/connection/test` | Ask Esign who the saved client is; a test that passes restarts a stopped connection; works while frozen; in a browser only | Admin |
| GET | `/api/orgs/{orgId}/esign/templates` | The signing templates: each one's pages, boxes by signer and pre-filled boxes (`includeArchived=true` for archived ones too), and whether e-signature is ready to place boxes | Read |
| POST | `/api/orgs/{orgId}/esign/editor-sessions` | Open Esign's box editor on a PDF of the company's documents (`documentId`; with `securityId`, for one send of that grant, and `sessionId` to move boxes placed before), on a template (`templateId`; with `securityId`, a copy for one send of that grant, on the document it was made on, answered as `document`) or on a packet not yet sent (`packetId`), for 2 hours; in a browser only | Record changes |
| POST | `/api/orgs/{orgId}/esign/templates` | Keep the boxes saved in the editor as a new template (`sessionId`, `name`; a name another template in use has, upper or lower case A to Z alike, answers 422 `ESIGN_TEMPLATE_NAME_TAKEN`, and `replace` with that template's `id` and `version` archives it in the same step; `onlyTemplate` archives the document if you uploaded it and it isn't used elsewhere, never one about your own holdings); in a browser only | Record changes |
| PATCH | `/api/orgs/{orgId}/esign/templates/{id}` | Rename a template, keep boxes moved in the editor (`sessionId`), or archive or restore it (`version`); a name taken is refused the same way, and `name` with `archived: false` restores it under another; in a browser only | Record changes |
| POST | `/api/orgs/{orgId}/esign/packets` | Prepare a grant's documents for signature (`securityId`; `documents`, up to 10 PDFs attached to the grant or its plan, or, with `sessionId`, one a template was made on, in order, each with a `templateId`, or `null` and optionally the `sessionId` of the editor its boxes were placed in, for this send only): merged, with each document's boxes on its pages and the grant's pre-filled values checked, uploaded to Esign; it can be sent for a day. `parties` answers who signs: of those the grant waits for, whoever has a box to fill in, of any type; when nobody has, everyone, on a page added at the end (`signaturePage`). Each of its `documents` answers `boxed`, whether a signer has a box on it, and `summary`, how many of each kind each signer has there. `waiting` answers whom the grant waits for: one not in `parties` isn't asked. A change to the company's records meanwhile answers 409 `state_changed`: prepare it again | Record changes |
| POST | `/api/orgs/{orgId}/esign/packets/{id}/boxes` | Keep the boxes reviewed in the editor opened on a packet not yet sent (`version`, `sessionId`); in a browser only | Record changes |
| GET | `/api/orgs/{orgId}/esign/signers?securityId=` | Who may sign a grant's agreement: the holder's addresses and the company's signatories, whether Cap Table has seen a member at each, and the default and latest sign-by dates | Record changes |
| GET | `/api/orgs/{orgId}/esign/envelopes` | Agreements sent for signature, newest first (`securityId` for one grant's): each signer's progress, the signed copy, and whether the grant was marked executed | Read |
| POST | `/api/orgs/{orgId}/esign/envelopes` | Send a prepared packet for signature (`packetId`, `holderEmail`, `companySignatoryId`, `expiresOn`): everyone in the packet's `parties` signs, holder first, inside Cap Table. Once they all have, the grant is marked executed, also when only one party was asked (`execution.signed`). A grant sent by an AI agent or OAuth client is never marked executed by Cap Table | Record changes |
| POST | `/api/orgs/{orgId}/esign/envelopes/{id}/refresh` | Check now: read the envelope from Esign, keep a signed copy, and mark a signed packet's grant executed | Record changes |
| POST | `/api/orgs/{orgId}/esign/envelopes/{id}/void` | Withdraw an agreement out for signature (`version`, `reason`) | Record changes |

### Stakeholders

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/stakeholders` | Every stakeholder, with totals, portal state and e-mail addresses | Read |
| POST | `/api/orgs/{orgId}/stakeholders` | Create a stakeholder with e-mail addresses | Record changes |
| POST | `/api/orgs/{orgId}/stakeholders/invitations` | Record that holders are being invited, and list the addresses to invite on Insulin Apps; in a browser only | Record changes |
| GET | `/api/orgs/{orgId}/stakeholders/{id}` | Profile, e-mail addresses, holdings summary, termination, leave and exercises | Read |
| PATCH | `/api/orgs/{orgId}/stakeholders/{id}` | Edit profile fields; mark outside counsel; change portal access (Admin only); both in a browser only | Record changes |
| POST | `/api/orgs/{orgId}/stakeholders/{id}/emails` | Add an e-mail address | Record changes |
| POST | `/api/orgs/{orgId}/stakeholders/{id}/emails/{emailId}/change` | Replace an individual's own address with another | Record changes |
| POST | `/api/orgs/{orgId}/stakeholders/{id}/emails/{emailId}/waive-delay` | Let a recovery address sign in before its 24-hour wait ends | Admin |
| POST | `/api/orgs/{orgId}/stakeholders/{id}/emails/{emailId}/remove` | Remove an e-mail address | Record changes |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/holdings` | The stakeholder's securities, with numbers | Read |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/iso-split` | ISO/NSO lots by year (the $100,000 test) | Read |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/preview` | Preview as stakeholder: their portfolio | Read |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/preview/securities/{securityId}` | Preview as stakeholder: one holding | Read |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/preview/documents` | Preview as stakeholder: their documents | Read |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/preview/how-to-exercise` | Preview as stakeholder: How to exercise | Read |

### Share classes, plans and vesting

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/stock-classes` | Classes with authorized, issued and outstanding, reserved and available | Read |
| GET | `/api/orgs/{orgId}/stock-classes/{id}` | A class with the history of its terms and authorized shares | Read |
| GET | `/api/orgs/{orgId}/stock-plans` | Plans with size, available and outstanding | Read |
| GET | `/api/orgs/{orgId}/stock-plans/{id}` | Capacity, return-to-pool rules, exit-window defaults, amendments | Read |
| GET | `/api/orgs/{orgId}/vesting-terms` | Vesting definitions, with the grants using each | Read |
| POST | `/api/orgs/{orgId}/vesting-terms/preview` | Expand a definition for a quantity and start date; writes nothing, no idempotency key | Read |
| GET | `/api/orgs/{orgId}/vesting-terms/{id}` | One vesting definition | Read |
| POST | `/api/orgs/{orgId}/vesting-terms/{id}/confirm` | Record once that an imported template matches the plan's schedule | Record changes |

### Valuations

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/valuations` | Valuations, newest first, with status and prices | Read |
| POST | `/api/orgs/{orgId}/valuations` | Record a 409A valuation with its report | Record changes |
| GET | `/api/orgs/{orgId}/valuations/fmv` | The fair market value in effect on a date, with its status | Read |
| POST | `/api/orgs/{orgId}/valuations/material-events` | Flag a material event (the valuation then needs review) | Record changes |
| GET | `/api/orgs/{orgId}/valuations/{id}` | Events, prices, documents and the grants priced with it | Read |
| POST | `/api/orgs/{orgId}/valuations/{id}/review-cleared` | Clear a review with written confirmation | Record changes |
| POST | `/api/orgs/{orgId}/valuations/{id}/events/{eventId}/reverse` | Reverse a material-event flag raised in error | Record changes |
| POST | `/api/orgs/{orgId}/valuations/{id}/void` | Void a valuation recorded in error | Record changes |

### Ledger commands

Every change to holdings is a command: `POST /api/orgs/{orgId}/commands/<name>`. All need **Record changes**, and none
may touch the caller's own holdings (403 `self_dealing`). `cancel-scheduled-termination`, `extend-exercise-deadline`,
`set-plan-terms`, `merge-stakeholders` and `reverse-command` need **Admin**, as do a late repurchase, a late exercise
and the 409A counsel-memo override.

| Command | What it records |
|---|---|
| `grant-equity-compensation` | An approved option grant: executed (`executedAgreement`, signed by both parties) or recorded at board approval awaiting signatures (`awaitingSignatures`: whose signature is missing) |
| `exercise-option` | An exercise the holder reported (vested options only); the holder is e-mailed that it was recorded. After the option's exercise deadline it is a late exercise, which needs `lateExercise` (the reason) |
| `terminate-stakeholder` | A termination: unvested awards cancelled at the vesting stop, accelerations and extensions, and the last repurchase date of a restricted lot that has none on record (its agreement's `documentId`, or `null`); the exit summary to the holder unless `exitSummary` is false |
| `schedule-termination` | A future termination, applied when due items are processed on the date (the exit summary goes then, as `exitSummary` says) |
| `cancel-scheduled-termination` | Cancels a scheduled termination |
| `cancel-security` | Cancels an option or warrant (holder waiver, not executed, mutual agreement, forfeiture) |
| `record-repurchase` | A completed repurchase, paid outside the app, of every unvested share of a terminated holder's restricted lot, with the notice to the holder; the vested rest becomes a new lot. After the repurchase deadline, or with none recorded, it needs counsel's authority |
| `mark-executed` | Marks a grant executed with the agreement signed by both parties, or records one party's signature on a grant awaiting both (`signed`: `both`, `holder` or `company`) |
| `record-leave-of-absence` | A leave of absence (it can move the ISO deadline) |
| `extend-exercise-deadline` | Extends an exercise deadline, with a counsel-approved document |
| `set-plan-terms` | A plan's return-to-pool rules, exit-window defaults and status (no screen in the app) |
| `merge-stakeholders` | Merges a duplicate stakeholder into the surviving record |
| `reverse-command` | Reverses every transaction of one earlier command (an expiry included); a correction notice goes where its holder mail went, unless `notifyHolder` is false |

A command's result lists the mail it writes (`notifications`): each message type, how many addresses, and whether the
holder-mail hold keeps it back.

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/commands/{id}` | A command, its transactions, dependencies, dependents and reversal | Read |
| GET | `/api/orgs/{orgId}/commands/{id}/reversal-preview` | What reversing a command would do, what depends on it, and where a correction notice would go (`holderNotice`) | Read |
| POST | `/api/orgs/{orgId}/process-due` | Process due scheduled terminations and expiries; safe to repeat, no idempotency key | Record changes |
| GET | `/api/orgs/{orgId}/expiry-runs` | Expiry runs waiting for confirmation | Read |
| GET | `/api/orgs/{orgId}/expiry-runs/{runId}` | One expiry run and the securities it proposes to expire | Read |
| POST | `/api/orgs/{orgId}/expiry-runs/{runId}/confirm` | Confirm an expiry run, and optionally switch expiry to automatic | Admin |

### Cap table and holdings

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/dashboard` | Company metrics, needs attention, in progress and recent activity | Read |
| GET | `/api/orgs/{orgId}/cap-table` | The cap table as of a date (`asOf`), as known at a ledger position (`asKnownAt`), by `tab` | Read |
| GET | `/api/orgs/{orgId}/securities-status` | Execution pending, scheduled terminations, former holders' securities, expiring | Read |
| GET | `/api/orgs/{orgId}/securities` | Every security with its numbers | Read |
| GET | `/api/orgs/{orgId}/securities/{id}` | Terms, numbers, execution status, deadlines, lineage, certificate, documents | Read |
| GET | `/api/orgs/{orgId}/securities/{id}/certificate` | The share lot's stock certificate as a PDF, generated the first time it is asked for (not while frozen); a void one stays downloadable. A Read person's download counts as an export | Read |
| GET | `/api/orgs/{orgId}/securities/{id}/vesting` | Vesting events with running totals, accelerations and the stop | Read |
| GET | `/api/orgs/{orgId}/securities/{id}/timeline` | Transactions on the lot and its lineage, oldest first | Read |
| GET | `/api/orgs/{orgId}/securities/{id}/termination-preview` | Vested, exercisable and deadlines on a termination date | Read |
| GET | `/api/orgs/{orgId}/transactions` | The ledger, newest first (paged) | Read |
| GET | `/api/orgs/{orgId}/transactions/{id}` | One transaction: payload, hashes, previous hash, command, reversal | Read |
| GET | `/api/orgs/{orgId}/exercises` | Every exercise, imported and recorded | Read |
| GET | `/api/orgs/{orgId}/exercise-requests` | Imported exercise requests, read only | Read |
| GET | `/api/orgs/{orgId}/exercise-requests/{id}` | One imported exercise request | Read |
| GET | `/api/orgs/{orgId}/signature-requests` | Pulley's signature state at the import | Read |
| GET | `/api/orgs/{orgId}/certificates` | Stock certificates, generated and imported, each with its status as of today (`VOID` once the shares are no longer outstanding) and `generated` | Read |
| GET | `/api/orgs/{orgId}/legends` | Legends, view only | Read |
| GET | `/api/orgs/{orgId}/certificate-terms` | Certificate terms, view only | Read |
| GET | `/api/orgs/{orgId}/elections-83b` | Imported 83(b) records, view only | Read |
| GET | `/api/orgs/{orgId}/audit` | The audit log, newest first (paged) | Read |
| POST | `/api/admin/orgs/{orgId}/verify-ledger` | Verify the company's ledger now: the chain, the checkpoints and a sample of documents; works while frozen | Record changes |
| GET | `/api/orgs/{orgId}/system` | The scheduled work, the freeze, the outbox, the last checkpoint and the last verification | Admin |
| POST | `/api/orgs/{orgId}/kill-switches` | Freeze the company's records for an incident (`incidentReadOnly`) or lift the freeze; turn the holder-mail hold on or off (`holderMailHold`); turn the holder view off or on (`holderViewOff`) | Admin |
| GET | `/api/orgs/{orgId}/approved-staff` | The approved staff list, and the people seen with staff access with how each compares with it | Admin |
| POST | `/api/orgs/{orgId}/approved-staff` | Replace the approved staff list (`version`, `entries` of `email`, `appRole`, `orgRole`); the first save turns the check on; works while frozen; in a browser only | Admin |

### Company archive

An app admin's, in a browser only: the page builds and reads the archive's zip itself, and the server never sees it
whole. These routes take no idempotency key; each one repeats safely by its own state. See
[The company archive](/docs/captable/everyday-tasks#the-company-archive).

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/archive` | A live export and who holds it, the last finished export, and the import the company came from | Admin |
| POST | `/api/orgs/{orgId}/archive/export` | Start an export: take its lease, which freezes the company for 10 minutes at a time, and get the ledger head it reads at; one lease per company | Admin |
| POST | `/api/orgs/{orgId}/archive/export/renew` | Renew the lease (`leaseId`, `token`) for another 10 minutes; the page does it each minute | Admin |
| POST | `/api/orgs/{orgId}/archive/export/end` | End a lease now (`leaseId`), which lifts its freeze: any app admin, for a lease a closed page left | Admin |
| POST | `/api/orgs/{orgId}/archive/export/rows` | A page of up to 5,000 rows of one table (`table`, `after`: the last row's key), in its key's order | Admin |
| POST | `/api/orgs/{orgId}/archive/export/documents/{id}` | A document's bytes, not counted against download limits | Admin |
| POST | `/api/orgs/{orgId}/archive/export/finish` | Check that nothing changed since the export started, audit it with its manifest's SHA-256 (`manifestSha256`), and end the lease | Admin |
| POST | `/api/archive-imports/preflight` | How many of an archive's ids (`table`, `ids`, up to 500) exist anywhere in the database: only a count | Admin |
| POST | `/api/archive-imports` | Start a restore: a new company, importing, with the counts and digests Finish will compare; one open restore per organization, and never over a company with records | Admin |
| GET | `/api/archive-imports/open` | The organization's restore still writing or finishing, to continue from the same archive | Admin |
| POST | `/api/archive-imports/{importId}/steps` | Write the plan's next step (`n`, `ops`) in one batch; sending the last written step again changes nothing | Admin |
| PUT | `/api/archive-imports/{importId}/documents/{id}` | A document's bytes (`application/octet-stream`, up to 10 MiB, with `X-Content-SHA256`), which must match the archive's record | Admin |
| POST | `/api/archive-imports/{importId}/finish` | Check one part of the written company (counts, digests, the ledger, documents); the last makes it arrive, frozen, with the holder-mail hold on | Admin |
| POST | `/api/archive-imports/{importId}/abandon` | Archive the company a restore wrote, before it is released (`version`, `confirmation`: the company's name) | Admin |
| POST | `/api/archive-imports/{importId}/release` | Release an arrived company (`version`, `confirmation`: the company's name): its freeze ends, the holder-mail hold stays, and it can't be abandoned after | Admin |

### Mail

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/notifications?status=held` | Mail the holder-mail hold keeps back, newest first (paged); `status=failed` lists mail that failed for good; `relatedId` keeps the messages about one command or stakeholder | Admin |
| POST | `/api/orgs/{orgId}/notifications/release` | Send held mail (`ids`); refused while the hold is on | Admin |
| POST | `/api/orgs/{orgId}/notifications/discard` | Never send held mail (`ids`, `reason`) | Admin |
| POST | `/api/orgs/{orgId}/notifications/{id}/resend` | Send a message that failed for good again, as a new message | Admin |

### Documents

| Method | Path | Summary | Access |
|---|---|---|---|
| POST | `/api/orgs/{orgId}/documents` | Upload a document: the raw file, up to 10 MiB, with `X-Filename`, `X-Document-Kind` and `X-Content-SHA256` headers | Record changes |
| GET | `/api/orgs/{orgId}/documents` | Documents, newest first (paged) | Read |
| GET | `/api/orgs/{orgId}/documents/{id}` | Metadata, links and versions | Read |
| PATCH | `/api/orgs/{orgId}/documents/{id}` | Edit metadata, folder and archived state | Record changes |
| POST | `/api/orgs/{orgId}/documents/{id}/links` | Link a document to a record | Record changes |
| POST | `/api/orgs/{orgId}/documents/{id}/links/{linkId}/revoke` | Revoke a link | Record changes |
| POST | `/api/orgs/{orgId}/documents/{id}/holder-visibility` | Show or hide a document in the holder view | Record changes |
| POST | `/api/orgs/{orgId}/documents/{id}/versions` | Upload a new version; the old one stays | Record changes |
| GET | `/api/orgs/{orgId}/documents/{id}/download` | Download the file (recorded in the audit log) | Read |
| POST | `/api/orgs/{orgId}/transfers` | A one-time link for an AI agent to send or fetch one file; see [Files through AI agents](#files-through-ai-agents) | Read (AI agents only) |
| GET | `/api/orgs/{orgId}/collections` | Folders | Read |
| POST | `/api/orgs/{orgId}/collections` | Create a folder | Record changes |
| PATCH | `/api/orgs/{orgId}/collections/{id}` | Rename, move or archive a folder | Record changes |

### Reports

`GET /api/orgs/{orgId}/reports/{reportKey}` runs one report (**Read** access), recorded in the audit log before the
first byte. Query: `format`, `asOf`, `asKnownAt`, `from`, `to` and `includePii`.

| `reportKey` | Formats |
|---|---|
| `cap-table` | `xlsx`, `json` |
| `raw-cap-table` | `csv`, `xlsx`, `json` |
| `stakeholders` | `csv`, `xlsx`, `json` |
| `vesting-details` | `xlsx`, `json` |
| `exercise-history` | `xlsx`, `json` |
| `audit-log` | `csv` |

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/snapshots` | Snapshots of the cap table, newest first | Read |
| POST | `/api/orgs/{orgId}/snapshots` | Take a snapshot as of a date (`asOfDate`, today or earlier; `kind`: `MONTH_END`, `YEAR_END`, `EXPORT` or `ADHOC`; optional `note`); its JSON is kept as a frozen document | Record changes |
| GET | `/api/orgs/{orgId}/snapshots/{id}` | A snapshot's summary: as-of date, ledger position and head hash, engine version, document | Read |
| GET | `/api/orgs/{orgId}/snapshots/{id}/full` | The snapshot's full JSON, checked against its SHA-256; an export, recorded in the audit log and counted against the export limits | Read |

### Tax forms

Form 3921 for each ISO exercise: tax ids, Copy B for employees, and the CSV for the IRS's IRIS Taxpayer Portal. Every
endpoint is for app admins. No endpoint returns a whole tax id, and every one that writes works in a browser only.

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/orgs/{orgId}/tax-forms?taxYear=` | A tax year's Forms 3921: drafts, issued forms and corrections, their checks, the IRIS uploads and the corrections list | Admin |
| POST | `/api/orgs/{orgId}/tax-forms/prepare` | Write or refresh the year's drafts from the ledger (`taxYear`): one per ISO portion of an unreversed exercise within the ISO deadline; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-forms/issue` | Issue the drafts that pass their checks (`taxYear`, `confirmation`: the year), 50 a call: each gets its Copy B, and goes out electronically or on paper; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-forms/{id}/correct` | Issue a CORRECTED form from the ledger now (`version`), with the same account number; zero amounts when its exercise was reversed; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-forms/{id}/mailed` | Record that a paper Copy B was mailed (`version`); in a browser only | Admin |
| GET | `/api/orgs/{orgId}/tax-forms/print-pack?taxYear=` | One PDF of the year's paper Copy Bs not mailed yet (or of the forms `ids` names), for mailing | Admin |
| POST | `/api/orgs/{orgId}/tax-forms/export` | The year's originals as the IRS's Form 3921 CSV for IRIS, with whole tax ids (`taxYear`, `confirmation`, `templateHeader`: the header row of the IRS's template, which must match); never kept; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-form-uploads/{id}/status` | Record an IRIS upload's step (`version`, `state`, `note`; `receiptId` once submitted; `records` in error or rejected); in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-forms/{id}/submit-correction` | Record a filed form's correction as submitted in the IRIS portal (`receiptId`, `note`); in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-form-uploads/{uploadId}/records/{id}/settle` | Settle a form IRIS accepted with errors, when it needs no change (`note`); in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-years/mark` | Mark a tax year as handled outside Cap Table (`taxYear`, `confirmation`, `note`): its drafts go, and the ledger's list of its forms is kept; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-years/accept` | Accept the ledger's current list for a marked year, once the differences are filed outside (`taxYear`, `confirmation`, `note`); in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-years/clear` | Clear a year's mark (`taxYear`, `confirmation`): Prepare, Issue and Export then run for it; in a browser only | Admin |
| GET | `/api/orgs/{orgId}/tax-settings` | Box 6's corporation and the consent disclosure, with its version and SHA-256 | Admin |
| PUT | `/api/orgs/{orgId}/tax-settings` | Save Box 6's corporation (only when it isn't the company) and the disclosure holders consent to (`version`, `box6`, `disclosure`); in a browser only | Admin |
| GET | `/api/orgs/{orgId}/stakeholders/{id}/tax-id` | A stakeholder's tax id: its kind and last four digits, never more | Admin |
| PUT | `/api/orgs/{orgId}/stakeholders/{id}/tax-id` | Save a stakeholder's SSN or ITIN (`kind`, `tin`), sealed; the answer and the audit show its last four digits only; in a browser only | Admin |
| POST | `/api/orgs/{orgId}/tax-ids/import` | Save tax ids, and optionally addresses, from up to 200 rows the browser read from a CSV; bad rows are refused by line; in a browser only | Admin |

### Holder view

| Method | Path | Summary | Access |
|---|---|---|---|
| GET | `/api/portal/overview` | The caller's own holdings, with `asOf` | Holder |
| GET | `/api/portal/orgs/{orgId}/securities/{id}` | One of the caller's own securities | Holder |
| GET | `/api/portal/orgs/{orgId}/documents` | The caller's documents and the company resources | Holder |
| GET | `/api/portal/orgs/{orgId}/how-to-exercise` | How to exercise: text, notice form, payment instructions, company contact | Holder |
| POST | `/api/portal/orgs/{orgId}/visits` | Record the caller's visit; the first answers the privacy notice to show (browser only) | Holder |
| GET | `/api/portal/documents/{id}/download` | Download a document the caller may see | Holder |
| GET | `/api/portal/orgs/{orgId}/securities/{id}/certificate` | The current stock certificate of one of the caller's own share lots, as a PDF; a void one is never offered (404) | Holder |
| GET | `/api/portal/orgs/{orgId}/tax` | The caller's tax page: their tax id's last four digits, the consent disclosure and their answer, and their Forms 3921 | Holder |
| PUT | `/api/portal/orgs/{orgId}/tax-id` | Save the caller's own SSN or ITIN (`kind`, `tin`), sealed; in a browser only | Holder |
| POST | `/api/portal/orgs/{orgId}/tax-consent` | Consent to tax statements electronically under the disclosure shown (`action`: `consent`, `disclosureSha256`), or withdraw (`action`: `withdraw`); in a browser only | Holder |

Holder responses contain only the caller's own records: no cap table, no other holders and no ownership percentages.

## Making changes safely

### Idempotency keys

Every change whose catalog entry says `"idempotencyKey": true` needs an `Idempotency-Key` header: a fresh random value,
such as a UUID, for each intended change. Retrying with the same key and the same body returns the stored answer, so a
retry after a lost connection never records anything twice. The same key with a different body is refused with 409
`idempotency_key_reused`. Over MCP, pass the key as the `change` tool's `idempotencyKey`.

### Review, then commit

Ledger commands follow the same review pattern as the app's screens:

1. **Dry run.** Send the command with `?dryRun=true`. It needs no idempotency key and writes nothing. The answer lists
   the transactions and changes it would make, any `violations` (which block) and `warnings`, the current `ledgerSeq`
   and a `diffSha256`.
2. **Commit.** Send the same body with `expectedLedgerSeq` set to that `ledgerSeq`, `expectedDiffSha256` set to that
   `diffSha256`, the codes of any warnings you accept in `acknowledge`, and an `Idempotency-Key`.
3. **If someone else changed the cap table in between,** the commit is refused with 409 `stale_ledger` or
   `state_changed`. Run the dry run again, review, and commit with the new values.

Commands that ask for confirmation in the app (cancellations, **Mark executed**, deadline extensions, merges and
reversals) also take a `confirmation` field: the display ID of the record, such as `OPT-33`.

Edits to versioned records (such as `PATCH` on the company or a folder) send back the `version` they read; if it moved,
the answer is 409 `stale_version`.

### What MCP can't send

The MCP `change` tool sends JSON bodies only, and answers are cut at 200 KB. A file goes through a one-time link instead
(below). Running an import (a multipart form) needs an OAuth client or the browser.

### Files through AI agents

An AI agent asks for a one-time link with `change`, then sends or fetches the file with its own HTTP tool, such as
`curl`, so the file never passes through the conversation. OAuth clients don't need links: they call the routes
directly.

1. `POST /api/orgs/{orgId}/transfers` with a direction and the route the link stands for:
   - `{"direction": "download", "path": "/api/orgs/{orgId}/documents/{id}/download"}`, or a report
     (`/api/orgs/{orgId}/reports/{reportKey}` with its `query`, such as `{"format": "csv"}`), or a snapshot's full JSON
     (`/api/orgs/{orgId}/snapshots/{id}/full`);
   - `{"direction": "upload", "path": "/api/orgs/{orgId}/documents", "filename", "contentType", "byteSize", "sha256",
     "kind"}`, with `collectionId` and a `link` (`{type, id, role}`) if the upload would carry them. For a new version,
     the path is `/api/orgs/{orgId}/documents/{id}/versions`.

   Cap Table checks what you could do through that route now: the document or folder is one you may see, an upload
   needs **Record changes**, isn't about your own holdings, is at most 10 MiB and isn't an import-only kind. The answer
   is `{id, url, method, token, expiresAt, headers, curl}`: the link, `GET` or `PUT`, the token, when it lapses (15
   minutes on), the header to send the token in, and a `curl` command that does it, with `<file>` for the file's path.
2. Send `GET` (a download) or `PUT` (an upload, the file as the body with its `Content-Length`) to the `url`, with the
   token in `X-Transfer-Token`. The link works once. Cap Table checks that you are still a member of the organization,
   then makes the call as you, with the same checks as the route itself: a file that doesn't match its SHA-256 is
   refused, an upload is refused while the company is frozen, and a download counts against your download limits.

A link that doesn't exist, was used, has lapsed or has another token gets the same 401. The audit log records each
link issued, used or refused.

```bash
# The link's answer gave the URL and token. Fetch the file once:
curl --fail -sS -o consent.pdf -H "X-Transfer-Token: $TOKEN" "$URL"
# Or send one:
curl --fail-with-body -sS -T consent.pdf -H "X-Transfer-Token: $TOKEN" "$URL"
```

## Errors

Errors are JSON with one `error` object. For example, adding a stakeholder with an address another stakeholder already
has answers:

```json
{
  "error": {
    "code": "warnings_unacknowledged",
    "message": "Review the warning before continuing",
    "warnings": [
      { "code": "DUPLICATE_EMAIL", "message": "This e-mail is already used by another stakeholder" }
    ]
  }
}
```

A rule the change would break answers `invariant_violation` with a `violations` list instead, each with a `code` (such
as `EXCEEDS_VESTED_UNEXERCISED`) and a plain `message`.

| Code | Status | Meaning |
|---|---|---|
| `validation_failed` | 400 | The body, query or path is invalid; `issues` lists each problem |
| `unauthenticated` | 401 | No identity |
| `forbidden` | 403 | Your access doesn't allow this |
| `self_dealing` | 403 | A change to your own holdings |
| `not_found` | 404 | No such record, a record you can't see, or an id that isn't a UUID |
| `conflict` | 409 | `reason` says why: `stale_version`, `stale_ledger`, `idempotency_key_reused`, `state_changed`, `dependents_exist` (with `dependents`) or `migrated_history` |
| `payload_too_large` | 413 | The body is too large |
| `unsupported_media_type` | 415 | A file type that isn't allowed, or content that doesn't match its type |
| `digest_mismatch` | 422 | An upload's bytes don't match `X-Content-SHA256`; nothing was stored |
| `invariant_violation` | 422 | The change breaks a rule; `violations` lists them |
| `warnings_unacknowledged` | 422 | Warnings to accept; send their codes in `acknowledge` |
| `rate_limited` | 429 | Too many downloads or exports for now; `Retry-After` gives the seconds to wait |
| `unavailable` | 503 | The database is briefly unavailable; nothing was written, try again |
| `internal` | 500 | An unexpected error |

## Examples over MCP

These are the arguments an agent passes to the MCP tools. The ids are synthetic.

### Read the cap table as of a date

```json
{
  "name": "read",
  "arguments": {
    "path": "/api/orgs/0b6f1d2e-4c1a-4b8e-9f3a-2d7c5e8a9b10/cap-table",
    "query": { "asOf": "2026-10-27", "tab": "ownership" }
  }
}
```

The answer echoes the `asOf` date, the ledger position it reflects, and the rows of the chosen tab.

### Add a stakeholder

```json
{
  "name": "change",
  "arguments": {
    "method": "POST",
    "path": "/api/orgs/0b6f1d2e-4c1a-4b8e-9f3a-2d7c5e8a9b10/stakeholders",
    "idempotencyKey": "6a1f3c52-8d7e-4b0a-9c2d-1e5f7a3b9d40",
    "body": {
      "kind": "individual",
      "displayName": "Riley Chen",
      "relationship": "advisor",
      "emails": [{ "email": "riley.chen@example.test", "kind": "self" }]
    }
  }
}
```

The answer is the new stakeholder. If the address is already on another stakeholder, the answer is 422
`warnings_unacknowledged`; send the warning's code in `acknowledge` to go ahead. Riley Chen can then see their own
holdings once they have an Insulin Apps account with that address and the Viewer role.

## Other endpoints

`GET /api/health` answers without any identity, for monitoring. `POST /api/scheduled` is the platform's own call every
five minutes, which sends the hourly usage counts (see
[How it works](/docs/captable/how-it-works#usage-counts-sent-to-insulin-apps)); it refuses any request that carries an
identity, so no agent or OAuth client can call it, and it isn't in the catalog. `/api/transfers/{id}` takes only a
one-time link's token (see [Files through AI agents](#files-through-ai-agents)), and isn't in the catalog either. The
platform's own paths (`/api/__suger/*`) are never reachable with a token.
