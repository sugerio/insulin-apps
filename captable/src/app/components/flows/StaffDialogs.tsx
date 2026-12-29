import { useState } from "react";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest } from "../../api/request.ts";
import { fieldProblem, useWriteFlow } from "../../lib/flow.ts";
import { plural } from "../../lib/format.ts";
import { SelectField, TextField } from "../Form.tsx";
import { useWorkspace } from "../OrgWorkspace.tsx";
import { useToast } from "../Toast.tsx";
import { FlowDialog } from "./FlowDialog.tsx";
import { ReviewPanel } from "./ReviewPanel.tsx";

// Company › System › Approved staff, for an app admin in a browser: who may hold staff access, and how much. The list is
// saved whole, against the version read, with its own Idempotency-Key. Saving tells nobody: the people it leaves
// unapproved show under Needs attention at once. Each address is kept as given, the way the platform sends it: the field
// is text, since a browser's e-mail field may rewrite an internationalized domain to punycode, which would never match.

interface Row {
  key: string;
  email: string;
  appRole: api.StaffAppRole;
  orgRole: api.StaffOrgRole | "";
}

const APP_ROLE_OPTIONS = api.STAFF_APP_ROLES.map((role) => [role, api.STAFF_APP_ROLE_LABELS[role]] as const);
const ORG_ROLE_OPTIONS = [["", "None"] as const, ...api.STAFF_ORG_ROLES.map((role) => [role, api.ORG_ROLE_LABELS[role]] as const)];

