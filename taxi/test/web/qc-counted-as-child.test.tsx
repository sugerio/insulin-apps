import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import { Evaluation } from "../../src/app/shared/engine/evaluate.ts";
import { rulesFor } from "../../src/app/shared/rules/index.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenInput } from "../support/golden.ts";
import { renderApp } from "./support.tsx";

// Quebec's work premium on Credits (SUG-14394, Taxi Lead's decision on SUG-14383): whether someone counted you as their
// child is a choice on the return, Yes or No with none chosen, never a card to add. PR #302 asked it as a card, which a
// save left off the return stored as No, the answer that keeps the premium. Saving without choosing stores nothing for
// it, and Save and continue stays on it; a year with an answer to the old card asks the choice, with no old card. Noah
// is the golden case's (test/golden/ca-2026/qc.json), fictional.

const KEY = "2026-ca";
const ASK = "Did someone count you as their child for 2026? (Quebec work premium)";
const OLD_ASK = "Someone counted you as their child for 2026 (Quebec work premium)";

/** Noah, who turned 18 on December 9, 2026 in Quebec: every answer but the choice, with `old` stored to PR #302's card. */
async function seed(server: TestServer, old?: boolean) {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const golden = goldenInput("ca-2026/qc-work-premium-turned-18-in-december");
  const [adult] = golden.people;
  const self = await call<Person>("POST", "/api/people", { name: adult!.name, relationship: "self", birthDate: adult!.birthDate });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "ca", people: [self.id] });
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/personal-info`, { revision: year.revision, maritalStatus: "single", adults: [{ personId: self.id, province: "QC", residentAllYear: true }] });
  for (const slip of golden.slips) {
    year = await call<TaxYear>("POST", `/api/years/${KEY}/slips`, { revision: year.revision, personId: self.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const answers = Object.fromEntries(Object.entries(golden.answers.p1!).filter(([id]) => id !== "qcCountedAsChildChoice"));
  year = await call<TaxYear>("PUT", `/api/years/${KEY}/answers`, { revision: year.revision, personId: self.id, answers: { ...answers, qcWorkPremiumStatus: "yes" } });
  await call("POST", `/api/years/${KEY}/slips/confirm`, { revision: year.revision });
  if (old !== undefined) {
    const { id: taxYearId } = (await server.db.prepare("SELECT id FROM tax_years").first<{ id: string }>())!;
    await server.db
      .prepare("INSERT INTO answers (id, org_id, tax_year_id, person_id, question, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)")
      .bind("before-the-choice", OWNER.email, taxYearId, self.id, "qcCountedAsChild", JSON.stringify(old))
      .run();
  }
}

const estimateOf = async (server: TestServer) => (await (await server.call("GET", `/api/years/${KEY}/estimate`, { as: OWNER })).json()) as Estimate;
const storedOf = async (server: TestServer) => (await server.db.prepare("SELECT question, value FROM answers WHERE question LIKE 'qcCountedAsChild%' ORDER BY question").all<{ question: string; value: string }>()).results;
const line456 = (estimate: Estimate) => {
  const { value, status } = new Evaluation(rulesFor("ca", 2026)!, estimate.input).line(estimate.result.people[0]!.personId, "TP1.456");
  return { value: value?.toString() ?? null, status };
};

describe("Quebec's work premium: whether someone counted you as their child, on Credits (SUG-14394)", () => {
  it("asks it on the return as a choice with none chosen, never as a card, and Save stores nothing until one is chosen", async () => {
    const { server, router } = await renderApp(`/returns/${KEY}/credits`, { seed: (s) => seed(s) });
    const onReturn = await screen.findByRole("region", { name: "On your return" });
    const choice = (await within(onReturn).findByLabelText(ASK)) as HTMLSelectElement;
    expect(choice.value).toBe("");
    expect([...choice.options].map((option) => [option.value, option.textContent])).toEqual([
      ["", "Choose…"],
      ["yes", "Yes"],
      ["no", "No"],
    ]);
    // Its help, as the card had it.
    expect(choice.closest<HTMLElement>("[data-slot=card]")!.textContent).toContain("Yes if, for 2026, someone received the Family Allowance from Retraite Québec for you (unless you turned 18 before December 1)");
    // Not a card to add, nor a card of the old question.
    expect(screen.queryByRole("button", { name: `Add ${ASK}` })).toBeNull();
    expect(screen.queryByRole("button", { name: `Remove ${ASK}` })).toBeNull();
    expect(screen.queryByText(OLD_ASK, { exact: false })).toBeNull();

    // Save and continue without a choice: the rest is saved, nothing for it, and the page stays on it.
    const personPath = router.state.location.pathname;
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Choose one to finish this step.")).toBeTruthy();
    expect(router.state.location.pathname).toBe(personPath);
    expect(within(screen.getByText("To finish this step").closest<HTMLElement>("[role=status]")!).getByRole("button", { name: ASK })).toBeTruthy();
    expect(await storedOf(server)).toEqual([]);
    const unanswered = await estimateOf(server);
    expect(unanswered.result.people[0]!.missing.map((each) => each.question)).toEqual(["qcCountedAsChildChoice"]);
    expect(line456(unanswered).status).toBe("missing");

    // No: the premium, and the step goes on.
    fireEvent.change(screen.getByLabelText(ASK), { target: { value: "no" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(personPath.replace(/credits$/, "confirm")));
    expect(await storedOf(server)).toEqual([{ question: "qcCountedAsChildChoice", value: '"no"' }]);
    expect(line456(await estimateOf(server))).toMatchObject({ value: "881.6", status: "complete" });
  });

  it("asks the choice again in a year with an answer to the old card, and choosing Yes removes that answer", async () => {
    const { server, router } = await renderApp(`/returns/${KEY}/credits`, { seed: (s) => seed(s, false) });
    const choice = (await screen.findByLabelText(ASK)) as HTMLSelectElement;
    expect(choice.value).toBe("");
    expect(screen.queryByText(OLD_ASK, { exact: false })).toBeNull();
    // The No stored to the card is read by nothing: line 456 waits for the choice.
    expect(line456(await estimateOf(server)).status).toBe("missing");
    fireEvent.change(choice, { target: { value: "yes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/confirm$/));
    expect(await storedOf(server)).toEqual([{ question: "qcCountedAsChildChoice", value: '"yes"' }]);
    expect(line456(await estimateOf(server))).toMatchObject({ value: "0", status: "complete" });
  });
});
