#!/usr/bin/env node
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { limitsProblems } from '../hosting/gateway/scripts/limits-catalog.mjs'

export const APP_NAME_PATTERN = /^(?:[a-z]|[a-z][a-z0-9-]{0,30}[a-z0-9])$/
export const RESERVED_APP_NAMES = new Set([
  'auth',
  'www',
  'api',
  'admin',
  'app',
  'apps',
  'mail',
  'email',
  'cf-bounce',
  'gateway',
  'static',
  'assets',
  'status',
  'docs',
  'help',
  'support',
  // An app's secrets are named <APP>_*; these would collide with the platform's own settings (DESIGN.md §8.3).
  'cloudflare',
  'google',
  'turnstile',
  'github',
  'site',
  'suger',
  'super',
  'actions',
  'runner',
])

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Discover publishable apps at the top level of a repository. */
export async function listApps(root = repositoryRoot) {
  const entries = await readdir(root, { withFileTypes: true })
  const apps = []

  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory()) continue
    const directory = join(root, entry.name)
    let packageText
    try {
      packageText = await readFile(join(directory, 'package.json'), 'utf8')
      await readFile(join(directory, 'src', 'api.ts'))
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue
      throw error
    }

    validateAppName(entry.name)

    let manifest
    try {
      manifest = JSON.parse(packageText)
    } catch {
      throw new Error(`App ${JSON.stringify(entry.name)} has an invalid package.json`)
    }

    const title = typeof manifest.displayName === 'string' && manifest.displayName.trim() ? manifest.displayName.trim() : entry.name
    const summary = typeof manifest.description === 'string' ? manifest.description.trim() : ''
    const permissions = readPermissions(entry.name, manifest.insulin?.permissions)
    const publicPaths = readPublicPaths(entry.name, manifest.insulin?.publicPaths)
    const scheduled = readScheduled(entry.name, manifest.insulin?.scheduled, publicPaths)
    const clientSettings = readClientSettings(entry.name, manifest.insulin?.clientSettings, publicPaths)
    const secrets = readSecretNames(entry.name, manifest.insulin?.secrets)
    const credentialKey = readCredentialKey(entry.name, manifest.insulin?.credentialKey, secrets)
    const mailSender = readMailSender(entry.name, manifest.insulin?.mailSender)
    const navigation = readNavigation(entry.name, manifest.insulin?.navigation)
    const { engine, engineApi } = readEngine(entry.name, manifest.insulin?.engine, manifest.insulin?.engineApi)
    const limits = readLimits(entry.name, manifest.insulin?.limits)
    // Not sent to the gateway, but refused here as check-insulin-app.mjs refuses it, so a release can't carry a
    // malformed allowance either.
    readStorage(entry.name, manifest.insulin?.storage)
    const personal = readPersonal(entry.name, manifest.insulin?.personal, { permissions, clientSettings, limits })
    const agentAccess = readAgentAccess(entry.name, manifest.insulin?.agentAccess, { personal })
    apps.push({ name: entry.name, title, summary, permissions, publicPaths, scheduled, clientSettings, navigation, secrets, credentialKey, mailSender, engine, engineApi, limits, personal, agentAccess })
  }

  checkSecretNamespaces(apps)
  checkMailSenders(apps)
  return apps
}

/**
 * Settings and secrets the platform's own workflows use: never an app's, whatever its name (the reserved app names
 * already keep app prefixes off them; this is the second lock).
 */
export const PLATFORM_SETTING_NAMES = new Set([
  'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TURNSTILE_SITE_KEY',
  'TURNSTILE_SECRET_KEY', 'EMAIL_FROM', 'SUPPORT_EMAIL', 'ORG_REQUEST_EMAIL', 'SITE_DOMAIN', 'GATEWAY_SECRET_KEY',
  'GITHUB_TOKEN',
])
// The operator console's settings are all SUPER_* (DESIGN.md §11), so no app is named `super` either.
const PLATFORM_SETTING_PREFIXES = ['SUGER_', 'SUPER_', 'GITHUB_', 'ACTIONS_', 'RUNNER_']

/**
 * One app's secret names never fall in another app's namespace: `esign` may not declare `ESIGN_PRO_KEY` when an app
 * `esign-pro` exists, since that name is the longer prefix's.
 */
