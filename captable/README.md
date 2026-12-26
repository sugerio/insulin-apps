# Cap Table

Cap Table is your company's equity record. It keeps track of who owns what (shares, stock options, warrants and
SAFEs), how each holding came about, and how it vests. Employees, advisors and investors can open it to see their own
holdings, and nobody else's.

It is an Insulin app: you start from it in the Insulin console, change it with the AppBuilder if you want to, preview it
and publish it. It brings its own database. It sends its e-mail through Insulin Apps, from its own `captable@` address
on the platform's mail domain, and sends agreements for signature through Esign, Insulin's e-signature app, once an app
admin connects it.

## What it does

- **The cap table, as of any date.** Issued and outstanding shares, fully diluted ownership, every share class and
  equity plan, and every holder's position, calculated from the full history for whichever date you pick.
- **Set up by import.** Import Pulley's standard reports, or fill in the Cap Table spreadsheet template; check a
  plain-language preview; import your cap table in one step.
- **Stakeholders.** Founders, employees, advisors, investors and institutions, with their details and e-mail addresses.
- **Option grants and vesting.** Record an approved ISO or NSO grant from a plan, signed or still awaiting signatures,
  with its vesting schedule and exercise price. Vesting, what can be exercised, and every deadline are worked out for
  you.
- **E-signature.** Send a grant's documents for signature through Esign: the holder and a company signatory sign inside
  Cap Table, and the signed copy is kept with the grant, which is then marked executed.
- **Exercises.** Record an exercise a holder reports, with the payment, the fair market value and the tax details. The
  app creates the resulting shares.
- **Stock certificates.** Cap Table generates each share lot's stock certificate as a PDF, for admins to download from
  the share's page and for the holder from their own view; it shows void once the shares are no longer outstanding.
- **Terminations.** Stop vesting when someone leaves, today or on a future date. The app shows what is cancelled, what
  goes back to the pool, and how long the person has to exercise.
- **Repurchases.** Record a repurchase of a leaver's unvested restricted shares once it is done and paid outside the
  app, with the notice to the holder.
