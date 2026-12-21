import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// drizzle-kit (`npm run db:generate`, and the "Migrations match the schema" check CI and publishing run) loads
// src/app/db/schema.ts outside Vite, and the schema reads its lists from shared/people.ts, which imports the compiled
// rules (shared/rules/index.ts). So that chain must load without Vite's import.meta.glob.

const SCHEMA = resolve(import.meta.dirname, "../../src/app/db/schema.ts");

describe("the database schema", () => {
  it("loads in Node without Vite, as drizzle-kit loads it", () => {
    const tables = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", `const schema = await import(${JSON.stringify(pathToFileURL(SCHEMA).href)}); console.log(Object.keys(schema).length);`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    expect(Number(tables)).toBeGreaterThan(0);
  });
});
