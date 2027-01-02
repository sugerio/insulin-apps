import "./setup.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Estimate, Person, TaxYear } from "#shared";
import type { EngineInput } from "../../src/app/shared/engine/evaluate.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { goldenCase } from "../support/golden.ts";
import { renderApp } from "./support.tsx";

// Where each adult lived in 2026 (SUG-12314), on Personal info: asked only after a No to living all year in the state
// they lived in on December 31, as a choice of state and a date for each move, the third state only after a first move to
// another state than December 31's. The couple of the golden case il-joint-children-k12 lives in Illinois, whose return
// is a full-year resident's only, so the mover's return is refused, naming the state they lived in on January 1. People
// and the history are fictional.

const ALL_YEAR = "You lived all of 2026 in the state you lived in on December 31";
const JANUARY = "The state you lived in on January 1, 2026";
const MOVED_TO = "The state you moved to from there";
const MOVED_ON = "The day you started living in the state you moved to";
const THEN = "The state you moved to after that";

const golden = goldenCase("us-2026/il-joint-children-k12") as { input: EngineInput };

/** The golden case's couple and children in Illinois, entered as it says, with the slips confirmed. */
async function seed(server: TestServer): Promise<{ ids: Record<string, string>; key: string }> {
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    const response = await server.call(method, path, { as: OWNER, ...(body === undefined ? {} : { body }) });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const ids: Record<string, string> = {};
  for (const each of golden.input.people) ids[each.id] = (await call<Person>("POST", "/api/people", { name: each.name, relationship: each.role, birthDate: each.birthDate })).id;
  for (const each of golden.input.family.dependants) ids[each.id] = (await call<Person>("POST", "/api/people", { name: each.name, relationship: "child", birthDate: each.birthDate })).id;
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: Object.values(ids) });
  year = await call<TaxYear>("PUT", `/api/years/${year.key}/personal-info`, {
    revision: year.revision,
    maritalStatus: "married",
    filingStatus: "joint",
    adults: golden.input.people.map((each) => ({ personId: ids[each.id], province: "IL", residentAllYear: true })),
  });
  for (const slip of golden.input.slips) {
    year = await call<TaxYear>("POST", `/api/years/${year.key}/slips`, { revision: year.revision, personId: ids[slip.person], type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  const answers: Record<string, Record<string, string | boolean>> = structuredClone(golden.input.answers);
  for (const each of golden.input.family.dependants) answers[each.id] = structuredClone(each.answers) as Record<string, string | boolean>;
  for (const [personId, each] of Object.entries(answers)) year = await call<TaxYear>("PUT", `/api/years/${year.key}/answers`, { revision: year.revision, personId: ids[personId], answers: each });
  await call("POST", `/api/years/${year.key}/slips/confirm`, { revision: year.revision });
  return { ids, key: year.key };
}

const estimateOf = async (server: TestServer, key: string) => (await (await server.call("GET", `/api/years/${key}/estimate`, { as: OWNER })).json()) as Estimate;

describe("where you lived in 2026, on Personal info", () => {
  it("is asked only after a No, as states and the day of each move, and the refusal names the state lived in on January 1", async () => {
    let seeded!: { ids: Record<string, string>; key: string };
    const { router, server } = await renderApp("/returns", { seed: async (s) => void (seeded = await seed(s)) });
    await screen.findByText(/United States\. File by April 15, 2027\./);
    await router.navigate(`/returns/${seeded.key}/${seeded.ids.p1}/personal`);
    const allYear = await screen.findByRole("radiogroup", { name: ALL_YEAR });
    expect(within(allYear).getByRole("radio", { name: "Yes" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("combobox", { name: JANUARY })).toBeNull();
    expect(screen.queryByLabelText(MOVED_ON)).toBeNull();

    // No, saved: the state on January 1, the state moved to and the day are asked, with no default.
    fireEvent.click(within(allYear).getByRole("radio", { name: "No" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await estimateOf(server, seeded.key)).input.answers[seeded.ids.p1!]).toMatchObject({ livedInStateAllYear: false }));
    const january = (await screen.findByRole("combobox", { name: JANUARY })) as HTMLSelectElement;
    const movedTo = screen.getByRole("combobox", { name: MOVED_TO }) as HTMLSelectElement;
    const movedOn = screen.getByLabelText(MOVED_ON) as HTMLInputElement;
    expect([january.value, movedTo.value, movedOn.value]).toEqual(["", "", ""]);
    expect(within(january).getByRole("option", { name: "Ohio" })).toBeTruthy();
    expect(within(january).queryByRole("option", { name: /Ontario|outside/i })).toBeNull();
    expect([movedOn.type, movedOn.min, movedOn.max]).toEqual(["date", "2026-01-01", "2026-12-31"]);
    expect(screen.queryByRole("combobox", { name: THEN })).toBeNull();

    // Ohio, then Illinois from June 15: saved as given, and nothing more is asked.
    fireEvent.change(january, { target: { value: "OH" } });
    fireEvent.change(movedTo, { target: { value: "IL" } });
    fireEvent.change(movedOn, { target: { value: "2026-06-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () =>
      expect((await estimateOf(server, seeded.key)).input.answers[seeded.ids.p1!]).toMatchObject({ residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" }),
    );
    const self = (await estimateOf(server, seeded.key)).result.people.find((each) => each.personId === seeded.ids.p1)!;
    expect(self.missing).toEqual([]);
    expect(self.unhandled).toContain("You didn't live in Illinois all of 2026, and lived in Ohio on January 1: you file Form IL-1040 with Schedule NR, which Taxi doesn't prepare");
    // The server has the answers before the page draws them again: the save's new revision reloads the estimate, and the
    // questions about the person come from it, so until it is back none is drawn. Wait for the form drawn again, the
    // state moved to as saved and no longer locked, which only it shows (SUG-14329).
    const movedToSaved = await waitFor(() => {
      const select = screen.getByRole("combobox", { name: MOVED_TO }) as HTMLSelectElement;
      expect([select.value, select.disabled]).toEqual(["IL", false]);
      return select;
    });
    expect(screen.queryByRole("combobox", { name: THEN })).toBeNull();

    // A first move to Indiana asks the next state and its day.
    fireEvent.change(movedToSaved, { target: { value: "IN" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("combobox", { name: THEN })).toBeTruthy();
    expect(screen.getByLabelText("The day you started living in the state you moved to after that")).toBeTruthy();

    // Finish names the refusal before filing: the return isn't printed.
    await router.navigate(`/returns/${seeded.key}/${seeded.ids.p1}/finish`);
    expect((await screen.findAllByText(/You didn't live in Illinois all of 2026, and lived in Ohio on January 1/)).length).toBeGreaterThan(0);
  });

  it("names on Finish each state the couple lived in before Illinois whose return Taxi didn't prepare (SUG-14473)", async () => {
    let seeded!: { ids: Record<string, string>; key: string };
    const { router, server } = await renderApp("/returns", {
      seed: async (s) => {
        seeded = await seed(s);
        // The person preparing lived in New Jersey until April 30, the spouse in Ohio until June 14: no W-2 of theirs
        // reports New Jersey or Ohio wages, so Taxi prepares neither state's return.
        for (const [personId, history] of [["p1", { residence1State: "NJ", residence2State: "IL", residence2From: "2026-05-01" }], ["p2", { residence1State: "OH", residence2State: "IL", residence2From: "2026-06-15" }]] as const) {
          const year = (await (await s.call("GET", `/api/years/${seeded.key}`, { as: OWNER })).json()) as TaxYear;
          const saved = await s.call("PUT", `/api/years/${seeded.key}/answers`, { as: OWNER, body: { revision: year.revision, personId: seeded.ids[personId], answers: { livedInStateAllYear: false, ...history } } });
          expect(saved.status).toBeLessThan(300);
        }
      },
    });
    await screen.findByText(/United States\. File by April 15, 2027\./);
    await router.navigate(`/returns/${seeded.key}/${seeded.ids.p1}/finish`);
    const notes = await screen.findByRole("list", { name: "Notes on filing" });
    expect(within(notes).getByText("You lived in New Jersey from January 1 to April 30: you may have to file its part-year resident return, which Taxi didn't prepare.")).toBeTruthy();
    expect(within(notes).getByText("Your spouse lived in Ohio from January 1 to June 14: they may have to file its part-year resident return, which Taxi didn't prepare.")).toBeTruthy();
    // Illinois, the state they lived in on December 31, says itself what it doesn't prepare.
    expect(within(notes).queryByText(/lived in Illinois from/)).toBeNull();
    const self = (await estimateOf(server, seeded.key)).result.people.find((each) => each.personId === seeded.ids.p1)!;
    expect(self.questions).toEqual(expect.arrayContaining(["residence1State", "residence2State", "residence2From"]));
  });
});
