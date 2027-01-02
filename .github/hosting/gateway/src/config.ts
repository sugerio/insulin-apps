// Reads and checks the Worker's configuration once per isolate. Anything required that is missing or malformed makes
// the whole gateway answer 503 (index.ts): it fails closed and never guesses.
import type { Env } from './env.ts'
import { log } from './log.ts'
import { isNavIconName, type NavIconName } from './nav-icons.ts'
import { parseCertificates } from './sso/saml.ts'
import { cleanText, normalizeEmail, truncate } from './validate.ts'

/** One entry of an app's permission catalog (its package.json `insulin.permissions`, DESIGN.md §2.3). */
export interface Permission {
  key: string
  label: string
  description: string
  /** The least built-in role that has it. */
  role: 'ADMIN' | 'EDITOR' | 'VIEWER'
}

/** A level-2 entry of an app's navigation manifest (`insulin.navigation`, DESIGN.md §3.2). */
export interface NavigationChild {
  key: string
  label: string
  icon: NavIconName
  /** A path on the app's host, with an optional query; never one of the gateway's paths. */
  path: string
  /** The heading shown above it, or null. */
  group: string | null
  /** The least app role that sees it. */
  role: 'ADMIN' | 'EDITOR' | 'VIEWER'
  /** The most app role that sees it (ADMIN unless the item is for lesser roles only, such as a holder's own pages). */
  maxRole: 'ADMIN' | 'EDITOR' | 'VIEWER'
}

/** A level-1 entry of an app's navigation manifest. */
export interface NavigationItem extends NavigationChild {
  /**
   * `settings` for one of the app's own settings items, which Settings' level 2 lists first instead of level 1 (it has
   * no group and no children); null for an item of level 1.
   */
  section: 'settings' | null
  children: NavigationChild[]
}

export interface HostedApp {
  /** Subdomain and app directory name, e.g. `captable`. */
  name: string
  title: string
  summary: string
  /** Source code link (https), or null. */
  source: string | null
  /** `APP_<NAME>` */
  binding: string
  /** `<name>.<SITE_DOMAIN>` */
  host: string
  /** `insulin-apps-<name>`, sent as x-suger-app-id. */
  appId: string
  /** The service binding, or null when the app is not deployed yet (its host then answers 503). */
  service: Fetcher | null
  /** The app's permission catalog; empty when it has none (it then has no custom roles). */
  permissions: Permission[]
  /**
   * Paths people without an account use (an Esign recipient, say), or a member's one-time link for one file (Cap
   * Table's transfers), forwarded with no identity (DESIGN.md §8.1): the app authenticates them with its own codes.
   * Empty for most apps.
   */
  publicPaths: string[]
  /**
   * The path the gateway POSTs to every five minutes, with no identity (`x-suger-access-via: schedule`), so the app can
   * run its due work (DESIGN.md §8.5); null for an app that has none.
   */
  scheduled: string | null
  /**
   * The app's own page of settings for one OAuth client (DESIGN.md §5.3.1): the API access page links each live client
   * to `{path}/{service account id}?name={client name}` on the app's host, for the organization's owners and admins,
   * with the app's one line on what is set there (`description`); null for an app that has none.
   */
  clientSettings: { path: string; description: string | null } | null
  /**
   * The app's level 1 and its own settings items (DESIGN.md §3.2), which the gateway renders on the app's settings pages
   * so they read as part of the app; empty for an app without a manifest.
   */
  navigation: NavigationItem[]
  /**
   * A personal app (`insulin.personal`, DESIGN.md §2.6): each signed-in person uses it on their own, whatever their
   * organizations, and no organization's owners or admins manage it. It has no permission catalog, client settings
   * page, app grants or integrations, and its people's own AI agents and API clients only when it opts in
   * (`agentAccess`).
   */
  personal: boolean
  /**
   * A personal app that lets each person connect their own AI agents and use their own API clients
   * (`insulin.agentAccess`, DESIGN.md §2.6, §5.3.2): it enforces on its server what they may do, on `mcp` and `api`.
   * Read from the configuration at every step of their way in, so turning it off refuses every agent and client at once. Always false for an organization's app, whose agents need no flag.
   */
  agentAccess: boolean
  /**
   * The local part the app's mail is sent from (`insulin.mailSender`, DESIGN.md §8.2), at EMAIL_FROM's domain; null for
   * an app that sends from EMAIL_FROM. The deploy allows the address on the EMAIL binding.
   */
  mailSender: string | null
}

/**
 * The operator console at /super (DESIGN.md §11): the platform's own Google Workspace SAML app, the group whose members
 * may sign in, and the admins among them. Set together, or the console isn't there.
 */
