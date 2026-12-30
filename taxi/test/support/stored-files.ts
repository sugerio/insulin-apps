import { lstatSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

// What the platform stores of an app's folder, counted as .github/scripts/check-insulin-app.mjs counts it: every file
// but those in the folders it never stores (test/server/stored-size.test.ts checks these lists are the script's).

export const SKIPPED_DIRS = ["node_modules", ".output", ".nitro", ".wrangler", "dist", ".tanstack", ".git"];
export const SKIPPED_PATHS = [".suger/data", ".suger/runtime"];

/** The files the platform would store of the app folder at `root`: each one's path under it, with its size in bytes. */
export function storedFiles(root: string): Map<string, number> {
  const files = new Map<string, number>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(root, full).split(sep).join("/");
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.includes(entry.name) && !SKIPPED_PATHS.includes(rel)) walk(full);
        continue;
      }
      files.set(rel, lstatSync(full).size);
    }
  };
  walk(root);
  return files;
}
