import { api, engine } from "#shared";
import type { AppConfig } from "../config.ts";
import { insertAudit } from "../audit.ts";
import { bytesToHex } from "../encoding.ts";
import { uuidFromSeed } from "../esign/envelopes.ts";
import { freezeStatements } from "../documents/freeze.ts";
import { DocumentStore } from "../documents/store.ts";
import type { DocumentLinkRow, DocumentRow } from "../documents/types.ts";
import { ApiError, log } from "../http.ts";
import { notFrozenSql } from "../access/freeze.ts";
import { loadReadContext, replayed, type ReadContext, type Viewer } from "../read/context.ts";
import { legendsOf, securityTermsOf } from "../read/securities.ts";
import { certificatePdf, type CertificateContent } from "./pdf.ts";

/**
 * Stock certificates Cap Table generates. A certificate is a document derived from the ledger, never a ledger fact: an
 * outstanding share lot gets its PDF the first time someone asks for it, and right after the command that issues it.
 * The PDF is a frozen document (kind CERTIFICATE, source generated) linked to the lot by a link whose id follows from the
 * lot, so a second request that generated it at the same time fails its batch and answers with the first one. A lot with no certificate record gets one in `certificates`
 * (number: the lot's display ID); an imported record keeps its row and gains the PDF by the link. Whether a certificate
 * is current or void is worked out from the replayed ledger, never stored: once the lot is cancelled, repurchased,
 * transferred, converted or reversed it reads VOID, and a reversal of that change makes it current again. The holder's
 * view offers only a current certificate; admins can still download a void one, which is kept.
 */

export type CertificateStatus = (typeof api.CERTIFICATE_STATUSES)[number];

/** A lot's certificate as the admin and holder views read it. */
export interface LotCertificate {
  /** The `certificates` row. */
  id: string;
  number: string;
  status: CertificateStatus;
  documentId: string | null;
  /** The PDF is one Cap Table generated (not an imported or restored file). */
  generated: boolean;
}

interface CertificateRow {
  id: string;
  security_id: string;
  certificate_number: string;
  status: CertificateStatus;
  document_id: string | null;
}

const SYSTEM_VIEWER: Viewer = { access: "admin_rw", fullAccess: true, pii: true, userId: null, email: null };

const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska",
  NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina",
  ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

/** "US-DE" → "Delaware"; another code as it is. */
export function stateName(jurisdiction: string): string {
  const code = jurisdiction.startsWith("US-") ? jurisdiction.slice(3) : jurisdiction;
  return STATES[code] ?? jurisdiction;
}

/** A lot that carries a current certificate: shares, issued, never retracted, and still outstanding. */
export function holdsCertificate(security: engine.SecurityState | undefined): security is engine.SecurityState {
  return security !== undefined && security.issued && !security.retracted && security.identity.family === "STOCK"
    && security.status === "OUTSTANDING" && security.outstanding.isPositive();
}

/** A recorded status as of the ledger: an issued certificate of a lot that no longer holds one reads VOID. */
export function effectiveStatus(status: CertificateStatus, security: engine.SecurityState | undefined): CertificateStatus {
  return status === "ISSUED" && !holdsCertificate(security) ? "VOID" : status;
}

/**
 * Every lot's certificate (one security, or all), with its status as of `state`: the issued record wins, otherwise the
 * latest stays as history, and a record without a PDF of its own takes the one Cap Table generated for the lot.
 */
