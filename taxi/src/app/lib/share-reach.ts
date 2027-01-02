// What a share reaches now that people's own AI agents and API clients open Taxi (package.json `agentAccess`): the
// Sharing page says it above the list of people, for good, and an owner whose profile is shared sees it on Returns too
// until they dismiss it. This browser remembers the dismissal (`taxi-share-reach-notice`); nothing is stored on the
// server, so it comes back on another device.

export const SHARE_REACH =
  "People you share this profile with can also open it with their own AI agents and API clients, never with more than the role you gave them. " +
  "Their agents may send what they read to other services, as they could with a copy they download. " +
  "Change their role or remove them to change that; it applies from their next request.";

/** Beside the role in the share form. */
export const shareReachOf = (role: string) => `They can open it in Taxi, and with their own AI agents and API clients, as ${role}.`;

/** Under "Shared with you". */
export const SHARED_WITH_YOU_REACH = "Your AI agents and API clients can open these too, with at most the role each was shared with you as.";

export const SHARE_REACH_NOTICE_KEY = "taxi-share-reach-notice";

/** Whether the owner dismissed the notice on Returns for this profile, in this browser. */
export function shareReachDismissed(profileId: string): boolean {
  try {
    return window.localStorage.getItem(SHARE_REACH_NOTICE_KEY) === profileId;
  } catch {
    return false;
  }
}

export function dismissShareReach(profileId: string): void {
  try {
    window.localStorage.setItem(SHARE_REACH_NOTICE_KEY, profileId);
  } catch {
    // Storage can be off (a private window, blocked site data): the notice then comes back when the page is reloaded.
  }
}
