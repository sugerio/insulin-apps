# Hosting the apps on insulinapps.com

Every app in this repository runs at its own address, `<app>.insulinapps.com`, with its own checks; releases deploy it.
People create an account and an organization, invite their teammates with a role in every app or in specific apps,
connect AI agents, and use the apps for real work. Data is kept; nothing is reset. How accounts, roles and access work
is in [DESIGN.md](DESIGN.md).

## Architecture

Cloudflare custom domains for the apex, `www` (redirected to the apex), `auth` (redirected to the apex, where sign-in
moved), and every app hostname point to the `insulin-apps-gateway` Worker. The gateway owns accounts, sign-in,
organization membership and roles in its D1 database, then calls the private `insulin-apps-<app>` Workers through
service bindings, with the identity headers the Insulin console sends. Each app has its own D1 database. An app that
owns an engine (Knowledge) also has a second private Worker, `insulin-apps-<app>-engine`, that only the app reaches,
over its own service binding, with the R2 buckets the deploy creates for it and its container image in the account's
registry (DESIGN.md §8.7). App and engine Workers have neither a `workers.dev` address nor a public route. The
gateway deletes expired sessions, tokens and mail records after its writes and once a day on a cron trigger, and
every five minutes, on a second cron trigger, it calls the scheduled path of each app that declares one (DESIGN.md
§8.5). The deploy sets both triggers and the gateway's rate limits (`RL_AUTH`, `RL_APP`, `RL_PUBLIC`); none needs
setting up by hand.

Each `.github/workflows/<app>.yml` file, named after its app, supplies its app name to the shared
`.github/workflows/app.yml` pipeline. On a pull request or a push to `main` that touches that app, the pipeline
installs it, checks its Insulin shape, typechecks, tests, verifies migration drift, builds for Cloudflare, and checks
the build output. For an app with an engine it also installs, builds and bundles the engine as a release does,
typechecks and tests it, and runs its Wrangler dry run, Python tests and container test. Cap Table and Knowledge also
run the local workerd smoke test, Knowledge with its stub engine. It never receives deployment settings and never
deploys.

