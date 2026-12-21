import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button.tsx";
import { api } from "#shared";
import { apiRequest, newIdempotencyKey } from "../api/request.ts";
import { WriteButton } from "../components/Actions.tsx";
import { CompanyContactDialog, DisplayDialog, DueWorkDialog, EmailDomainsDialog, HolderWindowDialog, OrgProfileDialog } from "../components/flows/OrgDialogs.tsx";
import { ConfirmPaymentDialog, PAYMENT_LABELS, ProposePaymentDialog, RejectPaymentDialog, WithdrawPaymentDialog } from "../components/flows/PaymentDialogs.tsx";
import { EsignConnectionDialog } from "../components/flows/EsignConnectionDialog.tsx";
import { SigningTemplatesSection } from "../components/flows/EsignBoxes.tsx";
import { SignatoryDialog } from "../components/flows/SignatoryDialog.tsx";
import { DataTable } from "../components/DataTable.tsx";
import { DescriptionList, KeyValueGrid } from "../components/DescriptionList.tsx";
import { Badge, Banner, Pending, ResourceView } from "../components/Feedback.tsx";
import { useMe } from "../auth/AuthProvider.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead } from "../components/Page.tsx";
import { useToast } from "../components/Toast.tsx";
import { describeError } from "../lib/errors.ts";
import { DASH, formatDate } from "../lib/format.ts";
import { SIGNATORY_TYPES, signatoryTypeLabel, type Tone } from "../lib/labels.ts";
import { addressLine } from "../lib/stakeholders.ts";
import { useResource, type Resource } from "../lib/useResource.ts";

// Company › Profile & Settings: one page with an anchored section menu. Owners, admins and editors edit; read-only roles view. Who may
// use the app, and in which role, is managed in the Insulin console, not here. The writes: the profile, the holder
// contact, display and when due items are processed; an app admin also proposes and confirms the payment instructions, connects e-signature,
// and those who record changes keep the signing templates.

type Dialog = { kind: "profile" } | { kind: "contact" } | { kind: "display" } | { kind: "dueWork" } | { kind: "emailDomains" } | { kind: "holderWindow" };

const SECTIONS = [
  ["profile", "Company profile"],
  ["signatories", "Signatories"],
  ["contact", "Holder contact"],
  ["payment", "Payment instructions"],
  ["esign", "E-signature"],
  ["signing-templates", "Signing templates"],
  ["display", "Display"],
  ["due-items", "Due items"],
  ["email-domains", "Company e-mail domains"],
  ["holder-window", "Holder window"],
] as const;

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const STATES: Record<string, string> = { "US-DE": "Delaware", "US-CA": "California", "US-NY": "New York", "US-NV": "Nevada", "US-WY": "Wyoming" };

/** "December 31" from the org's `MM-DD` fiscal year end. */
function fiscalYearEnd(value: string): string {
  const [month, day] = value.split("-").map(Number);
  return month && day ? `${MONTH_NAMES[month - 1]} ${day}` : value;
}