export function checkSecretNamespaces(apps) {
  for (const app of apps) {
    for (const [field, name] of [...(app.secrets ?? []).map((name) => ['insulin.secrets', name]), ...(app.credentialKey ? [['insulin.credentialKey', app.credentialKey]] : [])]) {
      const owner = apps.filter((other) => other !== app && name.startsWith(secretPrefix(other.name)) && secretPrefix(other.name).length > secretPrefix(app.name).length)[0]
      if (owner) throw new Error(`App ${JSON.stringify(app.name)}: ${field} name ${name} belongs to app ${JSON.stringify(owner.name)}`)
    }
  }
}

/** No two apps send from the same address: each `insulin.mailSender` is one app's alone. */
export function checkMailSenders(apps) {
  const owners = new Map()
  for (const app of apps) {
    if (!app.mailSender) continue
    const owner = owners.get(app.mailSender)
    if (owner) throw new Error(`App ${JSON.stringify(app.name)}: insulin.mailSender ${JSON.stringify(app.mailSender)} is already app ${JSON.stringify(owner)}'s`)
    owners.set(app.mailSender, app.name)
  }
}

/**
 * Whether the app is personal, `insulin.personal` in its package.json (.github/hosting/DESIGN.md §2.6): each signed-in
 * person uses it on their own, whatever their organizations. Such an app belongs to no organization, so it declares no
 * permission catalog (custom roles), page of settings for OAuth clients (its API clients are each person's own) or
 * limits (set per organization).
 * The gateway checks it again and refuses to start otherwise.
 */
export function readPersonal(app, raw, { permissions = [], clientSettings = null, limits = [] } = {}) {
  if (raw === undefined || raw === false) return false
  if (raw !== true) throw new Error(`App ${JSON.stringify(app)}: insulin.personal must be true or false`)
  if (permissions.length) throw new Error(`App ${JSON.stringify(app)}: a personal app declares no insulin.permissions (it has no custom roles)`)
  if (clientSettings) throw new Error(`App ${JSON.stringify(app)}: a personal app declares no insulin.clientSettings (a personal app's API clients are the person's own and have no app settings page)`)
  if (limits.length) throw new Error(`App ${JSON.stringify(app)}: a personal app declares no insulin.limits (limits are set per organization)`)
  return true
}

/**
 * Whether a personal app lets each person connect their own AI agents, `insulin.agentAccess` in its package.json
 * (.github/hosting/DESIGN.md §2.6): off when absent or false. Only a personal app declares it: an organization's app
 * always has AI agents (§5.2), so the field never means two things. The gateway checks it again and refuses to start
 * otherwise.
 */
export function readAgentAccess(app, raw, { personal = false } = {}) {
  if (raw === undefined || raw === false) return false
  if (raw !== true) throw new Error(`App ${JSON.stringify(app)}: insulin.agentAccess must be true or false`)
  if (!personal) throw new Error(`App ${JSON.stringify(app)}: agentAccess is for a personal app; an organization's app always has AI agents`)
  return true
}

const PERMISSION_KEY = /^[a-z][a-z0-9_.-]{0,63}$/
const PERMISSION_ROLES = new Set(['ADMIN', 'EDITOR', 'VIEWER'])

/**
 * An app's permission catalog, `insulin.permissions` in its package.json (.github/hosting/DESIGN.md §2.3): at most 50
 * entries of { key, label, description?, role }, where `role` is the least built-in role that has the permission. The
 * gateway checks it again and refuses to start with a malformed one, so a mistake fails here, before a deploy.
 */
