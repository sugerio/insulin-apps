---
title: Sign-in and security
description: Passwords, Google, two-step sign-in, enterprise single sign-on with SAML or OIDC, and SCIM provisioning.
order: 3
---

This page covers every way to sign in to Insulin Apps and how to protect accounts: passwords, Google, two-step sign-in
with an authenticator app, and, for companies, single sign-on (SSO) with SAML 2.0 or OpenID Connect and automatic
provisioning with SCIM 2.0. The first half is for everyone; the second half is for the organization owners and IT admins
who connect an identity provider.

All sign-in happens at `https://insulinapps.com`. Apps never ask for your password: they receive who you are from
Insulin Apps.

## Passwords

- A password has 10 to 200 characters. It is stored only as a salted hash, never as the password itself.
- **Confirming your address.** A new account gets a confirmation e-mail. Its link works once and expires after 24 hours.
  You can ask for a new one at any time: **Get a new confirmation link** at `https://insulinapps.com/resend-verification`.
- **Forgot your password?** On **Sign in**, choose **Forgot your password?**, enter your address and choose **Send link**.
  The link expires after 1 hour. On **Choose a new password**, enter a **New password** and choose **Save password**. This
  also works for an account that has only signed in with Google so far: it gives the account a password.
- **Changing your password.** On **Account** (`https://insulinapps.com/account`), under **Change password**, enter your
  **Current password** and a **New password**, then **Save password**. An account that signs in with Google only sees
  **Set a password** instead. Setting a first password needs a recent proof that it's you (a Google sign-in alone
  isn't one): without it, you are sent to [confirm it's you](#confirm-its-you) first, then back to **Account** to set
  it.

Each sign-in form has a bot check and a rate limit. Too many attempts get "Too many attempts. Please wait a minute and try
again."

## Google

Choose **Continue with Google** on **Sign in** or **Create an account**. Insulin Apps asks Google only for your basic
profile and e-mail address.

- No account yet: one is created for you, already confirmed.
- An account with the same address already exists: Google is linked to it. If that account was never confirmed, linking
  confirms it and removes its password, so nobody who registered your address before you can keep a way in.
- An address that is already linked to a different Google account can't be linked again.

## Sessions

- Signing in starts a session that lasts 30 days and renews while you use it. It works on `insulinapps.com` and in every
  app.
- **Sign out** is under your name at the bottom of the navigation, on `insulinapps.com` and inside each app (or in the
  account bar, in an app without the navigation).
- **A change of credentials signs you out everywhere else.** Setting, changing or resetting your password, and turning
  two-step sign-in on or off, end all your other sessions. They also disconnect all your AI agents, so an agent connected
  by someone who got into your account doesn't outlive your recovery. Reconnect the agents you still want.

## Two-step sign-in

Two-step sign-in asks for a 6-digit code from an authenticator app on your phone after your password, Google, a reset
link or single sign-on. A stolen password is then not enough to get in. Any standard authenticator app works, such as
Google Authenticator, Microsoft Authenticator, 1Password or Authy.

### Turn it on

1. Go to **Account** → **Security** (`https://insulinapps.com/account/security`).
2. Under **Two-step sign-in**, enter **Your password** and choose **Set up two-step sign-in**. An account without a
   password needs a recent proof that it's you instead, so that a session left open on someone else's computer can't
   be used: signing in with Google or single sign-on alone isn't one, so [confirm it's you](#confirm-its-you) first.
3. Scan the QR code with your authenticator app, or type the key shown under it (time-based, 6 digits, every 30 seconds).
4. Enter the **Code from your app** (and your password again, if asked) and choose **Turn on**.
5. **Save your recovery codes.** You get ten single-use recovery codes, shown only this once. Keep them somewhere safe,
   away from your phone.

The key and the QR code are shown only in the session that started the setup, and only that session can turn it on.
Your other sessions, on another computer or in another browser, say that two-step setup is in progress in another
session: there you can **Cancel setup**, or start a new setup, which replaces it. If you signed out or signed in again
before finishing, start a new setup. If you didn't start one, cancel it and change your password.

![The Security page with two-step sign-in, its status and the button to set it up](/docs/assets/screenshots/platform-security.png "Account → Security")

### Signing in with it

After your password (or Google, a reset link or single sign-on), the **Two-step sign-in** page asks for the **Code** from
your app. Choose **Continue**. No session exists until the code is accepted.

- **Lost your phone?** Enter one of your recovery codes in the same box. Each works once.
- The code step lasts 10 minutes. Five wrong answers end it, and you sign in again.
- Ten wrong app codes in a row, across sign-ins, pause app codes for an hour and send you an e-mail. Recovery codes still
  work while app codes are paused.
- A code that was already used is never accepted twice.

### Manage it

On **Account** → **Security**, while two-step sign-in is on:

- **Make new recovery codes** with a code from your app. The new codes replace all the old ones. The page shows how many
  recovery codes you have left.
- **Turn off two-step sign-in** with a code from your app or a recovery code, then **Turn off**. Your other sessions are
  signed out.

> [!NOTE]
> If the site's operator hasn't configured the key that encrypts authenticator secrets, the Security page says
> "Two-step sign-in isn't available on this site right now."

## Confirm it's you

A few actions need proof that it is really you at the keyboard, not only a browser that is signed in as you. Before
them, Insulin Apps asks you to **confirm it's you**:

- connecting an AI agent to a personal app (see [AI agents](/docs/platform/ai-agents#personal-apps));
- creating an API client for a personal app, rotating its secret, giving it a new secret or raising it to Editor (see
  [API access](/docs/platform/api-and-service-accounts#api-clients-for-a-personal-app));
- setting a first password on an account that has none;
- turning on two-step sign-in on an account that has no password.

It doesn't ask when you proved it in the last ten minutes: you signed in with your password, entered a two-step code,
used a link from your mailbox (a confirmation or password reset link), or confirmed it's you. To connect an agent, at
least five of those ten minutes must be left, so that you have time to choose **Allow**. Signing in with Google or
single sign-on alone doesn't count, since a sign-in already open there would pass without you.

### How to confirm

The **Confirm it's you** page (`https://insulinapps.com/account/confirm`) offers the ways your account can sign in
now:

- your password, if your account has one and your organization hasn't turned password sign-in off for your address;
- **Continue with Google**, if your account is linked to Google;
- **Continue with single sign-on**, through each identity provider that signs in your address.

With two-step sign-in on, you also enter the code from your authenticator app, or a recovery code, as when you sign
in. Then you go straight back to where you were. Your session stays the same: nothing is created or linked, and you
join no organization.

- **Google** can't be asked to sign you in again, so it counts only when Google reports that you signed in to Google in
  the last five minutes. Otherwise the page says "Google didn't report a recent sign-in": sign out of Google, sign in
  again and try once more, or choose **Forgot your password?** on **Sign in** to set a password and confirm with it.
  With two-step sign-in on, your code is the proof instead, and the time of your Google sign-in doesn't matter.
- **Single sign-on** asks your identity provider to sign you in again, and counts only a sign-in of the last five
  minutes. A provider that only reuses an earlier sign-in is refused: "Your identity provider didn't ask you to sign in
  again: sign out there, then try again".
- **The same account.** Signing in as anyone else is refused with "You signed in as another account", and nothing
  changes.
- Wrong passwords and codes count toward the same limits as at sign-in.

This protects you if someone copies your session from your browser: with the session alone, they can't connect an agent
or set a password. It can't help if they copy it within ten minutes of your own sign-in or confirmation, so sign out on
a computer you don't trust.

> [!NOTE]
> If the site's operator hasn't set Google up to report when you signed in, **Continue with Google** can't confirm it's
> you on its own: use your password or your two-step code.

## Enterprise single sign-on

Single sign-on lets your company's identity provider, such as Okta, Microsoft Entra ID or Google Workspace, sign people
in to Insulin Apps with their work accounts. It works for addresses in e-mail domains your organization has verified,
through identity providers you add for each domain. Only the organization's **owners** can set it up, under **Single
sign-on** in the organization's settings (`https://insulinapps.com/settings/sso`). The page has three parts:
**Domains**, **Identity providers** (with **Turn off password and Google sign-in**) and **SCIM provisioning**.

![The Single sign-on settings with Domains, Identity providers (with Turn off password and Google sign-in) and SCIM provisioning](/docs/assets/screenshots/platform-sso.png "Single sign-on settings")

### Step 1: Verify your domain

1. Under **Domains**, enter the part of your work addresses after the @ in **Add a domain**, for example `example.com`,
   and choose **Add domain**.
2. Add the DNS TXT record shown on the page to your domain's DNS (see the table below).
3. When the record is live, choose **Verify**. The status changes from **Waiting for the DNS record** to **Verified**.

| Record | Value |
|---|---|
| **TXT record name** | `_insulin-apps.example.com` (your domain after `_insulin-apps.`) |
| **TXT record value** | `insulin-apps-verification=` followed by the token shown on the page |

One organization at a time can hold a verified domain. **Remove** takes a domain away; it also removes from the
organization the members (other than owners) that SCIM added with addresses in that domain. A domain that has identity
providers, on or off, can't be removed: the page says "Delete this domain's identity providers first" and how many use
it. Delete them, then remove the domain.

A verified domain also lets an owner limit invitations to it: **Invite only my verified domains**, on the
**Organization** page, off by default. See
[Organizations and roles](/docs/platform/organizations-and-roles#who-can-be-invited).

### Step 2: Add an identity provider

Under **Identity providers**, choose **Add SAML provider** or **Add OpenID Connect provider**. Each identity provider
signs in people with addresses in one verified domain, which you choose when you add it. A domain can have several, for
example one for employees and one for contractors.

- An organization has at most five identity providers, on or off. With five, the page says "At most 5 identity
  providers. Delete one to add another."
- Until a domain is verified, you can't add an identity provider: the page says "Verify a domain first: an identity
  provider signs in addresses of one verified domain."
- An identity provider can't be edited once it is added. To change one, see
  [Changing a provider](#changing-a-provider).

The Add page has two parts:

- **1. In your identity provider**: the values to enter in your identity provider's app for Insulin Apps (see the
  tables below). They contain the new provider's id, so keep the page open while you set up the app there: reloading
  it gives a new id and new values.
- **2. Here**: what Insulin Apps needs from your identity provider.
  - **Name**: what people see when they choose how to sign in, such as "Employees". Up to 60 characters, and
    different from the names of the domain's other identity providers. **The name is public**: anyone who types an
    address at the domain on **Sign in with SSO** sees it, next to your organization's name.
  - **Domain**: one of your organization's verified domains.
  - The protocol's settings, below. Every one is required.
  - **Turn it on now**: on unless you clear it. A provider that is off isn't offered to anyone until you turn it on.

Then choose **Add identity provider**. The provider joins the **Identity providers** list, on or off as you chose.

### SAML 2.0 settings

In your identity provider, create a SAML app with the values under **1. In your identity provider**:

| Insulin Apps shows | Value |
|---|---|
| **Entity ID (audience)** | `https://insulinapps.com/sso/saml/<provider id>` |
| **Assertion consumer service (ACS) URL** | `https://insulinapps.com/sso/saml/<provider id>/acs` |
| **Metadata URL** | `https://insulinapps.com/sso/saml/<provider id>/metadata` |
| **Name ID format** | Email address |

The metadata URL answers once the provider is added; until then, copy the **Service provider metadata** from the Add
page.

Then copy these from your identity provider into **2. Here**:

- **Identity provider entity ID (issuer)**;
- **Identity provider sign-in URL**: its single sign-on URL for the HTTP-Redirect binding;
- **Signing certificate**: the certificate it signs with, in PEM form. You can paste two: the current one and the next
  one, if your identity provider publishes it ahead of a rotation (see [Changing a provider](#changing-a-provider)).

What Insulin Apps expects of the SAML response:

- sign-in starts from Insulin Apps (service-provider initiated), with an HTTP-Redirect request and an HTTP-POST response
  to the ACS URL;
- the response or the assertion is signed with one of the provider's certificates (RSA-SHA256), and the signature
  covers what is read;
- exactly one assertion, with the right audience, recipient, destination, issuer and validity window, answering the
  request that was sent, for an address in the provider's domain;
- a response of at most 256 KB.

### OpenID Connect settings

In your identity provider, create a web application that uses the authorization code flow, with the redirect URI under
**1. In your identity provider**:

| Insulin Apps shows | Value |
|---|---|
| **Redirect URI (sign-in redirect URL)** | `https://insulinapps.com/sso/oidc/<provider id>/callback` |

Then copy these into **2. Here**:

- **Issuer**, such as `https://login.example.com`. Its discovery document must be at
  `/.well-known/openid-configuration`.
- **Client ID** and **Client secret**. The secret is stored encrypted and never shown again.

Insulin Apps asks for the scopes `openid email profile`, uses PKCE and a nonce, and requires the ID token's
`email_verified` claim to be true.

> [!NOTE]
> If the site's operator hasn't configured the key that encrypts secrets, you can't add an OpenID Connect provider:
> **Add OpenID Connect provider** says why.

### Turn a provider off, on, or delete it

The **Identity providers** list shows every provider, oldest first: its name, with its domain, protocol and the day it
was added; its **Status**, **On** or **Off**; and when it last signed someone in, under **Last used** (or **Never**).
**Details**, under its name, shows again what your identity provider needs.

- **Disable** turns a provider off. It is no longer offered on **Sign in with SSO**, and a sign-in through it that has
  started but not finished, also one waiting for a two-step code, doesn't complete: the person starts again.
- **Enable** turns it on again. A sign-in started before it was turned off still doesn't complete.
- **Delete**, then **Delete** with the provider's name to confirm, removes it for good. Its id is never used again, so
  the app you set up for it in your identity provider can't serve another provider.

When a domain's last identity provider that is on is turned off or deleted, password and Google sign-in work again for
that domain, even with [Turn off password and Google sign-in](#turn-off-password-and-google-sign-in) on.

A provider marked **Not tied to a domain** was set up before identity providers belonged to one domain, in an
organization that then had no verified domain or several. It can't be turned on: add a new provider on a verified
domain, then delete this one.

### Changing a provider

An identity provider can't be edited. To change one, for a new signing certificate, client secret, issuer, sign-in URL
or name, add a new provider and then delete the old one:

1. Add the new provider on the same domain ([Step 2](#step-2-add-an-identity-provider)). It has a new id, so it needs
   a new app, or a new redirect URI, in your identity provider.
2. Check that it signs someone in: its **Last used** fills in. Meanwhile **Sign in with SSO** lists both, and their
   names tell people which to choose.
3. Delete the old provider.

With five providers already, delete one before you add the new one.

- **SAML signing certificates.** When you add a SAML provider, you can give two certificates: the current one and the
  next one, if your identity provider publishes it ahead. The provider then keeps working across that rotation. For a
  certificate you don't have yet, add a new provider when it comes.
- **OpenID Connect client secrets.** Rotate a secret the same way: on the Add page, copy the new provider's redirect URI
  into your app in the identity provider (or into a new app), create the new secret there, add the provider with it,
  check it, then delete the old one.

### Turn off password and Google sign-in

Under **Identity providers**, tick **Turn off password and Google sign-in** and choose **Save**. Password sign-in,
Google, sign-up, password resets and confirmation links are then refused for every address in each verified domain that
has an identity provider turned on, members of your organization or not. The form lists which domains it covers now,
and which it doesn't because no identity provider is on there. People with a covered address see **Use single
sign-on**, which sends them to **Sign in with SSO** with their address filled in. Addresses at other domains keep their
password and Google.

Under the setting, the form warns: "People with these addresses can then sign in only through your identity
providers. If an identity provider stops working, only someone already signed in can turn this off." When every
owner's address is covered, it also asks you to keep a session open while you check that single sign-on works.

You can tick it only once an identity provider is on for a verified domain: until then it is greyed out, with the
reason, "Turn on an identity provider for a verified domain first." While it is on, you can always untick it and
choose **Save** to turn password and Google sign-in on again. Turning it on signs nobody out, and AI agents and API
clients stay connected: the people it covers sign in through your identity providers the next time they sign in.

### How people sign in with SSO

1. On **Sign in**, they choose **Sign in with SSO**, enter their **Work email address** and choose **Continue**.
2. On **Choose how to sign in**, Insulin Apps lists the identity providers that are on for their address's domain,
   each with your organization's name and the provider's name, even when there is only one. They choose one with
   **Continue**.
3. They sign in at your identity provider, and come back to Insulin Apps.
4. If they have turned on two-step sign-in, they enter its code. Then they are signed in. If they are a member of your
   organization, it opens in it.

An address whose domain has no identity provider turned on gets "There's no single sign-on for that address. Sign in
with your password or Google instead." An identity provider signs in only addresses in its own domain: an answer for an
address at another domain is refused, even one your organization also verified. If the provider is turned off or
deleted while someone is signing in, that sign-in doesn't complete, also at the two-step code, and they start again.
Someone who was already signed in in that browser stays signed in as before.

What happens to the account:

- **No account yet**: one is created, confirmed, without a password.
- **An account whose address was never confirmed**: it is confirmed, and its password is removed and its sessions
  ended, so nobody who registered the address before can keep a way in.
- **Not a member yet**: they are signed in, but single sign-on doesn't add them to your organization. To add people,
  invite them on the **People** page, or let SCIM add them. Someone you removed on People stays out. An invited person
  signs in with SSO, then accepts the invitation, and gets the role it offers (someone SCIM already added keeps their
  role).
- **An existing account with its own password or Google link**: they get an e-mail the first time they sign in through
  SSO, so they know.

Your identity provider asks for whatever it requires, including its own second factor if it has one. Back on Insulin
Apps, someone who has turned on [two-step sign-in](#two-step-sign-in) for their Insulin Apps account then sees the
**Two-step sign-in** page and enters the code from their authenticator app (or a recovery code), as after a password.
They are signed in only once the code is accepted. Someone who hasn't turned it on is signed in straight away.

## SCIM provisioning

SCIM lets your identity provider add and remove people in your organization automatically. It is set up by owners under
**SCIM provisioning** on the same **Single sign-on** page.

1. Copy the **SCIM base URL**: `https://insulinapps.com/scim/v2`.
2. Under **New token name**, name the system that will use it (for example "Identity provider") and choose **Create
   token**. Copy the token into your identity provider now: it isn't shown again.
3. In your identity provider, set the SCIM base URL and use the token as a bearer token.

The token list shows when each token was created and last used. **Revoke** stops a token at once.

SCIM belongs to the organization, not to an identity provider: it keeps working while every identity provider is off.

### What SCIM supports

| Endpoint | Operations |
|---|---|
| `/scim/v2/Users` | `GET` (list, with the filter `userName eq "…"`, `startIndex` and `count` up to 100), `POST` (create) |
| `/scim/v2/Users/{id}` | `GET`, `PUT` (replace), `PATCH`, `DELETE` |
| `/scim/v2/ServiceProviderConfig`, `/scim/v2/ResourceTypes`, `/scim/v2/Schemas` | `GET` |

A user has `userName` (the e-mail address), `name` (`formatted`, `givenName`, `familyName`), `displayName`, `emails`,
`externalId` and `active`.

### What SCIM does

- **Only addresses in a currently verified domain**, for every read and every write that adds someone. A domain is
  compared in its ASCII (punycode) form, so a person whose address uses an internationalized domain's Unicode form,
  such as `ida@bücher.example`, is in the verified domain `xn--bcher-kva.example`.
- **Any spelling of an address finds the person.** The filter `userName eq "…"` finds the same member whether the
  domain is written in ASCII (punycode) or in Unicode, and `PUT` and `PATCH` accept either spelling as the unchanged
  `userName`. SCIM shows `userName` with the domain in ASCII, except for an address over 254 characters in that form,
  or one of two accounts that already use the same address in different forms, which it shows as stored.
- **Creating a user** adds the person as **Viewer**, unless `active` is `false`, which adds nobody yet. Send the
  address with its domain in ASCII (punycode). An address that already
  has an account, in any spelling, gets that account; one without gets a new account, confirmed. If two accounts
  already use the address in different forms and neither is exactly the address you sent, creating answers `409`
  (`uniqueness`): ask the operators. A `503` with `Retry-After` means the service is finishing an update to how it
  matches addresses: try again a minute later.
- **`active: true`** adds someone who isn't a member as **Viewer**, also someone removed on the People page; a member
  keeps their role.
- **`active: false` or `DELETE`** removes the person from the organization (never its last owner) and ends their AI
  agents' access there. Their sessions stay, because they may belong to other organizations, but they can no longer act
  in this one. After `active: false`, your identity provider still sees them and can turn them back on; after
  `DELETE`, it no longer sees them.
- **Roles stay on the People page.** SCIM never sets or changes a role; owners and admins do.
- SCIM calls are rate limited per token.

## Security at a glance

| What | How long |
|---|---|
| Session | 30 days, renewed while used |
| Confirmation link | 24 hours, single use |
| Password reset link | 1 hour, single use |
| Two-step sign-in code step | 10 minutes, five wrong answers |
| App codes paused after ten wrong codes | 1 hour |
| A recent sign-in, for [Confirm it's you](#confirm-its-you) | 10 minutes |
| Invitation | 7 days |
| AI agent permission | 30 days (see [AI agents](/docs/platform/ai-agents)) |
| Access token for an agent or service account | 1 hour |
