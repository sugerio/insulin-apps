import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DOC_TOPICS } from "../../src/app/pages/docs/topics.ts";
import { OTHER, OWNER, VIEWER } from "../support/server.ts";
import { renderApp } from "./support.tsx";

describe("the in-app Docs", () => {
  it.each([
    ["an owner", OWNER],
    ["someone a profile is shared with as Viewer", VIEWER],
    ["someone who hasn't saved anything yet", OTHER],
  ])("are in the navigation for %s", async (_, as) => {
    await renderApp("/docs", { as });
    expect(within(await screen.findByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Docs" })).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 1, name: "Getting started" })).toBeTruthy();
  });

  it.each(DOC_TOPICS.map((topic) => [topic.slug, topic] as const))("render the topic %s with every section", async (slug, topic) => {
    await renderApp(`/docs/${slug}`);
    expect(await screen.findByRole("heading", { level: 1, name: topic.title })).toBeTruthy();
    for (const section of topic.sections) expect(screen.getByRole("heading", { level: 2, name: section.title })).toBeTruthy();
    if (topic.generalInformation) expect(screen.getByText("General information, not advice")).toBeTruthy();
  });

  it.each([
    ["tax-basics", /the CRA's own guides decide what applies/, /IRS/],
    ["us-tax-basics", /the IRS's own instructions decide what applies, and for a state return the state's/, /CRA/],
    ["glossary", /the CRA's for a Canadian return, the IRS's for a US federal return and the state's for a state return/, null],
  ] as const)("name on %s whose guides decide what applies", async (slug, names, notNamed) => {
    await renderApp(`/docs/${slug}`);
    const notice = (await screen.findByText("General information, not advice")).closest<HTMLElement>("[role=status]")!;
    expect(notice.textContent).toMatch(names);
    if (notNamed) expect(notice.textContent).not.toMatch(notNamed);
  });

  it("describe a US year's personal info, not only a Canadian one's", async () => {
    await renderApp("/docs/profile");
    for (const title of ["Filing status (a US year)", "Province and residency (a Canadian year)", "State and residency (a US year)", "About you and your dependants (a US year)"]) {
      expect(await screen.findByRole("heading", { level: 2, name: title })).toBeTruthy();
    }
    const article = screen.getByRole("article");
    expect(article.textContent).toMatch(/U\.S\. citizen or resident alien all year/);
    expect(article.textContent).toMatch(/Married filing separately/);
  });

  it("answers an unknown topic with page not found", async () => {
    await renderApp("/docs/nothing-here");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
  });
});
