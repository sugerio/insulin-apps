import { Fragment, type ReactNode } from "react";
import { collectStateDocs, countWord, joinList, latestDocsFiles, StateDocsError, type StateFragment } from "@/shared/docs/state-docs.ts";
import { DocLink, InApp, TOPIC_SLUGS, type DocSection, type TopicSlug } from "./parts.tsx";

// The states' text on the in-app Docs pages: each state's fragments from its docs file
// (rules/us/<year>/states/<code>/docs.md, shared/docs/state-docs.ts), and docs/fragments.md for places without a rules
// folder (Washington), bundled at build time, so a state's Docs are a change to its own folder. A fragment the app shows
// is written in a few marks of Markdown, rendered as the topics' own TSX would be:
//
//   a paragraph                  <p>
//   In Taxi: a paragraph         <InApp>
//   **words**                    <b>
//   [words](us-tax-basics#ohio)  <DocLink to="us-tax-basics" section="ohio">
//
// and a section (stateSections) starts with its heading, `## Ohio's Form IT 1040 {#ohio}`. Lines of a paragraph join
// with a space, as JSX joins them.

const FILES = import.meta.glob<string>(["/rules/us/*/states/*/docs.md", "/docs/fragments.md"], { query: "?raw", import: "default", eager: true });

/** Every slot's fragments, in order. */
export const STATE_DOCS: ReadonlyMap<string, readonly StateFragment[]> = collectStateDocs(
  latestDocsFiles(Object.entries(FILES).map(([file, source]) => ({ file: file.slice(1), source }))),
);

function fragments(slot: string): readonly StateFragment[] {
  const found = STATE_DOCS.get(slot);
  if (!found) throw new StateDocsError("src/app/pages/docs", `no state's docs file has the fragment ${slot}`);
  return found;
}

const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([a-z-]+)(?:#([a-z0-9-]+))?\)/g;
const MARKED = /\*\*|\]\(/;

/** A line of text with its bold words and links. */
function inline(text: string, file: string): ReactNode {
  const flat = text.replace(/\s*\n\s*/g, " ");
  const nodes: ReactNode[] = [];
  let at = 0;
  for (const match of flat.matchAll(INLINE)) {
    if (match.index > at) nodes.push(flat.slice(at, match.index));
    const [, bold, label, topic, section] = match;
    if (bold !== undefined) nodes.push(<b key={nodes.length}>{bold}</b>);
    else {
      if (!(TOPIC_SLUGS as readonly string[]).includes(topic!)) throw new StateDocsError(file, `the link to ${topic} names no topic of the Docs`);
      nodes.push(<DocLink key={nodes.length} to={topic as TopicSlug} section={section}>{label}</DocLink>);
    }
    at = match.index + match[0].length;
  }
  if (at < flat.length) nodes.push(flat.slice(at));
  return nodes.length === 1 && typeof nodes[0] === "string" ? nodes[0] : nodes;
}

/** A fragment's paragraphs. */
function blocks(text: string, file: string): ReactNode[] {
  return text.split(/\n\s*\n/).map((block, index) => {
    const inApp = /^In Taxi: ([\s\S]*)$/.exec(block);
    return inApp ? <InApp key={index}>{inline(inApp[1]!, file)}</InApp> : <p key={index}>{inline(block, file)}</p>;
  });
}

/** The slot's fragments as a sentence joins them: "A, B and C" (or "A, B or C"). */
export function stateList(slot: string, conjunction: "and" | "or" = "and"): ReactNode {
  const items = fragments(slot);
  if (items.every((each) => !MARKED.test(each.text))) return joinList(items.map((each) => each.text.replace(/\s*\n\s*/g, " ")), conjunction);
  const nodes: ReactNode[] = [];
  items.forEach((each, index) => {
    if (index > 0) nodes.push(index === items.length - 1 ? ` ${conjunction} ` : ", ");
    nodes.push(<Fragment key={each.state}>{inline(each.text, each.file)}</Fragment>);
  });
  return nodes;
}

/** The slot's fragments as a sentence joins them, as plain text, for a place that takes text only (a topic's summary). */
export function stateText(slot: string, conjunction: "and" | "or" = "and"): string {
  const items = fragments(slot);
  const marked = items.find((each) => MARKED.test(each.text));
  if (marked) throw new StateDocsError(marked.file, `the fragment ${slot} is plain text: no bold words or links`);
  return joinList(items.map((each) => each.text.replace(/\s*\n\s*/g, " ")), conjunction);
}

/** The text with a capital first letter, for a list that starts a sentence: capitalized(stateText(slot)), "The Virginia ...". */
export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The slot's fragments one after another in a paragraph, a space between each. */
export function stateRun(slot: string): ReactNode {
  return fragments(slot).map((each, index) => <Fragment key={each.state}>{index > 0 ? " " : null}{inline(each.text, each.file)}</Fragment>);
}

/** How many states the slots have together, in words ("eight"). */
export function stateCount(...slots: string[]): string {
  return countWord(new Set(slots.flatMap((slot) => fragments(slot).map((each) => each.state))).size);
}

/** The slot's fragments, each its paragraphs. */
export function stateBlocks(slot: string): ReactNode {
  return fragments(slot).map((each) => <Fragment key={each.state}>{blocks(each.text, each.file)}</Fragment>);
}

/** The slot's fragments as sections of a topic, with the topic's own sections placed among them by their order. */
export function stateSections(slot: string, places: readonly { order: number; section: DocSection }[] = []): DocSection[] {
  const fromStates = fragments(slot).map((each) => {
    const [heading = "", ...rest] = each.text.split("\n");
    const match = /^## (.+) \{#([a-z0-9-]+)\}$/.exec(heading);
    if (!match) throw new StateDocsError(each.file, `the section ${slot} starts with its heading: ## <title> {#<id>}`);
    return { order: each.order, section: { id: match[2]!, title: match[1]!, body: <>{blocks(rest.join("\n").trim(), each.file)}</> } };
  });
  return [...fromStates, ...places].sort((a, b) => a.order - b.order).map((each) => each.section);
}
