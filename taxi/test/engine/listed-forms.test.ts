import { describe, expect, it } from "vitest";
import { byHandAmount, byHandKey, byHandList, byHandLoss, byHandSheet, byHandSheets, byHandWhere, byHandWrite, listedBy, type ByHandForm } from "../../src/app/shared/engine/by-hand.ts";
import { Dec } from "../../src/app/shared/engine/decimal.ts";
import { EngineError, RuleError } from "../../src/app/shared/engine/errors.ts";
import { amountStyleOf, styleOf } from "../../src/app/shared/engine/forms.ts";
import { LISTED_AGENCIES, agencyOnSite, isRevenuQuebec, listedAgencyOf, loadRuleSet } from "../../src/app/shared/engine/rules.ts";
import { BY_HAND, SITES, compileListed, fillListed } from "../support/listed-forms.ts";

// The forms of the US agencies Taxi lists and never draws on, until each says whether its rules for tax software let
// Taxi fill them in (Chengjun Yuan's decision of 2026-12-26 on SUG-10770): the North Carolina, Massachusetts, Minnesota,
// Missouri and Montana Departments of Revenue's, the Vermont Department of Taxes' and the Connecticut Department of Revenue
// Services', besides Revenu Québec's
// (by-hand.test.ts). On a synthetic Form S-1 in a state's
// folder (test/support/listed-forms.ts): the guard that one of their forms is never drawn on and no other form is
// listed; a form's own amount style; and every kind of entry, written as the form asks for it.

const RQ = "https://www.revenuquebec.ca/documents/en/formulaires/tp/2026-12/Q-V.pdf";

/** The compiler's refusal, or "compiled". */
function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof RuleError || error instanceof EngineError) return error.message;
    throw error;
  }
  return "compiled";
}

/** Form S-1's list with these answers: each row's place and what to write, with what a loss's row says besides. */
function listed(compiled: ReturnType<typeof compileListed>, answers: Record<string, string | boolean>) {
  const [form, ...others] = byHandList(fillListed(compiled, answers));
  expect(others).toEqual([]);
  expect(form!.form.id).toBe("S1");
  return form!.rows.map((row) => [byHandWhere(row, "en"), byHandWrite(row, "en"), ...(byHandLoss(row) ? [byHandLoss(row)] : [])]);
}

