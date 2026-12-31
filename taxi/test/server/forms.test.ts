import { PDFDocument } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { buildReturnPdf } from "../../src/app/server/lib/forms-pdf.ts";
import { officialForms, type FormSource } from "../../src/app/server/lib/forms.ts";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { formsToAdd, notesOf } from "../../src/app/shared/print.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { inkOf, textsOf } from "../support/pdf.ts";
import { STAND_IN_FORMS, VIEWER, startServer, type TestServer } from "../support/server.ts";

// Printing a return on the CRA's forms, with the list to copy by hand onto Revenu Québec's for a resident of Quebec. The
// PDFs aren't in the repository, so these tests print on blank stand-in pages of the same size and count, and read the
// amounts back from where they were written.

const rules = rulesFor("ca", 2025)!;
let server: TestServer;
afterEach(() => server.close());

/** Blank pages for each form, counting the downloads. */
function standIn(): FormSource & { fetched: string[] } {
  const fetched: string[] = [];
  return {
    fetched,
    checkHash: false,
    async fetch(url) {
      fetched.push(url);
      const form = versionAt(url);
      const pdf = await PDFDocument.create();
      // Revenu Québec's pages are a little smaller than the CRA's.
      const size: [number, number] = url.includes("revenuquebec.ca") ? [603, 774] : [612, 792];
      for (let page = 0; page < form.pages; page += 1) pdf.addPage(size);
      return pdf.save();
    },
  };
}

/** The form, in English or in French, published at a url. */
function versionAt(url: string) {
  const form = [...rules.forms.values()].find((each) => each.url === url || each.french?.url === url)!;
  return form.french?.url === url ? { ...form, ...form.french } : form;
}

async function json<T>(response: Response | Promise<Response>, status = 200): Promise<T> {
  const answer = await response;
  const body = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body as T;
}

const T4: { type: string; issuer: string; boxes: Record<string, string> } = { type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } };

/** Alex, single in Ontario (or the province given), with a T4 (or the slip given): the year at its revision, Alex's slips not yet confirmed. */
async function alexWithT4({ residentAllYear = true as boolean | null, slip = T4, province = "ON" } = {}): Promise<{ alex: Person; revision: number }> {
  const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } }), 201);
  await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } }), 201);
  let year = await json<TaxYear>(
    server.call("PUT", "/api/years/2025/personal-info", { body: { revision: 1, maritalStatus: "single", adults: [{ personId: alex.id, province, residentAllYear }] } }),
  );
  year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: alex.id, ...slip } }), 201);
  return { alex, revision: year.revision };
}

/** Answers every question the return still assumes (and any answers given), and confirms the slips. */
async function finish(alex: Person, revision: number, answers: Record<string, string | boolean> = {}): Promise<TaxYear> {
  const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
  const assumed = Object.fromEntries(estimate.result.people.find((person) => person.personId === alex.id)!.estimates.map((item) => [item.question, item.assumed]));
  let year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision, personId: alex.id, answers: { ...assumed, ...answers } } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision, personId: alex.id } }));
  return year;
}

/** Alex and Sam, married in Ontario, each with a T4, Sam's questions answered and Sam's slip not confirmed. */
async function couple(samResidentAllYear: boolean | null = true): Promise<{ alex: Person; sam: Person; revision: number }> {
  const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } }), 201);
  const sam = await json<Person>(server.call("POST", "/api/people", { body: { name: "Sam Martin", relationship: "spouse", birthDate: "1987-09-15" } }), 201);
  await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id, sam.id] } }), 201);
  const adults = [
    { personId: alex.id, province: "ON", residentAllYear: true },
    { personId: sam.id, province: "ON", residentAllYear: samResidentAllYear },
  ];
  let year = await json<TaxYear>(server.call("PUT", "/api/years/2025/personal-info", { body: { revision: 1, maritalStatus: "married", adults } }));
  year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: alex.id, ...T4 } }), 201);
  year = await json<TaxYear>(
    server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: sam.id, type: "T4", issuer: "Birch Ltd", boxes: { 14: "30000", 22: "4000" } } }),
    201,
  );
  const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
  const assumed = Object.fromEntries(estimate.result.people.find((person) => person.personId === sam.id)!.estimates.map((item) => [item.question, item.assumed]));
  year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: sam.id, answers: assumed } }));
  return { alex, sam, revision: year.revision };
}

/** Each page's text, with where it starts. */
async function pagesOf(bytes: ArrayBuffer) {
  const doc = await getDocument({ data: new Uint8Array(bytes) }).promise;
  const pages = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    const items = (await (await doc.getPage(page)).getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number }] : []));
    pages.push(items);
  }
  return pages;
}

/** The values every statement binds from now on, to see what the server reads and writes. */
function readsOf(running: TestServer): unknown[][] {
  const bound: unknown[][] = [];
  const prepare = running.db.prepare.bind(running.db);
  running.db.prepare = ((sql: string) => {
    const statement = prepare(sql);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      bound.push(values);
      return bind(...values);
    };
    return statement;
  }) as typeof running.db.prepare;
  return bound;
}

const download = (personId: string, as?: typeof VIEWER, query = "") => server.call("GET", `/api/years/2025/returns/${personId}/forms${query}`, as ? { as } : {});