export async function lotCertificates(db: D1Database, orgId: string, state: engine.LedgerState, securityId?: string): Promise<Map<string, LotCertificate>> {
  const only = securityId === undefined ? "" : " AND security_id = ?2";
  const linkOnly = securityId === undefined ? "" : " AND l.security_id = ?2";
  const binds = securityId === undefined ? [orgId] : [orgId, securityId];
  const [rows, generated] = await db.batch([
    db.prepare(`SELECT id, security_id, certificate_number, status, document_id FROM certificates WHERE org_id = ?1${only} ORDER BY created_at, id`).bind(...binds),
    db.prepare(
      `SELECT l.security_id, d.id FROM document_links l JOIN documents d ON d.org_id = l.org_id AND d.id = l.document_id
       WHERE l.org_id = ?1 AND l.role = 'CERTIFICATE' AND l.revoked_at IS NULL AND l.security_id IS NOT NULL
         AND d.kind = 'CERTIFICATE' AND d.source = 'generated'${linkOnly}`,
    ).bind(...binds),
  ]);
  const generatedBySecurity = new Map(((generated?.results ?? []) as { security_id: string; id: string }[]).map((row) => [row.security_id, row.id]));
  const certificates = new Map<string, LotCertificate>();
  for (const row of (rows?.results ?? []) as CertificateRow[]) {
    const existing = certificates.get(row.security_id);
    if (existing && existing.status === "ISSUED") continue;
    const generatedId = generatedBySecurity.get(row.security_id) ?? null;
    const documentId = row.document_id ?? generatedId;
    certificates.set(row.security_id, {
      id: row.id,
      number: row.certificate_number,
      status: row.status,
      documentId,
      generated: documentId !== null && documentId === generatedId,
    });
  }
  for (const [lot, certificate] of certificates) certificates.set(lot, { ...certificate, status: effectiveStatus(certificate.status, state.securities.get(lot)) });
  return certificates;
}

/** What the certificate of `security` says, from the company's records now. */
async function certificateContent(ctx: ReadContext, state: engine.LedgerState, security: engine.SecurityState, number: string): Promise<CertificateContent> {
  const classId = security.identity.stockClassId!;
  const [holder, stockClass, signatories] = await ctx.db.batch([
    ctx.db.prepare("SELECT display_name, legal_name FROM stakeholders WHERE org_id = ? AND id = ?").bind(ctx.org.id, security.identity.stakeholderId),
    ctx.db.prepare("SELECT name, class_type, par_value, currency FROM stock_classes WHERE org_id = ? AND id = ?").bind(ctx.org.id, classId),
    ctx.db.prepare("SELECT name, title, capabilities FROM org_signatories WHERE org_id = ? AND active = 1 ORDER BY created_at, id").bind(ctx.org.id),
  ]);
  const holderRow = (holder?.results ?? [])[0] as { display_name: string; legal_name: string | null } | undefined;
  const classRow = (stockClass?.results ?? [])[0] as { name: string; class_type: "COMMON" | "PREFERRED"; par_value: string | null; currency: string } | undefined;
  // The company's certificate signatories: the first active one marked primary, then the first other marked secondary.
  const officers = ((signatories?.results ?? []) as { name: string; title: string | null; capabilities: string }[])
    .map((row) => ({ name: row.name, title: row.title, capabilities: JSON.parse(row.capabilities) as string[] }));
  const primary = officers.find((officer) => officer.capabilities.includes("certificate_primary"));
  const secondary = officers.find((officer) => officer !== primary && officer.capabilities.includes("certificate_secondary"));
  // The legends recorded on the lot: those its views show, and those a share issuance names (`stock_legend_ids`).
  const terms = securityTermsOf(ctx, state, security);
  const legends = await legendsOf(ctx, state, security, terms);
  const named = (Array.isArray(terms.stock_legend_ids) ? terms.stock_legend_ids as string[] : []).filter((id) => !legends.some((legend) => legend.id === id));
  if (named.length > 0) {
    const { results } = await ctx.db.prepare("SELECT id, name, text FROM legends WHERE org_id = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY name, id")
      .bind(ctx.org.id, JSON.stringify(named)).all<{ id: string; name: string; text: string }>();
    legends.push(...results);
  }
  return {
    company: { legalName: ctx.org.legal_name, state: stateName(ctx.org.jurisdiction) },
    number,
    holder: holderRow?.legal_name ?? holderRow?.display_name ?? "",
    shares: security.outstanding.toString(),
    stockClass: {
      name: classRow?.name ?? state.classes.get(classId)?.ref.name ?? "",
      type: classRow?.class_type ?? state.classes.get(classId)?.ref.classType ?? "COMMON",
      parValue: classRow?.par_value ?? null,
      currency: classRow?.currency ?? ctx.org.currency,
    },
    issueDate: security.issueDate ?? state.asOf,
    legends: legends.map((legend) => ({ name: legend.name, text: legend.text })),
    signatories: [primary, secondary].filter((officer) => officer !== undefined).map((officer) => ({ name: officer.name, title: officer.title })),
  };
}

