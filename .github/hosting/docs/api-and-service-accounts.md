---
title: API access with OAuth clients
description: Create an OAuth client on an app's API access page, get a client-credentials token, rotate its secret without downtime, and call the app's API, starting with GET /api/catalog.
order: 5
---

This page explains how your own software calls an Insulin app's API: create an OAuth client on the app's **API access**
page, get a token, and call the app's `/api/*` endpoints. It is for developers connecting another system (a script, a
back office, a product that embeds an app) and for the organization's owners and admins who create the clients. For a
personal app such as Taxi, you create your own; see [API clients for a personal app](#api-clients-for-a-personal-app).
To let an AI agent act as you instead, see [AI agents](/docs/platform/ai-agents).

## What an OAuth client is

An OAuth client is a program's identity in one app, in one organization. (Insulin Apps used to call it a service
account, and the app still sees it as one.) It has a role in that app like a person: **Admin**, **Editor**, **Viewer**
or one of the app's custom roles. It signs in with a client id and a client secret (OAuth 2.0 client credentials), gets
a token that lasts an hour, and calls the app's API with it. The app treats its requests exactly like a person's with
the same role.

An OAuth client reaches only the app's own API, under `/api/`. It can never reach people, roles, integrations, single
sign-on or anything else on `insulinapps.com`.

## The API access page

Each app's OAuth clients are on its **API access** page: `https://insulinapps.com/apps/<app>/settings/api`, for example
`https://insulinapps.com/apps/captable/settings/api`. The app's own `https://<app>.insulinapps.com/settings/api` leads
there, and in the app's navigation it is under **Settings**, next to **People**, **Integrations** and **Connect AI**.

| Who | What they can do |
|---|---|
| The organization's **owners** and **admins** | Create, rename, change the role of, rotate and delete OAuth clients; see every app's clients and revoke them on **Settings › OAuth clients** |
| Everyone else who can use the app, including an app's admins through access to specific apps | See the list: each client's name, client id, role, when it was created, last used and last rotated. Never a secret. |
| AI agents and OAuth clients themselves | Nothing: tokens never reach this page |

Only the organization's owners and admins manage OAuth clients, because a client's secret outlives the person who made
it: it belongs to the organization. Everyone else sees the list with the note "Only the owners and admins of …
create, change, rotate and delete OAuth clients."

The page also shows how a program gets a token: the **Token URL** (`https://insulinapps.com/oauth/token`), the grant
type, the app's **Resource**, and a curl example with placeholders for the client id and secret.

![The API access page of Cap Table with an OAuth client listed, one whose secret was just rotated, the form for a new client and the token URL with a curl example](/docs/assets/screenshots/platform-api-access.png "An app's API access page")

## Create an OAuth client

1. Open the app's **API access** page.
2. Under **New OAuth client**, enter a **Name**, such as "Payroll sync". The app sees this name in its audit trail.
3. Choose its **Role** in the app. Give the least it needs; **Viewer** is the default.
4. Choose **Create**.
5. Copy the **Client id** and the **Client secret** now. The secret isn't shown again. The same box shows a curl example
   with the new client id filled in.

Client ids start with `ia_sa_` and secrets with `ia_sk_`, so a leaked one is easy to recognise in a log or a repository.
Insulin Apps stores only a hash of the secret.

### Rename it or change its role

Open **Edit** under the client's name, change the **Name** or the **Role**, and choose **Save**. A new role applies to
the client's next request.

### Rotate the secret without downtime

**Rotate secret** makes a new secret and shows it once. The previous secret keeps working for **24 hours**, so a running
program can switch to the new one without stopping:

- until then, the token endpoint accepts either secret, and the list shows **The previous secret works until** a date and
  time (in UTC);
- tokens already issued keep working until they expire, within the hour;
- **Revoke previous secret now** ends the previous secret at once, and the tokens it issued with it, once your program
  uses the new one;
- rotating again while a previous secret still works replaces it: at most two secrets work at a time, and the one pushed
  out stops at once, with its tokens.

After 24 hours the previous secret simply stops issuing tokens, and those it issued run out within the hour.

### The app's own settings for a client

Some apps keep settings of their own for each OAuth client, on a page of their own. Their API access page then links
each client there, for the organization's owners and admins: a button such as **Esign settings** under the client's
name, with a line saying what is set there.

Esign's page sets **Who sees what it creates**: the members you add see, and manage as admins, every template and
envelope the client creates, including those it made before. Removing someone takes that away at once.

### Delete it

**Delete** removes the client at once: both its secrets and every token it holds stop working.

## Every OAuth client of the organization

