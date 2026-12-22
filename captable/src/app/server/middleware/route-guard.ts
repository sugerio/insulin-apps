import type { Context, MiddlewareHandler } from "hono";
import { api } from "#shared";
import { companyFreeze } from "../lib/access/freeze.ts";
import { insertAudit } from "../lib/audit.ts";
import { ApiError, BodyTooLargeError, clientIp, forbidden, log, readBodyText, userAgent } from "../lib/http.ts";
import type { AppDeps, AppEnv } from "../types.ts";

/** The company a route's path names: `/api/orgs/:orgId/…` and `/api/admin/orgs/:orgId/…`. */
const COMPANY_IN_PATH = /^\/api\/(?:admin\/)?orgs\/([^/]+)(?:\/|$)/;

/**
 * The rules that hold for a route whatever its handler: an app-admin-only route refuses anyone else; a request that
 * doesn't come from a person in the browser is refused what stays in a browser (shared/api/browser-only.ts), a whole
 * route or a field of its body; and while a company is frozen, every write to it but the routes marked `whileFrozen`
 * answers 403 `org_read_only`, audited. It runs after the company check, so a company the caller can't see stays 404.
 */
export function routeGuard(deps: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const route = api.routeFor(c.req.method, c.req.path);
    if (route) {
      const auth = c.get("auth");
      if (route.adminOnly && !auth.appAdmin) throw forbidden("Only an app admin can do this");
      if (auth.accessVia !== "browser") {
        const reason = api.browserOnlyReason(route.id) ?? (await refusedField(c.req.raw, route));
        if (reason) throw forbidden(reason);
      }
      if (route.method !== "GET" && !route.whileFrozen) await refuseWhileFrozen(c, deps);
    }
    await next();
  };
}

async function refuseWhileFrozen(c: Context<AppEnv>, deps: AppDeps): Promise<void> {
  const orgId = COMPANY_IN_PATH.exec(c.req.path)?.[1];
  const auth = c.get("auth");
  // A company the caller can't see is the handler's 404, never a hint that it is frozen.
  if (!orgId || !auth.orgAccess.has(orgId)) return;
  await refuseFrozenCompany(c, deps, orgId);
}

/** 403 `org_read_only`, audited, while the company is frozen: for a holder's own writes too, which name it in the portal's path. */
export async function refuseFrozenCompany(c: Context<AppEnv>, deps: AppDeps, orgId: string): Promise<void> {
  const auth = c.get("auth");
  const reason = await companyFreeze(c.env.DB, orgId, deps.now());
  if (!reason) return;
  await insertAudit(c.env.DB, {
    occurredAt: deps.now(), orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
    action: "access.denied", result: "denied", reason: "org_read_only", ip: clientIp(c), userAgent: userAgent(c),
    details: { method: c.req.method, path: c.req.path, freeze: reason },
  }).run().catch((failure: unknown) => log("audit_write_failed", { action: "access.denied", errorClass: (failure as Error).name }));
  throw new ApiError("forbidden", api.FREEZE_TEXT[reason], undefined, { reason: "org_read_only" });
}

/** Why a field of the body stays in a browser, read from a copy so the handler still reads the body itself. */
async function refusedField(request: Request, route: api.AnyRoute): Promise<string | null> {
  const refuse = api.BROWSER_ONLY_FIELDS[route.id];
  if (!refuse || route.body.kind !== "json") return null;
  let text: string;
  try {
    text = await readBodyText(request.clone(), route.body.maxBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw new ApiError("payload_too_large", "Request body is too large");
    throw error;
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null; // the handler answers 400 for it
  }
  return refuse(body);
}
