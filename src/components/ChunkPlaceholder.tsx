/**
 * What a `<Suspense>` boundary shows while its chunk is in flight.
 *
 * Batch 11 split the bundle, which means there are now moments -- the first paint on a
 * cold cache, and only then -- when the query builder or the results grid is not on
 * screen yet. Two things have to be true of what stands in for them, and neither is
 * automatic:
 *
 * - **It has to reserve the space.** A zero-height fallback lets the card collapse and
 *   then jump when the chunk arrives. Every call site passes the height it is holding.
 * - **It has to be announced.** A sighted user sees a spinner; a screen-reader user gets
 *   nothing at all from a `<div>` that quietly swaps itself out. `role="status"` with
 *   `aria-live="polite"` makes the swap an announcement ("Loading the query builder"),
 *   and `aria-busy` marks the region while it lasts.
 *
 * The label is a noun phrase ("query builder", "results table") because it is read into
 * a sentence.
 */
import type React from "react";

import CircularProgress from "@mui/material/CircularProgress";

export interface ChunkPlaceholderProps {
  /** Pixels of vertical space to hold, so the layout does not jump. */
  height: number;
  /** Noun phrase for what is loading, read as "Loading the <label>". */
  label: string;
}

export function ChunkPlaceholder({
  height,
  label,
}: ChunkPlaceholderProps): React.ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      style={{
        minHeight: height,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <CircularProgress size={28} aria-hidden="true" />
      {/*
        Visually hidden rather than `aria-label` on the wrapper: a live region announces
        its text content, and an empty region with a label on it announces nothing when
        it changes.
      */}
      <span
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          overflow: "hidden",
          clip: "rect(0 0 0 0)",
          clipPath: "inset(50%)",
          whiteSpace: "nowrap",
        }}
      >
        Loading the {label}
      </span>
    </div>
  );
}

export default ChunkPlaceholder;