describe("the agencies whose forms Taxi lists", () => {
  it("are Revenu Québec, the North Carolina, Massachusetts, Minnesota, Mississippi, Kentucky, Missouri and Montana Departments of Revenue, the Vermont Department of Taxes, the West Virginia Tax Division, the Rhode Island Division of Taxation, the Utah State Tax Commission, the Connecticut Department of Revenue Services, the District of Columbia's Office of Tax and Revenue, the Delaware Division of Revenue and the Arkansas Department of Finance and Administration, by their states", () => {
    expect(LISTED_AGENCIES.map(({ name, host, state, entry }) => [name, host, state, entry])).toEqual([
      ["Revenu Québec", "revenuquebec.ca", undefined, "hand"],
      ["North Carolina Department of Revenue", "ncdor.gov", "NC", "typed"],
      ["Massachusetts Department of Revenue", "mass.gov", "MA", "typed"],
      ["Minnesota Department of Revenue", "revenue.state.mn.us", "MN", "typed"],
      ["Mississippi Department of Revenue", "dor.ms.gov", "MS", "typed"],
      ["Kentucky Department of Revenue", "revenue.ky.gov", "KY", "typed"],
      ["Missouri Department of Revenue", "dor.mo.gov", "MO", "typed"],
      ["Vermont Department of Taxes", "tax.vermont.gov", "VT", "typed"],
      ["Montana Department of Revenue", "revenue.mt.gov", "MT", "typed"],
      // Its forms have no fill-in fields: the person writes each entry by hand on them (SUG-11021 §9.1, SUG-12290).
      ["West Virginia Tax Division", "tax.wv.gov", "WV", "hand"],
      ["Rhode Island Division of Taxation", "tax.ri.gov", "RI", "typed"],
      ["Utah State Tax Commission", "tax.utah.gov", "UT", "typed"],
      // Its forms aren't fill-in forms: the person writes each entry by hand on them, printed (SUG-9749 §9.1).
      ["Connecticut Department of Revenue Services", "portal.ct.gov", "CT", "hand"],
      ["Office of Tax and Revenue", "otr.cfo.dc.gov", "DC", "typed"],
      ["Delaware Division of Revenue", "delaware.gov", "DE", "typed"],
      ["Arkansas Department of Finance and Administration", "dfa.arkansas.gov", "AR", "typed"],
    ]);
  });

  it("knows a US agency's form by its state's folder and its site, and Revenu Québec's by its site", () => {
    expect(listedAgencyOf({ url: SITES.MA }, "MA")?.name).toBe("Massachusetts Department of Revenue");
    // www.mass.gov publishes other agencies' forms too: one in no folder, or another state's, isn't the Department's.
    expect(listedAgencyOf({ url: SITES.MA })).toBeUndefined();
    expect(listedAgencyOf({ url: SITES.MA }, "NC")).toBeUndefined();
    expect(listedAgencyOf({ url: SITES.NC }, "NC")?.name).toBe("North Carolina Department of Revenue");
    expect(listedAgencyOf({ url: SITES.MN }, "MN")?.name).toBe("Minnesota Department of Revenue");
    expect(listedAgencyOf({ url: SITES.VT }, "VT")?.name).toBe("Vermont Department of Taxes");
    expect(listedAgencyOf({ url: SITES.RI }, "RI")?.name).toBe("Rhode Island Division of Taxation");
    // portal.ct.gov hosts every Connecticut agency's forms: only states/ct/'s are the Department of Revenue Services'.
    expect(listedAgencyOf({ url: SITES.CT }, "CT")?.name).toBe("Connecticut Department of Revenue Services");
    expect(listedAgencyOf({ url: SITES.CT })).toBeUndefined();
    // Delaware's forms are on revenuefiles.delaware.gov, under its host; delaware.gov is other agencies' too (SUG-12300).
    expect(listedAgencyOf({ url: SITES.DE }, "DE")?.name).toBe("Delaware Division of Revenue");
    expect(listedAgencyOf({ url: SITES.DE })).toBeUndefined();
    expect(listedAgencyOf({ url: SITES.DE }, "MN")).toBeUndefined();
    expect(listedAgencyOf({ url: "https://www.notncdor.gov/s-1.pdf" }, "NC")).toBeUndefined();
    expect(listedAgencyOf({ url: RQ })?.name).toBe("Revenu Québec");
    expect(listedAgencyOf({ url: RQ }, "NC")?.name).toBe("Revenu Québec");
    // Whatever its folder, the agency whose site a form is on: a listed form's.
    expect(agencyOnSite({ url: SITES.MA })?.state).toBe("MA");
    expect(agencyOnSite({ url: "https://www.irs.gov/pub/irs-pdf/f1040.pdf" })).toBeUndefined();
    expect(isRevenuQuebec({ url: SITES.NC })).toBe(false);
  });

  it("names a US form's line with a letter (6a) as a line", () => {
    expect(byHandKey("6a")).toEqual({ line: "6a" });
    expect(byHandKey("6a@2")).toEqual({ line: "6a", column: "2" });
    expect(byHandKey("loss6a")).toEqual({ box: "loss6a" });
  });
});