export interface SuperConfig {
  idp: { entityId: string; ssoUrl: string; certificates: string[] }
  /**
   * The Google group the assertion's `groups` attribute must list, lower case: its name, which is what Google's group
   * membership mapping sends (not its address).
   */
  group: string
  /** Operators who may also suspend, disable, reinstate and create organizations: SUPER_ADMIN_EMAILS, lower case. */
  admins: ReadonlySet<string>
}

/** A read-only Cloudflare API token for the console's resource snapshot (DESIGN.md §11.5), with its account. */
export interface CloudflareConfig {
  accountId: string
  apiToken: string
}

export interface Config {
  domain: string
  /** `auth.<domain>`, where sign-in used to live: it now redirects every request to the apex. */
  authHost: string
  apps: HostedApp[]
  appsByHost: Map<string, HostedApp>
  google: { clientId: string; clientSecret: string } | null
  turnstile: { siteKey: string; secretKey: string }
  mailFrom: { email: string; name: string }
  /** SUPPORT_EMAIL, or null: the pages then point to the repository's issues. */
  supportEmail: string | null
  /**
   * ORG_REQUEST_EMAIL, or null: where requests for more organizations go (DESIGN.md §3.1). Without it, the page at the
   * limit points to the contact instead of offering the form.
   */
  orgRequestEmail: string | null
  /** `https://github.com/<owner>/<repo>/issues`, from the apps' source links, or null. */
  issuesUrl: string | null
  /** `https://github.com/<owner>/<repo>`, the repository those links point into, or null. */
  repositoryUrl: string | null
  /** SITE_ENV=test: capture mail in D1 and relax cookie rules on http://*.localhost. Never set by the deploy. */
  testMode: boolean
  /**
   * SITE_LOCAL_ORIGIN's scheme and port, or null: where the local stack listens, so that the tick reaches the apps at
   * the origin their other requests arrive at (scheduled.ts). Always null outside test mode.
   */
  localOrigin: LocalOrigin | null
  db: D1Database
  /** Null in test mode, where mail goes to the `mail_capture` table instead. */
  email: SendEmail | null
  rlAuth: RateLimit
  rlApp: RateLimit
  /** The stricter per-IP limit on requests to public paths that change something (anything but GET and HEAD). */
  rlPublic: RateLimit
  /** GATEWAY_SECRET_KEY's 32 bytes, or null: features that encrypt or derive secrets then say they aren't set up. */
  secretKey: Uint8Array | null
  /** The operator console, or null when it isn't configured (its paths are then 404). */
  super: SuperConfig | null
  /** The console's Cloudflare snapshot, or null when it isn't configured (the console says so). */
  cloudflare: CloudflareConfig | null
}

export type ConfigResult = { ok: true; config: Config } | { ok: false; problems: string[] }

/** The local stack's scheme and port (SITE_LOCAL_ORIGIN, local development and tests only). */
export interface LocalOrigin {
  scheme: 'http:' | 'https:'
  /** 1 to 65535, never empty: a default port, which URL drops (`:443`, `:80`), is refused, as is 0. */
  port: string
}

export const RESERVED_APP_NAMES = new Set([
  'auth', 'www', 'api', 'admin', 'app', 'apps', 'mail', 'email', 'cf-bounce', 'gateway', 'static', 'assets',
  'status', 'docs', 'help', 'support',
  // An app's secrets are named <APP>_*; these would collide with the platform's own settings (DESIGN.md §8.3).
  'cloudflare', 'google', 'turnstile', 'github', 'site', 'suger', 'super', 'actions', 'runner',
])

const DEFAULT_SENDER_NAME = 'Insulin Apps'
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export function isAppName(name: unknown): name is string {
  return typeof name === 'string' && /^(?:[a-z]|[a-z][a-z0-9-]{0,30}[a-z0-9])$/.test(name) && !RESERVED_APP_NAMES.has(name)
}

export function bindingName(app: string): string {
  return `APP_${app.toUpperCase().replaceAll('-', '_')}`
}

/** The variable that holds an app's entry: SITE_ plus its binding (SITE_APP_CAPTABLE). */
export function siteAppVariable(app: string): string {
  return `SITE_${bindingName(app)}`
}

const SITE_APP_VARIABLE = /^SITE_APP_[A-Z0-9_]+$/

