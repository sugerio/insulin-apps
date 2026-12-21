import { useState } from "react";
import { api } from "#shared";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow, type FieldMap } from "../../lib/flow.ts";
import { DASH } from "../../lib/format.ts";
import {
  FISCAL_YEAR_ENDS, hasOrgChanges, JURISDICTIONS, ORG_FIELD_LABELS, orgIssueField, orgProfilePatch, orgValuesOf, rebaseOrg, timezones, validateOrgProfile,
  type OrgProfileErrors, type OrgProfileValues, type OrgServerChange,
} from "../../lib/org.ts";
import { DateField, SelectField, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// Company › Profile & Settings writes: owners and admins. Every one is
// `PATCH /api/orgs/:orgId` with the version read, reviewed before it is sent. A settings section replaces its section
// whole. A stale answer (409 stale_version) reads the org again; the profile keeps only the admin's own edits on top of
// the fresh record and says what someone else changed.

const ORG_FIELDS: FieldMap = {
  issue: (path) => orgIssueField(path),
  violation: (violation) => (violation.code === "SHARE_UNIT_FROZEN" ? "shareUnit" : null),
};

/** After a lost answer: a recorded PATCH moves the version on; the same version means nothing was written. */
async function orgUnchanged(orgId: string, version: number): Promise<"not_recorded" | "unknown"> {
  return (await apiRequest(api.routes.getOrg, { params: { orgId } })).version === version ? "not_recorded" : "unknown";
}

interface OrgDialogProps {
  org: api.Org;
  onClose: () => void;
  onDone: (org: api.Org) => void;
}

/** "Edit" on the company profile: the profile fields, and the share unit while the ledger is empty. */
export function OrgProfileDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const [values, setValues] = useState<OrgProfileValues>(() => orgValuesOf(org));
  const [errors, setErrors] = useState<OrgProfileErrors>({});
  const [serverChanges, setServerChanges] = useState<readonly OrgServerChange[]>([]);
  const set = (key: keyof OrgProfileValues, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const flow = useWriteFlow({
    request: () => orgProfilePatch(values, base),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => {
      const fresh = await apiRequest(api.routes.getOrg, { params: { orgId } });
      const rebased = rebaseOrg(values, base, fresh);
      setBase(fresh);
      setValues(rebased.values);
      setServerChanges(rebased.changes);
    },
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    fields: ORG_FIELDS,
    onCommitted: (updated) => {
      toast({ message: "Company profile saved" });
      onDone(updated);
    },
  });
  const reviewed = flow.request;
  const nothingLeft = reviewed !== null && !hasOrgChanges(reviewed);
  const errorOf = (key: keyof OrgProfileValues) => errors[key] ?? fieldProblem(flow.problem, key);
  const review = () => {
    const found = validateOrgProfile(values, base);
    if (!Object.keys(found).length && !hasOrgChanges(orgProfilePatch(values, base))) found.displayName = "Nothing has changed.";
    setErrors(found);
    if (Object.keys(found).length === 0) {
      setServerChanges([]);
      void flow.review();
    }
  };
  const before = orgValuesOf(base);
  const changed = (Object.keys(ORG_FIELD_LABELS) as (keyof OrgProfileValues)[]).filter((key) => values[key].trim() !== before[key].trim());
  const shown = (key: keyof OrgProfileValues, value: string) => (key === "jurisdiction" ? JURISDICTIONS.find(([code]) => code === value)?.[1] ?? value
    : key === "fiscalYearEnd" ? FISCAL_YEAR_ENDS.find(([code]) => code === value)?.[1] ?? value : value || DASH);
  return (
    <FlowDialog
      title="Edit company profile"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Save profile"
      confirmReady={!nothingLeft}
      review={
        <>
          {serverChanges.length ? (
            <ReviewPanel label="Changed on the server" className="mb-2">
              <h3 className="font-medium">Changed by someone else while you were editing</h3>
              {serverChanges.map((change) => (
                <div className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1 py-1" key={change.field}>
                  <span className="text-muted-foreground">{ORG_FIELD_LABELS[change.field]}</span>
                  <span>{shown(change.field, change.before)}<span className="px-1.5 text-muted-foreground" aria-label="became">→</span><b>{shown(change.field, change.after)}</b>{change.conflict ? <span className="text-xs"> · you edited this too: your value replaces it if you save</span> : null}</span>
                </div>
              ))}
            </ReviewPanel>
          ) : null}
          <ReviewPanel>
            {nothingLeft ? <p>Nothing left to save: the company profile already has these values.</p> : (
              <div aria-label="Changes">
                {changed.map((key) => (
                  <div className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1 py-1" key={key}>
                    <span className="text-muted-foreground">{ORG_FIELD_LABELS[key]}</span>
                    <span>{shown(key, before[key])}<span className="px-1.5 text-muted-foreground" aria-label="becomes">→</span><b>{shown(key, values[key].trim())}</b></span>
                  </div>
                ))}
              </div>
            )}
          </ReviewPanel>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Company name" required value={values.displayName} onChange={(value) => set("displayName", value)} error={errorOf("displayName")} />
        <TextField label="Legal name" required value={values.legalName} onChange={(value) => set("legalName", value)} error={errorOf("legalName")} />
        <SelectField label="State of incorporation" value={values.jurisdiction} onChange={(value) => set("jurisdiction", value)} error={errorOf("jurisdiction")}
          options={JURISDICTIONS.some(([code]) => code === values.jurisdiction) ? JURISDICTIONS : [[values.jurisdiction, values.jurisdiction], ...JURISDICTIONS]} />
        <DateField label="Incorporation date" value={values.incorporationDate} onChange={(value) => set("incorporationDate", value)} error={errorOf("incorporationDate")} />
        <SelectField label="Timezone" value={values.timezone} onChange={(value) => set("timezone", value)} error={errorOf("timezone")} options={timezones(values.timezone).map((zone) => [zone, zone] as const)} />
        <SelectField label="Fiscal year end" value={values.fiscalYearEnd} onChange={(value) => set("fiscalYearEnd", value)} error={errorOf("fiscalYearEnd")}
          options={FISCAL_YEAR_ENDS.some(([code]) => code === values.fiscalYearEnd) ? FISCAL_YEAR_ENDS : [[values.fiscalYearEnd, values.fiscalYearEnd], ...FISCAL_YEAR_ENDS]} />
        <TextField label="EIN" value={values.ein} onChange={(value) => set("ein", value)} placeholder="12-3456789" hint="Shown masked to anyone who may not see personal data." error={errorOf("ein")} />
        <TextField label="Share unit" value={values.shareUnit} onChange={(value) => set("shareUnit", value)} disabled={base.shareUnitFrozen} error={errorOf("shareUnit")}
          hint={base.shareUnitFrozen ? "Frozen: the ledger already has transactions, so the smallest share quantity can't change." : "The smallest share quantity, e.g. 1 for whole shares. It can change only while the ledger is empty."} />
      </div>
      <h3 className="text-sm font-medium">Address</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField className="sm:col-span-2" label="Address" value={values.line1} onChange={(value) => set("line1", value)} placeholder="Street and number" error={errorOf("line1")} />
        <TextField label="Address line 2" value={values.line2} onChange={(value) => set("line2", value)} />
        <TextField label="City" value={values.city} onChange={(value) => set("city", value)} error={errorOf("city")} />
        <TextField label="State or region" value={values.region} onChange={(value) => set("region", value)} />
        <TextField label="Postal code" value={values.postalCode} onChange={(value) => set("postalCode", value)} />
        <TextField label="Country" value={values.country} onChange={(value) => set("country", value)} placeholder="US" hint="Two-letter code." error={errorOf("country")} />
      </div>
    </FlowDialog>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "Company contact for holders": shown to holders in the portal. */
export function CompanyContactDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  // The org as last read: a stale answer reads it again, and the review names the contact stored now.
  const [base, setBase] = useState(org);
  const [name, setName] = useState(org.settings.companyContact?.name ?? "");
  const [email, setEmail] = useState(org.settings.companyContact?.email ?? "");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const flow = useWriteFlow({
    request: () => ({ version: base.version, settings: { companyContact: { name: name.trim(), email: email.trim() } } }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    fields: { issue: (path) => (path.endsWith("companyContact.name") ? "name" : path.endsWith("companyContact.email") ? "email" : null) },
    onCommitted: (updated) => {
      toast({ message: "Company contact saved — holders see it in the portal" });
      onDone(updated);
    },
  });
  const review = () => {
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Enter the contact's name.";
    else if (name.trim().length > 200) found.name = "At most 200 characters.";
    if (!EMAIL.test(email.trim())) found.email = "Enter a valid e-mail address.";
    else if (email.trim().length > 254) found.email = "At most 254 characters.";
    const stored = base.settings.companyContact;
    if (!Object.keys(found).length && stored && stored.name === name.trim() && stored.email === email.trim()) found.name = "Nothing has changed.";
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const errorOf = (key: string) => errors[key] ?? fieldProblem(flow.problem, key);
  const current = base.settings.companyContact;
  return (
    <FlowDialog
      title="Company contact for holders"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Save contact"
      review={
        <ReviewPanel>
          <p>Holders see <b>{name.trim()}</b> · <b>{email.trim()}</b> in the portal{current ? ` (instead of ${current.name} · ${current.email})` : ""}.</p>
        </ReviewPanel>
      }
    >
      <TextField label="Name" required value={name} onChange={(value) => { setName(value); setErrors((previous) => ({ ...previous, name: undefined })); }} placeholder="e.g. Equity team" error={errorOf("name")} />
      <TextField label="Role e-mail" type="email" required value={email} onChange={(value) => { setEmail(value); setErrors((previous) => ({ ...previous, email: undefined })); }} placeholder="equity@company.example" hint="A shared mailbox, not a person's own address." error={errorOf("email")} />
    </FlowDialog>
  );
}

/** "Display": the decimals shares and prices are shown with (0–4 and 2–6). */
export function DisplayDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const [shareDecimals, setShareDecimals] = useState(String(org.settings.display.shareDecimals));
  const [priceDecimals, setPriceDecimals] = useState(String(org.settings.display.priceDecimals));
  const flow = useWriteFlow({
    request: () => ({ version: base.version, settings: { display: { shareDecimals: Number(shareDecimals), priceDecimals: Number(priceDecimals) } } }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: "Display saved" });
      onDone(updated);
    },
  });
  const unchanged = Number(shareDecimals) === base.settings.display.shareDecimals && Number(priceDecimals) === base.settings.display.priceDecimals;
  return (
    <FlowDialog
      title="Display"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Save display"
      confirmReady={!unchanged}
      review={
        <ReviewPanel>
          {unchanged ? <p>Nothing to save: these are the current decimals.</p> : (
            <p>Share quantities with <b>{shareDecimals}</b> decimal{shareDecimals === "1" ? "" : "s"}, prices with <b>{priceDecimals}</b>. Every page and export shows figures this way; nothing on the ledger changes.</p>
          )}
        </ReviewPanel>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Share quantity decimals" value={shareDecimals} onChange={setShareDecimals} options={["0", "1", "2", "3", "4"].map((value) => [value, value] as const)} />
        <SelectField label="Price decimals" value={priceDecimals} onChange={setPriceDecimals} options={["2", "3", "4", "5", "6"].map((value) => [value, value] as const)} />
      </div>
    </FlowDialog>
  );
}

/**
 * "Switch to report-only" on Expiry runs: due items stop expiring options and warrants without review, and record a run
 * for an app admin to confirm instead. Turning automatic expiry back on is an app admin's (by confirming a run).
 */
export function ReportOnlyExpiryDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const flow = useWriteFlow({
    request: () => ({ version: base.version, settings: { expiry: { mode: "report_only" as const } } }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: "Expiry is report-only" });
      onDone(updated);
    },
  });
  const already = base.settings.expiry.mode === "report_only";
  return (
    <FlowDialog
      title="Switch expiry to report-only"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Switch to report-only"
      confirmReady={!already}
      review={
        <ReviewPanel>
          {already ? <p>Nothing to save: expiry is already report-only.</p> : (
            <p>From now on, processing due items records what it would expire as a run for an app admin to confirm, instead of expiring it. Nothing that has already expired changes.</p>
          )}
        </ReviewPanel>
      }
    >
      <p className="text-sm">Expiry is automatic: options and warrants past their last exercise day expire without review. Report-only holds them for an app admin to confirm. Only an app admin turns automatic expiry back on.</p>
    </FlowDialog>
  );
}