describe("a listed agency's form is never drawn on, and no other form is listed", () => {
  it("refuses a listed US agency's form with a layout and no byHand", () => {
    for (const code of ["NC", "MA", "MN", "VT", "RI", "DE"] as const) {
      const agency = LISTED_AGENCIES.find((each) => each.state === code)!;
      expect(refusal(() => compileListed({ folder: code, url: SITES[code], form: { byHand: undefined } }))).toContain(
        `forms.S1: The ${agency.name}'s forms are never drawn on until it answers: Taxi lists what goes on them, to type into its own fill-in form. Give the form byHand`,
      );
      expect(refusal(() => compileListed({ folder: code, url: SITES[code] }))).toBe("compiled");
    }
  });

  it("refuses a Connecticut form with no byHand, as one written by hand, and takes its own notes", () => {
    expect(refusal(() => compileListed({ folder: "CT", url: SITES.CT, form: { byHand: undefined } }))).toContain(
      "forms.S1: The Connecticut Department of Revenue Services' forms are never drawn on until it answers: Taxi lists what goes on them, to write by hand on its own form. Give the form byHand",
    );
    expect(refusal(() => compileListed({ folder: "CT", url: SITES.CT }))).toBe("compiled");
    expect(refusal(() => compileListed({ folder: "CT", url: SITES.CT, form: { byHand: { ...BY_HAND, notes: ["Attach to the back of Form S-1."] } } }))).toBe("compiled");
  });

  it("refuses byHand on another agency's form, a mass.gov form of another agency included", () => {
    const only = /forms\.S1: Only Revenu Québec's forms are copied by hand \(byHand\), and only the forms of states\.NC, states\.MA, states\.MN, states\.MS, states\.KY, states\.MO, states\.VT, states\.MT, states\.RI, states\.UT, states\.DC, states\.DE and states\.AR on their agencies' sites are typed in from a list, and those of states\.WV and states\.CT written by hand from one: Taxi draws on the others/;
    // In no state's folder, as a form of another Massachusetts agency would be; in a state's that isn't listed; on irs.gov.
    expect(refusal(() => compileListed({ folder: null, url: SITES.MA }))).toMatch(only);
    expect(refusal(() => compileListed({ folder: "ZZ", url: SITES.MA }))).toMatch(only);
    expect(refusal(() => compileListed({ folder: "ZZ", url: SITES.ZZ }))).toMatch(only);
    expect(refusal(() => compileListed({ folder: null, url: "https://www.irs.gov/pub/irs-pdf/fs1.pdf" }))).toMatch(only);
    // Without byHand, such a form is drawn on, as before.
    expect(refusal(() => compileListed({ folder: null, url: SITES.MA, form: { byHand: undefined } }))).toBe("compiled");
    expect(refusal(() => compileListed({ folder: "ZZ", url: SITES.ZZ, form: { byHand: undefined } }))).toBe("compiled");
  });

  it("refuses a form of a listed state's folder that isn't on its agency's site", () => {
    expect(refusal(() => compileListed({ folder: "NC", url: SITES.ZZ }))).toContain(
      `forms.S1: A form of states.NC is the North Carolina Department of Revenue's, published on ncdor.gov: ${SITES.ZZ} isn't`,
    );
    expect(refusal(() => compileListed({ folder: "MA", url: SITES.NC, form: { byHand: undefined } }))).toContain("A form of states.MA is the Massachusetts Department of Revenue's");
  });

  it("accepts a listed agency's form not out yet, which has no layout to draw on", () => {
    const rules = loadRuleSet(compileListed({ folder: "NC", notOut: true }));
    expect(rules.forms.has("S1")).toBe(false);
    expect(rules.formsNotOut.map((form) => [form.id, form.site])).toEqual([["S1", "www.ncdor.gov"]]);
  });

  it("refuses a US form's words in French, notes on Revenu Québec's list, and a loss box its list can't name", () => {
    expect(refusal(() => compileListed({ form: { byHand: { ...BY_HAND, columns: { "1": { en: "You", fr: "Vous" }, "2": "Your spouse" } } } }))).toContain(
      "byHand.columns.1: the form has no French version, so its words are in English only (a text)",
    );
    const marked = { negative: "marked", fields: { "2": { value: "line.R.net", negative: { cross: "loss2" } } }, byHand: { boxes: {}, columns: {} } };
    expect(refusal(() => compileListed({ form: marked }))).toContain("byHand.boxes has no words for loss2, which its list names");
    expect(refusal(() => compileListed({ form: { ...marked, byHand: { boxes: { loss2: "the box beside line 2" } } } }))).toBe("compiled");
    expect(refusal(() => compileListed({ form: { byHand: { ...BY_HAND, boxes: { ...BY_HAND.boxes, more: "more" } } } }))).toContain("byHand.boxes.more is in no field of the form");
  });

  it("refuses an X for a loss on a form Taxi draws on: drawing it waits for the Massachusetts Department of Revenue's answer", () => {
    const fields = { "2": { value: "line.R.net", negative: { cross: "loss2" } } };
    expect(refusal(() => compileListed({ folder: "ZZ", url: SITES.ZZ, form: { negative: "marked", fields, byHand: undefined } }))).toContain(
      "Row 2 marks a loss with an X in loss2, which Taxi doesn't draw yet: only a form it lists (byHand) marks a loss so",
    );
  });

  it("loads a compiled listed form only on a listed agency's site", () => {
    const compiled = compileListed();
    expect(refusal(() => loadRuleSet({ ...compiled, forms: { ...compiled.forms, S1: { ...compiled.forms.S1!, url: SITES.ZZ } } }))).toContain(
      "forms.S1: Only a listed agency's forms are listed (byHand): this one is on no listed agency's site",
    );
  });
});

