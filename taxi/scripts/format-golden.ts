import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_ROOT, GOLDEN_ROOT, goldenFolders, goldenKey, goldenText, planGoldenFolder, readGoldenFolder, unpackCase, type GoldenPack } from "./rules-source.ts";

// npm run golden: packs the golden cases (test/golden/<country>-<year>/) one file per group, the first segment of a
// case's name (a state's code, `ms`, or a topic, `abroad`): `test/golden/us-2026/ms.json`. Each person's answers in a
// case are stored against the pack's base answers (scripts/rules-source.ts, "golden cases"). A new case is a loose file,
// `<name>.json` in its folder, in any JSON layout: this moves it into its group's pack and writes every pack in the golden
// form, checking every pack reads back as its cases before it deletes a loose file. A second run writes nothing.
//
//   npm run golden                                       pack the loose cases; write every pack in the golden form
//   npm run golden -- --check                            write nothing; fail if a run would change anything
//   npm run golden -- --replace                          a loose case replaces the packed case of its name
//   npm run golden -- --rebase us-2026/ny                work out a group's base again (us-2026: each of the folder's)
//   npm run golden -- --show us-2026/ny-single-albany    print a case in full, as a loose file holds it

const USAGE = "usage: npm run golden [-- --check] [--replace] [--rebase <folder>[/<group>]]... | -- --show <folder>/<name>";

/** Runs `npm run golden` with its arguments on a folder of golden cases; what it prints, and whether it succeeded. */
export function golden(args: string[], root = GOLDEN_ROOT): { ok: boolean; out: string[] } {
  const options = { check: false, replace: false, rebase: [] as string[], show: undefined as string | undefined };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--check") options.check = true;
    else if (arg === "--replace") options.replace = true;
    else if ((arg === "--rebase" || arg === "--show") && args[i + 1] && !args[i + 1]!.startsWith("--")) {
      if (arg === "--rebase") options.rebase.push(args[i + 1]!);
      else options.show = args[i + 1];
      i += 1;
    } else return { ok: false, out: [USAGE] };
  }
  const folders = goldenFolders(root);
  if (options.show !== undefined) {
    const [folder, name, more] = options.show.replace(/\.json$/, "").split("/");
    const found = folder && name && !more && folders.includes(folder) ? readGoldenFolder(join(root, folder)) : undefined;
    const golden = found?.packed.get(name!)?.golden ?? found?.loose.get(name!)?.golden;
    return golden ? { ok: true, out: [goldenText(golden).trimEnd()] } : { ok: false, out: [`golden: no case ${options.show} (a folder of test/golden/ and a case's name: us-2026/ny-single-albany)`] };
  }

  const rebase = new Map<string, Set<string> | "all">();
  for (const target of options.rebase) {
    const [folder, group, more] = target.split("/");
    if (!folder || !folders.includes(folder) || more !== undefined) return { ok: false, out: [`golden: --rebase ${target}: name a folder of test/golden/ (us-2026), or a group in it (us-2026/ny)`] };
    const groups = rebase.get(folder);
    if (group === undefined || groups === "all") rebase.set(folder, "all");
    else rebase.set(folder, new Set([...(groups ?? []), group]));
  }
  const plans = folders.map((folder) => ({ folder, dir: join(root, folder), plan: planGoldenFolder(join(root, folder), { rebase: rebase.get(folder), replace: options.replace }) }));
  const problems = plans.flatMap(({ plan }) => plan.problems);
  if (problems.length > 0) return { ok: false, out: [...problems, "golden: nothing written"] };
  const at = (dir: string, file: string) => relative(APP_ROOT, join(dir, file));

  if (options.check) {
    const changes = plans.flatMap(({ dir, plan }) => [...plan.write.map((file) => `would write ${at(dir, file)}`), ...plan.remove.map((file) => `would remove ${at(dir, file)}`)]);
    return changes.length === 0 ? { ok: true, out: ["golden: every case is packed, in the golden form"] } : { ok: false, out: [...changes, "golden: run npm run golden"] };
  }

  for (const { dir, plan } of plans) for (const file of plan.write) writeFileSync(join(dir, file), plan.files.get(file)!);
  // Every pack, read back from disk, holds exactly the folder's cases before a loose file is deleted.
  const unread: string[] = [];
  for (const { dir, plan } of plans) {
    const read = new Map<string, string>();
    for (const file of plan.files.keys()) {
      const pack = JSON.parse(readFileSync(join(dir, file), "utf8")) as GoldenPack;
      for (const [name, stored] of Object.entries(pack.cases)) read.set(name, goldenKey(unpackCase(stored, pack.base, at(dir, file))));
    }
    for (const [name, golden] of plan.cases) if (read.get(name) !== goldenKey(golden)) unread.push(`${at(dir, "")}${name} doesn't read back from its pack`);
    for (const name of read.keys()) if (!plan.cases.has(name)) unread.push(`${at(dir, "")}${name} is packed twice`);
  }
  if (unread.length > 0) return { ok: false, out: [...unread, "golden: packs written, no loose case deleted"] };
  for (const { dir, plan } of plans) for (const file of plan.remove) rmSync(join(dir, file));

  const count = (pick: (plan: (typeof plans)[number]["plan"]) => number) => plans.reduce((sum, { plan }) => sum + pick(plan), 0);
  const replaced = plans.flatMap(({ folder, plan }) => plan.replaced.map((name) => `golden: ${folder}/${name} replaced its packed case`));
  return {
    ok: true,
    out: [
      ...replaced,
      `golden: wrote ${count((plan) => plan.write.length)} of ${count((plan) => plan.files.size)} packs, removed ${count((plan) => plan.remove.length)} files; ${count((plan) => plan.cases.size)} cases`,
    ],
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { ok, out } = golden(process.argv.slice(2));
  for (const line of out) (ok ? console.log : console.error)(line);
  if (!ok) process.exitCode = 1;
}