/** Camille, single in Quebec, with a T4 and an RL-1 for the same pay: the return is finished, with these answers. */
async function camilleInQuebec(answers: Record<string, string | boolean> = {}): Promise<Person> {
  const camille = await json<Person>(server.call("POST", "/api/people", { body: { name: "Camille Roy", relationship: "self", birthDate: "1991-03-14" } }), 201);
  await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, people: [camille.id] } }), 201);
  let year = await json<TaxYear>(
    server.call("PUT", "/api/years/2025/personal-info", { body: { revision: 1, maritalStatus: "single", adults: [{ personId: camille.id, province: "QC", residentAllYear: true }] } }),
  );
  year = await json<TaxYear>(
    server.call("POST", "/api/years/2025/slips", {
      body: { revision: year.revision, personId: camille.id, type: "T4", issuer: "Érable Conseil inc.", boxes: { 14: "62000", 17: "3744", 22: "7400", 26: "62000", 55: "306.28", 56: "62000" } },
    }),
    201,
  );
  year = await json<TaxYear>(
    server.call("POST", "/api/years/2025/slips", {
      body: { revision: year.revision, personId: camille.id, type: "RL1", issuer: "Érable Conseil inc.", boxes: { A: "62000", B_A: "3744", E: "6900", G: "62000", H: "306.28", I: "62000" } },
    }),
    201,
  );
  // The forest producers' question has no default: a no, unless the test says otherwise.
  await finish(camille, year.revision, { qcForestProducer: false, ...answers });
  return camille;
}