The organization's owners and admins, and nobody else, have **Settings › OAuth clients**
(`https://insulinapps.com/settings/oauth-clients`). It lists every app's OAuth clients for API access and every AI agent
anyone in the organization connected ([AI agents](/docs/platform/ai-agents)), in one table: the name, the app, the type
(**API access** or **AI agent (MCP)**), who created it and when, when it was last used, and its status.

- **Revoke** ends a client's access at once: neither of its secrets gets a token again, and the tokens it holds stop
  working. The client stays listed, marked **Revoked** with the day and who revoked it, so you can see what happened;
  its app's API access page shows it as revoked too, without **Edit** or **Rotate secret**.
- **Delete** takes it off the list, as **Delete** on the API access page does.

The page never shows a secret, and nothing there rotates one: a secret is shown only once, on the app's **API access**
page, when the client is created or its secret rotated. A program that should work again needs a new client.

## Get a token

Ask the token endpoint for a `client_credentials` token, with the client id and secret as HTTP Basic credentials:

```bash
curl -s https://insulinapps.com/oauth/token \
  -u 'ia_sa_EXAMPLEclientid:ia_sk_EXAMPLEsecret' \
  -d grant_type=client_credentials \
  -d resource=https://captable.insulinapps.com
```

- **Token URL**: `https://insulinapps.com/oauth/token`, for every app.
- **Credentials**: HTTP Basic (`-u id:secret`), or `client_id` and `client_secret` in the body.
- **`resource`** (optional): the app's address, `https://<app>.insulinapps.com`. If you send it, it must be the app the
  client belongs to.
- The body can be a form (`application/x-www-form-urlencoded`) or JSON.

The answer:

```json
{
  "access_token": "ia_at_EXAMPLEaccesstoken",
  "token_type": "Bearer",
  "expires_in": 3600
}
```

The token lasts an hour. There is no refresh token: ask for a new token when it expires, or a little before.

| Error | Meaning |
|---|---|
| `401 invalid_client` | The client id or secret is wrong, the client was deleted or revoked, or the secret is a previous one whose 24 hours are over or that was revoked. |
| `400 invalid_target` | `resource` names a different app. |
| `400 unsupported_grant_type` | Use `client_credentials`. |
| `415 invalid_request` | Send the parameters as a form or as JSON. |
| `429 slow_down` | Too many token requests; wait for `Retry-After` (60 seconds). |

To revoke a token before it expires, `POST` it as `token` to `https://insulinapps.com/oauth/revoke` with the same
credentials.

## Call the API

Send the token as a bearer token to the app's address:

```bash
curl -s https://captable.insulinapps.com/api/catalog \
  -H 'Authorization: Bearer ia_at_EXAMPLEaccesstoken'
```

```http
POST /api/... HTTP/1.1
Host: captable.insulinapps.com
Authorization: Bearer ia_at_EXAMPLEaccesstoken
Content-Type: application/json
Idempotency-Key: 6f1c2e0a-0b7d-4c55-9a51-2d1f3e4a5b6c

{ "…": "the endpoint's body" }
```

- **Only `/api/*`.** Tokens reach the app's own API, never the platform's `/api/__suger/*`, and never the app's pages.
- **Cookies are never used.** A request with a bearer token never falls back to a browser session, and the app's
  `Set-Cookie` headers are dropped.
- **Idempotency.** Endpoints that need it say so in the catalog (`"idempotencyKey": true`). Send a fresh random
  `Idempotency-Key` for each new change, and the same one again only to retry that change.
- **Same rules as the browser.** The app checks your OAuth client's role and permissions on every request, as it does
  for a person.

### Start with the catalog

Every app that supports agents and API clients publishes its API at `GET /api/catalog`. It lists only what the caller's
role may use. One entry of Cap Table's catalog, for example:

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
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `method` | `GET`, `POST`, `PUT`, `PATCH` or `DELETE` |
| `path` | The path under `/api/`, with `{name}` placeholders for its parameters, such as `/api/orgs/{orgId}` |
| `summary` | What it does, in a sentence |
| `query`, `body` | A JSON Schema of the query parameters or of the body, or `null` |
| `idempotencyKey` | Whether the request needs an `Idempotency-Key` header |

Each app's docs describe its API in words: [Cap Table](/docs/captable/overview), [Esign](/docs/esign/overview).

### Errors from the gateway

The app's own answers pass through unchanged. These come from Insulin Apps before the request reaches the app:

