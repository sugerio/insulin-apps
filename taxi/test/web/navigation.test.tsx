import "./setup.ts";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support.tsx";

// The shell's navigation: Taxi's sections, then Docs. A personal app has none of the platform's settings pages, so
// there is no Settings and no second level. The navigation collapses to its icons, and this browser remembers it.

const stored = () => JSON.parse(window.localStorage.getItem("insulin-nav") ?? "null") as unknown;

describe("the navigation", () => {
  it("has Returns, Profile, Sharing and Docs, and no Settings", async () => {
    await renderApp("/returns");
    const primary = await screen.findByRole("navigation", { name: "Primary" });
    expect(within(primary).getAllByRole("link").map((link) => link.textContent)).toEqual(["Returns", "Profile", "Sharing", "Docs"]);
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(document.getElementById("insulin-nav-section")).toBeNull();
  });

  it("collapses to its icons, and remembers it in this browser", async () => {
    await renderApp("/returns");
    fireEvent.click(await screen.findByRole("button", { name: "Collapse navigation" }));
    expect(stored()).toEqual({ l1: "collapsed", l2: "expanded" });
    const primary = screen.getByRole("navigation", { name: "Primary" });
    // Collapsed, each section is its icon, named by its tooltip.
    expect(within(primary).getByTitle("Sharing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(stored()).toEqual({ l1: "expanded", l2: "expanded" });
  });
});