/**
 * "Due items": whether the platform's tick processes the company's due items (scheduled terminations, then expiries)
 * once a company-local day, after 00:15, besides when someone who records changes opens the dashboard.
 */
export function DueWorkDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const [onTick, setOnTick] = useState(org.settings.dueWork.onTick ? "on" : "off");
  const flow = useWriteFlow({
    request: () => ({ version: base.version, settings: { dueWork: { onTick: onTick === "on" } } }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: "Due items saved" });
      onDone(updated);
    },
  });
  const unchanged = (onTick === "on") === base.settings.dueWork.onTick;
  return (
    <FlowDialog
      title="Due items"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Save due items"
      confirmReady={!unchanged}
      review={
        <ReviewPanel>
          {unchanged ? <p>Nothing to save: this is the current setting.</p> : onTick === "on" ? (
            <p>Due items are processed every day after 00:15 company time, even when nobody opens Cap Table: scheduled terminations are recorded, and expiries are proposed for review (or, once expiry is automatic, recorded).</p>
          ) : (
            <p>Due items are processed only when someone who records changes opens the dashboard, or chooses <b>Process due items</b>.</p>
          )}
        </ReviewPanel>
      }
    >
      <SelectField
        label="Process due items every day"
        value={onTick}
        onChange={setOnTick}
        options={[["on", "On: every day, on schedule"], ["off", "Off: when the dashboard opens"]] as const}
      />
    </FlowDialog>
  );
}

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The domains as typed: separated by commas, spaces or lines, lowercased, without a leading "@". */
function domainsOf(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((part) => part.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
}

/**
 * "Company e-mail domains" (an app admin's): an address in one of them signs in only as an individual's own address,
 * and, with domains set, an individual keeps one company and one personal address.
 */
export function EmailDomainsDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const [text, setText] = useState(org.settings.access.companyEmailDomains.join(", "));
  const [error, setError] = useState<string | undefined>();
  const flow = useWriteFlow({
    // The access section is sent whole, so the holder window goes as it is.
    request: () => ({ version: base.version, settings: { access: { ...base.settings.access, companyEmailDomains: domainsOf(text) } } }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: "Company e-mail domains saved" });
      onDone(updated);
    },
  });
  const domains = domainsOf(text);
  const before = base.settings.access.companyEmailDomains;
  const unchanged = domains.length === before.length && domains.every((domain) => before.includes(domain));
  const review = () => {
    const bad = domains.find((domain) => !DOMAIN.test(domain));
    if (bad) { setError(`${bad} isn't a domain. Enter domains such as example.com.`); return; }
    if (domains.length > 20) { setError("List at most 20 domains."); return; }
    void flow.review();
  };
  return (
    <FlowDialog
      title="Company e-mail domains"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel="Save domains"
      confirmReady={!unchanged}
      review={
        <ReviewPanel>
          {unchanged ? <p>Nothing to save: these are the current domains.</p> : domains.length === 0 ? (
            <p>No company domains: any address signs in, whatever its domain, and an individual may have several addresses.</p>
          ) : (
            <p>Addresses at <b>{domains.join(", ")}</b> sign in only as an individual's own address. An investor's contact or a representative at one of them gets notices only.</p>
          )}
        </ReviewPanel>
      }
    >
      <TextField label="Domains" value={text} onChange={(value) => { setText(value); setError(undefined); }} placeholder="example.com, example.org"
        hint="The domains of the company's own work addresses, separated by commas. Exact: a subdomain isn't included." error={error ?? fieldProblem(flow.problem, "settings")} />
    </FlowDialog>
  );
}

