import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRuleSet, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { APP_ROOT, RULES_ROOT, compileNamed } from "../../scripts/rules-source.ts";

/** The test states of test/fixtures/state-machinery/, by their own codes: Zephyr, Yarrow and Wren. */
export type TestState = "ZZ" | "YY" | "WW";

/** Each test state's name, as the residence questions' choice of a state says it. */
const NAMES: Record<TestState, string> = { ZZ: "Zephyr", YY: "Yarrow", WW: "Wren" };

/** What other-states.yaml says of each test state by its own code: each taxes the wages a nonresident earns there. */
const OTHER_STATES: Record<TestState, string> = {
  ZZ: '  ZZ: { wages: taxed, source: "Synthetic: a test fixture" }\n',
  YY: '  YY: { wages: taxed, reciprocity: [IL], refund: Form YY-40NR, certificate: Form YY-4, source: "Synthetic: a test fixture" }\n',
  WW: '  WW: { wages: taxed, source: "Synthetic: a test fixture" }\n',
};

/**
 * The 2026 US rules with Zephyr, the test state of test/fixtures/state-machinery/, in a folder of its own, compiled in a
 * scratch copy of rules/us: by its own code, ZZ, added to the state codes of the slips' state boxes, or by a real
 * state's (`code`), so Personal info's picker lists it. Wisconsin has an agreement with it there. By its own code, Yarrow
 * (YY) and Wren (WW) are beside it: Yarrow the test state that prepares a nonresident's return too, as a return of its own
 * in its entry, with an agreement that leaves an Illinois resident's wages to Illinois; Wren a resident's return that
 * takes another state's wages, so its resident's Yarrow return prints beside it. Each is a state a person may say they
 * lived in during the year (state-returns.yaml's residence questions); with `partYear`, Yarrow prepares a part-year
 * resident's return too (SUG-12314).
 */
export function zephyrRules(code = "ZZ", { partYear = false }: { partYear?: boolean } = {}): RuleSet {
  const yarrow = (state: TestState, text: string) => (partYear && state === "YY" ? text.replace("kinds: [resident, nonresident]", "kinds: [resident, partYear, nonresident]") : text);
  return testStateRules(code === "ZZ" ? { ZZ: "ZZ", YY: "YY", WW: "WW" } : { ZZ: code }, yarrow);
}

/**
 * The 2026 US rules with the test states `codes` names, each by the code given: its own, added to the state codes of the
 * slips' state boxes and to other-states.yaml as a state that taxes a nonresident's wages, or a real state's, whose entry
 * there stays as it is (the browser's tests take only a real state on Personal info), in place of that state's own folder
 * once Taxi prepares it. `edit` changes a test state's file first, for a test's variant of it. `without` names real
 * states whose folders the scratch copy leaves out, so a test can take one as a state Taxi doesn't prepare, whichever
 * states the year's rules cover: a state its folder alone declares, not California or New York, which
 * rules/us/2025/states.yaml declares too.
 */
export function testStateRules(
  codes: Partial<Record<TestState, string>>,
  edit: (state: TestState, text: string) => string = (_, text) => text,
  without: readonly string[] = [],
): RuleSet {
  const root = mkdtempSync(join(tmpdir(), "taxi-zephyr-"));
  try {
    cpSync(join(RULES_ROOT, "us"), join(root, "us"), { recursive: true });
    for (const code of without) rmSync(join(root, "us/2026/states", code.toLowerCase()), { recursive: true, force: true });
    const own = (Object.keys(codes) as TestState[]).filter((state) => codes[state] === state);
    for (const [state, code] of Object.entries(codes) as [TestState, string][]) {
      const folder = join(root, "us/2026/states", code.toLowerCase());
      rmSync(folder, { recursive: true, force: true });
      cpSync(join(APP_ROOT, "test/fixtures/state-machinery", state.toLowerCase()), folder, { recursive: true });
      for (const file of readdirSync(folder)) writeFileSync(join(folder, file), edit(state, readFileSync(join(folder, file), "utf8")).replaceAll(state, code));
    }
    if (own.length > 0) {
      // The residence questions (2026/state-returns.yaml) offer them too, by name.
      for (const file of ["2025/slips.yaml", "2025/investments.yaml", "2025/self-employment.yaml", "2025/retirement.yaml", "2026/slips.yaml", "2026/state-returns.yaml"]) {
        const path = join(root, "us", file);
        const names = own.map((state) => `${state}: ${NAMES[state]}`).join(", ");
        writeFileSync(path, readFileSync(path, "utf8").replaceAll("WV, WI, WY]", `WV, WI, WY, ${own.join(", ")}]`).replace("WY: Wyoming}", `WY: Wyoming, ${names}}`));
      }
    }
    const otherStates = join(root, "us/2025/other-states.yaml");
    const zephyr = codes.ZZ === undefined ? "" : `, ${codes.ZZ}`;
    const text = readFileSync(otherStates, "utf8").replace("reciprocity: [IL, IN, KY, MI]", `reciprocity: [IL, IN, KY, MI${zephyr}]`);
    writeFileSync(otherStates, `${text}${own.map((state) => OTHER_STATES[state]).join("")}`);
    return loadRuleSet(compileNamed("us-2026", root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
