/**
 * The four hint chips above the data grid.
 *
 * This is `RightPaneChips.js`, rewritten as a function component. The class mirrored
 * four props into state through a `getDerivedStateFromProps` guarded by a `lastProps`
 * identity check, and then read the copies back out in `render` -- the same
 * hand-written derivation cache batch 8 found in `Downloads.js`. A function component
 * has no schedule to reconcile, so the mirror and the guard are simply the props.
 *
 * The one thing the mirror did carry was a discrepancy: `maxRows` defaulted to 250000
 * in the constructor and 100000 in `getDerivedStateFromProps`. Batch 4's comment noted
 * that no call site omits `maxRows`, so neither default was ever reached and picking
 * one would be an untested guess. There is one default now, and it is `RightPane`'s own
 * `MAX_ROWS_IN_OUTPUT`, which is the only value ever passed.
 */
import Chip from "@mui/material/Chip";
import { grey } from "@mui/material/colors";
import React, { useCallback, useRef, useState } from "react";

import FeatureDiscoveryPrompt from "./FeatureDiscoveryPrompt/FeatureDiscoveryPrompt";

/**
 * Was "Tip: Hold shift and click to multi-sort!". `react-table@6` supported sorting by
 * several columns at once; `@mui/x-data-grid`'s MIT tier forces
 * `disableMultipleColumnsSorting: true` (see DataGrid/useDataGridProps.js), so the
 * shift-click did nothing after batch 6 and the chip was advertising a feature the grid
 * no longer has. Drag-to-resize is what it gained in exchange.
 */
const TIP_RESIZE = "Tip: Drag a column edge to resize it!";
const TIP_ROW_LIMIT = "Increase row-limit for full result.";
const TIP_BATCH_DOWNLOAD = "Use Batch Download option.";

/** How long the pointer has to rest on a chip before its prompt opens. */
const HOVER_DELAY_MS = 250;

export interface RightPaneChipsProps {
  /** Rows in the response. */
  rows: Nullable<number>;
  /** Rows the query matches in total, when an exact count was asked for. */
  totalRows: Nullable<number>;
  /** The row limit the user set. */
  rowLimit: number;
  /** The application-wide ceiling on `rowLimit`. */
  maxRows?: number;
  increaseRowLimit: () => void;
}

/** `1234567` -> `1,234,567`, which is what the 2019 regex spelled inline three times. */
function withThousands(value: Nullable<number>): string {
  return String(value ?? 0).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Which of the three prompts is open, if any. Only one can be, so this is not a set. */
type OpenPrompt = "rowCount" | "rowLimit" | "batchDownload" | null;

export default function RightPaneChips(
  props: RightPaneChipsProps
): React.ReactElement {
  const { increaseRowLimit, maxRows = 250000, rowLimit, totalRows } = props;
  const rows = props.rows ?? 0;

  const [openPrompt, setOpenPrompt] = useState<OpenPrompt>(null);
  const timer = useRef<Nullable<ReturnType<typeof setTimeout>>>(null);

  /**
   * One timer for all three chips, which is what `this.timer` was. Hovering a second
   * chip before the first has opened cancels the first, so two prompts cannot be open
   * at once -- the behaviour the single field gave by accident and this gives on
   * purpose.
   */
  const openAfterDelay = useCallback((prompt: OpenPrompt) => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      setOpenPrompt(prompt);
    }, HOVER_DELAY_MS);
  }, []);

  const closeNow = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setOpenPrompt(null);
  }, []);

  /**
   * `totalRows >= 0` in the original, where `totalRows` could be `null` -- and `null >= 0`
   * is `true` in JavaScript, so a response whose `Content-Range` carried no total at all
   * produced "Displaying 25 of 0 rows". The `NaN` case (`0-24/*`, i.e. a query that did
   * not ask for an exact count) already answered `false` and is unchanged; only the
   * `null` one moves, from a wrong number to no number.
   */
  const hasTotal =
    totalRows !== null && !Number.isNaN(totalRows) && totalRows >= 0;
  const rowCountChipLabel = hasTotal
    ? `Displaying ${withThousands(rows)} of ${withThousands(totalRows)} rows`
    : `Displaying ${withThousands(rows)} rows`;

  return (
    <div style={styleSheet.row}>
      <FeatureDiscoveryPrompt
        onClose={closeNow}
        open={openPrompt === "rowCount"}
        backgroundColor={grey[600]}
        title="Rows in Data Table"
        subtractFromTopPos={60}
        opacity={0.95}
        description="Keep track of rows count to ensure full query result is displayed. Increase 'Row-limit' and enable 'Get exact row count' option to ensure full result."
      >
        <Chip
          color="secondary"
          variant="outlined"
          label={rowCountChipLabel}
          onMouseEnter={() => {
            openAfterDelay("rowCount");
          }}
          onMouseLeave={closeNow}
          key={1}
          style={styleSheet.chip}
        />
      </FeatureDiscoveryPrompt>

      {rows === rowLimit && rows !== maxRows ? (
        <FeatureDiscoveryPrompt
          onClose={closeNow}
          open={openPrompt === "rowLimit"}
          backgroundColor={grey[600]}
          title="Increase Row-limit"
          subtractFromTopPos={75}
          opacity={0.95}
          description="A higher row-limit can show more rows of the query result."
        >
          <Chip
            label={TIP_ROW_LIMIT}
            key={3}
            style={styleSheet.chip}
            onClick={increaseRowLimit}
            onMouseEnter={() => {
              openAfterDelay("rowLimit");
            }}
            onMouseLeave={closeNow}
          />
        </FeatureDiscoveryPrompt>
      ) : (
        <div />
      )}

      {rows === maxRows ? (
        <FeatureDiscoveryPrompt
          onClose={closeNow}
          open={openPrompt === "batchDownload"}
          backgroundColor={grey[600]}
          title="Batch Download Option"
          subtractFromTopPos={75}
          opacity={0.95}
          description="Can download data in batches when the full query result contains more than 2.5 million rows."
        >
          <Chip
            label={TIP_BATCH_DOWNLOAD}
            key={2}
            color="secondary"
            variant="outlined"
            style={styleSheet.chip}
            onMouseEnter={() => {
              openAfterDelay("batchDownload");
            }}
            onMouseLeave={closeNow}
          />
        </FeatureDiscoveryPrompt>
      ) : (
        <div />
      )}

      <Chip label={TIP_RESIZE} key={4} style={styleSheet.chip} />
    </div>
  );
}

const styleSheet = {
  chip: {
    margin: 5,
  },
  row: {
    display: "flex",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    marginTop: -30,
    marginRight: "1%",
  },
} as const;
