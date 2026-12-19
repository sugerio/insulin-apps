import type { Handler } from "hono";
import { insertAudit } from "../lib/audit.ts";
import { ApiError, clientIp, log, userAgent } from "../lib/http.ts";
import type { AppDeps, AppEnv } from "../types.ts";

/**
 * A refused attempt on the admin's own stakeholder record or holdings (the ledger rules) is audited as `access.denied`,
 * like the registration point's denials, dry run or not; the 403 itself is unchanged.
 */
export function auditingSelfDealing(deps: AppDeps, handler: Handler<AppEnv>): Handler<AppEnv> {
  return async (c, next) => {
    try {
      return await handler(c, next);
    } catch (error) {
      if (error instanceof ApiError && error.code === "self_dealing") {
        const auth = c.get("auth");
        await insertAudit(c.env.DB, {
          occurredAt: deps.now(), orgId: c.get("org").id, actorUserId: auth.user.id, actorEmail: auth.user.email,
          authMethod: auth.authMethod, action: "access.denied", result: "denied", reason: "self_dealing",
          ip: clientIp(c), userAgent: userAgent(c), details: { method: c.req.method, path: c.req.path },
        }).run().catch((failure: unknown) => log("audit_write_failed", { action: "access.denied", errorClass: (failure as Error).name }));
      }
      throw error;
    }
  };
}
