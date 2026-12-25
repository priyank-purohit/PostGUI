/**
 * What the New Row dialog sends, for what was typed.
 *
 * The rules are `utils/cellValue.ts`'s and are tested there. This is that the dialog uses
 * them, and that it sends nothing when one of them says no.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { QueryField } from "../utils/library";
import NewRow from "./NewRow";

const field = (
  name: string,
  datatype: QueryField["datatype"],
  holdsJson = false
): QueryField => ({ name, label: name, datatype, holdsJson });

const FIELDS = [
  field("id", "integer"),
  field("active", "boolean"),
  field("tags", "array"),
  field("doc", "string", true),
  field("note", "string"),
];

const originalFetch = globalThis.fetch;
let sent: unknown[];

beforeEach(() => {
  sent = [];
  // jsdom has no layout, so it has no scrolling either. The dialog scrolls to its error.
  Element.prototype.scrollIntoView = () => undefined;
  globalThis.fetch = (_, init) => {
    sent.push(typeof init?.body === "string" ? JSON.parse(init.body) : null);
    return Promise.resolve(new Response("[]"));
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function fillIn(values: Record<string, string>): void {
  render(
    <NewRow
      dbIndex={0}
      table="actor"
      open
      primaryKeys={["id"]}
      columnFields={FIELDS}
      isLoggedIn
      token="test.jwt.token"
      handleNewRowClick={() => undefined}
      postReqToChangeLog={() => Promise.resolve()}
    />
  );
  for (const [name, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(new RegExp(`^${name}`)), {
      target: { value },
    });
  }
  fireEvent.click(screen.getByText("Submit"));
}

describe("a new row", () => {
  it("is sent as the types its columns hold", async () => {
    fillIn({
      id: "7",
      active: "false",
      tags: '["a", "b"]',
      doc: '{"colour": "red"}',
      note: "7",
    });
    fireEvent.click(screen.getByText("Are you sure?"));

    await waitFor(() => {
      expect(sent).toEqual([
        {
          id: 7,
          active: false,
          tags: ["a", "b"],
          doc: { colour: "red" },
          note: "7",
        },
      ]);
    });
  });

  it("is not sent while something in it cannot be read, and says what", () => {
    fillIn({ id: "7O", active: "maybe" });

    expect(screen.getByText(/id: "7O" is not a number\./)).toBeDefined();
    expect(
      screen.getByText(/active: "maybe" is neither true nor false\./)
    ).toBeDefined();
    // Not even asked to confirm.
    expect(screen.queryByText("Are you sure?")).toBeNull();
    expect(sent).toEqual([]);
  });
});
