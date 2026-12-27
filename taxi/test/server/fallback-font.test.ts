import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { describe, expect, it } from "vitest";
import { NOTO_SANS_REGULAR } from "../../src/app/server/fonts/noto-sans-regular.ts";

// The PDF's fallback font (server/lib/forms-pdf.ts, SUG-11124): Noto Sans Regular 2.015, a TrueType file under the
// platform's 1 MiB a file, kept as base64 text beside its licence, and the characters it is there for.

const FONTS = resolve(import.meta.dirname, "../../src/app/server/fonts");
const bytes = Buffer.from(NOTO_SANS_REGULAR.replace(/\s/g, ""), "base64");

describe("the fallback font", () => {
  it("is the Noto Sans file its header names, a TrueType font with glyf outlines, under 1 MiB, stored as text with its licence", () => {
    expect(bytes.length).toBe(431364);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8");
    expect(readFileSync(resolve(FONTS, "noto-sans-regular.ts"), "utf8")).toContain("f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8");
    const font = fontkit.create(bytes);
    expect(font.postscriptName).toBe("NotoSans-Regular");
    expect(Object.keys((font as unknown as { directory: { tables: Record<string, unknown> } }).directory.tables)).toEqual(expect.arrayContaining(["glyf", "loca", "cmap", "hmtx"]));
    expect(statSync(resolve(FONTS, "noto-sans-regular.ts")).size).toBeLessThan(1024 * 1024);
    const licence = readFileSync(resolve(FONTS, "OFL.txt"), "utf8");
    expect(licence).toContain("Copyright 2022 The Noto Project Authors");
    expect(licence).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it("has every letter of Latin Extended-A and -B, Latin Extended Additional, Greek's and Cyrillic's", () => {
    const font = fontkit.create(bytes);
    const missing = (from: number, to: number, skip: (code: number) => boolean = () => false) => {
      const codes: string[] = [];
      for (let code = from; code <= to; code += 1) if (!skip(code) && /\p{L}/u.test(String.fromCodePoint(code)) && !font.hasGlyphForCodePoint(code)) codes.push(code.toString(16));
      return codes;
    };
    expect(missing(0x0100, 0x017f)).toEqual([]);
    expect(missing(0x0180, 0x024f)).toEqual([]);
    expect(missing(0x1e00, 0x1eff)).toEqual([]);
    // Greek, but the Coptic letters the block also holds (U+03E2 to U+03EF).
    expect(missing(0x0370, 0x03ff, (code) => code >= 0x03e2 && code <= 0x03ef)).toEqual([]);
    expect(missing(0x0400, 0x052f)).toEqual([]);
    // And none of what it leaves to a placeholder: Chinese, Arabic, Hebrew, Devanagari, an emoji.
    expect(["王", "ل", "נ", "आ", "👍"].filter((char) => font.hasGlyphForCodePoint(char.codePointAt(0)!))).toEqual([]);
  });
});
