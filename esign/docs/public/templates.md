---
title: Templates and fields
description: Upload a PDF with the roles that sign it, signed on an added page or in signature, title, text and date fields you place and size in the editor.
order: 3
---

A template is the document your organization sends for signature, with the roles that sign it. This page explains how to
upload one, how to place fields on its pages, and how a host product embeds the field editor. It is for people who send,
and for developers of host products.

## What a template is

A template is a PDF and its **roles**, in signing order. A role is a name for a part in the document, such as `partner`
or `seller`. When you send an envelope, you name one person for each role, and they sign in the template's order.

| Rule | Limit |
| --- | --- |
| PDF size | Up to 5 MB |
| Pages | 1 to 100 |
| Roles | 1 to 20, each different |
| Role names | English letters, digits, hyphens (`-`) and underscores (`_`), no spaces, up to 64 characters |

The PDF must be a valid PDF; a file Esign can't read is refused.

## A signature page, or placed fields

A template is signed in one of two ways:

- **In placed fields.** You put each role's **Signature**, and optionally **Title**, **Text** and **Date signed**, exactly where
  they belong on the document's pages. This is how the **Templates** page makes templates. A host product that keeps the
  fields placed once can also send them with each new PDF of the same form, through the API (`POST /api/templates` with
  `fields`; see [Placed fields sent with a template](/docs/esign/api#placed-fields-sent-with-a-template)).
- **On an added signature page.** Esign appends a page after the document's last page. Each signer gets a block on it
  with their name and the time they signed, eight blocks to a page. This works with any PDF; a host makes such a
  template through the API (`POST /api/templates` without `fields`).

## Upload a template

You need a role that sends and manages envelopes.

1. Open **Templates**.
2. Choose **New template**, and in the dialog choose the **PDF**, and give the template a **Name** (it starts as the
   file's name, up to 200 characters).
3. Under **Signer roles, in signing order**, name each role. Choose **Add a role** for more (up to 20), or the bin icon to
   remove one. Next to a role you can give its [default signer](#default-signers): a **Signer name**, a **Signer email**,
   or both. Both are optional; matching contacts are suggested as you type.
4. Choose **Upload and place fields**: the field editor opens on the PDF, in a dialog over the list. See below.

The new template appears in the list with its name and id (a host names its templates through the API, see
[Names and metadata](/docs/esign/api#names-and-metadata)), its roles, what it is **Signed on** ("A signature page" or the number
of placed fields) and when it was uploaded.

![The Templates page with the New template form and one template](/docs/assets/screenshots/esign-templates.png "Templates: the upload form and the organization's templates")

## Place fields

The editor shows the PDF's pages on the left and the tools on the right.

1. Under **Placing fields for**, choose a role.
2. Under **Fields**, choose **Signature**, **Date signed**, **Title** or **Text**, then click where it goes on a page. Until you
   click, the field's box follows the pointer over the pages, and the button stays pressed; one click places one field,
   selected and ready for the arrow keys. Press Esc, choose the same button again or click outside the PDF to stop
   without placing it. You can also drag a field from **Fields** onto a page. From the keyboard, a field's button adds
   it on the page most in view, below the fields already there. A new box marks a starting area of 150 by 34 points.
3. Move a placed field by dragging it, or select it and use the arrow keys. Page Up and Page Down move it to another
   page. Remove it with the × in the field.
4. Resize a box to fit a line of the document: select it and drag its bottom-right corner, hold Shift with the arrow
   keys, or type its **Width** and **Height** in points under **Selected field**. A box can't be made smaller than what
   is drawn in it: a Signature at least 72 by 30 points, a Date signed 66 by 26, a Title or Text 40 by 26, a pre-filled
   field 40 by 12.
5. Fields are required. To let the signer leave a Signature, Title or Text field empty, select it and clear **Required**
   under **Selected field**; the field then reads "(optional)". On the signing page the signer signs each field by
   selecting it, types into each Text field, and can't finish until every required one is done.
   A Text field can have a **Label** under **Selected field**, such as "Printed name": what the signer is asked to type,
   shown on the signing page beside its box.
6. Repeat for every role. Each role needs at least one required field, of any type. Place as many **Signature** fields as
   the signer signs (on several pages, say): the name they type goes in each one they sign.
7. Choose **Save**. The page says "Saved: the template is ready to use." and the template has **Use** in the list.

Not finished? Choose **Save draft** instead: the template is saved as it is, even without a field for every
role, and the editor stays open. A draft shows **Draft** in the list and can't be used to send envelopes: its **Edit
fields** opens its fields again, where **Save draft** saves it again and **Save** makes it ready, once every rule below holds.
Until then it changes in place; once ready, editing its fields makes a new version, as for any template in use (only
**Save**). **Status** above the list shows drafts or ready templates only.

Choose **Close the editor** to leave without saving.

![The field editor with signature and date fields placed for two roles](/docs/assets/screenshots/esign-template-editor.png "Placing fields: choose a role, place fields on the page, then save")

| Field | What the signer gives | How it is drawn |
| --- | --- | --- |
| **Signature** | Their full name, typed | A handwriting-style image of the typed name, 30 points high, inside its box on the box's bottom edge, where the signature line goes. A name wider than the box is made smaller, keeping its shape, to the box's width. So two signatures, or a signature and any other field, can sit side by side on one line. |
| **Title** | Their title, typed | Text that must fit inside the box. |
| **Text** | What its label asks for, typed (a printed name, a company, an address) | One line of text that must fit inside the box: plain English letters, digits and punctuation, at most 128 characters. |
| **Date signed** | Nothing | The date they sign (UTC), filled in by Esign. It must fit inside the box. |

Rules the editor and the server check:

- every role has at least one required field, of any of these four types, and only these are used (a role with no
  Signature is asked too: it fills in its fields and agrees, and no signature is drawn);
- at most 20 fields per template can be signed, and fields don't overlap: fields that overlap are outlined in red as you
  place them;
- each field is at least 20 by 10 points, holds what is drawn in it (any date, one letter of a title or text, a
  pre-filled value's line) and stays on its page;
- a Signature box is at least 72 by 30 points, so a name that fits its width is drawn full size and a longer one is
  still readable;
- a save refused for an overlap, a field off its page or a box too small names the fields and their page, outlines
  them in red, and the editor selects the first;
- the PDF has no form fields or annotations, and its pages are upright and uncropped. Esign makes it so when the PDF is
  uploaded (below). A template uploaded before Esign did, or one uploaded through the API without fields that Esign
  couldn't prepare (it is kept as uploaded), can break these rules: it can still be signed on a signature page, but an
  envelope sent from it with placed fields is refused.

Fields a host sends with a PDF through the API are checked by the same rules, and the PDF is refused when Esign can't
prepare it.

## What Esign does to a PDF

Fields are drawn into the page itself, where the page shows them. So when a PDF is uploaded, for a template or with
**Upload and send**, Esign changes what would get in the way, and keeps how the page looks:

- **form fields** are flattened into the page: their values stay as shown, and they can no longer be edited;
- **comments, highlights and stamps** are flattened into the page the same way;
- **links** are removed: their text stays, it no longer opens anything;
- **rotated or cropped pages** are redrawn upright, at the size they are shown;
- **pages that share their content** in the file each get their own copy, so a signature drawn on one never shows on
  another (nothing you see changes).

Esign says what it changed. Signers see and sign the PDF as it is then, and the certificate of completion also records
the SHA-256 of the file as uploaded, with what was changed (a database record, not bound by the seal). A PDF that needed
no change is kept exactly as uploaded.

Some PDFs can't be prepared, and the upload says why: a password-protected or encrypted PDF, a damaged one, more than
100 pages, a dynamic (XFA) form, a filled-in form field or a comment that doesn't say how it looks, or a page in unusual units, at an
odd angle or larger than 200 inches, more than 10,000 form fields and comments, or one that would be over 5 MiB
once prepared. Printing it to PDF (Save as PDF) usually makes one Esign can use. The API's reasons
are listed in [Uploaded PDFs](/docs/esign/api#uploaded-pdfs).

## Pre-filled fields

A pre-filled field is filled in when an envelope is sent, before anyone signs: the partner's legal name, an address, an
agreement type. Nobody signs it. Whoever sends the envelope gives its value by its name (Esign's **New envelope** asks for
it; a host product sends `prefill` with the API), or its default is used. The value is drawn on the document itself, so
signers see it, sign it and the seal covers it, and can't change it.

In the editor, under **Pre-filled fields**, give it a **Label** that says what it is (such as "Company legal name") and,
when it is always the same, its **Value** (such as "Acme Inc."), which whoever sends can change. Its **Name for the API**
is made from the label (`companyLegalName`): a host product or the API gives the value by it, so it has letters and
digits, in parts joined by dots, and no spaces. Then choose **Add pre-filled field** and click where it goes on the
page. If it can't be added (no label, a value it can't show, a name with spaces or one already used), the panel says
why beside the button. To show the same value in another place, choose its entry in the list and click there too.
Select one and **Selected field** changes its label, its **Value**, its name for the API and whether it is
**Required**, wherever it is placed. In a host product that names the pre-filled fields, the label and name are the
host's, and only the value and **Required** change. Values are plain English letters, digits and punctuation, at most 128 characters; a value too
wide for its box is refused rather than cut, so make the box as wide as the longest value. A template has at most 30
pre-filled fields, placed at most 60 times. A document uploaded with its envelope (**Upload and send**) has none.

## Default signers

A role can have a default signer: who usually signs as it, such as the person who always countersigns for your company.
Give a name, an email or both next to the role when you upload the template.

- **New envelope** fills them in for that role. You can still change them before you send.
- An envelope sent through the API with a recipient that leaves out its `name` or `email` gets its role's default.
- **Place fields** on an existing template keeps its default signers in the copy, for the roles the copy keeps.
- They aren't part of what is signed: an envelope records whom it was sent to, and changing a default later changes no
  envelope already sent. The API can change them (`POST /api/templates/{id}/default-signers`).

A default signer's name must be one the signature can draw, as for any signer.

## Edit, tag, share or delete a template

Each template's row has **Use** (send an envelope from it), or **Edit fields** for a draft, and a **⋯** menu:

- **View** (anyone who sees it), or a click on its name: its page, read only. **Details** shows its name, id, owner,
  your role in it, when it was uploaded, its signer roles in signing order with their default signers and fields, your
  tags and its metadata; below, **Document** shows its PDF as stored (prepared for signing when it was uploaded), with the box of each placed field, in its role's
  colour and named by role and type (dashed when optional). Those who manage find **Use** there too.
- **Edit details** and **Edit fields** (its editors, admins and owner) open the same dialog, on its **Details** or its
  **Fields** tab: **Details** has its **Name** and its default signers; **Fields** has the field editor. Saving the
  fields makes a new version of the template, which takes its place in the list with the same name, owner, people and
  tags. A draft's **Edit fields** in its row is the same as its menu's.
- **Tags**: your own tags on it.
- **Share** (its admins and owner): see below.
- **Delete** (its admins and owner): it no longer appears in Esign. You are asked first.

The **Access** column says when a template is shared with you, and as what.

## Envelopes keep what they were sent with

A template's PDF and fields never change: editing its fields makes a new version, and the earlier one is archived, as a
deleted template is: no longer listed in Esign, but kept, for the envelopes sent from it and for a system that sends with
its id. An envelope keeps the exact PDF and fields it was sent with, so what a signer signs
is what was sent, and it can still be signed after its template is edited or deleted. A new name or default signers
change no envelope already sent.

## Who sees a template

A template is yours when you upload it, and nobody else sees it until you share it: **Share** in its row's menu shows who
sees it, and there its admins and owner share it by email, as Viewer (sees it and sends envelopes from it), Editor (also
edits it) or Admin (also shares and deletes it), or, with **General access**, with everyone in your organization, as
Viewer or Editor. Your **tags** on it are yours alone.

Above the list, as on **Envelopes**: **Search templates** (a name, or a template id), **Date** (uploaded in the last 24
hours to 12 months), **Owner** (**Mine** or **Shared with me**) and **Tags** (yours, picked by clicking), each shown as a
chip that removes it, and **Clear all**; below it, pages. An envelope sent from a template is its sender's, not shared with the template's people. See
[Roles and access](/docs/esign/roles-and-access#who-sees-each-template-and-envelope).

## The editor on the Templates page

The **Templates** page hosts the editor exactly as a host product would: it opens an editing session for its own address,
stages the PDF, frames the editor and confirms the save with the server.

## Embed the editor in a host product

A host product can show the field editor inside its own pages. Its backend calls Esign's API with an OAuth client
(see [API](/docs/esign/api)):

1. `POST /api/template-editing-sessions` with `{"allowedParentOrigin": "https://app.example.com", "roles": ["partner",
   "seller"]}` for a new PDF, or with `sourceTemplateId` to start from an existing template's copy. Add `name` and
   `metadata` to label the template it saves (see [Names and metadata](/docs/esign/api#names-and-metadata)); a copy
   keeps its source's otherwise. The answer is `{sessionId, url}`; the one-time code is in the URL's fragment.
2. For a new PDF: `POST /api/template-editing-sessions/{id}/source` with the PDF bytes
   (`Content-Type: application/pdf`), once, before the page is opened.
3. Frame the `url` in the host page. The editor posts `esign.editor.ready` to the parent; the host sends
   `esign.editor.save` with a request id, and the editor answers `esign.editor.saved` or `esign.editor.save-error`, only
   to the parent origin. Show a save-error's `message` on your page. Once the editor has posted
   `{"type": "esign.editor.features", "flags": true}` (right after `esign.editor.ready`), you may add `flags: true` to
   the request for two more things in a save-error (an editor from before them ignores a request with `flags`, so ask
   only after it says so): `shown: true` when the editor showed the message already, so you may leave it out, and
   `refused: true` when nothing was saved and the editor is open again, so your user can change the fields and save
   again (any other save-error may have saved: read the result, step 4). Without `flags`, a save-error has only `type`,
   `requestId` and `message`. Add `draft: true` to save a draft: the editor stays open, and each save after the first saves
   the same draft again; a save without it makes the template ready and ends the session. A template in use (with
   `replace`) is saved as ready only; one that is a draft, with `replace`, is saved in place.
4. Treat the message as a prompt only: read the result with `GET /api/template-editing-sessions/{id}`, which answers
   `{templateId}` once saved.

Rules for embedding:

- `allowedParentOrigin` is the origin of the host page that frames the editor (https; anything else answers
  `422 invalid_origin`). There is no list of origins to register: the session is bound to it, and the editor refuses
  to open inside any other page.
- One session saves once. For another version, open a new session.
- `prefill`, `[{"name": "partner.name", "label": "Partner name"}, …]` (1 to 30): the [pre-filled fields](#pre-filled-fields)
  your product fills in when it sends. The editor offers those, to place on the page, and the author can't add their
  own or rename them; without it, the author names their own.
- The editor's code works once, within two minutes. Never log codes or put them in a query string.