export function readPermissions(app, raw) {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 50) throw new Error(`App ${JSON.stringify(app)}: insulin.permissions must be an array of at most 50`)
  const keys = new Set()
  return raw.map((entry, index) => {
    const where = `App ${JSON.stringify(app)}: insulin.permissions[${index}]`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${where} must be an object`)
    const { key, label, description = '', role } = entry
    if (typeof key !== 'string' || !PERMISSION_KEY.test(key)) throw new Error(`${where}.key must match ${PERMISSION_KEY.source}`)
    if (keys.has(key)) throw new Error(`${where}.key ${JSON.stringify(key)} is listed twice`)
    keys.add(key)
    if (typeof label !== 'string' || !label.trim() || label.length > 80) throw new Error(`${where}.label must be 1-80 characters`)
    if (typeof description !== 'string' || description.length > 300) throw new Error(`${where}.description must be at most 300 characters`)
    if (!PERMISSION_ROLES.has(role)) throw new Error(`${where}.role must be ADMIN, EDITOR or VIEWER`)
    return { key, label: label.trim(), description: description.trim(), role }
  })
}

// Never public: the gateway's own paths on an app host and the platform's routes inside the app (DESIGN.md §8.1).
const RESERVED_PREFIXES = ['/__insulin', '/settings', '/mcp', '/.well-known', '/api/__suger']

/**
 * Why an entry of `insulin.publicPaths` is refused, or null: a path starting with `/`, without `..`, a query or a
 * fragment, that neither is nor covers the API as a whole or a reserved path (compared without regard to case). The
 * gateway applies the same rule (publicPathProblem in its src/config.ts) and refuses to start otherwise.
 */
export function publicPathProblem(entry) {
  if (typeof entry !== 'string' || !entry.startsWith('/') || entry.length > 200) return 'must be a path starting with /'
  if (/[?#%\\\s]/.test(entry) || entry.includes('//') || entry.split('/').some((segment) => segment === '..' || segment === '.')) {
    return 'must not hold a query, a fragment, a percent sign, a backslash, whitespace, an empty or a dot segment'
  }
  const bare = entry.toLowerCase().replace(/\/+$/, '')
  if (bare === '' || bare === '/api') return 'must not cover every path or the whole API'
  for (const reserved of RESERVED_PREFIXES) {
    if (bare === reserved || bare.startsWith(`${reserved}/`) || reserved.startsWith(`${bare}/`)) return `must not reach ${reserved}`
  }
  return null
}

/**
 * The paths an app opens to people without an account, or for a member's one-time file link, `insulin.publicPaths` in
 * its package.json (DESIGN.md §8.1): at most 10, each passing `publicPathProblem`. The gateway forwards them with no
 * identity at all.
 */
export function readPublicPaths(app, raw) {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 10) throw new Error(`App ${JSON.stringify(app)}: insulin.publicPaths must be an array of at most 10`)
  const seen = new Set()
  return raw.map((entry, index) => {
    const problem = publicPathProblem(entry)
    if (problem) throw new Error(`App ${JSON.stringify(app)}: insulin.publicPaths[${index}] ${problem}`)
    if (seen.has(entry)) throw new Error(`App ${JSON.stringify(app)}: insulin.publicPaths[${index}] is listed twice`)
    seen.add(entry)
    return entry
  })
}

/**
 * Why an app's `insulin.scheduled` is refused, or null: one path under `/api/`, passing `publicPathProblem`, without a
 * trailing slash, and neither one of the app's public paths nor under one, compared without regard to case. The
 * gateway applies the same rule (scheduledProblem in its src/config.ts) and refuses to start otherwise.
 */
export function scheduledProblem(entry, publicPaths = []) {
  if (typeof entry !== 'string' || !entry.startsWith('/api/') || entry.endsWith('/')) return 'must be a path under /api/, without a trailing slash'
  const problem = publicPathProblem(entry)
  if (problem) return problem
  const path = entry.toLowerCase()
  const covered = publicPaths.some((raw) => {
    const publicPath = raw.toLowerCase()
    return publicPath.endsWith('/') ? path.startsWith(publicPath) : path === publicPath || path.startsWith(`${publicPath}/`)
  })
  return covered ? "must not be one of the app's public paths or under one" : null
}

/**
 * The path the gateway POSTs to every five minutes with no identity (`x-suger-access-via: schedule`), so the app can
 * run its due work: `insulin.scheduled` in its package.json (DESIGN.md §8.5), or null when it has none.
 */
export function readScheduled(app, raw, publicPaths = []) {
  if (raw === undefined || raw === null) return null
  const problem = scheduledProblem(raw, publicPaths)
  if (problem) throw new Error(`App ${JSON.stringify(app)}: insulin.scheduled ${problem}`)
  return raw
}

/**
 * Why `insulin.clientSettings` is refused, or null: the app's own page of settings for one OAuth client, which the API
 * access page links each client to (`{path}/{service account id}?name=…`, DESIGN.md §5.3.1). A page a navigation item
 * could link to (navigationPathProblem), without a query or a trailing slash, outside `/api/`, and never public. The
 * gateway's config.ts keeps the same rule.
 */
export function clientSettingsProblem(entry, publicPaths = []) {
  const problem = navigationPathProblem(entry)
  if (problem) return problem
  if (entry.includes('?') || entry.endsWith('/')) return 'must not hold a query or end with a slash'
  const lower = entry.toLowerCase()
  if (lower === '/api' || lower.startsWith('/api/')) return 'must be a page, not under /api/'
  if (publicPaths.some((path) => {
    const publicPath = path.toLowerCase()
    return publicPath.endsWith('/') ? lower.startsWith(publicPath) : lower === publicPath || lower.startsWith(`${publicPath}/`)
  })) return "must not be one of the app's public paths or under one"
  return null
}

/**
 * The app's page of settings for each OAuth client (`insulin.clientSettings`): its path, or `{path, description?}` with
 * one line, 1 to 160 characters of plain text, the API access page shows beside the link. As `{path, description}`
 * (description null when there is none), or null when it has none. The gateway's config.ts keeps the same rule.
 */
export function readClientSettings(app, raw, publicPaths = []) {
  if (raw === undefined || raw === null) return null
  const at = `App ${JSON.stringify(app)}: insulin.clientSettings`
  const { path, description, ...rest } = typeof raw === 'string' ? { path: raw } : raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { path: raw }
  if (Object.keys(rest).length) throw new Error(`${at} has unknown fields (${Object.keys(rest).join(', ')}): path and description only`)
  const problem = clientSettingsProblem(path, publicPaths)
  if (problem) throw new Error(`${at} ${problem}`)
  if (description !== undefined && (typeof description !== 'string' || !description.trim() || description.length > 160 || /[\u0000-\u001f\u007f]/.test(description))) {
    throw new Error(`${at}.description must be 1 to 160 characters of plain text`)
  }
  return { path, description: description === undefined ? null : description.trim() }
}

/**
 * The Lucide icons an app's navigation may name (DESIGN.md §3.2). The gateway bundles exactly these (its
 * src/nav-icons.ts lists the same names, and a test keeps the two in step), so an app's level 1 looks the same on the
 * gateway's settings pages as in the app. `home` and `check-circle` are Lucide's older names for `house` and
 * `circle-check`; both spellings are accepted.
 */
export const NAVIGATION_ICONS = Object.freeze([
  'activity', 'archive', 'award', 'banknote', 'bell', 'book-open', 'bot', 'briefcase', 'building', 'calendar',
  'chart-bar', 'chart-pie', 'check-circle', 'circle-check', 'clipboard-list', 'clock', 'download', 'file-pen',
  'file-text', 'files', 'folder', 'gauge', 'heart', 'history', 'home', 'house', 'inbox', 'key', 'landmark', 'layers',
  'layout-dashboard', 'layout-grid', 'list', 'mail', 'percent', 'plug', 'receipt', 'scale', 'search', 'send',
  'settings', 'shield', 'signature', 'table', 'trending-up', 'upload', 'user', 'users', 'wallet',
])
const NAVIGATION_ICON_SET = new Set(NAVIGATION_ICONS)
/** At most this many items, and this many children per item. */
export const NAVIGATION_LIMIT = 12
const NAVIGATION_KEY = /^[a-z0-9-]{1,40}$/
const NAVIGATION_TEXT_MAX = 40
const NAVIGATION_ROLE_ORDER = ['VIEWER', 'EDITOR', 'ADMIN']
const NAVIGATION_ROLES = new Set(NAVIGATION_ROLE_ORDER)
const NAVIGATION_FIELDS = new Set(['key', 'label', 'icon', 'path', 'group', 'role', 'maxRole', 'section', 'children'])
// The gateway's own paths on an app host (DESIGN.md §1, §3.2): an app's navigation never links to them.
const NAVIGATION_RESERVED = ['/__insulin', '/settings', '/mcp', '/.well-known', '/api/__suger']

/**
 * Why a navigation item's `path` is refused, or null: a path on the app's own host, starting with a single `/`, at
 * most 200 characters, without a backslash, whitespace, a control character or a fragment; before its query (which
 * may hold anything else), no percent sign, empty or dot segment; and not one of the gateway's paths, compared without
 * regard to case. The gateway applies the same rule (navigationPathProblem in its src/config.ts).
 */
export function navigationPathProblem(entry) {
  if (typeof entry !== 'string' || !entry.startsWith('/') || entry.startsWith('//') || entry.length > 200) {
    return "must be a path on the app's host, starting with a single / (at most 200 characters)"
  }
  if (/[\\\s#\u0000-\u001f\u007f]/.test(entry)) return 'must not hold a backslash, whitespace, a control character or a fragment'
  const pathname = entry.split('?', 1)[0]
  if (pathname.includes('%') || pathname.includes('//') || pathname.split('/').some((segment) => segment === '.' || segment === '..')) {
    return 'must not hold a percent sign, an empty or a dot segment before its query'
  }
  const bare = pathname.toLowerCase().replace(/\/+$/, '')
  for (const reserved of NAVIGATION_RESERVED) {
    if (bare === reserved || bare.startsWith(`${reserved}/`)) return `must not be one of the gateway's paths (${reserved})`
  }
  return null
}

