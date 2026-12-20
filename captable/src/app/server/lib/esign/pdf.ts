import { PDFDocument } from "pdf-lib";
import { api } from "#shared";

// The PDF work signing templates and packets need (docs/architecture.md, E-signature): counting a document's pages.
// Nothing is drawn, flattened or rewritten here: Esign prepares what it signs.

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
