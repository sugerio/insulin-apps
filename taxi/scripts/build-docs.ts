import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StateDocsError } from "../src/app/shared/docs/state-docs.ts";
import { PUBLIC_ROOT, publicDocs, stalePagesMessage } from "./docs-source.ts";

// npm run docs: writes the public pages that speak of the states (docs/public/overview.md, tax-basics.md and
// how-it-works.md) from their templates in docs/templates/ and each state's docs file (scripts/docs-source.ts). Edit
// the template or the state's docs.md, never the page in docs/public/, then run this. With --check, it writes nothing
// and fails when a page isn't what its template makes. On a merge conflict in one of these pages, resolve the templates
// and docs files, then run this and take what it writes. It rewrites each page whole: an edit made in a page itself (by
// hand, or merged in from a branch from before the templates) moves into its template or a state's docs.md first.

const check = process.argv.includes("--check");
let pages: Map<string, string>;
try {
  ({ pages } = publicDocs());
} catch (error) {
  if (error instanceof StateDocsError) {
    console.error(`docs: ${error.message}`);
    process.exit(1);
  }
  throw error;
}
const stale: string[] = [];
let wrote = false;
for (const [name, text] of pages) {
  const target = join(PUBLIC_ROOT, name);
  if (existsSync(target) && readFileSync(target, "utf8") === text) continue;
  if (check) stale.push(name);
  else {
    writeFileSync(target, text);
    console.log(`docs: wrote docs/public/${name}`);
    wrote = true;
  }
}
if (wrote) console.log("docs: check git diff docs/public: a line it took out that was written in the page itself (by hand, or by a merge) goes in docs/templates/ or a state's docs.md (Washington's: docs/fragments.md), then run this again");
if (stale.length > 0) {
  console.error(`docs: ${stalePagesMessage(stale)}`);
  process.exit(1);
}
