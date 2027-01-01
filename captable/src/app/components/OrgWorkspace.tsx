import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Outlet, useParams } from "react-router";
import { TriangleAlertIcon } from "lucide-react";
import { api, engine } from "#shared";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { apiRequest } from "../api/request.ts";
import { useMe } from "../auth/AuthProvider.tsx";
import { createFormatter, type Formatter } from "../lib/format.ts";
import { orgWriteRestriction, type OrgWriteRestriction } from "../lib/org.ts";
import { useResource } from "../lib/useResource.ts";
import { DisplayContext, type Display } from "./Display.tsx";
import { ErrorState, Loading } from "./Feedback.tsx";
import { ToastProvider } from "./Toast.tsx";
import { UnsettledGuard } from "./UnsettledGuard.tsx";

// What every admin page of the company needs to know about the person and the company: their access (those who record
// changes write; a custom role that only views the cap table reads), whether personal data is shown, which stakeholders are their own (no
// writes on one's own holdings), and the company's display settings. The access comes from /api/me; the company
// record is fetched once, and no page renders until it has: every figure is formatted with the company's decimals and
// time zone, never with defaults standing in for settings that haven't arrived or failed to load.

export interface Workspace {
  orgId: string;
  name: string;
  legalName: string;
  today: string;
  access: api.MeResponse["access"];
  /** Someone who records changes (an owner, admin or editor), in a company that accepts changes. */
  canWrite: boolean;
  /** An app admin who may record changes here: what only an app admin may do (the routes marked `adminOnly`). */
  appAdmin: boolean;
  /**
   * An app admin, whether or not the company accepts changes now: the System page, and lifting a freeze, which stay
   * open to them while the company is frozen.
   */
  appAdminRole: boolean;
  /** Read-only access (a custom role that only views the cap table): no write buttons and a "Read-only" badge. */
  readOnly: boolean;
  canSeePii: boolean;
  /** Why this company refuses all writes; null when its state permits them. */
  writeRestriction: OrgWriteRestriction | null;
  org: api.Org;
  /** Reads the company again (after a write to its profile or settings); the shown one stays until the new one arrives. */
  reloadOrg(): void;
  /** The company is being read again: a dialog that starts from it waits for the answer. */
  reloadingOrg: boolean;
  format: Formatter;
  isOwn(stakeholderId: string | null | undefined): boolean;
  href(path: string): string;
}

const WorkspaceContext = createContext<Workspace | null>(null);

/** What the shell needs from the workspace below it: whether writes are allowed in the org on screen ("+ New"). */
export interface ShellWriteState {
  orgId: string;
  canWrite: boolean;
}
/** Provided by the app shell; the workspace publishes its resolved write access into it. */
export const ShellWriteContext = createContext<((state: ShellWriteState | null) => void) | null>(null);

export function useWorkspace(): Workspace {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside OrgWorkspace");
  return value;
}

/** The admin workspace when there is one (shared components also render in the holder portal, where there isn't). */
export function useOptionalWorkspace(): Workspace | null {
  return useContext(WorkspaceContext);
}

/**
 * Renders its children as if no admin workspace were around: the holder's portal inside the admin's preview, which
 * must look exactly like the holder's own view (no read-only badge, no admin defaults).
 */
export function OutsideWorkspace({ children }: { children: ReactNode }) {
  return <WorkspaceContext value={null}>{children}</WorkspaceContext>;
}

export function useFormat(): Formatter {
  return useWorkspace().format;
}

export function OrgWorkspace({ children }: { children?: ReactNode }) {
  const me = useMe();
  const { orgId = "" } = useParams();
  const company = me.company?.id === orgId ? me.company : null;
  const orgResource = useResource((signal) => apiRequest(api.routes.getOrg, { params: { orgId }, signal }), [orgId], company !== null);
  const org = orgResource.data;
  const value = useMemo<Workspace | null>(() => {
    if (!company || !org) return null;
    const writeRestriction = orgWriteRestriction(org);
    // What the server refuses this person as their own (403 self_dealing): no write is offered on it.
    const own = new Set(me.ownStakeholderIds);
    // The company's local date, from its time zone at the server's clock (/api/me's serverTime).
    const today = engine.orgToday(org.timezone, me.serverTime);
    return {
      orgId,
      name: org.displayName,
      legalName: org.legalName,
      today,
      access: me.access,
      canWrite: me.access === "admin_rw" && writeRestriction === null,
      appAdmin: me.appAdmin && me.access === "admin_rw" && writeRestriction === null,
      appAdminRole: me.appAdmin && me.access === "admin_rw",
      readOnly: me.access === "admin_ro",
      canSeePii: me.pii,
      writeRestriction,
      org,
      reloadOrg: orgResource.reload,
      reloadingOrg: orgResource.loading,
      format: createFormatter(org.settings.display, org.timezone, today),
      isOwn: (stakeholderId) => stakeholderId !== null && stakeholderId !== undefined && own.has(stakeholderId),
      href: (path) => `/companies/${orgId}/${path.replace(/^\//, "")}`,
    };
  }, [me, company, org, orgId, orgResource.reload, orgResource.loading]);
  const display = useMemo<Display | null>(() => (value ? { format: value.format, today: value.today } : null), [value]);
  const publish = useContext(ShellWriteContext);
  const canWrite = value?.canWrite ?? false;
  useEffect(() => {
    if (!publish) return;
    publish({ orgId, canWrite });
    return () => publish(null);
  }, [publish, orgId, canWrite]);
  if (!company) return null;
  // The company record carries the display settings and time zone every page needs: wait for it.
  if (!value || !display) {
    return (
      <section className="mx-auto flex w-full max-w-[1480px] min-w-0 flex-col gap-4 px-4 pt-6 pb-14 md:px-8">
        {orgResource.error !== undefined ? <ErrorState error={orgResource.error} onRetry={orgResource.reload} /> : <Loading label="Loading the company…" />}
      </section>
    );
  }
  return (
    <WorkspaceContext value={value}>
      <DisplayContext value={display}>
        {value.writeRestriction ? (
          <Alert role="status" className="rounded-none border-x-0 border-t-0 px-4 md:px-8">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>{value.writeRestriction.text}</AlertDescription>
          </Alert>
        ) : null}
        <ToastProvider>
          <UnsettledGuard />
          {children ?? <Outlet />}
        </ToastProvider>
      </DisplayContext>
    </WorkspaceContext>
  );
}
