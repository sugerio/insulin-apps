// What each page's HTML is sent with (page-headers.ts applies it). Every page: a Content-Security-Policy that loads
// scripts, styles, workers and data only from this origin (images and frames also from blob: and data:, for the PDF
// previews and downloads); React's style attributes need 'unsafe-inline' for styles, and nothing needs eval. The local
// dev server alone (`dev`) also allows inline scripts: Vite puts React Refresh's preamble in the page as one, and
// without it the page stays blank. A build never has it.
//
// Who may frame a page depends on its audience:
// - the signing page (/sign): this origin and the one its link names (`?host=`, the origin the host bound the page's
//   code to; the code exchange refuses any other, esign/signing-page.ts);
// - the embedded editor (/editor/page/<id>): this origin and its session's parent;
// - the signed-copy page (/copy) and the members' pages: nobody, so a page elsewhere can't frame them and trick a
//   signed-in member into sending or voiding (clickjacking).
// frame-ancestors is sent only when the request came through insulinapps.com's gateway (it sets x-suger-access-via):
// the Insulin console frames the app in its own preview, and decides that itself.
import { validEditorOrigin } from './esign/access.ts'

export type PageKind = 'signing' | 'editor' | 'copy' | 'member'

const EDITOR_PAGE = /^\/editor\/page\/([a-f0-9]{64})\/?$/
const ORIGIN = /^https?:\/\/[^/?#\s'";]+$/

/** The page a path shows, or null for what isn't a page (the API and the built assets). */
export function pageKind(pathname: string): PageKind | null {
  if (pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/assets/')) return null
  if (pathname === '/sign' || pathname === '/sign/') return 'signing'
  if (EDITOR_PAGE.test(pathname)) return 'editor'
  if (pathname === '/copy' || pathname === '/copy/') return 'copy'
  return 'member'
}

/** The origins in a space-separated list that are origins (anything else is dropped, never passed into the policy). */
export function originsIn(list: string): string[] {
  return list.split(/\s+/).filter((origin) => ORIGIN.test(origin))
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
  /** The signing link's `host` query parameter: the origin that frames the signing page, or null. */
  signingHost: string | null
  /** The parent origin an editor session was opened for, or null. */
  editorParent: (pageId: string) => Promise<string | null>
  /** Whether the request came through insulinapps.com's gateway (x-suger-access-via is set). */
  viaGateway: boolean
  /** Whether the page is served by the local dev server (`import.meta.env.DEV`), never by a build. */
  dev?: boolean
}

/** The headers for a page's HTML response, or null when the response isn't a page. */
export async function pageHeaders(pathname: string, contentType: string | null, context: PageContext): Promise<Record<string, string> | null> {
  const kind = pageKind(pathname)
  if (!kind || !/^text\/html\b/i.test(contentType ?? '')) return null
  let ancestors: string | null = null
  // The link's `host` is anyone's to write: only an origin a code can be bound to (no wildcard, no stray characters a
  // header can't carry) reaches frame-ancestors.
  if (kind === 'signing') ancestors = ["'self'", ...originsIn(context.signingHost ?? '').filter(validEditorOrigin).slice(0, 1)].join(' ')
  else if (kind === 'editor') {
    const parent = await context.editorParent(EDITOR_PAGE.exec(pathname)![1]!)
    ancestors = ["'self'", ...(parent && ORIGIN.test(parent) ? [parent] : [])].join(' ')
  } else ancestors = "'none'"
  const base = context.dev ? BASE.map((directive) => directive === "script-src 'self'" ? "script-src 'self' 'unsafe-inline'" : directive) : BASE
  const policy = [...base, kind === 'member' ? "frame-src 'self' blob:" : "frame-src 'none'", ...(context.viaGateway ? [`frame-ancestors ${ancestors}`] : [])]
  const headers: Record<string, string> = {
    'Content-Security-Policy': policy.join('; '),
    'X-Content-Type-Options': 'nosniff',
  }
  // A member's page is checked with the server each time it loads, so a reload takes a newly deployed version.
  if (kind === 'member') { headers['Referrer-Policy'] = 'same-origin'; headers['Cache-Control'] = 'no-cache' }
  else {
    // Codes and tokens travel in the fragment, which browsers never send; no-referrer and no-store keep the rest private.
    headers['Cache-Control'] = 'no-store'
    headers['Referrer-Policy'] = 'no-referrer'
  }
  return headers
}
