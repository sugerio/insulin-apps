import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Person, SlipList, TaxYear } from "#shared";
import type { TestServer } from "../support/server.ts";
import { stateFixture, stateFolders } from "../support/state-fixtures.ts";
import { renderApp } from "./support.tsx";

// The shared state machinery of 2026 in the browser (SUG-7132), the United States' 2026 being open (rules/index.ts),
// with the test state of test/fixtures/state-machinery/ in its rules by Wyoming's code (a state with no income tax return,
// so no rules folder of its own: Vermont's, used before, has one since SUG-12284), so Personal info's picker has a state
// of the year's own beside California and New York.

vi.mock("../../src/app/shared/rules/index.ts", async (importActual) => {
  const actual = await importActual<typeof import("../../src/app/shared/rules/index.ts")>();
  const { zephyrRules } = await import("../support/state-machinery.ts");
  const withState = zephyrRules("WY");
  return {
    ...actual,
    rulesFor: (country: "ca" | "us", year: number) => (country === "us" && year === 2026 ? withState : actual.rulesFor(country, year)),
  };
});

/** Alex alone in 2026, in Pennsylvania on December 31. */
async function seed(server: TestServer): Promise<Person> {
  const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1991-03-03" } })).json()) as Person;
  const year = (await (await server.call("POST", "/api/years", { body: { year: 2026, country: "us", people: [alex.id] } })).json()) as TaxYear;
  await server.call("PUT", "/api/years/2026-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "PA", residentAllYear: true }] } });
  return alex;
}

describe("a 2026 US year", () => {
  it("offers on Personal info the states whose return the year prepares, from its rules, and names Washington's own return", async () => {
    await renderApp("/returns/2026-us", { seed: async (server) => void (await seed(server)) });
    expect(await screen.findByRole("heading", { name: "Personal info" })).toBeTruthy();
    const state = screen.getByLabelText("State on December 31") as HTMLSelectElement;
    // Every state with a 2026 folder, by its name in its fixture (test/support/states/), and the test state as Wyoming, in
    // the order of their codes.
    const prepared = [...stateFolders(2026), "WY"].sort().map((code) => (code === "WY" ? "Wyoming" : stateFixture(code).name));
    expect(within(state).getByRole("group", { name: "State return prepared here too" }).textContent).toBe(prepared.join(""));
    expect(within(within(state).getByRole("group", { name: "Federal return only" })).queryByRole("option", { name: "Wyoming" })).toBeNull();
    expect(within(within(state).getByRole("group", { name: "Federal return only" })).queryByRole("option", { name: "Vermont" })).toBeNull();
    // Pennsylvania has a folder of its own for 2026 (rules/us/2026/states/pa/); Oregon has none.
    expect(screen.queryByText(/Taxi prepares your federal return only/)).toBeNull();
    fireEvent.change(state, { target: { value: "OR" } });
    expect(screen.getByText("Taxi prepares your federal return only. File your Oregon return with other software.")).toBeTruthy();
    fireEvent.change(state, { target: { value: "WY" } });
    expect(screen.queryByText(/Taxi prepares your federal return only|has no state income tax return/)).toBeNull();
    fireEvent.change(state, { target: { value: "VT" } });
    expect(screen.queryByText(/Taxi prepares your federal return only/)).toBeNull();
    fireEvent.change(state, { target: { value: "WA" } });
    expect(
      screen.getByText(
        "Washington has no state income tax return for wages and interest. Taxi prepares your federal return. Washington taxes long-term capital gains over a yearly deduction on a return of its own, filed online in the Department of Revenue's My DOR: Taxi works it out, and Finish lists each entry to type in.",
      ),
    ).toBeTruthy();
  });

  it("saves a W-2 whose box 20 names another locality, typed in", async () => {
    const { server } = await renderApp("/returns/2026-us/confirm", { seed: async (s) => void (await seed(s)) });
    fireEvent.click(await screen.findByRole("button", { name: "Add a slip" }));
    const form = screen.getByRole("form", { name: "Add a slip" });
    fireEvent.change(within(form).getByLabelText("Slip"), { target: { value: "W2" } });
    fireEvent.change(within(form).getByLabelText("Issued by"), { target: { value: "Example Works" } });
    fireEvent.change(within(form).getByLabelText(/^Box 1 /), { target: { value: "50,000" } });
    fireEvent.change(within(form).getByLabelText(/^Box 19 /), { target: { value: "1,875" } });
    // Box 20 offers New York City's and Yonkers' codes, and takes any other place as printed.
    const box20 = within(form).getByLabelText("Box 20 Locality name") as HTMLInputElement;
    expect([...box20.list!.querySelectorAll("option")].map((option) => option.value)).toEqual(["NYC", "YONKERS"]);
    fireEvent.change(box20, { target: { value: "Lower Merion Twp" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("W-2 · Example Works")).toBeTruthy();
    await waitFor(async () => {
      const slips = (await (await server.call("GET", "/api/years/2026-us/slips")).json()) as SlipList;
      expect(slips.slips.map((slip) => slip.boxes)).toEqual([{ 1: "50000", 19: "1875", 20: "LOWER MERION TWP" }]);
    });
  });

  it("saves a W-2's box 12 codes TP, TT and TA and box 14b's codes beside another locality, and Income starts the tips and overtime from TP and TT", async () => {
    let alexId = "";
    const { server, router } = await renderApp("/returns/2026-us/confirm", {
      seed: async (s) => {
        const alex = await seed(s);
        alexId = alex.id;
        const year = (await (await s.call("GET", "/api/years/2026-us")).json()) as TaxYear;
        await s.call("PUT", "/api/years/2026-us/answers", { body: { revision: year.revision, personId: alex.id, answers: { hasWages: true, hasTipsOrOvertime: true } } });
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add a slip" }));
    const form = screen.getByRole("form", { name: "Add a slip" });
    fireEvent.change(within(form).getByLabelText("Slip"), { target: { value: "W2" } });
    fireEvent.change(within(form).getByLabelText("Issued by"), { target: { value: "Example Diner" } });
    // The 2026 W-2's box 12 codes, in the form's order (the ones that change the return beyond box 1, SUG-9845, with the
    // 2026 form's TA, TP and TT), then box 14a's railroad retirement, 14a and 14b.
    const labels = within(form)
      .getAllByLabelText(/^Box 1[24]/)
      .map((input) => input.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Box 12A Box 12, code A: uncollected social security or RRTA tax on tips",
      "Box 12AA Box 12, code AA: designated Roth contributions to a 401(k) plan",
      "Box 12B Box 12, code B: uncollected Medicare tax on tips",
      "Box 12BB Box 12, code BB: designated Roth contributions to a 403(b) plan",
      "Box 12D Box 12, code D: elective deferrals to a 401(k) plan",
      "Box 12E Box 12, code E: elective deferrals to a 403(b) plan",
      "Box 12EE Box 12, code EE: designated Roth contributions to a governmental 457(b) plan",
      "Box 12F Box 12, code F: elective deferrals to a salary reduction SEP",
      "Box 12G Box 12, code G: elective deferrals and employer contributions to a 457(b) plan",
      "Box 12H Box 12, code H: elective deferrals to a 501(c)(18)(D) plan",
      "Box 12II Box 12, code II: Medicaid waiver payments left out of box 1",
      "Box 12K Box 12, code K: 20% excise tax on excess golden parachute payments",
      "Box 12M Box 12, code M: uncollected social security or RRTA tax on group-term life insurance (former employees)",
      "Box 12N Box 12, code N: uncollected Medicare tax on group-term life insurance (former employees)",
      "Box 12P Box 12, code P: moving expense reimbursements left out of box 1 (Armed Forces, intelligence community)",
      "Box 12Q Box 12, code Q: nontaxable combat pay",
      "Box 12R Box 12, code R: employer contributions to your Archer MSA",
      "Box 12S Box 12, code S: salary reduction contributions to a SIMPLE plan",
      "Box 12T Box 12, code T: adoption benefits",
      "Box 12TA Box 12, code TA: employer contributions to a Trump account",
      "Box 12TP Box 12, code TP: cash tips reported to your employer",
      "Box 12TT Box 12, code TT: qualified overtime compensation",
      "Box 12W Box 12, code W: employer contributions to your health savings account",
      "Box 12Z Box 12, code Z: income from a nonqualified deferred compensation plan that fails section 409A",
      "Box 14R Box 14a shows railroad retirement (RRTA) compensation or tax (X when it does)",
      "Box 14A Other",
      "Box 14B Treasury tipped occupation code(s)",
    ]);
    for (const [box, amount] of [["1", "52,000"], ["7", "9,000"], ["12TA", "500"], ["12TP", "9,000"], ["12TT", "1,200"], ["14B", "101, 000"], ["19", "1,950"]] as const) {
      fireEvent.change(within(form).getByLabelText(new RegExp(`^Box ${box} `)), { target: { value: amount } });
    }
    fireEvent.change(within(form).getByLabelText("Box 20 Locality name"), { target: { value: "Philadelphia" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("W-2 · Example Diner")).toBeTruthy();
    await waitFor(async () => {
      const slips = (await (await server.call("GET", "/api/years/2026-us/slips")).json()) as SlipList;
      expect(slips.slips.map((slip) => slip.boxes)).toEqual([{ 1: "52000", 7: "9000", "12TA": "500", "12TP": "9000", "12TT": "1200", "14B": "101, 000", 19: "1950", 20: "PHILADELPHIA" }]);
    });

    // Income asks the qualified tips and overtime, each starting from its code, not from box 7.
    await router.navigate(`/returns/2026-us/${alexId}/income`);
    const tips = (await screen.findByRole("textbox", { name: "Qualified tips as an employee" })) as HTMLInputElement;
    const card = tips.closest("[data-slot=card]") as HTMLElement;
    expect(within(card).getByText(/From your documents: \$9,000\.00/)).toBeTruthy();
    expect(within(card).getByText(/From your documents: \$1,200\.00/)).toBeTruthy();
  });
});

describe("a 2026 W-2's box 20 in the browser", () => {
  const W2 = { 1: "50000", 18: "50000", 19: "1875" };
  const slips = async (server: TestServer) => ((await (await server.call("GET", "/api/years/2026-us/slips")).json()) as SlipList).slips;

  it("keeps a name typed with a space before it and a curly apostrophe, and says beside it why a name is refused", async () => {
    const { server } = await renderApp("/returns/2026-us/confirm", { seed: async (s) => void (await seed(s)) });
    fireEvent.click(await screen.findByRole("button", { name: "Add a slip" }));
    const form = screen.getByRole("form", { name: "Add a slip" });
    fireEvent.change(within(form).getByLabelText("Slip"), { target: { value: "W2" } });
    fireEvent.change(within(form).getByLabelText("Issued by"), { target: { value: "Example Works" } });
    fireEvent.change(within(form).getByLabelText(/^Box 1 /), { target: { value: "50,000" } });
    const box20 = () => within(form).getByLabelText("Box 20 Locality name") as HTMLInputElement;
    // Markup isn't a name: the reason beside box 20 says what a name holds, not what an amount is.
    fireEvent.change(box20(), { target: { value: "<b>Philadelphia</b>" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(box20().getAttribute("aria-invalid")).toBe("true"));
    const row = box20().closest("tr")!;
    expect(within(row).getByText("One of NYC, YONKERS, or another name of up to 40 letters, digits, spaces and . , ' & / ( ) # -")).toBeTruthy();
    expect(within(row).queryByText("Enter an amount like 1234.56")).toBeNull();
    expect(await slips(server)).toEqual([]);
    // Missouri's O’Fallon, typed with a space before it: kept trimmed, in capitals, its apostrophe straight.
    fireEvent.change(box20(), { target: { value: " O’Fallon" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("W-2 · Example Works")).toBeTruthy();
    await waitFor(async () => expect((await slips(server)).map((slip) => slip.boxes)).toEqual([{ 1: "50000", 20: "O'FALLON" }]));
  });

  it("saves a numeric locality changed to another with a leading zero: a code box compares as text, not as an amount", async () => {
    const { server } = await renderApp("/returns/2026-us/income", {
      seed: async (s) => {
        const alex = await seed(s);
        const year = (await (await s.call("GET", "/api/years/2026-us")).json()) as TaxYear;
        await s.call("POST", "/api/years/2026-us/slips", { body: { revision: year.revision, personId: alex.id, type: "W2", issuer: "Example Works", boxes: { ...W2, 20: "123" } } });
      },
    });
    const onReturn = () => screen.getByRole("region", { name: "On your return" });
    // An unconfirmed slip is open on Income.
    await screen.findByRole("region", { name: "On your return" });
    const form = () => within(onReturn()).getByRole("form", { name: "Edit W2 from Example Works" });
    const save = () => within(form()).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    fireEvent.change(within(form()).getByLabelText("Box 20 Locality name"), { target: { value: "0123" } });
    // 0123 isn't 123: a change to save.
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(async () => expect((await slips(server)).map((slip) => slip.boxes["20"])).toEqual(["0123"]));
  });
});

describe("a 2025 US year", () => {
  it("says on Personal info only that Washington has no state income tax return, without 2026's capital gains sentence", async () => {
    await renderApp("/returns/2025-us", {
      seed: async (server) => {
        const alex = (await (await server.call("POST", "/api/people", { body: { name: "Alex Rivera", relationship: "self", birthDate: "1991-03-03" } })).json()) as Person;
        const year = (await (await server.call("POST", "/api/years", { body: { year: 2025, country: "us", people: [alex.id] } })).json()) as TaxYear;
        await server.call("PUT", "/api/years/2025-us/personal-info", { body: { revision: year.revision, maritalStatus: "single", adults: [{ personId: alex.id, province: "WA", residentAllYear: true }] } });
      },
    });
    expect(await screen.findByRole("heading", { name: "Personal info" })).toBeTruthy();
    expect((screen.getByLabelText("State on December 31") as HTMLSelectElement).value).toBe("WA");
    expect(screen.getByText("Washington has no state income tax return for wages and interest. Taxi prepares your federal return.")).toBeTruthy();
    expect(screen.queryByText(/capital gains/)).toBeNull();
  });
});
