import { useEffect, useState, type ReactNode } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table.tsx";
import { apiRequest } from "../api/request.ts";
import { ArchiveCard } from "../components/Archive.tsx";
import { DescriptionList } from "../components/DescriptionList.tsx";
import { Badge, EmptyState, ResourceView } from "../components/Feedback.tsx";
import { DiscardMailDialog, HolderMailHoldDialog, ReleaseMailDialog, ResendMailDialog } from "../components/flows/MailDialogs.tsx";
import { HolderViewDialog, IncidentFreezeDialog } from "../components/flows/OrgDialogs.tsx";
import { allowedAccess, ApprovedStaffDialog } from "../components/flows/StaffDialogs.tsx";
import { useWorkspace } from "../components/OrgWorkspace.tsx";
import { Card, Page, PageHead } from "../components/Page.tsx";
import { useToast } from "../components/Toast.tsx";
import { DASH, formatDate, plural } from "../lib/format.ts";
import { describeError } from "../lib/errors.ts";
import { useResource } from "../lib/useResource.ts";

// Company › System, for an app admin: the incident freeze, the company archive, mail (the outbox, the holder-mail hold, held and failed
// messages), the approved staff list and the people seen with staff access, the ledger checks (the last checkpoint and
// verification, and "Verify now") and the platform's scheduled jobs (`GET …/system`). It stays open while the company is
// frozen, so the freeze can be lifted, and the list edited, here.

/** How many held or failed messages the page lists at once; the rest follow once these are dealt with. */
const MAIL_PAGE = 100;

const JOB_LABELS: Record<api.SystemJob, string> = {
  outbox: "Mail",
  esign: "E-signature",
  "due-work": "Due items",
  "member-events": "Member changes",
  "daily-checks": "Daily ledger checks",
  housekeeping: "Housekeeping",
  "usage-report": "Usage report",
};

const STATUS_BADGES: Record<api.JobStatus, [string, "green" | "red" | "amber"]> = {
  ok: ["Finished", "green"],
  error: ["Failed", "red"],
  cut_off: ["Out of time, resumes next tick", "amber"],
};

const CHECK_LABELS: Record<api.LedgerVerification["checks"][number]["name"], string> = {
  payload_hashes: "Transaction hashes",
  chain: "Chain",
  seals: "Seals",
  replay: "Replay",
  dependencies: "Dependencies",
  checkpoints: "Checkpoints",
  documents: "Stored documents",
};

/**
 * Which of a card's dialogs is open, and what it starts from: `read`, what the card last read. A dialog that refuses a
 * stale write reads it again only for itself, so the card reads it again whenever one closes (`closed`, then the
 * card's reload). A dialog asked for after that, or while the card is being read again, opens only from a newer answer;
 * once open, it stays open whatever is read meanwhile.
 */
function useDialogOnFreshRead<T>(read: unknown, reading: boolean): [T | null, (dialog: T) => void, () => void] {
  const [asked, setAsked] = useState<{ dialog: T; open: boolean } | null>(null);
  // What the card showed when a dialog last closed: perhaps older than the server's answer, so nothing opens from it.
  const [left, setLeft] = useState<{ read: unknown } | null>(null);
  const fresh = !reading && (left === null || left.read !== read);
  useEffect(() => {
    if (asked && !asked.open && fresh) setAsked({ dialog: asked.dialog, open: true });
  }, [asked, fresh]);
  const ask = (dialog: T) => setAsked({ dialog, open: false });
  const closed = () => {
    setAsked(null);
    setLeft({ read });
  };
  return [asked?.open ? asked.dialog : null, ask, closed];
}