- **409A valuations.** Record each valuation. The app tracks when it expires or needs review, and won't price a new
  grant without a valid one (or counsel's memo).
- **Documents.** Keep agreements, board consents, certificates and valuation reports with the records they belong to,
  and choose which ones a holder can see.
- **Reports.** Download the cap table, the raw cap table, stakeholders, vesting details, exercise history and the audit
  log.
- **Form 3921.** Prepare and issue Form 3921 for each ISO exercise, deliver Copy B by e-mail (with consent) or on
  paper, and export Copy A as the CSV you upload to the IRS's IRIS portal.
- **Mail.** Holders hear about their exit, a recorded exercise and its corrections, a Form 3921 ready, and a changed
  sign-in address; app admins hear about the company's own problems. New companies hold holder mail until an app admin
  has checked it.
- **System.** App admins freeze the records for an incident, verify the ledger, watch mail and the scheduled work,
  keep an approved staff list, and export the company archive: one file with every record and document, which restores
  into another organization.
- **A permanent history.** Every change is recorded with who made it and when. A mistake is corrected by reversing the
  change, never by rewriting history.
- **Built-in Docs.** **Docs**, in everyone's navigation, explains how to use Cap Table and what holders see,
  and covers the basics of equity in plain words (share counts, common and preferred stock, stock options and vesting,
  ISOs and NSOs, 409A valuations, SAFEs, dilution), with a glossary.

## Who it's for

Private companies that keep their own equity records: founders, and the finance, legal or people team who look after
the cap table. It is a natural next step for companies leaving Pulley, and the spreadsheet template serves everyone
else. Everyone who holds equity (employees, former employees, advisors, investors) can be given a view of their own
holdings.

## Good to know

- **Classes, plans and holdings come in with the import.** Share classes, equity plans, issued shares, option grants,
  warrants and SAFEs are set up by importing Pulley's reports or the spreadsheet template into a new company. After
  that, the app records new option grants, exercises, terminations, repurchases and cancellations; it has no forms to add share
  classes or plans, or to issue shares.
- **Little e-mail.** Cap Table e-mails holders about their exit, a recorded exercise, a correction of either, a Form 3921
  ready (to those who consented) and a changed sign-in address, and its app admins about its own problems. Tell people
  yourself about anything else.
- **No payments.** Payments happen outside the app and are recorded in it. Agreements are signed through Esign, or
  elsewhere and uploaded.
- **Little background work.** Scheduled terminations and option expiries take effect when an owner, admin or editor
  opens the dashboard or chooses **Process due items** there, and every day once a company turns that on. On a timer,
  Cap Table also sends mail, checks each ledger daily, and reports its usage.
- **Back it up yourself.** Cap Table makes no backups of its own. An app admin exports the company archive at least
  monthly (Needs attention reminds after 35 days), and the company keeps it encrypted; see the
  [runbook](docs/runbook.md).
- **Hourly usage counts.** On insulinapps.com, the platform calls Cap Table every five minutes, and once an hour Cap
  Table sends it counts for each organization (whether its company is set up; its stakeholders, share classes, equity
  plans, securities, ledger transactions, documents, valuations and exercise requests; the size of its documents) and
  the database's size, so that Insulin Apps can watch usage and plan capacity. Never names, e-mail addresses, amounts or
  documents.
- **Not a valuation, tax or legal service.** It records 409A valuations but doesn't perform them. It prepares Form 3921
  and its CSV, but you upload the CSV to IRIS under your company's TCC yourself; it doesn't file other tax forms or give
  advice.
- **One company per Insulin organization.** Switching organizations in the Insulin console switches the company Cap
  Table opens; each organization sets up or imports its own company independently.
- **Companies created before organization ownership was added belong to no Insulin organization and are not shown.**
  Cap Table does not assign or adopt them automatically.
- **Not supported:** RSUs, SARs, phantom stock, convertible notes and profits interests.

## Getting started

1. **Start from Cap Table.** In the Insulin console, choose **New app**. Under **Or start from a template**, choose **Use
   template** on Cap Table, keep or change the app's name, and choose **Create app**. The AppBuilder opens the app ready to
   use, on a live preview; ask its chat for any changes. (The console lists templates once the platform's template
   catalog includes this repository.)
2. **Try it in the preview.** In the preview a "Preview mode" strip says you are a stand-in owner, so you can set up a
   practice company, run a practice import and try every screen. The preview keeps its own practice database in your
   browser: nothing you do there reaches the published app.
3. **Publish.** Choose **Publish**. The platform builds the app and gives it its own database. Keep the app's access
   setting on **Console**: Cap Table relies on the console to know who is using it, and opened any other way it only
   says "Open this app from the Insulin console".
4. **Give people access.** In the console, give each person a role on the app (see [Who can do what](#who-can-do-what)).
5. **Set up your company.** The first owner, admin or editor to open the published app chooses how to start: **Start with an
   empty company**, **Import from Pulley**, or **Import from a spreadsheet** (with **Download the template**); app
   admins can also **Restore from a Cap Table archive**. An empty
   company asks for its name, legal name, state and date of incorporation, time zone (which decides when "today" starts
   for vesting and deadlines) and fiscal year end; you can still import into it later, as long as nothing has been added
   to it. Everyone else sees that Cap Table isn't set up yet. For anyone new to cap tables, the setup page links to the
   built-in docs (**Learn about cap tables**).
6. **Bring in your cap table.** Follow [Importing your cap table](docs/importing.md), then see
   [Using Cap Table](docs/using-cap-table.md) for everyday work.

## Who can do what

Cap Table uses the role each person has in the Insulin organization, or on Cap Table alone. There are no separate
accounts or passwords.

| Role | In Cap Table |
|---|---|
| Owner, Admin | Manage the cap table, and what only an Admin may do: reversals and merges, payment instructions, the e-signature connection, tax forms, the System page and the company archive. |
| Editor | Manage the cap table: the import, stakeholders, grants, exercises, terminations, valuations, documents, settings and reports. |
| Viewer (and User, in the Insulin console) | The holder view: their own holdings only. |

On insulinapps.com, an organization's owners and admins can also give someone access to Cap Table alone (Admin, Editor
or Viewer of the app), and its owner can make **custom roles** for Cap Table from three permissions, which
`package.json` declares under `insulin.permissions`:

| Permission | What it allows |
|---|---|
| Record changes | Record and reverse equity changes, run imports and manage documents; includes viewing the whole cap table. |
| View the cap table | The whole cap table, stakeholders, reports and documents, read only, with personal details; bank account numbers and the EIN partly hidden. |
| See own holdings | The holder view, matched by e-mail address. |

- **Holders are matched by e-mail.** A Viewer sees the stakeholder records that carry the e-mail address of their
  account as the person's own address (not as a contact for an institution); capitals don't matter. If someone sees no
  holdings, add their e-mail address to their stakeholder record.
- **Making changes needs an e-mail address** on the person's profile.
- **People who hold equity** can't record changes to their own stakeholder record or holdings: someone else who manages
  the cap table has to. Those who manage it see their holdings in the cap table itself; the holder view is for Viewers.
- **About the Editor role:** an editor changes the cap table just as an admin does (and, in the Insulin console, can also
  publish the app). Give it only to people you would trust with the whole cap table.
- **AI agents and API clients** (on insulinapps.com) act with the role and permissions of the person who connected
  them, or the role the client was given, and their changes are in the history like any other.

## The holder view

When a holder opens Cap Table they see:

- their shares, options, warrants and SAFEs (each SAFE with its status and, once converted, the shares it became), with
  vesting progress and upcoming vesting dates;
- for each option: how much has vested, what they can exercise now and until when, and the exercise price;
- **How to exercise**: your instructions, the form to use and how to pay;
- the documents you have made visible to them, and the company resources you share with all holders;
- **Docs**: what they see and how to read it, how exercising works, and the basics of equity.

They never see the cap table, other holders or ownership percentages. Everyone in the company workspace can open any stakeholder
and choose **Preview as stakeholder** to see that person's holdings, exercise instructions and documents as they see
them; the holder's **Docs** entry isn't part of the preview.

## Guides

| Guide | For |
|---|---|
| **Docs**, in the app | Everyone: getting started, importing, everyday tasks, the holder view, equity basics and a glossary. |
| [Using Cap Table](docs/using-cap-table.md) | Owners, admins and editors: everyday tasks. |
| [Importing your cap table](docs/importing.md) | Whoever sets up the company: from Pulley or the spreadsheet template, step by step in the browser. |
| [Architecture](docs/architecture.md) | Developers: how the app works. |
| [Runbook](docs/runbook.md) | App admins and platform operators: backups, the restore drill, suspected tampering, the credential key, rollbacks. |
| [AGENTS.md](AGENTS.md) | AI coding agents (including the Insulin AppBuilder) and contributors: the rules of the codebase. |
| [src/app/db/README.md](src/app/db/README.md) | Anyone changing the database: migrations, triggers and the build check. |

## For developers

Cap Table is one npm package on the Insulin app template: Vite, React and Nitro, with Drizzle on Cloudflare D1. It needs
Node 22.

### Run it locally

```bash
npm ci
npm run dev        # http://localhost:3000
```

Locally, as in the AppBuilder preview, there is no console identity, so the app treats you as a stand-in owner (the
"Preview admin"). The data lives in `.suger/data/app.sqlite`, and pending migrations apply when the app opens it. Delete
the file to start over.

### Test, typecheck, build

```bash
npm test             # vitest: the "node" project (test/shared, server, db, import) and "web" (test/web, jsdom)
npm run typecheck
NODE_ENV=production NITRO_PRESET=cloudflare_module npm run build   # what publishing runs; writes .output/
```

`npm run build` first runs `scripts/check-ledger-triggers.mjs`, which replays the migrations on an empty database and
stops the build if a migration fails or a ledger trigger goes missing. From the repository root,
`node .github/scripts/check-insulin-app.mjs captable` checks that the app keeps the shape the platform expects (add `--built`
after a build), and `node .github/scripts/check-public-content.mjs` checks that nothing private has slipped into the repository.
CI runs all of them.

### Run it in workerd

`.github/scripts/workerd-smoke/` at the repository root runs the production build the way Cloudflare does. It builds the app,
applies its migrations to a local D1 database, starts it with `wrangler dev --local`, and drives the main paths with
synthetic data and console identities: health, identity and setup, an import from the spreadsheet template, the cap
table and dashboard, a holder's view, ledger verification, and document uploads and downloads up to 10 MiB. Against
local stand-ins for the platform's mail relay and token endpoint and for Esign, it sends a grant for signature, runs the
tick that sends the signing link and brings the signed agreement back, and exports the company archive, abandons an
import and restores the archive both ways. It always stops the worker and the stand-ins and removes its scratch files,
and prints the worker's log if a check fails. CI runs it after the app's checks.

```bash
npm ci                          # here, in captable/: the build uses the app's dependencies
cd ../.github/scripts/workerd-smoke
npm ci
node smoke.mjs                  # add --skip-build to reuse the last build
```

### Database changes

Edit `src/app/db/schema.ts`, run `npm run db:generate`, and commit what it writes under `src/app/db/migrations/`. Never
edit generated migrations by hand: publishing refuses an app whose migrations are out of step with its schema. Tables
with triggers take additive changes only; [src/app/db/README.md](src/app/db/README.md) explains why, what the build
check catches, how to write a custom migration, and how to recover from a publish that fails while migrating.

The AppBuilder provides drizzle-kit. Locally, install the versions the publish pipeline uses once, outside the project,
and put them on your `PATH`:

```bash
npm install --prefix "$HOME/.cache/drizzle-tools" --no-audit --no-fund drizzle-kit@0.31.11 drizzle-orm@0.45.3
PATH="$HOME/.cache/drizzle-tools/node_modules/.bin:$PATH" npm run db:generate
```

### How the app fits the Insulin layout

```
index.html, src/main.tsx           the page and its entry point
src/api.ts                         every /api/** request: the platform's own routes (withSuger), then the app's
src/platform.local.ts              the runtime: the local preview (process.env, a SQLite file) ...
src/platform.worker.ts             ... or the Cloudflare Worker (env, the D1 binding)
src/local-d1.ts                    the preview's D1-compatible database
src/suger-app-builder-runtime.tsx  the AppBuilder's preview bridge (inert once published)
vite.config.ts, drizzle.config.ts  build and migration settings
src/app/                           Cap Table itself
  App.tsx, router.tsx              React root and routes: the admin workspace, the holder view, first-run setup, the docs
  pages/, components/, lib/        the React app; api/ and auth/ hold its API client and the console identity
  pages/docs/                      the in-app Docs: one topic per file, as static TSX
  server/router.ts                 handleAppRequest(request): hands every app request to the Hono API in server/
  server/lib/usage-metrics.ts      the hourly usage report the platform's tick sends (POST /api/scheduled)
  db/                              the Drizzle schema, migrations and README
  shared/                          contracts (zod) and the cap table engine, imported as #shared
  import/                          the import core: Pulley's reports and the spreadsheet template to a preview and a plan
scripts/check-ledger-triggers.mjs  the build's migration and trigger check
test/                              vitest suites by area
docs/                              the guides
```

In this list, everything outside `src/app/`, `scripts/`, `test/` and `docs/` comes from the platform template and stays
byte-identical to it: the platform upgrades those files and relies on how they behave.
`test/server/framework-template.test.ts` pins the contents of the platform's files under `src/`.
[Architecture](docs/architecture.md) covers the request path, the ledger and the database.

## License

MIT: see [LICENSE](../LICENSE). The vendored Open Cap Table Format schemas are © Open Cap Table Coalition under their own
license: see [NOTICE](NOTICE).
