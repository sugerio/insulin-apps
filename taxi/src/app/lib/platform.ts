import { createContext, useEffect, useState } from "react";
import { z } from "zod";

// The Insulin Apps account around the app: on insulinapps.com the gateway answers `/__insulin/*` on the app's own host
// (the account bar uses the same endpoints): who is signed in and the links to the platform's pages. Taxi is a personal
// app, used outside any organization, so it reads it only for the person's Account, All apps, Sign out, the public docs
// and the settings pages it gives Taxi (none yet). Elsewhere (the Insulin console's frame, the local preview) there is
// no such account: the shell then shows the identity from /api/me, with nothing to sign out of.

const link = z.string().nullable().optional();
const platformAccountSchema = z.object({
  user: z.object({ name: z.string(), email: z.string() }),
  organization: z.object({ id: z.string(), name: z.string(), roleLabel: z.string() }).nullable(),
  organizations: z.array(z.object({ id: z.string(), name: z.string(), roleLabel: z.string(), active: z.boolean() })),
  /** The platform's origin, when the gateway says it. */
  apex: link,
  /** The app's settings pages, when the gateway gives them. */
  settings: z.object({ users: link, integrations: link, api: link, connectAi: link }).nullable().optional(),
  links: z.object({
    members: link,
    integrations: link,
    api: link,
    connectAi: link,
    organizations: link,
    account: link,
    apps: link,
  }),
});
export type PlatformAccount = z.infer<typeof platformAccountSchema>;

/** The page's navigation, in one place so tests can watch it (jsdom can't navigate). */
export const browser = {
  assign(url: string): void {
    window.location.assign(url);
  },
};

/** An http(s) address, made absolute, or null for anything else (a `javascript:` link from a compromised answer). */
export function httpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Reads `/__insulin/me`; null when the page isn't served by the gateway (or is framed, as in the console). */
export async function loadPlatformAccount(signal?: AbortSignal): Promise<PlatformAccount | null> {
  if (window.top !== window.self) return null;
  try {
    const response = await fetch("/__insulin/me", { credentials: "same-origin", headers: { Accept: "application/json" }, signal });
    if (!response.ok || !(response.headers.get("Content-Type") ?? "").includes("json")) return null;
    const parsed = platformAccountSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The account the shell read, for the pages inside it. */
export const PlatformAccountContext = createContext<PlatformAccount | null | undefined>(undefined);

/** The account once it has been read: undefined while reading, null when there is none. */
export function usePlatformAccount(): PlatformAccount | null | undefined {
  const [account, setAccount] = useState<PlatformAccount | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    void loadPlatformAccount(controller.signal).then((value) => {
      if (!controller.signal.aborted) setAccount(value);
    });
    return () => controller.abort();
  }, []);
  return account;
}

// An explicit referrer policy keeps a real Origin header on these POSTs, which the gateway checks.
function post(path: string, body: string, type: string): Promise<Response> {
  return fetch(path, {
    method: "POST",
    credentials: "same-origin",
    referrerPolicy: "strict-origin",
    headers: { Accept: "application/json", "Content-Type": type },
    body,
  });
}

/** Signs the person out of Insulin Apps, then follows the gateway to where it sends them. */
export async function signOut(): Promise<void> {
  const response = await post("/__insulin/logout", "", "application/x-www-form-urlencoded");
  if (!response.ok) throw new Error("The sign-out didn't go through.");
  const data = (await response.json().catch(() => null)) as { next?: unknown } | null;
  browser.assign(httpUrl(typeof data?.next === "string" ? data.next : null) ?? "/");
}

/** The platform's origin (the apex): as the gateway says it, else from the links it gave. */
export function apexOrigin(account: PlatformAccount): string | null {
  const any = httpUrl(account.apex) ?? httpUrl(account.links.apps) ?? httpUrl(account.links.organizations) ?? httpUrl(account.links.account);
  return any ? new URL(any).origin : null;
}

/** Taxi's public docs on the apex (`<apex>/docs/taxi/`), or null without the platform's account. */
export function publicDocsLink(account: PlatformAccount | null | undefined): string | null {
  const apex = account ? apexOrigin(account) : null;
  return apex ? `${apex}/docs/taxi/` : null;
}

/** The platform's settings pages a personal app can have, in Settings' level 2 order. Never People: it has none. */
const SETTINGS_PAGES = [
  { key: "integrations", label: "Integrations", setting: "integrations" },
  { key: "api", label: "API access", setting: "api" },
  { key: "connect-ai", label: "Connect AI", setting: "connectAi" },
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number]["key"];

/**
 * The settings pages `/__insulin/me` gives Taxi in `settings` (from the person alone, DESIGN.md §2.6), in level 2's
 * order: only those, each an http(s) address, so Taxi never links a page that doesn't serve it. None without the
 * platform's account.
 */
export function settingsPages(account: PlatformAccount | null | undefined): { key: SettingsPage; label: string; href: string }[] {
  return SETTINGS_PAGES.flatMap(({ key, label, setting }) => {
    const href = httpUrl(account?.settings?.[setting]);
    return href ? [{ key, label, href }] : [];
  });
}

/** Up to two initials: the first letters of the first two words of the name, else of the address. */
export function initials(name: string | null | undefined, email: string | null | undefined): string {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  const source = words.length ? words.slice(0, 2) : [String(email ?? "")];
  return source.map((word) => Array.from(word)[0] ?? "").join("").toLocaleUpperCase("en") || "?";
}