/** At most this many of an app's navigation items are its own settings items (`section: "settings"`). */
export const NAVIGATION_SETTINGS_LIMIT = 4
/** Why an app's navigation holds too many settings items. The gateway's config.ts gives the same reason. */
export const NAVIGATION_SETTINGS_TOO_MANY = `must have at most ${NAVIGATION_SETTINGS_LIMIT} settings items (section "settings")`

/**
 * Why a navigation item's `section` is refused, or null (DESIGN.md §3.2). `section: "settings"` makes a level-1 item one
 * of the app's own settings items, drawn first in Settings' level 2 instead of in level 1: it has no children (an empty
 * list, as readNavigation writes it, is none) and no group (null is none). No other section exists, and a child has
 * none. The gateway's config.ts applies the same rule, word for word.
 */
export function navigationSectionProblem(entry, level) {
  const { section, children, group } = entry
  if (section === undefined || section === null) return null
  if (level === 2) return 'must not have a section: only a level-1 item can be a settings item'
  if (section !== 'settings') return 'must have section "settings" or none'
  if (children !== undefined && !(Array.isArray(children) && children.length === 0)) return 'must not have children: a settings item is drawn in level 2'
  if (group !== undefined && group !== null) return 'must not have a group: a settings item is drawn in level 2'
  return null
}