/**
 * The holder window (an app admin's): while on, a holder whose access follows the company's rules keeps it while they
 * hold a security and until April 30 of the year after their last one ended.
 */
export function HolderWindowDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const [on, setOn] = useState(org.settings.access.holderWindow ? "on" : "off");
  const flow = useWriteFlow({
    request: () => ({ version: base.version, settings: { access: { ...base.settings.access, holderWindow: on === "on" } } }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.patchOrg, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: "Holder window saved" });
      onDone(updated);
    },
  });
  const unchanged = base.settings.access.holderWindow === (on === "on");
  return (
    <FlowDialog
      title="Holder window"
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel="Save holder window"
      confirmReady={!unchanged}
      review={
        <ReviewPanel>
          {unchanged ? <p>Nothing to save: the holder window is already {on}.</p> : on === "on" ? (
            <p>A holder sees their holdings while they hold a security, and until April 30 of the year after their last one ended. Someone whose window has ended stops seeing them at once, unless an app admin keeps their access open.</p>
          ) : (
            <p>Every holder with an address that signs in sees their holdings, whether or not they still hold anything, unless an admin closed their access.</p>
          )}
        </ReviewPanel>
      }
    >
      <SelectField label="Window" value={on} onChange={setOn} options={[
        ["off", "Off: holders keep access"],
        ["on", "On: until April 30 after their last holding"],
      ]} hint="Outside counsel see their holdings only while they hold vested shares or options, whatever this says." />
    </FlowDialog>
  );
}

