import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Outlet, useParams } from "react-router";
import { EyeIcon } from "lucide-react";
import { api } from "#shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest } from "../api/request.ts";
import { useAuth } from "../auth/AuthProvider.tsx";
import { isApiError } from "../lib/errors.ts";
import { createFormatter } from "../lib/format.ts";
import { useResource, type Resource } from "../lib/useResource.ts";
import { DisplayContext, type Display } from "./Display.tsx";
import { Loading, ResourceView } from "./Feedback.tsx";
import { CrumbSlotContext, Page } from "./Page.tsx";
import { OutsideWorkspace, useWorkspace } from "./OrgWorkspace.tsx";

// The holder portal's frame. Every portal page reads the caller's own holdings from the
// allowlisted payloads, parsed with the strict portal schemas by the typed client, so an unexpected key fails the page
// instead of reaching it. The admin's "Preview as stakeholder" renders the very same pages from the preview
// routes, which answer with the same payloads, with every portal action disabled.

/** Where a portal's pages get their data: the holder's own portal routes, or the admin preview's twins of them. */
export interface PortalSource {
  /** Changes when the source does (another company, another previewed stakeholder). */
  key: string;
  security(securityId: string, signal: AbortSignal): Promise<api.PortalSecurityDetail>;
  documents(signal: AbortSignal): Promise<api.PortalDocumentList>;
}

export interface PortalScope {
  orgId: string;
  orgName: string;
  /** The caller's records in this org (one per matched stakeholder: an individual and their trust are separate). */
  holdings: readonly api.PortalHolding[];
  /** Set in the admin preview: the holder being previewed. Actions are disabled there. */
  preview: { stakeholderName: string } | null;
  /** A portal path below this org's portfolio ("" for the overview). */
  href(path?: string): string;
  source: PortalSource;
  /** How to exercise for this company, loaded once per portal: its page, and the company contact in the footer. */
  howTo: Resource<api.HowToExercise>;
  /** The privacy notice to show on the holder's first visit, until they close it; never in the preview. */
  firstVisit: { notice: api.PortalDocument; dismiss(): void } | null;
}

const PortalContext = createContext<PortalScope | null>(null);

export function usePortal(): PortalScope {
  const value = useContext(PortalContext);
  if (!value) throw new Error("usePortal must be used inside the portal");
  return value;
}

/** Holders see the default display settings: the portal payloads carry no org settings (quantities keep their digits). */
export function portalDisplay(today: string): Display {
  return { format: createFormatter(api.DEFAULT_ORG_SETTINGS.display, undefined, today), today };
}

// One visit request per sign-in and company: StrictMode runs effects twice, and the server answers "first" only once.
const visits = new WeakMap<api.MeResponse, Map<string, Promise<api.PortalVisit | null>>>();

function recordVisit(me: api.MeResponse, orgId: string): Promise<api.PortalVisit | null> {
  const byOrg = visits.get(me) ?? new Map<string, Promise<api.PortalVisit | null>>();
  visits.set(me, byOrg);
  // A visit that can't be recorded never stands in the holder's way.
  const visit = byOrg.get(orgId) ?? apiRequest(api.routes.recordPortalVisit, { params: { orgId } }).catch(() => null);
  byOrg.set(orgId, visit);
  return visit;
}