/** `Name <address>` or a bare address. */
export function parseSender(input: unknown): { email: string; name: string } | null {
  if (typeof input !== 'string') return null
  const text = input.trim()
  const named = /^(.*?)\s*<([^<>\s]+)>$/.exec(text)
  const email = normalizeEmail(named ? named[2] : text)
  if (!email) return null
  const name = named ? cleanText(named[1]!.replace(/^"(.*)"$/, '$1')) : ''
  return { email, name: name || DEFAULT_SENDER_NAME }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * SITE_LOCAL_ORIGIN: exactly `http://<domain>:<port>` or `https://<domain>:<port>`, or null. The value must be what URL
 * makes of it, so a default port URL drops, a trailing slash, a path, a `?` or `#` (even empty), userinfo, another host
 * and any spelling URL rewrites are all refused.
 */
export function parseLocalOrigin(value: string, domain: string): LocalOrigin | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (value !== `${url.protocol}//${url.host}` || url.hostname !== domain || !/^[1-9][0-9]*$/.test(url.port)) return null
  return { scheme: url.protocol, port: url.port }
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

/** The GitHub repository the apps' source links point into. */
export function repositoryUrlFrom(apps: HostedApp[]): string | null {
  for (const app of apps) {
    if (!app.source) continue
    const url = new URL(app.source)
    const [owner, repo] = url.pathname.split('/').filter(Boolean)
    if (url.hostname === 'github.com' && owner && repo) return `https://github.com/${owner}/${repo}`
  }
  return null
}

/** The issue tracker of that repository. */
export function issuesUrlFrom(apps: HostedApp[]): string | null {
  const repository = repositoryUrlFrom(apps)
  return repository ? `${repository}/issues` : null
}

const PERMISSION_KEY = /^[a-z][a-z0-9_.-]{0,63}$/
const PERMISSION_LIMIT = 50
const PUBLIC_PATH_LIMIT = 10
// Never public: the gateway's own paths on an app host and the platform's routes inside the app.
const RESERVED_PREFIXES = ['/__insulin', '/settings', '/mcp', '/.well-known', '/api/__suger']

/**
 * Paths on an app host that belong to the gateway: the app's settings addresses (People, Integrations, API access and
 * Connect AI), which redirect to the same page on the apex (router.ts).
 */
export function isGatewayAppPath(path: string): boolean {
  return /^\/settings\/(?:users|integrations|api|connect-ai)(?:\/|$)/.test(path)
}

/**
 * Why an entry of `insulin.publicPaths` is refused, or null. The same rule as .github/scripts/list-apps.mjs: a path
 * starting with `/`, without `..`, a query or a fragment, that neither is nor covers the API as a whole or a reserved
 * path (compared without regard to case).
 */
export function publicPathProblem(entry: unknown): string | null {
  if (typeof entry !== 'string' || !entry.startsWith('/') || entry.length > 200) return 'must be a path starting with /'
  if (/[?#%\\\s]/.test(entry) || entry.includes('//') || entry.split('/').some((segment) => segment === '..' || segment === '.')) {
    return 'must not hold a query, a fragment, a percent sign, a backslash, whitespace, an empty or a dot segment'
  }
  const lower = entry.toLowerCase()
  const bare = lower.replace(/\/+$/, '')
  if (bare === '' || bare === '/api') return 'must not cover every path or the whole API'
  for (const reserved of RESERVED_PREFIXES) {
    const insideReserved = bare === reserved || bare.startsWith(`${reserved}/`)
    const coversReserved = reserved.startsWith(`${bare}/`)
    if (insideReserved || coversReserved) return `must not reach ${reserved}`
  }
  return null
}

export function parsePublicPaths(raw: unknown, where: string, problems: string[]): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > PUBLIC_PATH_LIMIT) {
    problems.push(`${where} (expected an array of at most ${PUBLIC_PATH_LIMIT})`)
    return []
  }
  const paths: string[] = []
  for (const [index, entry] of raw.entries()) {
    if (publicPathProblem(entry) || paths.includes(entry as string)) {
      problems.push(`${where}[${index}]`)
      continue
    }
    paths.push(entry as string)
  }
  return paths
}

/**
 * Why an app's `insulin.scheduled` is refused, or null. The same rule as .github/scripts/list-apps.mjs: one path under
 * `/api/`, passing the rules of a public path (publicPathProblem), without a trailing slash, and neither one of the
 * app's public paths nor under one (whatever reaches it must come from the gateway's own tick).
 */
export function scheduledProblem(entry: unknown, publicPaths: string[]): string | null {
  if (typeof entry !== 'string' || !entry.startsWith('/api/') || entry.endsWith('/')) return 'must be a path under /api/, without a trailing slash'
  const problem = publicPathProblem(entry)
  if (problem) return problem
  // Compared without regard to case, so no spelling of the path is public.
  if (isPublicPath({ publicPaths: publicPaths.map((path) => path.toLowerCase()) }, entry.toLowerCase())) {
    return 'must not be one of the app\'s public paths or under one'
  }
  return null
}

