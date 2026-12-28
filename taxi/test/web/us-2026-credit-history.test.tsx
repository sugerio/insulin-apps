import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import type { FormSource } from "../../src/app/server/lib/forms.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { clickWhenEnabled, pageSave, renderApp } from "./support.tsx";

// A ban on the earned income credit, which the 2026 US return refuses (SUG-8979; rules/us/2025/form8862.yaml
// SCOPE.creditHistory): Credits asks someone who claims the credit whether the IRS disallowed it before, a yes added
// there asks the first of the choices that applies, a ban chosen is saved and refused on Finish, and nothing prints. Rae,
// her employer and her wages are the golden case eic-no-child's, fictional.

const ASK = "The IRS reduced or disallowed your earned income credit for a year after 1996, for a reason other than a math or clerical error, and its decision was final before you file";
const CHOICE = "The first of these that applies to your earned income credit now";
const BAN =
  "The IRS has told you that you can't claim the earned income credit for 2026 (a 2- or 10-year ban), and this app doesn't prepare a return that claims a credit during a ban. If you disagree with the ban, the Instructions for Form 8862 say to contest it by claiming the credit with Form 8862 and the forms it needs, on a return you mail: the IRS rejects an e-filed return that claims a credit during a ban";

/** No form is downloaded here: a refused return prints nothing. */
const noForms: FormSource = {
  checkHash: false,
  async fetch(url) {
    throw new Error(`No form should be downloaded: ${url}`);
  },
};

/** Rae Lopez for 2026, as the golden case eic-no-child, with wages of `wages` and every answer it gives but those in `unanswered`. */
async function seed(server: TestServer, wages: string, unanswered: string[]) {
  const golden = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../golden/us-2026/eic-no-child.json"), "utf8")) as { input: EngineInput }).input;
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const rae = await call<Person>("POST", "/api/people", { name: "Rae Lopez", relationship: "self", birthDate: golden.people[0]!.birthDate });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [rae.id] });
  year = await call<TaxYear>("PUT", `/api/years/${year.key}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: rae.id, province: "FL", residentAllYear: true }] });
  const boxes = { ...golden.slips[0]!.boxes, 1: wages, 5: wages };
  year = await call<TaxYear>("POST", `/api/years/${year.key}/slips`, { revision: year.revision, personId: rae.id, type: "W2", issuer: golden.slips[0]!.issuer, boxes });
  const answers = Object.fromEntries(Object.entries(golden.answers.p1!).filter(([id]) => !unanswered.includes(id)));
  year = await call<TaxYear>("PUT", `/api/years/${year.key}/answers`, { revision: year.revision, personId: rae.id, answers });
  await call("POST", `/api/years/${year.key}/slips/confirm`, { revision: year.revision });
}

const storedOf = async (server: TestServer) => Object.values(((await (await server.call("GET", "/api/years/2026-us/estimate", { as: OWNER })).json()) as Estimate).input.answers)[0] ?? {};

describe("a ban on the earned income credit on the 2026 return", () => {
  it("asks on Credits of someone who claims the credit, and a ban chosen there is refused on Finish, which prints nothing", async () => {
    const { server, router } = await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, "9000", ["priorDisallowedEic"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    fireEvent.click(within(add).getByRole("button", { name: new RegExp(`^Add ${ASK}`) }));
    // The choice is asked in its card once it applies: with no qualifying child, the child as the only reason is offered.
    const choice = (await screen.findByLabelText(CHOICE)) as HTMLSelectElement;
    expect([...choice.options].map((option) => option.value).filter(Boolean)).toEqual(["ban", "allowedSince", "childOnly", "none"]);
    fireEvent.change(choice, { target: { value: "ban" } });
    await clickWhenEnabled(pageSave);
    await waitFor(async () => expect(await storedOf(server)).toMatchObject({ priorDisallowedEic: true, priorDisallowedEicNowNoChild: "ban" }));
    await router.navigate(router.state.location.pathname.replace(/credits$/, "finish"));
    const before = await screen.findByRole("region", { name: "Before you file" });
    expect(within(before).getAllByRole("listitem").map((item) => item.textContent ?? "")).toContain(BAN);
    const forms = screen.getByRole("region", { name: "Your forms" });
    expect(within(forms).queryByRole("button", { name: /^Download/ })).toBeNull();
    expect(within(forms).getByText("Finish the items under Before you file, above, to download them.")).toBeTruthy();
  });

  it("doesn't ask someone whose wages are over the credit's limit", async () => {
    await renderApp("/returns/2026-us/credits", { seed: (s) => seed(s, "40000", ["priorDisallowedEic", "wantsPublicBenefit", "publicBenefitEligible"]), server: { forms: noForms } });
    const add = await screen.findByRole("region", { name: "Add to your return" });
    expect(within(add).queryByRole("button", { name: new RegExp(`^Add ${ASK}`) })).toBeNull();
    expect(screen.queryByLabelText(CHOICE)).toBeNull();
  });
});
