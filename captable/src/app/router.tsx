import type { ReactNode } from "react";
import { Navigate, createBrowserRouter, useLocation, type RouteObject } from "react-router";
import { RequireAuth, RequireOrgAccess, RequirePortal, type ShellHandle } from "./auth/guards.tsx";
import { AppLayout } from "./components/AppLayout.tsx";
import { OrgWorkspace } from "./components/OrgWorkspace.tsx";
import { PortalWorkspace, PreviewWorkspace } from "./components/PortalWorkspace.tsx";
import { ActivityPage } from "./pages/ActivityPage.tsx";
import { CapTablePage } from "./pages/CapTablePage.tsx";
import { CertificatesPage, CertificateTermsPage, LegendsPage } from "./pages/CertificatesPage.tsx";
import { CompanyPage } from "./pages/CompanyPage.tsx";
import { ComplianceChecksPage, ElectionsPage } from "./pages/CompliancePage.tsx";
import { DashboardPage } from "./pages/DashboardPage.tsx";
import { DocumentPage } from "./pages/DocumentPage.tsx";
import { DocumentsPage } from "./pages/DocumentsPage.tsx";
import { PortalDocsPage, StandaloneDocsPage, WorkspaceDocsPage } from "./pages/DocsPage.tsx";
import { EquityPlanPage, EquityPlansPage } from "./pages/EquityPlansPage.tsx";
import { ExpiryRunsPage } from "./pages/ExpiryRunsPage.tsx";
import { ExerciseRequestPage, ExerciseRequestsPage } from "./pages/ExerciseRequestsPage.tsx";
import { ImportPage } from "./pages/ImportPage.tsx";
import { PortalSettingsPage } from "./pages/PortalSettingsPage.tsx";
import { ReportsPage } from "./pages/ReportsPage.tsx";
import { SecuritiesStatusPage } from "./pages/SecuritiesStatusPage.tsx";
import { SecurityPage } from "./pages/SecurityPage.tsx";
import { ShareClassesPage, ShareClassPage } from "./pages/ShareClassesPage.tsx";
import { StakeholderPage } from "./pages/StakeholderPage.tsx";
import { StakeholdersPage } from "./pages/StakeholdersPage.tsx";
import { SystemPage } from "./pages/SystemPage.tsx";
import { TaxFormsPage } from "./pages/TaxFormsPage.tsx";
import { ValuationPage, ValuationsPage } from "./pages/ValuationsPage.tsx";
import { VestingPage, VestingSchedulePage } from "./pages/VestingPage.tsx";
import { NoAccessPage, NotFoundPage, RouteErrorPage } from "./pages/Pages.tsx";
import { SigningPage } from "./pages/SigningPage.tsx";
import { RecordExercisePage } from "./pages/RecordExercisePage.tsx";
import { RecordGrantPage } from "./pages/RecordGrantPage.tsx";
import { RecordValuationPage } from "./pages/RecordValuationPage.tsx";
import { StakeholderFormPage } from "./pages/StakeholderFormPage.tsx";
import { TerminatePage } from "./pages/TerminatePage.tsx";
import { HowToExercisePage } from "./pages/portal/HowToExercisePage.tsx";
import { PortalDocumentsPage } from "./pages/portal/PortalDocumentsPage.tsx";
import { PortalNotFoundPage, PortfolioOverviewPage } from "./pages/portal/PortfolioPage.tsx";
import { PortalSecurityPage } from "./pages/portal/PortalSecurityPage.tsx";
import { PortalTaxPage } from "./pages/portal/PortalTaxPage.tsx";
import { useMe } from "./auth/AuthProvider.tsx";
import { hasAdminAccess } from "./auth/access.ts";
import { isPortfolioPath, navigationPaths, resolveNavPath } from "./lib/navigation.ts";
import { SetupPage } from "./pages/SetupPage.tsx";

function Home() {
  const me = useMe();
  // One company per Insulin organization: someone who records changes sets it up the first time this organization opens
  // the app. A company the caller can't see means no access, not a missing company.
  if (me.company === null) return <Navigate to={me.companyExists ? "/no-access" : "/setup"} replace />;
  if (hasAdminAccess(me)) return <Navigate to={`/companies/${me.company.id}/dashboard`} replace />;
  if (me.portal.matches.length > 0) return <Navigate to="/portfolio" replace />;
  return <Navigate to="/no-access" replace />;
}

/**
 * An app-root path of the navigation manifest (`/vesting`, `/portfolio`, `/portfolio/documents`): the same page in this
 * organization's company, for someone who has it there. Insulin Apps links to these from Cap Table's settings pages.
 * Anyone else goes home, which sends them where their access leads.
 */
function SectionRedirect() {
  const me = useMe();
  const { pathname, search, hash } = useLocation();
  const company = me.company;
  const portfolio = isPortfolioPath(pathname);
  const allowed = company !== null && (portfolio ? me.portal.matches.some((match) => match.orgId === company.id) : hasAdminAccess(me));
  return <Navigate to={allowed ? `${resolveNavPath(pathname, company.id)}${search}${hash}` : "/"} replace />;
}
// The app's own top-level paths, which a manifest path never replaces.
const APP_PATHS = new Set(["/", "/setup", "/no-access", "/docs", "/signing"]);
const sectionRoutes: RouteObject[] = navigationPaths()
  .filter((path) => !APP_PATHS.has(path))
  .map((path) => ({ path, element: <SectionRedirect /> }));
