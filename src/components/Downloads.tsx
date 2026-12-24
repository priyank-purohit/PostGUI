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
 * introduced and batch 7's `RightPane.tsx` header explains. It is gone for the reason
 * given there: an effect runs when a *named* value changes, so it cannot re-trigger
 * itself, and `react-hooks/exhaustive-deps` checks the list. There is exactly one effect
 * left, keyed on `[table, url]`.
 *
 * That is also a small behaviour change, declared rather than smuggled: the guarded
 * lifecycle fired on every render of the parent grid, because React builds a fresh props
 * object each time a parent renders. So a custom file name was wiped whenever the grid
 * re-rendered for an unrelated reason -- a cell edit, a sort, a page change. Now it
 * survives until the query or the table actually changes.
 */
import { useCallback, useEffect, useMemo, useState } from "react";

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
import { isCancellation, queryRows } from "../api/queries";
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
 * The ceiling a batch download raises `limit=` to before asking for a `Range` of it.
 * 2019's number, unchanged; PostgREST is the thing that decides how much it will
 * actually return.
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
  /**
   * How many rows the query matches in total, which is an estimate unless "Get exact row
   * count" was on. `null` before anything has been read and when nothing matched.
   */
  totalRows?: Nullable<number>;
  isLoggedIn?: boolean;
  token?: Nullable<string>;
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