export function parseScheduled(raw: unknown, publicPaths: string[], where: string, problems: string[]): string | null {
  if (raw === undefined || raw === null) return null
  if (scheduledProblem(raw, publicPaths)) {
    problems.push(where)
    return null
  }
  return raw as string
}

/**
 * Whether a request path is one of the app's public paths: equal to an entry, below an entry that ends in `/`, or
 * below `entry/`. Never a reserved path, whatever its case, and never a path whose segments hide a dot segment or a
 * slash in their encoding (such a request falls through to the normal checks).
 */
export function isPublicPath(app: Pick<HostedApp, 'publicPaths'>, path: string): boolean {
  if (!app.publicPaths.length) return false
  const lower = path.toLowerCase()
  if (RESERVED_PREFIXES.some((reserved) => lower === reserved || lower.startsWith(`${reserved}/`))) return false
  const hidden = path.split('/').some((segment) => {
    if (!segment.includes('%')) return false
    try {
      const decoded = decodeURIComponent(segment)
      return decoded === '.' || decoded === '..' || /[/\\]/.test(decoded)
    } catch {
      return true
    }
  })
  if (hidden) return false
  return app.publicPaths.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry || path.startsWith(`${entry}/`)))
}

const NAVIGATION_LIMIT = 12
/** At most this many of an app's navigation items are its own settings items, as list-apps.mjs allows. */
const NAVIGATION_SETTINGS_LIMIT = 4
const NAVIGATION_SETTINGS_TOO_MANY = `must have at most ${NAVIGATION_SETTINGS_LIMIT} settings items (section "settings")`
const NAVIGATION_KEY = /^[a-z0-9-]{1,40}$/
const NAVIGATION_TEXT_MAX = 40
// The gateway's own paths on an app host: an app's navigation never links to them.
const NAVIGATION_RESERVED = ['/__insulin', '/settings', '/mcp', '/.well-known', '/api/__suger']

/**
 * Why a navigation item's `path` is refused, or null. The same rule as .github/scripts/list-apps.mjs: a path on the
 * app's own host, starting with a single `/`, at most 200 characters, without a backslash, whitespace, a control
 * character or a fragment; before its query, no percent sign, empty or dot segment; and not one of the gateway's paths,
 * compared without regard to case.
 */
export function navigationPathProblem(entry: unknown): string | null {
  if (typeof entry !== 'string' || !entry.startsWith('/') || entry.startsWith('//') || entry.length > 200) {
    return "must be a path on the app's host, starting with a single / (at most 200 characters)"
  }
  if (/[\\\s#\u0000-\u001f\u007f]/.test(entry)) return 'must not hold a backslash, whitespace, a control character or a fragment'
  const pathname = entry.split('?', 1)[0]!
  if (pathname.includes('%') || pathname.includes('//') || pathname.split('/').some((segment) => segment === '.' || segment === '..')) {
    return 'must not hold a percent sign, an empty or a dot segment before its query'
  }
  const bare = pathname.toLowerCase().replace(/\/+$/, '')
  for (const reserved of NAVIGATION_RESERVED) {
    if (bare === reserved || bare.startsWith(`${reserved}/`)) return `must not be one of the gateway's paths (${reserved})`
  }
  return null
}

/**
 * Why a navigation item's `section` is refused, or null. The same rule as .github/scripts/list-apps.mjs, word for word:
 * `section: "settings"` makes a level-1 item one of the app's own settings items, drawn first in Settings' level 2: it
 * has no children (an empty list is none) and no group (null is none). No other section exists, and a child has none.
 */
export function navigationSectionProblem(entry: Record<string, unknown>, level: 1 | 2): string | null {
  const { section, children, group } = entry
  if (section === undefined || section === null) return null
  if (level === 2) return 'must not have a section: only a level-1 item can be a settings item'
  if (section !== 'settings') return 'must have section "settings" or none'
  if (children !== undefined && !(Array.isArray(children) && children.length === 0)) return 'must not have children: a settings item is drawn in level 2'
  if (group !== undefined && group !== null) return 'must not have a group: a settings item is drawn in level 2'
  return null
}

/**
 * Why an app's `insulin.clientSettings` is refused, or null. The same rule as .github/scripts/list-apps.mjs: a page of
 * the app's that a navigation item could link to (navigationPathProblem), without a query or a trailing slash, outside
 * `/api/`, and neither one of the app's public paths nor under one: the people who open it are signed in.
 */
export function clientSettingsProblem(entry: unknown, publicPaths: string[]): string | null {
  const problem = navigationPathProblem(entry)
  if (problem) return problem
  const path = entry as string
  if (path.includes('?') || path.endsWith('/')) return 'must not hold a query or end with a slash'
  const lower = path.toLowerCase()
  if (lower === '/api' || lower.startsWith('/api/')) return 'must be a page, not under /api/'
  if (isPublicPath({ publicPaths: publicPaths.map((entry) => entry.toLowerCase()) }, lower)) return 'must not be one of the app\'s public paths or under one'
  return null
}

/** What the API access page says the app's settings for a client are for: plain text, 1 to 160 characters, or null. */
export function clientSettingsDescriptionProblem(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) return 'description must be 1 to 160 characters of plain text'
  return null
}

/** `insulin.clientSettings`: the page's path, or `{path, description?}`. */
function parseClientSettings(raw: unknown, publicPaths: string[], where: string, problems: string[]): HostedApp['clientSettings'] {
  if (raw === undefined || raw === null) return null
  const { path, description } = typeof raw === 'string' ? { path: raw, description: null } : raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as { path?: unknown; description?: unknown } : { path: undefined, description: undefined }
  if (clientSettingsProblem(path, publicPaths) || clientSettingsDescriptionProblem(description)) {
    problems.push(where)
    return null
  }
  return { path: path as string, description: typeof description === 'string' ? description.trim() : null }
}

function navigationText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text && text.length <= NAVIGATION_TEXT_MAX ? text : null
}