function navigationItem(app, entry, where, keys, level) {
  const at = `App ${JSON.stringify(app)}: ${where}`
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${at} must be an object`)
  if (level === 2 && 'children' in entry) throw new Error(`${at} must not have children: the navigation has two levels`)
  for (const field of Object.keys(entry)) {
    if (!NAVIGATION_FIELDS.has(field)) throw new Error(`${at}.${field} is not a navigation field (key, label, icon, path, group, role, maxRole, section, children)`)
  }
  const { key, label, icon, path, group, role = 'VIEWER', maxRole = 'ADMIN', children } = entry
  if (typeof key !== 'string' || !NAVIGATION_KEY.test(key)) throw new Error(`${at}.key must match ${NAVIGATION_KEY.source}`)
  if (keys.has(key)) throw new Error(`${at}.key ${JSON.stringify(key)} is listed twice`)
  keys.add(key)
  if (typeof label !== 'string' || !label.trim() || label.trim().length > NAVIGATION_TEXT_MAX) {
    throw new Error(`${at}.label must be 1-${NAVIGATION_TEXT_MAX} characters`)
  }
  if (typeof icon !== 'string' || !NAVIGATION_ICON_SET.has(icon)) throw new Error(`${at}.icon must be one of list-apps.mjs's NAVIGATION_ICONS`)
  const problem = navigationPathProblem(path)
  if (problem) throw new Error(`${at}.path ${problem}`)
  if (group !== undefined && (typeof group !== 'string' || !group.trim() || group.trim().length > NAVIGATION_TEXT_MAX)) {
    throw new Error(`${at}.group must be 1-${NAVIGATION_TEXT_MAX} characters`)
  }
  if (!NAVIGATION_ROLES.has(role)) throw new Error(`${at}.role must be VIEWER, EDITOR or ADMIN`)
  if (!NAVIGATION_ROLES.has(maxRole)) throw new Error(`${at}.maxRole must be VIEWER, EDITOR or ADMIN`)
  if (NAVIGATION_ROLE_ORDER.indexOf(maxRole) < NAVIGATION_ROLE_ORDER.indexOf(role)) throw new Error(`${at}.maxRole must not be below its role`)
  // After the fields, as the gateway checks them, so both refuse an item for its first problem.
  const sectionProblem = navigationSectionProblem(entry, level)
  if (sectionProblem) throw new Error(`${at} ${sectionProblem}`)
  const item = { key, label: label.trim(), icon, path, group: group === undefined ? null : group.trim(), role, maxRole }
  if (level === 2) return item
  if (children !== undefined && (!Array.isArray(children) || children.length > NAVIGATION_LIMIT)) {
    throw new Error(`${at}.children must be an array of at most ${NAVIGATION_LIMIT}`)
  }
  return {
    ...item,
    section: entry.section === 'settings' ? 'settings' : null,
    children: (children ?? []).map((child, index) => navigationItem(app, child, `${where}.children[${index}]`, keys, 2)),
  }
}

