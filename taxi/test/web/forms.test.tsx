import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { officialForms, type FormSource } from "../../src/app/server/lib/forms.ts";
import { AUTHORIZED_SOFTWARE } from "../../src/app/shared/engine/by-hand.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { OWNER, VIEWER, type TestServer } from "../support/server.ts";
import { catchDownloads, holdRequests, renderApp } from "./support.tsx";

/**
 * Alex, single in Ontario (or Quebec), with a T4; `finished` answers what the return assumes (or as `answers` say)
 * and confirms the slip.
 */
async function seed(
  server: TestServer,
  finished: boolean,
  {
    province = "ON",
    residentAllYear = true,
    answers: given = {},
  }: { province?: "ON" | "QC"; residentAllYear?: boolean | null; answers?: Record<string, string | boolean> } = {},
): Promise<void> {
  const call = async <T,>(method: string, path: string, body: unknown) => (await (await server.call(method, path, { as: OWNER, body })).json()) as T;
  const alex = await call<Person>("POST", "/api/people", { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" });
  await call("POST", "/api/years", { year: 2025, people: [alex.id] });
  let year = await call<TaxYear>("PUT", "/api/years/2025/personal-info", { revision: 1, maritalStatus: "single", adults: [{ personId: alex.id, province, residentAllYear }] });
  year = await call<TaxYear>("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "T4", issuer: "Maple Corp", boxes: { 14: "60000", 22: "9000" } });
  if (province === "QC") {
    year = await call<TaxYear>("POST", "/api/years/2025/slips", { revision: year.revision, personId: alex.id, type: "RL1", issuer: "Maple Corp", boxes: { A: "60000", E: "6900" } });
  }
  if (!finished) return;
  const estimate = (await (await server.call("GET", "/api/years/2025/estimate", { as: OWNER })).json()) as Estimate;
  // A Quebec return's forest producers' question has no default: a no, unless the test says otherwise.
  const noDefault = province === "QC" ? { qcForestProducer: false } : {};
  const answers = { ...Object.fromEntries(estimate.result.people[0]!.estimates.map((item) => [item.question, item.assumed])), ...noDefault, ...given };
  year = await call<TaxYear>("PUT", "/api/years/2025/answers", { revision: year.revision, personId: alex.id, answers });
  await call("POST", "/api/years/2025/slips/confirm", { revision: year.revision, personId: alex.id });
}

/** Blank pages for each form, as the server's stand-in for canada.ca and revenuquebec.ca; the urls asked for. */
function standIn(): FormSource & { fetched: string[] } {
  const rules = rulesFor("ca", 2025)!;
  const fetched: string[] = [];
  return {
    fetched,
    checkHash: false,
    async fetch(url) {
      fetched.push(url);
      const form = [...rules.forms.values()].find((each) => each.url === url || each.french?.url === url)!;
      const pdf = await PDFDocument.create();
      for (let page = 0; page < form.pages; page += 1) pdf.addPage([612, 792]);
      return pdf.save();
    },
  };
}

describe("the forms on Finish", () => {
  it("are downloaded once the return is finished, saying so while they are prepared", async () => {
    const saved = catchDownloads();
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true), server: { forms: standIn() } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(screen.queryByRole("region", { name: "Before you file" })).toBeNull();
    const held = holdRequests((method, path) => method === "GET" && /^\/api\/years\/2025\/returns\/[^/]+\/forms$/.test(path));
    fireEvent.click(within(forms).getByRole("button", { name: "Download the forms (PDF)" }));
    expect(await within(forms).findByText(/Preparing your forms…/)).toBeTruthy();
    expect((within(forms).getByRole("button", { name: /Download the forms|Preparing/ }) as HTMLButtonElement).disabled).toBe(true);
    held.release();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe("Taxi 2025 Canadian return - Alex Martin.pdf");
    expect(saved[0]!.blob.type).toBe("application/pdf");
    expect(new TextDecoder().decode((await saved[0]!.blob.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
    // The download is handed over before the page says it is done, which it renders a moment later.
    await waitFor(() => expect(within(forms).queryByText(/Preparing your forms…/)).toBeNull());
  });

  it("are downloaded by a viewer too", async () => {
    const saved = catchDownloads();
    await renderApp("/returns/2025/finish", { as: VIEWER, seed: (s) => seed(s, true), server: { forms: standIn() } });
    fireEvent.click(within(await screen.findByRole("region", { name: "Your forms" })).getByRole("button", { name: "Download the forms (PDF)" }));
    await waitFor(() => expect(saved.map((file) => file.name)).toEqual(["Taxi 2025 Canadian return - Alex Martin.pdf"]));
  });

  it("say why the forms couldn't be printed", async () => {
    catchDownloads();
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true), server: { forms: officialForms(() => new Promise<Response>(() => {}), 20) } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    fireEvent.click(within(forms).getByRole("button", { name: "Download the forms (PDF)" }));
    const banner = (await within(forms).findByText("The forms weren't printed")).closest<HTMLElement>("[role=alert]")!;
    expect(within(banner).getByText("The CRA's form couldn't be downloaded: canada.ca didn't answer in time. Try again later.")).toBeTruthy();
    expect((within(forms).getByRole("button", { name: "Download the forms (PDF)" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("give a resident of Quebec the list for Revenu Québec's forms, in English or French, pointing to Revenu Québec's form or authorized software", async () => {
    const source = standIn();
    const saved = catchDownloads();
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { province: "QC" }), server: { forms: source } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const text = forms.textContent!.replace(/\s+/g, " ");
    expect(text).toContain("Taxi doesn't fill in Revenu Québec's forms: print the TP-1 and the schedules the list names from revenuquebec.ca and copy the list onto them by hand, or file your Quebec return with software Revenu Québec has authorized.");
    expect(text).not.toMatch(/Both of your returns, filled in|TP-1 with its schedules, and a worksheet|tax software certified for both/);
    const link = within(forms).getByRole("link", { name: "Software Revenu Québec has authorized for people filing their own return" }) as HTMLAnchorElement;
    expect(link.href).toBe(AUTHORIZED_SOFTWARE);
    const choice = within(forms).getByRole("radiogroup", { name: "The list for Revenu Québec's forms in" });
    fireEvent.click(within(choice).getByRole("radio", { name: "Français" }));
    fireEvent.click(within(forms).getByRole("button", { name: "Download the forms and the list (PDF)" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    // Only the CRA's forms are downloaded: Revenu Québec's are listed, never drawn on.
    expect(source.fetched).toEqual([rulesFor("ca", 2025)!.forms.get("T1QC")!.url]);
  });

  it("offer no language choice outside Quebec", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true) });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("radiogroup")).toBeNull();
    expect(within(forms).queryByRole("list", { name: "Forms to fill in yourself" })).toBeNull();
  });

  it("name the forms a return needs that aren't printed: Schedule D for a resident of Quebec", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { province: "QC" }) });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const toAdd = within(forms).getByRole("list", { name: "Forms to fill in yourself" });
    expect(within(toAdd).getByText(/^Schedule D, Solidarity Tax Credit \(Revenu Québec\)/)).toBeTruthy();
  });

  it("wait for what is left before filing", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, false) });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: "Download the forms (PDF)" })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Before you file" })).getByText("1 slip is not confirmed yet.")).toBeTruthy();
  });

  it("put three or more of your own unanswered questions of a step into one item", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, false) });
    const before = await screen.findByRole("region", { name: "Before you file" });
    const items = within(before).getAllByRole("listitem").map((item) => item.textContent ?? "");
    // Your own blockers read "Not answered yet: …"; grouping once matched only the spouse's lower-case wording.
    expect(items.some((text) => /^\d+ questions on (Income|Deductions|Credits) not answered yet: .+ and \d+ more\./.test(text))).toBe(true);
    expect(items.filter((text) => text.startsWith("Not answered yet:")).length).toBeLessThan(3);
  });

  it("wait for the facts about the person, with the way to Personal info", async () => {
    const { router } = await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { residentAllYear: null }) });
    const before = await screen.findByRole("region", { name: "Before you file" });
    const item = within(before).getByText("Say whether Alex Martin lived in Canada all year.").closest("li")!;
    expect(within(item).getByRole("link", { name: "Go to the step" }).getAttribute("href")).toBe(router.state.location.pathname.replace(/finish$/, "personal"));
    expect(within(screen.getByRole("region", { name: "Your forms" })).queryByRole("button", { name: "Download the forms (PDF)" })).toBeNull();
  });
});

