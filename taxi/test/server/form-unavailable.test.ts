import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Slip } from "#shared";
import { FormUnavailable, officialForms, printedReturn, returnPdf } from "../../src/app/server/lib/forms.ts";
import { ApiError } from "../../src/app/server/lib/http.ts";
import { compileRules } from "../../src/app/shared/engine/compile.ts";
import { Evaluation, type EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { fillForms, personalFacts } from "../../src/app/shared/engine/forms.ts";
import { loadRuleSet, type FormSpec } from "../../src/app/shared/engine/rules.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { goldenInput } from "../support/golden.ts";
import { textsOf } from "../support/pdf.ts";

// Georgia's 2026 forms are pages of DOR's IT-511 booklet, and dor.georgia.gov refuses some downloads (403 to Taxi's
// sandboxes, with the User-Agent production sends: SUG-12348). A form marked `unavailable: listed` that can't be had
// (its download refused or failed, or its publisher changed it since Taxi measured it) doesn't stop the return
// printing: the rest of it prints, the worksheet names the form as not downloaded with its address, the way it names a
// form not out yet, and the failure is logged (Taxi Lead, SUG-12348, 2027-01-01). Any other form still stops the print.

const BOOKLET = "https://dor.georgia.gov/document/document/2026-it-511-individual-income-tax-booklet/download";
const LAYOUT = { sha256: "a".repeat(64), pages: 1, rows: { "1": [1, 552, 700] } };

/** A fictional year with Form 1 (from example.com) and the forms given, each printing Net on its row 1. */
function year(forms: Record<string, Record<string, unknown>>) {
  const all = { F1: { title: "Form 1", url: "https://example.com/f1.pdf" }, ...forms };
  const compiled = compileRules(
    [
      {
        dir: "rules/xx/2025",
        files: [
          { path: "rules/xx/2025/year.yaml", data: { country: "xx", year: 2025, filingUnit: "person", extends: null, result: ["R.net"] } },
          {
            path: "rules/xx/2025/rules.yaml",
            data: {
              lines: { "R.net": { label: "Net", formula: "answer.amount" } },
              questions: { amount: { type: "money", ask: "Amount", default: 0 } },
              forms: Object.fromEntries(Object.entries(all).map(([id, form]) => [id, { applies: "true", fields: { "1": "line.R.net" }, ...form }])),
              formLayout: Object.fromEntries(Object.keys(all).map((id) => [id, LAYOUT])),
            },
          },
        ],
      },
    ],
    () => "test",
  );
  const rules = loadRuleSet(compiled);
  const input: EngineInput = {
    year: 2025,
    people: [{ id: "a", name: "Avery Ray", role: "self", birthDate: "1980-01-01", province: null }],
    family: { maritalStatus: "single", dependants: [] },
    answers: { a: { amount: "1234.56" } },
    slips: [],
  };
  const evaluation = new Evaluation(rules, input);
  return fillForms(rules, evaluation, "a", personalFacts(evaluation.input, "a"));
}

const GEORGIA_FORMS = {
  GA1: { title: "Georgia Form 1", url: BOOKLET, unavailable: "listed" },
  GA2: { title: "Georgia Schedule 2", url: BOOKLET, unavailable: "listed" },
};

/** A blank page to print on. */
const blank = async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return doc.save();
};

/** dor.georgia.gov as it answers Taxi's sandboxes: 403, with an HTML page. */
function refusing() {
  const calls: string[] = [];
  const send = (async (url: string) => {
    calls.push(String(url));
    return new Response("Sorry, you have been blocked", { status: 403, headers: { "Content-Type": "text/html" } });
  }) as typeof fetch;
  return { calls, source: officialForms(send) };
}

