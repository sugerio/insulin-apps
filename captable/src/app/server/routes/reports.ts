import { api } from "#shared";
import { Hono, type Context } from "hono";
import { insertAudit, type AuditEntry } from "../lib/audit.ts";
import { ApiError, clientIp, notFound, readJson, userAgent } from "../lib/http.ts";
import { commitIdempotent, prepareIdempotency } from "../lib/idempotency.ts";
import { fullWindow, rateLimited, runLimited } from "../lib/rate-limits.ts";
import { loadReadContext, userActorLabels, type Viewer } from "../lib/read/context.ts";
import { getSnapshotRow, prepareSnapshot, SNAPSHOT_VIEWER, snapshotBytes, snapshotJson, type SnapshotRow } from "../lib/snapshots.ts";
import { writeCsv } from "../lib/reports/csv.ts";
import { buildReport, reportJsonSheets, type ReportParameters } from "../lib/reports/reports.ts";
import { writeXlsx } from "../lib/reports/xlsx.ts";
import type { AppDeps, AppEnv } from "../types.ts";

const LABELS: Record<api.ReportKey, string> = {
  "cap-table": "CapTable",
  "raw-cap-table": "RawCapTable",
  stakeholders: "Stakeholders",
  "vesting-details": "VestingDetails",
  "exercise-history": "ExerciseHistory",
  "audit-log": "AuditLog",
};

function issuesOf(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) {
  return error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));
}

function contentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename*=UTF-8''${encoded}`;
}

function filename(company: string, key: api.ReportKey, extension: api.ReportFormat, date: string): string {
  const stem = company.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "") || "Company";
  return `${stem}_${LABELS[key]}_${date}.${extension}`;
}

function headers(type: string, filenameValue: string): HeadersInit {
  return {
    "Content-Type": type,
    "Content-Disposition": contentDisposition(filenameValue),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  };
}

function completedStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

const FILTERS: Record<api.ReportKey, ReadonlySet<string>> = {
  "cap-table": new Set(["asOf", "asKnownAt"]),
  "raw-cap-table": new Set(["asOf", "asKnownAt"]),
  stakeholders: new Set(["asOf"]),
  "vesting-details": new Set(["asOf", "asKnownAt"]),
  "exercise-history": new Set(["from", "to"]),
  "audit-log": new Set(["from", "to"]),
};

function validateParameters(c: Context<AppEnv>, key: api.ReportKey): void {
  const allowed = new Set(["format", "includePii", ...FILTERS[key]]);
  for (const parameter of new URL(c.req.url).searchParams.keys()) {
    if (!allowed.has(parameter)) {
      throw new ApiError("validation_failed", `${parameter} is not supported for the ${key} report`, [
        { path: parameter, message: `Remove ${parameter}; supported parameters are ${[...allowed].join(", ")}` },
      ]);
    }
  }
}

/** Counts the export against the person's limits and audits it, in one batch: a 429 to answer over a limit, else null. */
async function auditExport(
  c: Context<AppEnv>,
  deps: AppDeps,
  key: api.ReportKey,
  format: api.ReportFormat,
  params: ReportParameters,
  report: Awaited<ReturnType<typeof buildReport>>,
  requestedIncludePii: boolean | undefined,
  includePii: boolean,
): Promise<Response | null> {
  const now = deps.now();
  const auth = c.get("auth");
  const org = c.get("org");
  const details: Record<string, unknown> = {
    reportKey: key, format, rowCount: report.rowCount,
    requestedIncludePii: requestedIncludePii ?? null, includePii,
    ledgerSeq: report.ledgerSeq, ledgerHeadHash: report.ledgerHeadHash, engineVersion: report.engineVersion,
    deliveryState: format === "csv" ? "started" : "generated",
  };
  if (FILTERS[key].has("asOf")) details.asOf = report.asOf;
  if (FILTERS[key].has("asKnownAt")) details.asKnownAt = report.asKnownAt;
  if (FILTERS[key].has("from")) details.from = params.from ?? null;
  if (FILTERS[key].has("to")) details.to = params.to ?? null;
  return runLimited(c.env.DB, auth.user.id, now, { export: true }, [insertAudit(c.env.DB, {
    occurredAt: now,
    orgId: org.id,
    actorUserId: auth.user.id,
    actorEmail: auth.user.email,
    authMethod: auth.authMethod,
    action: `export.${key}`,
    targetType: "report",
    targetId: key,
    result: "success",
    ip: clientIp(c),
    userAgent: userAgent(c),
    requestId: c.req.header("CF-Ray") ?? null,
    details,
  })]);
}

/** An audit row for a snapshot, by the caller. */
function snapshotAudit(c: Context<AppEnv>, action: string, id: string, now: number, details: Record<string, unknown>, problem?: string): AuditEntry {
  const auth = c.get("auth");
  return {
    occurredAt: now, orgId: c.get("org").id, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
    action, targetType: "snapshot", targetId: id, result: problem ? "error" : "success", reason: problem ?? null,
    ip: clientIp(c), userAgent: userAgent(c), requestId: c.req.header("CF-Ray") ?? null, details,
  };
}

function snapshotId(c: Context<AppEnv>): string {
  const id = c.req.param("id") ?? "";
  // A path segment that doesn't parse is 404, never 400.
  if (!api.uuidSchema.safeParse(id).success) throw notFound("Snapshot not found");
  return id;
}

function viewer(c: Context<AppEnv>, includePii: boolean): Viewer {
  const auth = c.get("auth");
  const org = c.get("org");
  return { access: org.access, fullAccess: auth.fullAccess, pii: includePii, userId: auth.user.id, email: auth.user.email };
}

function jsonResponse(
  key: api.ReportKey,
  generatedAt: number,
  includePii: boolean,
  report: Awaited<ReturnType<typeof buildReport>>,
): string {
  return JSON.stringify(api.reportJsonSchema.parse({
    reportKey: key,
    generatedAt,
    asOf: report.asOf,
    asKnownAt: report.asKnownAt,
    ledgerSeq: report.ledgerSeq,
    ledgerHeadHash: report.ledgerHeadHash,
    engineVersion: report.engineVersion,
    includePii,
    sheets: reportJsonSheets(report),
  }));
}

export function reportRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>();
  routes.on("HEAD", "/reports/:reportKey", (c) => c.body(null, 405, { Allow: "GET" }));
  routes.get("/reports/:reportKey", async (c) => {
    // Hono dispatches HEAD through GET even when an explicit HEAD handler is registered.
    if (c.req.method === "HEAD") return c.body(null, 405, { Allow: "GET" });
    const keyResult = api.reportKeySchema.safeParse(c.req.param("reportKey"));
    if (!keyResult.success) throw new ApiError("not_found", "Report not found");
    validateParameters(c, keyResult.data);
    const parsed = api.reportQuerySchema.safeParse(c.req.query());
    if (!parsed.success) throw new ApiError("validation_failed", "Some query parameters are invalid", issuesOf(parsed.error));
    const key = keyResult.data;
    const format = api.resolveReportFormat(key, parsed.data.format);
    if (format === null) throw new ApiError("validation_failed", `${key} is not available as ${parsed.data.format}`);
    if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) {
      throw new ApiError("validation_failed", "from must be on or before to", [{ path: "from", message: "Use a date on or before to" }]);
    }
    const org = c.get("org");
    // Console administrators have PII access; holders cannot reach report routes.
    const requestedPii = parsed.data.includePii ?? org.pii;
    const includePii = org.pii && requestedPii;
    const params: ReportParameters = {
      asOf: parsed.data.asOf,
      asKnownAt: parsed.data.asKnownAt,
      from: parsed.data.from,
      to: parsed.data.to,
    };
    const now = deps.now();
    // A cheap check before the report is built; the counters in the audit's batch decide.
    const full = await fullWindow(c.env.DB, c.get("auth").user.id, now, { export: true });
    if (full) return rateLimited(full);
    const context = await loadReadContext(c.env.DB, c.get("config"), org.id, viewer(c, includePii), now);
    const report = await buildReport(context, key, params);
    const fileDate = report.asOf ?? parsed.data.to ?? context.today;
    const name = filename(context.org.display_name, key, format, fileDate);
    // Materialize and validate every byte before durable side effects. CSV records a generated/started export because
    // HTTP cannot prove that a client retained the whole response after the first byte.
    const body = format === "csv"
      ? new TextEncoder().encode(writeCsv([[...report.sheets[0]!.columns.map((column) => column.header)], ...report.sheets[0]!.rows]))
      : format === "xlsx" ? writeXlsx(report.sheets) : jsonResponse(key, now, includePii, report);
    const response = new Response(format === "csv" ? completedStream(body as Uint8Array) : body as BodyInit, {
      headers: headers(api.REPORT_CONTENT_TYPES[format], name),
    });
    return (await auditExport(c, deps, key, format, params, report, parsed.data.includePii, includePii)) ?? response;
  });

  // Snapshots: taken by people who record changes, read by everyone with the cap table; the full JSON is an export.
  routes.get("/snapshots", async (c) => {
    const org = c.get("org");
    const { results } = await c.env.DB.prepare("SELECT * FROM cap_table_snapshots WHERE org_id = ? ORDER BY created_at DESC, rowid DESC")
      .bind(org.id).all<SnapshotRow>();
    const labels = await userActorLabels(c.env.DB, results.map((row) => row.created_by), org.pii);
    return c.json(api.snapshotListSchema.parse({
      items: results.map((row) => snapshotJson(row, row.created_by ? labels.get(row.created_by) ?? null : null)),
    }));
  });
  routes.post("/snapshots", async (c) => {
    const body = await readJson(c, api.createSnapshotRequestSchema);
    const org = c.get("org");
    const auth = c.get("auth");
    const mutation = await prepareIdempotency(c, org.id, "POST /api/orgs/:orgId/snapshots", body);
    if (mutation.replay) return mutation.replay;
    const now = deps.now();
    const context = await loadReadContext(c.env.DB, c.get("config"), org.id, SNAPSHOT_VIEWER, now);
    if (body.asOfDate > context.today) {
      throw new ApiError("invariant_violation", "A snapshot can't be taken as of a future date", undefined, {
        violations: [{ code: "SNAPSHOT_DATE_IN_FUTURE", message: `A snapshot is taken as of today (${context.today}) or earlier` }],
      });
    }
    const { row, statements } = await prepareSnapshot(context, {
      kind: body.kind, asOfDate: body.asOfDate, note: body.note ?? null, createdBy: auth.user.id, now,
      consoleOrganizationId: auth.consoleOrganizationId,
    });
    const answer = snapshotJson(row, (await userActorLabels(c.env.DB, [auth.user.id], org.pii)).get(auth.user.id) ?? null);
    const replay = await commitIdempotent(c.env.DB, mutation, [
      ...statements,
      insertAudit(c.env.DB, snapshotAudit(c, "snapshot.created", row.id, now, {
        kind: row.kind, asOfDate: row.as_of_date, ledgerSeq: row.ledger_seq, documentId: row.document_id, sha256: row.sha256,
      })),
    ], 201, answer, now);
    return replay ?? c.json(answer, 201);
  });
  routes.get("/snapshots/:id", async (c) => {
    const org = c.get("org");
    const row = await getSnapshotRow(c.env.DB, org.id, snapshotId(c));
    const labels = await userActorLabels(c.env.DB, [row.created_by], org.pii);
    return c.json(snapshotJson(row, row.created_by ? labels.get(row.created_by) ?? null : null));
  });
  routes.on("HEAD", "/snapshots/:id/full", (c) => c.body(null, 405, { Allow: "GET" }));
  routes.get("/snapshots/:id/full", async (c) => {
    if (c.req.method === "HEAD") return c.body(null, 405, { Allow: "GET" });
    const org = c.get("org");
    const userId = c.get("auth").user.id;
    const row = await getSnapshotRow(c.env.DB, org.id, snapshotId(c));
    const now = deps.now();
    const full = await fullWindow(c.env.DB, userId, now, { export: true });
    if (full) return rateLimited(full);
    // Every byte is read and checked against the SHA-256 kept with the snapshot before anything is audited as delivered.
    const read = await snapshotBytes(c.env.DB, row);
    if ("problem" in read) {
      await insertAudit(c.env.DB, snapshotAudit(c, "export.snapshot", row.id, now, { documentId: row.document_id }, read.problem)).run();
      throw new ApiError("internal", read.problem === "digest_mismatch" ? "The snapshot's JSON doesn't match its SHA-256" : "The snapshot's JSON is unavailable");
    }
    const refused = await runLimited(c.env.DB, userId, now, { export: true }, [insertAudit(c.env.DB, snapshotAudit(c, "export.snapshot", row.id, now, {
      kind: row.kind, asOfDate: row.as_of_date, ledgerSeq: row.ledger_seq, sha256: row.sha256,
    }))]);
    if (refused) return refused;
    const name = await c.env.DB.prepare("SELECT filename FROM documents WHERE org_id = ? AND id = ?").bind(org.id, row.document_id).first<string>("filename");
    return new Response(read.bytes, { headers: headers("application/json", name ?? `Snapshot_${row.as_of_date}.json`) });
  });
  return routes;
}
