---
title: Taxi API
description: Taxi's HTTP API: every endpoint, the role it needs on a tax profile, how a call names a profile shared with you, sharing, and how saves are protected from overwriting someone else's change.
order: 4
---

This page describes Taxi's API: what its pages call, for developers and AI agents who want to know what Taxi does.
The list for any caller is `GET /api/catalog`, which returns only what that caller may use.

## Base URL and authentication

The base URL is `https://taxi.insulinapps.com`, and every endpoint is under `/api/`.

Taxi is a personal app (see [Sharing and access](/docs/taxi/roles-and-access)): a person signed in to Insulin Apps uses
it in the browser, with their Insulin Apps session, and can connect their own AI agents (MCP) from Connect AI, with
Viewer or Editor access. Their own API clients follow the same rules once Insulin Apps offers API access for Taxi.

An AI agent or API client acts for its person: it reaches their own profile and every profile shared with them, with
the lower of its access and their role on each (Viewer access reads; Editor access prepares too), and never shares or
lists a profile's shares. Taxi checks the share at every request, so a change of role or a removed share applies from
the next one. Each change it makes is recorded with its client id. Before anything else, Taxi refuses a request from an
agent or API client whose access isn't exactly Viewer or Editor (401 when Insulin Apps' own check doesn't know the
role, 403 for Admin), or that doesn't say which client it is (403).

## Profiles and roles

Every endpoint acts on one tax profile: your own, unless the query names one shared with you as `?profile=<id>`
(`GET /api/profiles` lists them, with your role on each). A profile that doesn't exist and one not shared with you both
answer 404. On your own profile you are the Owner; on one shared with you, your role is the one you were given. The
table names what each endpoint needs:

| Needs | Roles that have it |
|---|---|
| View returns | Owner, Admin, Editor, Viewer |
| Prepare returns | Owner, Admin, Editor |
| Share | Owner, Admin |

## Endpoints

