import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { collectStateDocs, countWord, joinList, latestDocsFiles, parseStateDocs } from "../../src/app/shared/docs/state-docs.ts";
import { expandTemplate, PUBLIC_ROOT, publicDocs, stalePagesMessage, stateDocsFiles } from "../../scripts/docs-source.ts";

// Each state's Docs text is in its own rules folder (rules/us/<year>/states/<code>/docs.md), and the pages place it
// (Chengjun Yuan's decision of 2026-12-28, SUG-11535): the public pages from docs/templates/ by `npm run docs`, the
// in-app pages through src/app/pages/docs/states.tsx. So a state's Docs are a change to its own folder.

const APP_ROOT = resolve(import.meta.dirname, "../..");
const DOCS_PAGES = join(APP_ROOT, "src/app/pages/docs");

/** The slots the in-app pages place: the slot each call of a states.tsx helper names first. */
function appSlots(): Set<string> {
  const slots = new Set<string>();
  for (const name of readdirSync(DOCS_PAGES).filter((each) => each.endsWith(".tsx") && each !== "states.tsx")) {
    // Comments name slots too (each page lists its own), and a call left in a comment places nothing.
    const source = readFileSync(join(DOCS_PAGES, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const call of source.matchAll(/\bstate(?:List|Text|Run|Blocks|Sections)\(\s*"([a-zA-Z0-9.-]+)"/g)) slots.add(call[1]!);
  }
  return slots;
}

describe("each state's Docs text", () => {
  it("is in the public pages as their templates and the states' docs files make them: run npm run docs after changing either", () => {
    const { pages } = publicDocs();
    expect([...pages.keys()].sort()).toEqual(["how-it-works.md", "overview.md", "tax-basics.md"]);
    for (const [name, text] of pages) {
      expect(text, name).not.toMatch(/\{\{|@@/);
      expect(readFileSync(join(PUBLIC_ROOT, name), "utf8"), stalePagesMessage([name])).toBe(text);
    }
  });

  // A page out of date because someone edited it by hand, or a merge of a branch from before the templates brought such
  // an edit in, loses that edit when npm run docs rewrites it: the message says to move it into the template first.
  it("says, of a public page that isn't what npm run docs writes, to move an edit made in the page into its template or the state's docs.md before running it", () => {
    const message = stalePagesMessage(["overview.md"]);
    expect(message).toMatch(/^docs\/public\/overview\.md isn't what docs\/templates\/ and the states' docs files make/);
    expect(message).toMatch(/move any edit made in the page itself \(yours, or one a merge brought in\) into its template in docs\/templates\/ or the state's docs\.md \(Washington's: docs\/fragments\.md\)/);
    expect(message).toMatch(/then run npm run docs and check git diff docs\/public$/);
    expect(stalePagesMessage(["overview.md", "tax-basics.md"])).toMatch(/^docs\/public\/overview\.md, docs\/public\/tax-basics\.md aren't what/);
  });

  // A slot counts as placed when a template's directive or a call of the states.tsx helpers in an in-app page names it.
  it("has a docs file in the latest year's folder of each state Taxi prepares, naming that state, and every fragment is placed by a page", () => {
    const us = join(APP_ROOT, "rules/us");
    const latest = new Map<string, string>();
    for (const year of readdirSync(us).filter((each) => /^\d{4}$/.test(each)).sort()) {
      const states = join(us, year, "states");
      if (!existsSync(states)) continue;
      for (const code of readdirSync(states, { withFileTypes: true }).filter((each) => each.isDirectory()).map((each) => each.name)) latest.set(code, year);
    }
    expect(latest.size).toBeGreaterThan(0);
    for (const [code, year] of latest) {
      const file = `rules/us/${year}/states/${code}/docs.md`;
      expect(existsSync(join(APP_ROOT, file)), file).toBe(true);
      expect(stateDocsFiles().map((each) => each.file)).toContain(file);
      expect(parseStateDocs(readFileSync(join(APP_ROOT, file), "utf8"), file)[0]?.state, file).toBe(code.toUpperCase());
    }
    const { used, slots } = publicDocs();
    const placed = new Set([...used, ...appSlots()]);
    expect([...slots.keys()].filter((slot) => !placed.has(slot))).toEqual([]);
    expect([...appSlots()].filter((slot) => !slots.has(slot))).toEqual([]);
  });

  // Every state's return of a full-year resident takes their income from Canada (SUG-11455), and a state that credits tax
  // paid to Canada or a province refuses it with a scope line of its own (<ST>SCOPE.canadaTax): each state's docs file says
  // which, so a new state's build decides it, and the Docs' Canada lists need no hand edit (taxi/AGENTS.md, the shared
  // machinery).
  it("says, in each state's docs file, what its return does with income from Canada (a canada… fragment)", () => {
    const states = stateDocsFiles().filter((each) => each.file.startsWith("rules/us/"));
    expect(states.length).toBeGreaterThan(0);
    for (const { file, source } of states) {
      const slots = parseStateDocs(source, file).map((each) => each.slot);
      expect(
        slots.filter((slot) => slot.startsWith("canada")),
        `${file} gives no canada… fragment: say what the state's return does with a resident's income from Canada ` +
          "(canadaFromFederal, canadaOwnRule, canadaWages) and, if the state credits tax paid to Canada or a province, which " +
          "refusal (canadaCreditUnused, canadaCreditProvince, canadaCreditAny, with <ST>SCOPE.canadaTax in its rules): taxi/AGENTS.md, the shared machinery",
      ).not.toEqual([]);
    }
  });

  it("reads a docs file's fragments, each in its order, and refuses one that isn't in the form", () => {
    const file = "rules/us/2026/states/zz/docs.md";
    const fragments = parseStateDocs("---\nstate: ZZ\norder: 120\n---\n\n@@ returnForm\nZephyr's Form Z-1\n\n@@ printed order=5\nZephyr's\n  forms\n", file);
    expect(fragments).toEqual([
      { state: "ZZ", slot: "returnForm", order: 120, text: "Zephyr's Form Z-1", file },
      { state: "ZZ", slot: "printed", order: 5, text: "Zephyr's\n  forms", file },
    ]);
    expect(() => parseStateDocs("@@ returnForm\nZephyr's Form Z-1\n", file)).toThrow(/front matter/);
    expect(() => parseStateDocs("---\nstate: zz\norder: 120\n---\n", file)).toThrow(/code in capitals/);
    expect(() => parseStateDocs("---\nstate: ZZ\norder: 120\n---\nZephyr\n", file)).toThrow(/before the first fragment/);
    expect(() => parseStateDocs("---\nstate: ZZ\norder: 120\n---\n@@ a\nx\n@@ a\ny\n", file)).toThrow(/twice/);
    expect(() => parseStateDocs("---\nstate: ZZ\norder: 120\n---\n@@ a size=2\nx\n", file)).toThrow(/order=<n>/);
    expect(() => collectStateDocs([{ file, source: "---\nstate: ZZ\norder: 1\n---\n@@ a\nx\n" }, { file: "other.md", source: "---\nstate: ZZ\norder: 2\n---\n@@ b\ny\n" }])).toThrow(/one docs file/);
  });

  it("takes each state's docs file from the latest year that has one", () => {
    const files = [
      { file: "rules/us/2026/states/zz/docs.md" },
      { file: "rules/us/2027/states/zz/docs.md" },
      { file: "rules/us/2026/states/yy/docs.md" },
      { file: "docs/fragments.md" },
    ];
    expect(latestDocsFiles(files).map((each) => each.file)).toEqual(["rules/us/2027/states/zz/docs.md", "rules/us/2026/states/yy/docs.md", "docs/fragments.md"]);
  });

  it("joins a slot's fragments as each place asks", () => {
    const slots = collectStateDocs([
      { file: "b.md", source: "---\nstate: BB\norder: 20\n---\n@@ name\nBravo\n\n@@ item\n- bravo's item\n\n@@ part\nBravo's part.\n" },
      { file: "a.md", source: "---\nstate: AA\norder: 10\n---\n@@ name\nAlpha\n\n@@ item\n- alpha's item\n  on two lines\n\n@@ part\nAlpha's part.\n" },
      { file: "c.md", source: "---\nstate: CC\norder: 30\n---\n@@ name order=5\nthe Charlie\n" },
    ]);
    const expand = (template: string) => expandTemplate(template, "template.md", slots);
    expect(expand("{{list name}}; {{list name or}}; {{list name serial}}; {{List name}}.")).toBe("the Charlie, Alpha and Bravo; the Charlie, Alpha or Bravo; the Charlie, Alpha, and Bravo; The Charlie, Alpha and Bravo.");
    expect(expand("{{count name}} and {{count name+part+2}}: {{run part}}")).toBe("three and five: Alpha's part. Bravo's part.");
    expect(expand("{{An name or}}; {{An part}}")).toBe("A the Charlie, Alpha or Bravo; An Alpha's part. and Bravo's part.");
    expect(expand("Before:\r\n{{items item}}\r\n")).toBe("Before:\n- alpha's item\n  on two lines;\n- bravo's item.\n");
    expect(() => expand("{{count name or}}")).toThrow(/only a list takes "or"/);
    expect(expand("Before:\n{{items item}}\n\n{{blocks part}}")).toBe("Before:\n- alpha's item\n  on two lines;\n- bravo's item.\n\nAlpha's part.\n\nBravo's part.");
    expect(() => expand("{{list nothing}}")).toThrow(/no state's docs file has the fragment nothing/);
    expect(() => expand("See {{blocks part}}")).toThrow(/alone on its line/);
    expect(joinList(["A"])).toBe("A");
    expect(joinList(["A", "B"], "or")).toBe("A or B");
    expect(countWord(8)).toBe("eight");
  });

  it("are read from the docs files Taxi has: each state's folder, and docs/fragments.md for Washington", () => {
    const files = stateDocsFiles().map((each) => each.file);
    expect(files).toContain("rules/us/2026/states/co/docs.md");
    expect(files[files.length - 1]).toBe("docs/fragments.md");
  });
});
