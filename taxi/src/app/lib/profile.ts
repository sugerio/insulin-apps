import { PROFILE_PARAM } from "#shared";
import { browser } from "./platform.ts";

// Which tax profile the app shows: your own, or one shared with you. The choice is kept in this browser
// (`taxi-profile`), and every API call for a profile carries it as `?profile=<id>` (api/client.ts); with none, the
// server opens your own. Switching reloads the app on Returns, so nothing of the other profile stays on screen.

export const PROFILE_STORAGE_KEY = "taxi-profile";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function read(): string | null {
  try {
    const stored = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    return stored && UUID.test(stored) ? stored.toLowerCase() : null;
  } catch {
    return null;
  }
}

let current: string | null = typeof window === "undefined" ? null : read();

/** The profile chosen in this browser, or null for your own. */
export function chosenProfile(): string | null {
  return current;
}

/** Keeps the choice (null: your own) without reloading; `openProfile` is what the switcher calls. */
export function rememberProfile(id: string | null): void {
  current = id && UUID.test(id) ? id.toLowerCase() : null;
  try {
    if (current) window.localStorage.setItem(PROFILE_STORAGE_KEY, current);
    else window.localStorage.removeItem(PROFILE_STORAGE_KEY);
  } catch {
    // Storage can be off (a private window, blocked site data): the choice then lasts until the page is reloaded.
  }
}

/** Opens another profile (null: your own): remembered, then the app starts again on Returns. */
export function openProfile(id: string | null): void {
  rememberProfile(id);
  browser.assign("/returns");
}

/** A path on the app's API with the chosen profile added to its query, when one is chosen. */
export function withProfile(path: string): string {
  if (!current) return path;
  const url = new URL(path, "http://taxi.invalid");
  url.searchParams.set(PROFILE_PARAM, current);
  return `${url.pathname}${url.search}`;
}