| Method and path | Permission | What it does |
|---|---|---|
| `GET /api/me` | any | Who is calling, the profile open (`profile`: its `id`, `owner` and whether it is `own`), their role on it and its permissions. |
| `GET /api/catalog` | any | The endpoints the caller may use, with request bodies and query parameters as JSON Schema, the two that answer with a file included. |
| `GET /api/profiles` | any | The profiles you can open: your own first (its `id` is null until something is saved in it), then each one shared with you, with its owner, your role and what you may do there (`permissions`: an AI agent's or API client's are capped at its access). Takes no `?profile=`. |
| `GET /api/shares` | View returns | Whose the profile is (`owner`) and everyone it is shared with (`shares`: `id`, `email`, `role`, `invitedBy`, `createdAt`, `updatedAt`). Browser only. |
| `POST /api/shares` | Share | Share the profile with someone: `{"email", "role"}`, `role` being `ADMIN`, `EDITOR` or `VIEWER`. The address is kept in lower case. Answers 201 with the share and `emailed` (whether the e-mail telling them could be sent). Refused with 409 for the owner's own address, someone it is shared with already, or a 21st person. Browser only. |
| `PATCH /api/shares/{id}` | Share | Change someone's role: `{"role"}`. Browser only. |
| `DELETE /api/shares/{id}` | View returns | Stop sharing with someone. The owner and admins remove anyone; anyone removes their own share, to leave the profile. Answers 204. Browser only. |
| `GET /api/years` | View returns | The people in the profile and tax years, each with its `key`, its year and country (`2025-ca`, `2026-ca`, `2025-us`), its `country` and each adult's return and its steps; `supported` lists the years a return can be started for, by country: a year opens one country at a time (today `ca`: 2025 and 2026; `us`: 2025 and 2026). |
| `POST /api/years` | Prepare returns | Start a tax year for a country with the people in it: `{"year": 2025, "country": "ca", "people": ["…"]}`. `country` is `ca` (the default) or `us`. You must be one of them; your spouse in it prepares both returns together. Starting one that exists for that country returns it unchanged. A year not open for that country (`supported`) is refused with 400: while it is open for the other country only, "Taxi doesn't prepare … returns yet", naming the year and the country (such as "Taxi doesn't prepare 2027 US returns yet"), and while it is open for neither, "Only 2025 and 2026 are supported". A profile can hold the same year for each country (both returns of a U.S. citizen living in Canada): each is a year of its own, with its own people, facts, answers, slips and files. |
| `GET /api/years/{year}` | View returns | A tax year: its `key`, its `country`, the `otherKey` of the same year for the other country when the profile has it, who is in it, the marital status, a married couple's US `filingStatus` (`joint` or `separate`), each adult's province (a US year: state) and residency, open issues, and each return with who is on it (`members`: one adult, or both spouses on a US joint return, the person preparing's), the state of its seven steps (`returns`: personal, upload, income, deductions, credits, confirm, finish), and each member's own steps (`memberSteps`: on a joint return each spouse's personal info, income, deductions, credits and slips are their own; finish is the return's). |
| `GET /api/years/{year}/estimate` | View returns | What the engine computes for each return of the year (below). |
| `GET /api/years/{year}/hints` | View returns | Each return's hints (below), with their state: `open`, `applied` (an accepted saving) or `dismissed`. |
| `POST /api/years/{year}/hints/{hint}` | Prepare returns | Decide on a hint of an adult's return: `{"revision", "personId", "decision"}`, where `decision` is `accept` (a saving: its answers are saved), `dismiss`, or `undo` (puts back the answers an accepted saving changed while they are still as it set them, or shows a dismissed hint again). A saving is `applied` only while every answer it set is unchanged; after that it is listed `open` again only if it still saves something, it can be dismissed, and `undo` only removes its decision. A saving that no longer applies is refused with 409, and so is dismissing a saving that is still applied. |
| `PUT /api/years/{year}/people` | Prepare returns | Change who is in the year: `{"revision", "people"}`. Someone taken out loses their facts, answers and slips for that year, and the files uploaded in their return (a file still holding someone else's slip stays, in the person preparing's return). Taking the spouse out of a US joint return makes the filing status `separate`. |
| `PUT /api/years/{year}/personal-info` | Prepare returns | Save the year's facts (below). |
| `GET /api/years/{year}/documents` | View returns | The files uploaded for the year, with what reading each one found and the slips it added. |
| `POST /api/years/{year}/documents` | Prepare returns | Upload one file for AI to read: its bytes as the body, its `Content-Type` (`application/pdf`, `image/png` or `image/jpeg`), its name in an `X-File-Name` header (URI-encoded; required, since a file replaces the one of the same name in the return: without it the upload is refused with 400), and the adult whose return it is uploaded in as `X-Person-Id` (the person preparing without it). Up to 10 MiB. A slip with the other adult's name goes to their return. A slip naming someone else in the year, who has no return here (a child), isn't added, and the message says whose it is; a receipt for them, such as a medical receipt, stays in this return. A slip whose name matches no one in the year, or several, stays in this return, and the message says to check whose it is. Answers with what reading gave (`status`, `message`), the file as saved, the files it `replaced`, and the year. A file with the name of one in the same return, changed or not, replaces it and its slips once it is read into slips; if it can't be, the earlier one is kept and the file is null. Otherwise the same file under another name, or a file whose slips are all in the year already, isn't saved, even when both are uploaded at the same time: `status` is `duplicate` and the file is null. An upload that fails part-way changes nothing. |
| `POST /api/years/{year}/documents/{id}/read` | Prepare returns | Read a file again that couldn't be read (`failed` or `not_available`), from its stored bytes. Answers like an upload. |
| `DELETE /api/years/{year}/documents/{id}` | Prepare returns | Delete a file and every slip read from it, in whichever return it is. Body: `{"revision": …}`, the revision you read; a stale one is refused with 409. |
| `GET /api/years/{year}/documents/{id}/file` | View returns | The stored file, as uploaded: the PDF, PNG or JPEG itself. |
| `GET /api/years/{year}/returns/{personId}/forms` | View returns | A finished return as a PDF to save: the CRA's T1 and provincial form with the amounts filled in, then a worksheet. A year prints only on its own year's forms: while some of the forms a return needs aren't out yet for its year, the PDF holds the forms that are out and the worksheet, which names the others first, by agency; a 2026 Canadian return is the worksheet alone, and a 2026 US return holds the IRS's 2026 forms that are out (all but Schedule A, Form 8995 and Schedule 3-A), with Virginia's forms for a Virginia return, New Jersey's for a New Jersey return, New York's that are out (all but Form IT-201) for a New York return, Arizona's for an Arizona return, Kansas's for a Kansas return, Wisconsin's for a Wisconsin return, Indiana's for an Indiana return, Iowa's for an Iowa return, Nebraska's for a Nebraska return and Oklahoma's for an Oklahoma return, as Taxi prints on no other 2026 form yet. For a Minnesota resident, from 2026, the PDF holds the list of each entry to type into the Minnesota Department of Revenue's own fill-in forms, before the worksheet: Taxi draws on none of them. For a Connecticut resident, from 2026, the PDF holds the list of each entry to write by hand on the Connecticut Department of Revenue Services' own forms, printed, before the worksheet: Taxi draws on none of them. For a resident of Quebec, the federal forms are followed by a list of what to write on each line of Revenu Québec's TP-1 and its schedules, to copy by hand onto Revenu Québec's own forms: Taxi fills in none of them, in any year. Add `language=fr` to get the list for Revenu Québec's forms in French, for its French forms; the CRA's forms and the worksheet stay in English. Add `download=1` to save the file instead of opening it. Refused with 400 for another language, with 409 while anything is left before filing (the message says what), and with 503 when canada.ca, irs.gov, ftb.ca.gov, tax.ny.gov, tax.virginia.gov, nj.gov, azdor.gov, ksrevenue.gov, revenue.wi.gov, forms.in.gov, revenue.iowa.gov, revenue.nebraska.gov or oklahoma.gov doesn't answer or its form changed. A 2025 US return prints on the IRS's Form 1040 and the schedules and forms it uses (Form 1116 for each category with Canadian tax, Form 2555 when wages are excluded), then for a resident of California FTB's Form 540 and for a resident of New York Form IT-201, with their schedules; on a joint return, only the person preparing's return prints (404 for the spouse). |
| `PUT /api/years/{year}/answers` | Prepare returns | Save an adult's answers: `{"revision", "personId", "answers": {"rrspDeduction": "5000", "hasRentalIncome": false}}`. `null` clears an answer. A date is `YYYY-MM-DD`, a day of the year's own (`2026-06-15`); any other is refused with 400. From 2026, where an adult of a US year lived (`residence1State` to `residence3From`) is kept only beside their No to `livedInStateAllYear`: a Yes, or clearing that answer, removes it in the same request, and sent without a No it isn't kept. A count is a whole number from 0, or the least its question allows (1 for Form T1032's months married or living common-law), to 999, or the most its question allows (such as 12 for the months of a year, 365 for its days); any other answer is refused with 400, naming the range. A choice the app makes by working the year out each way (`itemizeTogether`, `caItemizeTogether` and `nyItemizeTogether`: on a US return filed separately with both spouses' returns here, whether both itemize or neither does, or federally, with one of them a head of household considered unmarried under IRC 7703(b), whether that spouse itemizes; on New York's, only when both spouses live in New York and neither is a head of household considered unmarried under IRC 7703(b); `wiClaimRetirementSubtraction`, from 2026: whether a Wisconsin return claims the retirement income subtraction or the credits it rules out; `inLakeCredit`, from 2026: whether an Indiana return claims the Lake County residential income tax credit or the property tax deduction it rules out; and `mn529Credit`, on a Minnesota return whether to claim the 529 credit or the subtraction, made for each return on its own) can't be answered: 400. On New York's return of a married filer not filing jointly whose spouse's New York return isn't prepared here, the choice is an answer instead, `nySpouseNyReturn` (`no`, `itemizes`, `standard` or `headOfHousehold`). |
| `GET /api/years/{year}/slips` | View returns | Every slip of the year's adults, with its boxes and whether it is confirmed. |
| `POST /api/years/{year}/slips` | Prepare returns | Add a slip: `{"revision", "personId", "type": "T4", "issuer", "boxes": {"14": "60000.00"}}`. It starts unconfirmed. A box with a letter is in capitals (box 1a of a 1099-DIV is `1A`). A box that holds a code holds one of its slip type's codes instead of an amount (`"7": "G"` on a 1099-R, `"CAT": "D"` on a 1099-B summary, and its checkboxes as `"2": "ORDINARY"`, `"3": "COLLECTIBLES"` or `"QOF"`, `"7": "CHECKED"`, `"20": "NYC"` or `"YONKERS"` on a W-2); another value is refused with 400. A W-2's box `NQ`, which the form doesn't print, is the part of box 1 that is a pension or annuity from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan: refused with 400 when it is more than box 1, or missing while box 11 has an amount (send `"0"` if none of box 1 is such a pension). A 2026 Form 1099-R from a pension or plan (`R`) has a box `CA5B`, which the form doesn't print either: what it pays, for California's exclusion of military retired pay and Survivor Benefit Plan annuities, as `USRP`, `SBP`, `FSHARE`, `RRB` or `NONE`; left out, it is none of them. It is refused with 400 on any other slip type, and on a 2025 Form 1099-R. |
| `PATCH /api/years/{year}/slips/{id}` | Prepare returns | Change whose slip it is, its issuer or its boxes: `{"revision", "personId"?, "issuer"?, "boxes"?}`. It goes back to unconfirmed. `boxes` replaces them all; a box in `unsure` is no longer marked once it is among them, and one left out stays marked. With `boxes`, a W-2's box `NQ` is checked as on `POST`: refused with 400 when it is more than box 1, or missing while box 11 has an amount. |
| `DELETE /api/years/{year}/slips/{id}` | Prepare returns | Remove a slip: `{"revision"}`. |
| `POST /api/years/{year}/slips/confirm` | Prepare returns | Confirm one adult's unconfirmed slips: `{"revision", "personId"}`; without `personId`, every adult's. With `"slipIds": [...]`, only those slips (each must be in the year, and the adult's when `personId` is given), as a step's Save and continue does for the slips it shows. Refused with 400, naming each box, while a slip has a box AI couldn't read (in `unsure`) and no amount: send it in the slip's `boxes` first, as `0` if it is blank on the slip; and while a W-2 with an amount in box 11 has no box `NQ`. |
| `GET /api/people` | View returns | Everyone in the profile, the same every year. |
| `POST /api/people` | Prepare returns | Add a person: `{"name", "relationship", "birthDate"}`. |
| `PATCH /api/people/{id}` | Prepare returns | Change a person's name, relationship or birth date. |
| `DELETE /api/people/{id}` | Prepare returns | Remove a person, with their facts in every year. You can't remove yourself. |

`relationship` is `self`, `spouse`, `child` or `other_dependant`; there can be one `self` and one `spouse`. Dates are
`YYYY-MM-DD`.

## Saving a year's facts

```json
{
  "revision": 1,
  "maritalStatus": "married",
  "adults": [
    { "personId": "…", "province": "ON", "residentAllYear": true }
  ]
}
```

`adults` are you, and your spouse when they are in the year. Send the `revision` from your last read of the year (the
same for `PUT /api/years/{year}/people`). If someone changed the year since, the save is refused with `409`
and nothing is changed: read the year again and retry. `maritalStatus` is `married` or `common_law` when the profile
has a spouse, and `single`, `widowed`, `divorced` or `separated` when it has none; another value is refused with `400`.
`province` is a two-letter code.

On a US year, `province` holds the state on December 31: a two-letter postal code (`CA`, `NY`, `DC`); a province is
refused with `400`, as a state is on a Canadian year. Until it is given, the year has a `no_province` issue. A
California resident's return also has the California Form 540 (the estimate's `F540.` lines, and a `California` refund
or amount owed), and a New York resident's the New York Form IT-201 (the `IT201.` lines, and a `New York` refund or
amount owed); another state's return isn't prepared, and isn't an issue. `married` is the only status with a spouse. A married couple also sends
`filingStatus`: `joint` (one return, the person preparing's, with both spouses on it; the spouse must be in the year)
or `separate` (a return each). Left out, it isn't changed. It is refused with `400` on a Canadian year and when not
married, and it is cleared when the status changes to one that isn't married. Until it is chosen, the year has a
`no_filing_status` issue. On a joint return, each spouse's facts can be sent in `adults` alone (the app saves each
spouse's page on its own), and each spouse's answers go under their own `personId`. Each spouse's steps open at their
own path, `/returns/{year}/{personId}/{step}`: the steps show that spouse's content, and the result is the joint
return's.

`{year}` in these paths is the year's `key`, its year and country: `2025-ca`, `2026-ca` or `2025-us`. A bare `2025`
still names the profile's only year of that number, and is refused with 409 (`conflict`, naming both keys) once the
profile holds 2025 for both countries.
A year not open for its country, by its key or a bare year, answers 404 on every path, before the request body is read.
A US year's state can be `ABROAD`, for someone who lived outside the United States on December 31 (no state return).

On a US year, each dependant in the year has answers too: `PUT /api/years/{year}/answers` with the dependant's
`personId` and the questions asked about dependants (`relationship`, `monthsWithYou`, `hasSSN` and the others); an
adult's question is refused for a dependant, and the other way round. When a couple files separately, a dependant's
`claimedBy` answer (`self` or `spouse`) says whose return claims them. The estimate's `input.family.dependants` holds
each dependant's answers and `claimedBy`, and `result.dependants` lists what the rules asked about each one
(`questions`), with what is still `missing` or assumed (`estimates`).

A year's answer lists `issues`. Those of kind `blocking` keep the step from being done; those of kind `unsupported` say
what the app can't prepare. Every province and territory is prepared, so today no issue is of that kind.

## A year's estimate

`GET /api/years/{year}/estimate` returns `input` and `result`. `input` is what the engine computed from: the year's
adults (`id`, `name`, `role`, `birthDate`, `province`), their `answers` and their `slips`. `result.people` has one entry
per return:

- `lines`: the result lines (total income, net income, taxable income, net federal tax, provincial tax, total payable,
  tax deducted, refund, balance owing), each with a `value` as decimal text and a `status`: `complete`, `estimate` or
  `missing`.
- `estimates`: questions with no answer whose usual answer was used, with the `assumed` value.
- `missing`: questions with no answer and no usual answer, and a slip's box it needs that isn't entered (`question` is
  `slips.<id>.boxes.<box>`: a W-2's box `NQ` while box 11 has an amount).
- `unhandled`: what was entered that the app doesn't use, such as a slip box, and the cases the rules can't compute
  yet, such as T4 slips where only some show box 26. A line those cases reach is `missing`.

`result.rulesVersion` names the rules the result was computed with. Nothing is stored: each request computes again.
Each entry of `result.people` also lists `questions`: every question its result lines, forms to add and notes on filing
read, and `askedBoxes`: the boxes a person picks or enters, not printed on a slip, that they read, as
`<slip type>.<box>` (`R.CA5B` on a 2026 California return). The year's rules say what
each question asks and its type (money as decimal text, yes/no, a choice); the slip types and their boxes come from
the same rules. A slip's box must be one its type has, and an amount is dollars and cents such as `1234.56`.

## Hints

`GET /api/years/{year}/hints` answers `{"revision", "hints": [...]}`. Each hint has:

- `id`, the hint in the year's rules (`poolDonations`), and `personId`, the return it is about;
- `kind`: `saving`, `info` or `warning`; `title` and `text`;
- `amount`: a number shown with it, `{"label", "value"}`, or null;
- `effect`: for a saving, what the combined refund less balance owing of the year's returns goes up by with its change (for an applied
  one, what it saved when accepted); for an info hint with a change, what the change makes, named by `effectLabel`;
- `state`: `open`, `applied` or `dismissed`.

Accepting a saving saves its answers on one or both returns, for example `claimSpouseDonations: true` on one return
and `false` on the other. These answers are ordinary answers: the estimate explains them like any other.

## Errors

Every error is JSON: `{"error": {"code", "message", "issues"?}}`. The codes are `validation_failed` (400, with each
field's issue), `unauthenticated` (401), `forbidden` (403), `not_found` (404, also for a profile not shared with you and its records),
`conflict` (409), `payload_too_large` (413), `internal` (500) and `unavailable` (503, when canada.ca,
irs.gov, ftb.ca.gov, tax.ny.gov, tax.virginia.gov, nj.gov, azdor.gov, ksrevenue.gov, revenue.wi.gov, forms.in.gov, revenue.iowa.gov, revenue.nebraska.gov or oklahoma.gov doesn't answer or a form changed).
