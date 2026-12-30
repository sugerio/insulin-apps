import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { golden } from "../../scripts/format-golden.ts";
import { GOLDEN_PACK_BYTES, goldenBase, goldenCasesIn, goldenText, packCase, packFiles, unpackCase, type GoldenCase } from "../../scripts/rules-source.ts";

// The golden cases' stored form (scripts/rules-source.ts) and `npm run golden` (scripts/format-golden.ts), on synthetic
// cases in a folder of their own: each case reads back as written, the packs are written once and then left alone, and
// what can't be packed is refused with nothing written. People and amounts are fictional.

/** A synthetic case: a person or two with answers, a slip, expected lines and, when given, refusals. */
function synthetic(about: string, answers: Record<string, Record<string, unknown>>, extra: Partial<GoldenCase> = {}): GoldenCase {
  return {
    about,
    input: {
      country: "us",
      year: 2026,
      people: Object.keys(answers).map((id, index) => ({ id, name: `Sam Example ${index + 1}`, role: index === 0 ? "self" : "spouse", birthDate: "1980-01-01", province: "ZZ" })),
      family: { maritalStatus: Object.keys(answers).length > 1 ? "married" : "single", dependants: [] },
      answers,
      slips: [{ id: "p1-w2-0", person: "p1", type: "W2", issuer: "Example Co", boxes: { "1": "50000", "2": "5000" } }],
    },
    expected: { p1: { "F1040.1a": "50000", "F1040.9": "50000", "F1040.11a": null } },
    ...extra,
  };
}

const COMMON = { hasWages: true, hasInterest: false, estimatedPayments: "0", died: "no", livedInStateAllYear: true };

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A golden root of its own with a folder `us-2026`, holding these files. */
function folderWith(files: Record<string, unknown>): { root: string; dir: string } {
  const root = mkdtempSync(join(tmpdir(), "taxi-golden-"));
  roots.push(root);
  const dir = join(root, "us-2026");
  mkdirSync(dir);
  for (const [file, data] of Object.entries(files)) writeFileSync(join(dir, file), typeof data === "string" ? data : JSON.stringify(data, null, 2));
  return { root, dir };
}

const filesIn = (dir: string) => Object.fromEntries(readdirSync(dir).sort().map((file) => [file, readFileSync(join(dir, file), "utf8")]));