describe("what the 2025 Canadian return can't do, on Finish", () => {
  /** Finish's message for each answer this app doesn't prepare, and that nothing can be downloaded. */
  async function refused(answers: Record<string, string | boolean>, province: "ON" | "QC" = "ON"): Promise<string[]> {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { province, answers }), server: { forms: standIn() } });
    const before = await screen.findByRole("region", { name: "Before you file" });
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: "Download the forms (PDF)" })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
    return within(before).getAllByRole("listitem").map((item) => item.textContent ?? "");
  }

  it("says a final return for someone who died in the year isn't prepared, and doesn't print it", async () => {
    expect(await refused({ died: "inYear" })).toEqual([
      "A final return for someone who died in 2025 isn't prepared by this app yet. It reports income to the date of death and property the person is deemed to have disposed of at death, may come with optional returns, and is mailed by the legal representative",
    ]);
  });

  it("says a return for someone who died after the year isn't prepared, naming line 20 of the TP-1 in Quebec", async () => {
    expect(await refused({ died: "afterYear" }, "QC")).toEqual([
      "A 2025 return for someone who has since died isn't prepared by this app yet. Their legal representative files it, and when the death came on or before the return's usual due date, it is due six months after the death. Revenu Québec's TP-1 then has “Succession” after the name and the date of death on line 20",
    ]);
  });

  it("says a disposition of crypto-assets isn't worked out, and doesn't print it", async () => {
    expect(await refused({ cryptoDisposed: true })).toEqual([
      "Selling, trading, spending or giving away crypto-assets may result in a disposition, which gives a capital gain or loss, or business income or a business loss. This app doesn't work them out yet",
    ]);
  });

  it("names the letter for someone without a SIN, and notes a TTN or ITN, without blocking the download", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { answers: { sinStatus: "none" } }), server: { forms: standIn() } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const toAdd = within(forms).getByRole("list", { name: "Forms to fill in yourself" });
    expect(within(toAdd).getByText(/^A cover letter, and a certified copy of a proof of identity: because you have no SIN: leave the SIN box blank on your return,/)).toBeTruthy();
    expect(within(forms).queryByRole("list", { name: "Notes on filing" })).toBeNull();
    expect(within(forms).getByRole("button", { name: "Download the forms (PDF)" })).toBeTruthy();
  });

  it("notes where a TTN or ITN goes", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { answers: { sinStatus: "ttnItn" } }), server: { forms: standIn() } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notes = within(forms).getByRole("list", { name: "Notes on filing" });
    expect(within(notes).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Write your TTN or ITN where the return asks for your SIN."]);
    expect(within(forms).queryByRole("list", { name: "Forms to fill in yourself" })).toBeNull();
    expect(within(forms).getByRole("button", { name: "Download the forms (PDF)" })).toBeTruthy();
  });

  it("in Quebec, puts a TTN or ITN on the federal return only", async () => {
    await renderApp("/returns/2025/finish", { seed: (s) => seed(s, true, { province: "QC", answers: { sinStatus: "ttnItn" } }), server: { forms: standIn() } });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const notes = within(forms).getByRole("list", { name: "Notes on filing" });
    expect(within(notes).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Write your TTN or ITN where your federal return asks for your SIN."]);
    expect(forms.textContent).toContain(
      "By hand, add on the T1 your social insurance number (or the tax number the CRA gave you instead, or nothing if you have neither), on the TP-1 your social insurance number if you have one, and on both your address and the other answers on the first pages.",
    );
  });
});