| Status and `error` | Meaning |
|---|---|
| `401 invalid_token` | The token is missing, expired or revoked, or it is a person's agent token (those work only on `/mcp`). The `WWW-Authenticate` header points to `https://<app>.insulinapps.com/.well-known/oauth-protected-resource`. |
| `401 invalid_request` | The path isn't under `/api/`. |
| `403 no_app_access` | The OAuth client no longer has a role in the app. |
| `403 agent_access_off` | A personal app that has API access turned off. |
| `429 rate_limited` | Too many requests from this OAuth client (for a personal app, from all your API clients and AI agents in that app together); wait for `Retry-After` (60 seconds). |
| `502 bad_gateway`, `503 unavailable` | The app can't be reached right now; try again later. |

## What the app sees

The app gets the same identity headers as for a person, with the OAuth client in place of the person. Apps call it a
service account. (A personal app's API client acts as you instead: see
[API clients for a personal app](#api-clients-for-a-personal-app).)

| Header | Value |
|---|---|
| `x-suger-user-id` | The OAuth client's id (not its client id) |
| `x-suger-user-name` | The OAuth client's name (URL-encoded) |
| `x-suger-user-email` | `<id>@service-accounts.invalid` (URL-encoded): a reserved domain nobody can own |
| `x-suger-organization-id` | The organization the client belongs to |
| `x-suger-app-role` | `ADMIN`, `EDITOR` or `VIEWER`; for a custom role, the least built-in role that covers it |
| `x-suger-app-permissions` | For apps with a permission catalog: the permissions, space-separated |
| `x-suger-access-via` | `api` |
| `User-Agent` | `Insulin Apps API: <the OAuth client's name>` |

An OAuth client has no organization role, so the app gets no `x-suger-org-role` for it, and no
`x-suger-member-lookup` either (that header is for a person's browser). The caller's own `Cookie`, `Authorization`,
`Origin`, `Referer`, `User-Agent` and `x-suger-*` headers are removed first, so a caller can't pose as anyone else.

Apps refuse changes to their own people, roles, billing or integrations unless `x-suger-access-via` is `browser`, so an
OAuth client can't make those changes, whatever its role.

## API clients for a personal app

A personal app, such as Taxi, belongs to each person, not to an organization (see
[Organizations and roles](/docs/platform/organizations-and-roles)). Once the app turns on API access, you keep your own
API clients on its **API access** page, `https://insulinapps.com/apps/<app>/settings/api`, under its **Settings**.
Nobody else sees the list: not your organizations, their owners or admins, nor the people you share with. The app
sees each client's id and name on its requests, for its own audit.

- **What a client can do.** It calls the app's API as you, with the access you choose: **Viewer** reads, **Editor**
  also changes. It reaches everything you can open in the app yourself, never with more than that access, and it can
  never share. Anyone with its secret can do the same until you delete the client or change your password.
- **Create** asks for a name and the access, and shows the client id (`ia_psa_…`) and the secret (`ia_psk_…`) once.
  You can have 5 clients per app.
- **Confirm it's you.** Creating a client, rotating its secret, making a new secret and raising it to Editor ask you to
  confirm it's you if you haven't signed in in the last ten minutes. Renaming, lowering to Viewer, revoking a previous
  secret and deleting don't. So someone who takes over your browser session can't make a client, unless they do it
  within ten minutes of your own sign-in.
- **Rotate secret** works as for an organization's client: the previous secret keeps working for 24 hours. The tokens
  it issued stop when it does, not an hour later.
- **Needs a new secret.** Changing or resetting your password, or turning two-step sign-in on or off, stops every
  client's secret. The client keeps its id; choose **New secret** and give it to your program.
- **The e-mail.** Each time a client is created, gets a new secret or is raised to Editor, Insulin Apps e-mails you. If
  it wasn't you, delete the client, then change your password.
- **Get a token** as above, with your client's id and secret and `resource=https://<app>.insulinapps.com`. The token
  starts with `ia_pct_` and lasts an hour. The app sees you, with `x-suger-access-via: api`, the client's access as
  `x-suger-app-role`, its client id as `x-suger-client-id`, and `User-Agent: Insulin Apps API: <the client's name>`.
- **When the app turns API access off**, the token endpoint answers `401 invalid_client`
  (`API access for <App> is turned off.`) and the app's API `403 agent_access_off`; your clients come back when it turns it on again.

## Good practice

- One OAuth client per system, named after it, so the app's audit trail says which system did what.
- The least role that works: Viewer for reporting, Editor for systems that record changes.
- Keep the secret in your secret store, never in source code. Rotate it with **Rotate secret** when someone who knew it
  leaves, switch your program to the new secret, then choose **Revoke previous secret now**.
- If a secret may have leaked and the program can stop, an owner or admin revokes the client on **Settings › OAuth
  clients**: it stops at once, and stays listed as a record.
- Cache the token for its hour instead of asking for a new one on every call.