Only releases are deployed. Once every workflow a push to `main` started has passed, `release.yml` tags it (below)
and calls `.github/workflows/deploy-release.yml` with the version. `.github/scripts/check-deploy.mjs` first checks
that the version is a release on `main` and that the apps exist in it, and which parts passed their latest check: the
newest push run on `main` of the app's workflow, or of Gateway, at or before the release's commit. A release deploys
every app that passed, so anything an earlier release couldn't deploy goes out with the next; an app that didn't
keeps the version it runs, and while the gateway's latest check fails, nothing deploys. Each app is built from the
release's commit in a job without secrets, and a separate `production` job treats the downloaded build as untrusted
before applying that app's migrations and deploying only its private Worker.
The archive is listed before extraction, may contain only regular files and directories under `<app>/.output` (and,
for an app with an engine, the engine's `.output`), and is extracted without its stored ownership or permissions. The
deploy then walks the output without following links, rejects special files and hard links outside the output, and
requires the Worker entry file and asset directory. A failed app deploy doesn't stop the others. Once every app has
deployed, the gateway follows, so new hostnames and service bindings become live with them. Every Worker version is
tagged with the release (`wrangler deploy --tag`). Deploys never overlap: Release runs, which deploy their releases,
and deploys by hand (`deploy.yml`) wait in one queue, the `release` concurrency group, which keeps every waiting run.

An app with an engine has it built and bundled in the same build job and deployed by the same `production` job,
before the app (DESIGN.md §10.1). That job creates the engine's R2 buckets when they are missing, and refuses an
engine and an app that don't serve each other's engine API version, against what production runs. The engine's
container image is tagged with a hash of its inputs. A release builds it only when that tag differs from the one at
the last release that deployed the app, which the check finds by the deploy jobs' names, `Deploy <app> <version>`
(don't rename them); a deploy by hand always builds it. The image goes to the `production` job as an artifact of the
same run, never through a cache, and that job pushes it to the account's registry, with a credential of its own that
lasts four hours, only when the registry lacks its tag, then deploys the engine by the image's digest. The build and
deploy jobs of an app whose image is built allow two and three hours.

Each app's catalog of limits (`insulin.limits`, DESIGN.md §8.8) is written to the gateway's database after its deploy,
once the gateway's tables exist, and again by the gateway's step for every app its run deployed, so the operator
console shows the limits of the version in production.

To retry a failed deploy, run **Actions → Deploy → Run workflow** on `main` with the latest release, the apps (`all` or
their names) and whether to deploy the gateway; it checks the release again. Re-running a deploy's failed jobs is refused,
since it would reuse an earlier attempt's check. An app or the gateway named there whose latest check didn't pass is
refused, and `all` leaves such an app out. A check counts only if nothing its workflow watches changed between its
run and the release (a push with `[skip ci]` starts no run). Going back to an earlier release takes the same with
`rollback` set, and the gateway unticked unless it should go back as well (see Roll back); it's refused when anything
it would deploy has a migration since, because going back past a migration needs the database restored first.

The app deploy builds a fresh Wrangler configuration instead of trusting generated deployment metadata. It accepts
only a valid `compatibility_date`, `nodejs_compat` as the only possible compatibility flag, validated module `rules`,
boolean `no_bundle`, and the primitive `assets` settings `binding`, `html_handling`, `not_found_handling`, and
`run_worker_first`. It logs and ignores every other generated key. The deploy itself always supplies the Worker name,
absolute entry and asset paths, D1 binding, console access mode, and disabled `workers.dev` and preview settings.

The gateway has its own path-filtered workflow. Pull requests and pushes to `main` that change the gateway, its
deployment and discovery scripts, the public docs (`.github/hosting/docs/` and every app's `docs/public/`), or an app's
`package.json` or `src/api.ts`, from which the docs build lists the apps, run gateway typechecks and tests, which build
the docs module first and fail on a page that doesn't build. A release
deploy migrates and deploys the gateway with all discovered app bindings. Custom domains are managed by the Worker
deployment; there is no manual DNS provisioning. After deploying the gateway, the deploy lists its remote secrets and
fails if `SITE_ENV` is present, because a retained secret is not removed merely by omitting it from a new configuration.

The gateway deploy also uploads the docs' images: `.github/hosting/docs/assets/` is the Worker's static-assets
directory (binding `DOCS_ASSETS`, `run_worker_first: true`), uploaded by `wrangler deploy` with the Worker, so the
same Workers Scripts permission covers it. Every request still reaches the gateway first; it serves the directory only
at `https://insulinapps.com/docs/assets/*`. The pages themselves are compiled into the Worker:
the deploy renders them into `src/assets/docs-content.ts` (`npm run build:docs`, never committed) before it migrates
or deploys the gateway, so docs reach `https://insulinapps.com/docs/` with the next release that deploys the gateway.
Keep only images in that directory: everything in it is uploaded.

After every app Worker deploy, the pipeline also uses the Cloudflare API to remove any custom domain or zone route
still attached to that Worker and disables its `workers.dev` and preview URLs. It re-lists all three kinds of public
access and fails the deployment unless none remain. Removed hostnames and route patterns are logged, but the API token
is sent only in the authorization header.

Path-filtered workflows do not report a check on pull requests that do not touch their paths. Branch protection should
therefore require an always-running check such as the repository-wide `Public content` job, not an app or gateway job
that may be absent.

Once every run a push to `main` started has passed, `.github/workflows/release.yml` tags that commit with the next
version, publishes a GitHub Release (the root README's "Releases") and deploys it as above; a push with a failed or
cancelled run gets no version. It tags with a deploy key that only its `release` environment holds, and the "Release
tags" ruleset lets nobody else, org admins aside, create, move or delete a `v*` tag.

## Owner setup

Workers Paid must be enabled for the Cloudflare account before the first deployment. The gateway runs with the
`nodejs_compat` flag (for SAML's XML signature library); the deploy sets it. An app with an engine (Knowledge) also
uses R2 and Containers: enable R2 for the account (R2 Object Storage in the Cloudflare dashboard) before the first
release that deploys one, since the deploy creates the engine's buckets through the API.

1. Create a GitHub environment named `production` that only `main` can deploy to. Add these environment secrets:

   - `CLOUDFLARE_API_TOKEN`
   - `GOOGLE_CLIENT_SECRET`
   - `TURNSTILE_SECRET_KEY`
   - `GATEWAY_SECRET_KEY`: 32 random bytes, base64 (`openssl rand -base64 32`). It seals what the gateway must read
     back (authenticator-app secrets, stored integration credentials, OIDC client secrets), derives each app's
     `SUGER_APP_TOKEN` and signs the member lookup header. Optional, but without it MFA, stored credentials and OIDC
     can't be set up, and apps can't send mail or reports or read their limits and members. Keep a copy in the
     credential vault: replacing it makes everything sealed with the old key unreadable (people turn MFA on again and
     admins re-enter credentials), so don't rotate it casually. After replacing it, deploy the gateway and then every
     app, which gives each app its new `SUGER_APP_TOKEN`.
   - `CLOUDFLARE_ACCOUNT_ID`, a private setting (see [Private settings](#private-settings))
   - `ORG_REQUEST_EMAIL`, a private setting: Insulin Apps support's address, which receives requests for more
     organizations from people whose email domain has all it may have (DESIGN.md §3.1), with Reply-To set to the
     requester. Optional; without it the page at the limit points to `SUPPORT_EMAIL` or the issues instead. Set it
     here only, never in the repository

   Add these environment variables, which are public:

   - `GOOGLE_CLIENT_ID`
   - `TURNSTILE_SITE_KEY`
   - `EMAIL_FROM`
   - `SUPPORT_EMAIL`: the contact shown on the landing, privacy and terms pages, which app deploys also receive as
     `SUGER_SUPPORT_EMAIL`, the support address an app's limit messages name (optional; without it those pages point
     to the repository's issues, and limit messages name no address)
   - `SITE_DOMAIN` only when the domain is not `insulinapps.com`

   GitHub prints a variable's value in the job logs, which anyone can read in this public repository, and masks a
   secret's. So a value that isn't public is a secret, never a variable.

   **App secrets.** An app that lists names under `insulin.secrets` in its `package.json` (DESIGN.md §8.3), such as
   `ESIGN_OTP_KEY`, gets each one that this environment holds, as a secret or else a variable of exactly that name,
   uploaded with its Worker; names that aren't set are skipped and named in the deploy log. Add them here, as secrets
   for anything confidential. They reach only that app's deploy step, never another app, the gateway or a build.

2. Create an account-owned Cloudflare API token scoped to the account and the site's zone. Grant:

   - Account · Workers Scripts · Edit
   - Account · D1 · Edit
   - Account · Workers R2 Storage · Edit (an engine's buckets)
   - Account · Containers · Edit (an engine's containers, and the registry credential that pushes its image)
   - Account · Email Sending · Edit
   - Account · Account Settings · Read
   - Zone · Workers Routes · Edit
   - Zone · Zone · Read

3. Create a Google OAuth web client. Register this exact redirect URI:

   `https://insulinapps.com/auth/google/callback`

   Sites set up before sign-in moved to the apex registered `https://auth.insulinapps.com/auth/google/callback`; add the
   apex URI (keep the old one until the deploy is out), because Google compares the exact redirect URI.

   On its Branding page, set the application home page to `https://insulinapps.com`, the privacy policy to
   `https://insulinapps.com/privacy` and the terms of service to `https://insulinapps.com/terms`, and list
   `insulinapps.com` as an authorized domain: Google refuses to publish the app without them. Then publish it from the
   Audience page so that any Google account can sign in. With a different `SITE_DOMAIN`, register the same paths on
   that domain instead. Put the client ID and secret in the matching GitHub environment settings. Google sign-in can be
   disabled by leaving both settings empty.

   Turn on **Session age claims** for this client in Google Auth Platform (Advanced settings), so that Google reports
   when the person last signed in (`auth_time`) and a person can confirm it's them with Google (DESIGN.md §5.1).
   Without it, a Google confirmation is refused and people confirm another way (password, two-step code).

4. Create a managed Turnstile widget for the site's domain and add its site and secret keys to the environment.

5. Onboard the sending domain with Cloudflare Email Service. Set `EMAIL_FROM` to an approved sender, either as a bare
   address or `Display Name <address>`. An app that sets `insulin.mailSender` sends from that local part at the same
   domain (Cap Table: `captable@<domain>`); the deploy allows it on the `EMAIL` binding, so the domain must accept
   that address too. Check it with one message from the app in a test organization before relying on it.

6. Before the first deployment, delete every A, AAAA and CNAME record on the apex, `www`, `auth` and app hostnames
   (a registrar's parking records, for example). Cloudflare refuses to attach a Worker custom domain to a hostname
   that has records it didn't create ("externally managed DNS records", code 100117). Keep MX and TXT records. The
   deploy then attaches every hostname to the gateway and creates its DNS records; don't add records for these
   hostnames by hand.

7. Lock release tags once. Signed in to the GitHub CLI as an org admin, with `ssh-keygen` installed, run from a clone of
   the repository:

   ```bash
   .github/scripts/configure-release-tags.sh
   ```

   It creates the `release` environment, which only `main` can use and which needs no approval; a write deploy key,
   whose private half goes straight into that environment's `RELEASE_DEPLOY_KEY` secret and is never printed; and the
   "Release tags" ruleset, which lets only that key and org admins create, move or delete a `v*` tag. Because the
   ruleset lets every deploy key through, it stops before changing anything if the repository has another write
   deploy key. It prints what it set when it's done. Until it has run, `release.yml` plans releases but can't tag
   them. It targets `sugerio/insulin-apps`; set `GH_REPO` for a fork.

8. Allow `pull_request_target` for one workflow: in the repository's (or the organization's) **Settings → Actions →
   Policies**, add an Actions event policy targeted at `.github/workflows/commit-messages.yml` alone that allows the
   `pull_request_target` event. An event policy is an allowlist: one that covers every workflow and lists only this
   event would stop the others (`push`, `pull_request`, `workflow_run`, `workflow_dispatch`, `schedule`), and with
   them CI, releases and deploys. The "Commit messages" workflow runs on this event, so that a line telling GitHub to
   skip workflows can't reach `main` in a squash merge, and GitHub blocks the event by default in public repositories
   without such a policy from December 2, 2026. The workflow runs the default branch's code, reads the pull request's
   commits as data, and has a read-only token.

9. **The operator console** (optional; DESIGN.md §11), at `https://insulinapps.com/super` for Insulin Apps staff.
   In the company's Google Workspace Admin console, under **Apps → Web and mobile apps → Add app → Add custom SAML
   app**, create a SAML app for it alone (named, say, "Insulin Apps operator console"):

   - From **Google Identity Provider details**, copy the SSO URL, the entity ID and the certificate into the
     `production` environment's secrets `SUPER_SAML_IDP_SSO_URL`, `SUPER_SAML_IDP_ENTITY_ID` and
     `SUPER_SAML_IDP_CERT` (the whole PEM, `-----BEGIN CERTIFICATE-----` lines included), private settings like the
     two below.
   - **Service provider details:** ACS URL `https://insulinapps.com/super/saml/acs`, entity ID
     `https://insulinapps.com/super`, name ID format `EMAIL`, name ID **Basic Information › Primary email**. Leave
     "Signed response" as it is: the console accepts a signed response or a signed assertion.
   - **Attribute mapping:** First name to `firstName`, Last name to `lastName`; under **Group membership**, pick the
     operators' Google group and name the app attribute `groups` (exactly). Google sends the group's name; members of
     a group nested in it count too.
   - **User access:** turn the app on for that group only, off for everyone else. The console also refuses anyone whose
     assertion doesn't list the group, so either lock alone keeps others out.
   - Set the secret `SUPER_GOOGLE_GROUP` to the group's **name**, exactly as Google shows it (not its address; check
     with the app's **Test SAML login** that the assertion's `groups` holds it), and the secret `SUPER_ADMIN_EMAILS` to the admins' addresses
     (commas or spaces between them): they may also suspend, disable and reinstate organizations and accounts, and
     create organizations past an owner domain's limit. Keep these addresses in GitHub only, never in the repository.

   Without all of the first four secrets the console isn't there (every `/super` path is a 404). For its Cloudflare
   page, create a second, read-only account API token with **Account · Account Analytics · Read**, **Account ·
   Workers Scripts · Read** and **Account · Containers · Read** only (the last for the app engines' container
   instances), and add it as the environment secret `SUPER_CLOUDFLARE_API_TOKEN`; the deploy gives the
   gateway its own `CLOUDFLARE_ACCOUNT_ID` with it. Never give it a D1 or R2 permission: even D1 Read can query the
   apps' databases, and Workers R2 Storage Read reads every file in an engine's buckets, which the console must not
   reach. Signing in to the console also needs no change to Google's OAuth client of step 3: the console never uses it.

Once setup is complete, run **Actions → Deploy → Run workflow** on `main` with the latest release, `all` apps and
the gateway (the next green merge to `main` releases and deploys too). Step summaries link the affected public
addresses. On a new Cloudflare account, leave `GATEWAY_SECRET_KEY` out of the environment for that first deploy, then
add it and run Deploy the same way again. With the key, each app is deployed with a service binding to the gateway
Worker (`SUGER_GATEWAY`, for the gateway's endpoints: mail, usage reports, limits, members and the integration
proxy), and Cloudflare refuses a binding to a Worker that doesn't exist yet; the gateway, deployed after the apps,
binds every app. Without the key, the apps go first with no binding, and the gateway after them; the second deploy
then binds each app to it. An app's binding to its own engine is no such problem: the engine deploys first, in the
app's job.

## Operations

### Rotate secrets

Replace the relevant secret in the GitHub `production` environment, then run **Actions → Deploy → Run workflow** on
`main` with the latest release: for a gateway setting, with no apps; for an app's setting, with that app. Secrets are
uploaded with `wrangler deploy` (`--secrets-file`), so the new version starts with the new values. After rotating the
Cloudflare token, deploy the latest release with `all` apps and the gateway to verify each. Never put a value in a
workflow file, command argument, issue, or log.

To replace the release deploy key, run `.github/scripts/configure-release-tags.sh --rotate` as an org admin: it adds a
new key, stores it as `RELEASE_DEPLOY_KEY` and deletes the old one.

### Private settings

These settings aren't public, so each is a secret of the `production` environment, never a variable: GitHub prints a
variable's value in the job logs, which anyone can read here, and masks a secret's.

| Secret | What |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account the platform deploys to; the gateway also gets it as `SUPER_CLOUDFLARE_ACCOUNT_ID` when `SUPER_CLOUDFLARE_API_TOKEN` is set |
| `ORG_REQUEST_EMAIL` | Where requests for more organizations go (owner setup step 1) |
| `SUPER_SAML_IDP_ENTITY_ID`, `SUPER_SAML_IDP_SSO_URL`, `SUPER_SAML_IDP_CERT` | The operator console's SAML app (owner setup step 9) |
| `SUPER_GOOGLE_GROUP` | The operators' group |
| `SUPER_ADMIN_EMAILS` | The operators who are admins |

`deploy-release.yml` takes each one from its secret alone. While any of them is still a variable, of the `production`
environment, the repository or the organization, each of the deploy's production jobs stops at "Refuse private settings
kept as variables", naming each such variable and never its value, before the release is checked out or anything is
deployed: move it (below), then run **Deploy** with the latest release. A job sees the environment's variable of a name
before the repository's, and the repository's before the organization's, so delete it in all three. Never turn on debug
logging for a deploy while a private value is a variable: neither the `ACTIONS_STEP_DEBUG` or `ACTIONS_RUNNER_DEBUG`
secret or variable nor **Enable debug logging** on a re-run (which turns on both), a refused one included. Step debug
logging logs what each expression reads, the guard's own check included, and the runner reads each step's env before
its condition, so it logs the env of the steps the guard skipped too (each app's `toJSON(vars)`). Runner debug logging
adds the runner's own logs to the run's, and they hold every variable of the job from its start. No step can refuse
either in time.

The gateway's Worker gets them as Worker secrets, which Wrangler's deploy log lists as `(hidden)`. Wrangler never
deletes a secret that a deploy leaves out, and the new version would inherit it, so when one of them is no longer set,
the gateway's deploy deletes it from the Worker before it puts the new version out: an unset setting still turns off
what it turned off as an empty variable (the console without all four of its settings, an admin no longer listed).

A delete that fails before the deploy, for whatever reason (Cloudflare refuses every secret edit while the gateway's
latest version isn't the one deployed, after a `wrangler rollback`), is tried again right after the deploy has put the
new version out, which has the setting until then: a job cancelled or stopped in between leaves it on. One that fails
then too fails the job, once the others were tried, naming each setting the gateway still holds. A list of the gateway's
secrets that fails stops the deploy before the new version goes out, naming what it may still hold, unless Cloudflare
says the gateway doesn't exist yet. What such a setting turns on stays on until it is deleted: run Deploy by hand again
with the same release (a re-run of the failed job is refused), or delete it with `wrangler secret delete <name> --name
insulin-apps-gateway`. To turn one off at once, delete it from the gateway that way too, after deleting its GitHub
secret, which a deploy would put back.

To move one from a variable to a secret:

1. In **Settings → Environments → production**, add a secret of the same name with the variable's value: open the
   variable and copy its value (for `SUPER_SAML_IDP_CERT`, the whole PEM).
2. Delete the variable there, and any variable of that name in the repository's and the organization's **Secrets and
   variables → Actions**. Until all are gone, every deploy stops at its guard: each app's deploy step gets every
   variable its job sees (an app's declared secrets may come from them, DESIGN.md §8.3), which its log would show.
   Change a value only after that, in the secret.

To read which secrets a deploy gave the gateway, check its log for the names under "Your Worker has access to the
following bindings", never for their values.

### Allow a domain more organizations

Each email domain may have two organizations at a time, and each address at a public mail provider two of its own
(DESIGN.md §3.1). The owner domain is the registrable domain of the address (`example.com` for an address at
`eu.example.com` or at `example.com`; `example.co.uk` under `.co.uk`), and its subdomains' organizations count with it.
A request for more reaches `ORG_REQUEST_EMAIL` with the owner domain to allow and the command to run; reply to the
requester (the message's Reply-To) and, if you agree, allow it from the repository root with the Cloudflare credentials
the workflow uses (`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment, or `wrangler login`):

```bash
npm ci --prefix .github/hosting/gateway
node .github/hosting/scripts/allow-orgs.mjs --domain 'example.com' --max 5 --note "Approved request" --remote
```

`--domain` is the owner domain exactly as the request names it: a registrable domain, or for someone at a public mail
provider their address (a Gmail address without dots, at gmail.com). The script refuses a subdomain, a provider's own
domain or an address that isn't at a provider, and says which owner domain counts instead. When the request shows
`DOMAIN` in place of the domain, its owner domain has characters the script refuses: check the address by hand before
deciding what to allow. `--max` is the total that domain may have, from 0 to 1000 (0 closes it); running the command
again replaces the number. Without `--remote` it changes the local development database instead. The script refuses
anything but a plain domain or address and a short plain note, and runs the gateway's wrangler with Node, without a
shell (`node node_modules/wrangler/bin/wrangler.js d1 execute insulin-apps-gateway`), so it works the same on Windows.
The person then creates the organization themselves at `/orgs/new`. To go back to the default, set `--max 2`.

### Suspend, disable or reinstate an organization or account

In the operator console (`https://insulinapps.com/super`, owner setup step 9), an admin opens the organization or
the person, chooses **Suspend** (pause while you look into it), **Disable** (end it for abuse or fraud, which also ends
an account's sessions and AI agents, or an organization's AI agents, API clients, invitations and SCIM tokens, for
good) or **Reinstate**, and gives a reason, which the audit log keeps and the people concerned never see. It applies at
once (DESIGN.md §11.3). For someone at their
owner domain's organization limit who asked for one more, an admin can create it for them under **Organizations ›
Create an organization for someone**, or raise the domain's limit with `allow-orgs.mjs` (above) so they create it
themselves.

To add or remove an operator, change the Google group's members; an admin, the `SUPER_ADMIN_EMAILS` secret, then
deploy the gateway.

### Add an app

Add a top-level directory with a `package.json` and `src/api.ts`. Its directory name must follow the repository app-name
rule and must not be reserved. Every organization shares one deployment of the app, so the app must keep each
organization's data apart: scope everything by the console organization (`getCurrentUser().organizationId`), as Cap
Table does. Set `displayName` and `description` in `package.json`, include D1 migrations under
`src/app/db/migrations`, and make sure the normal checks pass. An app that needs public paths, mail, runtime secrets,
scheduled work, limits or an engine declares them under `insulin` in `package.json` (DESIGN.md §8); add its secrets to
the `production` environment before its first deploy. A new `insulin.scheduled` path is ticked once the gateway has
been deployed with it (a release deploys the gateway after its apps). An app with an engine needs R2 enabled and the
deploy token's R2 and Containers permissions (owner setup) before its first release, which creates its buckets,
builds and pushes its image and deploys the engine before the app. Copy `.github/workflows/captable.yml` to
`.github/workflows/<app>.yml`, then change the workflow name to the app's directory name, the app path entries, and
`with.app`, and add the workflow name to the `workflows` list in `.github/workflows/release.yml`. Repository-wide CI
enforces that every discovered app has this workflow, named after it, that no app workflow names a missing app, that
only CI, Gateway and the apps' own workflows run on a push, and that `release.yml` starts after every one of them.

The release that first includes the app creates its D1 database, deploys its private Worker, and then deploys the
gateway with its hostname and service binding. When one release adds several new apps, the gateway deploys once, after
all of them.

### Roll back

To go back to an earlier release, run **Actions → Deploy → Run workflow** on `main` with its version, the apps to
deploy and `rollback` set, and untick **Deploy the gateway too** unless the gateway should go back as well (it's on by
default). It refuses when anything it would deploy has a migration since (an engine's Durable Object migrations
included), and an app and engine that wouldn't serve each other's engine API version (DESIGN.md §10.1). Otherwise,
Cloudflare keeps Worker versions, each tagged with its release. With the same account credentials used by the
workflow, use the gateway package's pinned CLI to inspect deployments and run `wrangler rollback --name
insulin-apps-<app>` for only the affected app. A `wrangler rollback` by hand checks none of that, so roll back an app
with an engine, or the engine itself, only with the Deploy workflow. Roll back `insulin-apps-gateway` separately only
when the gateway itself changed. When both need rollback, roll back the app Worker before the gateway. D1 migrations
are forward-only and are not rolled back; confirm that the older Worker remains compatible with the migrated schema,
and with the data the newer one wrote: Cap Table can't go back before its ledger engine 1.1.0 once any company has
recorded a repurchase (`captable/AGENTS.md`, "The ledger"), so roll it forward.

A release from before the [private settings](#private-settings) became the gateway's Worker secrets would bind them as
vars again. Its Wrangler lists each var in the job's log, whether Cloudflare takes the deploy or refuses it, cut to its
first 37 characters when the value is 40 or longer, and GitHub masks a secret's whole value or a whole line of it, never a
part: the start of the admin list, of the SAML settings and of any other long one would show. So the gateway job refuses
such a release before its deploy script gets any of them, after the apps it deploys: roll the gateway forward, or roll
back the apps alone (untick the gateway).

After a rollback, revert or fix the change on `main` before anything else merges: every release deploys every app
whose latest check passed, so the next one, whatever it changes, would put the broken version back.

## Troubleshooting

- **A workflow says the deploy is not configured:** add `CLOUDFLARE_API_TOKEN` to the `production` environment.
- **The gateway deploy could not delete what is no longer set:** each setting it names is still in force. Run Deploy by
  hand again with the same release, or delete it as [Private settings](#private-settings) says.
- **The gateway job refuses a release from before its private settings:** roll the gateway forward, or roll back the
  apps alone ([Roll back](#roll-back)).
- **App preflight lists a missing setting:** add `CLOUDFLARE_ACCOUNT_ID`, as a secret. Gateway preflight also requires its
  Turnstile and email settings; a Google client ID requires its client secret.
- **A custom domain fails with "externally managed DNS records" (code 100117):** delete the A, AAAA or CNAME records
  on that hostname, then run **Deploy** with the latest release. Otherwise check the token's permissions (Workers Scripts
  and, on the zone, Workers Routes and Zone read) and that the hostname is not attached to another Worker. Do not
  create manual replacement records.
- **A gateway deploy says an app Worker was not found (code 10143):** a new app wasn't deployed (its latest check
  didn't pass, so the release held it back), and the gateway can't bind it yet. Fix the app, or re-run its failed
  check; the next release then deploys it and the gateway, or run **Deploy** with the latest release.
- **An app deploy says the gateway Worker was not found (code 10143):** the gateway doesn't exist yet, as on a first
  deploy with `GATEWAY_SECRET_KEY` set. Deploy once without the key, then add it and deploy again (first deploy,
  above).
- **An app deploy cannot prove the Worker is private:** check the account and zone permissions, the `SITE_DOMAIN`
  value, and the reported Cloudflare API error. The deploy deliberately stops if any lookup, removal, or verification
  is incomplete.
- **A gateway deploy reports `SITE_ENV`:** remove the retained production secret with
  `wrangler secret delete SITE_ENV --config <gateway-config>`, then run **Deploy** with the latest release. Never
  configure `SITE_ENV` on the production Worker.
- **A migration fails:** stop. Fix it with a new forward migration; never edit or delete a migration that may already
  have been applied.
- **An app deploy says the registry has no image for its engine** (an earlier push failed, and this release didn't
  build one): run **Deploy** by hand with the same release and app; a deploy by hand always builds the image and
  pushes it.
- **An app or engine deploy refuses the engine API version:** the engine in production doesn't serve the version the
  app calls, or the new engine doesn't serve the one the app in production calls. Ship the change in steps: first an
  engine that serves both versions, then the app, then an engine that drops the old one.
- **Creating an engine's R2 bucket, its registry credential or its containers fails:** check that R2 is enabled for the
  account and that the deploy token has Workers R2 Storage and Containers edit permissions.
- **Email fails:** confirm Email Service onboarding, the approved sender, and that `EMAIL_FROM` contains that address.
  If only one app's mail fails, check that the domain accepts the app's own sender (`insulin.mailSender`).
- **A deploy job stops at "Refuse private settings kept as variables":** each setting it names is still a variable of
  the `production` environment, the repository or the organization. Make it a secret and delete the variable, as
  [Private settings](#private-settings) says, then run **Deploy** with the latest release.
- **A deploy stops on an app's credential key:** the app's `insulin.credentialKey` must be a secret of the
  environment, and never also a variable. Delete the variable of that name, or set the secret, and deploy again.
- **Google redirects fail:** compare the registered redirect URI character-for-character with
  `https://<SITE_DOMAIN>/auth/google/callback` (the apex, not `auth.`).
- **Turnstile rejects every form** ("Please complete the security check" although the widget says Success): the
  gateway's log line says why (Workers Logs, the `insulin-apps-gateway` Worker). `turnstile_misconfigured` with
  `invalid-input-secret` means the environment's `TURNSTILE_SECRET_KEY` isn't the secret of the widget whose site key
  is `TURNSTILE_SITE_KEY`: set it to that widget's secret, then release again (until then,
  `wrangler secret put TURNSTILE_SECRET_KEY --name insulin-apps-gateway`, signed in to the account the deploy uses,
  fixes the running version). `turnstile_wrong_hostname` means the token was issued on a hostname other than
  `SITE_DOMAIN`. A widget that doesn't permit the site's hostname shows an error instead of Success, and the gateway
  logs nothing: check the widget's hostnames. Rotate both keys together when replacing the widget.
- **An app is missing:** run `node .github/scripts/list-apps.mjs` and fix the directory name or required files it
  reports, then run `node .github/scripts/check-app-workflows.mjs` to verify its workflow.
- **Release can't tag a version** (`Couldn't tag … as v…`, a permission error, or a missing `RELEASE_DEPLOY_KEY`): run
  `.github/scripts/configure-release-tags.sh` again as an org admin; the next run of Release, at the latest hourly,
  tags every waiting version in order. If it says the runs of the latest release's push aren't among those GitHub
  lists, run **Actions → Release → Run workflow** on `main` with the next minor version, such as `v0.2.0`. Never
  create the tag by hand.