export interface EnsureInput {
  ctx: ReadContext;
  state: engine.LedgerState;
  security: engine.SecurityState;
  now: number;
  /** Who asked, for the audit row; null when a command's new lot gets its certificate. */
  requestedBy: { userId: string; email: string | null } | null;
}

/**
 * The lot's certificate, generating its PDF first if the lot holds one and has none yet: the bytes staged under this
 * attempt's own document id, then one batch with the document, its CERTIFICATE link to the lot (an id that follows from
 * the lot), its freeze, the `certificates` record when the lot has none, and the audit row, asserting that the company is
 * active and not frozen and that the ledger is still at the head the content was read from. A concurrent request that
 * generated it first wins and this one answers with that one; a ledger that moved meanwhile is 409 `state_changed`. A
 * record that is no longer issued (an imported cancelled one) gets no new PDF. Null for a lot that has no certificate and
 * can't get one (it was never outstanding shares, or no longer is).
 */
export async function ensureCertificate(input: EnsureInput): Promise<LotCertificate | null> {
  const { ctx, state, security } = input;
  const securityId = security.identity.id;
  const existing = (await lotCertificates(ctx.db, ctx.org.id, state, securityId)).get(securityId) ?? null;
  if (existing?.documentId || existing?.status === "CANCELLED" || existing?.status === "VOID" || !holdsCertificate(security)) return existing;
  try {
    await generate(input, existing);
  } catch (error) {
    const after = (await lotCertificates(ctx.db, ctx.org.id, state, securityId)).get(securityId) ?? null;
    if (after?.documentId) return after;
    const message = (error as Error)?.message ?? "";
    if (message.includes("batch assertion") || message.includes("UNIQUE")) {
      throw new ApiError("conflict", "The company's records changed while the certificate was being generated. Try again.", undefined, { reason: "state_changed" });
    }
    throw error;
  }
  return (await lotCertificates(ctx.db, ctx.org.id, state, securityId)).get(securityId) ?? null;
}

