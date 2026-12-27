import { z } from "zod";
import packageJson from "../../../package.json";
import type { Me } from "#shared";

// The navigation manifest (`insulin.navigation` in package.json, DESIGN.md §3.2 at the repository's root): the app's
// level 1, which the app and the Insulin Apps gateway both render, and its own settings items (`section: "settings"`),
// which both draw first in Settings' level 2 instead. Its paths are the app's own pages. The scripts and the gateway
// check it before a deploy (.github/scripts/list-apps.mjs, the gateway's config.ts); this schema accepts nothing they
// refuse, and refuses what Taxi doesn't draw (`children`, `maxRole`).

/** The Lucide icons the shell draws, by name: a manifest icon is one of these (components/Icon.tsx). */
export const NAV_ICONS = ["file-text", "users", "send", "calendar", "folder", "list", "receipt", "home"] as const;
export type NavIconName = (typeof NAV_ICONS)[number];

/** App roles, least first: an item's `role` is the least role that sees it. */
export const APP_ROLES = ["VIEWER", "EDITOR", "ADMIN"] as const;
export type AppRole = (typeof APP_ROLES)[number];

// The gateway's paths on every app host: never an app's page.
const RESERVED_PATHS = ["/__insulin", "/settings", "/mcp", "/.well-known", "/api/__suger"];

/**
 * Whether a path is one of the app's own pages, as list-apps.mjs's navigationPathProblem says: a single leading slash,
 * at most 200 characters, no backslash, whitespace, control character or fragment; before its query, no percent sign,
 * empty or dot segment; and none of the gateway's paths, whatever the case.
 */
function appPath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 200 || /[\\\s#\u0000-\u001f\u007f]/.test(path)) return false;
  const pathname = path.split("?", 1)[0]!;
  if (pathname.includes("%") || pathname.includes("//") || pathname.split("/").some((segment) => segment === "." || segment === "..")) return false;
  const bare = pathname.toLowerCase().replace(/\/+$/, "");
  return !RESERVED_PATHS.some((reserved) => bare === reserved || bare.startsWith(`${reserved}/`));
}

/** At most this many items are the app's own settings items, as list-apps.mjs and the gateway's config.ts allow. */
export const NAVIGATION_SETTINGS_LIMIT = 4;

const navItemSchema = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9-]{1,40}$/),
    label: z.string().max(40).refine((label) => label.trim().length > 0, "must not be blank"),
    icon: z.enum(NAV_ICONS),
    path: z.string().refine(appPath, "must be a path on the app's host, and not one of the gateway's paths"),
    group: z.string().max(40).refine((group) => group.trim().length > 0, "must not be blank").optional(),
    role: z.enum(APP_ROLES).optional(),
    /** One of the app's own settings items: drawn first in Settings' level 2, not in level 1. */
    section: z.literal("settings").optional(),
  })
  .refine((item) => item.section !== "settings" || item.group === undefined, {
    message: "must not have a group: a settings item is drawn in level 2",
    path: ["group"],
  });
export const navigationSchema = z
  .array(navItemSchema)
  .max(12)
  .refine((items) => new Set(items.map((item) => item.key)).size === items.length, "must not list a key twice")
  .refine(
    (items) => items.filter((item) => item.section === "settings").length <= NAVIGATION_SETTINGS_LIMIT,
    `must have at most ${NAVIGATION_SETTINGS_LIMIT} settings items (section "settings")`,
  );
export type NavItem = z.infer<typeof navItemSchema>;

export const NAVIGATION: readonly NavItem[] = navigationSchema.parse(packageJson.insulin.navigation);

const rank = (role: AppRole) => APP_ROLES.indexOf(role);

/** The person's role on the open profile, as the manifest's roles name it, lowered by what their permissions leave them. */
export function navigationRole(me: Pick<Me, "role" | "permissions">): AppRole {
  const byRole: AppRole = me.role === "OWNER" || me.role === "ADMIN" ? "ADMIN" : me.role === "EDITOR" ? "EDITOR" : "VIEWER";
  return me.permissions.includes("taxi.prepare") ? byRole : "VIEWER";
}

/** Every item `role` sees, level 1's and Settings' alike: a page is matched against these (matchNavigation). */
export function visibleNavigation(items: readonly NavItem[], role: AppRole): NavItem[] {
  return items.filter((item) => rank(item.role ?? "VIEWER") <= rank(role));
}

/** Level 1: the items `role` sees, but the app's own settings items. */
export function navigationFor(items: readonly NavItem[], role: AppRole): NavItem[] {
  return visibleNavigation(items, role).filter((item) => item.section !== "settings");
}

/** The app's own settings items `role` sees, first in Settings' level 2. */
export function settingsNavigation(items: readonly NavItem[], role: AppRole): NavItem[] {
  return visibleNavigation(items, role).filter((item) => item.section === "settings");
}

/** Items in order, under headings: consecutive items with the same `group` share one. */
export function groupNavigation<T extends NavItem>(items: readonly T[]): { heading: string | null; items: T[] }[] {
  const groups: { heading: string | null; items: T[] }[] = [];
  for (const item of items) {
    const heading = item.group ?? null;
    const last = groups.at(-1);
    if (last && last.heading === heading) last.items.push(item);
    else groups.push({ heading, items: [item] });
  }
  return groups;
}

/** The item a page belongs to: the longest manifest path it starts with (a year's pages are under Returns). */
export function matchNavigation(items: readonly NavItem[], pathname: string): NavItem | null {
  let best: NavItem | null = null;
  for (const item of items) {
    if ((pathname === item.path || pathname.startsWith(`${item.path}/`)) && item.path.length > (best?.path.length ?? -1)) best = item;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Collapsing, remembered per browser

export type NavState = "collapsed" | "expanded";
export interface NavCollapse {
  l1: NavState;
  l2: NavState;
}
export const NAV_STORAGE_KEY = "insulin-nav";
const EXPANDED: NavCollapse = { l1: "expanded", l2: "expanded" };
const isState = (value: unknown): value is NavState => value === "collapsed" || value === "expanded";

/** Each level's last choice in this browser; both expanded when nothing (or nothing readable) is stored. */
export function readNavCollapse(): NavCollapse {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(NAV_STORAGE_KEY) ?? "null");
    if (!stored || typeof stored !== "object") return EXPANDED;
    const { l1, l2 } = stored as Record<string, unknown>;
    return { l1: isState(l1) ? l1 : "expanded", l2: isState(l2) ? l2 : "expanded" };
  } catch {
    return EXPANDED;
  }
}

export function writeNavCollapse(value: NavCollapse): void {
  try {
    window.localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({ l1: value.l1, l2: value.l2 }));
  } catch {
    // Storage can be off (a private window, blocked site data): the choice then lasts until the page is reloaded.
  }
}
