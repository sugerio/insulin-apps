import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, SlipList, TaxYear } from "#shared";
import type { TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// A W-2's box NQ on the slip's page (rules/us/2025/slips.yaml, `asked`): the part of box 1 that is a pension or annuity
// from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan (SUG-8916 D4). It isn't on the form, so
// it has no box number, and its help says where to find it; it is marked needed on a W-2 with an amount in box 11 that
// doesn't have it, as one saved before it was asked.

const LABEL = "Of box 1, a pension or annuity from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan";
const HELP =
  "Box 11 usually shows it. Box 11 can be blank when you also deferred pay that year, and can instead show deferred pay that vested (counted in boxes 3 and/or 5, not box 1): then this is 0. If you received such a pension and box 11 is blank, ask your employer or the payer for the amount. It goes on Schedule 1, line 8t, not on line 1a, and isn't earned income for the earned income credit or an IRA.";

/** Ray alone in 2025, in Florida, with a confirmed W-2 saved before box NQ was asked: $9,000 in boxes 1 and 11. */
async function seed(server: TestServer): Promise<string> {
  const ray = (await (await server.call("POST", "/api/people", { body: { name: "Ray Dunn", relationship: "self", birthDate: "1996-04-04" } })).json()) as Person;
  const call = async (method: string, path: string, body: object) => (await (await server.call(method, path, { body })).json()) as TaxYear;
  let year = await call("POST", "/api/years", { year: 2025, country: "us", people: [ray.id] });
  year = await call("PUT", "/api/years/2025/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: ray.id, province: "FL", residentAllYear: true }] });
  year = await call("POST", "/api/years/2025/slips", { revision: year.revision, personId: ray.id, type: "W2", issuer: "Former Employer", boxes: { 1: "9000" } });
  await call("POST", "/api/years/2025/slips/confirm", { revision: year.revision, personId: ray.id });
  const slips = (await (await server.call("GET", "/api/years/2025/slips")).json()) as SlipList;
  await server.db.prepare("UPDATE slips SET boxes = ? WHERE id = ?").bind(JSON.stringify({ 1: "9000", 3: "0", 5: "0", 11: "9000" }), slips.slips[0]!.id).run();
  return slips.slips[0]!.id;
}

describe("a W-2's box NQ on the slip's page", () => {
  it("is shown on every W-2, with no box number and its help, and left empty it is 0", async () => {
    await renderApp("/returns/2025-us/confirm", { seed: async (s) => void (await seed(s)) });
    fireEvent.click(await screen.findByRole("button", { name: "Add a slip" }));
    const form = screen.getByRole("form", { name: "Add a slip" });
    fireEvent.change(within(form).getByLabelText("Slip"), { target: { value: "W2" } });
    const row = within(form).getByRole("textbox", { name: LABEL }).closest("tr")!;
    expect(row.querySelector("td")!.textContent).toBe("");
    expect(within(row).getByText(HELP)).toBeTruthy();
    // Not needed on a W-2 with nothing in box 11.
    expect(within(row).queryByText("needed")).toBeNull();
    // As it is typed, separators and a point at the end included.
    fireEvent.change(within(form).getByLabelText("Box 11 Nonqualified plans"), { target: { value: "1,000." } });
    expect(within(row).getByText("needed")).toBeTruthy();
  });

  it("marks it needed on a W-2 saved before it was asked, refuses more than box 1, and saves it", async () => {
    let id = "";
    const { server } = await renderApp("/returns/2025-us/confirm", { seed: async (s) => void (id = await seed(s)) });
    expect(await screen.findByText(/Enter each amount marked needed/)).toBeTruthy();
    // The slip's summary names it without a box number.
    expect(screen.getByText((_content, element) => element?.tagName === "SPAN" && element.textContent === ` · ${LABEL}: needed (check)`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit W2 from Former Employer" }));
    const form = screen.getByRole("form", { name: "Edit W2 from Former Employer" });
    const nq = within(form).getByRole("textbox", { name: LABEL });
    expect(within(nq.closest("tr")!).getByText("needed")).toBeTruthy();

    fireEvent.change(nq, { target: { value: "9,500" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Can't be more than box 1 (Wages, tips, other compensation)")).toBeTruthy();

    fireEvent.change(nq, { target: { value: "9,000" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      const slips = (await (await server.call("GET", "/api/years/2025/slips")).json()) as SlipList;
      expect(slips.slips.find((slip) => slip.id === id)?.boxes).toEqual({ 1: "9000", 3: "0", 5: "0", 11: "9000", NQ: "9000" });
    });
    await waitFor(() => expect(screen.queryByText(/Enter each amount marked needed/)).toBeNull());
  });
});
