import { Hono, type Context } from "hono";
import { z } from "zod";
import { COUNTRIES, FORM_LANGUAGES, PROFILE_QUERY, ROUTE_TABLE, fileRoutes, routes, yearKeySchema, type AnyRoute, type ApiCatalog, type Me, type YearKey } from "#shared";
import { openForTests, openYears, openedForTests } from "../shared/rules/index.ts";
import { platformReader } from "./lib/ai.ts";
import * as documents from "./lib/documents.ts";
import { getEstimate } from "./lib/estimate.ts";
import * as hints from "./lib/hints.ts";
import { craForms, printReturn, type FormSource } from "./lib/forms.ts";
import * as people from "./lib/people.ts";
import * as returns from "./lib/returns.ts";
import { ApiError, forbidden, logError, notFound, parseOr400, readJson } from "./lib/http.ts";
import { isScheduleTick, openProfile, profileParam, readPerson, type Caller, type Person } from "./lib/identity.ts";
import * as sharing from "./lib/sharing.ts";
import type { SlipReader } from "./lib/reader.ts";
import { testYearsOf, type TestYearsEnv } from "./lib/test-years.ts";
import { reportUsage, type MetricsEnv } from "./lib/usage-metrics.ts";
import { requireSameOrigin } from "./middleware/same-origin.ts";
import { securityHeaders } from "./middleware/security-headers.ts";

export type AppEnv = {
  /**
   * The D1 database, where the hourly usage report goes and where a share's e-mail is sent (router.ts): the platform's
   * addresses are absent in the local preview and in tests. On a local or test stack, the years it opens besides OPEN
   * (lib/test-years.ts).
   */
  Bindings: { DB: D1Database } & MetricsEnv & sharing.MailEnv & TestYearsEnv;
  Variables: { person: Person; origin: string };
};

export interface AppOptions {
  now?: () => number;
  /** What reads an uploaded slip for a profile; tests pass recorded answers. */
  reader?: (caller: Caller, db: D1Database, now: number) => SlipReader;
  /** The same-origin check on writes; off only in the dev server, where the console preview's origin differs. */
  enforceSameOrigin?: boolean;
  /** Where the CRA's print forms come from; tests pass blank stand-in pages. */
  forms?: FormSource;
}

type Params<R extends AnyRoute> = R["params"] extends z.ZodType ? z.infer<R["params"]> : Record<string, never>;

/**
 * What a route's handler gets: the caller on the profile they opened, its parsed params, the year they name and its
 * body, the database and the time.
 */
interface Call<R extends AnyRoute> {
  caller: Caller;
  /** Where the app is served from, for links in what it sends (a share's e-mail). */
  origin: string;
  /** The Worker's environment, for what it sends through the platform (a share's e-mail). */
  env: AppEnv["Bindings"];
  params: Params<R>;
  /** The year the path names, on a route with one: resolved once for the request, before the body is read. */
  year: Params<R> extends { year: YearKey } ? people.YearRef : undefined;
  body: R["body"] extends z.ZodType ? z.infer<R["body"]> : undefined;
  db: D1Database;
  now: number;
  /** The raw request, for a route that takes a file rather than JSON. */
  request: Request;
}
type Answer<R extends AnyRoute> = R["response"] extends z.ZodType ? z.infer<R["response"]> | { status: 201; body: z.infer<R["response"]> } : void;

