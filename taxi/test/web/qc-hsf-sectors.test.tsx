import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// The health services fund's six sectors on the page (rules/ca/2026/questions.yaml qcHsfSectorBusiness, qc.yaml
// QC.hsfSectorAsked and QC.newMeasures; SUG-8324): the self-employment card of a 2026 Quebec return asks it for a
// business, a profession or commission sales, and not for farming or fishing, in Ontario or in 2025; left unchosen it
// stays unanswered and the return waits, and a yes is refused on Finish, which prints nothing. The real rules and
// server; people, businesses and amounts are fictional.

const ASK = "Is any of this business's income from farming, fishing, forestry or logging, or a sawmill or pulp mill?";
const MESSAGE =
  "For 2026 and 2027, Québec announced that net income from farming, fishing, forestry and logging, sawmills (other than shingle and shake mills) and pulp mills will be left out of the income on which the health services fund contribution is paid (Schedule F). This app doesn't work it out on the Québec return yet";

/** No form is downloaded here: the refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/**
 * Rosalie, single in `province` for `year`, with a T4 (and in Quebec its RL-1) and a business on Form T2125 that sells
 * sawlogs from a woodlot. `finished`: every other question answered as the engine assumes it (no to those with no
 * default), then the slips confirmed; this question is never answered here.
 */