describe("a form's own amount style", () => {
  it("sets the sign and the separators over its host's, and keeps its host's where it sets neither", () => {
    expect(styleOf({ url: SITES.NC })).toEqual(amountStyleOf(SITES.NC));
    expect(styleOf({ url: SITES.NC })).toEqual({ negative: "brackets", separators: true });
    expect(styleOf({ url: SITES.NC, sign: "minus", separators: false })).toEqual({ negative: "minus", separators: false });
    expect(styleOf({ url: "https://www.tax.ny.gov/pdf/it201.pdf", sign: "brackets" })).toEqual({ negative: "brackets", separators: false });
    // Unsigned, a loss marked beside its line: the separators still its own.
    expect(styleOf({ url: SITES.MA, negative: "marked", separators: false })).toEqual({ negative: "marked", separators: false });
  });

  it("compiles the form's style, and refuses a sign on a form that writes its amounts unsigned", () => {
    const form = loadRuleSet(compileListed({ form: { sign: "minus", separators: false } })).forms.get("S1")!;
    expect([form.sign, form.separators]).toEqual(["minus", false]);
    expect(refusal(() => compileListed({ form: { negative: "marked", sign: "minus" } }))).toContain(
      "forms.S1: The form writes its amounts unsigned (negative: marked), so it sets no sign for them (sign: minus)",
    );
    expect(refusal(() => compileListed({ form: { negative: "marked", separators: false } }))).toBe("compiled");
    // A drawn form may set it too (Wisconsin's Form 1).
    expect(refusal(() => compileListed({ folder: "ZZ", url: SITES.ZZ, form: { sign: "minus", separators: false, byHand: undefined } }))).toBe("compiled");
  });

  it("lists amounts with a minus sign and no commas: whole dollars on a whole-dollar form, dollars and cents on another", () => {
    const answers = { amount: "-3750", other: "41250" };
    const own = { sign: "minus", separators: false };
    const amounts = (form: Record<string, unknown>) =>
      listed(compileListed({ form: { ...own, ...form } }), answers).filter(([where]) => /line (1|7)\b/.test(where!));
    // North Carolina's web-fill: a minus sign, no commas, the amounts rounded upstream and written with ".00".
    expect(amounts({})).toEqual([
      ["Page 2, line 1", "-3750.00"],
      ['Page 2, line 7, column "You"', "-3750.00"],
      ['Page 2, line 7, column "Your spouse"', "41250.00"],
    ]);
    // Minnesota's: whole dollars.
    expect(amounts({ wholeDollars: true })).toEqual([
      ["Page 2, line 1", "-3750"],
      ['Page 2, line 7, column "You"', "-3750"],
      ['Page 2, line 7, column "Your spouse"', "41250"],
    ]);
    // A form that sets no style of its own keeps its host's: brackets and commas.
    expect(listed(compileListed(), answers).find(([where]) => where === "Page 2, line 1")).toEqual(["Page 2, line 1", "(3,750.00)"]);
  });
});

