import React, { Component } from "react";
import Chip from "@mui/material/Chip";

import FeatureDiscoveryPrompt from "./FeatureDiscoveryPrompt/FeatureDiscoveryPrompt";
import { grey } from '@mui/material/colors';

export default class RightPaneChips extends Component {
  constructor(props) {
    super(props);

    // rows = number of rows in response
    // totalRows = number of rows in query result (i.e. full result count)
    // rowLimit = user set row limit
    // maxRows = app wide limit on max value for rowLimit
    this.state = {
      // Identity of the props object the state below was derived from. See
      // getDerivedStateFromProps. Seeded here so the first render does not re-derive
      // what the constructor has just set.
      lastProps: props,
      rows: props.rows ? props.rows : 0,
      totalRows: props.totalRows ? props.totalRows : 0,
      rowLimit: props.rowLimit ? props.rowLimit : 2500,
      maxRows: props.maxRows ? props.maxRows : 250000,
      // Was "Tip: Hold shift and click to multi-sort!". `react-table@6` supported
      // sorting by several columns at once; `@mui/x-data-grid`'s MIT tier forces
      // `disableMultipleColumnsSorting: true` (see DataGrid/useDataGridProps.js), so the
      // shift-click did nothing after batch 6 and the chip was advertising a feature the
      // grid no longer has. Drag-to-resize is what it gained in exchange.
      tip: "Tip: Drag a column edge to resize it!",
      tip2: "Increase row-limit for full result.",
      title2: "",
      tip3: "Use Batch Download option.",
      isTip1FdpOpen: false,
      isTip2FdpOpen: false,
      isTip3FdpOpen: false,
    };
  }

  /**
   * Was `componentWillReceiveProps`, which copied four props into state on every parent
   * render. Pure derivation, so it becomes `getDerivedStateFromProps`.
   *
   * The two lifecycles do not fire on the same schedule: the old one ran only when the
   * parent re-rendered, the new one runs before *every* render including the ones this
   * component's own `setState` causes -- and this component calls `setState` from six
   * hover handlers. Re-deriving there would be harmless for these four values, but it
   * would be wrong the moment a value became editable, so the props object is kept in
   * state and compared by identity. React hands a fresh props object to every parent
   * render and reuses the existing one for a self-inflicted re-render, which is exactly
   * the distinction componentWillReceiveProps made.
   *
   * The `maxRows` default differs between the constructor (250000) and here (100000).
   * That is verbatim from the 2019 code and is left alone: no call site omits `maxRows`,
   * so neither default is ever reached, and changing one would be an untested guess at
   * which was intended.
   */
  static getDerivedStateFromProps(props, state) {
    if (props === state.lastProps) {
      return null;
    }
    return {
      lastProps: props,
      rows: props.rows ? props.rows : 0,
      totalRows: props.totalRows ? props.totalRows : 0,
      rowLimit: props.rowLimit ? props.rowLimit : 2500,
      maxRows: props.maxRows ? props.maxRows : 100000,
    };
  }
  render() {
    let rowCountChipLabel =
      "Displaying " +
      String(this.props.rows || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
      " rows";
    if (this.props.totalRows >= 0) {
      rowCountChipLabel =
        "Displaying " +
        String(this.props.rows || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
        " of " +
        String(this.props.totalRows || 0).replace(
          /\B(?=(\d{3})+(?!\d))/g,
          ","
        ) +
        " rows";
    }
    return (
      <div style={styleSheet.row}>
        <FeatureDiscoveryPrompt
          onClose={() => this.setState({ isTip1FdpOpen: false })}
          open={this.state.isTip1FdpOpen}
          backgroundColor={grey[600]}
          title="Rows in Data Table"
          subtractFromTopPos={60}
          opacity={0.95}
          description="Keep track of rows count to ensure full query result is displayed. Increase 'Row-limit' and enable 'Get exact row count' option to ensure full result."
        >
          <Chip
            color={"secondary"}
            variant="outlined"
            label={rowCountChipLabel}
            onMouseEnter={() => {
              this.timer = setTimeout(() => {
                this.setState({
                  isTip1FdpOpen: true,
                });
              }, 250);
            }}
            onMouseLeave={() => {
              this.setState({ isTip1FdpOpen: false });
              clearTimeout(this.timer);
            }}
            key={1}
            style={styleSheet.chip}
          />
        </FeatureDiscoveryPrompt>

        {this.state.rows === this.state.rowLimit &&
        this.state.rows !== this.state.maxRows ? (
          <FeatureDiscoveryPrompt
            onClose={() => this.setState({ isTip2FdpOpen: false })}
            open={this.state.isTip2FdpOpen}
            backgroundColor={grey[600]}
            title="Increase Row-limit"
            subtractFromTopPos={75}
            opacity={0.95}
            description="A higher row-limit can show more rows of the query result."
          >
            <Chip
              label={this.state.tip2}
              key={3}
              style={styleSheet.chip}
              onClick={() => {
                this.props.increaseRowLimit(this.state.maxRows);
              }}
              onMouseEnter={() => {
                this.timer = setTimeout(() => {
                  this.setState({
                    isTip2FdpOpen: true,
                  });
                }, 250);
              }}
              onMouseLeave={() => {
                this.setState({ isTip2FdpOpen: false });
                clearTimeout(this.timer);
              }}
            />
          </FeatureDiscoveryPrompt>
        ) : (
          <div />
        )}
        {this.state.rows === this.state.maxRows ? (
          <FeatureDiscoveryPrompt
            onClose={() => this.setState({ isTip3FdpOpen: false })}
            open={this.state.isTip3FdpOpen}
            backgroundColor={grey[600]}
            title="Batch Download Option"
            subtractFromTopPos={75}
            opacity={0.95}
            description="Can download data in batches when the full query result contains more than 2.5 million rows."
          >
            <Chip
              label={this.state.tip3}
              key={2}
              color="secondary"
              variant="outlined"
              style={styleSheet.chip}
              onMouseEnter={() => {
                this.timer = setTimeout(() => {
                  this.setState({
                    isTip3FdpOpen: true,
                  });
                }, 250);
              }}
              onMouseLeave={() => {
                this.setState({ isTip3FdpOpen: false });
                clearTimeout(this.timer);
              }}
            />
          </FeatureDiscoveryPrompt>
        ) : (
          <div />
        )}
        <Chip label={this.state.tip} key={4} style={styleSheet.chip} />
      </div>
    );
  }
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
};