export default function Downloads(props: DownloadsProps): React.JSX.Element {
  const { columns, data, dbIndex, isLoggedIn, table, token, totalRows, url } =
    props;

  const [format, setFormat] = useState<ExportFormat>("delimited");
  const [delimiterInput, setDelimiterInput] = useState<string>(",");
  /** The column the user picked, by name, or `null` for whichever column is first. */
  const [columnChosen, setColumnChosen] = useState<Nullable<string>>(null);
  const [includeHeader, setIncludeHeader] = useState<boolean>(true);
  const [batchDownload, setBatchDownload] = useState<boolean>(false);
  const [uniqueValuesOnly, setUniqueValuesOnly] = useState<boolean>(false);
  const [fileNameCustom, setFileNameCustom] = useState<string>("");
  const [batchSize, setBatchSize] = useState<BatchSize>("100K");
  const [batchLower, setBatchLower] = useState<number>(0);
  const [batchUpper, setBatchUpper] = useState<number>(100000);
  const [columnMenuAnchor, setColumnMenuAnchor] =
    useState<Nullable<HTMLElement>>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [snackBar, setSnackBar] = useState<Nullable<SnackBarMessage>>(null);

  /**
   * `NaN` must not reach the arithmetic below -- `Math.trunc(NaN / range) * range` is
   * `NaN`, and the 2019 code displayed the result. `RightPane` no longer sends one; this
   * narrowing is why it would not matter.
   */
  const knownTotalRows: number | null =
    typeof totalRows === "number" && Number.isFinite(totalRows)
      ? totalRows
      : null;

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

  const fileNameAuto = exportFileName({
    url,
    databaseUrl,
    format,
    delimiter,
    header: includeHeader,
    batchRange: batchDownload
      ? { lower: batchLower, upper: batchUpper, cap: MAX_ROWS_IN_DOWNLOAD }
      : null,
  });
  const fileName = fileNameCustom === "" ? fileNameAuto : fileNameCustom;

  /**
   * The only effect. A new query or a new table invalidates a name the user typed for
   * the old one, because the auto-generated name is derived from the URL.
   */
  useEffect(() => {
    setFileNameCustom("");
  }, [table, url]);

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
   * The batched read. `limit=` is raised to the ceiling and a `Range` header asks for
   * one window of it, with `count=exact` so the range arithmetic has a real total to
   * work against.
   *
   * **`Range` only works on a GET.** PostgREST 11 made it RFC 9110-conformant, and
   * `fetchRows` issues a GET; batch 4a verified the whole contract against v16.3. Do not
   * move this onto a POST to carry a longer query.
   */
  const fetchBatch = useCallback(async (): Promise<TableRow[]> => {
    const target = url.replace(
      /limit=\d*/g,
      `limit=${String(MAX_ROWS_IN_DOWNLOAD)}`
    );
    const result = await queryRows(target, {
      token: isLoggedIn === true && token !== null ? token : null,
      exactCount: true,
      range: `${String(batchLower)}-${String(batchUpper - 1)}`,
    });
    return result.rows;
  }, [batchLower, batchUpper, isLoggedIn, token, url]);

  /**
   * One export at a time: `Download` and `Copy` are disabled while one runs. It keeps the
   * options it was started with, so the rest of the form stays live.
   *
   * Being disabled does not stop a double click. Rows that are already on screen are saved
   * before its second press arrives, so that press is recognised by its `detail`, which
   * counts the presses. A press from the keyboard has a `detail` of 0.
   */
  const handleDownloadClick = useCallback(
    (event: React.MouseEvent): void => {
      if (event.detail > 1) {
        return;
      }
      void whileBusy(
        setBusy,
        async () => {
          const rows = batchDownload ? await fetchBatch() : data;
          const { chunks, mimeType } = documentFor(rows);
          saveBlob(await blobFromChunks(chunks, mimeType), fileName);
        },
        (error) => {
          if (!isCancellation(error)) {
            fail(error);
          }
        }
      );
    },
    [batchDownload, data, documentFor, fail, fetchBatch, fileName]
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
  }, [data, documentFor, fail]);

  const handleResetClick = useCallback((): void => {
    setFormat("delimited");
    setDelimiterInput(",");
    setColumnChosen(null);
    setIncludeHeader(true);
    setBatchDownload(false);
    setUniqueValuesOnly(false);
    setFileNameCustom("");
    setBatchSize("100K");
    setBatchLower(0);
    setBatchUpper(100000);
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
    setBatchLower(0);
    setBatchUpper(rowsPerBatch(size));
  }, []);

  /**
   * Step the window back. The last branch is what makes the first click land on
   * `0 .. size` from wherever the window happens to be.
   */
  const handlePreviousBatch = useCallback((): void => {
    const range = rowsPerBatch(batchSize);
    if (knownTotalRows !== null && batchLower - range > knownTotalRows) {
      setBatchLower(Math.trunc(knownTotalRows / range) * range);
      setBatchUpper(knownTotalRows);
    } else if (batchLower > 0 && batchLower - range >= 0) {
      setBatchUpper(batchLower);
      setBatchLower(batchLower - range);
    } else {
      setBatchLower(0);
      setBatchUpper(range);
    }
  }, [batchLower, batchSize, knownTotalRows]);

  /** Step the window forward, clamping the last one to the real row count. */
  const handleNextBatch = useCallback((): void => {
    const range = rowsPerBatch(batchSize);
    if (
      knownTotalRows !== null &&
      batchLower + range + range > knownTotalRows
    ) {
      setBatchLower(Math.trunc(knownTotalRows / range) * range);
      setBatchUpper(knownTotalRows);
    } else {
      setBatchLower(batchLower + range);
      setBatchUpper(batchLower + range + range);
    }
  }, [batchLower, batchSize, knownTotalRows]);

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
              style={knownTotalRows === null ? undefined : styleSheet.hidden}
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
                {groupDigits(batchLower)} to {groupDigits(batchUpper)} of{" "}
                {groupDigits(knownTotalRows)} rows
              </Typography>
            </div>
            <div style={styleSheet.inlineTextField3}>
              <IconButton
                onClick={handlePreviousBatch}
                color="primary"
                style={styleSheet.button}
                aria-label="Previous batch"
                size="large"
              >
                <NavigateBeforeIcon />
              </IconButton>
              <IconButton
                onClick={handleNextBatch}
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
            disabled={format === "delimitedColumn"}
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
          disabled={busy || format === "delimitedColumn"}
        >
          Download
        </Button>
        <Button
          color="primary"
          disabled={
            busy ||
            (format !== "delimitedColumn" &&
              format !== "json" &&
              format !== "xml")
          }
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
