import { z } from "zod";
import { countrySchema } from "./people.ts";

// Who may do what. Taxi is a personal app (package.json `insulin.personal`): everyone who signs in to Insulin Apps has
// their own tax profile, whatever their organizations, and is its Owner. The owner, and an Admin they share it with,
// share it with other people by e-mail as Admin, Editor or Viewer. A request acts on one profile at a time (the
// caller's own, or one shared with them, `?profile=`), and the caller's role on that profile decides what they may do:
// by permission, never by role name (AGENTS.md, "Access").

/** A person's role on a profile: its Owner, or the role it was shared with them as. */
export const PROFILE_ROLES = ["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const;
export const profileRoleSchema = z.enum(PROFILE_ROLES);
export type ProfileRole = z.infer<typeof profileRoleSchema>;

/** The roles a profile is shared as. There is one owner, who is never a share. */
export const SHARE_ROLES = ["ADMIN", "EDITOR", "VIEWER"] as const;
export const shareRoleSchema = z.enum(SHARE_ROLES);
export type ShareRole = z.infer<typeof shareRoleSchema>;

/** What a role on a profile allows: preparing its returns, seeing them, and sharing the profile. */
export const PERMISSIONS = ["taxi.prepare", "taxi.view", "taxi.share"] as const;
export const permissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof permissionSchema>;

/** A role's permissions: Owner and Admin do everything, Editor prepares returns, Viewer only sees them. */
export function rolePermissions(role: ProfileRole): readonly Permission[] {
  if (role === "OWNER" || role === "ADMIN") return PERMISSIONS;
  return role === "EDITOR" ? ["taxi.prepare", "taxi.view"] : ["taxi.view"];
}

/** How a request reached the app: a person in the browser, an AI agent over MCP, or an API client. */
export const accessViaSchema = z.enum(["browser", "mcp", "api"]);
export type AccessVia = z.infer<typeof accessViaSchema>;

/**
 * The access a person gave their own AI agent or API client (package.json `agentAccess`, DESIGN.md §2.6): the gateway
 * sends it as `x-suger-app-role` on `mcp` and `api`, exactly one of these, and it caps their role on whichever profile
 * they open.
 */
export type AgentAccess = "VIEWER" | "EDITOR";

/**
 * What the caller may do on a profile: in the browser, their role's permissions; through an AI agent or API client,
 * those intersected with the agent's access (VIEWER reads, EDITOR prepares too), and never sharing. Without an access,
 * nothing: the server refuses such a request before it gets here.
 */
export function effectivePermissions(role: ProfileRole, accessVia: AccessVia, cap: AgentAccess | null): Permission[] {
  const permissions = rolePermissions(role);
  if (accessVia === "browser") return [...permissions];
  const allowed: readonly Permission[] = cap === "EDITOR" ? ["taxi.prepare", "taxi.view"] : cap === "VIEWER" ? ["taxi.view"] : [];
  return permissions.filter((permission) => allowed.includes(permission));
}

/**
 * An e-mail address as Taxi keeps it: trimmed and in lower case, so the same address is always the same person. The rule
 * is the platform's own (the gateway's `normalizeEmail`): anyone Insulin Apps signs in can use Taxi and be shared with.
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "That address is too long")
  .regex(/^[^\s@\p{Cc}]+@[^\s@\p{Cc}.]+(?:\.[^\s@\p{Cc}.]+)+$/u, "Enter an e-mail address, like name@example.com");

/** The profile a request acts on: its id (null for your own until something is saved in it) and whose it is. */
export const openProfileSchema = z.strictObject({
  id: z.uuid().nullable(),
  /** The profile's owner, by their address; their name when they have saved something in it. */
  owner: z.strictObject({ email: z.string(), name: z.string().nullable() }),
  /** Whether it is the caller's own profile. */
  own: z.boolean(),
});
export type OpenProfile = z.infer<typeof openProfileSchema>;

export const meSchema = z.strictObject({
  user: z.strictObject({ id: z.string(), email: z.string().nullable(), displayName: z.string().nullable() }),
  /** The caller's role on the open profile. */
  role: profileRoleSchema,
  permissions: z.array(permissionSchema),
  accessVia: accessViaSchema,
  /** The local preview, with a stand-in owner and no platform account. */
  preview: z.boolean(),
  profile: openProfileSchema,
  /**
   * The compiled years a local or test stack opened besides those Taxi offers (TAXI_TEST_OPEN_YEARS: the server's
   * lib/test-years.ts), so the browser's checks of a year agree with the server's. Never on insulinapps.com.
   */
  openedForTests: z.array(z.strictObject({ country: countrySchema, year: z.number().int() })).optional(),
});
export type Me = z.infer<typeof meSchema>;

export const canPrepare = (me: Pick<Me, "permissions">) => me.permissions.includes("taxi.prepare");
export const canView = (me: Pick<Me, "permissions">) => me.permissions.includes("taxi.view");
export const canShare = (me: Pick<Me, "permissions">) => me.permissions.includes("taxi.share");

/** The query parameter that names the profile a request acts on; left out, it is the caller's own. */
export const PROFILE_PARAM = "profile";
