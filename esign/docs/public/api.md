---
title: Esign API
description: Esign's management API for host products, OAuth clients and AI agents, its public signer endpoints, and how to embed the signing page.
order: 7
---

Esign's API is what its own pages use, and what host products, OAuth clients and AI agents call. This page lists the
endpoints from Esign's catalog (`GET /api/catalog`), with the permission each needs, explains the public endpoints the
signing page and the editor use, and shows examples. It is for developers and AI agents.

## Base URL and authentication

The base URL is `https://esign.insulinapps.com`. Every endpoint is under `/api/`.

| Caller | How it authenticates | Notes |
| --- | --- | --- |
| A person in the browser | Their insulinapps.com session | What Esign's own pages do. |
| An OAuth client (a service account) | `Authorization: Bearer` with a token from `https://insulinapps.com/oauth/token` | Created by an owner or admin of the organization on Esign's **API access** tab (`https://insulinapps.com/apps/esign/settings/api`), with a role of its own; the tab shows the token URL and a curl example. **Rotate secret** keeps the previous secret working for 24 hours. See [API access with OAuth clients](/docs/platform/api-and-service-accounts). |
| An AI agent | Through the MCP server at `https://esign.insulinapps.com/mcp` | Acts with the person's role. Esign's **Connect AI** page (`https://insulinapps.com/apps/esign/settings/connect-ai`, or **Connect AI** in the account bar) has the setup for Claude Code, Codex, Gemini CLI, opencode, Claude.ai and ChatGPT. Its tools `read` and `change` call these endpoints. See [AI agents](/docs/platform/ai-agents). |
| A signer's page | A one-time code exchanged for a page session (`x-esign-session` header) | Only the public `/api/public/` endpoints. |

