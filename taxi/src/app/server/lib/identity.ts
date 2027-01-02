import { getCurrentUser } from "@fours/app/server";
import {
  PROFILE_PARAM,
  accessViaSchema,
  effectivePermissions,
  emailSchema,
  type AccessVia,
  type AgentAccess,
  type Permission,
  type ProfileRole,
} from "#shared";
import { readAppEnv } from "#platform";
import { forbidden, notFound, validation } from "./http.ts";

// Who is calling, from the platform's headers, and which tax profile they act on. With `isScheduleTick`, the only code
// that reads identity headers.
//
// Taxi is a personal app (package.json `insulin.personal`, DESIGN.md §2.6): the platform lets in everyone signed in to
// Insulin Apps, whatever their organizations, as the app's admin, and sends no organization role. The person is known
// by their e-mail address: their own profile is the one whose owner is that address, and a profile shared with them
// names that address. No organization's owners or admins have any say here.
//
// The person's own AI agents (`mcp`) and API clients (`api`) reach the same profiles, as Taxi opts in with
// `agentAccess` (package.json, DESIGN.md §2.6): the gateway sends the access the person gave each as the app role, and
// its id. Taxi refuses any other role or a malformed id before a route runs, and caps the role on the profile opened at
// that access (`effectivePermissions`).

export interface Person {
  userId: string;
  /** Their e-mail address, trimmed and in lower case. */
  email: string;
  name: string | null;
  accessVia: AccessVia;
  /** On `mcp` and `api`, the access the person gave their agent or client, which caps what it may do; null in the browser. */
  cap: AgentAccess | null;
  /** On `mcp` and `api`, the agent's or client's id, opaque, recorded with each change it makes; null in the browser. */
  clientId: string | null;
  /** The local preview's stand-in owner (dev server only, never in a build). */
  preview: boolean;
  /**
   * What the platform sent as `x-suger-organization-id`: for a personal app, the person's own id. The mail relay takes
   * it back to know whom the message is sent for.
   */
  tenantId: string;
}

export interface Caller extends Person {
  /**
   * The open profile's owner, by their address: the tenant every query is scoped by (the `org_id` column, which held the
   * organization's id before Taxi was personal).
   */
  owner: string;
  /** The open profile's id; null for your own profile until something is saved in it. */
  profileId: string | null;
  /** The owner's name, as they last saved something in it. */
  ownerName: string | null;
  /** The caller's role on the open profile. */
  role: ProfileRole;
  permissions: ReadonlySet<Permission>;
}

const PREVIEW = {
  userId: "preview-user",
  organizationId: "preview-user",
  role: "ADMIN",
  email: "preview@example.test",
  name: "Preview owner",
} as const;

/**
 * `x-suger-access-via` absent means the browser (the Insulin console sends none); a value that isn't one of the three
 * counts as an API client, the most limited channel.
 */
export function readAccessVia(request: Request): AccessVia {
  const raw = request.headers.get("x-suger-access-via");
  const via = accessViaSchema.safeParse(raw?.trim().toLowerCase());
  return raw === null ? "browser" : via.success ? via.data : "api";
}

const IDENTITY_HEADERS = [
  "x-suger-user-id",
  "x-suger-organization-id",
  "x-suger-app-role",
  "x-suger-app-permissions",
  "x-suger-user-email",
  "x-suger-user-name",
];

/**
 * The platform's five-minute tick: `x-suger-access-via` exactly `schedule` and no identity at all. The gateway strips
 * every incoming `x-suger-*` header, so only its own tick can send one.
 */
export function isScheduleTick(request: Request): boolean {
  if (request.headers.get("x-suger-access-via") !== "schedule") return false;
  return IDENTITY_HEADERS.every((name) => !request.headers.has(name)) && getCurrentUser(request) === null;
}

/**
 * The person calling, or null: no identity, no usable e-mail address, or a request marked `schedule` (nobody, on every
 * route but the tick's).
 */
