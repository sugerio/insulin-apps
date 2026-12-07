---
title: Hiding personal data
description: What Knowledge removes from every file before reading it, so no answer can show it, and how Admins choose and try the hiding rules.
order: 9
---

This page explains what Knowledge hides before it learns anything, where people see it, and how Admins change and try
the rules. It is for Admins deciding what may be learned, and for anyone wondering why a source says "[hidden]".

## What is hidden

Before Insulin reads a file, a web page or a note, it hides sensitive values in it. A hidden value is removed before
anything is learned or kept, so no answer, source, fact or export can show it. Where it was, the text says `[hidden]`.

Knowledge hides:

- e-mail addresses;
- phone numbers;
- card numbers;
- API keys and access tokens in common formats;
- values labelled as passwords or secrets, such as "password: …".

Every rule is on for a new organization. If hiding fails for any reason, the file isn't learned: nothing is kept
rather than something unhidden.

## Where people see it

- In a source, a hidden value shows as hidden, in place.
- **Needs attention** lists recent files where values were hidden before learning, and how many values in all, for the
  collection's owner, admins and editors.
- Original files aren't kept after they are read: only the text with its hidden values removed.
- Corrections, and notes waiting for the 1st, are kept the same way, with hidden values hidden; Needs attention shows
  a correction as Insulin learned it.

## Choose and try the rules

Admins in Knowledge choose which kinds of values are hidden, under **Hide before learning** in **Rules and data**. The
rules apply to every collection in the organization.

**Try it** shows what the rules would hide in a text you paste, before anything changes. It uses the same rules
Insulin applies to files (`POST /api/rules/hiding-preview` does the same through the API).

![Rules and data: the five Hide before learning switches, all on, and Try it with a sample text whose e-mail address, phone number, card number, API token and password show as hidden, beside Usage and limits](/docs/assets/screenshots/knowledge-rules.png "Hide before learning, with Try it")

A new or stricter rule also re-reads the files learned before, and those being learned when it changed, in the
background, and hides what Knowledge keeps of corrections and waiting notes. Re-reading doesn't count toward documents learned; the time it takes counts toward awake
hours. Earlier restore points that still hold the newly hidden text
can't be brought back.
