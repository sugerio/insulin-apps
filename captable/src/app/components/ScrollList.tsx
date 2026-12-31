import type { ReactNode } from "react";

/**
 * A section's list that scrolls by itself once it is taller than the limit; a shorter one takes only the room it needs.
 * It takes the keyboard's focus, so that the arrow keys scroll it. The padding keeps its items' focus rings unclipped,
 * and the scroll padding keeps them so when Tab scrolls an item into view: without it the item lands flush with the
 * list's edge.
 * It is positioned, so that its items' visually hidden text (absolutely positioned) scrolls and is clipped with them;
 * otherwise that text keeps its place below the list and leaves blank space under the page.
 */
export function ScrollList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="relative -m-1 max-h-80 scroll-py-1 overflow-y-auto rounded-lg p-1 wrap-anywhere outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      role="region" aria-label={label} tabIndex={0} data-slot="scroll-list"
    >
      {children}
    </div>
  );
}
