import "./setup.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// What the 2026 US return of someone living in Canada can't do, named (SUG-8971; rules/us/2025/ftc.yaml SCOPE.ftc,
// forms.yaml formsToAdd): Credits asks about Form 1116's loss accounts from an earlier year, a yes added there is saved
// and refused on Finish, and nothing prints; Finish names Form 1116's statements, and the statement revoking the
// exclusion for a Yes on Income. People and amounts are fictional, the answers those of the golden case
// abroad-ftc-wages-interest-single.json (Canadian wages and interest credited on Form 1116).

const ASK = "You have an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year";
const ACCOUNT =
  "You have an overall foreign loss, separate limitation loss or overall domestic loss account from an earlier year: part of this year's income is treated as from the other source on Form 1116, line 16, which this app doesn't work out";

/** No 2026 form is out: nothing is downloaded. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

const ANSWERS = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/abroad-ftc-wages-interest-single.json"), "utf8")) as {
  input: { answers: { p1: Record<string, string | boolean> } };
}).input.answers.p1;

/** Avery, single, living in Canada all of 2026, with the golden case's answers but those in `unanswered`, and `answers`. */
async function seed(server: TestServer, unanswered: string[], answers: Record<string, string | boolean> = {}) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const avery = await call<Person>("POST", "/api/people", { name: "Avery Park", relationship: "self", birthDate: "1981-05-05" });
  let taxYear = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [avery.id] });
  const key = taxYear.key;
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/personal-info`, { revision: taxYear.revision, maritalStatus: "single", adults: [{ personId: avery.id, province: "ABROAD", residentAllYear: true }] });
  const given = Object.fromEntries(Object.entries({ ...ANSWERS, ...answers }).filter(([question]) => !unanswered.includes(question)));
  taxYear = await call<TaxYear>("PUT", `/api/years/${key}/answers`, { revision: taxYear.revision, personId: avery.id, answers: given });
  await call("POST", `/api/years/${key}/slips/confirm`, { revision: taxYear.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("the 2026 return of someone living in Canada with Form 1116", () => {
  it("asks on Credits about a loss account from an earlier year, and a yes added there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, ["foreignLossAccount"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    const button = within(add).getByRole("button", { name: `Add ${ASK}` });
    expect(button.textContent).toContain("Until its balance is used up, part of each later year's income is treated as from the other source on Form 1116, line 16.");
    fireEvent.click(button);
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ foreignLossAccount: true }));
    await router.navigate(router.state.location.pathname.replace(/credits$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(ACCOUNT);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  });

  it("names Form 1116's statements on Finish, and the statement revoking the exclusion claimed for an earlier year", async () => {
    await renderApp("/returns/2026-us/finish", { seed: (s) => seed(s, [], { exclusionEarlierYear: true }), server: { forms: noForms } });
    const toAdd = await screen.findByRole("list", { name: "Forms to fill in yourself" });
    const items = within(toAdd).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(items).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^A statement of the deductions on Form 1116, lines 3a and 3b: because Form 1116 is on this return: attach a statement listing each deduction/),
        expect.stringMatching(/^A statement of how the Canadian amounts on Form 1116 were converted into US dollars: because Form 1116 is on this return with Canadian income and tax converted/),
        expect.stringMatching(/^A statement revoking your choice of the foreign earned income exclusion: because you claimed the foreign earned income exclusion for an earlier year and don't claim it for 2026/),
      ]),
    );
    expect(screen.queryByRole("region", { name: "Before you file" })).toBeNull();
  });
});
