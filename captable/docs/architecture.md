# Architecture

How Cap Table works, for developers. For the rules to follow when changing it, see [AGENTS.md](../AGENTS.md); for the
database, its migrations and triggers, see [src/app/db/README.md](../src/app/db/README.md).

- [At a glance](#at-a-glance)
- [Request path](#request-path)
- [Identity and roles](#identity-and-roles)
- [Database](#database)
- [The ledger](#the-ledger)
- [Exact decimals and dates](#exact-decimals-and-dates)
- [Documents](#documents)
- [The import](#the-import)
- [What the platform doesn't provide](#what-the-platform-doesnt-provide)
- [E-signature](#e-signature)
- [Frontend](#frontend)
- [Tests](#tests)
- [Source layout](#source-layout)

## At a glance

- **One npm package** (`captable/`) on the Insulin app template: a Vite + React single-page app and a Nitro server in
  the same project, with one `package-lock.json` and no workspaces.
- **Production:** an ordinary Cloudflare Worker built by Nitro's `cloudflare_module` preset, with static assets and one
  D1 database bound as `DB`. The platform builds and deploys it; the app carries no Wrangler config.
- **Preview and local development:** the Vite dev server (`npm run dev`, port 3000) with a D1-compatible SQLite file
  (`src/local-d1.ts` over `node:sqlite`). In the AppBuilder it runs in a browser-hosted Node runtime.
- **Shared code:** zod contracts and the cap table engine live in `src/app/shared/` and are imported as `#shared`
  (namespaces `api`, `engine`, `ocf`) by the server, the React app and the import core alike. The engine is pure
  TypeScript with no I/O, so the browser can preview exactly what the server will compute.
- **The source of truth is an append-only ledger.** Positions, vesting, deadlines and the cap table are computed by
  replaying it; nothing that describes holdings is stored twice.

## Request path

```
browser (inside the console's iframe)
  │  /api/**                                        everything else: static assets (the SPA)
  ▼
Nitro route  src/api.ts
  │  withSuger(handleAppRequest, { database: openAppD1 })   the platform's own /api/__suger/* routes
  ▼
src/app/server/router.ts   handleAppRequest(request)       opens D1, calls the Hono app
  ▼
src/app/server/app.ts      createApp()                     middleware, then the route families
```

1. In the console access mode, the platform's entry Worker authenticates the user, checks their organization membership
   and their role on the app, and only then forwards the request to the app's Worker.
2. Nitro sends every `/api/**` request to `src/api.ts`. `withSuger` (from `@fours/app/server`) answers the platform's own
   routes and passes the rest to `handleAppRequest`.
3. `handleAppRequest` opens the database with `openAppD1()` from `#platform` (the Worker's `DB` binding, or the local
   file) and hands the request to the Hono app.
4. The middleware, in order: security headers; `GET /api/health`, which needs no identity, and `POST /api/scheduled`, the
   platform's tick, which must carry none (see [The tick](#the-tick)); a one-time file link for an AI agent,
   `/api/transfers/:id` (`routes/transfers.ts`), on Cap Table's one public path, which carries only its token and sends
   the call it stands for through the app again as the person who asked for it, their role from member status; outside the dev
   server, a same-origin check on state-changing requests (the AppBuilder preview relays requests from another origin,
   so the dev server skips it); the identity (below), which answers 401 without one and refuses changes from someone
   who records changes but whose profile has no e-mail address; then the access each route family needs; then the
   route guard (`middleware/route-guard.ts`), which finds the request's route in the route table and refuses an
   app-admin-only route to anyone else, and what stays in a browser to every other channel (below). While an app admin
   has frozen the company it also refuses every change but a few (see [The incident freeze](#the-incident-freeze)).
5. Route families:
   - `/api/me`: who the caller is, their console role, effective permissions, access and how the request arrived
     (browser, MCP or API), whether this is the preview identity, the company (or `null` before the first-run setup) and
     the stakeholders the caller holds equity as;
   - `/api/catalog`: the endpoints the caller's access allows, with their query and body JSON Schemas and whether they
     need an `Idempotency-Key`, generated from the route table for AI agents and API clients (the hosting platform's MCP
     `endpoints` tool shows it);
   - `/api/orgs`: `POST` is the first-run setup; `GET` returns the one company;
   - `/api/orgs/:orgId/...`: the admin workspace: reads, ledger commands, stakeholders, valuations, documents, payment
     instructions, reports and `POST /api/orgs/:orgId/process-due`. Reads need any admin access; writes need `admin_rw`.
     The System page's `GET /api/orgs/:orgId/system`, the freeze's `POST /api/orgs/:orgId/kill-switches` and the
     approved staff list's `GET` and `POST /api/orgs/:orgId/approved-staff` are an app admin's only;
   - `/api/portal/...`: the holder view, answering only for the caller's own stakeholders;
   - `/api/admin/...`: tools for those who record changes; today `POST /api/admin/orgs/:orgId/verify-ledger`;
   - the import's routes (see [The import](#the-import)).

Errors are JSON. Mutating requests carry an `Idempotency-Key`; ledger commands also carry the ledger sequence and diff
hash they were reviewed against (see [Commands](#commands)).

## Identity and roles

- **Identity comes from the console.** `getCurrentUser(request)` from `@fours/app/server` returns
  `{ userId, organizationId, appId, role, email, name }` (e-mail and name may be null), or `null`. The app has no login
  of its own: no sessions, cookies or passwords. Console user ids are opaque strings of 3–80 characters; a request with
  an id outside that bound has no identity.
- **The signed-in address is folded once.** `resolveCurrentIdentity` (`src/app/server/lib/identity.ts`) trims and
  lower-cases the e-mail address in JavaScript, and that one value is the request's: holder matching, the self-dealing
  guard, `/api/me`'s `ownStakeholderIds`, signing, a holder's tax id, the address audit rows record, the mail that
  names the person and an Esign envelope's sender. Stored addresses are lower-cased in JavaScript too, so every SQL match compares two folded
  addresses; SQLite's `lower()` folds ASCII only, so on its own it would miss `IDA@BÜCHER.TEST` against
  `ida@bücher.test`. The Insulin Apps gateway already sends the address lower-cased; another sender, such as the
  Insulin console, may not. Nothing else is done to it (no punycode, no Unicode normalization), and an address of spaces
  alone is no address.
- **What the hosting platform adds** is read by `readPlatformGrant` in `src/app/server/lib/identity.ts`, which with
  `isScheduleTick` there is the only code that reads identity headers directly. A request marked
  `x-suger-access-via: schedule` (the platform's tick) has no identity on any route, not even the preview's. `x-suger-app-permissions` (space-separated permission keys) narrows the role:
  the effective permissions are the role's own intersected with the header, so a forged header can only take access
  away. `x-suger-access-via` is `browser`, `mcp` (an AI agent) or `api` (an API client with its own credentials). The
  Insulin console sends neither: the role's full set, in the browser. Behind insulinapps.com, org owners arrive as
  `ADMIN`; for MCP and API calls the platform sets `Origin` and `Sec-Fetch-Site: same-origin` itself, so the same-origin
  check applies unchanged.
- **The preview identity.** With no console user and `import.meta.env.DEV` true (the Vite dev server: local
  `npm run dev` and the AppBuilder preview), the app acts as a fixed "Preview admin" with role `OWNER` and the address
  `preview@example.test`, and `/api/me` reports `preview: true` (the web app shows a "Preview mode" strip). Server tests
  turn the fallback off by declaring the console access mode in the environment. A production build has no such
  fallback: without a console user every app route under `/api` except the health check answers 401 with
  `{ "error": "Open this app from the Insulin console" }`, and the page says the same (for example when the app is
  published with public access).
- **A `users` row per console user** (id = the console user id) is upserted on each request, so audit rows and
  `created_by` columns point at a real row. The e-mail is stored the first time (an invalid one as `NULL`) and never
  rewritten; the display name is kept current.
- **Roles and permissions.** Access follows three permissions, declared for the platform in `package.json`
  (`insulin.permissions`, each with the least built-in role that has it) and in code as `api.PERMISSIONS` (a test keeps
  them equal):

  | Permission | Access | Can |
  |---|---|---|
  | `captable.manage` | `admin_rw` | read and write everything in the company |
  | `captable.view` (without `captable.manage`) | `admin_ro`, with personal data | read everything, change nothing; EIN, bank details and Pulley ids masked |
  | `portfolio.view` (alone) | holder | the holder view of their own stakeholders, if any |

  `OWNER`, `ADMIN` and `EDITOR` have all three; `USER` and `VIEWER` have `portfolio.view`. A custom role is a role
  narrowed by the platform's permissions header. Someone with admin access who keeps `portfolio.view` is matched as a
  holder too, by the same rules ("My portfolio"). `/api/me`'s `ownStakeholderIds` lists, for an admin, every record the
  self-dealing guard refuses them (a live address or admin link of theirs, and its merge group), which the app uses to
  hide write affordances; a holder match alone isn't the test, as the holder window can end one. Every write needs `captable.manage` (`auth.fullAccess`), and the EIN is shown whole only to `admin_rw`.
- **App admins.** `ADMIN` (or `OWNER`) with `captable.manage` is an app admin (`api.isAppAdmin`, `auth.appAdmin`,
  `/api/me`'s `appAdmin`): organization owners and admins, and people given Cap Table's Admin role. No permission is
  declared at `ADMIN` level, so a custom role never arrives as one. Routes and commands marked `adminOnly` in the route
  table (reversals, merges, deadline extensions, plan terms, cancelling a scheduled termination, admin links, payment
  instructions, confirming an expiry run) answer 403 to anyone else, and the catalog lists them only for app admins.
  Pricing a grant on counsel's memo without a presumptively valid 409A, a repurchase past its deadline, and an exercise
  past the option's exercise deadline (a late exercise, with its reason in `lateExercise`, the audit record and
  `x_late_exercise`) are an app admin's too (`override.role` `app_admin`), and so is turning on automatic expiry: a
  `PATCH` of the company that moves `settings.expiry.mode` to `automatic` answers 403 to anyone else, while anyone who
  records changes may move it back to `report_only` (Expiry runs → **Switch to report-only**). Changing the company's
  e-mail domains or holder window (`settings.access`) is an app admin's too; the first-run setup doesn't take them. So
  is a change of a stakeholder's `portalAccess` (403 to anyone else; sending the current value is allowed), while
  anyone who records changes may set `outsideCounsel`.
- **What stays in a browser.** A request whose `x-suger-access-via` isn't `browser` (an AI agent, an API client, or a
  channel added later) is refused the routes in `api.BROWSER_ONLY_ROUTES` (admin links, stakeholder e-mail addresses,
  marking an agreement executed, payment instructions, signatories) and the body fields in `api.BROWSER_ONLY_FIELDS` (sign-in
  e-mails and outside counsel on a new stakeholder, portal access and outside counsel on an edit, the company's e-mail
  domains and holder window (`settings.access`) on a company edit, a leaver's future
  sign-in e-mail and a disability attestation, an ISO's attestations and an executed agreement on a grant), each with
  its reason. The guard reads a copy of the body, so the handler still reads it. The catalog never lists those routes.
- **Organization roles.** `x-suger-org-role` (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`, or `APPS` for access to specific
  apps only) is read only when the deploy sets `SUGER_TRUST_ORG_ROLE` to `true`, and never for an API client. It gives
  no powers here: an organization Owner or Admin already arrives as app `ADMIN`, an Editor as `EDITOR` and a Viewer as
  `VIEWER`. Cap Table records it for the approved-staff check, because everyone with an organization role sees the
  organization's people page, which lists the holders. A missing or unknown value keeps the role already recorded.
- **People seen, and the approved staff list** (`lib/access/members.ts`, `lib/access/approved-staff.ts`). Each request
  by a person with staff access (app `ADMIN` or `EDITOR`, or an organization role) upserts their `seen_members` row in
  their company, at most hourly unless their roles, address or name changed; a request by anyone else keeps an existing
  row's roles current. The platform's member events and member status keep the rows current between visits (see
  [The tick](#the-tick)); a row an event made has no address until the person's first request. Each company may keep
  an approved staff list, an app admin's, saved in a browser (allowed while frozen), keyed by e-mail: the most each
  person may hold, as a Cap Table role and an organization role or none. The check is off until the list is first
  saved (`approved_staff_lists`, whose version guards two admins saving at once). A person's id is bound to their entry
  on their first request that carries both, after which the entry matches that id only. Someone seen with staff access
  who isn't on the list, or holds more than their entry allows, is listed under *Needs attention*
  (`UNAPPROVED_ACCESS`), and each app admin seen gets one "access changed" notice per change of that person's access
  (`seen_members.access_changed_at`): checked after each request or event that changed their roles or entry, never for
  the save itself. Someone seen only through an event is checked from their first request. The check detects an
  unapproved grant; it can't prevent one, because the platform owns roles. Addresses are matched exactly as the
  platform sends them, trimmed and lowercased, internationalized ones included (`ida@bücher.test`, never converted to
  its punycode spelling, which is another address): entries and the notice's person are checked with
  `api.platformEmailSchema`, the gateway's own rule, while holders' and contacts' addresses keep `api.emailSchema`. The
  admins it goes to pass the outbox's recipient check, as all mail does; one it refuses is skipped ([Mail](#mail)).
  The list's dialog also refuses a typed address holding an invisible character (`Cf` or default-ignorable, except the
  zero-width joiners some domains need) unless it is someone seen's or already listed: the server takes it as sent.
  The notice writes out each invisible format character in the address (`[U+202E]`). A failed check never fails the
  person's request or stops the tick's other people: it is logged by its error class alone
  (`approved_staff_check_failed`), and the next change to their row checks again under the same dedupe key.
- **Holder matching.** The console e-mail is compared, case-insensitively, with the live stakeholder e-mails that sign in
  now (`lib/access/stakeholder-email.ts`, one rule for matching, the reads, the e-mail routes and the merge check): a
  `purpose` of `sign_in` or `both`, of any kind (NULL, on rows from before purposes, reads as `both` on a `self` row and
  `notices` on any other, so those match as they did); a `usable_from` that has passed (a recovery address waits 24
  hours unless an app admin waives it); and, for an address in one of the company's e-mail domains, only an
  individual's own (`self`) row. One address can match several stakeholders; the holder view shows each of them.
  While the company has domains, an individual keeps one company and one personal `self` address: the e-mail routes
  refuse a second (with a batch assertion against a concurrent add), a change keeps the type, and a merge that would
  leave two is blocked (`duplicate_email_type`). Outside counsel never have a company address as their own
  (`OUTSIDE_COUNSEL_COMPANY_ADDRESS`).
- **Holder access** (`lib/access/holder-window.ts`, one rule for matching, the stakeholder reads' `portalState` and the
  dashboard). A matched record opens the holder view only while the company's rules allow, checked in this order:
  `portal_access` `closed` never; the company's holder view switch (`settings.holderView.off`, set only through
  `kill-switches` with `holderViewOff`) off for everyone; outside counsel (`outside_counsel`) only while they hold
  vested shares or vested ISO or NSO options, whatever else is set, and never `open` (`OUTSIDE_COUNSEL_CANNOT_FORCE_OPEN`);
  `portal_access` `open`, or the holder window off (`settings.access.holderWindow`, false unless turned on, and false
  for a company saved before it existed), always; otherwise while a security is outstanding and until April 30 of the
  year after the last one ended. Matching replays the ledger as of the company's today only when a matched record needs
  it (counsel, or `auto` with the window on); a replay that fails denies those records. The dashboard's
  `ACCESS_EXPIRING` counts `auto`, non-counsel, live holders with an address that signs in now whose window ends within
  30 days, while the window and the holder view are on. Admins are matched by the same rules; Preview as
  stakeholder ignores them. `/api/me`'s `portal.holderViewOff` tells anyone with `portfolio.view` that the company's
  holder view is off, so the no-access page can say so.
- **First visits** (`portal_visits`). The portfolio posts `POST /api/portal/orgs/:orgId/visits` (browser only, allowed
  while frozen) once per page load: the first for a person and company inserts the row (user, address, time and the
  privacy notice designated then, if it's a published company resource) and answers that notice, which the portal
  shows once; any later one answers `firstVisit: false`.
- **Termination hand-over** (`planHandover` in `ledger/commands/terminate.ts`). While the company has e-mail domains,
  an individual's company `self` address is removed (as the recording admin, or the one who scheduled it) when the
  termination takes effect, with `stakeholder_email.removed` audited for reason `termination`. `futureAccessEmail`
  (browser only) is added as a `self`/`both` address, inheriting the latest `invited_at`, in the same batch, or at
  once by `schedule-termination`, guarded by a batch assertion that no such address (or, with domains, no personal one)
  appeared since the plan. Refused: a company address (`FUTURE_ACCESS_EMAIL_IS_COMPANY`), a second personal one
  (`SECOND_PERSONAL_EMAIL`), an institution (400). `NO_PERSONAL_SIGN_IN_EMAIL` warns only when the removed company
  address would be the last that signs in. Each change queues `holder.email_changed` to every live address and the
  added one; the exit summary still reaches the removed company address and the added one.
- **Signatories** (`routes/signatories.ts`): an app admin adds an officer (`org_signatories`, with `email`, the address
  e-signing sends the company's signing link to) or changes one, imported ones too, with the version read (409
  `stale_version`); each write is audited (`signatory.created`, `signatory.updated` with the fields changed). Who signs
  is decided by these rows: an active one with an e-mail address.
- **Access column and invitations.** Each stakeholder's `access` is worked out on read from Cap Table's own data:
  `closed` when the company's rules keep the view closed (`closed_by_admin`, `outside_window`,
  `counsel_nothing_vested`); else `no_sign_in_email`; else `signed_in` when a live sign-in address is in a
  `portal_visits` or `seen_members` row that hasn't left; else `invited` (the latest `stakeholder_emails.invited_at` over
  live sign-in addresses) or `not_invited`. `signInLostAt`, outside `closed` and `signed_in`, is the latest `left_at` of
  those rows at any of the holder's sign-in addresses, live or removed (a leaver's company address): *Needs attention*
  counts these holders (`SIGN_IN_LOST`). The platform sends invitations, so `POST …/stakeholders/invitations` (browser
  only, never on the admin's own record) only sets `invited_at` on the picked holders' live sign-in addresses, audits
  `stakeholder.invited` per holder, and answers the addresses to invite on the platform's People page; it skips
  `closed` and `no_sign_in_email` holders, naming them.
- **Self-dealing guard.** Someone who records changes can't change a stakeholder linked to them, through an admin link
  (`admin_stakeholder_links`) or because their console e-mail is on that stakeholder (or on another record of its merge
  group): no ledger command touching it, no edit of the record (portal access included), no e-mail address added or
  removed, and no document uploaded, linked, edited, shown or hidden when it is, or would be, linked to it. Nobody adds a
  stakeholder, or an address on one, that carries their own e-mail address, and nobody removes their own admin link.
  Each refusal (403 `self_dealing`) is audited as `access.denied`. An admin link takes the address exactly as the
  platform sends it, trimmed and lowercased, internationalized ones included (`api.platformEmailSchema`), and the guard
  matches it as stored, never converted to punycode or normalized: `ida@bücher.test` and `ida@xn--bcher-kva.test` are
  two different addresses.
- **Migration-only document kinds.** `IMPORT_ARCHIVE` and `RECONCILIATION_REPORT` documents come only from an import:
  an upload of either kind, and a `PATCH` to or from one, answers 403 and is audited (`migration_only_kind`).
- **Audit details.** An edit of the company or of a stakeholder records each field that moved with its before and after
  values (`details.fields`, `{field: {from, to}}`). Personal values aren't copied into the audit log: a stakeholder's
  names, address, phone, country, ids, hire date and comments record only whether they are set (`"set"` or null), and
  the company's EIN, address and contact are named in `details.redactedFields`. An event with no `details.summary` reads
  as its action's label (`api.AUDIT_ACTION_LABELS`, which covers every action an imported company's history carries),
  else as the action's name in words.
- **Sealed values.** Credentials and tax ids that Cap Table keeps are sealed with `lib/seal.ts`: AES-256-GCM under a key
  derived (HKDF-SHA256) from the platform secret `CAPTABLE_SEAL_KEY` for each use (`esign-client`, `esign-token`,
  `tax-id`), with the use and the company id as additional data, so a value opens only for the use and company it was
  sealed for. The secret is a key ring, `v<n>:<base64 32-byte key>` entries separated by commas; new values use the
  highest version, and each sealed value stores its version and the key's fingerprint. A value that can't be opened (its
  version missing from the ring, a different key under that version, or a failed decryption) is an error, never an
  empty value: the app admins get a system alert once a company-local day, and *Needs attention* says so. A ring that is
  missing or malformed opens and seals nothing; housekeeping alerts the companies that keep a sealed value, once a day.
  To rotate, add a higher version: housekeeping re-seals the older secrets to it (`lib/sealed-values.ts`, 20 a tick),
  never one it can't open, each write applying only while the row still holds what it read, and drops tokens sealed
  under an older version. **Company › System** shows how many values each version holds in every company; remove the
  old version once it holds none.
- **One company per Insulin organization.** `orgs.console_organization_id` stores the opaque organization id from the
  console identity. A company is `active`, `importing` or `archived`. Separate partial unique indexes allow at most one
  active company and at most one in-flight importing company for each console organization, while the final import
  batch can atomically archive the empty active company and activate its replacement. Every access resolution and
  holder match filters by that owner and by `active`; import runs,
  idempotency receipts, staged upload chunks and pre-company audit events carry the same owner. Companies and related
  rows created before this change belong to no Insulin organization and are not shown; there is no adoption rule. The
  first-run setup (`POST /api/orgs`) creates the caller's company, ledger head and audit row in one batch; an import
  creates it instead (see [The import](#the-import)). Setup is refused while that organization has a live import; an
  import whose ten-minute attempt lease has expired is treated as dead and does not block setup. Once more than one
  organization uses a deployment, rolling the app back below this version is unsafe because older code does not scope
  company access by console organization.
- **Holder responses are allowlisted.** Portal routes are separate handlers that query only the caller's matched
  stakeholders and answer with the allowlist schemas in `src/app/shared/api/portal/`: no cap table, no other holders, no
  fully diluted percentages. Tests compare the responses against the allowlist recursively.

## Database

[src/app/db/README.md](../src/app/db/README.md) is the reference; in short:

- **One SQLite database:** Cloudflare D1 in production; in the preview and locally, `src/local-d1.ts`, the same interface
  over `node:sqlite` and `.suger/data/app.sqlite`.
- **Schema:** `src/app/db/schema.ts`, Drizzle's SQLite dialect. `getDatabase()` (`src/app/db/client.ts`) gives a
  Drizzle client.
- **Migrations:** `0000_init.sql` and later additive migrations are generated by drizzle-kit 0.31.11 and committed with
  their `meta/` journal. `0001_ledger_triggers.sql` is the custom migration that holds what Drizzle can't express: the
  `transaction_types` seed and the triggers. Every statement in it can run again, because a publish that fails midway
  re-runs the migration from its start. Publishing runs `drizzle-kit generate` again and refuses the app if it would
  write anything, then applies pending migrations to D1 before the new Worker serves traffic. The preview applies them
  when the database opens and whenever the journal changes.
- **The triggers** make the ledger tables append-only, chain each transaction to the previous one, let a command claim
  only the next sequence numbers, allow only legal state transitions on workflow rows, require `version = old + 1` on
  every update of a versioned row, and keep records such as document bytes, certificates, valuations and audit events
  immutable. Audit events and expiry runs exposed to a company use per-company sequence ids, and insert triggers refuse
  a company row without one.
- **Additive changes only on tables with triggers.** For many changes, drizzle-kit rebuilds a SQLite table (create a copy,
  copy the rows, drop the original, rename), and dropping the original drops its triggers. `npm run build` runs
  `scripts/check-ledger-triggers.mjs` first: it replays every migration on an empty in-memory database and stops the
  build if a statement fails, a chunk holds more or less than one statement, or a trigger goes missing without an
  explicit `DROP TRIGGER`.
- **No STRICT tables** (a platform rule). Decimal columns are `TEXT` with a canonical-decimal `CHECK`; business rows carry
  `org_id`, and children reference parents through composite foreign keys on `(org_id, id)`, so a row can't point at
  another company's data.
- **No SQL transactions.** D1 has no interactive transactions, so there is no `db.transaction()`, `BEGIN` or `COMMIT`. An
  atomic write is one D1 `batch()`: D1 runs a batch as a single transaction, and any failing statement (a constraint, a
  trigger's `RAISE`, a guarded assertion) rolls back all of it.
- **Raw SQL for the ledger.** The ledger writer uses prepared statements on the D1 binding rather than Drizzle, because it
  needs a precise statement order inside one batch and relies on triggers for its preconditions.

## The ledger

### Tables

| Table | Holds |
|---|---|
| `transactions` | The record: one row per fact, typed (OCF `TX_*` types or the app's documented `X_*` extensions), with a legal effective date, a canonical JSON payload and its SHA-256, the actor and source, and a per-company hash chain. Append-only. |
| `commands` | One row per write that changes holdings, claiming a contiguous range of sequence numbers and declaring how many transactions it writes. |
| `securities` | A thin identity row per lot (family, subtype, holder, class, plan, display ID, parent), written once by the command that creates it. A transfer creates new lots; a lot's holder never changes. |
| `command_dependencies` | Causal edges between commands: `consumes_security`, `relies_on_deadline`, `relies_on_terms`. |
| `idempotency_keys` | One receipt per mutating request, with the request's hash and the stored response. |
| `ledger_heads` | The company's latest sequence number and chain hash; only a trigger moves it. |

Everything that can change a number for some date (authorized shares, pool sizes, plan rules, vesting, a termination, a
deadline extension, a leave of absence, execution status) is either a ledger fact or an immutable row referenced by its
hash. Everything else is descriptive reference data (names, contact details, settings): versioned and audited, and
changing it never changes a number.

### Commands

Every change to holdings is a command, `POST /api/orgs/:orgId/commands/<name>`; the list, with each command's access,
transaction types, violations and warnings, is `COMMANDS` in `src/app/shared/api/commands.ts`. The web app offers all of
them except `set-plan-terms`, which has no screen. The system commands `apply-scheduled-termination` and
`expire-securities` run when due items are processed.

1. **Authorize:** the role, the self-dealing guard, the same-origin check, zod validation of the body.
2. **Idempotency:** a receipt is unique per (scope, actor, route, key). A retry with the same body returns the stored
   response; the same key with a different body is a 409.
3. **Load** the ledger head, the company's transactions and the reference rows (or the cached replay).
4. **Engine:** `apply` builds the new transactions (canonical payloads, hashes, the chain from the head) and their
   dependencies, then replays the whole ledger with them at their effective dates, which catches back-dated conflicts. It
   returns violations, which block, and warnings, which the request must acknowledge.
5. **Freshness:** the review screen first calls the command with `?dryRun=true` and gets the diff and its hash. The real
   call sends `expectedLedgerSeq` and `expectedDiffSha256`; if the ledger moved or the diff changed, it gets 409
   `state_changed` and the user reviews again.
6. **One D1 batch,** in order: receipt; command (claims its sequence numbers); new security identities; transactions
   (chained); dependencies; workflow transitions; document links; audit; and the seal, which asserts that the command
   wrote exactly the transactions it declared (and that a reversal covers its whole target). Any failure rolls back the
   whole batch; the server maps the failure to a 409 (`stale_ledger`, `idempotency_key_reused`, `dependents_exist`,
   `state_changed`) and the client refetches and retries with the same key.

### Concurrency without locks

- **Sequence and chain:** a trigger lets a command claim only `head + 1`, and each transaction must have `seq = head + 1`
  and `prev_hash` equal to the head's hash. Of two writers on the same head, one batch wins and the other rolls back whole.
- **Versioned rows:** workflow and reference rows carry `version`, and a trigger requires every update to set
  `version = old + 1`. Writers update by id with the version they read plus one, so a concurrent change aborts the batch
  instead of being lost.
- **Guarded statements:** where no natural update carries a precondition, the batch includes
  `INSERT INTO batch_assertions (ok) SELECT <condition>`: a false condition raises and rolls the batch back; a true one
  stores nothing.
- Never infer a race's outcome from D1's `meta.changes`: it counts rows written by triggers too.

### Replay

- `engine.replay(reference, transactions, { asOf, asKnownAt })` orders transactions by effective date, then sequence;
  skips reversed transactions; applies opening balances; and checks the invariants as it goes: no lot ever negative,
  class outstanding within authorized, new grants within plan availability, exercises within the vested and unexercised
  quantity, conservation on transfers, dates in order, quantities positive.
- `asOf` filters by effective date (the cap table on a given day); `asKnownAt` filters by sequence (what the cap table said
  at a given point in the ledger, before later corrections).
- `engine.computeMetrics` derives issued and outstanding, fully diluted, plan used, available and retired, per-holder and
  per-security numbers. Other modules compute vesting (`vesting.ts`), exercise deadlines and expiry (`deadlines.ts`), the
  ISO $100,000 split (`iso.ts`), the return-to-pool rules (`plan-rules.ts`) and 409A status (`valuations.ts`).
- **Cache:** the server keeps replayed states in memory (`src/app/server/lib/read/`), in a least-recently-used map bounded
  by estimated bytes, keyed by (company, ledger sequence, head hash, `ENGINE_VERSION`) plus a fingerprint of the reference
  rows. Writes always re-check the head inside their batch, so a stale cache can never produce a write. `ENGINE_VERSION`
  must be bumped by any change that can move a number for some ledger.

### Reversal

A correction reverses a whole command: `reverse-command` appends one `X_REVERSAL` per transaction of the target, newest
first, in one batch. Triggers ensure that a reversal belongs to a reverse command, that a command is reversed at most once
and never partly, that a reversal is never itself reversed, that a command can't be reversed while a command that depends
on it stands (`dependents_exist`), and that imported history (actor `import`) can't be reversed at all. The engine also
replays the ledger without the target and refuses if any invariant would break on any date. Replay skips reversed
transactions; as-known views from before the reversal still show them. Display IDs of reversed lots are never reused.

### Verification

`engine.verifyLedgerRows` checks a company's ledger from raw rows: every payload hashes to its stored SHA-256, the sequence
has no gaps, every chain link recomputes from the genesis and the head agrees with the last link, every command's seal and
every reversal's completeness hold, the replay keeps every invariant, and the recorded dependency edges match the ones
replay derives. Problems are reported by id and code only.

A company's verification (`lib/ledger/checks.ts`) adds two checks to the ledger's:

- **Checkpoints.** Each company-local day the tick writes a `ledger_checkpoints` row: the ledger's sequence and head hash,
  the last audit row id, and a SHA-256 over the audit rows written since the previous checkpoint (each row as canonical
  JSON, one per line). A verification checks the newest checkpoint and the next 30 after its cursor, wrapping around:
  the chain must still have that head at that sequence, and the audit rows must still hash to the digest. So a changed
  or deleted audit row, or a rewritten chain, is found within days.
- **Documents.** The next 5 stored documents after the cursor are read back from `document_blobs` and hashed: the bytes
  must match the document's SHA-256 and size.

Each verification is kept in `ledger_verifications` (`daily` from the tick, `on_demand` from the route), and the
cursor in `job_cursors`. A daily one that fails writes a `ledger.verification_failed` audit row (actor `system`) and
puts a "Ledger check" item in Needs attention until a later verification passes. Anyone who records changes runs it
on demand with `POST /api/admin/orgs/:orgId/verify-ledger`, and an app admin with **Verify now** on
**Company › System**, frozen or not.

### OCF alignment

Transaction types named `TX_*` are Open Cap Table Format v1.2.0 objects. Their payload keys are checked against the
vendored OCF schemas (`src/app/shared/ocf/`, see [NOTICE](../NOTICE)); the app's own additions use `x_`-prefixed keys.
`X_*` types are the app's documented extensions (stakeholder termination, leave and merge, plan and class terms, execution
status, security modification, reversal, correction, opening balance). The list in
`src/app/shared/engine/transaction-types.ts` mirrors the database's `transaction_types` seed, and a test compares them.

## Exact decimals and dates

- **Storage:** canonical decimal text: no sign, exponent, leading zeros or trailing fractional zeros; at most 12
  fractional digits and 40 characters. A `CHECK` enforces it on every decimal column.
- **Arithmetic:** `Dec` (`engine/decimal.ts`) is a BigInt mantissa with a scale and no fixed precision, so sums and
  products are exact. Division goes through `Rational` (`engine/rational.ts`, exact fractions for ratios and percentages)
  or through a division with an explicitly named rounding mode and scale. Rounding happens only at the display and export
  edge (`engine/format.ts`).
- **No floats:** amounts travel as strings in the API and in JSON payloads; JavaScript numbers are accepted only as safe
  integers, and canonical JSON refuses anything else.
- **No SQL arithmetic** on decimal text: no `SUM`, no comparison, no `ORDER BY` (as text, `'100' < '9'`).
- **Share unit:** each company has one (whole shares by default). It fixes how vesting and conversions round, and a
  trigger freezes it at the first transaction.
- **Dates:** legal dates are `YYYY-MM-DD` strings in the company's time zone, compared as strings and computed on day
  numbers (`engine/dates.ts`), never with `Date`. "Today" is the company's local date. Instants are epoch milliseconds.

## Documents

There is no object storage, so document bytes live in D1 (`src/app/server/lib/documents/`):

- **Upload:** the server checks the declared type against the file's magic bytes (PDF, PNG, JPEG, CSV, plain text, DOCX,
  XLSX), refuses anything over 10 MiB with a plain message, and computes the SHA-256. It writes the bytes as 256 KiB chunks
  into a staging table, `document_upload_chunks`, at most two chunks per batch. A final batch inserts the document's
  metadata, copies the staged chunks into `document_blobs`, asserts the chunk count and total length, deletes the staging
  rows, adds links and the audit row, and commits the idempotency receipt last. A failed upload leaves only staging rows,
  which nothing can see.
- **Download:** a bounded completeness check, then a stream that reads one chunk per pull. `HEAD` reads no bytes and
  writes no audit row; a document with missing bytes is a 404. A `GET` writes a download audit row.
- **Records:** the bytes are append-only; documents are never deleted, only archived or superseded by a new version.
  Holder visibility is enforced in the database: a document linked to two or more holders can't be visible to holders.
- **Housekeeping:** each tick deletes at most 500 staging rows older than a day (see [The tick](#the-tick)).
- **Limits:** raise the 10 MiB cap only after measuring near-cap uploads and downloads on a real D1 database; the local
  adapter can't reproduce D1's BLOB transport or the Worker's memory cost. The AppBuilder's data panel shows
  `document_blobs` rows with their bytes, another reason to keep chunks at 256 KiB.

### Stock certificates

A share lot's stock certificate is a document derived from the ledger, never a ledger fact or a stored number
(`src/app/server/lib/certificates/`):

- **When:** right after a command that issues share lots (`created.securityIds` of its result, after the answer through
  `waitUntil`, like the mail it writes), and otherwise the first time an admin (`GET /api/orgs/:orgId/securities/:id/certificate`)
  or the lot's holder (`GET /api/portal/orgs/:orgId/securities/:id/certificate`) asks for it. A lot holds one while it is
  issued, never retracted, shares, `OUTSTANDING` and positive in today's replay.
- **What:** `pdf.ts` draws it with pdf-lib's standard fonts from the company's legal name and jurisdiction, the lot's
  display ID (the certificate number), the holder's legal name (else display name), the outstanding shares in figures and
  words, the class (name, type, par value), the issue date, the first active signatories with `certificate_primary` and
  `certificate_secondary` (a line each, unsigned) and the lot's legends on a second page. The bytes depend only on that
  content.
- **Stored:** the PDF is staged, then one batch writes it as a frozen document (kind `CERTIFICATE`, source `generated`,
  not holder-visible) under an id that follows from the lot, its `CERTIFICATE` link to the lot, a `certificates` row
  (number, issue date, signatory and legend snapshots, `rendering_note` "Generated by Cap Table") when the lot has none,
  and a `certificate.generate` audit row. An imported record without a PDF keeps its row and gains the PDF by the link. A
  concurrent request that wrote it first wins, and the other answers with it. No migration: the tables are the ones the
  import already used.
- **Void:** worked out at read time, never written: an `ISSUED` certificate of a lot that no longer holds one reads
  `VOID` (`effectiveStatus`), so a reversal of the cancellation, repurchase or transfer makes it current again. Admins
  can still download a void one; the holder route refuses it (404), and the holder's share detail names it with
  `current: false`.
- **Access:** admins with any access (a View-only person's download counts as an export); a holder only for their own
  lots (`portalMatches`), through the portal route, never the documents list. Generating is refused while the company
  is frozen; a certificate already generated still downloads.

## The import

A new company is set up by importing Pulley's standard reports or the app's own spreadsheet template.

- **The core** (`src/app/import/`) is a pure module with no I/O. `buildImportPreview(files, options)` takes Pulley's
  reports; `buildTemplateImportPreview(file, options)` takes a filled-in template, whose blank copy
  `generateCapTableTemplate()` builds at run time (the repository stores no binary files). Both adapters produce the same
  draft, keyed by source ids, in which every record keeps its file, sheet, row and column. The shared path then
  validates it into plain-language problems (`error` blocks the import, `warning` doesn't), maps it to reference rows and
  ledger commands ordered by their dependencies, turns history the source can't express into
  `X_MIGRATION_OPENING_BALANCE` transactions with their reasons, records every default it applied as an assumption, and
  replays the plan through the engine. For Pulley, the replayed company, class, plan, holder and security totals must
  equal the Raw Cap Table's; the template has no totals of its own, so the preview shows the engine's.
- **XLSX** is read directly from the workbook's XML (shared and inline strings, Excel dates, decimals kept exact rather
  than passed through floats), with decompression capped per entry and in total. Single-sheet Pulley reports may also be
  comma-separated CSV.
- **The routes** (`src/app/server/routes/imports.ts`, with `src/app/server/lib/import/`) run before a company exists,
  so they sit outside `/api/orgs/:orgId` and check the permissions themselves: `captable.manage` only; read-only roles
  and holders get 403, a request without a console identity 401.
  - `GET /api/import/template`: the blank workbook, generated per request.
  - `POST /api/import/preview`: a multipart form with the source, the files and an optional as-of date, plus the
    company's time zone, jurisdiction and fiscal year end when no company exists yet.
  - `POST /api/import/runs/:runId/commit`: the same files and as-of date again, with an `Idempotency-Key`.
  - `GET /api/import/runs/:runId`: the run's state and counts.
- **Limits.** The server reads the encoded request with a hard bound of 10 MiB, then checks each file (at most 5 MiB),
  the number of files (at most 25; exactly one workbook for the template) and the source. The web app keeps 64 KiB of
  that request for the multipart encoding, so the files it sends add up to at most about 9.9 MiB. A plan must contain at
  least one security and at most 2,000.
- **Preview.** It hashes each file and builds the core preview with the company's local date as "today" (the existing
  empty company's time zone, or the one entered). Before calling a plan importable it checks every row the writer would
  store against the database's rules (lengths, formats, decimals, uniqueness, references, checks) and D1's limits of 100
  bound parameters and 100,000 bytes per statement, and maps a failure back to its source row as a problem. It stores an
  `import_runs` row (the source, each file's name and SHA-256, the as-of date, the plan's SHA-256, the counts and the
  reviewed profile; never the files or the plan) and returns the preview without the plan or any internal code.
- **Commit:**
  1. A receipt for the same `Idempotency-Key` replays its stored answer. Otherwise the run takes a ten-minute attempt
     lease; an overlapping attempt gets 409 "This import is already running". At most one import can run for each
     console organization; a different organization can import independently.
  2. The preview is rebuilt from the re-sent files and refused (422) unless the file digests, the as-of date, the profile
     and the plan's SHA-256 all equal the reviewed ones and the plan is still importable.
  3. It is refused (409) when the active company has stakeholders or ledger activity, or documents, document folders,
     payment instructions, signatories, legends or valuations, or when a source id in the plan is already in the
     caller's organization's active-company import provenance (`pulley_id`, `pulley_ref`).
  4. It creates a company in the `importing` state with its genesis ledger head. Every company list, read, ledger load,
     access resolution and holder match sees only `active` companies, so nothing written there is visible.
  5. It writes the reference rows, then the commands in dependency order, through the ledger's own statement builders.
     Each command is an indivisible unit; units are packed into D1 batches of about 250 statements, and a larger command
     stays whole. Deterministic ids and per-command receipts make an interrupted attempt resumable: a retry continues in
     the same invisible company when its stored commands are exactly a prefix of the plan, and otherwise archives that
     company and starts a fresh one.
  6. It runs the ledger verifier on the importing company and compares its company, class, plan and holder totals with
     the reviewed plan's.
  7. One final batch asserts the importing state and the exact ledger head, archives the empty active company if there
     is one (carrying its profile and settings over), activates the imported company, asserts exactly one active company
     and the expected row counts, marks the run committed, writes `import.committed` to the audit log and stores the
     idempotency receipt. Either all of that happens or none of it.
- **Failures.** A failure during the write leaves only immutable rows in the invisible company; the run becomes
  `failed` with a plain message, an `import.failed` audit row and a structured error log (stage and stack, no file
  content), and the answer is a 500 that invites a retry. Mismatches and refusals happen before anything is written.

## What the platform doesn't provide

| Missing on the platform | What Cap Table does instead |
|---|---|
| Cron triggers | The platform's five-minute tick (`POST /api/scheduled`) runs a bounded slice of each job: the outbox, due work for the companies that turned it on, member events, the daily checks, housekeeping and the hourly usage report (see [The tick](#the-tick)). Due work also runs on demand: when someone with write access loads the dashboard (a check against the engine's own expiry candidates first, and at most 10 automatic expiries per load), and with `POST /api/orgs/:orgId/process-due`, which has no cap. Deterministic idempotency keys (`system:terminate:<id>`, `system:expire:<company>:<date>:<security>`) make repeated runs harmless. An expiry an admin reversed isn't redone automatically (the same option and date); a new deadline expires the option again. While expiry is report-only, processing records an `expiry_runs` row for an admin to confirm instead of expiring. |
| Object storage (R2) | Document bytes in D1, in chunks. |
| E-mail | The platform's mail relay (`POST <SUGER_MAIL_URL>`), from Cap Table's own address: see [Mail](#mail). |
| Durable Objects | Per-company write serialization from the ledger's triggers in D1. |
| KV, Queues | Not needed: the replay cache lives in the Worker's memory, and work runs inside the request. |
| SQL transactions | One D1 batch per write, with triggers and guarded statements. |
| WebSockets, Server-Sent Events | Plain request and response. |

## Frontend

- The UI is built from shadcn/ui (`src/app/components/ui/`, the radix-nova style on Radix) and Tailwind CSS v4, compiled
  through PostCSS; `src/app/app.css` holds shadcn/ui's default theme, light and dark. There are no other stylesheets.
- React 19 with React Router (`src/app/router.tsx`, one browser router). The admin workspace lives under
  `/companies/:orgId/...`, the holder view under `/portfolio/:orgId/...`, the first-run setup at `/setup` (its ways in
  as `/setup?start=empty|pulley|spreadsheet`, and `archive` for app admins), the import at `/companies/:orgId/import` (beside the workspace, because
  an import replaces the company the address names), and an admin's "Preview as stakeholder" at
  `/companies/:orgId/stakeholders/:stakeholderId/preview`, which renders the portal's pages. `/api/me` decides where a
  user lands; a 401 from any call shows the full-page "Open this app from the Insulin console".
- The shell (`components/AppLayout.tsx`, on shadcn/ui's Sidebar) is the two-level navigation of the repository's
  `.github/hosting/DESIGN.md` §3.2. Level 1 comes from the navigation manifest, `insulin.navigation` in package.json,
  which the gateway renders too (on Cap Table's settings pages): `lib/navigation.ts` validates it, keeps the items the
  person's role and access reach (the company's sections need the workspace, the `/portfolio` items holdings), finds
  the section a page belongs to, and resolves the manifest's app-root paths to `/companies/:orgId/...` or
  `/portfolio/:orgId/...`. The router answers those app-root paths (`/vesting`, `/portfolio/documents`) by sending the
  person to the page in their company. Then Docs and Settings, whose level 2 links to People, Integrations, API access
  and Connect AI on the apex; the organization switcher and the person's Account and Sign out come from the gateway's
  `/__insulin/me`, `/__insulin/switch-org` and `/__insulin/logout` (`lib/platform.ts`), and are left out when the page
  isn't served by the gateway or runs in a frame. Each level's collapse is a disposable preference in `localStorage`
  (`insulin-nav`). The root carries `data-insulin-shell`, so the gateway's account bar stays out of the way, and a
  page's breadcrumb renders in the shell's header through a portal (`CrumbSlotContext` in `components/Page.tsx`).
- The Docs render inside the reader's frame: `/companies/:orgId/docs/:topic?` in the workspace and
  `/portfolio/:orgId/docs/:topic?` in the holder's portfolio (not in the admin's preview), with the Docs entry after the
  sections in each navigation, and `/docs/:topic?` for someone with neither, such as an owner before setup (anyone else
  is sent to theirs).
  One component (`components/Docs.tsx`) shows the topic list and the topic; the topics are static TSX in `pages/docs/`,
  with no markdown parser and nothing from the server, and an unknown topic is the frame's own "not found".
- The import wizard (`components/ImportWizard.tsx`, `ImportPreview.tsx`, `lib/imports.ts`, `lib/useImportFiles.ts`)
  keeps the chosen files in memory only, never in browser storage, and checks the limits before sending anything. The
  server computes the preview; the browser parses nothing. The commit reuses one idempotency key per preview, so after
  a lost answer the admin can check the run or try again safely, and in-app navigation stays blocked while an import
  runs.
- The console shows the app in a sandboxed iframe, so the UI never uses `window.open`, `target="_blank"`, `alert`,
  `confirm`, `prompt`, `print` or top-level navigation. Downloads use a blob URL and `<a download>`. Fonts and images ship
  with the app (no CDNs), and `localStorage` holds only disposable preferences (tables, the navigation's collapse).
  Switching organization and signing out navigate the page, so they exist only outside a frame, on insulinapps.com.
- Writes follow the review pattern: a dry run shows exactly what will change, the user confirms, and the real request
  carries the reviewed sequence number and diff hash, under one idempotency key per intent so that a lost answer can be
  retried safely. While an outcome is unknown, an in-app guard holds navigation (no `beforeunload` prompt).

## Tests

- vitest with two projects (`vitest.config.ts`): `node` for `test/shared`, `test/server`, `test/db` and `test/import`, and
  `web` (jsdom) for `test/web`. `test/support` holds the server harness and fixtures.
- `test/shared`: the engine and the contracts, with unit, property (fast-check) and golden tests on synthetic fixtures (the
  fictional company Acme Robotics).
- `test/server`: requests go through the app (`test/support/server-harness.ts`) against a fresh database built from the
  real migrations, with console identities supplied the way the platform supplies them, and production same-origin
  enforcement. The test database refuses a compound SELECT of more than 5 terms, as D1 does and `node:sqlite` doesn't
  (`test/db/helpers.ts`).
- `test/db`: the schema against the migrations, an upgrade from the schema before this release, with its data, trigger
  behaviour, retry safety of the custom migration, the trigger check, and the test database's D1 limit.
- `test/import`: synthetic Pulley workbooks and templates built in code (the repository stores text only, so no binary
  fixtures).
- `test/web`: the React app, including a walk through every admin page with each request held back or failing, and a
  scan of the web sources for unfinished-work markers, copy that promises a later version or an e-mail, and links or
  assets from other sites.
- **workerd:** `.github/scripts/workerd-smoke/` at the repository root builds the app for Cloudflare, applies the migrations to a
  local D1 database with a random synthetic id, starts the Worker with `wrangler dev --local` (Wrangler pinned in the
  harness's own lockfile), and drives it with console identity headers and synthetic data: health, a missing identity,
  setup, the SPA fallback, a refused cross-origin write, an empty company, the template download, an import preview and
  commit, the cap table, the dashboard, a matching holder's view, ledger verification, a refused second import, a
  chunked document upload and download, an editor's download, an unmatched viewer's refusal, and a 10 MiB document.
  Then, against stand-ins on a local server for the platform's mail relay and token endpoint and for Esign
  (`apps/captable-stand-ins.mjs`, reached as `localhost` and `esign.localhost`), with a test key ring as
  `CAPTABLE_SEAL_KEY`: a grant sent for signature (the connection saved and tested, a template, a packet, the
  envelope), the tick sending the signing link through the relay and, once everyone signed, bringing the signed
  agreement back; and the company archive exported, an import abandoned by name, and the archive restored with new ids
  and with its own, each arriving frozen, its ledger verified and its 10 MiB document whole, then released. The archive
  is read and written with the browser's own code (`src/app/shared/archive/`, which Node runs from its TypeScript). It
  catches what Node's SQLite can't, such as D1's limits on compound queries. CI runs it after the app job:
  `node smoke.mjs` there (`--skip-build` reuses the last build).

## The tick

The platform POSTs `/api/scheduled` every five minutes (see the trigger under
[The hourly usage report](#the-hourly-usage-report)). `lib/jobs/tick.ts` runs each job in order while 20 seconds last;
a job reached after that is `cut_off` and runs on the next tick. The usage report runs even then: it is one claim and,
once an hour, a request.

1. **The outbox** (`outbox`): the oldest messages due, up to 50, while the tick has time (see [Mail](#mail)); then,
   after 00:15 company time, each company's daily digest of mail that failed for good, at most 3 companies a tick.
   What a tick queues goes out on the next tick.
2. **Due work** (`due-work`): scheduled terminations, then expiries, as `processDue` does for the dashboard, for the
   active companies whose `settings.dueWork.onTick` is on (Company › Due items; off by default) and that aren't frozen.
   It starts after 00:15 company time, at most 3 companies a tick and 10 automatic expiries per company; a company with
   expiries left over runs again on the next tick.
3. **Member events** (`member-events`): the platform's changes to who has access (`GET SUGER_MEMBER_EVENTS_URL`, up to
   20 pages a tick), with one cursor for the app in `job_cursors` (job `member-events`, no company). Each event is
   applied in the batch that saves the cursor past it, so none is applied twice: an audit row (`member.left`,
   `member.returned`, `member.role_changed`, `member.owners_changed`, `member.client_revoked`, `member.org_deleted`) for
   every active or archived company of its organization, frozen ones included, and the `seen_members` row of a person
   whose access changed, and the `left_at` of their `portal_visits` row (set when they left, cleared when they're back;
   their next visit clears it too); then the approved-staff check of a person given staff access. A company being imported is
   skipped. The first run, and a run after a 410 (a cursor older than the platform's 90 days of events), resyncs: a
   fresh cursor, saved with a mark; then everyone a company has an id for (people seen, holders who visited, and bound
   entries of the approved staff list) checked with member status (`POST SUGER_MEMBER_STATUS_URL`, 100 ids a request), saving its
   progress with each batch's changes; then events again from the saved cursor. Only the platform's ids (v4 UUIDs) are
   sent, as it refuses a batch holding anything else: an id of another shape, which a company restored from an archive
   can hold, counts as one the platform doesn't know (not a member). Without both URLs and
   `SUGER_APP_TOKEN` nothing syncs.
4. **Daily checks** (`daily-checks`): the day's checkpoint and a verification (see [Verification](#verification)) for
   every active company, frozen ones included, at most 3 a tick. A failure also queues a system alert to the app admins
   seen, once a company-local day, in the same batch.
5. **Housekeeping** (`housekeeping`): staging rows of uploads that never finished, 500 a tick, a day after they were
   written; the content (`params`) of messages sent or discarded more than a year ago, 500 a tick (the row stays);
   company mail pauses that ended more than a day ago; and the sealed values: a missing or malformed key ring alerts the
   companies that keep one, and secrets under an older key version are re-sealed (see
   [Identity and roles](#identity-and-roles), Sealed values).
6. **The usage report** (`usage-report`): see below.

Each company's day is claimed in `job_cursors` (one row per job and company) with one statement that succeeds only
while its two-minute lease is free and its last finished day is earlier, so two ticks at once never run the same company.
The day is marked done only when the work finished, so a company cut off by the budget or a failure resumes on the
next tick, and its idempotency keys keep anything from happening twice. Each job's last run (start, finish, outcome)
is kept in a row with no company. A failure is logged with an error code, and the company's row keeps it for the
System page; no text from the records goes into either.

## The incident freeze

An app admin can freeze a company's records for an incident, on **Company › System** (`POST
/api/orgs/:orgId/kill-switches` with `incidentReadOnly`; `PATCH /api/orgs/:orgId` refuses `settings.incident`). The
freeze is `settings.incident.readOnly`, written with the company's version and audited as
`system.kill_switch_changed`. Two other reasons freeze a company the same way (`lib/access/freeze.ts`, `org.frozen`):
a live export lease (`export`) and a restored company not yet released (`arrival`); see
[The company archive](#the-company-archive). Each reason has its own words (`api.FREEZE_TEXT`), and only the incident
freeze is lifted on the System page.

- **Writes:** the route guard refuses every non-`GET` route of a frozen company with 403 `org_read_only`, and writes an
  `access.denied` audit row. Only the routes marked `whileFrozen` in the route table go through: lifting the freeze,
  verifying the ledger and previewing vesting, which change no records, and saving or testing the Esign connection, so
  a leaked secret is replaced under the freeze.
- **Scheduled work:** due work skips a frozen company, on the dashboard and on the tick, and resumes after the freeze is
  lifted; the daily checks still run. Its mail waits in the outbox until the freeze is lifted.
- **Reads** are unchanged, and the web app shows the freeze in place of the edit buttons, but keeps the E-signature
  card's Edit and Test.

## Mail

Cap Table sends its own mail through the platform's mail relay (`src/app/server/lib/notifications/`), from
`captable@<the platform's mail domain>` (`insulin.mailSender` in `package.json`), named "<organization> via Cap
Table", with Reply-To the company contact. Messages carry ids, dates, names and links only: never an amount, a
quantity, bank details or a tax id. Templates are plain text that the HTML follows (`templates.ts`), each with a
strict parameter schema checked when the message is queued and again when it is sent.

- **What it sends.** To holders, at each live address of theirs: the exit summary (`terminate-stakeholder`, and a
  scheduled termination when it is applied, unless `exitSummary` is false), an exercise recorded (`exercise-option`),
  a correction notice (`reverse-command` of either, to the addresses the original went to, unless `notifyHolder` is
  false), and a changed sign-in e-mail (the e-mail routes: the addresses before the change and the one added). To app
  admins: the daily delivery digest, the system alert, "access changed" (see
  [Identity and roles](#identity-and-roles)) and "e-signature connection changed" (see [E-signature](#e-signature)). A command's builder puts its messages in
  `CommandPlan.notifications`; `commandBatch` writes them in the command's batch (an exit summary or an exercise notice
  with `stillAddressOf`, so it goes only to an address the holder still has), and the result counts them
  (`notifications`). The command route
  delivers them after the commit; mail from due work goes on the next tick.
- **The outbox.** A message is a `notifications` row written in the batch of the change it tells someone about
  (`prepareNotification`), so it exists if and only if the change committed. Each has a dedupe key, one per business
  event and recipient, so a retried change queues nothing more, and a stable Message-ID. Statuses: `held`, `queued`,
  `sending`, `sent`, `failed` and `cancelled`; a trigger allows only the outbox's own transitions, and rows are never
  deleted.
- **Delivery,** after the commit (with the request's `waitUntil`) and on each tick. Only the winner of a conditional
  claim sends, under a 60-second lease; the outcome is written only while that lease holds. Every call to the relay
  has a `notification_attempts` row. A lease that ran out is tried again, its attempt recorded as `unknown`. A lost
  answer (a network error or the 30-second timeout) fails the message for good, as the relay may have sent it.
- **Limits.** Cap Table counts its own sends from `notification_attempts`: at most 10 a minute per organization, and
  under the relay's daily limits (490 per company, 4,900 for the app, over a rolling day), so it stops without calling
  the relay. A 429 never uses up a try. With `Retry-After` of 10 minutes or more it is the relay's per-recipient cap, so
  only that recipient's mail waits; a shorter one pauses the company's mail for that long (an `outbox-pause` row in
  `job_cursors`). Other failures back off 10, 20, 40 and 80 minutes, then fail for good; a 400 or 404 fails at once.
- **The holder-mail hold** (`settings.notifications.hold`): while it is on, mail to holders about their equity (exit
  summaries, exercise notices, correction notices) is written `held`. It is on for a new company, and a company saved
  before the hold existed reads as on. An app admin turns it on or off on **Company › System** (`POST
  /api/orgs/:orgId/kill-switches` with `holderMailHold`); turning it on holds, in the same batch, the holder mail not
  yet sent. Held mail goes only when an app admin releases it, after the hold is off, or never, when they discard it
  with a reason. Admin notices and sign-in e-mail changes are never held.
- **Admin notices.** An app can't list its admins' addresses, so Cap Table keeps the people it has seen with staff
  access in `seen_members`, kept current by their requests and by member events (see
  [Identity and roles](#identity-and-roles)). Admin notices go to those seen as `ADMIN`, with an address, who haven't
  left: someone who lost Admin, or left, stops getting them. An admin's address the outbox doesn't send to (a local
  part over 64 characters, which the platform allows) is skipped and logged without it (`admin_notice_skipped`), so
  the other admins still hear. *Needs attention* warns when no app admin has been seen for 30 days.
- **Failed mail.** Each company-local day after 00:15, the app admins seen get one digest of the messages that failed
  for good. On **Company › System** an app admin sends one again: a new message with the same content.
- **The mail routes** (`GET /api/orgs/:orgId/notifications`, and `release`, `discard` and `:id/resend`) are an app
  admin's, and refused while the company is frozen.
- Without `SUGER_MAIL_URL` and `SUGER_APP_TOKEN` (the local preview, most tests) nothing is sent, and messages wait in
  the outbox. The request goes over the gateway's binding, as the usage report's does.

## E-signature

Agreements go for signature through Esign, the platform's e-signature app, with an OAuth client of the company's own
Insulin organization (`src/app/server/lib/esign/`, `routes/esign-connection.ts`).

- **The credential.** The Esign client's secret is the one outside-service credential Cap Table keeps, under the
  platform rule for app-held credentials: the integration proxy can't exchange client credentials. It is sealed
  (`esign-client`, see [Sealed values](#identity-and-roles)) under `CAPTABLE_SEAL_KEY`, the app's credential key
  (`insulin.credentialKey` in `package.json`, which the deploy takes only from the environment's secrets; a local run
  gets a fixed key of its own). It is set by an app admin in a browser only, on **Company › Profile & Settings ›
  E-signature** (`PUT /api/orgs/:orgId/esign/connection`, with the typed `CONFIRM`), and never returned, logged,
  exported or shown to an AI agent or an API client: reads say only who set it and when, and the last test.
  `esign_connections` holds one row per company.
- **The addresses** come from the platform, never from the company: `https://esign.<host>/api/…` and the token endpoint
  `https://<host>/oauth/token`, where `<host>` is `SUGER_MAIL_URL`'s, as the app's own links are. Every call goes over
  the gateway's binding. Without the platform's addresses (the local preview), saving and testing are refused
  (`ESIGN_UNAVAILABLE`).
- **Saving tests the client first.** Cap Table takes a token (client credentials, with Esign's origin as the
  `resource`) and asks Esign's `/api/me` who the client is. It refuses a client the platform refuses
  (`ESIGN_CLIENT_REFUSED`), one of another organization (`ESIGN_OTHER_ORGANIZATION`), one whose role can't manage
  envelopes (`ESIGN_PERMISSION_MISSING`), and saves nothing when Esign can't be reached (`ESIGN_UNREACHABLE`). Turning
  sending off isn't tested. Each change is audited without the value (`esign.connection_saved`, with what changed) and
  e-mailed to every app admin seen.
- **The token** is cached in the row, sealed (`esign-token`), for its lifetime less 5 minutes; a 401 from Esign drops it
  and takes a new one, once. A 429 or `slow_down` is transient, and so is a 5xx. Any other refusal from the token
  endpoint (a 401, or a 400 other than `slow_down`) stops the connection (`stopped_at`, `stopped_reason`): the app admins get a system alert, and nothing is sent until an app
  admin saves the client again or a test passes (`POST /api/orgs/:orgId/esign/connection/test`), which restarts it.
- **A secret that can't be opened** (its key's version gone from the ring, or a different key under it) reads as
  `secret_unreadable`, never as no secret: the app admins get a system alert once a day, and saving needs the secret
  again.
- **Needs attention** lists **E-signature stopped** while the platform refuses the client and sending is on, and
  **Sealed secret** while the secret won't open; both lead to the card. The dashboard read is given the key ring for
  that (`ReadInput.sealKey`).
- **The pages' policy** (`page-headers.ts`, a Nitro middleware in `nitro.config.ts`; `page-policy.ts`): every page's
  Content-Security-Policy loads scripts, styles and data only from Cap Table's own origin, and `frame-src` names Esign's
  origin only while the company's connection is on (enabled and not stopped; the company is the active one of the
  organization the gateway names), else `'none'`. Behind the gateway, `frame-ancestors 'none'` keeps other sites from
  framing a page. A page loaded before the connection was turned on frames Esign after a reload.
- **Signing templates** (`esign_templates`; `lib/esign/templates.ts`, `boxes.ts`, `pdf.ts`, `routes/esign-templates.ts`)
  keep the boxes placed once on a PDF of a form: each signer's (`holder`, `company`) signature, date, title and text
  boxes, and the pre-filled boxes Cap Table fills from the grant when it sends (`ESIGN_PREFILLS`: the holder's name,
  the number of options or shares, the grant date and the like). Cap Table keeps its own copy of the boxes, as fractions of the
  page, and Esign's template id for moving them later. Those who record changes make, move, rename, archive and
  restore them, in a browser only (`openEsignEditor`, `createEsignTemplate`, `patchEsignTemplate`); everyone who sees
  the cap table lists them (`GET /api/orgs/:orgId/esign/templates`), AI apps included, with `esignReady` saying
  whether the editor can open. A template is archived, never deleted (a trigger refuses it), and keeps a `version`.
  Templates in use have names of their own in a company, compared as SQLite's `NOCASE` does: a save, a rename or a
  restore that takes a name in use is `ESIGN_TEMPLATE_NAME_TAKEN`, checked again inside the batch (`409 state_changed`
  for the second of two at once). No index enforces it yet, as templates from before the check may share a name; those
  can still be updated, replaced and archived. `createEsignTemplate` with `replace` (`id` and `version`, of the template
  with that name) archives it in the batch that adds the new one, audited as `esign.template_replaced`: its boxes can be
  restored, and packets sent with it still name it.
- **The editor** is Esign's own page, framed in a dialog. Opening it (`POST /api/orgs/:orgId/esign/editor-sessions`,
  on a PDF of the company's documents or on a template) checks the PDF first (`pdf-lib`: a PDF of at most 5 MB and 100
  pages, readable and not encrypted, else `ESIGN_DOCUMENT_NOT_PDF`; never one only app admins open, as the template,
  a packet's review and the signed copies show its pages to all the company's staff: `ESIGN_DOCUMENT_RESTRICTED` for an
  app admin, not found for others), then opens an Esign template-editing session with
  the two roles, the pre-fill names, and Cap Table's origin (`https://captable.<host>`, from the same host as the
  addresses) as the only parent allowed to talk to the editor, and stages the PDF. A template whose Esign copy is gone
  can't be moved (`ESIGN_TEMPLATE_NOT_EDITABLE`). The session (`esign_editor_sessions`) is the caller's, for 2 hours,
  on the connection as it was (`connection_version`), and is used once.
- **Keeping the boxes** (`POST …/esign/templates`, or `PATCH …/esign/templates/:id` with `sessionId`) reads what the
  editor saved in Esign (`ESIGN_EDITOR_NOT_SAVED` until Save was chosen there), checks the boxes (`ESIGN_BOXES_INVALID`:
  only the five box types, each required, on a page of the document, each signer box the holder's or the company's,
  pre-filled boxes Cap Table can fill with no value typed, at most 20 signer boxes and 60
  pre-filled ones), and marks the session used in the same batch: a second keep of a session answers `409
  state_changed`, and a session of someone else, expired, from before the connection last changed, or for another
  template is `ESIGN_EDITOR_SESSION_INVALID`. Each keep is audited (`esign.template_saved`, `…_archived`,
  `…_restored`) with what changed and the boxes' counts. A template needs no box for any signer; one with none at all
  is kept as `[null]` (`templateFields`), as its table takes no empty list.
- **Packets** (`esign_packets`, `esign_packet_documents`; `lib/esign/prefill.ts`). Sending a grant for signature starts
  with one (`POST /api/orgs/:orgId/esign/packets`, which an AI app may call too): up to 10 PDFs attached to the grant
  or to its plan (`ESIGN_DOCUMENT_NOT_LINKED`), in order, each with a template of the company, boxes placed for this send
  or none (a document to read). Of those the grant still waits for, whoever has a box to fill in, of any type, is asked, holder
  first. A missing box never refuses a packet: a party without any box isn't asked, and the grant is
  executed without them; one with no signature box fills in the others; with no box for anyone, Cap Table adds a page at the end with a signature and a date box for each
  (`signaturePage`, counted with the last document), since Esign needs a box for every signer (one from before 2026-12-24 needs a signature box, and refuses the packet:
  update Esign first). The dialog says
  so and asks before it sends, by whom the grant waited for as the packet was prepared (`waiting`), not as the page had
  it. The packet is kept only while the ledger is the one read before Esign's calls (else `409 state_changed`: prepare it
  again), so a signature reversed meanwhile never leaves its signer out unnoticed. Cap Table merges the PDFs (at most 100 pages and 5
  MB together, `ESIGN_PACKET_TOO_LARGE`), moves each template's boxes to the pages its document starts on (a template
  placed on another page count is `ESIGN_TEMPLATE_PAGES`), drops boxes of a party that doesn't sign, and checks the grant's value for each
  pre-filled box: one the grant hasn't, one with no exact decimal form, or one Esign can't print (plain ASCII, at most
  128 characters) refuses the packet and names the boxes (`ESIGN_PREFILL_REFUSED`). It then uploads the merged PDF to
  Esign as one template signed in those boxes (`ESIGN_SIGNING_DISABLED` while Esign can't sign). The packet's id
  follows the request's idempotency key, and the template carries it and a hash of its content in its metadata, so a
  retry after a failed write finds the template it uploaded rather than uploading another. The packet is kept only
  while the company's client is the one it was uploaded with, and can be sent for a day through that client.
- **Boxes for one send.** The send dialog opens the editor on one of the grant's documents with `securityId` (so
  self-dealing applies; both parties are roles, as a template saved from it keeps its roles for good, and the packet
  leaves out boxes of whoever the grant doesn't wait for), and names that session in the packet's document
  (`sessionId`) instead of a template. **Add file** there prepares a packet of that
  document alone, to check its boxes, then one with the files already listed, to refuse one that makes them too much
  together (`ESIGN_PACKET_TOO_LARGE`, `ESIGN_BOXES_INVALID`) and to ask who signs them together (alone, a document with no
  boxes would have everyone sign a page added for them), and lists it among the files to send, each with the session that placed its boxes
  (**Edit** opens them again). A security has one envelope out at a time and is executed once it is signed, so the files
  go together: **Send** prepares a packet of them all, in the order listed, asks about missing boxes, and sends.
  **Save template** keeps the boxes as a template, which uses the session, and goes back to where a file is chosen and the
  templates are listed. Choosing a template there opens the editor with `templateId` and `securityId`: a copy of its
  boxes on the document it was made on (found by its SHA-256, the grant's own copy first), answered as `document`; the
  template stays as it is, unless **Save template** then updates it (`replace`). That document needn't be attached to the grant when it goes with boxes placed on it, and
  only then; sending never links it, only the signed copy. `otherHolder` says it is also filed with another holder, and
  the dialog warns that this one will see it.
  A document uploaded in the dialog and saved as a template is kept only as that (`onlyTemplate`): it is archived with
  the save, so it leaves the grant's documents, and the template finds it archived. Only the person's own upload, on one
  record at most, never frozen, published or sent; anything else stays.
  One about the person's own holdings is refused, as the documents routes refuse it (`self_dealing`).
  Cap Table reads the boxes from Esign as it prepares the packet, with the checks a
  template gets, and makes no signing template: the packet's own row keeps them. The session isn't marked used, so
  sending the files prepares again without placing boxes again, until the session's 2 hours are up;
  it must be the caller's own, on that document. Opening the editor with `sessionId` too starts from the boxes placed
  before (**Edit** on a file already added), also on a document a template was made on when the session is the
  caller's own on it. The dialog asks the editor for a draft save (`draft: true`), which Esign keeps without a box for every
  role, and a refusal leaves the editor open. Each packet document answers `boxed`, whether a signer has a box on its pages, and `summary`, its boxes by
  signer, which the dialog names it by when one is missing.
- **Reviewing a packet's boxes** (`POST …/esign/packets/:id/boxes`, in a browser; no page of Cap Table offers it now) opens the editor on the packet's
  template and keeps the boxes moved there, with the same checks and a box for each of its signers
  (`ESIGN_SIGNATURE_BOX_MISSING`: Esign sends from what this editor saves); the packet's `version` moves. A sent packet is final
  (a trigger), and neither table's rows are ever deleted; a packet's document gains its signed copy once.
  Self-dealing applies: nobody prepares or reviews an agreement on their own holdings.
- **Sending** (`POST …/esign/envelopes`; `esign_envelopes`, `routes/esign-envelopes.ts`, `lib/esign/envelopes.ts`). A
  packet still open goes to its signers, while the grant still waits for them and for nobody it didn't when the packet was prepared
  (`newlyAwaited`, by the ledger head the packet was prepared at, which its `esign.packet_prepared` audit row keeps; else
  `ESIGN_PACKET_STALE`), holder first: the holder at one of their live addresses
  (`ESIGN_HOLDER_EMAIL_UNKNOWN`), the company through an active signatory with an e-mail who isn't the holder
  (`ESIGN_SIGNATORY_REQUIRED`, `ESIGN_SIGNATORY_IS_HOLDER`), signing by a date after today and within 399 days
  (`ESIGN_EXPIRY_INVALID`; by default the leaver's exercise deadline, else 30 days), ending at midnight in the company's
  time zone. A security has one envelope out at a time (`ESIGN_ENVELOPE_OPEN`, also when preparing a packet). The
  envelope's id follows the request's idempotency key, and Esign is sent `Idempotency-Key: captable-<id>`.
  `GET …/esign/signers?securityId=` gives the send dialog the choices, and whether Cap Table has seen a member at each
  address (they sign signed in, so one never seen may need inviting first); only those who record changes read it.
  Self-dealing applies to sending, checking and voiding.
- **The retry.** The first attempt's request to Esign is kept (`esign_send_attempts`) until the envelope is recorded,
  and a retry sends those very bytes, so Esign answers the envelope it may already have made instead of a 409 for a
  changed name or date. Esign's refusal of the request itself (a pre-filled value, a recipient) drops it, and the next
  attempt asks afresh; housekeeping drops one never recorded after two days. If Esign made the envelope but Cap Table
  can't record it (the connection was saved meanwhile, the company is no longer active, another send got in first),
  Cap Table voids it in Esign and audits `esign.envelope_withdrawn`, so nobody signs an envelope Cap Table can't follow.
- **Who signs, and how they hear.** Every signer is a member, and signs inside Cap Table (below). Esign e-mails no
  one: Cap Table sends `esign.signing_link` when each signer's turn comes (`esign_signing_links`, one per signature
  request), linking to Cap Table's `/signing` page, never to Esign. It is a holder message, held by the holder-mail
  hold like the others.
- **Following an envelope.** The tick's `esign` job checks the 10 open envelopes checked longest ago, of companies
  whose connection is on and that aren't frozen, through each company's client (`lib/esign/tick.ts`). It passes over a
  company whose client can't be used, and stops at the first call Esign doesn't answer within 8 seconds, so the later
  jobs keep their time. **Check now** (`POST …/esign/envelopes/:id/refresh`) checks one. A check records each signer's progress and tells the next signer;
  a failed read is kept on the envelope (`check_error`). An envelope voided, declined or expired in Esign cancels its
  signature requests with the reason. A completed one is kept only with Esign's managed seal (`KEY_TSA`; a local test
  seal only from a local Esign on loopback http) and a signing time for each signer, from Esign's audit trail or its
  certificate. Its signed PDF (the signed pages, then Esign's certificate of completion) becomes a document linked to
  the security as evidence, `<security> agreement signed in Esign.pdf`, and each packet document's pages become
  `<name> (signed).pdf`, visible to the holder as an uploaded agreement is. The signature requests become SIGNED with
  that evidence.
- **Marking it executed** (`lib/esign/execute.ts`, `esign_executions`). The tick (or Check now) records the system's
  `mark-executed` for a completed packet envelope, with each signer's date in the company's time zone and the signed
  copy as the agreement, under the idempotency key `system:esign-execute:<id>`. Every box placed being
  signed is enough: a copy one signer alone signed, nobody else having a box, executes the grant too. The ledger then
  keeps an attestation naming who had boxes and who had none to sign, never that the copy bears a signature it doesn't (a
  signature recorded by hand before is on another document: it says the grant wasn't waiting for that party), and the envelope's
  `execution.signed` says `"company"` or `"holder"`. A person's Mark executed keeps recording one party's signature at a
  time. A grant that has come to wait for someone it didn't when the packet was prepared (a signature recorded by hand
  was reversed) is left to a person (`ESIGN_SIGNATURES_CHANGED`): nobody was told that signer would be left out. What the ledger refuses is recorded with
  its reason, and a person marks it executed by hand. An envelope an AI app or API client sent (`sent_via` `ai_app`) is
  never executed by the system: marking executed is a person's attestation. Nothing is executed while the company is
  frozen; it waits for the freeze to end.
- **Voiding** (`POST …/esign/envelopes/:id/void`, with the envelope's `version` and a reason) voids it in Esign, then
  cancels its signature requests. One Esign has already finished (`envelope_not_voidable`) is checked instead, and
  refused (`ESIGN_ENVELOPE_NOT_OPEN`).
- **Signing inside Cap Table** (`routes/signing.ts`, the `/signing` page). `GET /api/signing` lists the agreements
  waiting for the caller in their company, by the address they sign in with, while it is still the signer's: one of
  the holder's live addresses, or the active signatory's. A holder whose portal access is closed still signs. On their
  turn, `POST /api/signing/:id/view` (in a browser only) asks Esign's recipient-view for a one-time code with
  `signedInEmail` (that address) and `allowedParentOrigin` (Cap Table's origin), and no `hostAuthentication`; the page
  frames the URL Esign answers, on Esign's origin. Not yet their turn is `ESIGN_NOT_YOUR_TURN`; signed, withdrawn,
  expired, or no longer theirs is `ESIGN_SIGNING_ENDED`. The code is never logged or audited; opening is audited as
  `esign.signing_opened`. Signing uses no public path.
- **The editor's messages** (`components/flows/EsignBoxes.tsx`). The dialog takes a message only from the framed
  editor's window and from Esign's origin, compared as origins and never as an opaque `null` one. Save posts
  `esign.editor.save` with a new request id to Esign's origin only; `esign.editor.saved` or `esign.editor.save-error`
  counts only for that request id. Cap Table then keeps the template with one idempotency key per dialog, so a retried
  keep is the same request.

## Form 3921

Cap Table prepares, issues and files Form 3921 for each ISO exercise (`src/app/server/lib/tax/`, `routes/tax-forms.ts`,
`routes/tax-ids.ts`, the **Compliance & Tax › Tax forms** page and the holder's **My portfolio › Tax forms**). The
engine finds the population and Boxes 1 to 5 (`form3921Records`, `shared/engine/compliance.ts`) and the deadlines
(`form3921Deadlines`); this part adds tax ids, consent, Copy B and Copy A. Everything is an app admin's, except a holder's own tax id and
consent; editors and readers see none of it. Every Form 3921 write happens in a browser only (`api.BROWSER_ONLY_ROUTES`):
tax ids, the tax settings, consent, and preparing, issuing, correcting, filing and marking a year. So no AI agent or
API client sends or receives a whole tax id, or issues or files a form.

- **The forms.** One per ISO portion of an unreversed exercise in the tax year, within the ISO deadline, whatever the
  holder's residence; NSO exercises get none. A form names the company (name, address, EIN), the employee (name,
  address, the last four digits of the tax id), an account number, and Boxes 1 to 6. Box 5 is the ISO shares the
  employee received, without shares withheld in a net exercise. Box 6 is a company tax setting, used only when the
  stock is another corporation's (a parent's), and blank otherwise. The account number (the tax year and 16 hex digits of
  the exercise and share lot it is for: 20 characters, unique in the company) stays the same through corrections. Each form lists its checks: a missing tax id,
  address, FMV or exercise price, a missing company EIN or address, and a non-US holder, for handling by hand with
  counsel. A form with a check stays a draft; none is left out silently.
- **Records** (`tax_form_records`, migration 0006). *Prepare* writes a draft per form from the engine and refreshes the
  drafts until they are issued; *Issue* (typing the year) issues the drafts that pass their checks, 50 a call, each with
  its Copy B. An issued record never changes (triggers refuse it). *Correct* writes a new issued record that supersedes
  it, with the same account number and a CORRECTED Copy B: when the ledger's boxes, the holder's name or tax id changed
  since issue (an address alone doesn't need one), when IRIS found errors, or with zero amounts when the exercise was
  reversed. A form and its corrections are a chain, *filed* while IRIS's latest result for one of its records is
  accepted. A tax id changed after issue keeps the form out of the export until it is corrected.
- **Tax ids** (`stakeholder_tax_ids`, migration 0006): one row per stakeholder, the kind (SSN or ITIN), the value
  sealed (`tax-id`, see [Sealed values](#identity-and-roles)), its last four digits, and who entered it (an app admin on
  the stakeholder's page, an app admin's CSV import, which the browser parses and sends 200 rows a call with no file
  kept, or the holder in the portal). Every read shows the last four digits only; a whole tax id leaves the app only in
  the IRIS export. Each change is audited without the value. Housekeeping deletes a tax id once four years have passed
  since the last tax year it was issued on, or the last marked year whose list named its holder, unless a draft needs
  it, and re-seals those under an older key. An issued form needs a correction for its tax id only when another
  number replaced the one on file after it was issued (`replaced_at`) or the last four digits differ: a tax id cleared
  since, or entered again after that, after a restore or over one the key no longer opens, isn't a change, though a
  different number with the same last four digits entered then goes unnoticed. Archive exports leave the table out.
- **Copy B** is a PDF (`pdf-lib`), a substitute statement under IRS Publication 1179: the boxes in order, the
  employee's instructions, the employee's tax id truncated to its last four digits and the company's EIN in full. It is
  a frozen `FORM_3921` document linked to the stakeholder as `TAX_FORM`; each record names its own, so a `FORM_3921`
  uploaded by hand is never taken for an issued one. Holders who consented get the `tax_form.ready` e-mail, with no
  amount or tax id in it; for the others, the print pack is one PDF of the year's paper forms not yet mailed, and the
  admin records each mailing.
- **Consent** (`tax_form_consents`, append-only). The company's disclosure (a tax setting in `company_tax_settings`,
  which counsel approves; the page offers a template) has a version, and its SHA-256 over the version and the text.
  A holder consents to the disclosure they read, naming its hash, or withdraws. Only a consent to the disclosure set now
  counts, so a changed text sends paper until the holder consents again. With no disclosure, nothing is asked and every
  form goes on paper.
- **Copy A, through the IRIS Taxpayer Portal.** *Export for IRIS* (typing the year, with the header row of the IRS's
  CSV template, which the browser reads from the downloaded file) makes a CSV of the chains not yet filed, with whole
  tax ids, in the template's column order. It is made on request, never stored, and audited with its count
  (`tax_forms.exported`). The column map lives in code, and the export refuses when the template's header differs, so
  a new season's layout is caught before an upload. A zeroed form of a chain never filed goes nowhere. A filed chain's
  pending correction is on the corrections list instead, for the portal's correction flow.
- **Uploads** (`tax_form_uploads`, `tax_form_upload_records`). The admin records each IRIS step with a note: not
  uploaded (only before a receipt id), submitted (with the receipt id), then accepted, accepted with errors or partly
  accepted (marking the records in error or rejected), or rejected. A later status replaces an earlier one, while no
  later upload holds the same chains; the audit keeps every step. Accepted makes a chain filed; an error is corrected
  or settled with a note; anything rejected or not uploaded goes back to the next export or the corrections list. A new
  export waits while an earlier one has no status, and a chain's correction while its earlier submission waits.
- **A year handled outside Cap Table.** An app admin marks a year with nothing issued or uploaded, typing it, with a
  note (`tax_year_marks`): its drafts are dropped and the engine's list of its forms, without tax ids, is kept to
  compare. Prepare, Issue and Export refuse for it. When the engine's list later differs, *Needs attention* says so,
  until the admin accepts the current list; clearing the mark lets the year run in Cap Table again.
- **Needs attention** (app admins) lists the issued forms that need a CORRECTED one, a marked year whose list changed,
  and tax ids the key ring can't open; each leads to the Tax forms page. The page itself shows drafts to prepare, drafts
  with checks, and uploads waiting for IRIS's status.
- **Not built:** Form 3922, state filings, IRIS's application-to-application channel and the TCC application.

## The company archive

An app admin exports a company into one zip and restores it into an organization with no company
(`src/app/shared/archive/`, `server/routes/archive.ts`, `server/lib/archive/rows.ts`, `components/Archive.tsx`). The
browser builds and reads the zip with the shared code; the server serves and takes it a page, a step or a document at
a time, and never holds it whole. Every archive route is an app admin's, in a browser only, and takes no idempotency
key: each repeats safely by its own state, and a stored answer would keep the export's token in `idempotency_keys`,
which the archive holds.

- **What it holds.** Format 1: `manifest.json`, `tables/<table>.jsonl` for each table in `ARCHIVE_TABLES` (each line
  the canonical JSON of a row, sorted by its key, without `console_organization_id` and without a generated integer
  key), `documents/<sha256>` for each document's bytes, and `plan.jsonl`. `EXCLUDED_TABLES` says why each other table
  stays out: holders' tax ids, the Esign connection, the database's own counters and cursors, and what a restore makes
  again, such as the people seen with staff access, so a company restored in another organization never sends admin
  notices to the source's people. A test fails when a table is in neither list, or when a foreign key points out of the archive.
- **The manifest** names the source (`export`, or `converter` for an archive made from the earlier Cap Table), the
  company's id, when it was exported, the newest migration (`ARCHIVE_SCHEMA`: a restore refuses a newer one), the
  ledger head and the last audit row it holds, and for each table its rows and a chained digest:
  `d = sha256("cap-table:archive:v1:" + table)`, then `d = sha256(d + "\n" + line)` for each line in order. Its own
  SHA-256 is the archive's fingerprint, which `company.exported` records.
- **Export.** `POST …/archive/export` takes the company's lease (`export_leases`, one per company; its token is kept as
  a SHA-256) for 10 minutes, which the page renews each minute, and freezes the company for its reason `export`. The
  page reads every table in pages of 5,000 rows in key order, and each document once by SHA-256, checking its length
  and hash. `…/export/finish` refuses when anything moved since the lease began (the ledger head, a table's count, or a
  person's audited change; the rows only Cap Table writes, such as visits and mail, may move, and so may the audit
  rows of what the freeze allows that changes no archived record: downloads, exports, signing pages, file links and the
  Esign connection), audits the export with the manifest's SHA-256, and ends the lease. A failure ends the lease at
  once; a closed page's lease lapses, or another app admin ends it.
- **The plan** (`buildPlan`) orders every row as an insert in its final state, by a topological sort with a heap (time,
  then table, then key): foreign keys, the triggers' own preconditions (a signature request after its envelope, payment
  instructions after their proposal) and the ledger's chain. A row a trigger would refuse to insert in its final state
  goes in at its earlier state and is updated later, naming the version it expects: a merged stakeholder, a document
  frozen, shown to holders or published once its links exist, and a superseded Form 3921 record once its correction
  is in. Steps hold up to 50 statements and 256 KiB.
- **Restore.** `POST /api/archive-imports` creates an `importing` company, its ledger head and an `archive_imports` row
  with the counts and digests Finish compares and the plan's SHA-256; one open import per organization, and never over
  a company with records (an empty one is archived at arrival, and the restored company takes its key). Each step is
  one D1 batch under fixed rules (`opStatements`): only the archive's tables and columns, rows of this company only,
  updates by the whole key with the expected state, and the last step sent again changes nothing. Documents come as
  raw bytes with `X-Content-SHA256`, after their row. People from the earlier Cap Table are users with `imported_at`
  set, which never changes. Finish runs in parts (counts, digests, the ledger, documents, arrival) within the request's
  time; the arrival makes the company active, with the holder-mail hold on, frozen for its reason `arrival` until an
  app admin releases it. Abandon (before the release) archives it. Both take the company's name typed.
- **New ids.** A restore beside the company it came from, or after an abandoned one, remaps every UUID in the archive
  (`remapArchive`): the ids, sorted, become UUIDs of the attempt's time and their order, and every reference is
  rewritten. People's ids stay, and so do Esign's and Pulley's. A converter archive is restored only with its ids; its converter remaps it.
- **Housekeeping** leaves an arrived company's rows as the archive had them (its blanked mail params, its Esign send
  attempts) until it is released.

## The hourly usage report

The platform can't read the app's database, so Cap Table reports its usage itself (`src/app/server/lib/usage-metrics.ts`):
aggregate numbers only, never a name, an e-mail address, an amount or a document.

- **The trigger** is the platform's tick: `package.json` declares `insulin.scheduled: "/api/scheduled"`, and the gateway
  POSTs there every five minutes with only `x-suger-app-id` and `x-suger-access-via: schedule`. The route is registered
  before the same-origin check and the identity, answers 403 unless `isScheduleTick` (the marker exactly, and no
  identity header), and isn't in the route table, so `GET /api/catalog` never lists it.
- **Once an hour.** Each tick tries to claim the current UTC hour in `metrics_reports` with one statement
  (`INSERT ... ON CONFLICT(hour) DO UPDATE ... WHERE sent_at IS NULL AND started_at < now - 10 minutes RETURNING hour`):
  a new hour, or an unsent claim whose tick must have died. A tick that gets no row back does nothing. After every
  request of the report is answered 202 the row gets `sent_at` and hours older than three days are deleted; on any
  other answer or a network error the tick deletes its own claim, so the next tick retries.
- **What is measured.** One D1 batch of nine GROUP BY queries over whole tables, by `orgs.console_organization_id`:
  `companies` (the active one), `stakeholders`, `share_classes`, `equity_plans`, `securities`, `transactions`,
  `documents`, `storage_bytes` (the sum of `documents.byte_size`), `valuations` and `exercise_requests`, each 0 when the
  organization has none. Records of archived and importing companies count, since they are stored; companies without a
  console organization count only in the app-wide `database_bytes` (the claim's `meta.size_after`, left out when D1
  gives none) beside `organizations`.
- **Sending.** `POST <SUGER_METRICS_URL>` with `authorization: Bearer <SUGER_APP_TOKEN>`, at most 500 organizations per
  request (`app` in the first), all for the same `hour`. Every value is a gauge, and the platform replaces the values a
  request carries for its hour, so a resent report is harmless. The deploy also binds the gateway Worker as
  `SUGER_GATEWAY` (a Worker can't fetch another Worker of its zone by its public URL), and the request goes over it
  (`src/app/server/gateway-fetch.ts`, from `request.runtime.cloudflare.env`). Without the URL or the token (the local
  preview, tests) nothing is claimed or sent.

## Source layout

```
src/
  api.ts, main.tsx, platform.*.ts, local-d1.ts,    platform template files (keep them byte-identical)
  cloudflare-workers.d.ts, suger-app-builder-runtime.tsx
  app/
    App.tsx, router.tsx        React root and routes
    pages/, components/, lib/  the React app; components/flows/ holds the review-and-confirm dialogs
    api/, auth/                the typed API client; the console identity, access and guards
    server/
      router.ts                handleAppRequest → createApp() in app.ts
      routes/, middleware/     the HTTP layer
      lib/ledger/              command handlers, the batch writer, reversal, due work, verification
      lib/read/                the replay cache and read models
      lib/access/              roles, holder matching, the self-dealing guard, the incident freeze, people seen and
                               member events, the approved staff list
      lib/jobs/                the tick, its jobs and their leases in job_cursors
      lib/notifications/       the outbox, its templates, the mail relay, admin notices and the holder-mail hold
      lib/documents/           uploads, storage in D1, visibility
      lib/import/              the import's form parsing, preview, database checks and writer
      lib/archive/             the company archive's reads: table pages, counts, the export's snapshot and its check
      lib/reports/             CSV and XLSX exports
      lib/esign/               the Esign client: tokens, the company's connection, its test and its stop; signing
                               templates, their boxes, packets, pre-filled values and the PDF work
      lib/usage-metrics.ts     the hourly usage report (POST /api/scheduled); gateway-fetch.ts, its gateway binding
    db/
      schema.ts, client.ts     the Drizzle schema and client
      migrations/              generated migrations, the custom trigger migration, meta/
      README.md                migrations, triggers and the build check
    shared/
      api/                     zod contracts (requests, responses, routes, commands, portal allowlist)
      engine/                  the cap table engine
      archive/                 the company archive: its tables, digests, manifest, plan, id remap, and the browser's
                               export and restore
      ocf/                     the OCF pin and vendored schemas
    import/                    the import core (Pulley reports and the spreadsheet template)
scripts/check-ledger-triggers.mjs   the build's migration and trigger check
test/                          shared/, server/, db/, import/, web/, support/
docs/                          the guides
```

At the repository root, outside the app, in `.github/scripts/`: the workerd harness (`workerd-smoke/`, with its own
lockfile) and the Insulin-shape and public-content checks.