/**
 * An app's level-1 navigation, `insulin.navigation` in its package.json (DESIGN.md §3.2): at most 12 items of { key,
 * label, icon, path, group?, role?, maxRole?, section?, children? }, each child the same without `section` and
 * `children`, at most 12 per item. `role` is the least app role that sees the item (VIEWER by default), `maxRole` the
 * most (ADMIN by default: an item for viewers only, such as a holder's own pages, says VIEWER), and `group` a heading
 * shown above it; `section: "settings"` makes it one of the app's own settings items, at most 4, which Settings' level 2
 * lists first instead of level 1 (navigationSectionProblem). Keys are unique across items and children. The result
 * spells out every field: `group` and `section` null when there is none, `children` [] on an item without any. The gateway checks it again and refuses to start with a malformed one, so a mistake fails here,
 * before a deploy.
 */
export function readNavigation(app, raw) {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > NAVIGATION_LIMIT) {
    throw new Error(`App ${JSON.stringify(app)}: insulin.navigation must be an array of at most ${NAVIGATION_LIMIT}`)
  }
  const keys = new Set()
  const items = raw.map((entry, index) => navigationItem(app, entry, `insulin.navigation[${index}]`, keys, 1))
  if (items.filter((item) => item.section === 'settings').length > NAVIGATION_SETTINGS_LIMIT) {
    throw new Error(`App ${JSON.stringify(app)}: insulin.navigation ${NAVIGATION_SETTINGS_TOO_MANY}`)
  }
  return items
}

/**
 * An app's navigation as the gateway gets it in its SITE_APP_<APP> variable: level 1 and the settings items without
 * children, and without the fields that hold their defaults (no group, role VIEWER, maxRole ADMIN, no section), which the
 * gateway fills in again. The gateway draws an app's level 1 and its settings items, never an item's children
 * (DESIGN.md §3.2), and a Worker variable is limited to 5 KB, which one list of every app's entry passed with the children.
 */
export function gatewayNavigation(navigation) {
  return navigation.map(({ children: _children, group, role, maxRole, section, ...item }) => ({
    ...item,
    ...(group !== null ? { group } : {}),
    ...(role !== 'VIEWER' ? { role } : {}),
    ...(maxRole !== 'ADMIN' ? { maxRole } : {}),
    ...(section ? { section } : {}),
  }))
}

// The app's own directories, which an engine's can't be or sit under: the app's code, its assets and docs, and what
// builds and tools write.
const ENGINE_RESERVED_DIRECTORIES = new Set(['src', 'public', 'docs', 'node_modules', '.output', '.nitro', '.wrangler', 'dist', '.git', '.suger', '.tanstack'])
const ENGINE_SEGMENT = /^[a-z0-9][a-z0-9_-]{0,39}$/

/**
 * An app's engine (DESIGN.md §8.7): `insulin.engine`, a directory inside the app that holds a second Worker of its
 * own (`"engine/"`), and `insulin.engineApi`, the engine API version the app calls (a positive integer, required with
 * an engine and refused without one). The directory comes back without its trailing slash, or null without an engine.
 */
export function readEngine(app, raw, rawApi) {
  const at = `App ${JSON.stringify(app)}: insulin`
  if (raw === undefined || raw === null) {
    if (rawApi !== undefined && rawApi !== null) throw new Error(`${at}.engineApi needs insulin.engine`)
    return { engine: null, engineApi: null }
  }
  const segments = typeof raw === 'string' ? raw.replace(/\/$/, '').split('/') : []
  if (typeof raw !== 'string' || raw.length > 100 || !segments.every((segment) => ENGINE_SEGMENT.test(segment))) {
    throw new Error(`${at}.engine must be a directory inside the app, such as "engine/" (lower-case names, no "..", no leading /)`)
  }
  if (ENGINE_RESERVED_DIRECTORIES.has(segments[0])) throw new Error(`${at}.engine must not be in the app's ${segments[0]}/`)
  if (!Number.isSafeInteger(rawApi) || rawApi < 1) throw new Error(`${at}.engineApi must be a positive integer, the engine API version the app calls`)
  return { engine: segments.join('/'), engineApi: rawApi }
}

