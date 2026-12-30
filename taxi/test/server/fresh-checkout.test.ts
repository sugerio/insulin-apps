import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear, YearList } from "#shared";
import { rulesFromFiles, storedFilesByName } from "../../src/app/shared/engine/stored.ts";
import type { Country } from "../../src/app/shared/people.ts";
import { APP_ROOT, COMPILED_ROOT, compileNamed, ruleSetNames, storedTexts } from "../../scripts/rules-source.ts";
import { startServer, type TestServer } from "../support/server.ts";
import { storedFiles } from "../support/stored-files.ts";

// The compiled rule sets are build output: `npm run rules` writes them in node_modules/.taxi-rules/, outside the files
// the platform stores and git keeps, and every npm run that reads them, dev, typecheck, test and build, and the scripts
// that read them from disk, runs it first. So a fresh checkout, CI's or the Insulin console's copy of this folder,
// writes them from rules/ before anything needs them, and the app serves its open years from them. Before SUG-12838
// they were written in src/app/shared/rules/, which git still ignores and npm run rules empties of them. People,
// employers and amounts are fictional.

/** Where npm run rules wrote the compiled rule sets before SUG-12838: an older checkout may still hold some. */
const GENERATED = "src/app/shared/rules/*.json";
/** Every run of an npm script that reads the compiled files, from the bundle or from disk. */
const READERS = ["dev", "typecheck", "test", "build", "rules:try", "sample-slips"];

/**
 * Fails where git tracks a compiled file of the app folder at `root`: a file git already tracks stays in it, whatever
 * .gitignore says. The Insulin console's copy of this folder is in no repository: nothing to check there. In one (a
 * .git folder, or a worktree's .git file, here or above), git has to answer.
 */
function expectNoCompiledFileTracked(root: string, env: NodeJS.ProcessEnv = process.env): void {
  const inRepository = (dir: string): boolean => existsSync(join(dir, ".git")) || (dirname(dir) !== dir && inRepository(dirname(dir)));
  if (!inRepository(root)) return;
  const tracked = spawnSync("git", ["ls-files", "--", "src/app/shared/rules"], { cwd: root, encoding: "utf8", timeout: 30_000, env });
  expect(tracked.error).toBeUndefined();
  expect(tracked.status, tracked.stderr).toBe(0);
  // Only what npm run rules writes (.gitignore's patterns): git tracks none of this folder in a copy not committed yet.
  const compiled = tracked.stdout.split("\n").filter((path) => /\.(?:json|tmp)$/.test(path));
  expect(compiled, "npm run rules writes the JSON: git rm --cached it").toEqual([]);
}

/** Whether git is installed: a copy of this folder outside any repository needs none to run the tests. */
const HAS_GIT = spawnSync("git", ["--version"]).error === undefined;
/** The variables that point git at a repository (GIT_DIR, GIT_INDEX_FILE, …): the ones git clears for a submodule. */
const GIT_REPOSITORY_VARIABLES = new Set(HAS_GIT ? spawnSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean) : []);
/** The environment for git in a repository a test makes, without the repository a git hook running these tests exports. */
const ownRepository = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => !GIT_REPOSITORY_VARIABLES.has(name)));

