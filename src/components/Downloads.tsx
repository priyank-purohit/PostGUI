/**
 * The downloads pane: turn the rows on screen -- or a batch fetched for the purpose --
 * into a file or the clipboard.
 *
 * This was `Downloads.js`, 1,266 lines and the largest file in the repository, holding
 * 235 of the 874 lint warnings batch 7 left behind. Four things moved out of it and one
 * thing moved in.
 *
 * **Out.** Every byte of export text is now produced by `utils/exportFormats.ts`, which
 * is pure, owns the format, and is pinned by 34 tests; the blob and the clipboard are
 * `utils/download.ts`. What is left here is the form. `json2csv`, `js2xmlparser`,
 * `downloadjs` and `react-copy-to-clipboard` are gone from `package.json`, and with
 * `json2csv` went the `resolve.alias` in `vite.config.ts` that existed only to keep its
 * node-builtin imports out of a browser bundle.
 *
 * **In.** The file name is a *derived value* rather than state. `createFileName()` was a
 * method that computed a name, stored it with `setState`, and was re-invoked from eight
 * different `setState` callbacks -- one per control -- so that the name could keep up
 * with the form. It is `exportFileName(...)` called during render now, and those eight
 * callbacks are eight plain state setters.
 *
 * ## Why this is a function component
 *
 * `componentDidUpdate` carried the `prevProps === this.props` identity guard batch 4
 * introduced and batch 7's `RightPane.tsx` header explains. There is no effect in its
 * place. What a new table or query makes stale is reset while rendering, by comparing the
 * two with the ones last seen; see `seen` below.
 *
 * That is also a small behaviour change, declared rather than smuggled: the guarded
 * lifecycle fired on every render of the parent grid, because React builds a fresh props
 * object each time a parent renders. So a custom file name was wiped whenever the grid
 * re-rendered for an unrelated reason -- a cell edit, a sort, a page change. Now it
 * survives until the query or the table actually changes.
 */
import { useCallback, useMemo, useState } from "react";

import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import Divider from "@mui/material/Divider";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Paper from "@mui/material/Paper";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Snackbar from "@mui/material/Snackbar";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

import CloseIcon from "@mui/icons-material/Close";
import NavigateBeforeIcon from "@mui/icons-material/NavigateBefore";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";

import progressGif from "../resources/progress.gif";

import { failureOf } from "../api/errors";
import { describeFailure } from "../api/messages";
import { isCancellation, queryRowBatch } from "../api/queries";
import type { TableRow } from "../api/schemas";
import {
  blobFromChunks,
  copyText,
  saveBlob,
  textFromChunks,
} from "../utils/download";
import {
  columnValues,
  delimitedChunks,
  type ExportFormat,
  exportFileName,
  fastaChunks,
  jsonChunks,
  xmlChunks,
} from "../utils/exportFormats";
import * as lib from "../utils/library";

/**
 * What a batch download raises `limit=` to before asking for a `Range` of it. 2019's
 * number, unchanged. A batch that ends beyond it raises the limit further, because
 * PostgREST answers a range that lies outside the limit with an error; how much it will
 * actually return is its own decision.
 */
const MAX_ROWS_IN_DOWNLOAD = 2_500_000;

const BATCH_SIZES = ["10K", "25K", "100K", "250K"] as const;
type BatchSize = (typeof BATCH_SIZES)[number];

const EXPORT_FORMATS: readonly ExportFormat[] = [
  "delimited",
  "json",
  "xml",
  "fasta",
  "delimitedColumn",
];

function isExportFormat(value: string): value is ExportFormat {
  return EXPORT_FORMATS.some((format) => format === value);
}

function rowsPerBatch(size: BatchSize): number {
  return Number.parseInt(size.replace("K", ""), 10) * 1000;
}

/**
 * Where the batch with the last row starts. 20,000 rows in batches of 10,000 end with the
 * one at 10,000, not with an empty one at 20,000.
 */
function lastBatchStart(total: number, size: number): number {
  return Math.max(Math.ceil(total / size) - 1, 0) * size;
}

