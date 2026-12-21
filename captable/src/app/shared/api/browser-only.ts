// What only a person in the browser may do. Every request whose `x-suger-access-via` isn't `browser` (an AI agent over
// MCP, an API client, or any channel the platform adds later) is refused these routes, and these fields of the routes
// it may otherwise call, each with its reason. Keying on "not the browser" fails closed for a new channel, and an
// OAuth client can be an app admin, so this holds whatever the role. The catalog (`GET /api/catalog`) never lists
// these routes. test/shared/api/browser-only.test.ts checks that each id is in the route table.

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {});

/** The routes that stay in a browser, by why. */
export const BROWSER_ONLY_ROUTES: Readonly<Record<string, readonly string[]>> = {
  "Who may sign in, and as whom: admin links and sign-in e-mails are changed in a browser.": [
    "createAdminLink", "removeAdminLink", "addStakeholderEmail", "removeStakeholderEmail", "changeStakeholderEmail",
    "waiveStakeholderEmailDelay",
  ],
  "What the person attests: marking an agreement executed attests its signatures, so it is done in a browser.": [
    "markExecuted",
  ],
  "The bank details holders pay to are proposed, confirmed, rejected and withdrawn in a browser.": [
    "proposePaymentInstructions", "confirmPaymentInstructions", "rejectPaymentInstructions", "withdrawPaymentInstructions",
  ],
  "Who is approved to hold staff access is changed in a browser.": [
    "saveApprovedStaff",
  ],
  "Holders are invited to Cap Table on the platform's people page, in a browser.": [
    "inviteStakeholders",
  ],
  "Who signs for the company: adding a signatory or changing one's e-mail decides who receives the company's signing link, so it is done in a browser.": [
    "createSignatory", "patchSignatory",
  ],
  "Where agreements go for signature: the Esign client's secret is entered, and the connection tested, in a browser only.": [
    "saveEsignConnection", "testEsignConnection",
  ],
  "Placing signature boxes: Esign's editor is a page a person uses, framed in Cap Table, so making or changing a signing template, or reviewing a packet's boxes, happens in a browser.": [
    "openEsignEditor", "createEsignTemplate", "patchEsignTemplate", "reviewEsignPacket",
  ],
  "Signing is the person's own act: Esign's signing page opens only in a browser, for the person signed in.": [
    "openSigningView",
  ],
  "A holder's first visit, when they are shown the privacy notice, happens in a browser.": [
    "recordPortalVisit",
  ],
  "Tax ids are entered, imported and exported for IRIS in a browser: no AI or API client sends or receives a whole SSN or ITIN.": [
    "setStakeholderTaxId", "importTaxIds", "exportTaxForms", "setPortalTaxId",
  ],
  "The consent disclosure is the company's counsel's text, and a holder's consent to it their own act: both happen in a browser.": [
    "saveTaxSettings", "saveTaxConsent",
  ],
  "Form 3921 is prepared, issued, corrected and filed in a browser: no AI or API client issues or files a holder's tax form.": [
    "prepareTaxForms", "issueTaxForms", "correctTaxForm", "recordTaxFormMailed", "recordTaxFormUpload",
    "submitTaxFormCorrection", "settleTaxFormError", "markTaxYear", "acceptTaxYear", "clearTaxYear",
  ],
  "A company's archive holds all of its records: it is exported and restored in a browser, never through an AI app or API client.": [
    "startExport", "renewExport", "endExport", "exportRows", "exportDocument", "finishExport",
    "preflightArchiveImport", "createArchiveImport", "writeArchiveStep", "putArchiveDocument", "finishArchiveImport",
    "abandonArchiveImport", "releaseArchiveImport",
  ],
};

const REASON_BY_ROUTE = new Map(Object.entries(BROWSER_ONLY_ROUTES).flatMap(([reason, ids]) => ids.map((id) => [id, reason] as const)));

/** Why a route stays in a browser, or null when other channels may call it. */
export function browserOnlyReason(routeId: string): string | null {
  return REASON_BY_ROUTE.get(routeId) ?? null;
}

/** A termination's parts that stay in a browser: the leaver's future sign-in e-mail, and the disability attestation. */
function leaving(sent: Fields): string | null {
  if ("futureAccessEmail" in sent) return "A leaver's future sign-in e-mail is added in a browser.";
  return sent.disabilityAttestation === true ? "A disability attestation is made in a browser." : null;
}

/**
 * What a channel other than the browser may not send to a route it may otherwise call: the part that would change
 * someone's access, or that the person attests. Each answers why, or null.
 */
export const BROWSER_ONLY_FIELDS: Readonly<Record<string, (body: unknown) => string | null>> = {
  createStakeholder: (body) => {
    const sent = fields(body);
    // A notices-only address receives e-mail but signs no one in. Any other purpose, or none, may sign someone in.
    if (Array.isArray(sent.emails) && sent.emails.some((email) => fields(email).purpose !== "notices")) {
      return "Sign-in e-mails are added in a browser: send notices-only addresses (purpose \"notices\"), or no e-mails.";
    }
    return sent.outsideCounsel === true ? "Outside counsel's access is set in a browser." : null;
  },
  patchOrg: (body) => {
    const settings = fields(fields(body).settings);
    return "access" in settings ? "The company's e-mail domains and holder window decide who may sign in and see their holdings, and are changed in a browser." : null;
  },
  patchStakeholder: (body) => {
    const sent = fields(body);
    return "portalAccess" in sent || "outsideCounsel" in sent ? "Portal access and outside counsel's access are set in a browser." : null;
  },
  terminateStakeholder: (body) => leaving(fields(body)),
  scheduleTermination: (body) => leaving(fields(body)),
  grantEquityCompensation: (body) => {
    const sent = fields(body);
    if ("isoAttestations" in sent) return "An ISO's attestations (employee at grant, 10% holder) are made in a browser.";
    // As marking it executed does, a grant recorded as executed attests both signatures.
    return "executedAgreement" in sent
      ? "An executed agreement attests its signatures: grant it awaiting signatures, and mark it executed in a browser."
      : null;
  },
};