describe("the compiled rule sets", () => {
  it("are ignored by git, and every npm run that reads them writes them first", () => {
    const ignored = readFileSync(join(APP_ROOT, ".gitignore"), "utf8").split("\n").map((line) => line.trim());
    expect(ignored).toContain(GENERATED);
    const { scripts } = JSON.parse(readFileSync(join(APP_ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    for (const name of READERS) expect(scripts[`pre${name}`], `pre${name}`).toBe("npm run rules");
    expect(scripts.rules).toBe("node scripts/compile-rules.ts");
    expect(scripts.prerules).toBeUndefined();
  });

  it("aren't tracked by git: a file git already tracks stays in it, whatever .gitignore says", () => {
    expectNoCompiledFileTracked(APP_ROOT);
  });

  it.skipIf(!HAS_GIT)("aren't tracked in a copy of this folder inside another repository that hasn't committed it, and fail the check once one is", () => {
    // As when someone starts from this folder: copied into a repository of their own, or under a folder kept in git,
    // or after `git init` before the first commit. git tracks nothing of it, so there is nothing to untrack. Run as a
    // git hook runs the tests, with GIT_DIR and GIT_INDEX_FILE naming the repository being committed: this test's git
    // must leave that one alone.
    const scratch = mkdtempSync(join(tmpdir(), "taxi-in-a-repository-"));
    const hook = { GIT_DIR: process.env.GIT_DIR, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE };
    try {
      const committing = join(scratch, "committing");
      const outer = join(scratch, "outer");
      const app = join(outer, "taxi");
      const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30_000, env: ownRepository() });
      mkdirSync(committing);
      mkdirSync(join(app, "src/app/shared/rules"), { recursive: true });
      expect(git(committing, "init", "-q").status).toBe(0);
      expect(git(outer, "init", "-q").status).toBe(0);
      Object.assign(process.env, { GIT_DIR: join(committing, ".git"), GIT_INDEX_FILE: join(committing, ".git", "index") });
      writeFileSync(join(app, "src/app/shared/rules/index.ts"), "");
      writeFileSync(join(app, "src/app/shared/rules/us-2026.json"), "{}");
      expectNoCompiledFileTracked(app, ownRepository());
      // Once a compiled file is in git there, it fails.
      expect(git(outer, "add", "-f", "taxi/src/app/shared/rules/us-2026.json").status).toBe(0);
      expect(() => expectNoCompiledFileTracked(app, ownRepository())).toThrow("git rm --cached it");
      // And the repository being committed has nothing new.
      expect(git(committing, "ls-files").stdout).toBe("");
    } finally {
      for (const [name, value] of Object.entries(hook)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 30_000);

  it("fail, saying to run npm run rules, where none was written, rather than every year going missing", () => {
    expect(() => storedFilesByName({})).toThrow("node_modules/.taxi-rules/ holds no compiled rule set: run npm run rules");
    // By name, from import.meta.glob's paths in the app, from the files' names in a script.
    expect(storedFilesByName({ "./us-2026.json": { year: 2026 }, "./us-2026-il.json": { state: "IL" } })).toEqual({ "us-2026": { year: 2026 }, "us-2026-il": { state: "IL" } });
    expect(storedFilesByName({ "ca-2025.json": { year: 2025 } })).toEqual({ "ca-2025": { year: 2025 } });
  });

  describe("in a checkout that has none", () => {
    let checkout: string;
    const compiledIn = (root: string) => join(root, relative(APP_ROOT, COMPILED_ROOT));
    const written = () => (existsSync(compiledIn(checkout)) ? readdirSync(compiledIn(checkout)).filter((name) => name.endsWith(".json")).sort() : []);
    const compile = (...args: string[]) => spawnSync(process.execPath, ["scripts/compile-rules.ts", ...args], { cwd: checkout, encoding: "utf8" });

    beforeAll(() => {
      // This folder as git has it: the files in git, never the compiled JSON, with this checkout's installed packages,
      // each linked into a node_modules of its own, without the compiled rule sets this checkout's npm run rules wrote.
      checkout = mkdtempSync(join(tmpdir(), "taxi-fresh-checkout-"));
      for (const entry of ["package.json", "rules", "scripts", "src"]) {
        cpSync(join(APP_ROOT, entry), join(checkout, entry), {
          recursive: true,
          filter: (path) => !/^src\/app\/shared\/rules\/[^/]+\.json$/.test(relative(APP_ROOT, path).split(sep).join("/")),
        });
      }
      mkdirSync(join(checkout, "node_modules"));
      for (const name of readdirSync(join(APP_ROOT, "node_modules"))) {
        const installed = join(APP_ROOT, "node_modules", name);
        if (installed !== COMPILED_ROOT) symlinkSync(installed, join(checkout, "node_modules", name), lstatSync(installed).isDirectory() ? "dir" : "file");
      }
    }, 60_000);
    afterAll(() => rmSync(checkout, { recursive: true, force: true }));

    it("writes every year's and state's file from rules/ alone, each read back as its year's compile, and none where the platform stores files", () => {
      expect(written()).toEqual([]);
      // What an older checkout wrote where the compiled rule sets were stored before: npm run rules removes it.
      const old = join(checkout, "src/app/shared/rules");
      writeFileSync(join(old, "us-2026.json"), "{}\n");
      writeFileSync(join(old, "us-2026-zz.json.1234.tmp"), "{");
      const stored = storedFiles(checkout);
      // --check only compiles: it writes nothing, there or in node_modules.
      const checked = compile("--check");
      expect([checked.status, checked.stdout.trim()], checked.stderr).toEqual([0, ""]);
      expect([existsSync(compiledIn(checkout)), storedFiles(checkout)]).toEqual([false, stored]);
      const run = compile();
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toContain("rules: removed src/app/shared/rules/us-2026.json");
      const left = new Map([...stored].filter(([path]) => !/^src\/app\/shared\/rules\/[^/]+\.(?:json|tmp)$/.test(path)));
      expect(left.size).toBe(stored.size - 2);
      expect(storedFiles(checkout)).toEqual(left);
      const expected = new Map(ruleSetNames().flatMap((name) => [...storedTexts(name)]));
      expect(written()).toEqual([...expected.keys()].map((file) => `${file}.json`).sort());
      for (const [file, text] of expected) expect(readFileSync(join(compiledIn(checkout), `${file}.json`), "utf8"), file).toBe(text);
      const files = Object.fromEntries([...expected.keys()].map((file) => [file, JSON.parse(readFileSync(join(compiledIn(checkout), `${file}.json`), "utf8")) as unknown]));
      for (const name of ruleSetNames()) {
        const [country, year] = name.split("-") as [Country, string];
        expect(JSON.stringify(rulesFromFiles(files, country, Number(year))), name).toBe(JSON.stringify(compileNamed(name)));
      }
      // Run again, as each npm run does: nothing changes.
      const again = compile();
      expect([again.status, again.stdout.trim()]).toEqual([0, ""]);
    }, 120_000);

    it("fails, naming the file, when a rule folder doesn't compile", () => {
      const year = join(checkout, "rules/ca/2025/year.yaml");
      const text = readFileSync(year, "utf8");
      try {
        rmSync(year);
        for (const args of [[], ["--check"]]) {
          const run = compile(...args);
          expect(run.status, args.join(" ")).toBe(1);
          expect(run.stderr, args.join(" ")).toMatch(/^rules: rules\/ca\/2025/m);
        }
      } finally {
        writeFileSync(year, text);
      }
    }, 60_000);
  });
});

describe("the app, on the rule sets npm run rules wrote", () => {
  let server: TestServer;
  afterEach(() => server.close());

  async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
    const answer = await response;
    const body = await answer.json();
    expect(answer.status, JSON.stringify(body)).toBe(status);
    return body as T;
  }

  /** A wage slip for $52,000: a T4 in Canada, a W-2 in the United States. */
  const WAGES = {
    ca: { type: "T4", issuer: "Maple Hollow Ltd.", boxes: { 14: "52000", 16: "2900", 18: "850", 22: "7000", 24: "52000", 26: "52000" } },
    us: { type: "W2", issuer: "Juniper Works", boxes: { 1: "52000", 2: "4000", 4: "3224", 5: "52000", 6: "754" } },
  } as const;
  /** Where Robin lives all year: Ontario, or Florida, which has no income tax. */
  const HOME = { ca: "ON", us: "FL" } as const;
  /** Each country's total income line. */
  const TOTAL_INCOME = { ca: "T1.15000", us: "F1040.9" } as const;

  it("serves the 2025 and 2026 returns, each worked out with its year's rules", async () => {
    server = await startServer({ now: () => Date.UTC(2026, 11, 24) });
    const { supported } = await json<YearList>(server.call("GET", "/api/years"));
    const open = supported.flatMap(({ country, years }) => years.map((year) => ({ country, year })));
    expect(open.map(({ country, year }) => `${country}-${year}`)).toEqual(expect.arrayContaining(["ca-2025", "ca-2026", "us-2025"]));
    const person = await json<Person>(server.call("POST", "/api/people", { body: { name: "Robin Example", relationship: "self", birthDate: "1986-05-14" } }), 201);
    for (const { country, year } of open) {
      let taxYear = await json<TaxYear>(server.call("POST", "/api/years", { body: { year, country, people: [person.id] } }), 201);
      expect(taxYear.key).toBe(`${year}-${country}`);
      taxYear = await json<TaxYear>(
        server.call("PUT", `/api/years/${taxYear.key}/personal-info`, { body: { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: person.id, province: HOME[country], residentAllYear: true }] } }),
      );
      taxYear = await json<TaxYear>(server.call("POST", `/api/years/${taxYear.key}/slips`, { body: { revision: taxYear.revision, personId: person.id, ...WAGES[country] } }), 201);
      const { result } = await json<Estimate>(server.call("GET", `/api/years/${taxYear.key}/estimate`));
      expect([result.year, result.rulesVersion], taxYear.key).toEqual([year, compileNamed(`${country}-${year}`).version]);
      expect(result.people[0]!.lines.find((line) => line.id === TOTAL_INCOME[country])?.value, taxYear.key).toBe("52000");
    }
  }, 60_000);
});
