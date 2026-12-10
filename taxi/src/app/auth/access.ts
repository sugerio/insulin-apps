import { PROFILE_ROLE_LABELS, type Me, type OpenProfile } from "#shared";

// What the shell says about the person: their name, and their role on the profile open. What they may do follows
// `me.permissions`, which the server works out from that role; these helpers only read its answer.

/** "Owner" on your own profile, else the role it was shared with you as. */
export function roleLabel(me: Pick<Me, "role">): string {
  return PROFILE_ROLE_LABELS[me.role];
}

export function personName(me: Me): string {
  return me.user.displayName ?? me.user.email ?? "Insulin Apps user";
}

/** Whose a profile is, for a menu or a heading: "Your returns", or the owner's name (their address without one). */
export function profileName(profile: Pick<OpenProfile, "own" | "owner">): string {
  if (profile.own) return "Your returns";
  return profile.owner.name ?? profile.owner.email;
}