const ROLE_ORDER = ['VIEWER', 'EDITOR', 'ADMIN'] as const

function navigationChild(raw: unknown, keys: Set<string>): NavigationChild | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  const { key, icon, path } = item
  const role = item.role ?? 'VIEWER'
  const maxRole = item.maxRole ?? 'ADMIN'
  const label = navigationText(item.label)
  const group = item.group === undefined || item.group === null ? null : navigationText(item.group)
  if (typeof key !== 'string' || !NAVIGATION_KEY.test(key) || keys.has(key) || !label || !isNavIconName(icon)
    || navigationPathProblem(path) || (item.group !== undefined && item.group !== null && !group)
    || (role !== 'ADMIN' && role !== 'EDITOR' && role !== 'VIEWER') || (maxRole !== 'ADMIN' && maxRole !== 'EDITOR' && maxRole !== 'VIEWER')
    || ROLE_ORDER.indexOf(maxRole) < ROLE_ORDER.indexOf(role)) return null
  keys.add(key)
  return { key, label, icon, path: path as string, group, role, maxRole }
}

/**
 * An app's navigation manifest (DESIGN.md §3.2), as list-apps.mjs checked it: at most 12 items, each with at most 12
 * children that have no children of their own, and at most 4 of them the app's own settings items (`section`). A
 * malformed one is a configuration problem, like the other fields.
 */
export function parseNavigation(raw: unknown, where: string, problems: string[]): NavigationItem[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > NAVIGATION_LIMIT) {
    problems.push(`${where} (expected an array of at most ${NAVIGATION_LIMIT})`)
    return []
  }
  const keys = new Set<string>()
  const items: NavigationItem[] = []
  for (const [index, entry] of raw.entries()) {
    const item = navigationChild(entry, keys)
    if (!item) {
      problems.push(`${where}[${index}]`)
      continue
    }
    const fields = entry as Record<string, unknown>
    const sectionProblem = navigationSectionProblem(fields, 1)
    if (sectionProblem) {
      problems.push(`${where}[${index}] (${sectionProblem})`)
      continue
    }
    const children = fields.children ?? []
    if (!Array.isArray(children) || children.length > NAVIGATION_LIMIT) {
      problems.push(`${where}[${index}].children (expected an array of at most ${NAVIGATION_LIMIT})`)
      continue
    }
    const parsed: NavigationChild[] = []
    for (const [childIndex, child] of children.entries()) {
      const nested = typeof child === 'object' && child !== null && 'children' in child
      const value = nested ? null : navigationChild(child, keys)
      // After the fields, as list-apps.mjs checks them: a child has no section.
      const sectioned = value ? navigationSectionProblem(child as Record<string, unknown>, 2) : null
      if (value && !sectioned) parsed.push(value)
      else problems.push(`${where}[${index}].children[${childIndex}]${sectioned ? ` (${sectioned})` : ''}`)
    }
    items.push({ ...item, section: fields.section === 'settings' ? 'settings' : null, children: parsed })
  }
  if (items.filter((item) => item.section === 'settings').length > NAVIGATION_SETTINGS_LIMIT) problems.push(`${where} (${NAVIGATION_SETTINGS_TOO_MANY})`)
  return items
}

