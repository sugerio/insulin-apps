import "./setup.ts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Person, TaxYear } from "#shared";
import { goldenInput } from "../support/golden.ts";
import { OWNER, type TestServer } from "../support/server.ts";
import { renderApp } from "./support.tsx";

// Finish's download button wraps its label on a phone (SUG-14041, was SUG-12504; PR #256's e2e E04): the shared Button
// keeps its label on one line at a fixed height (`whitespace-nowrap`, `shrink-0`, and `h-7` for `size="sm"`), so at
// 375 px "Download the forms that are out and the list (PDF)" stuck out of its card, clipped at "(PD". This button
// alone lets its label wrap and grow, and keeps the whole label as its name. jsdom lays out nothing: the classes are
// what this test can see, and the e2e measures the button at 390, 375 and 320 px.

const LONGEST = "Download the forms that are out and the list (PDF)";

/**
 * Avery, single in Connecticut with $15,000 of wages (us-2026/ct-eitc-no-child-15000): a finished 2026 return whose
 * Connecticut forms Taxi lists, and whose earned income credit asks Schedule 3-A, not out yet. So it gets the longest label.
 */
async function seed(server: TestServer): Promise<void> {
  const input = goldenInput("us-2026/ct-eitc-no-child-15000");
  const call = async <T,>(method: string, path: string, body: unknown) => {
    const response = await server.call(method, path, { as: OWNER, body });
    expect(response.status, `${method} ${path}`).toBeLessThan(300);
    return (await response.json()) as T;
  };
  const [each] = input.people;
  const person = await call<Person>("POST", "/api/people", { name: each!.name, relationship: each!.role, birthDate: each!.birthDate });
  let year = await call<TaxYear>("POST", "/api/years", { year: 2026, country: "us", people: [person.id] });
  year = await call<TaxYear>("PUT", "/api/years/2026-us/personal-info", { revision: year.revision, maritalStatus: "single", adults: [{ personId: person.id, province: each!.province, residentAllYear: true }] });
  for (const slip of input.slips) {
    year = await call<TaxYear>("POST", "/api/years/2026-us/slips", { revision: year.revision, personId: person.id, type: slip.type, issuer: slip.issuer, boxes: slip.boxes });
  }
  year = await call<TaxYear>("PUT", "/api/years/2026-us/answers", { revision: year.revision, personId: person.id, answers: input.answers[each!.id] });
  year = await call<TaxYear>("POST", "/api/years/2026-us/slips/confirm", { revision: year.revision });
  expect(year.returns[0]!.steps.finish).toBe("done");
}

describe("Finish's download button", () => {
  it("lets its longest label wrap and grow, with the whole label as its name", async () => {
    await renderApp("/returns/2026-us/finish", { seed });
    const forms = await screen.findByRole("region", { name: "Your forms" });
    // Connecticut's forms are listed, and Schedule 3-A isn't out: the longest of the five labels.
    expect(within(within(forms).getByRole("list", { name: "Forms not out yet" })).getByText(/^IRS:/).textContent).toContain("Schedule 3-A (Form 1040)");
    const button = within(forms).getByRole("button", { name: LONGEST });
    const classes = button.className.split(/\s+/);
    // The label may wrap, and the button may shrink to its card's width and grow taller than one line.
    expect(classes).toContain("whitespace-normal");
    expect(classes).not.toContain("whitespace-nowrap");
    expect(classes).not.toContain("shrink-0");
    expect(classes).not.toContain("h-7");
    expect(classes.filter((each) => /^h-/.test(each))).toEqual(["h-auto"]);
    // Its icon stays beside the label's first line, and isn't part of its name.
    expect(classes).toContain("items-start");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(button.textContent).toBe(LONGEST);
  });
});
