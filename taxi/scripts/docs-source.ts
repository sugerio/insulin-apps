import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { collectStateDocs, countWord, joinList, latestDocsFiles, StateDocsError, type StateFragment } from "../src/app/shared/docs/state-docs.ts";

// The public pages that speak of the states, assembled from their templates (docs/templates/<page>.md) and each state's
// docs file (rules/us/<year>/states/<code>/docs.md, src/app/shared/docs/state-docs.ts), with docs/fragments.md for
// places without a rules folder (Washington). The gateway reads the pages from docs/public/ as they are, so
// `npm run docs` writes them there and they are kept in git; a test fails when one isn't what its template and the
// states' fragments make (test/shared/state-docs.test.ts). A template places a slot's fragments with:
//
//   {{list <slot>}}     "A, B and C", in a sentence; {{list <slot> or}} "A, B or C"; {{list <slot> serial}} "A, B, and C"
//   {{List <slot>}}     the same, starting with a capital letter ("The Ohio Department of Taxation, the ...")
//   {{An <slot>}}       the list after "A" or "An", as its first item asks ("An Ohio, Georgia or Colorado"; with or, serial)
//   {{run <slot>}}      the fragments one after another, each a sentence or more of the same paragraph
//   {{count <slot>}}    how many states the slot has, in words ("eight"); {{count <a>+<b>}} counts both slots' states,
//                       and {{count <slot>+2}} two more, named by the template itself
//   {{lines <slot>}}    alone on its line: the fragments one under another
//   {{items <slot>}}    alone on its line: the fragments one under another as the items of a list, each written without
//                       its last mark: every item but the last ends with ";", the last with "."
//   {{blocks <slot>}}   alone on its line: each fragment its own paragraph, list or section

const APP_ROOT = join(import.meta.dirname, "..");
export const TEMPLATES_ROOT = join(APP_ROOT, "docs", "templates");
export const PUBLIC_ROOT = join(APP_ROOT, "docs", "public");
const PLACES_FILE = join(APP_ROOT, "docs", "fragments.md");

/** Every docs file: each state's docs.md from the latest year with one, then docs/fragments.md. */
export function stateDocsFiles(): { file: string; source: string }[] {
  const files: { file: string; source: string }[] = [];
  const us = join(APP_ROOT, "rules", "us");
  for (const year of readdirSync(us).filter((each) => /^\d{4}$/.test(each)).sort()) {
    const states = join(us, year, "states");
    if (!existsSync(states)) continue;
    for (const code of readdirSync(states).sort()) {
      const path = join(states, code, "docs.md");
      if (existsSync(path)) files.push({ file: relative(APP_ROOT, path), source: readFileSync(path, "utf8") });
    }
  }
  if (existsSync(PLACES_FILE)) files.push({ file: relative(APP_ROOT, PLACES_FILE), source: readFileSync(PLACES_FILE, "utf8") });
  return latestDocsFiles(files);
}

const DIRECTIVE = /\{\{(list|List|An|run|count|lines|items|blocks) ([^\s}]+)(?: (or|serial))?\}\}/g;

/** A template with its slots' fragments in place. */
export function expandTemplate(template: string, file: string, slots: ReadonlyMap<string, readonly StateFragment[]>, used?: Set<string>): string {
  const fragments = (slot: string): readonly StateFragment[] => {
    used?.add(slot);
    const found = slots.get(slot);
    if (!found) throw new StateDocsError(file, `{{… ${slot}}}: no state's docs file has the fragment ${slot}`);
    return found;
  };
  return template.replace(/\r\n/g, "\n").split("\n").map((line) => {
    const whole = /^\{\{(lines|items|blocks) ([^\s}]+)\}\}$/.exec(line);
    if (whole?.[1] === "items") return `${fragments(whole[2]!).map((each) => each.text).join(";\n")}.`;
    if (whole) return fragments(whole[2]!).map((each) => each.text).join(whole[1] === "lines" ? "\n" : "\n\n");
    return line.replace(DIRECTIVE, (_, kind: string, slot: string, option?: string) => {
      if (kind === "lines" || kind === "items" || kind === "blocks") throw new StateDocsError(file, `{{${kind} ${slot}}} stands alone on its line`);
      if (option && kind !== "list" && kind !== "List" && kind !== "An") throw new StateDocsError(file, `{{${kind} ${slot} ${option}}}: only a list takes "${option}"`);
      if (kind === "count") {
        const parts = slot.split("+");
        const more = parts.filter((each) => /^\d+$/.test(each)).reduce((sum, each) => sum + Number(each), 0);
        return countWord(new Set(parts.filter((each) => !/^\d+$/.test(each)).flatMap((each) => fragments(each).map((fragment) => fragment.state))).size + more);
      }
      const texts = fragments(slot).map((each) => each.text.replace(/\s*\n\s*/g, " "));
      if (kind === "run") return texts.join(" ");
      const list = option === "serial" && texts.length > 2 ? `${texts.slice(0, -1).join(", ")}, and ${texts[texts.length - 1]}` : joinList(texts, option === "or" ? "or" : "and");
      if (kind === "An") return `${/^[AEIOU]/i.test(list) ? "An" : "A"} ${list}`;
      return kind === "List" ? list.charAt(0).toUpperCase() + list.slice(1) : list;
    });
  }).join("\n");
}

/**
 * Why public pages fail the check, and how to bring them up to date. npm run docs rewrites a page whole, so an edit made in
 * the page itself, by hand or brought in by a merge of a branch from before the templates, is lost unless it moves first.
 */
export function stalePagesMessage(names: readonly string[]): string {
  const one = names.length === 1;
  return `${names.map((name) => `docs/public/${name}`).join(", ")} ${one ? "isn't" : "aren't"} what docs/templates/ and the states' docs files make. ` +
    `npm run docs rewrites ${one ? "it" : "them"} from those, so first move any edit made in the page itself (yours, or one a merge brought in) ` +
    "into its template in docs/templates/ or the state's docs.md (Washington's: docs/fragments.md); then run npm run docs and check git diff docs/public";
}

/** The public pages the templates make, by file name, and the slots they place. */
export function publicDocs(): { pages: Map<string, string>; used: Set<string>; slots: Map<string, StateFragment[]> } {
  const slots = collectStateDocs(stateDocsFiles());
  const used = new Set<string>();
  const pages = new Map<string, string>();
  for (const name of readdirSync(TEMPLATES_ROOT).filter((each) => each.endsWith(".md")).sort()) {
    const file = relative(APP_ROOT, join(TEMPLATES_ROOT, name));
    pages.set(name, expandTemplate(readFileSync(join(TEMPLATES_ROOT, name), "utf8"), file, slots, used));
  }
  return { pages, used, slots };
}
