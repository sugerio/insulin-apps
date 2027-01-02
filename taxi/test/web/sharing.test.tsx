import "./setup.ts";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Person, ShareList } from "#shared";
import { browser } from "../../src/app/lib/platform.ts";
import { PROFILE_STORAGE_KEY, chosenProfile } from "../../src/app/lib/profile.ts";
import { SHARE_REACH_NOTICE_KEY } from "../../src/app/lib/share-reach.ts";
import { ADMIN, EDITOR, OTHER, OWNER, VIEWER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// The Sharing page and the profile switcher: Taxi is personal, so the owner shares their profile with people by
// address, and someone it is shared with opens it from the switcher and may leave it.

async function seed(server: TestServer) {
  const alex = (await (await server.call("POST", "/api/people", { as: OWNER, body: { name: "Alex Martin", relationship: "self", birthDate: "1985-04-02" } })).json()) as Person;
  await server.call("POST", "/api/years", { as: OWNER, body: { year: 2025, people: [alex.id] } });
}

const sharesOf = async (server: TestServer) => ((await (await server.call("GET", "/api/shares", { as: OWNER })).json()) as ShareList).shares;

describe("the Sharing page", () => {
  it("shares your profile by address and role, changes the role and removes the person", async () => {
    const { server } = await renderApp("/sharing", { seed });
    const people = await screen.findByRole("region", { name: "People with access" }).catch(() => screen.findByText("People with access"));
    expect(people).toBeTruthy();
    expect(screen.getByText("Not shared with anyone.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("E-mail address"), { target: { value: "Pat.Lee@example.test" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "VIEWER" } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    // No mail relay in tests: the share stands, and the page says the e-mail wasn't sent.
    expect(await screen.findByText(/Shared with pat\.lee@example\.test as Viewer, but the e-mail couldn't be sent/)).toBeTruthy();
    expect((await sharesOf(server)).map((share) => [share.email, share.role])).toEqual([["pat.lee@example.test", "VIEWER"]]);

    fireEvent.change(await screen.findByLabelText("Role of pat.lee@example.test"), { target: { value: "EDITOR" } });
    expect(await screen.findByText("pat.lee@example.test is now Editor.")).toBeTruthy();
    expect((await sharesOf(server))[0]!.role).toBe("EDITOR");

    fireEvent.click(screen.getByRole("button", { name: "Remove pat.lee@example.test" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("pat.lee@example.test no longer has access.")).toBeTruthy();
    expect(await sharesOf(server)).toEqual([]);
  }, 60_000);

  it("shares with any address Insulin Apps signs people in with, which a browser's e-mail field would refuse", async () => {
    const { server } = await renderApp("/sharing", { seed });
    fireEvent.change(await screen.findByLabelText("E-mail address"), { target: { value: "josé@example.test" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "VIEWER" } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText(/Shared with josé@example\.test as Viewer/)).toBeTruthy();
    expect((await sharesOf(server)).map((share) => share.email)).toEqual(["josé@example.test"]);
  });

  it("says why a share is refused", async () => {
    await renderApp("/sharing", { seed });
    fireEvent.change(await screen.findByLabelText("E-mail address"), { target: { value: OWNER.email } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(await screen.findByText(/That is the owner's address/)).toBeTruthy();
  });

  it("shows an editor who has access, with no way to share or change it, and lets them leave", async () => {
    const assign = vi.spyOn(browser, "assign").mockImplementation(() => {});
    await renderApp("/sharing", { as: EDITOR, seed });
    const leave = await screen.findByRole("button", { name: "Leave this profile" });
    const table = screen.getByRole("table");
    expect(within(table).getByText(OWNER.name!)).toBeTruthy();
    expect(within(table).getByText("Editor")).toBeTruthy();
    expect(screen.queryByLabelText("E-mail address")).toBeNull();
    expect(screen.queryByLabelText(`Role of ${EDITOR.email}`)).toBeNull();
    expect(chosenProfile()).not.toBeNull();
    fireEvent.click(leave);
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/returns"));
    expect(chosenProfile()).toBeNull();
    expect(window.localStorage.getItem(PROFILE_STORAGE_KEY)).toBeNull();
  });

  it("lets a long address wrap and keeps Remove and Leave in reach on a phone", async () => {
    // jsdom lays nothing out, so this checks the classes that do: a table cell doesn't wrap by default, and a person
    // cell that can't wrap pushes the row's buttons past a phone's edge.
    const long = "a-rather-long-address-for-a-phone-screen@example.test";
    await renderApp("/sharing", { seed });
    fireEvent.change(await screen.findByLabelText("E-mail address"), { target: { value: long } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    const person = (await screen.findByText(long)).closest("td")!;
    expect(person.className).toMatch(/\bwhitespace-normal\b/);
    expect(person.className).not.toMatch(/\bwhitespace-nowrap\b/);
    expect(within(screen.getByRole("table")).getByText(OWNER.name!).closest("td")!.className).toMatch(/\bwhitespace-normal\b/);
    // The address wraps instead of the role select shrinking past its words.
    expect(screen.getByLabelText(`Role of ${long}`).parentElement!.className).toMatch(/\bmin-w-max\b/);
    fireEvent.click(screen.getByRole("button", { name: `Remove ${long}` }));
    expect(screen.getByRole("button", { name: "Cancel" }).parentElement!.className).toMatch(/\bflex-wrap\b/);
  });

  it("lays out the page and the share form by the room each has, which Settings' column takes from", async () => {
    // jsdom lays nothing out, so this checks the classes that do. On a computer Settings' column sits beside the
    // navigation, so a screen width (a viewport breakpoint such as lg: or sm:) says little about the page's: at 1024px
    // lg: left People with access a 160px column, and at 768px sm: squeezed the e-mail field to nothing and pushed Share
    // out of its card. Each grid's own container decides (a container query).
    await renderApp("/sharing", { seed });
    const people = await screen.findByRole("heading", { name: "People with access" });
    const roles = screen.getByRole("heading", { name: "What each role can do" });
    let columns = people.parentElement!;
    while (!columns.contains(roles)) columns = columns.parentElement!;
    const form = screen.getByLabelText("E-mail address").closest("form")!;
    const classes = (element: Element) => element.className.split(/\s+/);
    const switches = (element: Element) => classes(element).filter((name) => name.includes("grid-cols-"));
    // Two columns only from a 768px page, so People with access keeps at least 448px beside the roles' 300px.
    expect(classes(columns)).toContain("grid");
    expect(switches(columns)).toEqual(["@3xl:grid-cols-[minmax(0,1fr)_300px]"]);
    expect(columns.parentElement!.closest("[class~='@container']")).toBeTruthy();
    // Three columns only from a 448px form, so the e-mail field keeps about 180px beside the role and Share.
    expect(classes(form)).toContain("grid");
    expect(switches(form)).toEqual(["@md:grid-cols-[minmax(0,1fr)_180px_auto]"]);
    const container = form.parentElement!.closest("[class~='@container']");
    expect(container !== null && form.closest("[data-slot=card]")!.contains(container)).toBe(true);
  });

  it("lists the profiles shared with you, to open", async () => {
    const assign = vi.spyOn(browser, "assign").mockImplementation(() => {});
    const { server } = await renderApp("/sharing", {
      as: OTHER,
      seed: async (s) => {
        await seed(s);
        await s.call("POST", "/api/shares", { as: OWNER, body: { email: OTHER.email, role: "VIEWER" } });
      },
    });
    const shared = (await screen.findByText("Shared with you")).closest<HTMLElement>("[data-slot=card]")!;
    expect(await within(shared).findByText(OWNER.name!)).toBeTruthy();
    fireEvent.click(within(shared).getByRole("button", { name: "Open" }));
    const id = (await server.db.prepare("SELECT id FROM households WHERE org_id = ?").bind(OWNER.email).first<{ id: string }>())!.id;
    expect(assign).toHaveBeenCalledWith("/returns");
    expect(chosenProfile()).toBe(id);
    expect(window.localStorage.getItem(PROFILE_STORAGE_KEY)).toBe(id);
  });
});

describe("the profile switcher", () => {
  it("names whose returns are open and your role on them", async () => {
    await renderApp("/returns", { as: VIEWER, seed });
    expect(await screen.findByRole("button", { name: `Profile: ${OWNER.name}` })).toBeTruthy();
    expect(screen.getByText("Taxi · Viewer")).toBeTruthy();
    // The owner's returns are what is open.
    expect((await screen.findAllByText("Alex Martin")).length).toBeGreaterThan(0);
  });

  it("lists your own returns and those shared with you, and opens another", async () => {
    const assign = vi.spyOn(browser, "assign").mockImplementation(() => {});
    await renderApp("/returns", {
      as: OTHER,
      seed: async (s) => {
        await seed(s);
        await s.call("POST", "/api/shares", { as: OWNER, body: { email: OTHER.email, role: "EDITOR" } });
      },
    });
    const switcher = await screen.findByRole("button", { name: "Profile: Your returns" });
    fireEvent.keyDown(switcher, { key: "Enter" });
    const own = await screen.findByRole("menuitem", { name: /Your returns/ });
    expect(own.getAttribute("aria-current")).toBe("true");
    fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(OWNER.name!) }));
    expect(assign).toHaveBeenCalledWith("/returns");
    expect(chosenProfile()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("opens your own returns when the profile chosen in this browser is no longer shared with you", async () => {
    await renderApp("/returns", { as: OTHER, seed, profile: crypto.randomUUID() });
    expect(await screen.findByRole("button", { name: "Profile: Your returns" })).toBeTruthy();
    expect(chosenProfile()).toBeNull();
  });

  it("sends the open profile with every call", async () => {
    const { server } = await renderApp("/profile", { as: EDITOR, seed });
    const form = await screen.findByRole("form", { name: "Add a person" }).catch(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Add person" }));
      return screen.findByRole("form", { name: "Add a person" });
    });
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Jamie Martin" } });
    fireEvent.change(within(form).getByLabelText("Relationship"), { target: { value: "child" } });
    fireEvent.change(within(form).getByLabelText("Birth date"), { target: { value: "2019-06-20" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("button", { name: "Edit Jamie Martin" })).toBeTruthy();
    const owners = (await (await server.call("GET", "/api/people", { as: OWNER })).json()) as { people: Person[] };
    expect(owners.people.map((person) => person.name)).toContain("Jamie Martin");
  }, 60_000);
});

describe("what a share reaches", () => {
  const REACH = /^People you share this profile with can also open it with their own AI agents and API clients, never with more than the role you gave them\./;

  it("says on the Sharing page that a share reaches the person's AI agents and API clients too, at most at its role", async () => {
    await renderApp("/sharing", { seed });
    expect(await screen.findByText(REACH)).toBeTruthy();
    expect(screen.getByText(/it applies from their next request\.$/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "VIEWER" } });
    expect(screen.getByText(/They can open it in Taxi, and with their own AI agents and API clients, as Viewer\./)).toBeTruthy();
    // Beside the role, as its description.
    expect(screen.getByLabelText("Role").getAttribute("aria-describedby")).toBe(screen.getByText(/as Viewer\./).id);
  });

  it("tells someone a profile is shared with that their own agents open it too, and not that they share it", async () => {
    await renderApp("/sharing", {
      as: OTHER,
      seed: async (s) => {
        await seed(s);
        await s.call("POST", "/api/shares", { as: OWNER, body: { email: OTHER.email, role: "VIEWER" } });
      },
    });
    const shared = (await screen.findByText("Shared with you")).closest<HTMLElement>("[data-slot=card]")!;
    expect(await within(shared).findByText(/Your AI agents and API clients can open these too, with at most the role each was shared with you as\./)).toBeTruthy();
  });

  it("leaves the text about people you share with out for a Viewer, who shares nothing", async () => {
    await renderApp("/sharing", { as: VIEWER, seed });
    expect(await screen.findByText("People with access")).toBeTruthy();
    expect(screen.queryByText(REACH)).toBeNull();
  });

  it("tells an owner whose profile is shared on Returns until they dismiss it, which this browser remembers", async () => {
    const sharedSeed = async (s: TestServer) => {
      await seed(s);
      await s.call("POST", "/api/shares", { as: OWNER, body: { email: "pat@example.test", role: "EDITOR" } });
    };
    const { server } = await renderApp("/returns", { seed: sharedSeed });
    const notice = (await screen.findByText("Your shares reach AI agents and API clients too")).closest<HTMLElement>("[role=status]")!;
    expect(within(notice).getByText(REACH)).toBeTruthy();
    expect(within(notice).getByRole("link", { name: "Open Sharing" }).getAttribute("href")).toBe("/sharing");
    fireEvent.click(within(notice).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("Your shares reach AI agents and API clients too")).toBeNull());
    // Remembered in this browser only, for this profile: nothing is sent to the server.
    const profileOf = async (s: TestServer) => (await s.db.prepare("SELECT id FROM households WHERE org_id = ?").bind(OWNER.email).first<{ id: string }>())!.id;
    expect(window.localStorage.getItem(SHARE_REACH_NOTICE_KEY)).toBe(await profileOf(server));
    cleanup();
    // Back on Returns in this browser, with the notice dismissed for the profile: it stays away.
    await renderApp("/returns", {
      seed: async (s) => {
        await sharedSeed(s);
        window.localStorage.setItem(SHARE_REACH_NOTICE_KEY, await profileOf(s));
      },
    });
    expect((await screen.findAllByText("Alex Martin")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Your shares reach AI agents and API clients too")).toBeNull();
    window.localStorage.removeItem(SHARE_REACH_NOTICE_KEY);
  });

  it("shows no notice on Returns to an owner who shares with nobody, or to someone it is shared with", async () => {
    await renderApp("/returns", { seed });
    expect((await screen.findAllByText("Alex Martin")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Your shares reach AI agents and API clients too")).toBeNull();
  });

  it("shows no notice to an admin of someone else's profile", async () => {
    await renderApp("/returns", { as: ADMIN, seed });
    expect((await screen.findAllByText("Alex Martin")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Your shares reach AI agents and API clients too")).toBeNull();
  });
});
