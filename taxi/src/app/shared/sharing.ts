import { z } from "zod";
import { emailSchema, permissionSchema, profileRoleSchema, shareRoleSchema } from "./access.ts";

// Sharing a tax profile: the owner (or an Admin of it) gives someone else a role on it by their e-mail address. They
// sign in to Insulin Apps with that address and find it under "Shared with you"; nothing else is needed to accept.
// Sharing, changing a role and removing someone are for people in the browser (AGENTS.md, "Access").

/** A profile you can open: your own, or one shared with you. */
export const profileSummarySchema = z.strictObject({
  /** The profile's id, for `?profile=`; null for your own until something is saved in it. */
  id: z.uuid().nullable(),
  owner: z.strictObject({ email: z.string(), name: z.string().nullable() }),
  own: z.boolean(),
  /** Your role on it. */
  role: profileRoleSchema,
  /** What you may do on it: your role's permissions, capped by your AI agent's or API client's access when it asks. */
  permissions: z.array(permissionSchema),
  /** When it was shared with you (epoch milliseconds); null for your own. */
  sharedAt: z.number().int().nullable(),
});
export type ProfileSummary = z.infer<typeof profileSummarySchema>;

export const profileListSchema = z.strictObject({
  /** Your own profile first, then those shared with you, by owner. */
  profiles: z.array(profileSummarySchema),
});
export type ProfileList = z.infer<typeof profileListSchema>;

/** Someone a profile is shared with. */
export const shareSchema = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  role: shareRoleSchema,
  /** Who shared it with them, by address. */
  invitedBy: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Share = z.infer<typeof shareSchema>;

export const shareListSchema = z.strictObject({
  owner: z.strictObject({ email: z.string(), name: z.string().nullable() }),
  shares: z.array(shareSchema),
});
export type ShareList = z.infer<typeof shareListSchema>;

export const createShareSchema = z.strictObject({
  email: emailSchema,
  role: shareRoleSchema,
});
export type CreateShare = z.input<typeof createShareSchema>;

export const updateShareSchema = z.strictObject({ role: shareRoleSchema });
export type UpdateShare = z.infer<typeof updateShareSchema>;

/** A new share, and whether the e-mail telling them was sent (it isn't where mail isn't set up, or past a cap). */
export const createdShareSchema = z.strictObject({
  share: shareSchema,
  emailed: z.boolean(),
});
export type CreatedShare = z.infer<typeof createdShareSchema>;

export const SHARE_ROLE_LABELS = { ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Viewer" } as const;
export const PROFILE_ROLE_LABELS = { OWNER: "Owner", ...SHARE_ROLE_LABELS } as const;

/** What each role on a shared profile may do, in the words the sharing page and the Docs use. */
export const SHARE_ROLE_DESCRIPTIONS = {
  ADMIN: "Prepares the returns and shares the profile with others, as the owner does.",
  EDITOR: "Prepares the returns: the people, documents, answers and forms.",
  VIEWER: "Sees the returns and downloads the forms, and changes nothing.",
} as const;

/** How many people one profile can be shared with. */
export const SHARES_PER_PROFILE = 20;