/** The company's holder view, on or off (an app admin's): while off, no holder sees their holdings. */
export function HolderViewDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const turningOff = !org.settings.holderView.off;
  const flow = useWriteFlow({
    request: () => ({ version: base.version, holderViewOff: turningOff }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.setKillSwitches, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: turningOff ? "Holder view turned off" : "Holder view turned on" });
      onDone(updated);
    },
  });
  const already = base.settings.holderView.off === turningOff;
  return (
    <FlowDialog
      title={turningOff ? "Turn off the holder view" : "Turn on the holder view"}
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel={turningOff ? "Turn off" : "Turn on"}
      confirmReady={!already}
      review={
        <ReviewPanel>
          {already ? <p>Nothing to change: the holder view is already {turningOff ? "off" : "on"}.</p> : turningOff ? (
            <p>From now, no holder sees their holdings: each sees No access. Admins still use the cap table and Preview as stakeholder.</p>
          ) : (
            <p>Holders see their holdings again, as the company's rules allow.</p>
          )}
        </ReviewPanel>
      }
    >
      <p className="text-sm">
        {turningOff
          ? "Turn the holder view off while the records are being checked, for example before the company announces its move."
          : "The holder view is off: no holder sees their holdings."}
      </p>
    </FlowDialog>
  );
}