describe("the list of a listed US form writes each entry as its form asks", () => {
  // North Carolina's: a minus sign, no commas, capitals and circles to fill.
  const northCarolina = () => compileListed({ form: { sign: "minus", separators: false, capitals: true, ticks: "oval" } });

  it("lists every entry, in the form's order: amounts, a required zero, a count, a circle, texts in capitals, a column", () => {
    expect(listed(northCarolina(), { amount: "-3750", other: "41250", single: true, tiny: "0.004" })).toEqual([
      ["Page 2, your first name", "AVERY"],
      ["Page 2, your last name", "RAY"],
      ["Page 2, Filing status: Single", "Fill in the circle"],
      ["Page 2, line 1", "-3750.00"],
      // Line 3's zero the form asks for; line 4's 0.004 rounds to nothing and isn't listed.
      ["Page 2, line 3", "0.00"],
      ["Page 2, line 5", "3"],
      ["Page 2, line 6a", "-7500.00"],
      ['Page 2, line 7, column "You"', "-3750.00"],
      ['Page 2, line 7, column "Your spouse"', "41250.00"],
      ["Page 2, county of residence", "WAKE COUNTY"],
    ]);
  });

  it("lists a required zero as its form writes it, and no zero the form doesn't ask for", () => {
    const whole = compileListed({ form: { wholeDollars: true, sign: "minus", separators: false } });
    const rows = listed(whole, { amount: "10", tiny: "0" });
    expect(rows).toContainEqual(["Page 2, line 3", "0"]);
    expect(rows.map(([where]) => where)).not.toContain("Page 2, line 4");
    expect(listed(whole, { amount: "10", tiny: "0.4" })).toContainEqual(["Page 2, line 4", "0.40"]);
  });

  it("ticks a box on a form whose ticks aren't ovals, and writes text as entered on one that asks for no capitals", () => {
    const rows = listed(compileListed(), { amount: "10", single: true });
    expect(rows).toContainEqual(["Page 2, Filing status: Single", "Tick the box"]);
    expect(rows).toContainEqual(["Page 2, your first name", "Avery"]);
    expect(rows).toContainEqual(["Page 2, county of residence", "Wake County"]);
    // A tick only from the person's own answer: "single" is yes by default.
    expect(listed(compileListed(), { amount: "10" }).map(([where]) => where)).not.toContain("Page 2, Filing status: Single");
  });

  it("lists a loss on a line its form marks beside it unsigned, with the box to mark and how", () => {
    // Massachusetts's Form 1: whole dollars, unsigned, "IF A LOSS, MARK AN X IN BOX", ovals for its other ticks.
    const loss = (negative: Record<string, string>) =>
      compileListed({
        url: SITES.MA,
        folder: "MA",
        form: {
          wholeDollars: true,
          negative: "marked",
          separators: false,
          ticks: "oval",
          fields: { "2": { value: "line.R.net", negative }, "7@2": "line.R.other", single: { tick: "answer.single" } },
          byHand: { boxes: { single: "Filing status: Single", loss2: 'the box beside line 2, "If a loss, mark an X in box"' }, columns: { "2": "Your spouse" } },
        },
      });
    expect(listed(loss({ cross: "loss2" }), { amount: "-3750", other: "41250", single: true })).toEqual([
      ["Page 2, Filing status: Single", "Fill in the circle"],
      ["Page 2, line 2", "3750", 'A loss: type it without a sign, and mark an X in the box beside line 2, "If a loss, mark an X in box"'],
      ['Page 2, line 7, column "Your spouse"', "41250"],
    ]);
    // A gain on the same line: no box to mark.
    expect(listed(loss({ cross: "loss2" }), { amount: "3750" })).toEqual([["Page 2, line 2", "3750"]]);
    // A LOSS box to fill (Pennsylvania's), and a sign box to write "-" in (Ohio's), worded the same way.
    expect(listed(loss({ fill: "loss2" }), { amount: "-3750" })[0]![2]).toBe('A loss: type it without a sign, and fill in the box beside line 2, "If a loss, mark an X in box"');
    expect(listed(loss({ minus: "loss2" }), { amount: "-3750" })[0]![2]).toBe('A loss: type it without a sign, and type "-" in the box beside line 2, "If a loss, mark an X in box"');
  });

  it("refuses a loss on a line its form has no box beside, never listing a loss as a gain", () => {
    const compiled = compileListed({ url: SITES.MA, folder: "MA", form: { wholeDollars: true, negative: "marked", fields: { "1": "line.R.net" }, byHand: { boxes: {}, columns: {} } } });
    expect(refusal(() => fillListed(compiled, { amount: "-3750" }))).toMatch(/Taxi can't print Form S-1, Individual Income Tax Return: its line 1 is negative \(-3750\)/);
  });
});

describe("the list's pages for a US agency", () => {
  const notes = ['Leave out page 1, "Do Not Include This Page".', "Don't mix the web-fill and handwritten versions."];
  const list = () => byHandList(fillListed(compileListed({ form: { sign: "minus", separators: false, byHand: { ...BY_HAND, notes } } }), { amount: "-3750" }));

  it("says what the list is, to type into the agency's fill-in forms, and gives each form's address and notes first", () => {
    const sheet = byHandSheet(list(), { name: "Avery Ray", year: 2026, language: "en" });
    expect(sheet.title).toBe("Avery Ray: your 2026 North Carolina Department of Revenue forms, to type into its fill-in forms");
    const intro = sheet.intro.join(" ");
    expect(intro).toContain("Taxi doesn't fill in the North Carolina Department of Revenue's forms until it says whether its rules for tax software let Taxi do so.");
    expect(intro).toContain("open each fill-in form from the address under its title, and type into it each entry listed");
    expect(intro).toContain("Also type in what the list doesn't have: the social security numbers, your address and the other entries the worksheet names. Some of these forms say not to write anything on them by hand.");
    expect(intro).toContain("Then print the forms as the North Carolina Department of Revenue's printing instructions say, sign them and mail them as the worksheet says. Don't mail this list.");
    expect(intro).not.toMatch(/Revenu Québec|by hand onto|Blank form/);
    expect(sheet.sections.map((section) => section.heading)).toEqual(["Form S-1, Individual Income Tax Return"]);
    expect(sheet.sections[0]!.rows[0]).toEqual({ text: `Fill-in form to open: ${SITES.NC}`, notes });
    expect(sheet.sections[0]!.rows).toContainEqual({ text: "Page 2, line 1", amount: "-3750.00" });
    // A US agency's forms are in English: so is its list, whatever the language asked for.
    expect(byHandSheet(list(), { name: "Avery Ray", year: 2026, language: "fr" })).toEqual(sheet);
  });

  it("gives a form with no notes of its own only its address first, and a loss's row its box to mark", () => {
    const compiled = compileListed({
      url: SITES.MA,
      folder: "MA",
      form: { negative: "marked", fields: { "2": { value: "line.R.net", negative: { cross: "loss2" } } }, byHand: { boxes: { loss2: "the box beside line 2" } } },
    });
    const [section] = byHandSheet(byHandList(fillListed(compiled, { amount: "-12.5" })), { name: "Avery Ray", year: 2026, language: "en" }).sections;
    expect(section!.rows).toEqual([
      { text: `Fill-in form to open: ${SITES.MA}` },
      { text: "Page 2, line 2", amount: "12.50", notes: ["A loss: type it without a sign, and mark an X in the box beside line 2"] },
    ]);
  });

  it("makes one list per agency, and refuses one list of two agencies' forms", () => {
    const [nc] = list();
    const quebec: ByHandForm = { form: { ...nc!.form, id: "Q", title: "Schedule Q (Revenu Québec)", url: RQ, byHand: { boxes: {}, columns: {} } }, language: "en", rows: [] };
    const sheets = byHandSheets([quebec, nc!], { name: "Avery Ray", year: 2026, language: "en" });
    expect(sheets.map((sheet) => sheet.title)).toEqual([
      "Avery Ray: your 2026 Revenu Québec forms, to fill in by hand",
      "Avery Ray: your 2026 North Carolina Department of Revenue forms, to type into its fill-in forms",
    ]);
    expect(byHandSheets([], { name: "Avery Ray", year: 2026, language: "en" })).toEqual([]);
    expect(() => byHandSheet([quebec, nc!], { name: "Avery Ray", year: 2026, language: "en" })).toThrow("A list is one agency's: Q, S1 aren't all the Revenu Québec's");
    expect(() => listedBy({ id: "F", url: "https://www.irs.gov/pub/irs-pdf/f1040.pdf" })).toThrow("F is on no listed agency's site");
  });
});


describe("Revenu Québec's list", () => {
  it("writes its amounts in Revenu Québec's style, whichever version's address the form is known by", () => {
    const spec = loadRuleSet(compileListed()).forms.get("S1")!;
    const quebec = { ...spec, url: "https://example.com/q.pdf", french: { ...spec, url: "https://www.revenuquebec.ca/documents/fr/formulaires/tp/2026-12/Q.pdf" } };
    expect(byHandAmount(quebec, "en", { value: Dec.from("-1234.5") })).toBe("-1,234.50");
    expect(byHandAmount(quebec, "fr", { value: Dec.from("-1234.5") })).toBe("-1 234,50");
  });
});