async function generate(input: EnsureInput, existing: LotCertificate | null): Promise<void> {
  const { ctx, state, security, now } = input;
  const db = ctx.db;
  const orgId = ctx.org.id;
  const securityId = security.identity.id;
  const number = existing?.number ?? security.identity.displayId;
  const content = await certificateContent(ctx, state, security, number);
  const pdf = await certificatePdf(content);
  const documentId = crypto.randomUUID();
  const linkId = await uuidFromSeed(`stock-certificate-link:${orgId}:${securityId}`);
  const certificateId = await uuidFromSeed(`stock-certificate-record:${orgId}:${securityId}`);
  const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", pdf)));
  const consoleOrganizationId = ctx.org.console_organization_id ?? orgId;
  const filename = `Stock certificate ${number}.pdf`;
  const description = `Stock certificate ${number}, generated by Cap Table.`;
  const store = new DocumentStore(db);
  await store.stage(consoleOrganizationId, orgId, documentId, pdf, now);
  const document: DocumentRow = {
    id: documentId, org_id: orgId, filename, content_type: "application/pdf", byte_size: pdf.byteLength, sha256,
    kind: "CERTIFICATE", source: "generated", holder_visible: 0, holder_published_at: null, holder_published_by: null,
    collection_id: null, version_label: null, supersedes_document_id: null, description, source_created_at: null,
    uploaded_by: null, created_at: now, updated_at: now, archived_at: null, version: 1, pulley_id: null,
    frozen_at: null, frozen_manifest_sha256: null, import_batch_id: null,
  };
  const link: DocumentLinkRow = {
    id: linkId, role: "CERTIFICATE", security_id: securityId, stakeholder_id: null, stock_plan_id: null, stock_class_id: null,
    valuation_id: null, exercise_request_id: null, transaction_id: null, created_by: null, created_at: now,
    revoked_at: null, revoke_reason: null,
  };
  const freeze = await freezeStatements(db, document, [link], [], now);
  const statements: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM orgs o WHERE o.id = ?1 AND o.status = 'active' AND ${notFrozenSql("o", "?2")})`).bind(orgId, now),
    db.prepare("INSERT INTO batch_assertions (ok) SELECT EXISTS (SELECT 1 FROM ledger_heads WHERE org_id = ? AND seq = ?)").bind(orgId, ctx.ledger.seq),
    db.prepare(
      `INSERT INTO documents (id, org_id, filename, content_type, byte_size, sha256, kind, source, holder_visible, description, created_at, updated_at)
       VALUES (?, ?, ?, 'application/pdf', ?, ?, 'CERTIFICATE', 'generated', 0, ?, ?, ?)`,
    ).bind(documentId, orgId, filename, pdf.byteLength, sha256, description, now, now),
    ...store.finalizeStatements(consoleOrganizationId, orgId, documentId, pdf.byteLength, now),
    db.prepare(
      "INSERT INTO document_links (id, org_id, document_id, role, security_id, created_by, created_at) VALUES (?, ?, ?, 'CERTIFICATE', ?, NULL, ?)",
    ).bind(linkId, orgId, documentId, securityId, now),
    ...freeze.statements,
  ];
  if (existing === null) {
    statements.push(db.prepare(
      `INSERT INTO certificates
       (id, org_id, security_id, certificate_number, status, issued_date, document_id, signatories, legends, rendering_note, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'ISSUED', ?, ?, ?, ?, 'Generated by Cap Table', 1, ?, ?)`,
    ).bind(
      certificateId, orgId, securityId, number, content.issueDate, documentId,
      JSON.stringify(content.signatories.map((officer) => ({ name: officer.name, title: officer.title, signedAt: null }))),
      JSON.stringify(content.legends), now, now,
    ));
  }
  statements.push(insertAudit(db, {
    occurredAt: now, consoleOrganizationId, orgId,
    actorKind: input.requestedBy ? "user" : "system", actorUserId: input.requestedBy?.userId ?? null, actorEmail: input.requestedBy?.email ?? null,
    action: "certificate.generate", targetType: "security", targetId: securityId, result: "success",
    details: { documentId, certificateNumber: number, byteSize: pdf.byteLength },
  }));
  try {
    await db.batch(statements);
  } catch (error) {
    // The staged bytes of an attempt that didn't commit; the tick's housekeeping would remove them after a day anyway.
    await db.prepare("DELETE FROM document_upload_chunks WHERE org_id = ? AND document_id = ?").bind(orgId, documentId).run().catch(() => undefined);
    throw error;
  }
}

/**
 * Certificates for the lots a command just issued, after its answer when the runtime allows (`waitUntil`): a failure is
 * logged and the lot gets its certificate the first time someone asks for it.
 */
export async function certificatesSoon(
  db: D1Database, config: AppConfig, orgId: string, securityIds: readonly string[], now: number,
  waitUntil?: (work: Promise<unknown>) => void,
): Promise<void> {
  if (securityIds.length === 0) return;
  const work = (async () => {
    const ctx = await loadReadContext(db, config, orgId, SYSTEM_VIEWER, now);
    const state = replayed(ctx, { asOf: ctx.today, asKnownAt: null });
    for (const id of securityIds) {
      const security = state.securities.get(id);
      if (holdsCertificate(security)) await ensureCertificate({ ctx, state, security, now, requestedBy: null });
    }
  })().catch((error: unknown) => log("certificate_generation_failed", { errorClass: (error as Error)?.name ?? "Error" }));
  if (waitUntil) waitUntil(work);
  else await work;
}
