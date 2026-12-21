import { useState } from "react";
import { Link } from "react-router";
import { ChevronDownIcon } from "lucide-react";
import { Badge as UiBadge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible.tsx";
import { api } from "#shared";
import { apiRequest, saveFile } from "../api/request.ts";
import { ActionsMenu } from "../components/Actions.tsx";
import { DataTable, byDecimal, byRatio, byText, type Column, type Filter } from "../components/DataTable.tsx";
import { Badge, Banner, ResourceView } from "../components/Feedback.tsx";
import { InvitationsResult, InviteDialog, invitable } from "../components/flows/InviteDialogs.tsx";
import { Icon } from "../components/Icon.tsx";
import { HolderLink, holderState } from "../components/Links.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead } from "../components/Page.tsx";
import { usePii } from "../components/Pii.tsx";
import { fileStem } from "../components/CapTableDownload.tsx";
import { isPositive } from "../lib/decimal.ts";
import { describeError } from "../lib/errors.ts";
import { DASH, formatDate, plural } from "../lib/format.ts";
import { ACCESS_LABELS, ACCESS_TONES, RELATIONSHIP_LABELS, relationshipChip } from "../lib/labels.ts";
import { activeEmails, duplicateEmails, isActiveStaff, statusOf } from "../lib/stakeholders.ts";
import { useResource } from "../lib/useResource.ts";

// Stakeholders: banners when relevant, then the list with e-mails (masked for editors who may not
// see personal data), relationship, whether they use Cap Table, and holdings; 10 rows. A stakeholder's e-mail is what
// connects a console account to their holdings in the holder view. "Invite to Cap Table" records invitations and lists
// the addresses to invite on the platform's People page.

const REL_OPTIONS = (Object.keys(RELATIONSHIP_LABELS) as api.Relationship[]).map((key) => [key, RELATIONSHIP_LABELS[key]] as const);
const ACCESS_OPTIONS = api.STAKEHOLDER_ACCESS_STATES.map((key) => [key, ACCESS_LABELS[key]] as const);

export function StakeholdersPage() {
  const { orgId } = useWorkspace();
  const stakeholders = useResource((signal) => apiRequest(api.routes.listStakeholders, { params: { orgId }, signal }), [orgId]);
  return (
    <Page title="Stakeholders" crumbs={[["Stakeholders"]]}>
      <ResourceView resource={stakeholders}>
        {(data) => <StakeholdersBody items={data.items} onChanged={stakeholders.reload} />}
      </ResourceView>
    </Page>
  );
}

function StakeholdersBody({ items, onChanged }: { items: readonly api.Stakeholder[]; onChanged: () => void }) {
  const workspace = useWorkspace();
  const { format, href, orgId, name, org } = workspace;
  const pii = usePii();
  const [notice, setNotice] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState<api.StakeholderInvitations | null>(null);
  // Never the admin's own record: another admin invites them.
  const candidates = items.filter((item) => invitable(item) && !workspace.isOwn(item.id));
  const duplicates = pii.canSeePii ? duplicateEmails(items) : new Set<string>();
  const withoutEmail = items.filter(isActiveStaff).filter((item) => activeEmails(item).length === 0);
  // Only rows whose totals came back: a row without totals is unknown, not empty.
  const noHoldings = items.filter((item) => item.totals !== undefined && !isPositive(item.totals.fullyDiluted));
  const primary = (item: api.Stakeholder) => activeEmails(item)[0]?.email ?? null;
  const isDuplicate = (item: api.Stakeholder) => activeEmails(item).some((email) => duplicates.has(email.email.toLowerCase()));
  const portalOpen = (item: api.Stakeholder) => item.portalState === "open";

  const download = async () => {
    setNotice(null);
    try {
      await saveFile(
        api.routes.runReport,
        { params: { orgId, reportKey: "stakeholders" }, query: { format: "csv", ...(pii.canSeePii ? { includePii: "true" } : {}) } },
        `${fileStem(name)}_Stakeholders_${workspace.today}.csv`,
      );
    } catch (cause) {
      setNotice(describeError(cause, { not_found: "This export isn't available." }));
    }
  };

  const columns: Column<api.Stakeholder>[] = [
    { key: "name", label: "Name", locked: true, sticky: true, minWidth: 230, render: (item) => <HolderLink id={item.id} name={item.displayName} state={holderState(item)} />, compare: byText((item) => item.displayName) },
    {
      key: "email", label: "E-mail",
      render: (item) => {
        const emails = activeEmails(item);
        if (!emails.length) return DASH;
        return (
          <>
            {pii.email(emails[0]!.email)}
            {emails.length > 1 ? <span className="text-xs text-muted-foreground"> +{emails.length - 1}</span> : null}
            {isDuplicate(item) ? <div><Badge tone="amber" title="Another stakeholder record has this sign-in address. Records of separate people or entities stay separate; merge only true duplicates.">Shared sign-in address</Badge></div> : null}
          </>
        );
      },
      compare: pii.canSeePii ? byText(primary) : undefined,
    },
    { key: "rel", label: "Relationship", render: (item) => <UiBadge variant="secondary">{relationshipChip(item.relationship)}</UiBadge>, compare: byText((item) => relationshipChip(item.relationship)) },
    { key: "type", label: "Type", render: (item) => (item.kind === "institution" ? "Institution" : "Individual"), compare: byText((item) => item.kind) },
    {
      key: "access", label: "Access",
      render: (item) => (
        <>
          <Badge tone={ACCESS_TONES[item.access.state]}>{ACCESS_LABELS[item.access.state]}</Badge>
          {item.access.state === "invited" && item.access.invitedAt !== null ? <div className="text-xs text-muted-foreground">{format.date(format.localDate(item.access.invitedAt))}</div> : null}
          {item.access.signInLostAt !== null ? <div className="text-xs text-muted-foreground">Sign-in left {format.date(format.localDate(item.access.signInLostAt))}</div> : null}
        </>
      ),
      compare: byText((item) => ACCESS_LABELS[item.access.state]),
    },
    { key: "fd", label: "Fully diluted shares", numeric: true, headerClassName: "whitespace-normal", render: (item) => format.shares(item.totals?.fullyDiluted ?? null), compare: byDecimal((item) => item.totals?.fullyDiluted) },
    { key: "own", label: "Ownership", numeric: true, render: (item) => (isPositive(item.totals?.fullyDiluted) ? format.percent(item.totals?.fullyDilutedPct) : DASH), compare: byRatio((item) => item.totals?.fullyDilutedPct) },
    {
      key: "preview", label: "", stickyRight: true,
      render: (item) => (
        <Button asChild variant="ghost" size="icon-sm">
          <Link to={href(`stakeholders/${item.id}/preview`)} title="Preview as stakeholder" aria-label={`Preview ${item.displayName} as stakeholder`}>
            <Icon name="eye" />
          </Link>
        </Button>
      ),
    },
    { key: "ext", label: "External ID", defaultHidden: true, render: (item) => item.issuerAssignedId ?? DASH, compare: byText((item) => item.issuerAssignedId) },
    { key: "hire", label: "Hire date", defaultHidden: true, render: (item) => formatDate(item.hireDate), compare: byText((item) => item.hireDate) },
    { key: "termd", label: "Termination date", defaultHidden: true, render: (item) => formatDate(item.termination?.date ?? item.scheduledTermination?.terminationDate), compare: byText((item) => item.termination?.date ?? item.scheduledTermination?.terminationDate) },
    { key: "country", label: "Country", defaultHidden: true, render: (item) => pii.text(item.countryOfResidence) },
    { key: "contacts", label: "Contacts", numeric: true, defaultHidden: true, render: (item) => (item.kind === "institution" ? String(activeEmails(item).filter((email) => email.kind === "contact").length) : DASH) },
  ];

  const filters: Filter<api.Stakeholder>[] = [
    { key: "rel", label: "Relationship", type: "multi", options: REL_OPTIONS, test: (item, values) => values.includes(item.relationship) },
    { key: "type", label: "Type", options: [["individual", "Individual"], ["institution", "Institution"]], test: (item, value) => item.kind === value },
    { key: "status", label: "Status", options: [["active", "Active"], ["terminating", "Terminating"], ["terminated", "Terminated"]], test: (item, value) => statusOf(item) === value },
    ...(pii.canSeePii ? [{ key: "dup", label: "Shared sign-in address", options: [["yes", "Only shared addresses"]] as const, test: (item: api.Stakeholder) => isDuplicate(item) }] : []),
    // A row without totals is unknown: it matches neither "Yes" nor "No".
    { key: "hold", label: "Has holdings", options: [["yes", "Yes"], ["no", "No"]], test: (item, value) => item.totals !== undefined && (value === "yes") === isPositive(item.totals.fullyDiluted) },
    { key: "open", label: "Portal access open", options: [["yes", "Yes"], ["no", "No"]], test: (item, value) => (value === "yes") === portalOpen(item) },
    { key: "access", label: "Access", type: "multi", options: ACCESS_OPTIONS, test: (item, values) => values.includes(item.access.state) },
    // Needs attention's "Holders who lost their sign-in".
    { key: "left", label: "Sign-in left", options: [["yes", "Only holders whose sign-in left"]], test: (item) => item.access.signInLostAt !== null },
  ];

  return (
    <Card>
      {org.settings.notifications.hold ? (
        <Banner kind="info" title="Holder mail is on hold">
          Exit summaries, exercise notices and correction notices to holders wait in {workspace.appAdminRole ? <Link to={href("system")}>System › Mail</Link> : "System › Mail"} until an app admin releases or discards them. Sign-in e-mail changes still go out.
        </Banner>
      ) : null}
      {withoutEmail.length ? (
        <Banner kind="warn" title={`${plural(withoutEmail.length, "current employee")} ${withoutEmail.length === 1 ? "has" : "have"} no e-mail address — they can't see their holdings`}>
          The holder view matches a console account to a stakeholder by e-mail. {withoutEmail.map((item, index) => <span key={item.id}>{index ? ", " : ""}<Link to={href(`stakeholders/${item.id}`)}>{item.displayName}</Link></span>)}
        </Banner>
      ) : null}
      {noHoldings.length ? (
        <Banner kind="warn" title={`${plural(noHoldings.length, "stakeholder")} ${noHoldings.length === 1 ? "has" : "have"} no holdings`}>
          <Collapsible className="group/holdings">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="link" size="sm" className="h-auto p-0">
                Show them <ChevronDownIcon aria-hidden="true" className="transition-transform group-data-[state=open]/holdings:rotate-180" />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-2 list-disc pl-5">{noHoldings.map((item) => <li key={item.id}><Link to={href(`stakeholders/${item.id}`)}>{item.displayName}</Link></li>)}</ul>
            </CollapsibleContent>
          </Collapsible>
        </Banner>
      ) : null}
      <PageHead
        title="Stakeholders"
        actions={<ActionsMenu items={[
          { label: "Add stakeholder", icon: "plus", to: href("stakeholders/new") },
          { label: "Invite to Cap Table", icon: "send", onSelect: () => setInviting(true) },
          { label: "Download", icon: "download", write: false, onSelect: () => void download() },
        ]} />}
      />
      {notice ? <p className="text-sm font-medium text-destructive" role="alert">{notice}</p> : null}
      <DataTable
        id="stakeholders"
        label="Stakeholders"
        rows={items}
        rowKey={(item) => item.id}
        columns={columns}
        defaultSort={["name", "asc"]}
        filters={filters}
        search={(item) => `${item.displayName} ${item.legalName ?? ""} ${item.issuerAssignedId ?? ""} ${pii.canSeePii ? activeEmails(item).map((email) => email.email).join(" ") : ""}`}
        searchPlaceholder="Search stakeholders…"
        empty="No stakeholders yet."
      />
      {inviting ? (
        <InviteDialog candidates={candidates} onClose={() => setInviting(false)} onDone={(result) => { setInviting(false); setInvited(result); onChanged(); }} />
      ) : null}
      {invited ? <InvitationsResult result={invited} onClose={() => setInvited(null)} /> : null}
    </Card>
  );
}
