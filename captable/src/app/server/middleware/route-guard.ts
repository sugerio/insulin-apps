import type { MiddlewareHandler } from "hono";
import { api } from "#shared";
import { ApiError, BodyTooLargeError, forbidden, readBodyText } from "../lib/http.ts";
import type { AppEnv } from "../types.ts";

/**
 * The rules that hold for a route whatever its handler: an app-admin-only route refuses anyone else, and a
 * request that doesn't come from a person in the browser is refused what stays in a browser (shared/api/browser-only.ts),
 * a whole route or a field of its body. It runs after the company check, so a company the caller can't see stays 404.
 */
export function routeGuard(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const route = api.routeFor(c.req.method, c.req.path);
    if (route) {
      const auth = c.get("auth");
      if (route.adminOnly && !auth.appAdmin) throw forbidden("Only an app admin can do this");
      if (auth.accessVia !== "browser") {
        const reason = api.browserOnlyReason(route.id) ?? (await refusedField(c.req.raw, route));
        if (reason) throw forbidden(reason);
      }
    }
    await next();
  };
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