// An invisible character (a zero-width space, a soft hyphen) can come along when an address is pasted, and would keep the
// entry from ever matching the person it seems to name. Only an address the platform sent, someone seen or an entry
// already listed, is taken with one. The zero-width non-joiner and joiner are left out: some internationalized domains
// hold them (Persian, Sinhala).
const INVISIBLE = /(?![\u200c\u200d])[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

const rowOf = (entry: { email: string; appRole: api.StaffAppRole; orgRole: api.StaffOrgRole | null }): Row => ({
  key: crypto.randomUUID(), email: entry.email, appRole: entry.appRole, orgRole: entry.orgRole ?? "",
});

/** What an entry allows, in words: "Admin, organization Owner". */
export function allowedAccess(entry: { appRole: api.StaffAppRole; orgRole: api.StaffOrgRole | null }): string {
  return `${api.STAFF_APP_ROLE_LABELS[entry.appRole]}${entry.orgRole ? `, organization ${api.ORG_ROLE_LABELS[entry.orgRole]}` : ""}`;
}

interface ApprovedStaffDialogProps {
  list: api.ApprovedStaff;
  /** Someone to approve as the dialog opens: a person seen with more than the list allows them. */
  adding?: { email: string; appRole: api.StaffAppRole; orgRole: api.StaffOrgRole | null } | null;
  onClose: () => void;
  onDone: () => void;
}

/** Edits and saves the approved staff list (`POST …/approved-staff`). */
export function ApprovedStaffDialog({ list, adding = null, onClose, onDone }: ApprovedStaffDialogProps) {
  const { orgId } = useWorkspace();
  const toast = useToast();
  const [base, setBase] = useState(list);
  const [rows, setRows] = useState<Row[]>(() => {
    // Approving someone seen: their entry, added or raised to what they hold.
    const current = list.entries.map((entry) => (adding && entry.email === adding.email ? rowOf(adding) : rowOf(entry)));
    if (adding && !current.some((row) => row.email === adding.email)) current.push(rowOf(adding));
    return current.length > 0 ? current : [rowOf({ email: "", appRole: "ADMIN", orgRole: null })];
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const entries = () => rows
    .filter((row) => row.email.trim() !== "")
    .map((row) => ({ email: row.email.trim().toLowerCase(), appRole: row.appRole, orgRole: row.orgRole === "" ? null : row.orgRole }));
  const flow = useWriteFlow({
    request: () => ({ version: base.version, entries: entries() }),
    preview: null,
    body: ({ request }) => request,
    send: (body, key) => apiRequest(api.routes.saveApprovedStaff, { params: { orgId }, body, idempotencyKey: key }),
    refresh: async () => setBase(await apiRequest(api.routes.getApprovedStaff, { params: { orgId } })),
    fields: { issue: (path) => (path.startsWith("entries") ? "entries" : null) },
    onCommitted: () => {
      toast({ message: base.enabled ? "Approved staff list saved" : "Approved staff list saved; the check is on" });
      onDone();
    },
  });
  const update = (key: string, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const review = () => {
    const found: Record<string, string> = {};
    const seen = new Set<string>();
    const known = new Set([...base.entries.map((entry) => entry.email), ...base.people.flatMap((person) => (person.email ? [person.email] : []))]);
    for (const row of rows) {
      const email = row.email.trim().toLowerCase();
      if (email === "") continue;
      if (!api.platformEmailSchema.safeParse(email).success) found[row.key] = "Enter an e-mail address.";
      else if (INVISIBLE.test(email) && !known.has(email)) found[row.key] = "This address holds an invisible character, such as a zero-width space: type it again, or use Approve… beside the person.";
      else if (seen.has(email)) found[row.key] = "This address is listed already.";
      seen.add(email);
    }
    setErrors(found);
    if (Object.keys(found).length === 0) void flow.review();
  };
  const next = flow.request?.entries ?? [];
  const before = new Map(base.entries.map((entry) => [entry.email, entry]));
  const added = next.filter((entry) => !before.has(entry.email));
  const removed = base.entries.filter((entry) => !next.some((candidate) => candidate.email === entry.email));
  const changed = next.filter((entry) => {
    const old = before.get(entry.email);
    return old !== undefined && (old.appRole !== entry.appRole || old.orgRole !== entry.orgRole);
  });
  // Who the list would leave out, by address: anyone seen with staff access, whether or not the check is on yet.
  const leftOut = base.people.filter((person) => person.leftAt === null && person.email !== null
    && (person.appRole !== "VIEWER" || (person.orgRole !== null && person.orgRole !== "APPS"))
    && !next.some((entry) => entry.email === person.email));
  return (
    <FlowDialog
      title="Approved staff"
      flow={flow as never}
      onClose={onClose}
      onReview={review}
      confirmLabel={base.enabled ? "Save the list" : "Save, and turn the check on"}
      review={
        <ReviewPanel>
          {!base.enabled ? <p>The check turns on: anyone not on the list who holds Admin or Editor here, or any organization role, is listed under Needs attention, and the app admins seen get an e-mail about each.</p> : null}
          <p>{plural(next.length, "person", "people")} on the list · {added.length} added · {removed.length} removed · {changed.length} changed.</p>
          {leftOut.length > 0 ? (
            <>
              <p className="mt-2">Not on the list, though seen with staff access:</p>
              <ul className="mt-1 list-disc pl-5">
                {leftOut.slice(0, 10).map((person) => <li key={person.userId}>{person.displayName ? `${person.displayName} · ${person.email}` : person.email}</li>)}
                {leftOut.length > 10 ? <li>and {plural(leftOut.length - 10, "more person", "more people")}</li> : null}
              </ul>
            </>
          ) : null}
        </ReviewPanel>
      }
    >
      <p className="text-sm">
        List everyone who may hold staff access, by the address they sign in with, with the most each may hold. Cap Table can't change roles:
        the platform does. This check finds anyone given more than the list allows.
      </p>
      {fieldProblem(flow.problem, "entries") ? <p className="mt-2 text-sm text-destructive" role="alert">{fieldProblem(flow.problem, "entries")}</p> : null}
      <ul className="mt-3 flex flex-col gap-3" aria-label="Approved staff">
        {rows.map((row, index) => (
          <li key={row.key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_10rem_auto] sm:items-end">
            <TextField label={`E-mail ${index + 1}`} inputMode="email" identifier value={row.email} error={errors[row.key]} disabled={flow.locked} onChange={(email) => update(row.key, { email })} />
            <SelectField label="Cap Table role" value={row.appRole} options={APP_ROLE_OPTIONS} disabled={flow.locked} onChange={(appRole) => update(row.key, { appRole: appRole as api.StaffAppRole })} />
            <SelectField label="Organization role" value={row.orgRole} options={ORG_ROLE_OPTIONS} disabled={flow.locked} onChange={(orgRole) => update(row.key, { orgRole: orgRole as Row["orgRole"] })} />
            <Button type="button" variant="outline" size="sm" disabled={flow.locked} aria-label={`Remove ${row.email || `entry ${index + 1}`}`} onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))}>Remove</Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" className="mt-3" disabled={flow.locked || rows.length >= api.APPROVED_STAFF_LIMIT} onClick={() => setRows((current) => [...current, rowOf({ email: "", appRole: "EDITOR", orgRole: null })])}>Add a person</Button>
    </FlowDialog>
  );
}
