import { PDFDocument } from "pdf-lib";
import { SHARED_FORMS } from "../../src/app/server/lib/forms.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";

// The IRS's 2026 forms (rules/us/2026/forms.yaml, SUG-8864) for a test that prints a 2026 US return: blank pages in each
// form's place, as many as its layout's, since the official PDFs are never committed and a test reads only what Taxi
// draws. Every 2026 US return prints Form 1040 now, so a test server that prints one keeps these first (keepIrsForms2026).

const irs2026 = new Map([...rulesFor("us", 2026)!.forms.values()].filter((form) => new URL(form.url).hostname === "www.irs.gov").map((form) => [form.url, form.pages]));

/** The IRS's 2026 form at `url` as blank pages, or null for any other address. */
export async function irsForm2026(url: string): Promise<Uint8Array | null> {
  const pages = irs2026.get(url);
  if (pages === undefined) return null;
  const pdf = await PDFDocument.create();
  for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
  return pdf.save();
}

/**
 * Keeps the IRS's 2026 forms in `db` as the server keeps a form it downloaded (form_files), each as blank pages under its
 * layout's SHA-256: a test server then prints them without downloading, whether or not it checks what it downloads.
 */
export async function keepIrsForms2026(db: D1Database): Promise<void> {
  for (const form of rulesFor("us", 2026)!.forms.values()) {
    if (!irs2026.has(form.url)) continue;
    await db
      .prepare("INSERT OR REPLACE INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES (?, ?, ?, ?, ?)")
      .bind(SHARED_FORMS, form.url, form.sha256, (await irsForm2026(form.url))!, 0)
      .run();
  }
}