function StatusBadge({ status }: { status: api.JobStatus | null }) {
  if (!status) return <>{DASH}</>;
  const [label, tone] = STATUS_BADGES[status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function SystemPage() {
  const { href, appAdminRole } = useWorkspace();
  return (
    <Page title="System" crumbs={[["Company", href("company")], ["System"]]}>
      <PageHead title="System" sub="The freeze, the company archive, the holder view, mail, approved staff, the ledger checks, the sealed values and the scheduled work. For app admins." />
      {appAdminRole ? <SystemBody /> : <EmptyState>Only an app admin (an owner or admin of the organization, or someone given Cap Table's Admin role) sees this page.</EmptyState>}
    </Page>
  );
}

function SystemBody() {
  const { orgId, org, format, reloadOrg, reloadingOrg } = useWorkspace();
  const toast = useToast();
  const status = useResource((signal) => apiRequest(api.routes.getSystemStatus, { params: { orgId }, signal }), [orgId]);
  // The freeze, the holder view and the holder-mail hold: each switch's dialog starts from the company. It waits for the
  // page's status too, which the hold's button reads, so the dialog never opens the other way from the button.
  const [switching, setSwitching, switchClosed] = useDialogOnFreshRead<"freeze" | "holderView" | "hold">(org, reloadingOrg || status.loading);
  const [verifying, setVerifying] = useState(false);
  const incident = org.settings.incident.readOnly;
  const closeSwitch = () => {
    switchClosed();
    reloadOrg();
    status.reload();
  };
  const verify = async () => {
    setVerifying(true);
    try {
      const report = await apiRequest(api.routes.verifyLedger, { params: { orgId }, idempotencyKey: crypto.randomUUID() });
      toast({ message: report.ok ? "The ledger checks passed" : "The ledger check found a problem" });
      status.reload();
    } catch (error) {
      toast({ message: `Couldn't verify the ledger. ${describeError(error)}` });
    } finally {
      setVerifying(false);
    }
  };
  return (
    <ResourceView resource={status}>
      {(data) => (
        <div className="flex min-w-0 flex-col gap-4">
          <Card
            id="freeze"
            title="Incident freeze"
            right={<Button type="button" size="sm" variant={incident ? "default" : "outline"} onClick={() => setSwitching("freeze")}>{incident ? "Lift the freeze" : "Freeze the records"}</Button>}
          >
            <p className="text-sm">
              {incident
                ? `${api.FREEZE_TEXT.incident}.`
                : "Not frozen for an incident. Freezing stops every change to the company's records, due items and mail until an app admin lifts it."}
            </p>
            {data.frozen && data.frozen !== "incident" ? <p className="mt-2 text-sm">{api.FREEZE_TEXT[data.frozen]}.</p> : null}
          </Card>
          <ArchiveCard />
          <Card
            id="holder-view"
            title="Holder view"
            right={<Button type="button" size="sm" variant={org.settings.holderView.off ? "default" : "outline"} aria-label={org.settings.holderView.off ? "Turn on the holder view" : "Turn off the holder view"} onClick={() => setSwitching("holderView")}>{org.settings.holderView.off ? "Turn on" : "Turn off"}</Button>}
          >
            <p className="text-sm">
              {org.settings.holderView.off
                ? "Off: no holder sees their holdings. Admins still preview them."
                : "On: holders see their holdings as the company's rules allow. Turning it off shows every holder No access until it's turned on."}
            </p>
          </Card>
          <MailCard outbox={data.outbox} digest={data.deliveryDigest} onHold={() => setSwitching("hold")} onChanged={status.reload} />
          <StaffCard />
          <Card
            id="checks"
            title="Ledger checks"
            right={<Button type="button" size="sm" variant="outline" disabled={verifying} onClick={() => void verify()}>{verifying ? "Verifying…" : "Verify now"}</Button>}
          >
            <DescriptionList
              rows={[
                ["Last verification", data.lastVerification
                  ? <>{data.lastVerification.ok ? <Badge tone="green">Passed</Badge> : <Badge tone="red">Found a problem</Badge>} {format.dateTime(data.lastVerification.checkedAt)} · {data.lastVerification.kind === "daily" ? "daily" : "on demand"} · up to seq {data.lastVerification.ledgerSeq}</>
                  : "Not verified yet"],
                ["Last checkpoint", data.lastCheckpoint ? `${formatDate(data.lastCheckpoint.localDate)} · seq ${data.lastCheckpoint.ledgerSeq}` : "None yet"],
                ["Daily checks", data.dailyChecks.lastLocalDate ? `Last completed for ${formatDate(data.dailyChecks.lastLocalDate)}` : "Not run yet"],
              ]}
            />
            {data.lastVerification && !data.lastVerification.ok ? (
              <div className="mt-3 text-sm" role="status">
                <p><b>Failed:</b> {data.lastVerification.failedChecks.map((name) => CHECK_LABELS[name as keyof typeof CHECK_LABELS] ?? name).join(", ")}</p>
                <ul className="mt-1 list-disc pl-5">
                  {data.lastVerification.problems.map((problem) => <li key={problem}>{problem}</li>)}
                </ul>
              </div>
            ) : null}
          </Card>
          <SealedValuesCard values={data.sealedValues} />
          <Card id="jobs" title="Scheduled work">
            <DescriptionList
              rows={[
                ["Due items on schedule", data.dueWorkOnTick
                  ? `On${data.dueWork.lastLocalDate ? ` · last processed for ${formatDate(data.dueWork.lastLocalDate)}` : ""}`
                  : "Off (Profile & Settings › Due items)"],
                ...(data.dueWork.lastError ? [["Last due-items problem", data.dueWork.lastError] as const] : []),
                ...(data.dailyChecks.lastError ? [["Last daily-check problem", data.dailyChecks.lastError] as const] : []),
              ]}
            />
            <Table aria-label="Scheduled jobs" className="mt-3">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Job</TableHead>
                  <TableHead scope="col">Last run</TableHead>
                  <TableHead scope="col">Outcome</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.jobs.map((job) => (
                  <TableRow key={job.job}>
                    <TableCell>{JOB_LABELS[job.job]}</TableCell>
                    <TableCell>{job.lastStartedAt ? format.dateTime(job.lastStartedAt) : "Not run yet"}</TableCell>
                    <TableCell><StatusBadge status={job.lastStatus} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {switching === "hold" ? <HolderMailHoldDialog org={org} onClose={closeSwitch} onDone={closeSwitch} /> : null}
          {switching === "holderView" ? <HolderViewDialog org={org} onClose={closeSwitch} onDone={closeSwitch} /> : null}
          {switching === "freeze" ? <IncidentFreezeDialog org={org} onClose={closeSwitch} onDone={closeSwitch} /> : null}
        </div>
      )}
    </ResourceView>
  );
}

const RING_TEXT: Record<api.SealedValues["ring"], ReactNode> = {
  ok: null,
  missing: <Badge tone="red">Not set</Badge>,
  invalid: <Badge tone="red">Malformed</Badge>,
};

/**
 * The values Cap Table keeps sealed under its credential key (CAPTABLE_SEAL_KEY), in every company: how many each key
 * version holds, so an operator removes an old version only once housekeeping has re-sealed everything it held.
 */
function SealedValuesCard({ values }: { values: api.SealedValues }) {
  return (
    <Card id="sealed" title="Sealed values">
      <DescriptionList
        rows={[
          ["Credential key", values.ring === "ok" ? `Current version v${values.currentVersion}` : RING_TEXT[values.ring]],
          ["By key version", values.byVersion.length > 0 ? values.byVersion.map((entry) => `v${entry.version}: ${entry.count}`).join(" · ") : "None"],
          ...(values.unreadable > 0 ? [["Can't be opened", <Badge tone="red">{values.unreadable}</Badge>] as [string, ReactNode]] : []),
        ]}
      />
      <p className="mt-3 text-xs text-muted-foreground">
        The Esign client's secret and its token, in every company on this Cap Table. When the operator adds a newer key version, housekeeping re-seals the older values to it a few at a time; remove an old version only once it holds none. A value that can't be opened is never read as empty: an app admin enters it again.
      </p>
    </Card>
  );
}

type MailAction = { kind: "release" | "discard"; items: api.NotificationView[] } | { kind: "resend"; item: api.NotificationView };

/** The outbox counts, the holder-mail hold, and the held and failed messages with what an admin can do with them. */
function MailCard({ outbox, digest, onHold, onChanged }: { outbox: api.OutboxCounts; digest: api.SystemStatus["deliveryDigest"]; onHold: () => void; onChanged: () => void }) {
  const { orgId, format } = useWorkspace();
  const held = useResource((signal) => apiRequest(api.routes.listNotifications, { params: { orgId }, query: { status: "held", limit: MAIL_PAGE }, signal }), [orgId]);
  const failed = useResource((signal) => apiRequest(api.routes.listNotifications, { params: { orgId }, query: { status: "failed", limit: MAIL_PAGE }, signal }), [orgId]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [action, setAction] = useState<MailAction | null>(null);
  const heldItems = held.data?.items ?? [];
  const chosen = heldItems.filter((item) => selected.has(item.id));
  const toggle = (id: string, on: boolean) => setSelected((current) => {
    const next = new Set(current);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });
  const done = () => {
    setAction(null);
    setSelected(new Set());
    held.reload();
    failed.reload();
    onChanged();
  };
  return (
    <Card
      id="mail"
      title="Mail"
      right={<Button type="button" size="sm" variant={outbox.hold ? "default" : "outline"} onClick={onHold}>{outbox.hold ? "Turn off the hold" : "Hold holder mail"}</Button>}
    >
      <DescriptionList
        rows={[
          ["Holder-mail hold", outbox.hold
            ? <><Badge tone="amber">On</Badge> Exit summaries, exercise notices and correction notices wait here for you to release or discard them.</>
            : "Off: mail to holders goes out as it is written"],
          ["Mail relay", outbox.relay ? "Connected" : <><Badge tone="amber">Not set up</Badge> Messages wait until the platform's mail relay is configured.</>],
          ["Outbox", `${plural(outbox.queued, "message")} to send · ${outbox.held} held · ${outbox.failed} failed · ${outbox.sentLastDay} sent in the last 24 hours`],
          ["Failure digest", digest.lastLocalDate ? `Last sent for ${formatDate(digest.lastLocalDate)}` : "Not sent yet"],
          ...(digest.lastError ? [["Last digest problem", digest.lastError] as const] : []),
        ]}
      />
      <section aria-labelledby="mail-held" className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="mail-held" className="text-sm font-medium">Held</h3>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" disabled={chosen.length === 0 || outbox.hold} title={outbox.hold ? "Turn off the hold to release mail" : undefined} onClick={() => setAction({ kind: "release", items: chosen })}>Release{chosen.length ? ` ${chosen.length}` : ""}</Button>
            <Button type="button" size="sm" variant="outline" disabled={chosen.length === 0} onClick={() => setAction({ kind: "discard", items: chosen })}>Discard{chosen.length ? ` ${chosen.length}` : ""}</Button>
          </div>
        </div>
        <ResourceView resource={held}>
          {(page) => page.items.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Nothing held.</p> : (
            <>
              <Table aria-label="Held mail" className="mt-2">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col" className="w-8">
                      <Checkbox
                        aria-label="Select all held mail"
                        checked={chosen.length === page.items.length ? true : chosen.length ? "indeterminate" : false}
                        onCheckedChange={(checked) => setSelected(checked === true ? new Set(page.items.map((item) => item.id)) : new Set())}
                      />
                    </TableHead>
                    <TableHead scope="col">Message</TableHead>
                    <TableHead scope="col">To</TableHead>
                    <TableHead scope="col">Written</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell><Checkbox aria-label={`Select ${item.label} to ${item.toEmail}`} checked={selected.has(item.id)} onCheckedChange={(checked) => toggle(item.id, checked === true)} /></TableCell>
                      <TableCell>{item.label}</TableCell>
                      <TableCell className="break-all">{item.toName ? `${item.toName} · ${item.toEmail}` : item.toEmail}</TableCell>
                      <TableCell>{format.dateTime(item.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {page.nextCursor !== null ? <p className="mt-2 text-xs text-muted-foreground">The newest {page.items.length} are shown; the rest follow once these are released or discarded.</p> : null}
            </>
          )}
        </ResourceView>
      </section>
      <section aria-labelledby="mail-failed" className="mt-4">
        <h3 id="mail-failed" className="text-sm font-medium">Failed</h3>
        <ResourceView resource={failed}>
          {(page) => page.items.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No failed mail.</p> : (
            <>
              <Table aria-label="Failed mail" className="mt-2">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Message</TableHead>
                    <TableHead scope="col">To</TableHead>
                    <TableHead scope="col">Why</TableHead>
                    <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>{item.label}</TableCell>
                      <TableCell className="break-all">{item.toEmail}</TableCell>
                      <TableCell>{item.lastError ?? DASH} · {plural(item.attempts, "attempt")}</TableCell>
                      <TableCell className="text-right">
                        <Button type="button" size="sm" variant="outline" onClick={() => setAction({ kind: "resend", item })}>Send again</Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {page.nextCursor !== null ? <p className="mt-2 text-xs text-muted-foreground">The newest {page.items.length} are shown.</p> : null}
            </>
          )}
        </ResourceView>
      </section>
      {action?.kind === "release" ? <ReleaseMailDialog items={action.items} onClose={() => setAction(null)} onDone={done} /> : null}
      {action?.kind === "discard" ? <DiscardMailDialog items={action.items} onClose={() => setAction(null)} onDone={done} /> : null}
      {action?.kind === "resend" ? <ResendMailDialog item={action.item} onClose={() => setAction(null)} onDone={done} /> : null}
    </Card>
  );
}

const CHECK_BADGES: Record<api.StaffCheck, [string, "green" | "red" | "amber"] | null> = {
  approved: ["Approved", "green"],
  not_listed: ["Not on the list", "red"],
  above_level: ["More than approved", "red"],
  not_identified: ["Checked at their first visit", "amber"],
  not_checked: null,
};

/** What someone holds, in words: "Editor · organization Viewer". */
function heldAccess(person: api.SeenPerson): string {
  return `${api.STAFF_APP_ROLE_LABELS[person.appRole]}${person.orgRole && person.orgRole !== "APPS" ? ` · organization ${api.ORG_ROLE_LABELS[person.orgRole]}` : ""}`;
}

/** The entry Approve… adds for someone seen: what they hold, while the list allows them less; otherwise null. */
function approvalOf(person: api.SeenPerson | undefined): api.ApprovedStaffEntry | null {
  if (!person?.email || (person.check !== "not_listed" && person.check !== "above_level")) return null;
  return { email: person.email, appRole: person.appRole, orgRole: person.orgRole === "APPS" ? null : person.orgRole };
}

/**
 * The approved staff list (`GET …/approved-staff`): whether the check is on, the people seen with staff access with how
 * each compares with the list, and the list itself, edited in a dialog.
 */
function StaffCard() {
  const { orgId, format } = useWorkspace();
  const list = useResource((signal) => apiRequest(api.routes.getApprovedStaff, { params: { orgId }, signal }), [orgId]);
  // Approve… names the person by their user id: what they hold is taken from the list as the dialog opens.
  const [editing, setEditing, editingClosed] = useDialogOnFreshRead<{ approving: string | null }>(list.data, list.loading);
  const close = () => {
    editingClosed();
    list.reload();
  };
  return (
    <Card
      id="staff"
      title="Approved staff"
      right={<Button type="button" size="sm" variant="outline" disabled={!list.data} onClick={() => setEditing({ approving: null })}>{list.data?.enabled ? "Edit the list" : "Set up the list"}</Button>}
    >
      <ResourceView resource={list}>
        {(data) => (
          <>
            <DescriptionList
              rows={[
                ["Check", data.enabled
                  ? <><Badge tone="green">On</Badge> Anyone not on the list who holds Admin or Editor here, or any organization role, is listed under Needs attention, and the app admins seen get an e-mail.</>
                  : "Off until you first save the list"],
                ["On the list", data.entries.length === 0 ? "Nobody yet" : data.entries.map((entry) => `${entry.email} (${allowedAccess(entry)})`).join(", ")],
                ...(data.updatedAt ? [["Last saved", format.dateTime(data.updatedAt)] as const] : []),
              ]}
            />
            {data.people.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nobody with staff access seen yet.</p> : (
              <Table aria-label="People seen with staff access" className="mt-3">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Person</TableHead>
                    <TableHead scope="col">Holds</TableHead>
                    <TableHead scope="col">Last seen</TableHead>
                    <TableHead scope="col">Check</TableHead>
                    <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.people.map((person) => {
                    const badge = person.leftAt !== null ? (["Left", "grey"] as const) : CHECK_BADGES[person.check];
                    return (
                      <TableRow key={person.userId}>
                        <TableCell className="break-all">
                          {person.email
                            ? person.displayName ? `${person.displayName} · ${person.email}` : person.email
                            : <span className="text-muted-foreground">Not identified yet: seen through a member change</span>}
                        </TableCell>
                        <TableCell>{heldAccess(person)}</TableCell>
                        <TableCell>{format.dateTime(person.lastSeenAt)}</TableCell>
                        <TableCell>{badge ? <Badge tone={badge[1]}>{badge[0]}</Badge> : DASH}</TableCell>
                        <TableCell className="text-right">
                          {approvalOf(person) ? (
                            <Button type="button" size="sm" variant="outline" onClick={() => setEditing({ approving: person.userId })}>Approve…</Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
            {editing ? (
              <ApprovedStaffDialog
                list={data}
                adding={approvalOf(data.people.find((person) => person.userId === editing.approving))}
                onClose={close}
                onDone={close}
              />
            ) : null}
          </>
        )}
      </ResourceView>
    </Card>
  );
}
