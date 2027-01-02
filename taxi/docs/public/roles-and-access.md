---
title: Sharing and access
description: Taxi is personal; your tax profile is yours. Share it as Admin, Editor or Viewer, open one shared with you, leave it, and what happens when an account changes.
order: 3
---

Taxi is a personal app: every Insulin Apps account can use it, with or without an organization, and each person has a
tax profile of their own. This page says who can open a profile, how to share yours with your spouse or a tax
professional, what each role can do, and what happens when someone leaves.

## Your profile is yours alone

Taxi knows you by the e-mail address you sign in to Insulin Apps with. Your profile is the one for that address, and you
are its **Owner**. Nobody else can open it until you share it.

No organization has a say in Taxi. The owners and admins of your organizations can't see your profile, give anyone a
role in it or take yours away, and Taxi isn't listed among an organization's people and roles. Taxi has no People page,
and of Insulin Apps' other settings pages it offers only **Connect AI**, for your own AI agents (below), with no
integrations or API access yet: who can open your profile is decided on Taxi's own **Sharing** page, under **Settings**
in its navigation.

Returns prepared in an organization's Taxi, before Taxi became personal, aren't shown.

## Share your profile with someone

1. Select **Settings** in Taxi's navigation: it opens **Sharing**, the first of Settings' pages (the profile menu at the
   top of the navigation links to it too).
2. Under **Share with someone**, enter the person's e-mail address and choose their role: Admin, Editor or Viewer.
3. Select **Share**. Taxi e-mails them through Insulin Apps; if the e-mail can't be sent, the page says so, and you can
   tell them yourself.

They sign in to Insulin Apps with that address (signing up first, if they have no account) and open Taxi. Your profile
is under **Shared with you** on their Sharing page and in the profile switcher at the top of the navigation. A profile
can be shared with up to 20 people.

- **Filing as a couple.** A couple's two returns are prepared together, in one profile. Share yours with your spouse or
  common-law partner as Editor or Admin, and you can both work on both returns.
- **A tax professional.** Share as Viewer to have your returns reviewed, or as Editor to have them fixed.

Sharing, changing a role and removing someone are done in the browser, by a person; the API refuses them from anything
else.

## What each role can do

| Role | In the profile |
|---|---|
| Owner | The person whose profile it is: everything, and it stays theirs. Nobody can remove them. |
| Admin | Everything an editor does, and shares the profile with others, changes their roles and removes them, as the owner does. |
| Editor | Prepares the returns: adds and changes the people, starts tax years, uploads, enters and confirms slips, answers the questions and downloads the forms. |
| Viewer | Sees the profile and every return and downloads the files and forms, but changes nothing. |

Everyone a profile is shared with sees who else has it, and each person's role. A change of role counts from their next
action. There are no custom roles: the roles above are the only ones.

## Open a profile shared with you

The menu at the top of Taxi's navigation says whose returns are open and your role on them. Select it to list your own
returns and every profile shared with you, and choose one to open it. The choice is kept in your browser. If the profile
stops being shared with you while you have it open, its pages say it isn't shared with you, and you choose your own
from the menu; the next time you open Taxi, it opens your own.

## Change a role, remove someone, or leave

On the Sharing page, the owner and the profile's admins change someone's role from the list, or remove them. Anyone a
profile is shared with can leave it, with **Leave** beside their own name. Every share, change of role, removal and
leaving is recorded, with who did it and when.

## When an account changes

- **Leaving an organization**, or a new role in one, changes nothing in Taxi.
- **A suspended or deleted Insulin Apps account** can't sign in, so it can't open Taxi. Its profile and shares are kept,
  tied to the address: signing in again with the same address finds them. People the profile was shared with keep their
  access until the owner removes them.
- **A new sign-in address** is a new person to Taxi: the profile stays with the old address. Before the change, share
  your profile with your new address as Admin to keep working on it.

## AI agents and API clients

You can connect your own AI agents (MCP) to Taxi from **Connect AI** under Settings, Insulin Apps' own page, with
**Viewer** or **Editor** access, and disconnect them there. Your own API clients follow the same rules once Insulin Apps
offers API access for Taxi.

An agent or API client reaches your own profile and every profile shared with you, never with more than its access or
your role on that profile, whichever is lower:

| Your role on the profile | With Viewer access | With Editor access |
|---|---|---|
| Owner or Admin | Reads | Reads and prepares |
| Editor | Reads | Reads and prepares |
| Viewer | Reads | Reads |

No agent or API client shares a profile, changes or removes a share, leaves one, or sees who else a profile is shared
with: that is done in the browser. Each change one makes is recorded with which agent or client made it. AI reads up to
100 files a day for each profile, and agents and API clients may ask for at most 50 of them.

**If you own a profile,** the people you share it with can open it with their own AI agents and API clients too, never
with more than the role you gave them. Their agents may send what they read to other services, as they could with a
copy they download. Taxi checks the share at every request, so changing their role or removing them applies from their
next request. The Sharing page says so, and Returns tells you once while your profile is shared, until you dismiss it in
that browser. Taxi's API is published at `GET /api/catalog`; see [Taxi API](/docs/taxi/api).
