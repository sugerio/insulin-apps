import { PDFDocument } from "pdf-lib";
import { api } from "#shared";

// The PDF work signing templates and packets need (docs/architecture.md, E-signature): counting a document's pages,
// merging a packet's documents in order, and cutting a signed packet back into its documents. Only pages are copied:
// nothing is drawn, flattened or rewritten here (Esign prepares what it signs). The output never depends on the time it
// was made, so a retry writes the same bytes.

export type PdfRefusal = "unreadable" | "encrypted" | "no_pages" | "too_many_pages";

export class PdfRefused extends Error {
  override name = "PdfRefused";
  constructor(readonly reason: PdfRefusal, message: string) {
    super(message);
  }
}

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    const document = await PDFDocument.load(bytes, { updateMetadata: false });
    // pdf-lib parses a damaged file without complaint and fails only once its pages are read: read them here, so the
    // file is refused as unreadable rather than throwing later.
    document.getPageCount();
    return document;
  } catch (error) {
    if ((error as Error).name === "EncryptedPDFError" || /encrypted/i.test((error as Error).message)) {
      throw new PdfRefused("encrypted", "The PDF is encrypted or password-protected");
    }
    throw new PdfRefused("unreadable", "The PDF can't be read");
  }
}

/** A PDF's page count; refused when it can't be read, is encrypted, or has no pages or more than Esign signs. */
export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const count = (await load(bytes)).getPageCount();
  if (count === 0) throw new PdfRefused("no_pages", "The PDF has no pages");
  if (count > api.ESIGN_MAX_PAGES) throw new PdfRefused("too_many_pages", `The PDF has more than ${api.ESIGN_MAX_PAGES} pages`);
  return count;
}

async function save(document: PDFDocument): Promise<Uint8Array> {
  return document.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

/**
 * The documents as one PDF, in order, with the page each starts on (1-based). One document is returned as it is, so a
 * packet of one sends the very bytes that were uploaded.
 */
export async function mergePdfs(parts: readonly Uint8Array[]): Promise<{ bytes: Uint8Array; firstPages: number[]; pageCounts: number[]; pageCount: number }> {
  if (parts.length === 0) throw new Error("Nothing to merge");
  if (parts.length === 1) {
    const pageCount = await pdfPageCount(parts[0]!);
    return { bytes: parts[0]!, firstPages: [1], pageCounts: [pageCount], pageCount };
  }
  const merged = await PDFDocument.create({ updateMetadata: false });
  const firstPages: number[] = [];
  const pageCounts: number[] = [];
  for (const part of parts) {
    const source = await load(part);
    const count = source.getPageCount();
    if (count === 0) throw new PdfRefused("no_pages", "A PDF has no pages");
    firstPages.push(merged.getPageCount() + 1);
    pageCounts.push(count);
    for (const page of await merged.copyPages(source, source.getPageIndices())) merged.addPage(page);
    if (merged.getPageCount() > api.ESIGN_MAX_PAGES) throw new PdfRefused("too_many_pages", `The documents have more than ${api.ESIGN_MAX_PAGES} pages together`);
  }
  return { bytes: await save(merged), firstPages, pageCounts, pageCount: merged.getPageCount() };
}

/** Pages `first` to `first + count - 1` (1-based) of a PDF, as a PDF of their own: a packet document's signed pages. */
export async function extractPages(bytes: Uint8Array, first: number, count: number): Promise<Uint8Array> {
  const source = await load(bytes);
  if (first < 1 || count < 1 || first - 1 + count > source.getPageCount()) {
    throw new PdfRefused("no_pages", `The PDF has no pages ${first}–${first + count - 1}`);
  }
  const out = await PDFDocument.create({ updateMetadata: false });
  const indices = Array.from({ length: count }, (_, index) => first - 1 + index);
  for (const page of await out.copyPages(source, indices)) out.addPage(page);
  return save(out);
}