/**
 * An app's limit catalog, `insulin.limits` in its package.json (DESIGN.md §8.8): at most 20 entries of { key, label,
 * unit, default }, keys unique and named like usage metrics, a label of 1 to 80 characters on one line, `unit` one of
 * count, bytes, hours or days, and `default` a whole number from 0 to 10^15. It is checked by the gateway's own rule
 * (limitsProblems in gateway scripts/limits-catalog.mjs, which writes the catalog to the gateway's D1), so what passes
 * here the deploy can write. It doesn't go to the gateway in its SITE_APP_<APP> variable (5 KB).
 */
export function readLimits(app, raw) {
  if (raw === undefined) return []
  const problems = limitsProblems(app, raw)
  if (problems.length) {
    throw new Error(`App ${JSON.stringify(app)}: ${problems.map((problem) => problem.replace(`${app}: `, '')).join('; ')}`)
  }
  return raw.map(({ key, label, unit, default: value }) => ({ key, label: label.trim(), unit, default: value }))
}

/**
 * What the Insulin AppBuilder stores of an app: at most 2,000 files and 10 MiB in all (`DEFAULT_WORKSPACE_LIMITS` in
 * sugerio/marketplace-service, services/ai/src/app/workspace/app-workspaces.ts). Every app keeps to it unless it
 * declares `insulin.storage`, up to STORAGE_CEILING.
 */
export const STORAGE_DEFAULT = Object.freeze({ maxFiles: 2000, maxMiB: 10 })
export const STORAGE_CEILING = Object.freeze({ maxFiles: 3000, maxMiB: 40 })

/**
 * An app's storage allowance, `insulin.storage` in its package.json: `{ maxFiles, maxMiB }`, each optional and a whole
 * number from the AppBuilder's own limit (2,000 files, 10 MiB) up to 3,000 files and 40 MiB. Without it an app keeps
 * the AppBuilder's limits. An app that stores more than 2,000 files or 10 MiB still passes the repository's checks and
 * deploys from here, but can't be copied into the Insulin console until the AppBuilder allows that much. Each file
 * stays at most 1 MiB. Raising an app's allowance is the owner's decision (AGENTS.md, rule 1).
 */