/** An app's permission catalog; a malformed one is a configuration problem (custom roles would mean the wrong thing). */
export function parsePermissions(raw: unknown, where: string, problems: string[]): Permission[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > PERMISSION_LIMIT) {
    problems.push(`${where} (expected an array of at most ${PERMISSION_LIMIT})`)
    return []
  }
  const permissions: Permission[] = []
  for (const [index, entry] of raw.entries()) {
    const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const key = item.key
    const role = item.role
    const label = truncate(cleanText(item.label), 80)
    if (typeof key !== 'string' || !PERMISSION_KEY.test(key) || permissions.some((permission) => permission.key === key)
      || (role !== 'ADMIN' && role !== 'EDITOR' && role !== 'VIEWER') || !label) {
      problems.push(`${where}[${index}]`)
      continue
    }
    permissions.push({ key, label, description: truncate(cleanText(item.description), 300), role })
  }
  return permissions
}

/** GATEWAY_SECRET_KEY: base64 of exactly 32 bytes. */
export function parseSecretKey(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const bytes = Uint8Array.from(atob(value.trim()), (char) => char.charCodeAt(0))
    return bytes.length === 32 ? bytes : null
  } catch {
    return null
  }
}

/**
 * The operator console's settings (DESIGN.md §11): all four SAML and group settings, or none. Set in part, or with a
 * value that can't be used, the console stays off and the names are logged; the rest of the site is unaffected, since
 * nothing a customer uses depends on it. SUPER_ADMIN_EMAILS is a list of addresses (commas or whitespace); an entry
 * that isn't one is ignored and logged.
 */
export function readSuperConfig(env: Env): SuperConfig | null {
  const entityId = text(env.SUPER_SAML_IDP_ENTITY_ID)
  const ssoUrl = httpsUrl(text(env.SUPER_SAML_IDP_SSO_URL))
  const certificates = parseCertificates(text(env.SUPER_SAML_IDP_CERT))
  // A group's name as Google sends it, compared without regard to case (super/auth.ts).
  const group = truncate(cleanText(env.SUPER_GOOGLE_GROUP), 200).toLowerCase()
  const given = [env.SUPER_SAML_IDP_ENTITY_ID, env.SUPER_SAML_IDP_SSO_URL, env.SUPER_SAML_IDP_CERT, env.SUPER_GOOGLE_GROUP].some((value) => text(value))
  if (!given) return null
  const problems = [
    entityId && entityId.length <= 1024 ? null : 'SUPER_SAML_IDP_ENTITY_ID',
    ssoUrl ? null : 'SUPER_SAML_IDP_SSO_URL',
    certificates ? null : 'SUPER_SAML_IDP_CERT',
    group ? null : 'SUPER_GOOGLE_GROUP',
  ].filter((name): name is string => name !== null)
  if (problems.length) {
    log('config_super_off', { problems: problems.join(', ') })
    return null
  }
  const admins = new Set<string>()
  for (const entry of text(env.SUPER_ADMIN_EMAILS).split(/[\s,]+/).filter(Boolean)) {
    const email = normalizeEmail(entry)
    if (email) admins.add(email)
    else log('config_super_admin_ignored')
  }
  return { idp: { entityId, ssoUrl: ssoUrl!, certificates: certificates! }, group, admins }
}

/** The console's Cloudflare token and account: both, or neither (set in part, it is off and logged). */
export function readCloudflareConfig(env: Env): CloudflareConfig | null {
  const accountId = text(env.SUPER_CLOUDFLARE_ACCOUNT_ID).toLowerCase()
  const apiToken = text(env.SUPER_CLOUDFLARE_API_TOKEN)
  if (!accountId && !apiToken) return null
  if (!/^[0-9a-f]{32}$/.test(accountId) || !/^[\x21-\x7e]{20,200}$/.test(apiToken)) {
    log('config_cloudflare_off')
    return null
  }
  return { accountId, apiToken }
}

function hasMethod(value: unknown, method: string): boolean {
  return typeof value === 'object' && value !== null && typeof (value as Record<string, unknown>)[method] === 'function'
}

/**
 * The hosted apps, one SITE_APP_<NAME> variable each, in the order of their names. An entry that isn't valid JSON or
 * an object, or whose name isn't the one its variable is for, fails the config closed, like every other field.
 */