Every management call sees only the caller's organization, and in it only the templates and envelopes the caller owns or
that are shared with them (see [Owners, sharing and tags](#owners-sharing-and-tags)). Any other id answers
`404 not_found`, as if it didn't exist.

## Conventions

- **JSON** in and out, except uploads (multipart or PDF bytes) and PDF downloads.
- **Permissions.** Reading (`GET`) needs **View envelopes** (`esign.view`); anything else needs **Send and manage
  envelopes** (`esign.manage`), except setting your own tags and leaving what is shared with you. `GET /api/me` and `GET /api/catalog` work for every role.
  On a template or an envelope, the caller also needs a role in it: **Viewer**, **Editor** or **Admin** below, which
  its owner has, and someone who may only view Esign is a Viewer at most. Too low a role answers `403 forbidden`.
- **Errors** are `{"error": "<code>"}` with an HTTP status: `400` and `422` for a request Esign doesn't accept, `401
  unauthorized` without an identity, `403 forbidden` when the role doesn't allow it, `404 not_found`, `409` when the state
  changed meanwhile (for example `envelope_not_voidable` or `idempotency_conflict`).
- **Signing must be set up.** Until it is, the endpoints marked † answer `404 signing_disabled`. `GET /api/me` says
  whether it is (`signingEnabled`).
- **Paging.** Lists are newest first: `limit` (1 to 100, default 50), and `next` when there may be more: pass it as
  `cursor` for the following page (envelopes and templates made in the same millisecond are each listed once). `before`
  (a time in epoch milliseconds) lists only those made before it.
- **Lists of templates and envelopes** take `scope` (`mine` or `shared`; both by default) and `tag` (up to 5 of your own
  tags, repeated: those with all of them). Each item has its `owner` (`{id, kind: person|client, name?, email?}`), your
  role in it (`myRole`) and your `tags`.
- **Ids** are opaque strings. Times in lists are epoch milliseconds (`createdAt`); deadlines and audit times are ISO 8601.

## Endpoints

### Who is calling

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /api/me` | Any role | The caller: organization, user, role, permissions, how the request came (`browser`, `mcp` or `api`) and whether signing is enabled. |
| `GET /api/catalog` | Any role | The endpoints the caller may use, each with its method, path, summary, query and body JSON Schema, and whether it needs an `Idempotency-Key`. |

### Templates

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /api/templates` | View | The templates you own or that are shared with you, newest first: `{templates: [{id, name?, metadata, defaultSigners, roles, fields, createdAt, owner, myRole, tags}], next?}`. Filters: `q` (the name contains it, or it is the template's id), `since` (uploaded at or after, epoch ms), `status` (`active`, the default: ready to use; `draft`; or `all`), `scope` and `tag`; `next` is the `cursor` of the following page. Each has its `status`. |
| `POST /api/templates` (JSON) | Manage | Save as template: `{fromEnvelope, name?, roles?, defaultSigners?, tags?, share?}` makes a template of an envelope you see that was sent with a document uploaded with it (not a draft, no template): its PDF and fields, `roles` renaming its roles in their order (its own by default), its document name unless `name`, and with `defaultSigners: true` its signers as default signers. You own it; it is ready. Answers `201 {id, name?, roles, defaultSigners, tags}`; an envelope of another kind answers `409 not_an_uploaded_envelope`. |
| `POST /api/templates` | Manage | Upload a PDF (at most 5 MiB and 100 pages; prepared for signing as [Uploaded PDFs](#uploaded-pdfs) says) as multipart form fields `file` and `roles` (a JSON array of 1 to 20 distinct role names, in signing order), and optionally `name`, `metadata` (a JSON object; see [Names and metadata](#names-and-metadata)), `defaultSigners` (a JSON object; see [Default signers](#default-signers)), `tags` and `share` (JSON arrays; see [Owners, sharing and tags](#owners-sharing-and-tags)) and `fields` (a JSON array: the fields placed on it; see [Placed fields sent with a template](#placed-fields-sent-with-a-template)). You own it. Answers `201 {id, name?, metadata, roles, defaultSigners, tags, changes}`, and `fields` as stored when you sent them. Without `fields` it is signed on an added signature page: a PDF Esign can't prepare for placed fields is kept as uploaded (`changes` null), as it is signed on that page; one it can't read is `422 invalid_pdf` with its `reason`. With `fields` it is signed in them, ready to send, and every PDF Esign can't prepare is refused. |
| `GET /api/templates/{id}` | Viewer | A template's name, metadata and default signers, its roles and placed fields (type, role, page, box, `required`; a pre-filled field's type is `Prefill`, its role empty, with its `name` and `label`; a `Text` field has its `label` when it was given one), its pre-filled fields once per name (`prefill: [{name, label, required, default?}]`), whether they can be signed, `createdAt`, `status` (`active`, or `draft`: saved from the field editor before it is ready, and not usable to send), its owner, your role and your tags, and `archivedAt` when it was deleted or replaced by a new version. Lists show the templates that aren't archived only. |
| `GET /api/templates/{id}/pdf` | Viewer | Its PDF as stored, prepared for signing when it was uploaded (`application/pdf`), to show it. |
| `POST /api/templates/{id}` | Editor | Rename it: `{name}` (`null` clears it). Answers `{id, name?}`. Envelopes already sent keep their document name. |
| `POST /api/templates/{id}/delete` | Admin | Delete it: it is archived, which takes it off every list, Esign's pages included. Everything by its id works as before (`GET` says `archivedAt`), so a host that keeps the id is unaffected, and envelopes sent from it are signed as before. Answers `{id, deleted: true}`. |
| `POST /api/templates/{id}/default-signers` | Editor | Replace the template's default signers: `{defaultSigners}` (`{}` clears them). Answers `{id, defaultSigners}`. Envelopes already sent keep their signers. |
| `POST /api/template-editing-sessions` | Manage | Open the field editor for a host page to embed: `{allowedParentOrigin, roles?, sourceTemplateId?, replace?, name?, metadata?, tags?, share?, prefill?}`. `prefill`, `[{name, label}]` (1 to 30): the pre-filled fields you fill in when you send; the editor offers those to place, and its author can't add their own. A source template must be one you see (Viewer). With `replace: true` (Editor of the source), the saved template is the source's new version: it keeps the source's owner, name, default signers, shares and everyone's tags, and takes its place in lists; the source is archived, as if deleted: off the lists, while everything by its id works as before; `tags` and `share` are then ignored. The template it saves is yours, gets that name and metadata, or the source template's, your tags (with yours on the source) and the shares asked for. Answers `{sessionId, url}`. With `{allowedParentOrigin, envelopeId}` instead, it places the fields of a draft whose document was uploaded with it: the roles are its signers', the PDF its own, and saving writes the draft's fields (`draft=true` as it is; without it, every role needs a required field, of any type). |
| `POST /api/template-editing-sessions/{id}/source` | Manage | Stage the PDF the session starts from (body: the PDF, `application/pdf`), once, before the editor is opened. Whoever opened the session only. Answers `201 {ok, changes}`; a PDF Esign can't prepare is `422 invalid_file` with its `reason` (see [Uploaded PDFs](#uploaded-pdfs)). |
| `GET /api/template-editing-sessions/{id}` | View | `{templateId}` once the editor has saved, else `{templateId: null}`. Whoever opened the session only. |

### Envelopes

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /api/envelopes` | View | The envelopes you own or that are shared with you, newest first: `{envelopes: [{id, templateId, status, createdAt, documentName?, metadata, signers: [{role, name, email, status}], progress: {signed, total}, current?: {taskId, name, email, delivery}, lastChangeAt, owner, myRole, tags}], next?}`. `current` is whose turn it is, while it is out for signature; `lastChangeAt` its latest event; `next` the `cursor` of the following page. Drafts are listed only when `status` asks for `DRAFT`; their `signers` are those the draft names so far, and a scheduled one has `sendAt` (when Esign sends it) or `sendError` (why it couldn't, then), and `sendWaiting` while it waits past its time (see `POST /api/envelopes`). Filters: `status` (one or more, comma-separated or repeated), `q` (the document name or a signer's name or email contains it, or the envelope's id), `since` (created at or after, epoch ms), `view` (`waiting`: yours, out for signature; `expiring`: out for signature, the active signer's deadline within 7 days), `scope` and `tag`. |
| `POST /api/envelopes` | Manage | Send a template you see (Viewer) for signature, one recipient per role. Needs an `Idempotency-Key` header. You own the envelope; it isn't shared with the template's people. Answers `201 {id, status: "IN_PROGRESS"}`; the first signer's turn starts at once. A draft template answers `409 template_draft`. `prefill` gives the template's pre-filled fields' values by name (`{"partner.legalName": "Kestrel Systems Ltd"}`): each is drawn on the document before anyone signs, in every box placed for its name; one not given takes its default, or stays empty. Refused: `422 unknown_prefill` (a name the template hasn't), `422 invalid_prefill` (a value that isn't printable ASCII, trimmed, at most 128 characters), `422 prefill_missing` (a required one without a value), `422 prefill_too_long` (a value too wide for its box at the smallest size); each with `fields`, the names. `GET /api/envelopes/{id}` shows the values drawn as `prefill: [{name, label, value}]`. With `draft: true`, saves a draft instead: the request as it is (only its fields' names, its template, `tags` and `share` are checked), with no tasks, invitations or contacts; answers `201 {id, status: "DRAFT"}`. With `sendAt` (ISO 8601, 1 minute to 400 days ahead; not with `draft`), sends it later: checked now as a send (refused as one would be, and `422 deadline_before_send_at` for a signer's deadline at or before it; `422 invalid_send_at` for the time), saved as a draft with nothing sent; answers `201 {id, status: "DRAFT", sendAt}`. Esign sends it then, as you, within a few minutes: only while the platform still says you may send in Esign (a person with Manage and an active account; an API client that isn't revoked, with Manage), and not while your organization is suspended. A due draft the platform can't vouch for yet keeps its `sendAt` and shows `sendWaiting: "organization_unconfirmed"`: Insulin Apps hasn't recorded that your organization uses Esign, which any request to Esign there does (this one included), and it is tried again every ten minutes. |
| `POST /api/envelopes/{id}` | Editor | A draft, changed (the same body as `POST /api/envelopes`, with `draft: true`, which also cancels a scheduled send; answers `{id, status: "DRAFT"}`), scheduled or rescheduled (with `sendAt`, as above; answers `{id, status: "DRAFT", sendAt}`) or sent (without it: checked and sent as a new envelope, once; answers `{id, status: "IN_PROGRESS"}`). No `Idempotency-Key`. An envelope that isn't a draft answers `409 not_draft`. |
| `POST /api/envelopes/{id}/document` | Editor | The PDF of a draft created without `templateId` (its document is uploaded with it), as the body (`application/pdf`, at most 5 MiB and 100 pages, prepared for signing as [Uploaded PDFs](#uploaded-pdfs) says); again to replace it, which clears the fields placed on it. Answers `201 {id, pages, sha256, uploadedSha256, changes}`; a PDF Esign can't prepare is `422 unsupported_pdf` with its `reason`. Its fields are placed with an editing session's `envelopeId`, on the document it opened on: once that is replaced, the session's save answers `409 source_changed`; sending it (`POST /api/envelopes/{id}` without `templateId`) answers `409 document_required` or `fields_required` until they are there, and `422 fields_not_ready` until every role has a required field, of any type. The envelope's `templateId` is then null. |
| `GET /api/envelopes/{id}` | Viewer | The status, `documentName`, `metadata` and `message`, the pre-filled fields' values drawn on the document (`prefill: [{name, label, value}]`), a draft's request as saved (`draft`), for a draft with an uploaded document `upload: {document, changes, roles, fields}` (`changes`: what Esign changed in it, see [Uploaded PDFs](#uploaded-pdfs)), and each signer's task, in order: `id`, `role`, `recipientName`, `recipientEmail`, `routingOrder`, `status`, `delivery`, `message`, `expiresAt`, `openedAt`, `invitedAt`; its owner, your role and your tags. |
| `GET /api/envelopes/{id}/audit` | Viewer | The audit trail, in order: `{events: [{type, at, recipient?, ip?, userAgent?, detail?}]}`. `recipient` is the signer the event was about: for a task whose recipient was changed, the earlier recipient up to the change. Never codes or message ids. |
| `POST /api/envelopes/{id}/void` | Editor | Withdraw an envelope that is out for signature, with an optional `{reason}` (up to 500 characters). Repeating it is harmless; any other status answers `409 envelope_not_voidable`. A draft is discarded: deleted, with its shares and tags (`{id, status: "DISCARDED"}`). |
| `POST /api/envelopes/{id}/tasks/{taskId}/recipient-view` † | Editor | A one-time code for the active signer's signing page and the page to frame: `{code, url}`. Body: `{signedInEmail, allowedParentOrigin?, origin?, hostAuthentication?}`; see [Embed the signing page](#embed-the-signing-page). |
| `POST /api/envelopes/{id}/tasks/{taskId}/recipient` | Editor | Change who signs as the task's role, in the same envelope, before they sign: `{name, email, title?, onBehalfOf?, namedBy?, reason?, by?, expectedEmail}`. `expectedEmail` is the recipient you are replacing; `by` names who asked (your account's name by default); `reason` is up to 500 characters. The earlier recipient's invitation link, one-time codes and open signing pages stop working at once; the new one is invited when it is their turn, as the task's `delivery` says, and added to your contacts. The envelope, the task's id, its deadline and everything signed so far stay as they are. Answers `{envelopeId, taskId, role, recipientName, recipientEmail, status, changed}`; the same change again answers `changed: false`. `409 task_already_signed`, `409 envelope_not_editable` (not out for signature) or `409 recipient_changed` (the recipient is no longer `expectedEmail`: someone else changed it). The audit trail records it as `RECIPIENT_CHANGED` (detail `{role, from, to, by, reason?}`); the task's earlier events stay the earlier recipient's, and the certificate of completion lists the change. |
| `POST /api/envelopes/{id}/tasks/{taskId}/invitation` | Editor | Email the active signer's invitation again, with a new link; the earlier link stops working. Answers `204`; `409 not_invited` for a signer Esign doesn't invite. |
| `GET /api/envelopes/{id}/delivery-pdf` | Viewer | A completed envelope's signed PDF followed by its certificate of completion. `Content-Disposition` names it by its document and the day it was completed (UTC), such as `Reseller Agreement - Signed 2026-11-13.pdf`; each signer's copy has the same name. |
| `GET /api/envelopes/{id}/certificate` | Viewer | A completed envelope's certificate as JSON: the seal, checked against the stored files on every read. `upload` is `{uploadedSha256, changes, fromTemplate}` when Esign changed the PDF on upload (a database record, not sealed), else null. |
| `POST /api/process-due` † | Manage | Due work for the caller's organization, at once: answers `{expired, completed, waiting, failed, scheduledSent, scheduledFailed}` (the last two: drafts sent later whose time had come). The platform runs it for every organization every five minutes anyway. |

`POST /api/envelopes/{id}/prepare` still exists for older callers and does nothing; don't use it.

### Contacts

The organization's address book: everyone its envelopes named as a signer, and anyone added by hand. See
[How contacts are kept](#how-contacts-are-kept).

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /api/contacts` | View | The contacts, most recently used (or added) first: `{contacts: [{id, email, name, title?, company?, envelopeCount, lastUsedAt?, createdAt, updatedAt}], next?}`: `envelopeCount` and `lastUsedAt` count the envelopes that named them since they were added. `q` keeps those whose name or email contains it (up to 100 characters, case-insensitive); `limit` is 1 to 100 (50 by default); pass `next` as `cursor` for the following page. |
| `GET /api/contacts/{id}` | View | A contact, with `envelopes`: every envelope you see that names them as a signer, those from before they were added too, newest first (at most 50), each `{id, status, createdAt, documentName?, role, taskStatus}`. |
| `POST /api/contacts` | Manage | Add a contact, `{email, name, title?, company?}`, or change the one with this email (compared case-insensitively). Answers `201` when added, `200` when changed, with the contact. A `title` or `company` left out is kept; `null` or `""` clears it. |
| `POST /api/contacts/{id}` | Manage | Change a contact's `name`, `title` or `company`, as above. The email can't change: another email is another contact. |
| `POST /api/contacts/{id}/delete` | Manage | Delete a contact. Answers `{id, deleted: true}`. |

Envelope statuses are `IN_PROGRESS`, `FINALIZING`, `COMPLETED`, `VOIDED`, `DECLINED` and `EXPIRED`; a signer's task is
`PENDING`, `ACTIVE` or `SIGNED`. See [Sending envelopes](/docs/esign/sending-envelopes#statuses).

### Sharing, tags and ownership

`{kind}` is `templates` or `envelopes`.

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /api/{kind}/{id}/shares` | Viewer | Who sees it: `{id, myRole, owner, organization?: {role, sharedAt}, shares: [{email, name?, role, sharedAt}]}`. `organization` is there when it is shared with everyone in your organization. |
| `POST /api/{kind}/{id}/shares` | Admin | Share it with someone, or change their role: `{email, role}`, `role` one of `admin`, `editor`, `viewer`; or with everyone in your organization: `{organization: true, role}`, `role` `editor` or `viewer`. Answers as above. Its owner's own email answers `422 owner_not_shared`; an API client's address is refused. |
| `POST /api/{kind}/{id}/shares/delete` | Admin, or anyone for themselves | Stop sharing it with someone: `{email}`, or with everyone: `{organization: true}`. Removing yourself answers `{id, removed: true}`. Someone it isn't shared with answers `404 not_shared`. |
| `POST /api/{kind}/{id}/tags` | Viewer | Replace your own tags on it: `{tags}` (`[]` clears them). Answers `{id, tags}`. |
| `GET /api/tags` | View | Your own tags, most used first: `{tags: [{tag, uses}]}`. `q` keeps those containing it; `limit` 1 to 100 (20 by default). |
| `GET /api/members` | View | People of your organization to share with: `{members: [{id, email, name?}]}`. In the browser, with `q`, those who can use Esign whose name or email contains it, as the platform finds them (someone who has never opened Esign included, at most 20); otherwise, as for AI agents and API clients, the people who have used Esign. `q`: up to 100 characters; `limit`: 1 to 100, 20 by default. |
| `GET /api/owners` | Organization owners | Everyone who owns templates or envelopes: `{owners: [{id, kind, name?, email?, templates, envelopes, lastSeenAt?}]}`. |
| `POST /api/owners/{id}/transfer` | Organization owners | Take over everything someone (a person or an API client) owns: answers `{from, to, templates, envelopes}`. Shares stay, but yours on those documents (you own them now). |

## Send an envelope

`POST /api/envelopes` takes:

| Field | Required | What it is |
| --- | --- | --- |
| `templateId` | Yes, to send | The template to send. A draft (`draft: true`) whose PDF you upload yourself leaves it out: upload it with `POST /api/envelopes/{id}/document`, then place its fields with an editing session's `envelopeId`. |
| `recipients` | Yes | One per role of the template (1 to 20), each `{role, name, email}` (a `name` or `email` left out is the role's [default signer](#default-signers)'s, if the template has one) and optionally `expiresAt` (ISO 8601, in the future, within 400 days), `title` (up to 128 characters), `onBehalfOf` (the company, up to 200), `namedBy` (who named this signer, up to 300), `afterSigning` (up to 3 lines shown after signing), `delivery` and `message`; see [How signers reach the page](#how-signers-reach-the-page). |
| `documentName` | No | Shown to signers and named in the statement they agree to (up to 200 characters). |
| `documentVersion` | No | `{label, publishedAt?}`, such as `{"label": "v3"}` (a label of up to 16 characters). |
| `sender` | No | `{name, email?, organization?}`. |
| `metadata` | No | Your own keys and values; see [Names and metadata](#names-and-metadata). Part of the request: the same key with other metadata is a conflict. |
| `message` | No | `{subject?, body?}`: your message to every signer. See [How signers reach the page](#how-signers-reach-the-page). |

The `Idempotency-Key` header is required: 1 to 128 letters, digits, `-` or `_`, a fresh random value for each new
envelope. The envelope's id is derived from your organization and the key, so:

- repeating the same request with the same key answers `201` with the same id, whatever the envelope's status is now;
- the same key with a different request answers `409 idempotency_conflict`.

Other refusals: `400 idempotency_key_required`, `422 unknown_field` with the `fields` Esign doesn't know (a request,
a recipient, the document version and the sender may name only the fields above), `422 invalid_envelope` or `invalid_recipient` (a field out of bounds),
`422 invalid_roles` (the recipients don't match the template's roles one to one), `422 unsupported_recipient_name` (a
name the signature page can't draw), `422 positioned_fields_not_supported` (the template's placed fields can't be signed),
`404 not_found` (no such template).

## How signers reach the page

Each recipient's `delivery` says how they get to the signing page:

- `host` (the default): your product. Esign emails them nothing; your backend asks for a one-time code with
  `recipient-view` when it is their turn, for the account signed in to your product (see
  [Embed the signing page](#embed-the-signing-page)).
- `email`: Esign. When it is their turn, Esign emails them an invitation with a link to the signing page, from your
  organization's mail relay. `recipient-view` refuses them (`409 recipient_signs_by_email`). If the email went astray,
  send it again with `POST /api/envelopes/{id}/tasks/{taskId}/invitation`; the earlier link then stops working. A link
  works while it is the signer's turn.

To change who signs as a role before they sign, use `POST /api/envelopes/{id}/tasks/{taskId}/recipient`: the envelope
stays the same, and the new signer reaches the page the same way.

Either way the signer then confirms a code emailed to them before they sign, and the certificate says how they came:
"signed in to the sender's system as …" or "Email invitation link".

`message` is your message to the signers, `{subject?, body?}`: a subject of one line, up to 100 characters, and a body
of plain text, up to 10,000 characters, line breaks kept. The envelope's `message` is for every signer; a recipient's own
`message` replaces it for them. The body is shown on the signing page, next to the document, and in an invitation;
the subject is the invitation's (without one, "Please sign:" and the document's name). It is part of the request, like
`metadata`, and not part of the signed evidence.

## Uploaded PDFs

Placed fields are drawn into the page content, where the page shows them. So every PDF uploaded (`POST /api/templates`,
`POST /api/envelopes/{id}/document` and a field editor's PDF) is prepared for signing first, keeping how it looks:

- form fields, comments, highlights, stamps and other annotations with an appearance are flattened into the page, and the
  form is removed: values stay as shown and can no longer be edited;
- links (and comments' pop-ups) are removed: their text stays, it no longer opens anything;
- rotated, cropped or offset pages are redrawn upright, at the size they are shown, with the page's origin at zero;
- pages that share one content list each get their own, so a signature drawn on one never shows on another.

A PDF that needs none of this is stored exactly as uploaded. When something changed, the answer's `changes` counts it,
`{formFields, annotations, links, pages}` (else `changes` is null), `sha256` is the stored PDF's and `uploadedSha256` the
file's as uploaded. Signers see and sign the stored PDF; the certificate of completion also shows the uploaded file's
SHA-256 and what changed, as a database record that isn't bound by the seal.

A PDF that can't be prepared is refused with `422`, the route's own `error`, a `reason` and, when one page is the reason,
its `page`: `{"error": "unsupported_pdf", "reason": "pdf_annotation_without_appearance", "page": 2}`.

| `reason` | Why |
|---|---|
| `pdf_encrypted` | Password-protected or encrypted |
| `pdf_unreadable` | Damaged, or not a PDF |
| `pdf_page_count` | No pages, or more than 100 |
| `pdf_dynamic_form` | A dynamic (XFA) form |
| `pdf_form_without_appearance` | A form field holding a value but with no appearance of its own, or a form with values that asks the viewer to draw them (`NeedAppearances`); an empty field with no appearance is just removed, and a blank form's own appearances are kept |
| `pdf_annotation_without_appearance` | A visible comment or mark with no appearance of its own |
| `pdf_page_units` | A page in other units than points (`UserUnit`) |
| `pdf_page_size` | A page with no area, or larger than 14,400 points (200 inches) on a side |
| `pdf_page_rotation` | A page turned at an angle that isn't a multiple of 90 degrees |
| `pdf_too_large` | Over 5 MiB once rewritten (its compressed object streams written out in full) |
| `pdf_unsupported` | Anything else that keeps it from being signed with placed fields, such as more than 10,000 annotations |

Printing such a PDF to PDF (Save as PDF) usually makes one Esign can use. `POST /api/templates` without `fields` refuses only a PDF it can't read (`pdf_encrypted`, `pdf_unreadable`, `pdf_page_count`): another it can't prepare is kept as uploaded, since that template is signed on an added page, and placing fields on it later is refused. With `fields`, it refuses every PDF it can't prepare (`422 invalid_pdf`), as the field editor does.

An annotation in optional content (a layer) keeps its condition: it is drawn as that layer's marked content, shown where the layer is.

## Placed fields sent with a template

A host that keeps the fields placed once in the field editor can send them with each new PDF of the same form:
`POST /api/templates` with the multipart field `fields`, a JSON array of fields as the editor saves them. The template is
then signed in them, exactly as one the editor saved: `GET /api/templates/{id}` says `positionedFieldsSupported: true`,
and envelopes sent from it are signed in its fields.

| Key | What it is |
| --- | --- |
| `id` | Your name for the field, unique in the template: letters, digits, `-` and `_`, up to 64 characters. Refusals name fields by it. `GET /api/templates/{id}` lists fields without their ids, so give each one again. |
| `type` | `Signature`, `Date signed`, `Title` or `Text`, signed or filled in by `role`; or `Prefill`, a [pre-filled field](/docs/esign/templates#pre-filled-fields) nobody signs. |
| `role` | One of the template's `roles`; `""` for `Prefill`. |
| `page` | The page it is on, from 1. In a PDF that joins several documents, count the pages before yours. |
| `required` | Whether the signer must sign it (for `Prefill`, whether the sender must give its value). |
| `rect` | `{x, y, width, height}`: fractions (0 to 1) of the page as shown, from its top-left corner. A box keeps its size in points only on a page of the same size: on another, scale it. |
| `name`, `label`, `default` | `Prefill`: the name a sender gives its value by (such as `partner.legalName`), what people read, and the value used when none is given. `GET /api/templates/{id}` lists the default in `prefill`. |
| `label` | `Text`, optional: what the signer is asked to type, such as `Printed name`, shown beside its box on the signing page. 1 to 80 characters, no outer spaces or control characters. |

The rules are the editor's, checked on the PDF as Esign stores it (prepared as [Uploaded PDFs](#uploaded-pdfs) says):

- every role has at least one required field, of any type; at most 20 fields that signers sign, and at most 60
  pre-filled ones, of 30 names;
- each field stays on its page, overlaps no other and is at least 20 by 10 points;
- a `Signature` box is at least 72 by 30 points. A signature is drawn inside its box, on the box's bottom edge, 30
  points high, and a name wider than the box is drawn smaller to its width; so any field may sit beside it on its line.
  (Until 2026-12 a signature ran to the right of its box, and a field to its right on its line was refused with
  `signature_runs_into_field`, which is no longer answered.);
- a `Date signed` box fits any date (about 65.3 by 25.3 points), and a `Title` or `Text` box is at least 25.3 points
  high: their text is 18 points high, drawn 7.3 points below the box's top. A pre-filled box is at least 12 points high.
  Whether the title or text a signer types fits is checked when they sign. The editor's boxes start at 150 by 34 points
  and can be resized, down to these sizes and no smaller than 72 by 30 points for a Signature.

Refusals, each `422`, with nothing stored:

| `error` | Why |
| --- | --- |
| `invalid_pdf` | The PDF can't be prepared for placed fields; `reason` and maybe `page` say why (see [Uploaded PDFs](#uploaded-pdfs)). |
| `invalid_pdf_or_fields` with `reason` and `fields` | A field placed where it can't be, named by its `id`: `fields_overlap` (the two), `field_off_page`, `signature_too_short` or `field_too_small` (under 20 by 10 points, a Signature box under 72 points wide, or too small for its text). |
| `invalid_pdf_or_fields` alone | `fields` isn't a JSON array of fields as above: malformed JSON, a field without an `id` or with one already used, a type Esign doesn't know, a role the template hasn't, a page the PDF hasn't, a pre-filled field without a valid `name` and `label` or placed twice unlike itself, a `Text` field's `label` that isn't valid. |
| `invalid_signing_fields` with `message` | A role without a required field, of any type (`Role seller: no fields`, `Role seller: no required field`), a field type signers can't sign (`Role seller: unsupported field type`), or too many fields (`At most 20 fields`, `At most 30 pre-filled fields, placed 60 times`). |

## Names and metadata

A template can have a **name**, up to 200 characters, shown on the Templates page. Templates and envelopes can carry
**metadata**: your own keys and values, such as your ids for the record, so you can trace it back to yours. Metadata is
an object of at most 20 keys (letters, digits, `_`, `.` and `-`, up to 40 characters) whose values are strings of up to
500 characters. Esign keeps it as given and returns it on every read; it never reads it, and it is not part of the
sealed evidence or shown to signers. A malformed name or metadata is refused with `422`.

## Default signers

A template's `defaultSigners` say who usually signs as some of its roles: an object keyed by role, each
`{name?, email?}` with at least one of them, such as
`{"seller": {"name": "Sam Seller", "email": "sam@seller.example"}}`. A name follows the rules of a recipient's name (it
must be drawable by the signature font), an email those of a recipient's email; a role the template hasn't is refused
with `422`.

When you send, a recipient that leaves out its `name` or `email` gets its role's default; what you give wins. Without a
default to fall back on, a missing name or email is refused with `422 invalid_recipient`. The envelope records the
signers it was sent to, so changing a template's default signers later changes no envelope. An envelope's idempotency is
by the request as sent: a retry gets the envelope the first request made, even if the defaults changed since.

A copy made in the field editor (`sourceTemplateId`) keeps its source's default signers for the roles it keeps; a new
PDF placed in the editor gets them with `POST /api/templates/{id}/default-signers` once saved.

## Owners, sharing and tags

Every template and envelope has one **owner**: the person or the API client that created it, or whom an organization
owner transferred it to. Nobody else sees it, not even your organization's owners and admins, unless it is shared with
them by email, or with everyone in your organization, with a role:

| Role | What it may do |
| --- | --- |
| **Viewer** | See it: an envelope's tasks, audit trail, signed PDF and certificate; who it is shared with. Send envelopes from a template, and copy it in the field editor. Tag it for themselves. |
| **Editor** | Also change it: a template's default signers; an envelope's void, invitations and signing pages. |
| **Admin** | Also share it, with anyone, as Admin at most, and stop sharing it. |
| **Owner** | All of that. The owner is never a share. |

A role is capped by the caller's role in Esign: someone who may only view Esign is a Viewer at most. Anyone it is shared
with by email can remove themselves. An envelope isn't shared with its template's people: it is its sender's.

**Everyone in your organization.** Shared with everyone, as Viewer or Editor (never Admin), it is seen by every person of
your organization who uses Esign, at that role, or at the higher one they are shared by email. API clients are not part of
everyone. The lists' `scope=shared` includes it; its owner still finds it under `mine`.

When you create a template, an envelope or an editing session, `share` (an array of at most 20 `{email, role}`, or
`{organization: true, role}` for everyone) shares it with others at once; each person once, at the highest role given,
and never with yourself.

**API clients.** An API client owns what it creates. Your organization's owners and admins choose who else sees it: on
Esign's **API access** page, **Esign settings** under the client opens its page in Esign, **Who sees what it creates**.
The people added there see, as Admin, every template and envelope the client owns, those it created before included,
for as long as they are on the list. They are not shares: the documents' **Share** lists them under the client's
settings, and only that page changes them. `share` on a create request shares with others as usual.

**Taking over.** An organization owner can take over everything someone owns, for someone who left or an API client no
longer used (`POST /api/owners/{id}/transfer`, or **Owners** on the Ownership page, `/ownership`, linked from an API client's page).

**Tags** are your own: up to 20 per template or envelope, each up to 50 characters, compared case-insensitively. Nobody
else sees them, the owner included. `tags` on a create request sets them; an envelope also gets yours on its template,
and a copy made in the field editor yours on its source. Lists filter by them with `tag`.

Ownership, shares and tags are never evidence: the certificate and the signed PDF don't mention them.

## How contacts are kept

Every envelope adds each of its signers to the organization's contacts, one per email address (compared
case-insensitively), or refreshes the one there: the name is the envelope's, and its title and company (`onBehalfOf`)
replace the contact's when the envelope gives them. A retried send counts once. Members also add, change and delete
contacts, in Esign's **Contacts** page or through the API above.

A contact only helps fill in a signer: it is never evidence. An envelope keeps the name and email it was sent with,
whatever happens to the contact later, and deleting a contact deletes no envelope. The next envelope that names them adds
them again.

## Examples

These examples use synthetic values. Replace the client id and secret with your OAuth client's.

### Get a token

```bash
TOKEN=$(curl -s https://insulinapps.com/oauth/token \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d grant_type=client_credentials \
  -d resource=https://esign.insulinapps.com | jq -r .access_token)
```

Tokens last an hour. Ask for a new one when it expires.

### Upload a template

```bash
curl -s https://esign.insulinapps.com/api/templates \
  -H "Authorization: Bearer $TOKEN" \
  -F file=@./partnership-agreement.pdf \
  -F 'roles=["partner","seller"]'
```

```json
{ "id": "3f0c8a5e-0d7b-4b7e-9a51-2f6d0c1e7a90", "metadata": {}, "roles": ["partner", "seller"] }
```

### Upload a template with its fields

With `fields.json` holding the fields placed on it (see [Placed fields sent with a template](#placed-fields-sent-with-a-template)):

```json
[
  { "id": "optionee-sig", "type": "Signature", "role": "optionee", "page": 2, "required": true, "rect": { "x": 0.1, "y": 0.7, "width": 0.245, "height": 0.043 } },
  { "id": "optionee-date", "type": "Date signed", "role": "optionee", "page": 2, "required": true, "rect": { "x": 0.1, "y": 0.76, "width": 0.245, "height": 0.043 } },
  { "id": "company-sig", "type": "Signature", "role": "company", "page": 2, "required": true, "rect": { "x": 0.55, "y": 0.85, "width": 0.245, "height": 0.043 } }
]
```

```bash
curl -s https://esign.insulinapps.com/api/templates \
  -H "Authorization: Bearer $TOKEN" \
  -F file=@./notice-of-grant.pdf \
  -F 'roles=["optionee","company"]' \
  -F 'fields=<./fields.json'
```

`<` sends the file's contents as the field's value; `@` would send it as a file, which is refused. The answer has the
fields as stored: `{"id": "…", "metadata": {}, "roles": ["optionee", "company"], "defaultSigners": {}, "tags": [],
"changes": null, "fields": [...]}`.

### Send it

```bash
curl -s https://esign.insulinapps.com/api/envelopes \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d @envelope.json
```

with `envelope.json`:

```json
{
  "templateId": "3f0c8a5e-0d7b-4b7e-9a51-2f6d0c1e7a90",
  "documentName": "Partnership agreement",
  "documentVersion": { "label": "v2" },
  "sender": { "name": "Jordan Lee", "organization": "Example Ventures LLC" },
  "recipients": [
    { "role": "partner", "name": "Avery Patel", "email": "avery.patel@example.com" },
    {
      "role": "seller",
      "name": "Sam Rivera",
      "email": "sam.rivera@example.com",
      "title": "Chief Executive Officer",
      "onBehalfOf": "Bluebird Parts Inc.",
      "afterSigning": ["Our team countersigns within two business days."]
    }
  ]
}
```

Keep the `Idempotency-Key` you used: if the response is lost, send the same request with the same key to get the same
envelope back.

### Follow it

```bash
curl -s https://esign.insulinapps.com/api/envelopes/$ENVELOPE_ID -H "Authorization: Bearer $TOKEN"
curl -s https://esign.insulinapps.com/api/envelopes/$ENVELOPE_ID/audit -H "Authorization: Bearer $TOKEN"
```

When the status is `COMPLETED`, download the signed PDF with its certificate:

```bash
curl -s -o signed-with-certificate.pdf \
  https://esign.insulinapps.com/api/envelopes/$ENVELOPE_ID/delivery-pdf -H "Authorization: Bearer $TOKEN"
```

### From an AI agent

An agent connected over MCP uses the platform's tools with the same endpoints: `whoami` to see its role, `endpoints` to
read the catalog, `read` for a `GET` and `change` for a `POST`, with an optional `idempotencyKey`. For example, to send an
envelope, the agent calls `change` with:

```json
{
  "method": "POST",
  "path": "/api/envelopes",
  "idempotencyKey": "send-partnership-agreement-v2-0001",
  "body": {
    "templateId": "3f0c8a5e-0d7b-4b7e-9a51-2f6d0c1e7a90",
    "recipients": [
      { "role": "partner", "name": "Avery Patel", "email": "avery.patel@example.com" },
      { "role": "seller", "name": "Sam Rivera", "email": "sam.rivera@example.com" }
    ]
  }
}
```

The MCP tools send JSON only, so an agent can't upload a PDF; it sends envelopes from templates people or OAuth
clients uploaded.

## Embed the signing page

A host product shows the signing page inside its own pages:

1. When it is a signer's turn (their task is `ACTIVE`), the host's backend calls
   `POST /api/envelopes/{id}/tasks/{taskId}/recipient-view` with
   `{"signedInEmail": "…", "allowedParentOrigin": "https://app.example.com"}`: the email of the account signed in to the
   host, and the origin of the host page that will frame the signing page. It gets `{code, url}`.
2. The host frames `url`, which is `https://esign.insulinapps.com/sign?host=HOST_ORIGIN#code=CODE`. The code stays in
   the fragment, which browsers never send; never log it.
3. The page exchanges the code for a 15-minute session, takes the signer through review, the emailed code and signing,
   and posts `esign.signing.finished` (`signed` or `declined`) or `esign.signing.cancel` to the host.
4. The host treats the message as a prompt and reads the envelope's status with `GET /api/envelopes/{id}`.

Rules:

- The code works once, within two minutes, only for that signer and while their task is active.
- Only for your signers (`delivery` `host`), and only when `signedInEmail` is the signer's email, compared without
  regard to case: otherwise `422 signed_in_email_required` or `403 signer_mismatch`. Esign records the account it
  checked, and the certificate shows it. This holds for every caller, a member in the browser included: Esign's own
  console opens no signer's page.
- The code is bound to `allowedParentOrigin` (https; anything else answers `422 invalid_parent_origin`). There is no
  list of origins to register: only that origin may frame the page, which refuses to start in a frame from any other
  origin, or in one that hides its origin, and posts its messages to that origin only. Without `allowedParentOrigin`
  the page opens only on its own, never in a frame.
- `hostAuthentication` (`{method, provider?, domain?, signedInAt?}`, `method` an upper-case word such as `SSO`) tells
  Esign how the host signed the signer in. Esign can't check it; it shows it to the signer and records it as the
  host's statement.
- The code that confirms the signer always goes to their own email address.

To embed the field editor instead, see [Templates and fields](/docs/esign/templates#embed-the-editor-in-a-host-product).

## Public endpoints

The signing page, the copy page and the editor call these themselves. They take a one-time code or a page session, never
a platform identity, and the platform forwards them without one. They are listed so you know what exists; a host never
calls them directly.

| Endpoint | Used by | What it does |
| --- | --- | --- |
| `POST /api/public/page-sessions/exchange` | Signing page | Exchanges the one-time code for a page session. |
| `POST /api/public/signing/invitation` | Signing page | Exchanges an invitation link's token for a one-time code. |
| `GET /api/public/signing/current` | Signing page | The document's details, fields, disclosure and intent statement, and whether the code is verified. |
| `GET /api/public/signing/pdf` | Signing page | The PDF to sign. |
| `POST /api/public/signing/page-views` | Signing page | Records the pages the signer viewed. |
| `POST /api/public/signing/otp` | Signing page | Sends the 6-digit code to the signer's email. |
| `POST /api/public/signing/otp/verify` | Signing page | Checks the code. |
| `POST /api/public/signing/preview` | Signing page | Renders a field's preview image on the server. |
| `POST /api/public/signing/decline` | Signing page | Declines, with a reason. |
| `POST /api/public/signing/sign` | Signing page | Records the signature. Answers 202 `{id, everyoneSigned, copyByEmail}`: whether nobody else is left to sign, and whether Esign emails the signer the completed copy. |
| `POST /api/public/copies/open` | Copy page | Downloads a signer's copy, once, within 30 days. |
| `POST /api/public/editor/exchange`, `GET /api/public/editor/current`, `GET /api/public/editor/pdf`, `POST /api/public/editor/save` | Field editor | The editor's session, its source PDF, and its save: drafts (`draft=true`) as often as needed, then one save as ready. |
| `GET /api/health` | Anyone | `{"status": "ok", "service": "esign"}`. |

The platform limits requests to these paths per IP address, and those that change something (code exchanges, sends and
checks) more strictly.
