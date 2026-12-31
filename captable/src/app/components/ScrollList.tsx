import type { ReactNode } from "react";

/**
 * A section's list that scrolls by itself once it is taller than the limit; a shorter one takes only the room it needs.
 * It takes the keyboard's focus, so that the arrow keys scroll it. The padding keeps its items' focus rings unclipped.
 */
export function ScrollList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="-m-1 max-h-80 overflow-y-auto rounded-lg p-1 wrap-anywhere outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      role="region" aria-label={label} tabIndex={0} data-slot="scroll-list"
    >
      {children}
    </div>
  );
}
