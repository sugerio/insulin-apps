import { b, code, DocLink, DocTable, h, ol, p, PageLink, ul, type DocTopic } from './parts.ts'

// Docs › Templates and fields: what a template is, the two ways to make one, the field editor, and why templates
// don't change once saved.

export const templates: DocTopic = {
  slug: 'templates',
  title: 'Templates and fields',
  summary: 'A template is a PDF and the roles that sign it, signed on a page of its own or in fields you place.',
  group: 'app',
  sections: [
    {
      id: 'what-a-template-is',
      title: 'What a template is',
      body: [
        p('A template is a PDF and the ', b('roles'), ' that sign it, in signing order. A role is a name for a part in the document, such as ', code('partner'), ' or ', code('seller'), '; when you send an envelope, you name the person for each role.'),
        ul(
          ['The PDF can be up to 5 MB and 100 pages. Esign prepares it for signing when you upload it: see ', h(DocLink, { to: 'templates', section: 'the-pdf' }, 'What Esign does to a PDF'), '.'],
          'A template has 1 to 20 roles. Role names use English letters, digits, hyphens (-) and underscores (_), with no spaces, up to 64 characters, and each is different.',
        ),
      ],
    },
    {
      id: 'the-pdf',
      title: 'What Esign does to a PDF',
      body: [
        p('Fields are drawn into the page itself, where the page shows them. So when you upload a PDF, for a template or with Upload and send, Esign changes what would get in the way, and keeps how the page looks:'),
        ul(
          [b('Form fields'), ' are flattened into the page: their values stay as you see them, and they can no longer be edited.'],
          [b('Comments, highlights and stamps'), ' are flattened into the page the same way.'],
          [b('Links'), ' are removed: their text stays, it no longer opens anything.'],
          [b('Rotated or cropped pages'), ' are redrawn upright, at the size they are shown.'],
          [b('Pages that share their content'), ' in the file each get their own copy, so a signature drawn on one never shows on another. Nothing you see changes.'],
        ),
        p('Esign tells you when it changed something. Signers see and sign the PDF as it is then, and the certificate of completion records the fingerprint (SHA-256) of the file as you uploaded it, with what was changed. A PDF that needed no change is kept exactly as uploaded.'),
        p('Some PDFs can\'t be prepared, and Esign says why when you upload one: a password-protected or encrypted PDF, a damaged one, more than 100 pages, a dynamic (XFA) form, a filled-in form field or a comment that doesn\'t say how it looks, or a page in unusual units, at an odd angle or larger than 200 inches, more than 10,000 form fields and comments, or one that would be over 5 MB once prepared. Printing it to PDF (Save as PDF) usually makes one Esign can use.'),
      ],
    },
    {
      id: 'two-ways',
      title: 'A signature page, or placed fields',
      body: [
        p('On ', h(PageLink, { to: '/templates' }, 'Templates'), ', choose ', b('New template'), '; in the dialog, choose the PDF, name the template (it starts as the file\'s name) and its roles, then choose ', b('Upload and place fields'), ': the field editor opens, so you can put each role\'s signature, title and date exactly where they belong in the document.'),
        p('A host product can also upload a template through the API without placing fields; its signers then sign on a page Esign adds after the document\'s last page, one after another. A PDF Esign can\'t prepare for placed fields is kept as uploaded then, since that page needs none of it.'),
        p('Or a host product can send the fields with the PDF, placed as the field editor places them, for example the ones it placed once on an earlier copy of the same form. Esign checks them as the editor does when it saves a template, and that each box is big enough for the date, title or value written in it, and refuses a PDF it can\'t prepare; its signers then sign in those fields.'),
        p('Templates lists each one by its name, when a host product gave it one through the API, then its id; a new envelope\'s template picker shows the name first too.'),
      ],
    },
    {
      id: 'default-signers',
      title: 'Default signers',
      body: [
        p('Next to a role you can give who usually signs as it: a ', b('Signer name'), ', a ', b('Signer email'), ', or both, such as the person who always countersigns for your company. Both are optional, and your contacts are suggested as you type.'),
        p('When you send from the template, they are filled in for that role, and you can still change them. A copy made with Place fields keeps them, for the roles it keeps. They aren\'t part of what is signed: an envelope records whom it was sent to.'),
      ],
    },
    {
      id: 'placing-fields',
      title: 'Placing fields',
      body: [
        ol(
          'Choose a role in the editor.',
          'Choose a field in the toolbar, then click where it goes on a page: its box follows the pointer until you click, and one click places one field. Press Esc, or choose the field again, to stop without placing it. You can also drag a field from the toolbar onto a page. From the keyboard, a field\'s button adds it on the page you are looking at, selected for the arrow keys. Move a placed field by dragging it, or select it and use the arrow keys. Remove it with ×.',
          ['Every box starts at 150 by 34 points. To fit it to a line of the document, select it and drag its bottom-right corner, hold Shift with the arrow keys, or type its ', b('Width'), ' and ', b('Height'), ' in points under ', b('Selected field'), '. A box can\'t be made smaller than what is drawn in it: a Signature at least 72 by 30 points, a Date signed 66 by 26, a Title or Text 40 by 26, a pre-filled field 40 by 12.'],
          ['Fields are required. To let the signer leave one empty, select it and clear ', b('Required'), ' under ', b('Selected field'), '.'],
          ['Repeat for every role, then choose ', b('Save'), ': the template is ready to use. Or choose ', b('Save draft'), ' to finish it later: a draft can\'t be used to send until it is saved as ready, and its ', b('Edit fields'), ' opens its fields again.'],
        ),
        h(DocTable, {
          label: 'Field types',
          columns: ['Field', 'What the signer gives'],
          rows: [
            ['Signature', 'Their signature, from the full name they type. Add more where they sign again, and the name they type goes in each one they sign. It is drawn inside the box, on its bottom edge, where the signature line goes; a name wider than the box is made smaller to fit, so two signatures, or any other fields, can sit side by side on one line.'],
            ['Title', 'Their title, which they type.'],
            ['Text', 'What they type into it, such as a printed name, a company or an address: one line of plain English letters, digits and punctuation that fits the box. Give it a label under Selected field, such as Printed name, to say what to type; the signer sees it beside the box.'],
            ['Date signed', 'Nothing: Esign fills in the date they sign.'],
          ],
        }),
        p('The signer signs each field by selecting it, or types into a Text field, and can\'t finish until every required one is done. The editor won\'t save until every role has at least one required field, of any kind (a role with only a Date signed field is asked too, and signs nothing), and it saves at most 20 fields. Fields can\'t overlap or run off their page: fields that overlap are outlined in red as you place them, and a save refused for it names the fields and their page, outlines them, and selects the first, to move it.'),
        p(b('Pre-filled fields'), ' are filled in before anyone signs, such as a company\'s legal name or the person who signs for it. Nobody signs them: their value is drawn on the document signers see when an envelope is sent. In the editor, give one a ', b('Label'), ' that says what it is (such as Company legal name) and, when it is always the same, its ', b('Value'), ' (such as Acme Inc.); then choose ', b('Add pre-filled field'), ' and click where it goes on the page. Choose its entry and click again to show it somewhere else too. Whoever sends from the template can give another value; one left empty shows nothing unless it is required. Its ', b('Name for the API'), ' is made from the label (companyLegalName): a host product or the API gives its value by it, so it has no spaces. If a field can\'t be added, the panel says why beside the button. Select a placed one, and ', b('Selected field'), ' changes its label, value, name for the API and whether it is required, wherever it is placed. Values are plain English letters, digits and punctuation, at most 128 characters, and must fit their box.'),
      ],
    },
    {
      id: 'templates-dont-change',
      title: 'Editing, and what envelopes keep',
      body: [
        p('A template\'s row has ', b('Use'), ' (or ', b('Edit fields'), ', for a draft) and a ⋯ menu: ', b('View'), ' (or a click on its name: its page, read only, with its details and, below them, its PDF with the box of each placed field, in its role\'s colour), ', b('Edit details'), ' (its name and default signers) and ', b('Edit fields'), ' (the field editor), the same dialog on its Details or its Fields tab, ', b('Tags'), ', ', b('Share'), ' and ', b('Delete'), ', each for the roles in it that may. The Access column says when a template is shared with you, and as what.'),
        p('A template\'s PDF and fields never change: saving its fields makes a new version, which takes its place with the same name, owner, people and tags, while the earlier one is archived, like a deleted one: no longer listed in Esign, but kept for the envelopes sent from it and for a system that sends with its id. An envelope always keeps the exact PDF and fields it was sent with, so what a signer signs is what was sent, even after its template is edited or deleted.'),
      ],
    },
    {
      id: 'who-sees-it',
      title: 'Who sees a template',
      body: p('A template is yours when you upload it, and nobody else sees it until you share it: ', b('Share'), ' in its row\'s menu shows who sees it, and there you share it by email as Viewer (who sends envelopes from it), Editor (who also edits it) or Admin (who also shares and deletes it), or, with ', b('General access'), ', with everyone in your organization as Viewer or Editor. Your tags on it are yours alone. See ', h(DocLink, { to: 'roles', section: 'who-sees-what' }, 'Who sees each template and envelope'), '.'),
    },
    {
      id: 'in-a-host-product',
      title: 'The editor in a host product',
      body: [
        p('A host product can show the same field editor inside its own pages. It opens an editing session for its own origin, and the editor refuses to work inside any other page. See ', h(DocLink, { to: 'roles', section: 'service-accounts-and-ai-agents' }, 'Service accounts and AI agents'), '.'),
      ],
    },
  ],
}