function parseApps(env: Env, domain: string, problems: string[]): HostedApp[] {
  const entries: { variable: string; item: Record<string, unknown> }[] = []
  for (const variable of Object.keys(env).filter((key) => SITE_APP_VARIABLE.test(key)).sort()) {
    let raw = env[variable as `SITE_APP_${string}`]
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw)
      } catch {
        problems.push(`${variable} (not valid JSON)`)
        continue
      }
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      problems.push(`${variable} (expected a JSON object)`)
      continue
    }
    entries.push({ variable, item: raw as Record<string, unknown> })
  }
  const apps: HostedApp[] = []
  for (const { variable, item } of entries.sort((a, b) => String(a.item.name).localeCompare(String(b.item.name)))) {
    const name = item.name
    if (!isAppName(name)) {
      problems.push(`${variable}.name`)
      continue
    }
    if (siteAppVariable(name) !== variable) {
      problems.push(`${variable}.name (expected the app of ${variable}, not ${name})`)
      continue
    }
    const binding = bindingName(name)
    if (item.binding !== undefined && item.binding !== binding) {
      problems.push(`${variable}.binding (expected ${binding})`)
      continue
    }
    const service = env[binding as `APP_${string}`]
    if (!hasMethod(service, 'fetch')) log('config_app_binding_missing', { app: name, binding })
    const publicPaths = parsePublicPaths(item.publicPaths, `${variable}.publicPaths`, problems)
    const personal = parsePersonal(item, variable, problems)
    const agentAccess = parseAgentAccess(item, personal, variable, problems)
    apps.push({
      name,
      title: truncate(cleanText(item.title), 80) || name,
      summary: truncate(cleanText(item.summary), 300),
      source: httpsUrl(item.source),
      binding,
      host: `${name}.${domain}`,
      appId: `insulin-apps-${name}`,
      service: hasMethod(service, 'fetch') ? (service as Fetcher) : null,
      permissions: parsePermissions(item.permissions, `${variable}.permissions`, problems),
      publicPaths,
      scheduled: parseScheduled(item.scheduled, publicPaths, `${variable}.scheduled`, problems),
      clientSettings: parseClientSettings(item.clientSettings, publicPaths, `${variable}.clientSettings`, problems),
      navigation: parseNavigation(item.navigation, `${variable}.navigation`, problems),
      personal,
      agentAccess,
      mailSender: parseMailSender(item.mailSender, `${variable}.mailSender`, problems),
    })
  }
  return apps
}

/** `mailSender`: 1 to 64 lowercase letters, digits or hyphens, or left out. Anything else fails the config closed. */
function parseMailSender(value: unknown, field: string, problems: string[]): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value)) return value
  problems.push(`${field} (1 to 64 lowercase letters, digits or hyphens)`)
  return null
}

/**
 * `personal`: true for a personal app (DESIGN.md §2.6), false when left out. A personal app is nobody's organization's,
 * so a permission catalog (custom roles) has nothing to apply to, and its API clients are each person's own, with no
 * page of settings in the app for an OAuth client (clientSettings): either fails the config closed, like a value that
 * isn't a boolean.
 */
function parsePersonal(item: Record<string, unknown>, variable: string, problems: string[]): boolean {
  if (item.personal === undefined || item.personal === false) return false
  if (item.personal !== true) {
    problems.push(`${variable}.personal (expected true or false)`)
    return false
  }
  const empty = (value: unknown) => value === undefined || value === null || (Array.isArray(value) && value.length === 0)
  if (!empty(item.permissions)) problems.push(`${variable}.permissions (a personal app has no custom roles)`)
  if (!empty(item.clientSettings)) problems.push(`${variable}.clientSettings (a personal app's API clients are the person's own and have no app settings page)`)
  return true
}

/**
 * `agentAccess`: true for a personal app that lets people connect their own AI agents (DESIGN.md §2.6), false when
 * left out. Anything but a boolean, or true on an organization's app (whose agents need no flag, so the field would mean
 * two things), fails the config closed, as the manifest's validators refuse it (.github/scripts/list-apps.mjs).
 */
function parseAgentAccess(item: Record<string, unknown>, personal: boolean, variable: string, problems: string[]): boolean {
  if (item.agentAccess === undefined || item.agentAccess === false) return false
  if (item.agentAccess !== true) {
    problems.push(`${variable}.agentAccess (expected true or false)`)
    return false
  }
  if (!personal) {
    problems.push(`${variable}.agentAccess (only a personal app declares it)`)
    return false
  }
  return true
}