/** `1234567` -> `1,234,567`, and anything that is not a number -> `unknown`. */
function groupDigits(value: number | null): string {
  return value === null
    ? "unknown"
    : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export interface DownloadsProps {
  dbIndex: number;
  table: string;
  /** The *visible* columns. CSV and FASTA honour this; JSON and XML write whole rows. */
  columns: string[];
  data: TableRow[];
  /** The composed PostgREST URL the rows came from. Also the basis of the file name. */
  url: string;
  /** How many rows the query matches in total, or `null` when there is no telling. */
  totalRows?: Nullable<number>;
  /**
   * Whether `totalRows` is an estimate, which it is unless "Get exact row count" was on.
   * Taken for one when nobody says, because an estimate is trusted with less.
   */
  totalIsEstimate?: boolean;
  /**
   * Whether the table's columns are known. Until they are, `url` is about to change, and the
   * batch window and the file name start again when it does; see `seen` below.
   */
  ready?: boolean;
  /**
   * Whether `data` is the answer to the query. It is not while the answer is on its way, or
   * when there was none. A batch does not need it.
   */
  rowsLoaded?: boolean;
  isLoggedIn?: boolean;
  token?: Nullable<string>;
}

/** The total a batch reported, and the query it is the total of. Counted, not estimated. */
interface BatchTotal {
  url: string;
  rows: number;
}

interface SnackBarMessage {
  text: string;
  durationMs: number;
}

/** What to export and what to call it. One shape so `Download` and `Copy` agree. */
interface ExportDocument {
  chunks: Iterable<string>;
  mimeType: string;
}

/**
 * Runs one export with the busy flag raised, and lowers it whichever way the export
 * ended -- finished, failed, or cancelled. `Download` and `Copy` are both this, with
 * different work in the middle and a different idea of which errors deserve a message.
 *
 * It is a plain function at module scope, not two inline `try/catch/finally` blocks,
 * for two reasons. The skeleton was written out twice. And the React Compiler cannot
 * lower a `finally` clause: it reports `category: "Todo"` and gives up on the whole
 * enclosing *component*, which is why this file was the one function component in the
 * repository the compiler skipped from batch 10 until this moved. The compiler only
 * looks at components and hooks, so out here a `finally` is just JavaScript.
 *
 * Do not inline it again, and do not "simplify" it to a `try/catch` in the handler:
 * `babel-plugin-react-compiler` 1.0.0 also refuses a conditional, logical or
 * optional-chaining expression inside a `try` block, and both handlers have one.
 *
 * `work` is `async`, so anything it throws synchronously arrives as a rejection and
 * reaches the same `catch`. The returned promise rejects only if `onError` itself
 * throws -- exactly as the inline version did.
 */
async function whileBusy(
  setBusy: (busy: boolean) => void,
  work: () => Promise<void>,
  onError: (error: unknown) => void
): Promise<void> {
  setBusy(true);
  try {
    await work();
  } catch (error) {
    onError(error);
  } finally {
    setBusy(false);
  }
}

/**
 * What `Download` and `Copy` carry while they cannot be used.
 *
 * It is not `disabled`, because a browser takes the focus away from a button that is, and
 * somebody using the keyboard would lose their place with every download.
 */
function looksDisabled(waits: boolean): {
  "aria-disabled": boolean;
  className: string;
} {
  return { "aria-disabled": waits, className: waits ? "Mui-disabled" : "" };
}

export default function Downloads(props: DownloadsProps): React.JSX.Element {
  const {
    columns,
    data,
    dbIndex,
    isLoggedIn,
    ready = true,
    rowsLoaded = true,
    table,
    token,
    totalIsEstimate = true,
    totalRows,
    url,
  } = props;

  /**
   * `NaN` must not get any further: it is not equal to itself, so the comparison with
   * `seen` below would never settle. `RightPane` no longer sends one; this narrowing is
   * why it would not matter.
   */
  const gridTotal: number | null =
    typeof totalRows === "number" && Number.isFinite(totalRows)
      ? totalRows
      : null;

  const [format, setFormat] = useState<ExportFormat>("delimited");
  const [delimiterInput, setDelimiterInput] = useState<string>(",");
  /** The column the user picked, by name, or `null` for whichever column is first. */
  const [columnChosen, setColumnChosen] = useState<Nullable<string>>(null);
  const [includeHeader, setIncludeHeader] = useState<boolean>(true);
  const [batchDownload, setBatchDownload] = useState<boolean>(false);
  const [uniqueValuesOnly, setUniqueValuesOnly] = useState<boolean>(false);
  const [fileNameCustom, setFileNameCustom] = useState<string>("");
  const [batchSize, setBatchSize] = useState<BatchSize>("100K");
  const [batchStart, setBatchStart] = useState<number>(0);
  const [batchTotal, setBatchTotal] = useState<Nullable<BatchTotal>>(null);
  const [columnMenuAnchor, setColumnMenuAnchor] =
    useState<Nullable<HTMLElement>>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [snackBar, setSnackBar] = useState<Nullable<SnackBarMessage>>(null);

  /**
   * The total to count batches against, if there is one to rely on. The one a batch
   * reported comes first, because it is a count and newer than the grid's.
   */
  const exactTotal =
    batchTotal?.url === url
      ? batchTotal.rows
      : totalIsEstimate
        ? null
        : gridTotal;
  const batchRows = rowsPerBatch(batchSize);
  const lastStart =
    exactTotal === null ? Infinity : lastBatchStart(exactTotal, batchRows);

  /**
   * The table, the query and the total that the state above was last checked against.
   *
   * Another table or query starts again at the first batch, and invalidates a name the user
   * typed for the old one, because the auto-generated name is derived from the URL. A new
   * total for the same query means that the grid has read the rows again, so it replaces
   * the one a batch reported.
   *
   * A window past the last row goes back to the last batch, whether `Next` put it there or
   * a count that came in later did. An estimate moves nothing: the rows after it may exist.
   */
  const [seen, setSeen] = useState({ gridTotal, table, url });
  const queryChanged = seen.table !== table || seen.url !== url;
  if (queryChanged || seen.gridTotal !== gridTotal) {
    setSeen({ gridTotal, table, url });
    setBatchTotal(null);
    if (queryChanged) {
      setBatchStart(0);
      setFileNameCustom("");
    }
  } else if (batchStart > lastStart) {
    setBatchStart(lastStart);
  }

  const batchEnd = batchStart + batchRows;
  const batchUpper =
    exactTotal === null ? batchEnd : Math.min(batchEnd, exactTotal);
  const batchLimit = Math.max(MAX_ROWS_IN_DOWNLOAD, batchEnd);

  /** `\t` typed into the delimiter box is two characters until it gets here. */
  const delimiter = delimiterInput.replace(/\\t/g, "\t");
  const databaseUrl = lib.getDbConfig(dbIndex, "url") ?? "";

  /**
   * The FASTA option only appears when the table has a column named in
   * `config.json`'s `seq_column_names` -- this is a tool that was written for
   * bioinformatics databases and left the affordance in for everyone else.
   */
  const sequenceColumn = useMemo<string | null>(() => {
    const names = lib.getValueFromConfig("seq_column_names");
    return columns.find((column) => lib.inArray(column, names)) ?? null;
  }, [columns]);

  /**
   * Without a sequence column there is no FASTA to write, and the option is hidden. So the
   * format goes back to the default, as if the user had picked it, and like every change of
   * format that clears a name that was typed for the old one.
   */
  if (format === "fasta" && sequenceColumn === null) {
    setFormat("delimited");
    setFileNameCustom("");
  }

  /**
   * A choice is forgotten as soon as its column is not on offer any more, because it was
   * hidden or because another table was selected. It is not kept for when the column comes
   * back: the picker has named the first column since, and a choice from some tables ago
   * would replace it with nobody having touched it.
   */
  if (columnChosen !== null && !columns.includes(columnChosen)) {
    setColumnChosen(null);
  }
  const chosenColumn = columnChosen ?? columns[0] ?? "";

  const fileNameFor = useCallback(
    (range: Nullable<{ lower: number; upper: number }>): string =>
      fileNameCustom === ""
        ? exportFileName({
            url,
            databaseUrl,
            format,
            delimiter,
            header: includeHeader,
            batchRange: range === null ? null : { ...range, cap: batchLimit },
          })
        : fileNameCustom,
    [
      batchLimit,
      databaseUrl,
      delimiter,
      fileNameCustom,
      format,
      includeHeader,
      url,
    ]
  );
  const fileName = fileNameFor(
    batchDownload ? { lower: batchStart, upper: batchUpper } : null
  );

  const fail = useCallback((error: unknown): void => {
    const failure = failureOf(error);
    setSnackBar({
      text:
        failure === null
          ? error instanceof Error
            ? error.message
            : String(error)
          : describeFailure(failure, "rows"),
      durationMs: 8000,
    });
  }, []);

  const documentFor = useCallback(
    (rows: TableRow[]): ExportDocument => {
      switch (format) {
        case "json":
          return { chunks: jsonChunks(rows), mimeType: "application/json" };
        case "xml":
          return {
            chunks: xmlChunks(rows, table),
            mimeType: "application/xml",
          };
        case "fasta":
          return {
            chunks: fastaChunks(rows, {
              columns,
              sequenceColumn: sequenceColumn ?? "",
            }),
            mimeType: "text/plain",
          };
        case "delimitedColumn":
          return {
            chunks: [columnValues(rows, chosenColumn, uniqueValuesOnly)],
            mimeType: "text/plain",
          };
        case "delimited":
          return {
            chunks: delimitedChunks(rows, {
              columns,
              delimiter,
              header: includeHeader,
            }),
            // The 2019 code gave every export `text/plain`. The extension already says
            // what the file is; the blob's type may as well agree with it.
            mimeType:
              delimiter === ","
                ? "text/csv"
                : delimiter === "\t"
                  ? "text/tab-separated-values"
                  : "text/plain",
          };
      }
    },
    [
      chosenColumn,
      columns,
      delimiter,
      format,
      includeHeader,
      sequenceColumn,
      table,
      uniqueValuesOnly,
    ]
  );

  /**
   * The rows to export and the name to save them under.
   *
   * A batch is named after the rows that came back, because until then the pane may only
   * have an estimate of where the last one ends. `null` means that the batch starts after
   * the last row; the total that came with that answer has moved the window back by the
   * time the message is up.
   *
   * `limit=` is raised in the address and a `Range` header asks for one window of it. Only
   * the last `limit=` is the parameter: any other one is part of a value in the filter.
   */
  const rowsToSave = useCallback(async (): Promise<
    Nullable<{ rows: TableRow[]; name: string }>
  > => {
    if (!batchDownload) {
      return { rows: data, name: fileName };
    }
    const { rows, total } = await queryRowBatch(
      url.replace(/limit=\d*$/, `limit=${String(batchLimit)}`),
      {
        start: batchStart,
        size: batchRows,
        token: isLoggedIn === true ? (token ?? null) : null,
      }
    );
    if (total !== null) {
      setBatchTotal({ url, rows: total });
      if (batchStart > 0 && batchStart >= total) {
        const last = lastBatchStart(total, batchRows);
        setSnackBar({
          text: `Nothing was saved, because this batch starts after the last row. ${table} has ${groupDigits(total)} matching rows, so its last batch is ${groupDigits(last)} to ${groupDigits(total)}.`,
          durationMs: 8000,
        });
        return null;
      }
    }
    return {
      rows,
      name: fileNameFor({
        lower: batchStart,
        upper: batchStart + rows.length,
      }),
    };
  }, [
    batchDownload,
    batchLimit,
    batchRows,
    batchStart,
    data,
    fileName,
    fileNameFor,
    isLoggedIn,
    table,
    token,
    url,
  ]);

  /**
   * One export at a time, and none before there is something to export: `Download` and `Copy`
   * look disabled until then, and ignore being pressed. An export keeps the options it was
   * started with, so the rest of the form stays live.
   */
  const copyWaits = busy || !ready || !rowsLoaded;
  const downloadWaits = busy || !ready || !(rowsLoaded || batchDownload);

  /**
   * Being busy does not stop a double click: rows that are already on screen are saved
   * before its second press arrives. That press is recognised by its `detail`, which counts
   * the presses. A press from the keyboard has a `detail` of 0.
   */
  const handleDownloadClick = useCallback(
    (event: React.MouseEvent): void => {
      if (downloadWaits || event.detail > 1) {
        return;
      }
      void whileBusy(
        setBusy,
        async () => {
          const file = await rowsToSave();
          if (file !== null) {
            const { chunks, mimeType } = documentFor(file.rows);
            saveBlob(await blobFromChunks(chunks, mimeType), file.name);
          }
        },
        (error) => {
          if (!isCancellation(error)) {
            fail(error);
          }
        }
      );
    },
    [documentFor, downloadWaits, fail, rowsToSave]
  );

  /**
   * Copy goes through the same generators and then flattens them, because the clipboard
   * has no streaming form. It is only offered for the three formats small enough for
   * that to be reasonable -- the `Copy` button is disabled for the rest.
   *
   * All three report their result now. In 2019 only "Copy single column values" showed
   * a snackbar; JSON and XML copied in silence, and on failure left the progress
   * indicator spinning forever because `copyLoading` was only cleared on success.
   */
  const handleCopyClick = useCallback((): void => {
    if (copyWaits) {
      return;
    }
    void whileBusy(
      setBusy,
      async () => {
        const copied = await copyText(textFromChunks(documentFor(data).chunks));
        setSnackBar({
          text: copied ? "Copied!" : "Error copying data ...",
          durationMs: 2500,
        });
      },
      fail
    );
  }, [copyWaits, data, documentFor, fail]);

  const handleResetClick = useCallback((): void => {
    setFormat("delimited");
    setDelimiterInput(",");
    setColumnChosen(null);
    setIncludeHeader(true);
    setBatchDownload(false);
    setUniqueValuesOnly(false);
    setFileNameCustom("");
    setBatchSize("100K");
    setBatchStart(0);
  }, []);

  /**
   * The delimiter `TextField` lives *inside* the `RadioGroup`, so every keystroke in it
   * bubbles a change event the group reads as a selection -- typing `;` would otherwise
   * set `fileFormat` to `";"`. 2019 guarded this by comparing `event.target.id` against
   * `"delimiterInput"`; checking that the value names a format it knows is the same
   * guard without the coupling to an element id, and it is the narrowing `setFormat`
   * needs anyway.
   */
  const handleFormatChange = useCallback(
    (_event: React.ChangeEvent<HTMLInputElement>, value: string): void => {
      if (isExportFormat(value)) {
        setFormat(value);
        setFileNameCustom("");
      }
    },
    []
  );

  const handleDelimiterChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      const next = event.target.value;
      if (next.length === 0) {
        setDelimiterInput(",");
        setFileNameCustom("");
      } else if (next.length <= 5) {
        setDelimiterInput(next);
        setFileNameCustom("");
      }
    },
    []
  );

  const handleBatchSizeClick = useCallback((size: BatchSize): void => {
    setBatchSize(size);
    setBatchStart(0);
  }, []);

  const handlePreviousBatch = useCallback((): void => {
    setBatchStart((start) => Math.max(start - batchRows, 0));
  }, [batchRows]);

  /** `lastStart` above is what keeps this from going past the end. */
  const handleNextBatch = useCallback((): void => {
    setBatchStart((start) => start + batchRows);
  }, [batchRows]);

  const batchOptionsHidden = !batchDownload || format === "delimitedColumn";

  return (
    <>
      <Paper elevation={2} style={styleSheet.topMargin}>
        {/* `component="h2"`: see the note in RightPane.tsx on the document outline. */}
        <Typography
          variant="subtitle1"
          component="h2"
          style={styleSheet.cardcardMarginLeftTop}
        >
          Download Query Results
        </Typography>

        {/* FILE FORMAT RADIO GROUP */}
        <Typography variant="body1" style={styleSheet.cardcardMarginLeftTop}>
          File Format
        </Typography>
        <FormControl variant="standard" component="fieldset" required>
          <RadioGroup
            onChange={handleFormatChange}
            value={format}
            style={styleSheet.cardcardMarginLeftTop}
          >
            <FormControlLabel
              label="Delimited file (spreadsheet)"
              value="delimited"
              control={<Radio />}
            />
            {format === "delimited" && (
              <TextField
                variant="standard"
                required
                onChange={handleDelimiterChange}
                label={"Use , or \\t delimiter for sheet"}
                value={delimiterInput}
                style={styleSheet.inlineTextField}
                id="delimiterInput"
                type="text"
                margin="none"
                fullWidth={true}
              />
            )}
            <FormControlLabel
              label="JSON File"
              value="json"
              control={<Radio />}
            />
            <FormControlLabel
              label="XML File"
              value="xml"
              control={<Radio />}
            />
            <FormControlLabel
              label="FASTA File"
              value="fasta"
              control={<Radio />}
              style={sequenceColumn === null ? styleSheet.hidden : undefined}
            />

            {format === "fasta" && (
              <Typography style={styleSheet.inlineTextField}>
                Note: FASTA header is composed from visible columns
              </Typography>
            )}

            <FormControlLabel
              label="Copy single column values"
              value="delimitedColumn"
              control={<Radio />}
            />
            {/* The column picker is rendered below rather than here: RadioGroup does
                not accept a <span> child. */}
          </RadioGroup>
        </FormControl>
        {format === "delimitedColumn" && (
          <span>
            <List style={styleSheet.inlineTextFieldSpan}>
              <ListItemButton
                onClick={(event) => {
                  setColumnMenuAnchor(event.currentTarget);
                }}
                aria-haspopup="true"
                aria-controls="columnMenu"
              >
                <ListItemText
                  primary="Choose a column"
                  secondary={chosenColumn}
                />
              </ListItemButton>
            </List>
            <Menu
              open={columnMenuAnchor !== null}
              onClose={() => {
                setColumnMenuAnchor(null);
              }}
              id="columnMenu"
              anchorEl={columnMenuAnchor}
            >
              {columns.map((option) => (
                <MenuItem
                  selected={option === chosenColumn}
                  onClick={() => {
                    setColumnChosen(option);
                    setColumnMenuAnchor(null);
                  }}
                  key={option}
                >
                  {option}
                </MenuItem>
              ))}
            </Menu>
            <FormControlLabel
              style={styleSheet.cardMarginLeft}
              control={
                <Checkbox
                  color="secondary"
                  onChange={() => {
                    setUniqueValuesOnly(!uniqueValuesOnly);
                  }}
                  value="copyUniqueValuesOnly"
                />
              }
              checked={uniqueValuesOnly}
              label={"Copy unique values only"}
            />
          </span>
        )}

        {/* ADDITIONAL DOWNLOADS OPTIONS */}
        <Typography variant="body1" style={styleSheet.cardcardMarginLeftTop}>
          Options
        </Typography>
        <FormGroup style={styleSheet.cardcardMarginLeftTop}>
          <FormControlLabel
            label={"Batch download"}
            control={
              <Checkbox
                onChange={() => {
                  setBatchDownload(!batchDownload);
                }}
                value="batchDownloadCheckBox"
              />
            }
            disabled={format === "delimitedColumn"}
            checked={batchDownload}
          />
          <span
            style={
              batchOptionsHidden
                ? styleSheet.hidden
                : styleSheet.inlineTextField1
            }
          >
            <div
              style={
                exactTotal === null && gridTotal === null
                  ? undefined
                  : styleSheet.hidden
              }
            >
              <Typography variant="body2" style={styleSheet.inlineTextField1}>
                Re-run query with "Get exact row count" option selected
              </Typography>
            </div>
            <>
              {BATCH_SIZES.map((size) => (
                <Button
                  key={size}
                  onClick={() => {
                    handleBatchSizeClick(size);
                  }}
                  color={batchSize === size ? "primary" : "inherit"}
                  style={styleSheet.button}
                >
                  {size}
                </Button>
              ))}
            </>
            <div style={styleSheet.inlineTextField}>
              <Typography variant="body1" style={styleSheet.inlineTextField}>
                {groupDigits(batchStart)} to {groupDigits(batchUpper)} of{" "}
                {exactTotal === null && gridTotal !== null ? "~" : ""}
                {groupDigits(exactTotal ?? gridTotal)} rows
              </Typography>
            </div>
            <div style={styleSheet.inlineTextField3}>
              <IconButton
                onClick={handlePreviousBatch}
                disabled={!ready}
                color="primary"
                style={styleSheet.button}
                aria-label="Previous batch"
                size="large"
              >
                <NavigateBeforeIcon />
              </IconButton>
              <IconButton
                onClick={handleNextBatch}
                disabled={!ready}
                color="primary"
                style={styleSheet.button}
                aria-label="Next batch"
                size="large"
              >
                <NavigateNextIcon />
              </IconButton>
            </div>
          </span>

          <FormControlLabel
            label={"Include table headers"}
            control={
              <Checkbox
                onChange={() => {
                  setIncludeHeader(!includeHeader);
                }}
                disabled={format !== "delimited"}
                value="tableHeader"
              />
            }
            checked={includeHeader}
          />
        </FormGroup>

        {/* FILE NAME INPUT */}
        <FormGroup style={styleSheet.cardcardMarginBottomRight}>
          <TextField
            variant="standard"
            required
            disabled={format === "delimitedColumn" || !ready}
            id="fileNameInput"
            type="text"
            label="File name"
            onChange={(event) => {
              setFileNameCustom(event.target.value);
            }}
            value={fileName}
            style={styleSheet.cardMarginLeft}
            margin="normal"
          />
        </FormGroup>

        {busy ? (
          <img src={progressGif} width="100%" alt="Progress indicator" />
        ) : (
          <Divider />
        )}

        <Button
          color="primary"
          style={styleSheet.button}
          onClick={handleDownloadClick}
          disabled={format === "delimitedColumn"}
          {...looksDisabled(downloadWaits)}
        >
          Download
        </Button>
        <Button
          color="primary"
          disabled={
            format !== "delimitedColumn" &&
            format !== "json" &&
            format !== "xml"
          }
          {...looksDisabled(copyWaits)}
          style={styleSheet.button}
          onClick={handleCopyClick}
        >
          Copy
        </Button>
        <Button style={styleSheet.floatRight} onClick={handleResetClick}>
          Reset
        </Button>
      </Paper>

      {/*
        `autoHideDuration` rather than a `this.timer` chain of `setTimeout`s that was
        never cleared on unmount, and an `onClose` that closes *this* -- 2019's pointed
        at `handleRequestClose`, which closed the column menu, so the snackbar's own X
        did nothing.
      */}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={snackBar !== null}
        autoHideDuration={snackBar?.durationMs ?? null}
        onClose={() => {
          setSnackBar(null);
        }}
        message={<span id="message-id">{snackBar?.text ?? ""}</span>}
        action={
          <IconButton
            key="close"
            aria-label="Close"
            color="secondary"
            style={styleSheet.close}
            onClick={() => {
              setSnackBar(null);
            }}
            size="large"
          >
            <CloseIcon />
          </IconButton>
        }
        slotProps={{ content: { "aria-describedby": "message-id" } }}
      />
    </>
  );
}

const styleSheet = {
  inlineTextField: {
    marginLeft: 34,
  },
  inlineTextField1: {
    float: "none",
    margin: "0 auto",
  },
  inlineTextField3: {
    marginLeft: 135,
  },
  button: {
    marginBottom: 4,
  },
  topMargin: {
    marginTop: 16,
  },
  cardMarginLeft: {
    // For items within the same section
    marginLeft: 32,
  },
  cardcardMarginLeftTop: {
    // For a new section
    marginLeft: 16,
    paddingTop: 16,
  },
  inlineTextFieldSpan: {
    marginLeft: 48,
    width: "275px",
  },
  cardcardMarginBottomRight: {
    // For a new section
    marginRight: 16,
    paddingBottom: 16,
  },
  hidden: {
    display: "none",
  },
  /**
   * `style={styleSheet.button && styleSheet.floatRight}` is what the Reset button
   * carried, and `&&` on two objects is the second one -- so it never had the 4px
   * bottom margin the expression looks like it asks for. Written out.
   */
  floatRight: {
    float: "right",
  },
  /** `styleSheet.close` was referenced and never defined, so it was `undefined`. */
  close: {},
} as const;