describe("printing a return", () => {
  it("refuses a return that isn't finished, saying what is left", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const { alex } = await alexWithT4();
    const refused = await json<{ error: { code: string; message: string } }>(download(alex.id), 409);
    expect(refused.error.message).toMatch(/1 slip is not confirmed yet/);
    expect(source.fetched).toEqual([]);
    const year = await json<TaxYear>(server.call("GET", "/api/years/2025"));
    expect(year.returns[0]!.steps.finish).toBe("todo");
  });

  it("lists a saving on the worksheet while it holds, and not once its answers were changed", async () => {
    server = await startServer({ forms: standIn() });
    const add = (name: string, relationship: string, birthDate: string) => json<Person>(server.call("POST", "/api/people", { body: { name, relationship, birthDate } }), 201);
    const alex = await add("Alex Martin", "self", "1985-04-02");
    const sam = await add("Sam Martin", "spouse", "1987-09-15");
    await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id, sam.id] } }), 201);
    const adults = [alex, sam].map((person) => ({ personId: person.id, province: "ON", residentAllYear: true }));
    let year = await json<TaxYear>(server.call("PUT", "/api/years/2025/personal-info", { body: { revision: 1, maritalStatus: "married", adults } }));
    for (const person of [alex, sam]) {
      const body = { revision: year.revision, personId: person.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } };
      year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips", { body }), 201);
      year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: person.id, answers: { donations: "150" } } }));
    }
    year = await json<TaxYear>(server.call("POST", "/api/years/2025/hints/poolDonations", { body: { revision: year.revision, personId: alex.id, decision: "accept" } }));
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    for (const person of estimate.result.people) {
      const answers = Object.fromEntries(person.estimates.map((item) => [item.question, item.assumed]));
      year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: person.personId, answers } }));
      year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision, personId: person.personId } }));
    }
    const worksheet = async () => (await pagesOf(await (await download(alex.id)).arrayBuffer())).flat().map((item) => item.text);
    const title = rules.hints.get("poolDonations")!.title;
    expect(await worksheet()).toEqual(expect.arrayContaining(["Hints applied", title]));
    // The donations moved back by hand: the saving no longer holds, so the worksheet doesn't claim it.
    for (const person of [alex, sam]) {
      year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: person.id, answers: { claimSpouseDonations: false } } }));
    }
    const after = await worksheet();
    expect(after).not.toContain("Hints applied");
    expect(after).not.toContain(title);
  }, 60_000);

  it("prints a finished return on the T1 and ON428, then its worksheet; the forms are downloaded once", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const { alex, revision } = await alexWithT4();
    const year = await finish(alex, revision);
    expect(year.returns[0]!.steps.finish).toBe("done");

    const response = await download(alex.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toBe(`inline; filename*=UTF-8''${encodeURIComponent("Taxi 2025 Canadian return - Alex Martin.pdf")}`);
    const saved = await server.call("GET", `/api/years/2025/returns/${alex.id}/forms?download=1`);
    expect(saved.headers.get("Content-Disposition")).toMatch(/^attachment; /);
    const pages = await pagesOf(await response.arrayBuffer());
    const t1 = rules.forms.get("T1")!;
    expect(pages.length).toBeGreaterThan(t1.pages + rules.forms.get("ON428")!.pages);

    // Line 10100 (row 1, page 3): $60,000.00, dollars left of the cents line, cents right of it.
    const row1 = t1.fields.find((field) => field.key === "1")!;
    const written = pages[row1.page - 1]!.filter((item) => Math.abs(item.y - row1.y) < 0.5);
    expect(written.map((item) => item.text)).toEqual(["60,000", "00"]);
    expect(written[0]!.x).toBeLessThan(row1.x);
    expect(written[1]!.x).toBeGreaterThan(row1.x);
    // ON428 starts after the T1's pages; its row 1 is the taxable income.
    const on1 = rules.forms.get("ON428")!.fields.find((field) => field.key === "1")!;
    expect(pages[t1.pages + on1.page - 1]!.some((item) => item.text === "60,000" && Math.abs(item.y - on1.y) < 0.5)).toBe(true);

    // Step 1: the name split into first and last, the birth date one digit per box, the marital status ticked, the
    // province; never a SIN or an address (the app has none).
    const place = (key: string) => t1.fields.find((field) => field.key === key)!;
    const at = (key: string) =>
      pages[place(key).page - 1]!.filter((item) => Math.abs(item.y - place(key).y) < 4 && item.x >= place(key).x - 6 && item.x < place(key).x + 130).map((item) => item.text);
    expect(at("firstName")).toEqual(["Alex"]);
    expect(at("lastName")).toEqual(["Martin"]);
    expect(at("province")).toEqual(["Ontario"]);
    expect(at("birthDate")).toEqual([..."19850402"]);
    const single = place("single");
    expect(pages[0]!.some((item) => item.text === "X" && Math.abs(item.x + 3 - single.x) < 1 && Math.abs(item.y - single.y) < 4)).toBe(true);
    expect(pages[0]!.some((item) => item.text === "X" && Math.abs(item.y - place("married").y) < 4)).toBe(false);
    expect(pages[0]!.map((item) => item.text)).toEqual(expect.arrayContaining(["Alex", "Martin", "Ontario"]));

    const worksheet = pages.slice(t1.pages + 4).flat().map((item) => item.text);
    expect(worksheet).toContain("Alex Martin: 2025 Canadian return worksheet");
    expect(worksheet).toContain("How each line is worked out");
    expect(worksheet).toContain("T4 from Maple Corp");
    // Only the lines this return reads: Ontario's, not another province's.
    expect(worksheet.some((text) => text.startsWith("ON428.8 "))).toBe(true);
    expect(worksheet.some((text) => /^(BC428|AB428)\./.test(text))).toBe(false);

    // A viewer can print it too; the forms kept from the first download are used again.
    expect((await download(alex.id, VIEWER)).status).toBe(200);
    expect(source.fetched).toEqual([t1.url, rules.forms.get("ON428")!.url]);
  });

  it("lists on the worksheet an answer only the forms read: property outside Canada, ticked on the T1", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision, { hasForeignProperty: true });
    const response = await download(alex.id);
    expect(response.status).toBe(200);
    const pages = await pagesOf(await response.arrayBuffer());
    const worksheet = pages.slice(rules.forms.get("T1")!.pages + rules.forms.get("ON428")!.pages).flat().map((item) => item.text);
    expect(worksheet.slice(worksheet.indexOf("Answers this return uses"))).toContain("Property outside Canada that cost more than $100,000");
  });

  it("names the spouse in Step 1 from the profile when their return isn't prepared here, with a net income of zero", async () => {
    server = await startServer({ forms: standIn() });
    const alex = await json<Person>(server.call("POST", "/api/people", { body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } }), 201);
    await json<Person>(server.call("POST", "/api/people", { body: { name: "Jordan Lee Park", relationship: "spouse", birthDate: "1986-01-09" } }), 201);
    await json<TaxYear>(server.call("POST", "/api/years", { body: { year: 2025, people: [alex.id] } }), 201);
    let year = await json<TaxYear>(
      server.call("PUT", "/api/years/2025/personal-info", { body: { revision: 1, maritalStatus: "married", adults: [{ personId: alex.id, province: "ON", residentAllYear: true }] } }),
    );
    year = await json<TaxYear>(
      server.call("POST", "/api/years/2025/slips", { body: { revision: year.revision, personId: alex.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } } }),
      201,
    );
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: alex.id, answers: { spouseNetIncome: "0" } } }));
    await finish(alex, year.revision);

    const pages = await pagesOf(await (await download(alex.id)).arrayBuffer());
    const t1 = rules.forms.get("T1")!;
    const field = (key: string) => t1.fields.find((each) => each.key === key)!;
    const near = (key: string) => pages[field(key).page - 1]!.filter((item) => Math.abs(item.y - field(key).y) < 4 && Math.abs(item.x - field(key).x) < 60).map((item) => item.text);
    expect(near("spouseFirstName")).toEqual(["Jordan Lee"]);
    // The CRA asks for the spouse's net income even when it is zero.
    expect(near("spouseNetIncome")).toEqual(["0", "00"]);
    expect(pages[0]!.some((item) => item.text === "X" && Math.abs(item.y - field("married").y) < 4)).toBe(true);
  });

  it("prints a Quebec resident's federal forms, then the list to copy onto Revenu Québec's forms, then the worksheet, loading none of Revenu Québec's", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const camille = await camilleInQuebec();
    const read = readsOf(server);

    const response = await download(camille.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    const bytes = await response.arrayBuffer();
    const ink = await inkOf(bytes);
    const pages = await pagesOf(bytes);
    // Only the federal forms are downloaded and drawn on: nothing is asked of revenuquebec.ca, read from or written to
    // form_files for it.
    expect(source.fetched).toEqual([rules.forms.get("T1QC")!.url]);
    expect(read.some((values) => values.some((value) => String(value).includes("revenuquebec.ca")))).toBe(false);
    const kept = await server.db.prepare("SELECT url FROM form_files").all<{ url: string }>();
    expect(kept.results.map((row) => row.url)).toEqual([rules.forms.get("T1QC")!.url]);

    // The pages: the T1 for residents of Quebec, then the list, then the worksheet.
    const offset = rules.forms.get("T1QC")!.pages;
    const listAt = pages.findIndex((page) => page.some((item) => item.text === "Camille Roy: your 2025 Revenu Québec forms, to fill in by hand"));
    const worksheetAt = pages.findIndex((page) => page.some((item) => item.text.includes("return worksheet")));
    expect(listAt).toBe(offset);
    expect(worksheetAt).toBeGreaterThan(listAt);
    const list = pages.slice(listAt, worksheetAt).flat().map((item) => item.text).join(" ").replace(/\s+/g, " ");
    // Each Revenu Québec form that applies, in Revenu Québec's order, with its blank form's address and its entries.
    const titles = ["TP1", "QCK", "QCU"].map((id) => list.indexOf(rules.forms.get(id)!.title));
    expect(titles.every((at) => at >= 0)).toBe(true);
    expect([...titles].sort((a, b) => a - b)).toEqual(titles);
    expect(list).toContain(`Blank form to print: ${rules.forms.get("TP1")!.url}`);
    // Each row's answer is drawn at the right before its text, so the text reads it first.
    expect(list).toContain("62,000.00 Page 2, line 101");
    expect(list).toMatch(/([\d,]+\.\d\d) Page 2, line 199 \1 Page 3, line 199/);
    expect(list).toMatch(/[\d,]+\.\d\d Page 5, line 47[89]/);
    expect(list).toContain("Roy Page 1, line 1, last name");
    expect(list).toContain("1991 03 14 Page 1, line 4, date of birth (year, month, day)");
    expect(list).toContain("Tick the box Page 1, line 12, did you have a spouse on December 31, 2025? Box 1, No");
    expect(list).toMatch(/authorized: its list for people filing their own return is "Logiciels autorisés pour la production de la déclaration de revenus des particuliers – Grand public"/);

    const worksheet = pages.slice(worksheetAt).flat().map((item) => item.text);
    expect(worksheet).toContain("Camille Roy: 2025 Canadian return worksheet");
    expect(worksheet.some((text) => text.startsWith("Quebec refund (TP-1 line 478)") || text.startsWith("Quebec balance due (TP-1 line 479)"))).toBe(true);
    const sheet = worksheet.join(" ").replace(/\s+/g, " ");
    expect(sheet).toMatch(/Mail the two returns in two parts, each signed/);
    expect(sheet).toContain("Your Quebec return goes on Revenu Québec's own TP-1 and schedules, which Taxi doesn't fill in");
    expect(sheet).not.toMatch(/filled in with what Taxi knows: first the federal return|on Revenu Québec's TP-1 and its schedules:/);

    // What Taxi writes on the CRA's forms is in black ink, the forms' own pages being blank here.
    const drawn = ink.slice(0, offset);
    expect(drawn.reduce((sum, page) => sum + page.texts, 0)).toBeGreaterThan(10);
    expect([...new Set(drawn.flatMap((page) => page.colours))]).toEqual(["#000000"]);
  });

  it("never loads a Revenu Québec form kept in form_files from before, and lists it as before", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const camille = await camilleInQuebec();
    // A warm cache: the TP-1 and its schedules as kept when Taxi drew on them.
    const blank = await (await PDFDocument.create()).save();
    for (const id of ["TP1", "QCK", "QCU"]) {
      for (const url of [rules.forms.get(id)!.url, rules.forms.get(id)!.french!.url]) {
        await server.db.prepare("INSERT INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES ('*', ?, 'kept', ?, 1)").bind(url, blank).run();
      }
    }
    const read = readsOf(server);
    for (const query of ["", "?language=fr"]) {
      const text = (await pagesOf(await (await download(camille.id, undefined, query)).arrayBuffer())).flat().map((item) => item.text).join(" ");
      expect(text).toMatch(query ? /62 000,00 Page 2, ligne 101/ : /62,000\.00 Page 2, line 101/);
    }
    expect(source.fetched).toEqual([rules.forms.get("T1QC")!.url]);
    expect(read.some((values) => values.some((value) => String(value).includes("revenuquebec.ca")))).toBe(false);
    const kept = await server.db.prepare("SELECT url, fetched_at FROM form_files WHERE url LIKE '%revenuquebec.ca%'").all<{ url: string; fetched_at: number }>();
    expect(kept.results.map((row) => row.fetched_at)).toEqual(Array(6).fill(1));
  });

  it("lists Revenu Québec's forms in French when asked, the CRA's forms and the worksheet in English, and refuses another language", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const camille = await camilleInQuebec();

    const pages = await pagesOf(await (await download(camille.id, undefined, "?language=fr")).arrayBuffer());
    expect(source.fetched).toEqual([rules.forms.get("T1QC")!.url]);
    const listAt = pages.findIndex((page) => page.some((item) => item.text === "Camille Roy : vos formulaires 2025 de Revenu Québec, à remplir à la main"));
    const worksheetAt = pages.findIndex((page) => page.some((item) => item.text.includes("return worksheet")));
    expect(listAt).toBe(rules.forms.get("T1QC")!.pages);
    const list = pages.slice(listAt, worksheetAt).flat().map((item) => item.text).join(" ").replace(/\s+/g, " ");
    expect(list).toContain("TP-1 Déclaration de revenus (Revenu Québec)");
    expect(list).toContain(`Formulaire vierge à imprimer : ${rules.forms.get("TP1")!.french!.url}`);
    // Line 101 on the French TP-1, written the French way.
    expect(list).toContain("62 000,00 Page 2, ligne 101");
    expect(list).toContain("Cochez la case Page 1, ligne 12, votre situation le 31 décembre 2025 : case 1, sans conjoint(e)");
    expect(pages.slice(worksheetAt).flat().map((item) => item.text)).toContain("Camille Roy: 2025 Canadian return worksheet");

    const refused = await json<{ error: { code: string } }>(download(camille.id, undefined, "?language=de"), 400);
    expect(refused.error.code).toBe("validation_failed");
  });

  it("refuses to draw on a Revenu Québec form", async () => {
    const tp1 = rules.forms.get("TP1")!;
    server = await startServer({ forms: standIn() });
    const filled = { form: tp1, language: "en" as const, amounts: [], marks: [], left: [], slipsLeft: [] };
    const blank = await (await PDFDocument.create()).save();
    await expect(buildReturnPdf([{ filled, template: blank }], () => ({ title: "t", intro: [], sections: [] }))).rejects.toThrow("TP1 is Revenu Québec's: it is listed for the person to copy by hand, never drawn on");
  });

  it("refuses a form that isn't the one the layout was measured on", async () => {
    server = await startServer({ forms: { ...standIn(), checkHash: true } });
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision);
    const refused = await json<{ error: { code: string; message: string } }>(download(alex.id), 503);
    expect(refused.error).toMatchObject({ code: "unavailable", message: expect.stringMatching(/The CRA has changed T1 Income Tax and Benefit Return/) });
  });

  it.each([
    [null, /Say whether Alex Martin lived in Canada all year\./],
  ])("refuses a return whose 'lived in Canada all year' is %s, though every slip is confirmed", async (residentAllYear, reason) => {
    const source = standIn();
    server = await startServer({ forms: source });
    const { alex, revision } = await alexWithT4({ residentAllYear });
    const year = await finish(alex, revision);
    expect(year.returns[0]!.steps.finish).toBe("todo");
    const refused = await json<{ error: { code: string; message: string } }>(download(alex.id), 409);
    expect(refused.error.message).toMatch(reason);
    expect(source.fetched).toEqual([]);
  });

  it("refuses a return with a kind of income added without its slip", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const { alex, revision } = await alexWithT4({ slip: { type: "T5", issuer: "Maple Bank", boxes: { 13: "1200" } } });
    const year = await finish(alex, revision, { hasEmploymentIncome: true });
    expect(year.returns[0]!.steps).toMatchObject({ income: "todo", confirm: "done", finish: "todo" });
    const refused = await json<{ error: { code: string; message: string } }>(download(alex.id), 409);
    expect(refused.error.message).toMatch(/Waiting for a slip: the T4 \(Employment income\)\./);
    expect(source.fetched).toEqual([]);
  });

  it("waits for the spouse's slips to be confirmed, as a couple's returns read each other", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, sam, revision } = await couple();
    let year = await finish(alex, revision);
    expect(year.returns.find((each) => each.personId === alex.id)!.steps.finish).toBe("todo");
    const refused = await json<{ error: { code: string; message: string } }>(download(alex.id), 409);
    expect(refused.error.message).toMatch(/Sam Martin's return: 1 slip is not confirmed yet\./);

    year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision: year.revision, personId: sam.id } }));
    expect(year.returns.map((each) => each.steps.finish)).toEqual(["done", "done"]);
    expect((await download(alex.id)).status).toBe(200);
  });

  it("waits for the spouse's facts on Personal info, as this return reads their income", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, sam, revision } = await couple(null);
    let year = await json<TaxYear>(server.call("POST", "/api/years/2025/slips/confirm", { body: { revision, personId: sam.id } }));
    year = await finish(alex, year.revision);
    expect(year.returns.find((each) => each.personId === alex.id)!.steps.finish).toBe("todo");
    const refused = await json<{ error: { code: string; message: string } }>(download(alex.id), 409);
    expect(refused.error.message).toMatch(/Sam Martin's return: Say whether Sam Martin lived in Canada all year\./);

    const adults = [{ personId: sam.id, province: "ON", residentAllYear: true }];
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/personal-info", { body: { revision: year.revision, maritalStatus: "married", adults } }));
    const debug = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    // Now a full-year resident, Sam's return asks what it didn't before (the Canada training credit limit).
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    const assumed = Object.fromEntries(estimate.result.people.find((person) => person.personId === sam.id)!.estimates.map((item) => [item.question, item.assumed]));
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: sam.id, answers: assumed } }));
    expect(year.returns.map((each) => each.steps.finish)).toEqual(["done", "done"]);
    expect((await download(alex.id)).status).toBe(200);
  });

  it("names on the worksheet the forms the return needs that Taxi doesn't print: Schedule D for a resident of Quebec", async () => {
    const source = standIn();
    server = await startServer({ forms: source });
    const camille = await camilleInQuebec();
    const text = (await pagesOf(await (await download(camille.id)).arrayBuffer())).flat().map((item) => item.text).join(" ");
    expect(text).toMatch(/Forms to fill in yourself Schedule D, Solidarity Tax Credit \(Revenu Québec\)/);
  });

  it("names Alberta's own Schedule 6 (5009-S6) when an Alberta return gets the Canada workers benefit", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, revision } = await alexWithT4({ province: "AB", slip: { type: "T4", issuer: "Maple Corp", boxes: { 14: "15000", 22: "300" } } });
    await finish(alex, revision);
    const text = (await pagesOf(await (await download(alex.id)).arrayBuffer())).flat().map((item) => item.text).join(" ");
    expect(text).toMatch(/T1\.45300\s+Canada workers benefit/);
    expect(text).toMatch(/Forms to fill in yourself Schedule 6 \(5009-S6\)/);
    expect(text).not.toMatch(/Schedule 6 \((5005|5014)-S6\)/);
  });

  it("answers 404 for someone who has no return in the year", async () => {
    server = await startServer({ forms: standIn() });
    await alexWithT4();
    expect((await download("00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });
});

describe("downloading the forms from canada.ca and revenuquebec.ca", () => {
  /** Alex's finished return, printed with the forms downloaded through `send`. */
  async function printWith(send: typeof fetch, timeoutMs?: number) {
    server = await startServer({ forms: officialForms(send, timeoutMs) });
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision);
    return download(alex.id);
  }

  it("asks for each form with a User-Agent naming the app and a contact URL, and a time limit", async () => {
    const asked: { url: string; init?: RequestInit }[] = [];
    await printWith(async (url, init) => {
      asked.push({ url: String(url), init });
      return new Response(new Uint8Array([37, 80, 68, 70]), { headers: { "Content-Type": "application/pdf" } });
    });
    expect(asked[0]!.url).toBe(rules.forms.get("T1")!.url);
    const headers = new Headers(asked[0]!.init?.headers);
    // canada.ca drops a bot's request whose User-Agent has no contact URL.
    expect(headers.get("User-Agent")).toMatch(/Taxi\/\d.*\+https:\/\/\S+/);
    expect(headers.get("Accept")).toBe("application/pdf");
    expect(asked[0]!.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("answers 503 when canada.ca can't be reached", async () => {
    const refused = await json<{ error: { code: string; message: string } }>(printWith(() => Promise.reject(new TypeError("fetch failed"))), 503);
    expect(refused.error).toMatchObject({ code: "unavailable", message: expect.stringMatching(/couldn't be downloaded: canada\.ca couldn't be reached/) });
  });

  it("answers 503 when canada.ca doesn't answer in time", async () => {
    const refused = await json<{ error: { code: string; message: string } }>(printWith(() => new Promise<Response>(() => {}), 50), 503);
    expect(refused.error).toMatchObject({ code: "unavailable", message: expect.stringMatching(/canada\.ca didn't answer in time/) });
  });

  it("answers 503 when the form's download doesn't finish in time", async () => {
    const endless = () => new Response(new ReadableStream({ start() {} }), { headers: { "Content-Type": "application/pdf" } });
    const refused = await json<{ error: { code: string; message: string } }>(printWith(async () => endless(), 50), 503);
    expect(refused.error).toMatchObject({ code: "unavailable", message: expect.stringMatching(/canada\.ca didn't answer in time/) });
  });
});

describe("the copies of the forms kept in form_files", () => {
  const NOW = 1_767_225_600_000;
  const t1 = rules.forms.get("T1")!;
  const on428 = rules.forms.get("ON428")!;
  /** A blank PDF of `pages` pages. */
  const blankPdf = async (pages: number) => {
    const pdf = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) pdf.addPage([612, 792]);
    return pdf.save();
  };
  /** Keeps a copy of the form published at `url`, as a print on 1 January 1970 kept it, with the SHA-256 it was kept with. */
  const keep = (url: string, sha256: string, bytes: Uint8Array) =>
    server.db.prepare("INSERT INTO form_files (org_id, url, sha256, bytes, fetched_at) VALUES ('*', ?, ?, ?, 1)").bind(url, sha256, bytes).run();
  /** The copy kept of the form published at `url`: the SHA-256 it was kept with, its bytes' own, and when it was fetched. */
  async function keptCopy(url: string) {
    const row = await server.db.prepare("SELECT sha256, bytes, fetched_at FROM form_files WHERE org_id = '*' AND url = ?").bind(url).first<{ sha256: string; bytes: ArrayBuffer | Uint8Array; fetched_at: number }>();
    return row && { sha256: row.sha256, bytes: await sha256Of(new Uint8Array(row.bytes)), fetchedAt: row.fetched_at };
  }
  /** Alex's finished return, printed. */
  async function printAlex() {
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision);
    return { alex, response: await download(alex.id) };
  }

  it("prints on a copy kept with the layout's SHA-256, downloading nothing", async () => {
    const source = { ...standIn(), checkHash: true };
    server = await startServer({ now: () => NOW, forms: source });
    for (const form of [t1, on428]) await keep(form.url, form.sha256, await blankPdf(form.pages));
    expect((await printAlex()).response.status).toBe(200);
    expect(source.fetched).toEqual([]);
    expect(await keptCopy(t1.url)).toMatchObject({ sha256: t1.sha256, fetchedAt: 1 });
  });

  it("replaces a copy kept with an earlier SHA-256 by a download that is the layout's PDF, and prints on it", async () => {
    // The layout's SHA-256 is the CRA's PDF's, which isn't in the repository: here it is a blank stand-in's.
    const published = await blankPdf(t1.pages);
    const measured = t1.sha256;
    t1.sha256 = await sha256Of(published);
    try {
      const fetched: string[] = [];
      const source: FormSource = {
        checkHash: true,
        async fetch(url) {
          fetched.push(url);
          return published;
        },
      };
      server = await startServer({ now: () => NOW, forms: source });
      const earlier = await blankPdf(1);
      await keep(t1.url, await sha256Of(earlier), earlier);
      await keep(on428.url, on428.sha256, await blankPdf(on428.pages));
      const { alex, response } = await printAlex();
      expect(response.status).toBe(200);
      expect(fetched).toEqual([t1.url]);
      expect(await keptCopy(t1.url)).toEqual({ sha256: t1.sha256, bytes: t1.sha256, fetchedAt: NOW });
      // Printed again, on the copy kept now.
      expect((await download(alex.id)).status).toBe(200);
      expect(fetched).toEqual([t1.url]);
    } finally {
      t1.sha256 = measured;
    }
  });

  it("answers 503 to a download that isn't the layout's PDF, and keeps the copy it had", async () => {
    const source = { ...standIn(), checkHash: true };
    server = await startServer({ now: () => NOW, forms: source });
    const earlier = await blankPdf(1);
    const kept = await sha256Of(earlier);
    await keep(t1.url, kept, earlier);
    const refused = await json<{ error: { code: string; message: string } }>((await printAlex()).response, 503);
    expect(refused.error).toMatchObject({ code: "unavailable", message: expect.stringMatching(/^The CRA has changed T1 Income Tax and Benefit Return on canada\.ca since this app measured it/) });
    expect(source.fetched).toEqual([t1.url]);
    expect(await keptCopy(t1.url)).toEqual({ sha256: kept, bytes: kept, fetchedAt: 1 });
  });

  it("answers 503 when the download fails, and keeps the copy it had", async () => {
    server = await startServer({ now: () => NOW, forms: officialForms(async () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/html" } })) });
    const earlier = await blankPdf(1);
    const kept = await sha256Of(earlier);
    await keep(t1.url, kept, earlier);
    const refused = await json<{ error: { code: string; message: string } }>((await printAlex()).response, 503);
    expect(refused.error).toEqual({ code: "unavailable", message: "The CRA's form couldn't be downloaded from canada.ca (HTTP 404). Try again later." });
    expect(await keptCopy(t1.url)).toEqual({ sha256: kept, bytes: kept, fetchedAt: 1 });
  });
});

// The forms a test server prints on when its test gives none (test/support/server.ts): never a publisher's site, so no
// test depends on one, or on its PDF staying the one measured (incident SUG-13400).
describe("the forms of a test server started without a source", () => {
  const t1 = rules.forms.get("T1")!;
  const on428 = rules.forms.get("ON428")!;

  it("are blank pages, as many as the layout of the form at the url, of any compiled year, the same bytes whenever made, never downloaded or checked against its SHA-256", async () => {
    server = await startServer();
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision);
    expect((await download(alex.id)).status).toBe(200);
    const kept = (await server.db.prepare("SELECT url, sha256, bytes FROM form_files ORDER BY url").all<{ url: string; sha256: string; bytes: ArrayBuffer | Uint8Array }>()).results;
    expect(kept.map((row) => row.url)).toEqual([on428.url, t1.url].sort());
    for (const row of kept) {
      const form = versionAt(row.url);
      const pages = await textsOf(row.bytes);
      expect([pages.length, pages.flat()]).toEqual([form.pages, []]);
      expect(row.sha256).not.toBe(form.sha256);
    }

    // Any compiled year's form, a French version at its own url, and nothing for a url no layout has.
    const tp1 = rules.forms.get("TP1")!;
    const it2 = rulesFor("us", 2025)!.forms.get("IT2")!;
    const az140 = rulesFor("us", 2026)!.forms.get("AZ140")!;
    for (const { url, pages } of [t1, tp1.french!, it2, az140]) {
      expect([url, (await PDFDocument.load(await STAND_IN_FORMS.fetch(url))).getPageCount()]).toEqual([url, pages]);
    }
    await expect(STAND_IN_FORMS.fetch("https://forms.example.test/t1.pdf")).rejects.toThrow("No compiled rule set has a form published at https://forms.example.test/t1.pdf");

    // Made at another time, the same bytes: no date of its making is written into the PDF.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.UTC(2026, 0, 1));
      const first = await STAND_IN_FORMS.fetch(t1.url);
      vi.setSystemTime(Date.UTC(2027, 5, 30, 12, 34, 56));
      expect(await sha256Of(await STAND_IN_FORMS.fetch(t1.url))).toBe(await sha256Of(first));
    } finally {
      vi.useRealTimers();
    }
  });
});

/** The SHA-256 of `bytes`, as the server keeps it. */
async function sha256Of(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The worksheet's text, its rows' wrapped lines joined: the pages after the forms. */
async function worksheetOf(bytes: ArrayBuffer): Promise<string> {
  const pages = await pagesOf(bytes);
  const start = pages.findIndex((page) => page.some((item) => item.text.includes("return worksheet")));
  return pages
    .slice(start)
    .flatMap((page) => page.map((item) => item.text))
    .join(" ")
    .replace(/\s+/g, " ");
}
const LETTER = "A cover letter, and a certified copy of a proof of identity";
const TP1_NOTE =
  "For your TP-1, Revenu Québec's guide says: if you don't have a SIN, apply for one from Service Canada; if you applied but haven't received it by the time you file, enclose a note with your return";
const BY_HAND = "your social insurance number (or the tax number the CRA gave you instead, or nothing if you have neither)";
const SPOUSE_BY_HAND = "your spouse's or partner's social insurance number (or the tax number the CRA gave them instead, or nothing if they have neither)";
const TP1_BY_HAND = "your social insurance number, if you have one, and your spouse's or partner's, if they have one";
/** What Finish names for a return, as the page works it out from the estimate. */
async function finishOf(personId: string): Promise<{ toAdd: string[]; notes: string[] }> {
  const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
  const evaluation = new Evaluation(rules, estimate.input);
  return { toAdd: formsToAdd(rules, evaluation, personId).map((each) => each.form), notes: notesOf(rules, evaluation, personId, "finish") };
}

describe("what the 2025 Canadian return names for a person without a SIN", () => {
  it("names the letter and a certified proof of identity on Finish and the worksheet, with Form T1261 only in its pointer sentence", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision, { sinStatus: "none" });
    expect(await finishOf(alex.id)).toEqual({ toAdd: [LETTER], notes: [] });
    const sheet = await worksheetOf(await (await download(alex.id)).arrayBuffer());
    expect(sheet).toContain(`Forms to fill in yourself ${LETTER} because you have no SIN: leave the SIN box blank on your return, and include a cover letter`);
    expect(sheet.match(/T1261/g)).toEqual(["T1261"]);
    expect(sheet).toContain("The CRA's application for an individual tax number for non-residents is Form T1261: it is mailed separately from this return, and its instructions say who may apply");
    // The answer itself is never listed: the other new answer is.
    expect(sheet).not.toMatch(/Your social insurance number \(SIN\)|You have a SIN|You have none of these yet|temporary tax number \(TTN\)/);
    expect(sheet).toContain("The person this return is for has died No");
    // What is still to do by hand names the number in words right for every answer.
    expect(sheet).toContain(`in Step 1 of the T1, ${BY_HAND}, your mailing address, email address and language, ${SPOUSE_BY_HAND}, and`);
  });

  it("in Quebec, says the letter is for the federal return and prints line 11 of Revenu Québec's guide", async () => {
    server = await startServer({ forms: standIn() });
    const camille = await camilleInQuebec({ sinStatus: "none" });
    expect(await finishOf(camille.id)).toEqual({ toAdd: [LETTER, "Schedule D, Solidarity Tax Credit (Revenu Québec)"].sort(byRules), notes: [TP1_NOTE] });
    const sheet = await worksheetOf(await (await download(camille.id)).arrayBuffer());
    expect(sheet).toContain(`${LETTER} because you have no SIN: leave the SIN box blank on your federal return`);
    expect(sheet).toContain(`Notes on filing ${TP1_NOTE}`);
    // The CRA's number is the T1's only: on the TP-1, the SIN if there is one.
    expect(sheet).toContain(
      `on both returns, your mailing address; on the T1, ${BY_HAND}, ${SPOUSE_BY_HAND}, your email address, language and the other Step 1 questions; on the TP-1, ${TP1_BY_HAND}, your sex,`,
    );
    expect(sheet.match(/tax number the CRA gave/g)).toHaveLength(2);
    expect(sheet).not.toMatch(/Your social insurance number \(SIN\)|You have none of these yet/);
  });

  it("in Quebec, says a TTN or ITN goes on the federal return, on Finish only", async () => {
    server = await startServer({ forms: standIn() });
    const camille = await camilleInQuebec({ sinStatus: "ttnItn" });
    expect((await finishOf(camille.id)).notes).toEqual(["Write your TTN or ITN where your federal return asks for your SIN"]);
    const sheet = await worksheetOf(await (await download(camille.id)).arrayBuffer());
    expect(sheet).not.toMatch(/TTN or ITN|Notes on filing|cover letter|You have a temporary tax number/);
  });

  it("shows the TTN or ITN note on Finish only, and with a SIN neither the letter nor a note", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, revision } = await alexWithT4();
    let year = await finish(alex, revision, { sinStatus: "ttnItn" });
    expect(await finishOf(alex.id)).toEqual({ toAdd: [], notes: ["Write your TTN or ITN where the return asks for your SIN"] });
    let sheet = await worksheetOf(await (await download(alex.id)).arrayBuffer());
    expect(sheet).not.toMatch(/TTN or ITN|Notes on filing|cover letter|You have a temporary tax number/);
    year = await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: alex.id, answers: { sinStatus: "sin" } } }));
    expect(await finishOf(alex.id)).toEqual({ toAdd: [], notes: [] });
    sheet = await worksheetOf(await (await download(alex.id)).arrayBuffer());
    expect(sheet).not.toMatch(/TTN or ITN|Notes on filing|cover letter|Forms to fill in yourself|You have a SIN/);
  });
});

describe("crypto-assets on the 2025 Canadian return", () => {
  it("names Revenu Québec's Cryptoasset Return for a resident of Quebec who only held them, and prints the return", async () => {
    server = await startServer({ forms: standIn() });
    const camille = await camilleInQuebec({ cryptoHeld: true });
    expect((await finishOf(camille.id)).toAdd).toContain("Form TP-21.4.39-V, Cryptoasset Return (Revenu Québec)");
    const printed = await download(camille.id);
    expect(printed.status).toBe(200);
    expect(await worksheetOf(await printed.arrayBuffer())).toContain(
      "Form TP-21.4.39-V, Cryptoasset Return (Revenu Québec) because you owned, received, used or disposed of crypto-assets in 2025: Revenu Québec requires it with your TP-1",
    );
  });

  it("refuses to print a disposition, names the form, and no longer asks about holding them", async () => {
    server = await startServer({ forms: standIn() });
    const camille = await camilleInQuebec({ cryptoDisposed: true });
    const refused = await json<{ error: { message: string } }>(download(camille.id), 409);
    expect(refused.error.message).toContain("Selling, trading, spending or giving away crypto-assets may result in a disposition");
    expect((await finishOf(camille.id)).toAdd).toContain("Form TP-21.4.39-V, Cryptoasset Return (Revenu Québec)");
    const estimate = await json<Estimate>(server.call("GET", "/api/years/2025/estimate"));
    expect(estimate.result.people[0]!.questions).not.toContain("cryptoHeld");
  });

  it("prints the same pages with an answer to a question that no longer applies", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, revision } = await alexWithT4();
    const year = await finish(alex, revision);
    const before = await worksheetOf(await (await download(alex.id)).arrayBuffer());
    // As if left from a year in Quebec: holding crypto-assets isn't asked in Ontario.
    await json<TaxYear>(server.call("PUT", "/api/years/2025/answers", { body: { revision: year.revision, personId: alex.id, answers: { cryptoHeld: true } } }));
    const after = await worksheetOf(await (await download(alex.id)).arrayBuffer());
    expect(after).toBe(before);
    expect(after).not.toMatch(/TP-21\.4\.39-V|owned, received or used/);
  });
});

describe("the worksheet's answers", () => {
  it("lists an answer the T1 prints though no line reads it", async () => {
    server = await startServer({ forms: standIn() });
    const { alex, revision } = await alexWithT4();
    await finish(alex, revision, { hasForeignProperty: true });
    expect(await worksheetOf(await (await download(alex.id)).arrayBuffer())).toContain("Yes Property outside Canada that cost more than $100,000");
  });
});

/** Forms to add in the rules' order. */
function byRules(a: string, b: string): number {
  const order = rules.formsToAdd.map((each) => each.form);
  return order.indexOf(a) - order.indexOf(b);
}