export function CompanyPage() {
  const workspace = useWorkspace();
  const { orgId, readOnly, href, reloadOrg, appAdminRole } = workspace;
  const location = useLocation();
  const org = useResource((signal) => apiRequest(api.routes.getOrg, { params: { orgId }, signal }), [orgId]);
  const instructions = useResource((signal) => apiRequest(api.routes.getPaymentInstructions, { params: { orgId }, signal }), [orgId]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);
  // A settings write changes what every page shows (the name, decimals): read the company again everywhere.
  const orgSaved = () => {
    org.reload();
    reloadOrg();
  };
  // Opened from a "company#display" link: show that section once the page has rendered.
  useEffect(() => {
    if (!org.data || !location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [org.data, location.hash]);
  return (
    <Page title="Profile & Settings" crumbs={[["Company", href("company")], ["Profile & Settings"]]}>
      <PageHead title="Profile & Settings" sub={readOnly ? "View only — owners, admins and editors edit." : "Owners, admins and editors edit; read-only roles view."} />
      <ResourceView resource={org}>
        {(data) => (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_12.5rem]">
            <div className="flex min-w-0 flex-col gap-4">
              <ProfileSection org={data} onEdit={() => setDialog({ kind: "profile" })} />
              <SignatoriesSection />
              <Card id="contact" title="Company contact for holders" right={<WriteButton label="Edit" size="sm" ariaLabel="Edit the company contact" onClick={() => setDialog({ kind: "contact" })} />}>
                <DescriptionList
                  rows={[
                    ["Name", data.settings.companyContact?.name ?? DASH],
                    ["E-mail (shown to holders in the portal)", data.settings.companyContact?.email ?? DASH],
                  ]}
                />
              </Card>
              <PaymentSection instructions={instructions} />
              {appAdminRole ? <EsignSection /> : null}
              <SigningTemplatesSection />
              <Card id="display" title="Display" right={<WriteButton label="Edit" size="sm" ariaLabel="Edit the display decimals" onClick={() => setDialog({ kind: "display" })} />}>
                <DescriptionList
                  rows={[
                    ["Decimals for share quantities", String(data.settings.display.shareDecimals)],
                    ["Decimals for prices", String(data.settings.display.priceDecimals)],
                  ]}
                />
              </Card>
              <Card id="due-items" title="Due items" right={<WriteButton label="Edit" size="sm" ariaLabel="Edit when due items are processed" onClick={() => setDialog({ kind: "dueWork" })} />}>
                <DescriptionList
                  rows={[
                    ["Processed every day, on schedule", data.settings.dueWork.onTick ? "On: after 00:15 company time" : "Off: when someone who records changes opens the dashboard"],
                  ]}
                />
              </Card>
              <Card id="email-domains" title="Company e-mail domains" right={<WriteButton label="Edit" size="sm" adminOnly ariaLabel="Edit the company e-mail domains" onClick={() => setDialog({ kind: "emailDomains" })} />}>
                <DescriptionList
                  rows={[
                    ["Domains", data.settings.access.companyEmailDomains.join(", ") || "None"],
                  ]}
                />
                <p className="text-xs text-muted-foreground">
                  An address in one of these domains signs in only as an individual's own address, never as an institution's contact or a representative. With domains set, an individual has one company and one personal address. An app admin changes them.
                </p>
              </Card>
              <Card id="holder-window" title="Holder window" right={<WriteButton label="Edit" size="sm" adminOnly ariaLabel="Edit the holder window" onClick={() => setDialog({ kind: "holderWindow" })} />}>
                <DescriptionList rows={[["Holder window", data.settings.access.holderWindow ? "On: until April 30 after their last holding" : "Off: holders keep access"]]} />
                <p className="text-xs text-muted-foreground">
                  With the window on, a holder sees their holdings while they hold a security and until April 30 of the year after their last one ended, unless an app admin keeps their access open. Outside counsel see theirs only while they hold vested equity. An app admin changes it.
                </p>
              </Card>
            </div>
            <nav className="sticky top-6 hidden flex-col gap-0.5 text-sm lg:flex" aria-label="Settings sections">
              {SECTIONS.filter(([id]) => id !== "esign" || appAdminRole).map(([id, label]) => <a key={id} className="rounded-md px-2.5 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" href={`#${id}`} onClick={(event) => { event.preventDefault(); document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" }); }}>{label}</a>)}
            </nav>
            {dialog?.kind === "profile" ? <OrgProfileDialog org={data} onClose={close} onDone={() => { close(); orgSaved(); }} /> : null}
            {dialog?.kind === "contact" ? <CompanyContactDialog org={data} onClose={close} onDone={() => { close(); orgSaved(); }} /> : null}
            {dialog?.kind === "display" ? <DisplayDialog org={data} onClose={close} onDone={() => { close(); orgSaved(); }} /> : null}
            {dialog?.kind === "dueWork" ? <DueWorkDialog org={data} onClose={close} onDone={() => { close(); orgSaved(); }} /> : null}
            {dialog?.kind === "emailDomains" ? <EmailDomainsDialog org={data} onClose={close} onDone={() => { close(); orgSaved(); }} /> : null}
            {dialog?.kind === "holderWindow" ? <HolderWindowDialog org={data} onClose={close} onDone={() => { close(); orgSaved(); }} /> : null}
          </div>
        )}
      </ResourceView>
    </Page>
  );
}

function ProfileSection({ org, onEdit }: { org: api.Org; onEdit: () => void }) {
  return (
    <Card id="profile" title="Company Profile" right={<WriteButton label="Edit" size="sm" ariaLabel="Edit the company profile" onClick={onEdit} />}>
      <KeyValueGrid
        rows={[
          ["Company name", org.displayName],
          ["Legal name", org.legalName],
          ["State of incorporation", STATES[org.jurisdiction] ?? org.jurisdiction],
          ["Incorporation date", formatDate(org.incorporationDate)],
          ["Entity type", org.entityType === "C_CORPORATION" ? "C-corporation" : org.entityType],
          ["Address", addressLine(org.address) ?? DASH],
          ["Timezone", org.timezone],
          ["EIN", org.ein ?? DASH],
          ["Fiscal year end", fiscalYearEnd(org.fiscalYearEnd)],
          ["Share unit", `${org.shareUnit}${org.shareUnitFrozen ? " (frozen: the ledger has transactions)" : ""}`],
        ]}
      />
    </Card>
  );
}

interface SignatoryRow {
  key: string;
  type: string;
  order: number;
  signatory: api.OrgSignatory;
}

/** One row per signatory type and person, in a fixed type order. */
function signatoryRows(items: readonly api.OrgSignatory[]): SignatoryRow[] {
  const orderOf = (capability: string) => {
    const index = SIGNATORY_TYPES.findIndex(([key]) => key === capability.toLowerCase());
    return index === -1 ? SIGNATORY_TYPES.length : index;
  };
  return items
    .flatMap((signatory) => (signatory.capabilities.length ? signatory.capabilities : [""]).map((capability) => ({
      key: `${signatory.id}-${capability}`,
      type: capability ? signatoryTypeLabel(capability) : DASH,
      order: capability ? orderOf(capability) : SIGNATORY_TYPES.length + 1,
      signatory,
    })))
    .sort((a, b) => a.order - b.order || a.type.localeCompare(b.type) || a.signatory.name.localeCompare(b.signatory.name));
}

function SignatoriesSection() {
  const { orgId } = useWorkspace();
  const signatories = useResource((signal) => apiRequest(api.routes.listSignatories, { params: { orgId }, signal }), [orgId]);
  // An app admin adds signatories, and gives one the address e-signing sends the company's signing link to.
  const [editing, setEditing] = useState<{ signatory: api.OrgSignatory | null } | null>(null);
  return (
    <Card id="signatories" title="Signatories" right={<WriteButton label="Add signatory" icon="plus" size="sm" adminOnly onClick={() => setEditing({ signatory: null })} />}>
      <Pending resource={signatories} what="the signatories">
        {(data) => (
          <DataTable
            id="signatories"
            label="Signatories"
            rows={signatoryRows(data.items)}
            rowKey={(row) => row.key}
            toolbar={false}
            paginate={false}
            empty="No signatories yet."
            columns={[
              { key: "type", label: "Type", render: (row) => row.type },
              { key: "person", label: "Person", render: (row) => <>{row.signatory.name}{row.signatory.active ? null : <> <Badge tone="grey">Inactive</Badge></>}</> },
              { key: "title", label: "Title", render: (row) => row.signatory.title ?? DASH },
              { key: "email", label: "E-mail", render: (row) => row.signatory.email ?? DASH },
              {
                key: "actions", label: "",
                render: (row) => <WriteButton label="Edit" size="xs" adminOnly ariaLabel={`Edit ${row.signatory.name}`} onClick={() => setEditing({ signatory: row.signatory })} />,
              },
            ]}
          />
        )}
      </Pending>
      <p className="text-xs text-muted-foreground">An active signatory with an e-mail address signs agreements for the company through e-signing.</p>
      {editing ? <SignatoryDialog signatory={editing.signatory} onClose={() => setEditing(null)} onDone={() => { setEditing(null); signatories.reload(); }} /> : null}
    </Card>
  );
}

type PaymentDialog = { kind: "propose" } | { kind: "confirm" } | { kind: "reject" } | { kind: "withdraw" };

function PaymentSection({ instructions }: { instructions: Resource<api.PaymentInstructionsResponse> }) {
  const { format, appAdmin } = useWorkspace();
  const me = useMe();
  const [dialog, setDialog] = useState<PaymentDialog | null>(null);
  const data = instructions.data;
  const close = () => setDialog(null);
  const done = () => { setDialog(null); instructions.reload(); };
  // The proposer is the exact user (`proposedById`); `proposedBy` is a label, and two app admins may share one. Any app
  // admin confirms, the proposer included; only the proposer withdraws, and only another app admin rejects.
  const mine = (proposal: api.PaymentInstruction) => proposal.proposedById === me.user.id;
  return (
    <Card id="payment" title="Payment instructions" right={data && !data.proposed ? <WriteButton label="Propose a change" size="sm" adminOnly ariaLabel="Propose a change to the payment instructions" onClick={() => setDialog({ kind: "propose" })} /> : null}>
      <p className="text-xs text-muted-foreground">
        Shown to holders <b>only inside the portal</b> (How to exercise), never by e-mail. A change takes two steps: an app admin proposes it, then an app admin — the same one or another — checks it against the bank's letter and confirms it. Every app admin is then told.
      </p>
      <ResourceView resource={instructions}>
        {({ active, proposed, history }) => (
          <>
            {proposed ? (
              <Banner
                kind="warn"
                title="A change is waiting for confirmation"
                action={appAdmin ? (
                  <>
                    <WriteButton label="Review and confirm" kind="primary" size="sm" adminOnly onClick={() => setDialog({ kind: "confirm" })} />
                    {mine(proposed)
                      ? <WriteButton label="Withdraw" size="sm" adminOnly ariaLabel="Withdraw your proposed change" onClick={() => setDialog({ kind: "withdraw" })} />
                      : <WriteButton label="Reject" size="sm" adminOnly ariaLabel="Reject the proposed change" onClick={() => setDialog({ kind: "reject" })} />}
                  </>
                ) : null}
              >
                Proposed by {proposed.proposedBy ?? "an app admin"} {format.dateTime(proposed.proposedAt)}.
              </Banner>
            ) : null}
            {active ? (
              <DescriptionList
                rows={[
                  ...(Object.keys(PAYMENT_LABELS) as (keyof api.PaymentInstructionDetails)[]).map((key) => [
                    PAYMENT_LABELS[key],
                    key === "referenceFormat" ? <span className="font-mono text-xs">{active.details.referenceFormat}</span> : active.details[key] ?? DASH,
                  ] as [string, ReactNode]),
                  ["Last confirmed", active.decidedAt === null ? DASH : `${format.dateTime(active.decidedAt)}${active.decidedBy ? ` by ${active.decidedBy}` : ""}`],
                ]}
              />
            ) : (
              <p className="text-xs text-muted-foreground">No payment instructions are active yet.</p>
            )}
            {!appAdmin ? <p className="text-xs text-muted-foreground">Account numbers and IBANs are masked except for app admins.</p> : null}
            {history.length > 0 ? (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">Earlier versions ({history.length})</summary>
                <DataTable
                  id="payment-instruction-history"
                  label="Earlier payment instructions"
                  rows={history}
                  rowKey={(row) => row.id}
                  toolbar={false}
                  paginate={false}
                  columns={[
                    { key: "status", label: "Status", render: (row) => api.PAYMENT_INSTRUCTION_STATUS_LABELS[row.status] },
                    { key: "proposed", label: "Proposed", render: (row) => `${format.dateTime(row.proposedAt)}${row.proposedBy ? ` by ${row.proposedBy}` : ""}` },
                    { key: "decided", label: "Decided", render: (row) => (row.decidedAt === null ? DASH : `${format.dateTime(row.decidedAt)}${row.decidedBy ? ` by ${row.decidedBy}` : ""}`) },
                    { key: "bank", label: "Bank", render: (row) => row.details.bankName },
                    { key: "reason", label: "Reason", render: (row) => row.decisionNote ?? DASH },
                  ]}
                />
              </details>
            ) : null}
          </>
        )}
      </ResourceView>
      {dialog?.kind === "propose" && data ? <ProposePaymentDialog active={data.active} onClose={close} onDone={done} /> : null}
      {dialog?.kind === "confirm" && data?.proposed ? <ConfirmPaymentDialog proposed={data.proposed} active={data.active} onClose={close} onDone={done} /> : null}
      {dialog?.kind === "reject" && data?.proposed ? <RejectPaymentDialog proposed={data.proposed} onClose={close} onDone={done} /> : null}
      {dialog?.kind === "withdraw" && data?.proposed ? <WithdrawPaymentDialog proposed={data.proposed} onClose={close} onDone={done} /> : null}
    </Card>
  );
}

const ESIGN_STATUS: Record<api.EsignConnectionStatus, { label: string; tone: Tone }> = {
  not_set_up: { label: "Not set up", tone: "grey" },
  secret_unreadable: { label: "Secret can't be opened", tone: "red" },
  disabled: { label: "Off", tone: "grey" },
  stopped: { label: "Stopped", tone: "red" },
  error: { label: "Test failed", tone: "amber" },
  connected: { label: "Connected", tone: "green" },
};

const TEST_ERRORS: Record<api.EsignTestError, string> = {
  client_refused: "the platform refused the client",
  other_organization: "the client belongs to another organization",
  missing_permission: "the client's role can't send envelopes",
  rate_limited: "Esign asked Cap Table to slow down; try again in a minute",
  unavailable: "Esign couldn't be reached",
  unexpected_response: "Esign answered something unexpected",
};

/** Company › E-signature, for app admins: the Esign client agreements go for signature with, and its last test. */
function EsignSection() {
  const { orgId, format } = useWorkspace();
  const toast = useToast();
  const connection = useResource((signal) => apiRequest(api.routes.getEsignConnection, { params: { orgId }, signal }), [orgId]);
  const [editing, setEditing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const data = connection.data;
  const runTest = async () => {
    setTesting(true);
    setProblem(null);
    try {
      const result = await apiRequest(api.routes.testEsignConnection, { params: { orgId }, idempotencyKey: newIdempotencyKey() });
      toast({ message: result.lastTest?.ok ? "Esign answered: the connection works" : "The connection test failed" });
      connection.reload();
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setTesting(false);
    }
  };
  // Offered while the company is frozen too, as the server allows, so a leaked secret is replaced without lifting the
  // freeze. Only app admins see the section.
  const actions = data ? (
    <div className="flex gap-1">
      {data.version > 0 ? (
        <Button type="button" variant="ghost" size="sm" aria-label="Test the e-signature connection" disabled={testing}
          title={testing ? "Testing the connection" : undefined} onClick={() => void runTest()}>
          {testing ? "Testing…" : "Test"}
        </Button>
      ) : null}
      <Button type="button" variant="ghost" size="sm" aria-label={data.version > 0 ? "Edit the e-signature connection" : "Connect e-signature"}
        onClick={() => setEditing(true)}>
        {data.version > 0 ? "Edit" : "Connect"}
      </Button>
    </div>
  ) : null;
  return (
    <Card id="esign" title="E-signature" right={actions}>
      <Pending resource={connection} what="the e-signature connection">
        {(value) => {
          const status = ESIGN_STATUS[value.status];
          const test = value.lastTest;
          return (
            <>
              {value.status === "stopped" && value.stopped ? (
                <Banner kind="danger" title="E-signature stopped">
                  The platform refused the client {format.dateTime(value.stopped.at)}: it may have been deleted, or its secret rotated. Nothing is sent for signature until an app admin enters the client again, or a test passes.
                </Banner>
              ) : null}
              {value.status === "secret_unreadable" ? (
                <Banner kind="danger" title="The client secret can't be opened">
                  The key it was sealed with is missing or changed. Enter the secret again; nothing is sent for signature until then.
                </Banner>
              ) : null}
              <DescriptionList
                rows={[
                  ["Status", <Badge tone={status.tone}>{status.label}</Badge>],
                  ["Esign", value.origin ?? "Not available on this server"],
                  ["Client ID", value.clientId ? <span className="font-mono text-xs">{value.clientId}</span> : DASH],
                  ["Client secret", value.secret ? `Set ${format.dateTime(value.secret.setAt)} by ${value.secret.setBy}` : "Not set"],
                  ["Last test", test === null ? "Not tested yet" : `${test.ok ? "Passed" : `Failed: ${test.error ? TEST_ERRORS[test.error] : "no answer"}`} · ${format.dateTime(test.testedAt)} by ${test.testedBy}${test.current ? "" : " (before the last change)"}`],
                  ...(test?.ok && test.signingEnabled === false ? [["Signing", "Esign isn't set up to sign yet: ask the organization's admin"] as [string, ReactNode]] : []),
                  ...(value.updatedAt ? [["Last changed", `${format.dateTime(value.updatedAt)}${value.updatedBy ? ` by ${value.updatedBy}` : ""}`] as [string, ReactNode]] : []),
                ]}
              />
            </>
          );
        }}
      </Pending>
      {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
      <p className="text-xs text-muted-foreground">
        Agreements go for signature through Esign with an OAuth client of this company's organization (Esign › Settings › API access), whose role can send and manage envelopes. The secret is kept sealed and never shown again. Only app admins see this, and each change is e-mailed to them.
      </p>
      {editing && data ? <EsignConnectionDialog connection={data} onClose={() => setEditing(false)} onDone={() => { setEditing(false); connection.reload(); }} /> : null}
    </Card>
  );
}