export function createApp(options: AppOptions = {}) {
  const now = options.now ?? Date.now;
  const readerFor = options.reader ?? platformReader;
  const app = new Hono<AppEnv>();

  app.use("*", securityHeaders());
  app.use("*", async (c, next) => {
    c.set("origin", new URL(c.req.url).origin);
    // The years a local or test stack opens besides OPEN, from its switch (lib/test-years.ts): none in production. Set
    // for each request, from the Worker's environment, which is the same for every request it serves.
    openForTests(testYearsOf(c.env));
    await next();
  });
  app.get("/api/health", (c) => c.json({ ok: true, service: "taxi" }));

  // The platform's tick, every five minutes (package.json `insulin.scheduled`): the hourly usage report, sent by the
  // first tick of each hour. It carries no identity and no Origin, so it comes before both checks, and it is never in
  // the catalog.
  app.post("/api/scheduled", async (c) => {
    if (!isScheduleTick(c.req.raw)) throw forbidden("Only the platform can call this");
    return c.json({ metrics: await reportUsage(c.env.DB, c.env, now()) });
  });

  if (options.enforceSameOrigin ?? !import.meta.env.DEV) app.use("/api/*", requireSameOrigin());
  // Who is calling, before any route: through an AI agent or API client, refused here unless its access and id are as
  // the gateway sends them (identity.ts readAgent), so no route runs for it.
  app.use("/api/*", async (c, next) => {
    const person = readPerson(c.req.raw);
    if (!person) return c.json({ error: { code: "unauthenticated", message: "Open this app from Insulin Apps" } }, 401);
    c.set("person", person);
    await next();
  });

  /** The caller on the profile the request opens (`?profile=`), or on their own for a route about the caller. */
  async function callerOf(c: Context<AppEnv>, profile: boolean): Promise<Caller> {
    return openProfile(c.env.DB, c.get("person"), profile ? profileParam(c.req.raw) : null);
  }

  /**
   * The year a path names, resolved once for the request (people.resolveYear): 404 when not started or not open for its
   * country, 409 when ambiguous.
   */
  const resolve = (db: D1Database, caller: Caller, key: YearKey) => people.resolveYear(db, caller.owner, key);

  /** Mounts a route of the table: its permission, its params and body checked, its answer checked against the contract. */
  function mount<R extends AnyRoute>(route: R, handle: (call: Call<R>) => Promise<Answer<R>>) {
    app.on(route.method, route.path, async (c: Context<AppEnv>) => {
      const caller = await callerOf(c, route.profile !== false);
      // Sharing is for people in the browser: AI agents and API clients use what is shared with them, and don't see with
      // whom else (AGENTS.md).
      if ("browserOnly" in route && route.browserOnly && caller.accessVia !== "browser") throw forbidden("Sharing is done in the browser, by a person");
      if (route.permission && !caller.permissions.has(route.permission)) {
        throw forbidden(forbiddenMessage(route.permission));
      }
      // A path param that fails its schema names nothing that exists.
      const params = route.params ? (route.params as z.ZodType<Record<string, unknown>>).safeParse(c.req.param()) : null;
      if (params && !params.success) throw notFoundParam(params.error.issues);
      // A year that isn't started, or isn't open for its country, is refused before anything else is read.
      const key = params?.data.year as YearKey | undefined;
      const year = key ? await resolve(c.env.DB, caller, key) : undefined;
      const body = route.body ? parseOr400(route.body as z.ZodType, await readJson(c.req.raw), "request body") : undefined;
      const answer = await handle({ caller, params: params?.data ?? {}, year, body, db: c.env.DB, now: now(), request: c.req.raw, origin: c.get("origin"), env: c.env } as Call<R>);
      if (route.response === null) return c.body(null, 204);
      const created = typeof answer === "object" && answer !== null && "status" in answer && answer.status === 201;
      const payload = (route.response as z.ZodType).parse(created ? (answer as { body: unknown }).body : answer);
      return c.json(payload, created ? 201 : 200);
    });
  }

  mount(routes.getMe, async ({ caller }) => meOf(caller));
  mount(routes.getCatalog, async ({ caller }) => catalogFor(caller));
  mount(routes.listProfiles, async ({ caller, db }) => sharing.listProfiles(db, caller));
  mount(routes.listShares, async ({ caller, db }) => sharing.listShares(db, caller));
  mount(routes.createShare, async ({ caller, body, db, now, origin, env, request }) => ({
    status: 201,
    body: await sharing.createShare(db, caller, body, now, { origin, mail: sharing.mailConfig(env, request) }),
  }));
  mount(routes.updateShare, async ({ caller, params, body, db, now }) => sharing.updateShare(db, caller, params.id, body, now));
  mount(routes.removeShare, async ({ caller, params, db, now }) => sharing.removeShare(db, caller, params.id, now));
  mount(routes.listYears, async ({ caller, db }) => people.listYears(db, caller.owner, COUNTRIES.map((country) => ({ country, years: openYears(country) }))));
  mount(routes.startYear, async ({ caller, body, db, now }) => {
    const { view, created } = await people.startYear(db, caller, body.year, body.country, body.people, now);
    return created ? { status: 201, body: view } : view;
  });
  mount(routes.getYear, async ({ caller, year, db }) => people.getYear(db, caller.owner, year));
  mount(routes.getEstimate, async ({ caller, year, db }) => getEstimate(db, caller.owner, year));
  mount(routes.listHints, async ({ caller, year, db }) => hints.listHints(db, caller.owner, year));
  mount(routes.decideHint, async ({ caller, params, year, body, db, now }) => hints.decideHint(db, caller, year, params.hint, body, now));
  mount(routes.setYearPeople, async ({ caller, year, body, db, now }) => people.setYearPeople(db, caller, year, body, now));
  mount(routes.savePersonalInfo, async ({ caller, year, body, db, now }) => people.savePersonalInfo(db, caller, year, body, now));
  mount(routes.listDocuments, async ({ caller, year, db }) => documents.listDocuments(db, caller.owner, year));
  mount(routes.uploadDocument, async ({ caller, year, db, now, request }) => documents.uploadDocument(db, caller, year, request, readerFor(caller, db, now), now));
  mount(routes.readDocumentAgain, async ({ caller, params, year, db, now }) => documents.readDocumentAgain(db, caller, year, params.id, readerFor(caller, db, now), now));
  mount(routes.deleteDocument, async ({ caller, params, year, body, db, now }) => documents.deleteDocument(db, caller, year, params.id, body.revision, now));
  // A stored file's bytes, to show it beside the numbers read from it: not JSON, so outside the route table.
  app.get(fileRoutes.documentFile.path, async (c) => {
    const caller = await callerOf(c, true);
    if (!caller.permissions.has(fileRoutes.documentFile.permission)) throw forbidden();
    const key = yearKeySchema.safeParse(c.req.param("year"));
    if (!key.success) throw notFoundParam(key.error.issues);
    const file = await documents.documentFile(c.env.DB, caller.owner, await resolve(c.env.DB, caller, key.data), c.req.param("id"));
    return new Response(file.bytes, {
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  // A return printed on the CRA's forms, with its worksheet, as a PDF to save: not JSON, so outside the route table.
  // ?language=fr prints Revenu Québec's forms on their French versions.
  app.get(fileRoutes.returnForms.path, async (c) => {
    const caller = await callerOf(c, true);
    if (!caller.permissions.has(fileRoutes.returnForms.permission)) throw forbidden();
    const key = yearKeySchema.safeParse(c.req.param("year"));
    if (!key.success) throw notFoundParam(key.error.issues);
    const language = parseOr400(z.enum(FORM_LANGUAGES).default("en"), c.req.query("language"), "language");
    const year = await resolve(c.env.DB, caller, key.data);
    const pdf = await printReturn(c.env.DB, caller.owner, year, c.req.param("personId"), options.forms ?? craForms, now(), language);
    return new Response(pdf.bytes, {
      headers: {
        "Content-Type": "application/pdf",
        // Opened in a tab to look at, or saved with ?download=1.
        "Content-Disposition": `${c.req.query("download") ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(pdf.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  mount(routes.saveAnswers, async ({ caller, year, body, db, now }) => returns.saveAnswers(db, caller, year, body, now));
  mount(routes.listSlips, async ({ caller, year, db }) => returns.listSlips(db, caller.owner, year));
  mount(routes.addSlip, async ({ caller, year, body, db, now }) => ({ status: 201, body: await returns.addSlip(db, caller, year, body, now) }));
  mount(routes.updateSlip, async ({ caller, params, year, body, db, now }) => returns.updateSlip(db, caller, year, params.id, body, now));
  mount(routes.removeSlip, async ({ caller, params, year, body, db, now }) => returns.removeSlip(db, caller, year, params.id, body.revision, now));
  mount(routes.confirmSlips, async ({ caller, year, body, db, now }) => returns.confirmSlips(db, caller, year, body, now));
  mount(routes.listPeople, async ({ caller, db }) => ({ people: await people.listPeople(db, caller.owner) }));
  mount(routes.addPerson, async ({ caller, body, db, now }) => ({ status: 201, body: await people.addPerson(db, caller, body, now) }));
  mount(routes.updatePerson, async ({ caller, params, body, db, now }) => people.updatePerson(db, caller, params.id, body, now));
  mount(routes.removePerson, async ({ caller, params, db, now }) => people.removePerson(db, caller, params.id, now));
  app.all("/api/*", () => {
    throw notFound("Unknown API route");
  });

  app.onError((error, c) => {
    if (error instanceof ApiError) return error.toResponse();
    logError("unhandled_error", error, { method: c.req.method, route: c.req.routePath || "unmatched" });
    return new ApiError("internal", "Something went wrong").toResponse();
  });
  return app;
}

/**
 * A path param that fails its schema names nothing that exists. A year not open for its country (or for any) says so
 * (yearKeySchema's own issue); anything else is simply not found.
 */
function notFoundParam(issues: readonly z.core.$ZodIssue[]): ApiError {
  return notFound(issues.find((issue) => issue.code === "custom" && (issue.path.length === 0 || issue.path[0] === "year"))?.message);
}

function forbiddenMessage(permission: string): string {
  if (permission === "taxi.prepare") return "Your role on this profile can view returns but not change them";
  if (permission === "taxi.share") return "Only the profile's owner and its admins share it";
  return "You do not have permission to do that";
}

function meOf(caller: Caller): Me {
  const own = caller.owner === caller.email;
  const opened = openedForTests();
  return {
    user: { id: caller.userId, email: caller.email, displayName: caller.name },
    role: caller.role,
    permissions: [...caller.permissions],
    accessVia: caller.accessVia,
    preview: caller.preview,
    // Your own profile is named after you until you save something in it (people.ts keeps the name then).
    profile: { id: caller.profileId, owner: { email: caller.owner, name: caller.ownerName ?? (own ? caller.name : null) }, own },
    // A local or test stack's years, for the browser's own checks of a year (lib/test-years.ts); never in production.
    ...(opened.length === 0 ? {} : { openedForTests: opened }),
  };
}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...document } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return document;
}

/**
 * `GET /api/catalog`: only the routes the caller may use on the open profile (sharing only in the browser), with their
 * bodies as JSON Schema and the `profile` query of those that act on a profile, then those that answer with a file.
 */
export function catalogFor(caller: Pick<Caller, "permissions" | "accessVia">): ApiCatalog {
  const pathOf = (path: string) => path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, "{$1}");
  const usable = (route: AnyRoute) =>
    (route.permission === null || caller.permissions.has(route.permission)) && !("browserOnly" in route && route.browserOnly && caller.accessVia !== "browser");
  return {
    endpoints: [
      ...ROUTE_TABLE.filter(usable).map((route) => ({
        method: route.method,
        path: pathOf(route.path),
        summary: route.summary,
        query: "profile" in route && route.profile === false ? null : PROFILE_QUERY,
        body: route.body ? jsonSchemaOf(route.body) : null,
        idempotencyKey: false,
      })),
      ...Object.values(fileRoutes)
        .filter((route) => caller.permissions.has(route.permission))
        .map((route) => ({ method: route.method, path: pathOf(route.path), summary: route.summary, query: route.query, body: null, idempotencyKey: false })),
    ],
  };
}