/** `/portfolio/:orgId/*`: the signed-in holder's own portfolio in one org. */
export function PortalWorkspace() {
  const { orgId = "" } = useParams();
  const { me } = useAuth();
  const [notice, setNotice] = useState<api.PortalDocument | null>(null);
  useEffect(() => {
    if (me === null) return;
    let live = true;
    void recordVisit(me, orgId).then((visit) => {
      if (live && visit?.firstVisit && visit.privacyNotice) setNotice(visit.privacyNotice);
    });
    return () => {
      live = false;
    };
  }, [me, orgId]);
  const overview = useResource((signal) => apiRequest(api.routes.getPortalOverview, { signal }), []);
  const howTo = useResource((signal) => apiRequest(api.routes.getHowToExercise, { params: { orgId }, signal }), [orgId]);
  const source = useMemo<PortalSource>(() => ({
    key: `holder:${orgId}`,
    security: (id, signal) => apiRequest(api.routes.getPortalSecurity, { params: { orgId, id }, signal }),
    documents: (signal) => apiRequest(api.routes.listPortalDocuments, { params: { orgId }, signal }),
  }), [orgId]);
  // The portal answers 404 to a caller it doesn't serve. Whether that is a loss of access or a page the
  // server can't serve right now is for /api/me to say: see PortalNotServed.
  if (overview.data === undefined && isApiError(overview.error, "not_found")) {
    return <section className="mx-auto flex w-full max-w-[1480px] min-w-0 flex-col gap-4 px-4 pt-6 pb-14 md:px-8"><PortalNotServed what="Your portfolio" onRetry={overview.reload} /></section>;
  }
  return (
    <ResourceView resource={overview}>
      {(data) => {
        const holdings = data.holdings.filter((holding) => holding.orgId === orgId);
        if (holdings.length === 0) return <section className="mx-auto flex w-full max-w-[1480px] min-w-0 flex-col gap-4 px-4 pt-6 pb-14 md:px-8"><PortalNotServed what="Your portfolio" onRetry={overview.reload} /></section>;
        return (
          <PortalFrame
            scope={{
              orgId,
              orgName: holdings[0]!.orgDisplayName,
              holdings,
              preview: null,
              href: (path = "") => `/portfolio/${orgId}${path ? `/${path.replace(/^\//, "")}` : ""}`,
              source,
              howTo,
              firstVisit: notice ? { notice, dismiss: () => setNotice(null) } : null,
            }}
            today={data.asOf}
          >
            <Outlet />
          </PortalFrame>
        );
      }}
    </ResourceView>
  );
}

const PREVIEW_UNAVAILABLE = "This portal preview isn't available. The stakeholder may not be in this company.";

/** `/companies/:orgId/stakeholders/:stakeholderId/preview/*`: the holder's exact portal view, inside the admin shell. */
export function PreviewWorkspace() {
  const workspace = useWorkspace();
  const { stakeholderId = "" } = useParams();
  const orgId = workspace.orgId;
  const preview = useResource((signal) => apiRequest(api.routes.previewAsStakeholder, { params: { orgId, id: stakeholderId }, signal }), [orgId, stakeholderId]);
  const howTo = useResource((signal) => apiRequest(api.routes.previewHowToExercise, { params: { orgId, id: stakeholderId }, signal }), [orgId, stakeholderId]);
  const source = useMemo<PortalSource>(() => ({
    key: `preview:${orgId}:${stakeholderId}`,
    security: (securityId, signal) => apiRequest(api.routes.previewPortalSecurity, { params: { orgId, id: stakeholderId, securityId }, signal }),
    documents: (signal) => apiRequest(api.routes.previewPortalDocuments, { params: { orgId, id: stakeholderId }, signal }),
  }), [orgId, stakeholderId]);
  const name = preview.data?.holdings.find((holding) => holding.stakeholderId === stakeholderId)?.stakeholderName ?? "Stakeholder";
  const base = workspace.href(`stakeholders/${stakeholderId}/preview`);
  return (
    <Page title={`Preview — ${name}`} crumbs={[["Stakeholders", workspace.href("stakeholders")], [name, workspace.href(`stakeholders/${stakeholderId}`)], ["Preview"]]}>
      {/* The server answers 404 when the stakeholder isn't one of this company's. */}
      <ResourceView resource={preview} notFound={PREVIEW_UNAVAILABLE} notFoundBack={{ to: workspace.href("stakeholders"), label: "Back to stakeholders" }}>
        {(data) => {
          const holdings = data.holdings.filter((holding) => holding.orgId === orgId && holding.stakeholderId === stakeholderId);
          return (
            <>
              <Alert role="note" className="border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100">
                <EyeIcon aria-hidden="true" />
                <AlertDescription className="text-current">
                  <p>
                    You are previewing the portal as <b>{name}</b>. It shows this one stakeholder record: a holder whose sign-in address is on
                    other records too sees their holdings as well. Every portal action is disabled.{" "}
                    <Link className="font-medium underline underline-offset-4" to={base}>Portfolio</Link> ·{" "}
                    <Link className="font-medium underline underline-offset-4" to={`${base}/how-to-exercise`}>How to exercise</Link> ·{" "}
                    <Link className="font-medium underline underline-offset-4" to={`${base}/documents`}>Documents</Link>
                  </p>
                </AlertDescription>
              </Alert>
              {/* The holder's page as it shows below the holder's header: the shell's header has the admin's breadcrumb. */}
              <div data-preview-frame="" className="rounded-xl border border-dashed bg-background p-4"><CrumbSlotContext value="hidden">
                <PortalFrame
                  scope={{
                    orgId,
                    orgName: holdings[0]?.orgDisplayName ?? workspace.name,
                    holdings: holdings.length ? holdings : [{ orgId, orgDisplayName: workspace.name, stakeholderId, stakeholderName: name, securities: [] }],
                    preview: { stakeholderName: name },
                    href: (path = "") => `${base}${path ? `/${path.replace(/^\//, "")}` : ""}`,
                    source,
                    howTo,
                    firstVisit: null,
                  }}
                  today={data.asOf}
                >
                  <Outlet />
                </PortalFrame>
              </CrumbSlotContext></div>
            </>
          );
        }}
      </ResourceView>
    </Page>
  );
}

function PortalFrame({ scope, today, children }: { scope: PortalScope; today: string; children: ReactNode }) {
  const display = useMemo(() => portalDisplay(today), [today]);
  // In the preview the pages render outside the admin workspace, so nothing of the admin's shell leaks into them.
  return (
    <OutsideWorkspace>
      <PortalContext value={scope}>
        <DisplayContext value={display}>{children}</DisplayContext>
      </PortalContext>
    </OutsideWorkspace>
  );
}

/**
 * The portal answered 404 for a company the holder is matched in. It answers 404 to a caller it no longer serves,
 * so /api/me is read again first: when the match is gone, the portal guard sends the holder to the
 * no-access page; when it is still there, the server can't serve this page right now, which is no loss of access, so
 * the page says that and offers to try again instead of claiming the holder has no access.
 */
export function PortalNotServed({ what, onRetry }: { what: string; onRetry: () => void }) {
  const { refresh } = useAuth();
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let live = true;
    void refresh().finally(() => {
      if (live) setChecked(true);
    });
    return () => {
      live = false;
    };
  }, [refresh]);
  if (!checked) return <Loading label="Checking your access…" />;
  return (
    <Alert role="alert">
      <AlertTitle>{what} isn't available right now</AlertTitle>
      <AlertDescription>
        <p>Your access hasn't changed, but Cap Table couldn't show this page. Try again in a moment; if it keeps happening, contact your company's equity team.</p>
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onRetry}>Try again</Button>
      </AlertDescription>
    </Alert>
  );
}