/** The return's PDF, with what its worksheet was told of the forms left out. */
async function printed(forms: Record<string, Record<string, unknown>>, template: (form: FormSpec) => Promise<Uint8Array>) {
  let told: { form: string; why: string }[] | undefined;
  const bytes = await returnPdf(
    {
      filled: year(forms),
      worksheet: (_tooLong, unavailable) => {
        told = unavailable.map(({ form, why }) => ({ form: form.id, why }));
        return { title: "Avery Ray: worksheet", intro: [], sections: [] };
      },
    },
    template,
    { name: "Avery Ray", year: 2025, language: "en" },
  );
  return { pages: (await textsOf(bytes)).map((page) => page.map((text) => text.text).join(" ")), told };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a form marked unavailable: listed that can't be downloaded", () => {
  it("leaves it out, prints the rest of the return and the worksheet, tells the worksheet, and logs the failure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const dor = refusing();
    const { pages, told } = await printed(GEORGIA_FORMS, async (form) => (form.url === BOOKLET ? dor.source.fetch(form.url) : blank()));
    // Form 1 with its amount, then the worksheet: no Georgia page.
    expect(pages).toEqual(["1,234 56", "Avery Ray: worksheet"]);
    expect(told).toEqual([
      { form: "GA1", why: "download" },
      { form: "GA2", why: "download" },
    ]);
    // The booklet is asked for once: the second form on it isn't tried again in the same print.
    expect(dor.calls).toEqual([BOOKLET]);
    const logged = errors.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
    expect(logged).toEqual([expect.objectContaining({ event: "form_not_downloaded", site: "dor.georgia.gov", form: "GA1" })]);
    // Never the person's name or amounts.
    expect(JSON.stringify(logged)).not.toMatch(/Avery|1234/);
  });

  it("is left out the same way when its publisher has changed it since Taxi measured it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { pages, told } = await printed(GEORGIA_FORMS, async (form) => {
      if (form.url === BOOKLET) throw new FormUnavailable("changed", `The Georgia Department of Revenue has changed ${form.title} on dor.georgia.gov since this app measured it.`);
      return blank();
    });
    expect(pages).toEqual(["1,234 56", "Avery Ray: worksheet"]);
    expect(told).toEqual([
      { form: "GA1", why: "changed" },
      { form: "GA2", why: "changed" },
    ]);
  });

  it("names the Georgia Department of Revenue and dor.georgia.gov when its download is refused", async () => {
    await expect(refusing().source.fetch(BOOKLET)).rejects.toThrow("The Georgia Department of Revenue's form couldn't be downloaded from dor.georgia.gov (HTTP 403). Try again later.");
  });
});

describe("a form not marked unavailable: listed", () => {
  it("still stops the print when it can't be downloaded, with a 503", async () => {
    const dor = refusing();
    const failure = await printed({ GA1: { title: "Georgia Form 1", url: BOOKLET } }, async (form) => (form.url === BOOKLET ? dor.source.fetch(form.url) : blank())).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(503);
  });

  it("is refused by the compiler on a form Taxi lists and never downloads", () => {
    expect(() => year({ TP1: { title: "Listed form", url: "https://www.revenuquebec.ca/documents/en/formulaires/tp/tp-1.d.pdf", unavailable: "listed", byHand: { boxes: {} } } })).toThrow(
      "A form Taxi lists is never downloaded: it has no unavailable",
    );
  });
});

describe("the worksheet of a return with a form left out", () => {
  const rules = rulesFor("us", 2026)!;
  const input = goldenInput("us-2026/va-born-1939");
  const evaluation = new Evaluation(rules, input);
  const slips = input.slips.map((slip): Slip => ({ ...slip, personId: slip.person, status: "confirmed", source: "manual", documentId: null, unsure: [], confirmedAt: 0, updatedAt: 0 }));
  const sheet = (why: "download" | "changed") => {
    const built = printedReturn(rules, evaluation, {
      year: { year: 2026, country: "us" },
      joint: false,
      personId: "p1",
      name: input.people[0]!.name,
      facts: personalFacts(evaluation.input, "p1"),
      language: "en",
      slips,
      people: input.people.map((person) => ({ personId: person.id, name: person.name, answers: input.answers[person.id] ?? {} })),
      hints: [],
      now: Date.UTC(2027, 1, 1),
    });
    const va760 = built.filled.find((each) => each.form.id === "F760")!.form;
    return { va760, worksheet: built.worksheet([], [{ form: va760, why }]) };
  };

  it("names it first, under Forms not downloaded, with its publisher's site and its address, and no longer among the forms before it", () => {
    const { va760, worksheet } = sheet("download");
    expect(worksheet.sections[0]).toEqual({
      heading: "Forms not downloaded",
      rows: [
        {
          text: `Virginia Department of Taxation: ${va760.title}`,
          notes: [
            `Taxi couldn't download it from tax.virginia.gov when it printed this return, so it isn't printed here. Print your return again later to get it, or print the form from ${va760.url} and copy its lines from "How each line is worked out", below.`,
          ],
        },
      ],
    });
    expect(worksheet.intro[0]).toContain("Before this worksheet are the IRS's own forms, filled in with what Taxi knows: ");
    expect(worksheet.intro[0]).not.toContain(va760.title);
    expect(worksheet.intro[1]).toBe(
      `Not ready to file yet: Taxi couldn't download ${va760.title} from tax.virginia.gov, so it isn't printed: it is listed under "Forms not downloaded", below.`,
    );
  });

  it("says the form has changed since Taxi measured it, when it has", () => {
    const { va760, worksheet } = sheet("changed");
    expect(worksheet.sections[0]!.rows[0]!.notes).toEqual([
      `The form on tax.virginia.gov has changed since Taxi measured it, so Taxi doesn't fill it in until it is updated for the new form. You can print the form from ${va760.url}, but check each of its lines against its instructions before you copy an amount from "How each line is worked out", below: a line may have moved or changed.`,
    ]);
    expect(worksheet.intro[1]).toBe(
      `Not ready to file yet: ${va760.title} on tax.virginia.gov has changed since Taxi measured it, so it isn't printed: it is listed under "Forms not downloaded", below.`,
    );
  });
});
