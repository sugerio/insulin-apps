// "About signing": the recipient's help on the signing page, in plain words. It describes only what the page does;
// the members' Docs topic "What signers see and do" says the same at more length (pages/docs/signers.ts).
import React from 'react';

const h = React.createElement;

export function SigningHelp({ sender, documentName }: { sender: string; documentName?: string }) {
  const doc = documentName || 'the document';
  return h('div', { className: 'esign-help' },
    h('p', null, `${sender} asked you to sign ${doc}. Signing takes three steps.`),
    h('ul', null,
      h('li', null, h('strong', null, 'Review. '), 'Read the document. Its fingerprint (SHA-256) identifies exactly this file, and you can download a copy.'),
      h('li', null, h('strong', null, "Confirm it's you. "), 'We email a 6-digit code to your address. It works for 10 minutes; you can ask for a new one after a minute.'),
      h('li', null, h('strong', null, 'Sign. '), 'Type your full name to adopt your signature and check how it looks. Then select each field on the document to sign it, and type into each text field what it asks for: the ones marked * are required, the others you may leave empty. Signing a required field takes you to the next one, on whichever page it is; beside Sign document, the page says how many are left and on which pages. If the document has no signature field for you, you only fill in its other fields. Agree to sign electronically.')),
    h('p', null, 'If you don\'t want to sign, choose Decline to sign on the first step and give a reason. You confirm it\'s you with the emailed code first. The document then ends for everyone, and its audit trail records your reason.'),
    h('p', null, 'When everyone has signed, you get an email, "Completed:" and the document\'s name, with the signed document and its certificate of completion attached when they can be (a file too large to attach comes as the link only). It also has a link to download them, which works once, within 30 days.'),
    h('p', null, 'Each step is recorded in the document\'s audit trail, with the time, your IP address and your browser.'));
}