export function readPerson(request: Request): Person | null {
  if (request.headers.get("x-suger-access-via")?.trim().toLowerCase() === "schedule") return null;
  const user = getCurrentUser(request);
  const preview = user === null && import.meta.env.DEV && readAppEnv("SUGER_ACCESS_MODE") !== "console";
  const current = user ?? (preview ? PREVIEW : null);
  if (!current) return null;
  if (current.userId.length < 3 || current.userId.length > 80) return null;
  if (current.organizationId.length < 1 || current.organizationId.length > 128) return null;
  const email = emailSchema.safeParse(current.email ?? "");
  if (!email.success) return null;
  // The one reading of the channel, which the cap, the client id, the audit and the AI reads' count all follow.
  const accessVia = readAccessVia(request);
  const agent = accessVia === "browser" ? null : readAgent(request);
  return {
    userId: current.userId,
    email: email.data,
    name: current.name?.slice(0, 200) ?? null,
    accessVia,
    cap: agent?.cap ?? null,
    clientId: agent?.clientId ?? null,
    preview,
    tenantId: current.organizationId,
  };
}

/** An agent's or API client's id as Taxi keeps it: opaque, never parsed (`mcp_…` from G2, `ia_psa_…` from G3). */
const CLIENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * On `mcp` and `api`, the access the person gave their agent or client (`x-suger-app-role`, exactly VIEWER or EDITOR)
 * and its id (`x-suger-client-id`), as the gateway sends them, read from the raw headers. Anything else is refused, so
 * no route runs: getCurrentUser already turns away a role it doesn't know (a 401), and this the ones it knows that no
 * agent or client is given (ADMIN, and the console's OWNER and USER), and a missing or malformed id (403).
 */
function readAgent(request: Request): { cap: AgentAccess; clientId: string } {
  const role = request.headers.get("x-suger-app-role");
  if (role !== "VIEWER" && role !== "EDITOR") throw forbidden("AI agents and API clients reach Taxi only as Viewer or Editor");
  const clientId = request.headers.get("x-suger-client-id");
  if (clientId === null || !CLIENT_ID.test(clientId)) throw forbidden("This AI agent or API client isn't identified");
  return { cap: role, clientId };
}

/** The profile a request names (`?profile=<id>`), or null for the caller's own. A malformed id is a 400. */
export function profileParam(request: Request): string | null {
  const raw = new URL(request.url).searchParams.get(PROFILE_PARAM);
  if (raw === null || raw === "") return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    throw validation(`${PROFILE_PARAM} must be a profile's id`);
  }
  return raw.toLowerCase();
}

interface ProfileRow {
  id: string;
  owner: string;
  owner_name: string | null;
  role: ProfileRole | null;
}

/**
 * The caller on the profile they open: their own (no `?profile=`, or their own profile's id), where they are the
 * Owner, or one shared with them, with the role it was shared as. Any other id is not found, so nobody learns whether
 * a profile they can't open exists.
 */
export async function openProfile(db: D1Database, person: Person, requested: string | null): Promise<Caller> {
  if (requested === null) {
    const own = await db.prepare("SELECT id, owner_name FROM households WHERE org_id = ?").bind(person.email).first<{ id: string; owner_name: string | null }>();
    return asCaller(person, { owner: person.email, profileId: own?.id ?? null, ownerName: own?.owner_name ?? null, role: "OWNER" });
  }
  const row = await db
    .prepare(
      `SELECT h.id, h.org_id AS owner, h.owner_name, s.role
       FROM households h LEFT JOIN profile_shares s ON s.profile_id = h.id AND s.email = ?2
       WHERE h.id = ?1`,
    )
    .bind(requested, person.email)
    .first<ProfileRow>();
  if (!row) throw notFound("This profile doesn't exist or isn't shared with you");
  if (row.owner === person.email) return asCaller(person, { owner: row.owner, profileId: row.id, ownerName: row.owner_name, role: "OWNER" });
  if (!row.role) throw notFound("This profile doesn't exist or isn't shared with you");
  return asCaller(person, { owner: row.owner, profileId: row.id, ownerName: row.owner_name, role: row.role });
}

/** The caller on a profile: its role's permissions, capped at an agent's or API client's access (shared/access.ts). */
function asCaller(person: Person, profile: { owner: string; profileId: string | null; ownerName: string | null; role: ProfileRole }): Caller {
  return { ...person, ...profile, permissions: new Set(effectivePermissions(profile.role, person.accessVia, person.cap)) };
}