export function readConfig(env: Env): ConfigResult {
  const problems: string[] = []

  const domain = text(env.SITE_DOMAIN).toLowerCase()
  if (!HOSTNAME.test(domain)) problems.push('SITE_DOMAIN')

  // Test mode captures mail, skips Turnstile's hostname check and relaxes cookies, so it is refused anywhere but a
  // local development domain: a stray SITE_ENV (a leftover secret, say) on a real domain fails closed.
  const siteEnv = text(env.SITE_ENV)
  const testMode = siteEnv === 'test' && domain.endsWith('.localhost')
  if (siteEnv && !testMode) problems.push('SITE_ENV (only "test", and only with a .localhost SITE_DOMAIN)')
  // The local stack's own origin (startDev sets it), which the tick reaches the apps at. It is never used outside test
  // mode: a stray value is ignored and logged by name, so it can't take the site down or change its URLs.
  const rawLocalOrigin: unknown = env.SITE_LOCAL_ORIGIN
  const localOriginSet = rawLocalOrigin != null && (typeof rawLocalOrigin !== 'string' || rawLocalOrigin.trim() !== '')
  let localOrigin: LocalOrigin | null = null
  if (localOriginSet && !testMode) log('config_local_origin_ignored')
  else if (localOriginSet) {
    localOrigin = typeof rawLocalOrigin === 'string' ? parseLocalOrigin(rawLocalOrigin, domain) : null
    if (!localOrigin) problems.push('SITE_LOCAL_ORIGIN (only http:// or https://, SITE_DOMAIN and a port)')
  }
  const apps = HOSTNAME.test(domain) ? parseApps(env, domain, problems) : []

  const googleClientId = text(env.GOOGLE_CLIENT_ID)
  const googleClientSecret = text(env.GOOGLE_CLIENT_SECRET)
  if (googleClientId && !googleClientSecret) problems.push('GOOGLE_CLIENT_SECRET (required when GOOGLE_CLIENT_ID is set)')

  const siteKey = text(env.TURNSTILE_SITE_KEY)
  const secretKey = text(env.TURNSTILE_SECRET_KEY)
  if (!siteKey) problems.push('TURNSTILE_SITE_KEY')
  if (!secretKey) problems.push('TURNSTILE_SECRET_KEY')

  const mailFrom = parseSender(env.EMAIL_FROM)
  if (!mailFrom) problems.push('EMAIL_FROM')

  // Optional: an unusable value is ignored (and logged) rather than taking the site down.
  const supportEmail = text(env.SUPPORT_EMAIL) ? normalizeEmail(env.SUPPORT_EMAIL) : null
  if (text(env.SUPPORT_EMAIL) && !supportEmail) log('config_support_email_ignored')
  const orgRequestEmail = text(env.ORG_REQUEST_EMAIL) ? normalizeEmail(env.ORG_REQUEST_EMAIL) : null
  if (text(env.ORG_REQUEST_EMAIL) && !orgRequestEmail) log('config_org_request_email_ignored')

  if (!hasMethod(env.DB, 'prepare')) problems.push('DB')
  if (!testMode && !hasMethod(env.EMAIL, 'send')) problems.push('EMAIL')
  if (!hasMethod(env.RL_AUTH, 'limit')) problems.push('RL_AUTH')
  if (!hasMethod(env.RL_APP, 'limit')) problems.push('RL_APP')
  if (!hasMethod(env.RL_PUBLIC, 'limit')) problems.push('RL_PUBLIC')

  // Optional, but a value that is set must be usable: a wrong key would encrypt with something nobody can recover.
  const gatewayKey = parseSecretKey(env.GATEWAY_SECRET_KEY)
  if (text(env.GATEWAY_SECRET_KEY) && !gatewayKey) problems.push('GATEWAY_SECRET_KEY (base64 of 32 bytes)')

  if (problems.length || !mailFrom) return { ok: false, problems }
  return {
    ok: true,
    config: {
      domain,
      authHost: `auth.${domain}`,
      apps,
      appsByHost: new Map(apps.map((app) => [app.host, app])),
      google: googleClientId ? { clientId: googleClientId, clientSecret: googleClientSecret } : null,
      turnstile: { siteKey, secretKey },
      mailFrom,
      supportEmail,
      orgRequestEmail,
      issuesUrl: issuesUrlFrom(apps),
      repositoryUrl: repositoryUrlFrom(apps),
      testMode,
      localOrigin,
      db: env.DB!,
      email: testMode ? null : env.EMAIL!,
      rlAuth: env.RL_AUTH!,
      rlApp: env.RL_APP!,
      rlPublic: env.RL_PUBLIC!,
      secretKey: gatewayKey,
      super: readSuperConfig(env),
      cloudflare: readCloudflareConfig(env),
    },
  }
}

const cache = new WeakMap<object, ConfigResult>()

/** The configuration for this isolate's env, read once; problems are logged once, by name only. */
export function loadConfig(env: Env): ConfigResult {
  let result = cache.get(env)
  if (!result) {
    result = readConfig(env)
    cache.set(env, result)
    if (!result.ok) log('config_invalid', { problems: result.problems.join(', ') })
  }
  return result
}
