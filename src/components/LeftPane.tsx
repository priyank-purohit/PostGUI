import React from 'react';

import Divider from '@material-ui/core/Divider';

import { OpenApiDefinitions, PrimaryKeyEntry } from '../api/schemas';
import DbPicker from './DbPicker';
import DbSchema from './DbSchema';


// These used to be `Function`, which is the same as `any` for anything that has to pass
// them on. DbSchema is TypeScript now and declares what it actually needs, so they are
// spelled out here too -- and `table`, `searchTerm` and `token` are declared rather than
// arriving unannounced through `{...this.state}`.
interface ILeftPaneProps {
  leftPaneVisibility: boolean;
  dbIndex: number;
  table: string;
  searchTerm: string;
  token: Nullable<string>;

  changeSearchTerm: (term: string) => void;
  changeDbIndex: (index: number) => void;
  changeTable: (table: string) => void;
  changeColumns: (columns: Array<string>) => void;
  changeDbSchemaDefinitions: (definitions: OpenApiDefinitions) => void;
  changeDbPkInfo: (pkInfo: Array<PrimaryKeyEntry>) => void;
  changeVisibleColumns: (columns: Array<string>) => void;
  publicDBStatus: string;
}

export const LeftPane: React.FunctionComponent<ILeftPaneProps> = props => {
  const rootClasses = props.leftPaneVisibility
    ? styleSheet.root
    : styleSheet.rootHide;

  return (
    <div style={{ ...rootClasses }}>
      <DbPicker {...props} />
      <Divider />
      <DbSchema {...props} />
    </div>
  );
};

const styleSheet: Record<string, React.CSSProperties> = {
  root: {
    width: "29%",
    height: "100%",
    float: "left",
    opacity: 1,
    visibility: "visible",
    transition: "width 0.25s, visibility 0.2s, opacity 0.12s"
  },
  rootHide: {
    width: "0%",
    height: "100%",
    float: "left",
    opacity: 0,
    visibility: "hidden",
    transition: "width 0.25s, visibility 0.2s, opacity 0.12s"
  },
  column: {
    marginLeft: 27
  },
  lowBottomPadding: {
    paddingBottom: 0
  }
};
