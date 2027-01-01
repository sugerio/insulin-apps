import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// Quebec's work premium's spouse and Schedule D line 12 on the page (SUG-11579; figures, SUG-11527 §+ and §K): Personal
// info asks whether a spouse whose return isn't prepared here was resident in Quebec on December 31, and the TP-1 waits
// for it; Credits asks Schedule D line 12's own question, and Finish says which box to tick there. The people, slips and
// answers are the golden cases' (test/golden/ca-2026/): fictional.

const KEY = "2026-ca";
const IN_QUEBEC = "Your spouse or partner was resident in Quebec on December 31, 2026";
const SCHEDULE_D = "You lived alone in a dwelling throughout 2026 (you are considered to have lived alone if everyone you lived with was under 18)";

/**
 * A golden case's person preparing as a 2026 year of the profile, alone in it (a spouse of their marital status is in the
 * profile, not in the year: their return isn't prepared here), without the answers `left` out.
 */
async function seed(server: TestServer, golden: EngineInput, left: string[]) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [adult] = golden.people;
  const self = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  if (golden.family.maritalStatus === "married") await call<Person>("POST", "/api/people", { name: "Robin Bergeron", relationship: "spouse", birthDate: "1993-01-25" });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [self.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, {
    revision: year.revision,
    maritalStatus: golden.family.maritalStatus,
    adults: [{ personId: self.id, province: "QC", residentAllYear: true }],
  });
  for (const slip of golden.slips.filter((each) => each.person === adult!.id)) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: self.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const answers = Object.fromEntries(Object.entries(golden.answers[adult!.id]!).filter(([id]) => !left.includes(id)));
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: self.id, answers });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  return self;
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const line = (estimate: Estimate, person: Person, id: string) => estimate.result.people.find((each) => each.personId === person.id)!.lines.find((each) => each.id === id);

describe("Quebec's work premium's spouse and Schedule D line 12, on the page", () => {
  it("asks on Personal info whether a spouse whose return isn't prepared here lived in Quebec, and the TP-1 waits for it", async () => {
    let self!: Person;
    const golden = goldenInput("ca-2026/qc-work-premium-spouse-not-here-outside-quebec");
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (self = await seed(s, golden, ["qcSpouseInQuebec"])) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(before.result.people.find((each) => each.personId === self.id)!.missing.map((each) => each.question)).toContain("qcSpouseInQuebec");
    expect(line(before, self, "TP1.478")!.status).toBe("missing");

    await router.navigate(`/returns/${KEY}/${self.id}/personal`);
    const group = await screen.findByRole("radiogroup", { name: IN_QUEBEC });
    expect(document.body.textContent).toContain("Resident means for income tax purposes: where their home and their ties were");
    // No: Schedule P is a person's without a spouse, $765.60, where the couple's family income of $78,405 would leave none.
    fireEvent.click(within(group).getByRole("radio", { name: "No" }));
    fireEvent.click(pageSave());
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[self.id]).toMatchObject({ qcSpouseInQuebec: false });
      expect(line(after, self, "TP1.478")).toMatchObject({ value: "765.6", status: "complete" });
    });
  });

  it("asks Schedule D line 12's own question on Credits, assumed No until saved, and Finish says which box to tick", async () => {
    let self!: Person;
    // Dominique lives with a grandson of 20 who studies: line 20 of Schedule B, but No on Schedule D line 12.
    const golden = goldenInput("ca-2026/qc-living-alone-with-adult-student-child");
    const { server, router } = await renderApp("/returns", { seed: async (s) => void (self = await seed(s, golden, ["qcScheduleDLivedAlone"])) });
    await waitFor(() => expect(router.state.location.pathname).toBe("/returns"));
    const before = await estimateOf(server);
    expect(before.result.people.find((each) => each.personId === self.id)!.estimates.map((each) => each.question)).toContain("qcScheduleDLivedAlone");

    await router.navigate(`/returns/${KEY}/${self.id}/credits`);
    // A yes/no on Credits is added for a Yes; saved without it, it is a No.
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).getByRole("button", { name: `Add ${SCHEDULE_D}` }).textContent).toContain("Line 12 of Schedule D");
    await clickWhenEnabled(pageSave);
    await waitFor(async () => {
      const after = await estimateOf(server);
      expect(after.input.answers[self.id]).toMatchObject({ qcScheduleDLivedAlone: false, qcLivedAlone: true });
      expect(after.result.people.find((each) => each.personId === self.id)!.estimates.map((each) => each.question)).not.toContain("qcScheduleDLivedAlone");
    });

    await router.navigate(`/returns/${KEY}/${self.id}/finish`);
    const forms = await screen.findByRole("region", { name: "Your forms" });
    const toAdd = within(forms).getByRole("list", { name: "Forms to fill in yourself" });
    expect(toAdd.textContent).toContain("On line 12, tick No: you didn't live alone in a dwelling throughout 2026");
  });

  it("names the renamed Quebec section by its new title where the Docs refer to it, in the app and in the public docs", async () => {
    const title = "Quebec: a spouse who died, dependent children, the impairment amount and living alone";
    await renderApp("/docs/tax-basics");
    await screen.findByRole("heading", { level: 2, name: title });
    const links = [...screen.getByRole("article").querySelectorAll("a")].filter((link) => link.getAttribute("href")?.includes("quebec-year-end"));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.textContent!.replace(/\s+/g, " ")).toBe(title);
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain(`## ${title}`);
    expect(page).toContain(`(see "${title}", above)`);
  });

  it("say line 20 is the couple's only when both Quebec returns are prepared here, in the app and in the public docs", async () => {
    await renderApp("/docs/tax-basics");
    await screen.findByRole("heading", { level: 1, name: "Canadian tax basics" });
    const inApp = (screen.getByRole("article").textContent ?? "").replace(/\s+/g, " ");
    const page = readFileSync(resolve(import.meta.dirname, "../../docs/public/tax-basics.md"), "utf8").replace(/\s+/g, " ");
    for (const text of [inApp, page]) {
      expect(text).toContain("Line 20 is the couple's, on the return of the person preparing, when both Quebec returns are prepared here.");
      expect(text).toContain("A spouse who lived outside Quebec adds nothing to it, nor does one whose return isn't prepared here");
    }
  });
});
