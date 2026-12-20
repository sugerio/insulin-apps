// What each page's HTML is sent with (page-headers.ts applies it). Every page: a Content-Security-Policy that loads
// scripts, styles, workers and data only from this origin (images also from blob: and data:, for previews and
// downloads); React's style attributes and Radix's injected styles need 'unsafe-inline' for styles, and nothing needs
// eval. The local dev server alone (`dev`) also allows inline scripts: Vite puts React Refresh's preamble in the page as
// one, and without it the page stays blank. A build never has it.
//
// A page frames nothing but Esign's signing and editor pages, and only while the company's connection to Esign is on
// (docs/architecture.md, E-signature): `frame-src` names Esign's origin then, and is 'none' otherwise. No page may be
// framed by another site (clickjacking a record or a send); frame-ancestors is sent only when the request came through
// the platform's gateway (it sets x-suger-access-via), as the console frames the app in its own preview and decides
// that itself.

/** A concrete origin: a host name (no wildcard) and an optional port, nothing a header or a policy could misread. */
const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/

/** Whether a path shows a page: everything but the API and the built assets. */
export function isPage(pathname: string): boolean {
  return !(pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/assets/'))
}

const BASE = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
]

export type PageContext = {
  /** Esign's origin while the company's connection is on, else null. */
  esignOrigin: () => Promise<string | null>
  /** Whether the request came through the platform's gateway (x-suger-access-via is set). */
  viaGateway: boolean
  /** Whether the page is served by the local dev server (`import.meta.env.DEV`), never by a build. */
  dev?: boolean
}

/** The headers for a page's HTML response, or null when the response isn't a page. */
export async function pageHeaders(pathname: string, contentType: string | null, context: PageContext): Promise<Record<string, string> | null> {
  if (!isPage(pathname) || !/^text\/html\b/i.test(contentType ?? '')) return null
  // A failed lookup frames nothing: the page still works, and signing waits for a reload.
  const esign = await context.esignOrigin().catch(() => null)
  const base = context.dev ? BASE.map((directive) => directive === "script-src 'self'" ? "script-src 'self' 'unsafe-inline'" : directive) : BASE
  const policy = [
    ...base,
    esign !== null && ORIGIN.test(esign) ? `frame-src ${esign}` : "frame-src 'none'",
    ...(context.viaGateway ? ["frame-ancestors 'none'"] : []),
  ]
  return {
    'Content-Security-Policy': policy.join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    // Checked with the server each time it loads, so a reload takes a newly deployed version and the current policy.
    'Cache-Control': 'no-cache',
  }
}