async function seed(server: TestServer, year: 2025 | 2026, { province, finished = false }: { province: "QC" | "ON"; finished?: boolean }) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const rosalie = await call<Person>("POST", "/api/people", { name: "Rosalie Ferland", relationship: "self", birthDate: "1981-03-17" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year, country: "ca", people: [rosalie.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: rosalie.id, province, residentAllYear: true }] });
  const slip = async (type: string, boxes: Record<string, string>) =>
    (taxYear = await call<TaxYear>("POST", `/api/years/${key}/slips`, { revision: taxYear.revision, personId: rosalie.id, type, issuer: "Cèdre Rouge Sawmill Inc.", boxes }));
  if (province === "QC") {
    await slip("T4", { 14: "42000", 17: "2600", 22: "4300", 26: "42000", 55: "200", 56: "42000" });
    await slip("RL1", { A: "42000", B_A: "2600", E: "4500", G: "42000", H: "200", I: "42000" });
  } else await slip("T4", { 14: "42000", 16: "2400", 18: "690", 22: "5200", 24: "42000", 26: "42000" });
  const business = { hasSelfEmployment: true, selfEmploymentKind: "business", selfEmploymentGross: "38000", selfEmploymentExpenses: "9000", businessCcaClass: "none" };
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: rosalie.id, answers: business });
  if (!finished) return;
  const person = (await call<Estimate>("GET", `/api/years/${key}/estimate`)).result.people[0]!;
  const assumed = Object.fromEntries(person.estimates.map((each) => [each.question, each.assumed]));
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, {
    revision: taxYear.revision,
    personId: rosalie.id,
    answers: { ...assumed, businessOutsideProvince: false, loggingTax: false, ...(province === "QC" ? { qcForestProducer: false } : {}) },
  });
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer, key: string) =>
  Object.values(((await (await server.call("GET", `/api/years/${key}/estimate`, { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};
const question = () => screen.queryByLabelText(ASK) as HTMLSelectElement | null;
const kind = () => screen.getByLabelText("Kind of income") as HTMLSelectElement;

describe("the six sectors question in the self-employment card", () => {
  it("2026, Quebec: is asked for a business, with its help, starts unchosen, and the return waits for it", async () => {
    const { server } = await renderApp("/returns/2026-ca/income", { seed: (s) => seed(s, 2026, { province: "QC" }) });
    await waitFor(() => expect(question()).not.toBeNull());
    expect(question()!.value).toBe("");
    expect([...question()!.options].map((option) => [option.value, option.textContent])).toEqual([
      ["", "Choose…"],
      ["no", "No"],
      ["yes", "Yes"],
    ]);
    // The help keeps its lines (shown as they break): the Yes list, the No list, then how to answer.
    const help = [...question()!.parentElement!.parentElement!.querySelectorAll(".whitespace-pre-line")].map((each) => each.textContent ?? "").join("\n");
    expect(help).toMatch(/^Answer Yes if the business does any of these, even as only part of its work:\n- grows crops, fruit, vegetables/);
    expect(help).toContain("\n- sells timber from a woodlot, standing or cut;\n");
    expect(help).toContain("\nAnswer No if the business only does things like these:\n- plants trees, thins young stands,");
    expect(help).toContain("\nIf both lists describe the business, answer Yes. Count your share of a partnership's business too.");
    // Not answered yet: the estimate isn't worked out, and says what it needs.
    const summary = screen.getByRole("group", { name: "Estimate" });
    expect(within(summary).getByText("Not worked out yet")).toBeTruthy();
    fireEvent.click(within(summary).getByRole("button", { name: "Estimate details" }));
    expect(await within(await screen.findByRole("dialog")).findByText(`Needed: ${ASK}`)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Saved unchosen, it stays unanswered (never a no), and the step names it.
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server, "2026-ca")).toMatchObject({ hasSelfEmployment: true, selfEmploymentKind: "business" }));
    expect(await storedOf(server, "2026-ca")).not.toHaveProperty("qcHsfSectorBusiness");
    const banner = (await screen.findByText("To finish this step")).closest<HTMLElement>("[role=status]")!;
    expect(within(banner).getByRole("button", { name: ASK })).toBeTruthy();
  });

  it("2026, Quebec: shows while the kind is a business, a profession or commission sales, and goes for farming or fishing", async () => {
    await renderApp("/returns/2026-ca/income", { seed: (s) => seed(s, 2026, { province: "QC" }) });
    await waitFor(() => expect(question()).not.toBeNull());
    for (const [option, shown] of [
      ["farming", false],
      ["professional", true],
      ["fishing", false],
      ["commission", true],
      ["business", true],
    ] as const) {
      fireEvent.change(kind(), { target: { value: option } });
      await waitFor(() => expect(question() !== null, option).toBe(shown));
    }
  });

  for (const [where, year, province] of [
    ["a 2026 Ontario return", 2026, "ON"],
    ["a 2025 Quebec return", 2025, "QC"],
  ] as const) {
    it(`isn't asked on ${where}`, async () => {
      await renderApp(`/returns/${year}-ca/income`, { seed: (s) => seed(s, year, { province }) });
      await waitFor(() => expect(kind().value).toBe("business"));
      expect(screen.getByLabelText("Gross income")).toBeTruthy();
      expect(question()).toBeNull();
      expect(screen.queryByText(ASK)).toBeNull();
    });
  }

  it("2026, Quebec: shows while no kind is chosen yet, as the card can't tell; the return reads it only once a kind of the three is chosen", async () => {
    const { server } = await renderApp("/returns/2026-ca/income", { seed: (s) => seed(s, 2026, { province: "QC", finished: true }) });
    await waitFor(() => expect(question()).not.toBeNull());
    fireEvent.change(kind(), { target: { value: "" } });
    await waitFor(() => expect(kind().value).toBe(""));
    expect(question()).not.toBeNull();
    fireEvent.change(question()!, { target: { value: "yes" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server, "2026-ca")).toMatchObject({ qcHsfSectorBusiness: "yes" }));
    expect(await storedOf(server, "2026-ca")).not.toHaveProperty("selfEmploymentKind");
    // The return waits on the kind, not on this answer, and refuses nothing yet.
    const own = ((await (await server.call("GET", "/api/years/2026-ca/estimate", { as: OWNER })).json()) as Estimate).result.people[0]!;
    expect(own.missing.map((each) => each.question)).toEqual(["selfEmploymentKind"]);
    expect(own.questions).not.toContain("qcHsfSectorBusiness");
    expect(own.unhandled).not.toContain(MESSAGE);
  });

  for (const [facts, chosen, sectors] of [
    ["a business answered Yes", "business", "yes"],
    ["a profession answered Yes", "professional", "yes"],
    ["commission sales answered Yes", "commission", "yes"],
    ["farming, not asked", "farming", null],
    ["fishing, not asked", "fishing", null],
  ] as const) {
    it(`2026, Quebec: ${facts} on the page is saved and refused on Finish, which prints nothing`, async () => {
      const { server, router } = await renderApp("/returns/2026-ca/income", { seed: (s) => seed(s, 2026, { province: "QC", finished: true }), server: { forms: noForms } });
      await waitFor(() => expect(question()).not.toBeNull());
      fireEvent.change(kind(), { target: { value: chosen } });
      if (sectors === null) await waitFor(() => expect(question()).toBeNull());
      else fireEvent.change(question()!, { target: { value: sectors } });
      await clickWhenEnabled(pageSave);
      await waitFor(async () => expect(await storedOf(server, "2026-ca")).toMatchObject({ selfEmploymentKind: chosen, ...(sectors === null ? {} : { qcHsfSectorBusiness: sectors }) }));
      if (sectors === null) expect(await storedOf(server, "2026-ca")).not.toHaveProperty("qcHsfSectorBusiness");
      await router.navigate(router.state.location.pathname.replace(/income$/, "finish"));
      // The save's answer may reach the page once Finish is drawn from the results before it, which refuse nothing: wait
      // for the results drawn again from the saved answers (SUG-11427's pattern).
      await waitFor(() => {
        const before = screen.getByRole("region", { name: "Before you file" });
        expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(MESSAGE);
        const forms = screen.getByRole("region", { name: "Your forms" });
        expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
      });
    });
  }
});