export function readStorage(app, raw) {
  const at = `App ${JSON.stringify(app)}: insulin.storage`
  if (raw === undefined) return { ...STORAGE_DEFAULT }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${at} must be an object such as { "maxFiles": ${STORAGE_CEILING.maxFiles}, "maxMiB": ${STORAGE_CEILING.maxMiB} }`)
  const { maxFiles = STORAGE_DEFAULT.maxFiles, maxMiB = STORAGE_DEFAULT.maxMiB, ...rest } = raw
  if (Object.keys(rest).length) throw new Error(`${at} has unknown fields (${Object.keys(rest).join(', ')}): maxFiles and maxMiB only`)
  for (const [field, value] of [['maxFiles', maxFiles], ['maxMiB', maxMiB]]) {
    if (!Number.isSafeInteger(value) || value < STORAGE_DEFAULT[field] || value > STORAGE_CEILING[field]) {
      throw new Error(`${at}.${field} must be a whole number from ${STORAGE_DEFAULT[field]} to ${STORAGE_CEILING[field]}`)
    }
  }
  return { maxFiles, maxMiB }
}

/** The prefix an app's secret names must carry: its name upper-cased, with `-` as `_`. */
export function secretPrefix(app) {
  return `${app.toUpperCase().replaceAll('-', '_')}_`
}

/**
 * The secrets an app needs at runtime, `insulin.secrets` in its package.json (DESIGN.md §8.3): at most 30 names, each
 * `<APP>_…` in upper case. The deploy copies each from the GitHub environment, when present, as a Worker secret.
 */
export function readSecretNames(app, raw) {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 30) throw new Error(`App ${JSON.stringify(app)}: insulin.secrets must be an array of at most 30`)
  const seen = new Set()
  return raw.map((name, index) => {
    const problem = secretNameProblem(app, name)
    if (problem) throw new Error(`App ${JSON.stringify(app)}: insulin.secrets[${index}] ${problem}`)
    if (seen.has(name)) throw new Error(`App ${JSON.stringify(app)}: insulin.secrets[${index}] is listed twice`)
    seen.add(name)
    return name
  })
}

/** The rules every app secret's name follows: the app's prefix, upper case, and never a setting of the platform. */
function secretNameProblem(app, name) {
  const pattern = new RegExp(`^${secretPrefix(app)}[A-Z0-9_]{1,60}$`)
  if (typeof name !== 'string' || !pattern.test(name)) return `must match ${pattern.source}`
  if (PLATFORM_SETTING_NAMES.has(name) || PLATFORM_SETTING_PREFIXES.some((prefix) => name.startsWith(prefix))) return 'names a setting of the platform itself'
  return null
}

/**
 * The key an app seals the credentials it keeps with (`insulin.credentialKey`, DESIGN.md §8.3, §8.4): one secret name,
 * under the rules of `insulin.secrets` and not also listed there, or null. Unlike `insulin.secrets`, the deploy takes it
 * from the environment's secrets only, never from a variable, and fails without it. It is a text secret: a Cloudflare
 * `secret_key` binding (Esign's `ESIGN_SEAL_KEY`) is never declared here.
 */
export function readCredentialKey(app, raw, secrets = []) {
  if (raw === undefined) return null
  const problem = secretNameProblem(app, raw)
  if (problem) throw new Error(`App ${JSON.stringify(app)}: insulin.credentialKey ${problem}`)
  if (secrets.includes(raw)) throw new Error(`App ${JSON.stringify(app)}: insulin.credentialKey ${raw} is also in insulin.secrets; declare it once, as the credential key`)
  return raw
}

const MAIL_SENDER = /^[a-z0-9-]{1,64}$/

/**
 * The local part an app's mail is sent from (`insulin.mailSender`, DESIGN.md §8.2), at the domain of the gateway's
 * `EMAIL_FROM`; null for an app that sends from the gateway's own address. 1 to 64 lowercase letters, digits or
 * hyphens. The deploy refuses EMAIL_FROM's own local part, which only it knows.
 */
export function readMailSender(app, raw) {
  if (raw === undefined) return null
  if (typeof raw !== 'string' || !MAIL_SENDER.test(raw)) {
    throw new Error(`App ${JSON.stringify(app)}: insulin.mailSender must be 1 to 64 lowercase letters, digits or hyphens`)
  }
  return raw
}

export function validateAppName(name) {
  if (!APP_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid app directory name ${JSON.stringify(name)}; use a lower-case name matching ${APP_NAME_PATTERN.source}`,
    )
  }
  if (RESERVED_APP_NAMES.has(name)) {
    throw new Error(`App directory name ${JSON.stringify(name)} is reserved for the hosting gateway`)
  }
  // An app's engine Worker is insulin-apps-<app>-engine (DESIGN.md §8.7): an app named so would collide with one.
  if (name.endsWith('-engine')) {
    throw new Error(`App directory name ${JSON.stringify(name)} ends in -engine, which names another app's engine Worker`)
  }
}

async function main(args) {
  const usage = 'usage: node .github/scripts/list-apps.mjs [--json | --engine <app>]'
  // --engine <app>: the app's engine directory, relative to the repository, or nothing when it has none (for workflows).
  // Only that app's manifest is read, so another app's mistake never stops its pipeline.
  if (args[0] === '--engine') {
    if (args.length !== 2) throw new Error(usage)
    const name = args[1]
    validateAppName(name)
    let manifest
    try {
      manifest = JSON.parse(await readFile(join(repositoryRoot, name, 'package.json'), 'utf8'))
    } catch {
      throw new Error(`App ${JSON.stringify(name)} has no readable package.json`)
    }
    const { engine } = readEngine(name, manifest.insulin?.engine, manifest.insulin?.engineApi)
    process.stdout.write(engine ? `${name}/${engine}\n` : '\n')
    return
  }
  if (args.some((arg) => arg !== '--json')) throw new Error(usage)
  const apps = await listApps()
  const output = args.includes('--json') ? apps.map(({ name }) => name) : apps
  process.stdout.write(`${JSON.stringify(output)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`list-apps: ${error.message}\n`)
    process.exitCode = 1
  })
}
