import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRuleSet, type RuleSet } from "../../src/app/shared/engine/rules.ts";
import { APP_ROOT, RULES_ROOT, compileNamed } from "../../scripts/rules-source.ts";

/**
 * The 2026 US rules with Zephyr, the test state of test/fixtures/state-machinery/, in a folder of its own, compiled in a
 * scratch copy of rules/us: by its own code, ZZ, added to the state codes of the slips' state boxes, or by a real
 * state's (`code`), so Personal info's picker lists it. Wisconsin has an agreement with it there. By its own code, Yarrow
 * (YY) is beside it, the test state that prepares a nonresident's return too, with an agreement that leaves an Illinois
 * resident's wages to Illinois. Both are states a person may say they lived in during the year (state-returns.yaml's
 * residence questions); with `partYear`, Yarrow prepares a part-year resident's return too (SUG-12314).
 */
export function zephyrRules(code = "ZZ", { partYear = false }: { partYear?: boolean } = {}): RuleSet {
  const root = mkdtempSync(join(tmpdir(), "taxi-zephyr-"));
  try {
    cpSync(join(RULES_ROOT, "us"), join(root, "us"), { recursive: true });
    const folder = join(root, "us/2026/states", code.toLowerCase());
    cpSync(join(APP_ROOT, "test/fixtures/state-machinery/zz"), folder, { recursive: true });
    for (const file of readdirSync(folder)) writeFileSync(join(folder, file), readFileSync(join(folder, file), "utf8").replaceAll("ZZ", code));
    if (code === "ZZ") {
      cpSync(join(APP_ROOT, "test/fixtures/state-machinery/yy"), join(root, "us/2026/states/yy"), { recursive: true });
      if (partYear) {
        const yarrow = join(root, "us/2026/states/yy/state.yaml");
        writeFileSync(yarrow, readFileSync(yarrow, "utf8").replace("kinds: [resident, nonresident]", "kinds: [resident, partYear, nonresident]"));
      }
      for (const file of ["2025/slips.yaml", "2025/investments.yaml", "2025/self-employment.yaml", "2025/retirement.yaml", "2026/slips.yaml", "2026/state-returns.yaml"]) {
        const path = join(root, "us", file);
        writeFileSync(path, readFileSync(path, "utf8").replaceAll("WV, WI, WY]", "WV, WI, WY, YY, ZZ]").replace("WY: Wyoming}", "WY: Wyoming, YY: Yarrow, ZZ: Zephyr}"));
      }
    }
    const otherStates = join(root, "us/2025/other-states.yaml");
    const text = readFileSync(otherStates, "utf8").replace("reciprocity: [IL, IN, KY, MI]", `reciprocity: [IL, IN, KY, MI, ${code}]`);
    const yarrow = '  YY: { wages: taxed, reciprocity: [IL], refund: Form YY-40NR, certificate: Form YY-4, source: "Synthetic: a test fixture" }\n';
    writeFileSync(otherStates, code === "ZZ" ? `${text}${yarrow}  ZZ: { wages: taxed, source: "Synthetic: a test fixture" }\n` : text);
    return loadRuleSet(compileNamed("us-2026", root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