// The admin workspace: a company's pages, under /companies/:orgId/. An address that matches none of them is the
// shell's "Page not found".
const companyPages: [path: string, element: ReactNode][] = [
  ["dashboard", <DashboardPage />],
  ["captable", <CapTablePage />],
  ["share-classes", <ShareClassesPage />],
  ["share-classes/:classId", <ShareClassPage />],
  ["equity-plans", <EquityPlansPage />],
  ["equity-plans/:planId", <EquityPlanPage />],
  ["securities-status", <SecuritiesStatusPage />],
  ["expiry-runs", <ExpiryRunsPage />],
  ["vesting", <VestingPage />],
  ["vesting/schedules/:scheduleId", <VestingSchedulePage />],
  ["stakeholders", <StakeholdersPage />],
  ["stakeholders/:stakeholderId", <StakeholderPage />],
  ["securities/:securityId", <SecurityPage />],
  ["securities/:securityId/exercise", <RecordExercisePage />],
  ["securities/:securityId/cancel", <SecurityPage dialog="cancel" />],
  ["issue/options", <RecordGrantPage />],
  ["stakeholders/new", <StakeholderFormPage mode="create" />],
  ["stakeholders/:stakeholderId/edit", <StakeholderFormPage mode="edit" />],
  ["stakeholders/:stakeholderId/terminate", <TerminatePage />],
  ["compliance/409a/new", <RecordValuationPage />],
  ["convertibles/:convertibleId", <SecurityPage />],
  ["exercise-requests", <ExerciseRequestsPage />],
  ["exercise-requests/:requestId", <ExerciseRequestPage />],
  ["compliance/409a", <ValuationsPage />],
  ["compliance/409a/:valuationId", <ValuationPage />],
  ["compliance/83b", <ElectionsPage />],
  ["compliance/checks", <ComplianceChecksPage />],
  ["compliance/tax-forms", <TaxFormsPage />],
  ["certificates", <CertificatesPage />],
  ["certificates/legends", <LegendsPage />],
  ["certificates/terms", <CertificateTermsPage />],
  ["company", <CompanyPage />],
  ["documents", <DocumentsPage />],
  ["documents/:documentId", <DocumentPage />],
  ["stakeholder-portal", <PortalSettingsPage />],
  ["reports", <ReportsPage />],
  ["activity", <ActivityPage />],
  ["system", <SystemPage />],
  ["docs/:topic?", <WorkspaceDocsPage />],
];
// The portal pages a holder sees, and the same tree as the admin's "Preview as stakeholder" (the
// exact portal view): every page reads through the portal scope, from the holder's routes or the preview's twins.
const portalPages: RouteObject[] = [
  { index: true, element: <PortfolioOverviewPage /> },
  { path: "securities/:securityId", element: <PortalSecurityPage /> },
  { path: "convertibles/:securityId", element: <PortalSecurityPage /> },
  { path: "how-to-exercise", element: <HowToExercisePage /> },
  { path: "documents", element: <PortalDocumentsPage /> },
  { path: "tax", element: <PortalTaxPage /> },
  // Any other address in the portal is the portal's own "not found", inside the holder's frame.
  { path: "*", element: <PortalNotFoundPage /> },
];
const companyRoutes: RouteObject[] = [
  { path: "/companies/:orgId/stakeholders/:stakeholderId/preview", element: <PreviewWorkspace />, children: portalPages },
  ...companyPages.map(([path, element]) => ({ path: `/companies/:orgId/${path}`, element })),
];
export const routes: RouteObject[] = [
  {
    element: <RequireAuth />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <Home /> },
      { path: "/setup", element: <SetupPage /> },
      { path: "/no-access", element: <NoAccessPage /> },
      // The navigation's app-root paths (`/dashboard`, `/portfolio`, …), each to the page in this company.
      ...sectionRoutes,
      {
        element: <AppLayout />,
        handle: { shell: true } satisfies ShellHandle,
        errorElement: <RouteErrorPage />,
        children: [
          {
            element: <RequireOrgAccess />,
            children: [{ element: <OrgWorkspace />, children: companyRoutes }],
          },
          // Beside the workspace, not in it: the import replaces the company, and its result outlives the switch.
          { path: "/companies/:orgId/import", element: <ImportPage /> },
          {
            element: <RequirePortal />,
            children: [
              // The docs are the holder's own, not part of the portal view an admin previews.
              { path: "/portfolio/:orgId", element: <PortalWorkspace />, children: [...portalPages, { path: "docs/:topic?", element: <PortalDocsPage /> }] },
            ],
          },
          // The docs for someone with no workspace or portfolio yet (an owner setting up); anyone else is sent to theirs.
          { path: "/docs/:topic?", element: <StandaloneDocsPage /> },
          // Agreements waiting for the person's signature, by the address they sign in with: a holder's, a company
          // signatory's, or a closed holder's, so outside the workspace and the portfolio. The signing e-mail links here.
          { path: "/signing", element: <SigningPage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
// In the console the app is served from its own origin's root, so browser history routes work as they are.
export function createAppRouter() { return createBrowserRouter(routes); }