describe("the golden cases' stored form", () => {
  const cases = [
    synthetic("one person, every answer the base's", { p1: { ...COMMON } }),
    synthetic("another, the same answers", { p1: { ...COMMON } }),
    synthetic("two people, the spouse with fewer answers and one of their own", { p1: { ...COMMON, estimatedPayments: "250" }, p2: { hasWages: false, zzCredit: "12.50" } }),
    synthetic("a base key left out, answers of every type, and refusals", { p1: { hasWages: true, estimatedPayments: "100", died: null, livedInStateAllYear: false, list: [1, "two", null], nested: { a: 1 }, count: 3 } }, {
      refused: { p1: ["The second reason, written first.", "The first reason."] },
      expected: { p1: { "F1040.9": "50000", "F1040.1a": "50000", "ZZ.scope": null } },
    }),
    synthetic("no answers for anyone", {}),
  ];
  const base = goldenBase(cases);

  it("works out a base from the answers most people give", () => {
    expect(base).toEqual({ hasWages: true, hasInterest: false, estimatedPayments: "0", died: "no", livedInStateAllYear: true });
  });

  it("reads each case back as written: absent keys, nulls, value types, several people, and the order of refusals and lines", () => {
    for (const each of cases) {
      const stored = JSON.parse(goldenText(packCase(each, base))) as unknown;
      const read = unpackCase(stored, base, "synthetic");
      expect(read, each.about).toEqual(each);
      expect(Object.keys(read.expected.p1 ?? {}), each.about).toEqual(Object.keys(each.expected.p1 ?? {}));
      expect(read.refused, each.about).toEqual(each.refused);
      for (const [person, answers] of Object.entries(each.input.answers ?? {})) expect(Object.keys(read.input.answers![person]!).sort(), each.about).toEqual(Object.keys(answers).sort());
    }
  });

  it("stores only what differs from the base, in fields of its own, never among the answers", () => {
    const stored = packCase(cases[3]!, base) as { input: { answers: Record<string, unknown> } };
    expect(stored.input.answers).toEqual({
      p1: { differ: { estimatedPayments: "100", died: null, livedInStateAllYear: false, list: [1, "two", null], nested: { a: 1 }, count: 3 }, absent: ["hasInterest"] },
    });
    expect((packCase(cases[0]!, base) as { input: { answers: Record<string, unknown> } }).input.answers).toEqual({ p1: {} });
    // An answer named as a field of the stored form is an answer like any other.
    const odd = synthetic("answers named differ and absent", { p1: { ...COMMON, differ: "yes", absent: false } });
    expect(unpackCase(JSON.parse(JSON.stringify(packCase(odd, base))), base, "odd")).toEqual(odd);
  });

  it("gives each person their own copy of an answer the base holds", () => {
    const shared = { list: [1, 2], nested: { a: 1 } };
    const stored = packCase(synthetic("two people with the base's lists", { p1: { ...structuredClone(shared) }, p2: { ...structuredClone(shared) } }), shared);
    const read = unpackCase(JSON.parse(JSON.stringify(stored)), shared, "shared");
    (read.input.answers!.p1!.nested as { a: number }).a = 2;
    (read.input.answers!.p1!.list as number[]).push(3);
    expect(read.input.answers!.p2).toEqual(shared);
    expect(shared).toEqual({ list: [1, 2], nested: { a: 1 } });
  });

  it("refuses a stored person's answers it can't read back", () => {
    const answersOf = (p1: unknown) => ({ ...cases[0]!, input: { ...cases[0]!.input, answers: { p1 } } });
    expect(() => unpackCase(answersOf({ hasWages: true }), base, "x")).toThrow(/a pack stores them as/);
    expect(() => unpackCase(answersOf({ absent: ["zzNotInBase"] }), base, "x")).toThrow(/isn't in the base/);
    expect(() => unpackCase(answersOf({ differ: { died: "yes" }, absent: ["died"] }), base, "x")).toThrow(/both in "differ" and in "absent"/);
  });
});

describe("npm run golden", () => {
  const single = synthetic("Zephyr, single", { p1: { ...COMMON } });
  const joint = synthetic("Zephyr, a couple", { p1: { ...COMMON }, p2: { ...COMMON, hasWages: false } });
  const abroad = synthetic("abroad, a topic of its own", { p1: { ...COMMON, livedInStateAllYear: false } });

  it("packs loose cases in any layout by group, deletes them once the packs read back, and then writes nothing", () => {
    const { root, dir } = folderWith({ "zz-single.json": single, "zz-joint.json": JSON.stringify(joint), "abroad-wages.json": abroad });
    expect(golden([], root)).toEqual({ ok: true, out: ["golden: wrote 2 of 2 packs, removed 3 files; 3 cases"] });
    expect(Object.keys(filesIn(dir))).toEqual(["abroad.json", "zz.json"]);
    const pack = JSON.parse(filesIn(dir)["zz.json"]!) as { base: unknown; cases: Record<string, unknown> };
    expect(Object.keys(pack.cases)).toEqual(["zz-joint", "zz-single"]);
    expect([...goldenCasesIn(dir)]).toEqual([["abroad-wages", abroad], ["zz-joint", joint], ["zz-single", single]]);
    const written = filesIn(dir);
    expect(golden([], root)).toEqual({ ok: true, out: ["golden: wrote 0 of 2 packs, removed 0 files; 3 cases"] });
    expect(golden(["--check"], root).ok).toBe(true);
    expect(filesIn(dir)).toEqual(written);
  });

  it("keeps a pack's base: a case added changes only its own entry, until the pack is rebased", () => {
    const { root, dir } = folderWith({ "zz-single.json": single });
    golden([], root);
    const before = filesIn(dir)["zz.json"]!;
    // Every answer of the new case differs from the base: the base stays.
    const other = synthetic("Zephyr, other answers", { p1: { hasWages: false, hasInterest: true, estimatedPayments: "5", died: "yes", livedInStateAllYear: false } });
    writeFileSync(join(dir, "zz-other.json"), JSON.stringify(other));
    expect(golden([], root).ok).toBe(true);
    const after = filesIn(dir)["zz.json"]!;
    const added = after.split("\n").filter((line) => !before.split("\n").includes(line));
    expect(before.split("\n").filter((line) => !after.split("\n").includes(line))).toEqual([]);
    expect(added.join("\n")).toContain('"zz-other":{');
    expect(added.every((line) => !line.startsWith('"base"'))).toBe(true);
    expect(JSON.parse(after).base).toEqual(JSON.parse(before).base);
    // A rebase works the base out again; the cases read back the same.
    expect(golden(["--rebase", "us-2026/zz"], root).ok).toBe(true);
    expect([...goldenCasesIn(dir).values()]).toEqual([other, single]);
    const nothing = golden(["--rebase", "us-2026/nothing"], root);
    expect(nothing.ok).toBe(false);
    expect(nothing.out.join("\n")).toMatch(/us-2026: no group nothing to rebase\ngolden: nothing written$/);
  });

  it("refuses a loose case whose name is packed, writing nothing, unless --replace", () => {
    const { root, dir } = folderWith({ "zz-single.json": single });
    golden([], root);
    const packed = filesIn(dir);
    const changed = { ...single, expected: { p1: { ...single.expected.p1, "F1040.9": "50001" } } };
    writeFileSync(join(dir, "zz-single.json"), JSON.stringify(changed));
    const conflict = golden([], root);
    expect(conflict.ok).toBe(false);
    expect(conflict.out[0]).toMatch(/zz-single is already in zz.json, and they differ.*--show us-2026\/zz-single.*--replace/);
    expect(filesIn(dir)).toEqual({ ...packed, "zz-single.json": JSON.stringify(changed) });
    // The same case again is a duplicate name.
    writeFileSync(join(dir, "zz-single.json"), JSON.stringify(single));
    expect(golden([], root).out[0]).toMatch(/zz-single is already in zz.json, the same: a name is one case/);
    // --replace: the loose case replaces the packed one.
    writeFileSync(join(dir, "zz-single.json"), JSON.stringify(changed));
    expect(golden(["--replace"], root)).toEqual({ ok: true, out: ["golden: us-2026/zz-single replaced its packed case", "golden: wrote 1 of 1 packs, removed 1 files; 1 cases"] });
    expect(goldenCasesIn(dir).get("zz-single")).toEqual(changed);
  });

  it("packs a case whatever other members it has, base and cases included", () => {
    const odd = { ...synthetic("a case with members named as a pack's", { p1: { ...COMMON } }), base: { note: "kept" }, cases: ["kept too"] } as GoldenCase;
    const { root, dir } = folderWith({ "zz-odd.json": odd });
    expect(golden([], root).ok).toBe(true);
    expect(Object.keys(filesIn(dir))).toEqual(["zz.json"]);
    expect(goldenCasesIn(dir).get("zz-odd")).toEqual(odd);
  });

  it("refuses a name in two packs, a pack that isn't JSON, and a file that is neither a pack nor a case", () => {
    const base = goldenBase([single]);
    const pack = (cases: Record<string, GoldenCase>) => goldenText({ base, cases: Object.fromEntries(Object.entries(cases).map(([name, each]) => [name, packCase(each, base)])) });
    const twice = folderWith({ "zz.json": pack({ "zz-single": single }), "zz.2.json": pack({ "zz-single": single }) });
    expect(golden([], twice.root).out[0]).toMatch(/zz.2.json: zz-single is in zz.json too: a name is one case/);
    const conflicted = folderWith({ "zz.json": `${pack({ "zz-single": single })}<<<<<<< HEAD\n` });
    expect(golden([], conflicted.root).out[0]).toMatch(/zz.json isn't JSON .*a merge conflict left in it\?/);
    const neither = folderWith({ "zz-notes.json": { notes: "not a case" } });
    expect(golden([], neither.root).out[0]).toMatch(/zz-notes.json is neither a pack .* nor a golden case/);
    const misplaced = folderWith({ "ab.json": pack({ "zz-single": single }) });
    expect(golden([], misplaced.root).out[0]).toMatch(/ab.json: zz-single isn't a case of the group ab/);
    for (const { root } of [twice, conflicted, neither, misplaced]) expect(golden(["--check"], root).ok).toBe(false);
  });

  it("refuses a pack that names a member twice, which JSON would read as the last of the two", () => {
    const base = goldenBase([single]);
    const entry = (each: GoldenCase) => `"zz-single":${JSON.stringify(packCase(each, base))}`;
    const changed = { ...single, expected: { p1: { ...single.expected.p1, "F1040.9": "50001" } } };
    // Both sides of one case kept in a merge: two entries of one name.
    const twice = folderWith({ "zz.json": `{"base":${JSON.stringify(base)},"cases":{${entry(single)},${entry(changed)}}}` });
    const written = filesIn(twice.dir);
    const refused = golden([], twice.root);
    expect(refused.ok).toBe(false);
    expect(refused.out[0]).toMatch(/zz.json: "zz-single" is named twice in one of its objects/);
    expect(filesIn(twice.dir)).toEqual(written);
    expect(golden(["--check"], twice.root).ok).toBe(false);
    expect(() => goldenCasesIn(twice.dir)).toThrow(/"zz-single" is named twice/);
    // An answer twice in the base, or a line twice in an entry, is the same.
    const answerTwice = folderWith({ "zz.json": `{"base":{"hasWages":true,"hasWages":false},"cases":{${entry(single)}}}` });
    expect(golden([], answerTwice.root).out[0]).toMatch(/zz.json: "hasWages" is named twice/);
    const lineTwice = folderWith({ "zz.json": goldenText({ base, cases: { "zz-single": packCase(single, base) } }).replace('"F1040.9":"50000"', '"F1040.9":"50000","F1040.9":"1"') });
    expect(golden([], lineTwice.root).out[0]).toMatch(/zz.json: "F1040.9" is named twice/);
    // A member's name that is a value elsewhere, or the same name in two objects, is no duplicate.
    expect(golden([], folderWith({ "zz.json": goldenText({ base, cases: { "zz-single": packCase(synthetic("zz-single", { p1: { ...COMMON, note: "hasWages" } }), base) } }) }).root).ok).toBe(true);
  });

  it("splits a group past the size of a pack by name order, and prints a case in full", () => {
    // Four cases of about a third of a pack each: two packs, the first two cases in zz.json, the others in zz.2.json.
    const big = (name: string) => [`${name}.json`, synthetic(`${name}: ${"x".repeat(Math.floor(GOLDEN_PACK_BYTES / 3))}`, { p1: { ...COMMON } })] as const;
    const { root, dir } = folderWith(Object.fromEntries(["zz-d", "zz-a", "zz-c", "zz-b"].map(big)));
    expect(golden([], root).ok).toBe(true);
    const files = filesIn(dir);
    expect(Object.keys(files)).toEqual(["zz.2.json", "zz.json"]);
    expect(Object.keys((JSON.parse(files["zz.json"]!) as { cases: object }).cases)).toEqual(["zz-a", "zz-b"]);
    expect(Object.keys((JSON.parse(files["zz.2.json"]!) as { cases: object }).cases)).toEqual(["zz-c", "zz-d"]);
    for (const text of Object.values(files)) expect(Buffer.byteLength(text)).toBeLessThan(GOLDEN_PACK_BYTES);
    expect(golden([], root).out).toEqual(["golden: wrote 0 of 2 packs, removed 0 files; 4 cases"]);
    expect(golden(["--show", "us-2026/zz-c"], root)).toEqual({ ok: true, out: [goldenText(big("zz-c")[1]).trimEnd()] });
    expect(golden(["--show", "us-2026/zz-e"], root).ok).toBe(false);
  });

  it("fills a pack to its limit and no further, with a base small enough to fit on a line", () => {
    // Two cases whose pack would be a byte over the limit, measured with an empty base: one pack each.
    const base = {};
    const sized = (name: string, bytes: number) => {
      const each = synthetic(name, {});
      const over = Buffer.byteLength(goldenText({ base, cases: { [name]: packCase(each, base) } }));
      return [name, { ...each, about: `${name}${"x".repeat(bytes - over)}` }] as [string, GoldenCase];
    };
    const first = sized("zz-a", Math.floor(GOLDEN_PACK_BYTES / 2));
    const whole = (cases: [string, GoldenCase][]) => Buffer.byteLength(goldenText({ base, cases: Object.fromEntries(cases.map(([name, each]) => [name, packCase(each, base)])) }));
    const second: [string, GoldenCase] = ["zz-b", { ...first[1], about: "zz-b" }];
    second[1] = { ...second[1], about: `zz-b${"x".repeat(GOLDEN_PACK_BYTES - whole([first, second]))}` };
    expect(whole([first, second])).toBe(GOLDEN_PACK_BYTES);
    expect([...packFiles("zz", base, [first, second]).keys()]).toEqual(["zz.json"]);
    second[1] = { ...second[1], about: `${second[1].about}x` };
    const split = packFiles("zz", base, [first, second]);
    expect([...split.keys()]).toEqual(["zz.json", "zz.2.json"]);
    for (const text of split.values()) expect(Buffer.byteLength(text)).toBeLessThanOrEqual(GOLDEN_PACK_BYTES);
    expect(() => packFiles("zz", base, [sized("zz-c", GOLDEN_PACK_BYTES + 1)])).toThrow(/zz-c: a case of more than 512 KiB/);
  });
});