/**
 * The incident freeze, on or off (an app admin's): while it is on, nobody records changes, due items wait and no mail
 * is sent. It stays open while the company is frozen, so the freeze can be lifted.
 */
export function IncidentFreezeDialog({ org, onClose, onDone }: OrgDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(org);
  const freezing = !org.settings.incident.readOnly;
  const flow = useWriteFlow({
    request: () => ({ version: base.version, incidentReadOnly: freezing }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.setKillSwitches, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getOrg, { params: { orgId } })),
    reconcile: ({ request }) => orgUnchanged(orgId, request.version),
    onCommitted: (updated) => {
      toast({ message: freezing ? "Records frozen" : "Freeze lifted" });
      onDone(updated);
    },
  });
  const already = base.settings.incident.readOnly === freezing;
  return (
    <FlowDialog
      title={freezing ? "Freeze the records" : "Lift the freeze"}
      flow={flow as never}
      onClose={onClose}
      onReview={() => void flow.review()}
      confirmLabel={freezing ? "Freeze the records" : "Lift the freeze"}
      confirmReady={!already}
      review={
        <ReviewPanel>
          {already ? <p>Nothing to change: {freezing ? "the records are already frozen" : "the freeze is already lifted"}.</p> : freezing ? (
            <p>From now on, nobody records changes in this company, through the app, AI apps or the API; due items wait and no mail is sent. Reading, verification and lifting the freeze still work.</p>
          ) : (
            <p>Changes can be recorded again, and due items and mail resume on the next tick.</p>
          )}
        </ReviewPanel>
      }
    >
      <p className="text-sm">
        {freezing
          ? "Freeze the company's records while you look into an incident, such as a change nobody expected. Only an app admin freezes or lifts it."
          : "The records are frozen for an incident. Lift the freeze once it is resolved."}
      </p>
    </FlowDialog>
  );
}
